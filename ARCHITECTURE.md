# Architecture

This document describes how Excalidraw is put together: the services the hosted app talks to, how the monorepo packages depend on each other, what lives inside the editor component, and how scene data flows through persistence and collaboration.

All diagrams are [Mermaid](https://mermaid.js.org/) and render directly on GitHub.

- [1. System context](#1-system-context)
- [2. Monorepo layout](#2-monorepo-layout)
- [3. Inside the editor (`@excalidraw/excalidraw`)](#3-inside-the-editor-excalidrawexcalidraw)
- [4. Rendering pipeline](#4-rendering-pipeline)
- [5. Inside the app (`excalidraw-app`)](#5-inside-the-app-excalidraw-app)
- [6. Collaboration](#6-collaboration)
- [7. Persistence and sharing](#7-persistence-and-sharing)
- [8. Build and release](#8-build-and-release)

---

## 1. System context

Excalidraw is a client-heavy application. The canvas, the scene model, and all encryption run in the browser; the backend services are deliberately thin and never see plaintext scene data. The collaboration server is a pure relay, and the durable stores only ever hold ciphertext.

```mermaid
flowchart LR
    subgraph browser["Browser"]
        direction TB
        app["excalidraw-app<br/><i>excalidraw.com shell</i>"]
        editor["@excalidraw/excalidraw<br/><i>editor component</i>"]
        sw["Service worker<br/><i>PWA / offline</i>"]
        app --> editor
        app -.-> sw
    end

    subgraph local["On device"]
        direction TB
        ls["localStorage<br/><i>scene + appState</i>"]
        idb["IndexedDB<br/><i>files, library, TTD chats</i>"]
    end

    subgraph realtime["Real-time relay"]
        room["excalidraw-room<br/>oss-collab.excalidraw.com<br/><i>forwards frames, stores nothing</i>"]
    end

    subgraph durable["Durable storage (ciphertext only)"]
        direction TB
        fs["Firestore<br/><i>scenes/{roomId}</i>"]
        fstore["Firebase Storage<br/><i>image files</i>"]
        json["json.excalidraw.com<br/><i>share-link blobs</i>"]
    end

    subgraph ancillary["Ancillary services"]
        direction TB
        ai["oss-ai.excalidraw.com<br/><i>diagram-to-code, text-to-diagram</i>"]
        plus["app.excalidraw.com<br/><i>Excalidraw+</i>"]
        lib["Cloud Functions<br/><i>library submissions</i>"]
        sentry["Sentry"]
        sa["Simple Analytics"]
    end

    app --> ls
    app --> idb
    app -->|"encrypted frames"| room
    app -->|"encrypted scenes"| fs
    app -->|"encrypted files"| fstore
    app -->|"encrypted blobs"| json
    app --> ai
    app --> plus
    app --> lib
    app --> sentry
    app --> sa
```

Endpoints come from `.env.development` / `.env.production` at the repo root, which Vite loads via `envDir: "../"`.

| Variable | Production value | Used for |
| --- | --- | --- |
| `VITE_APP_WS_SERVER_URL` | `https://oss-collab.excalidraw.com` | Live collaboration relay |
| `VITE_APP_FIREBASE_CONFIG` | project `excalidraw-room-persistence` | Scene + file durability |
| `VITE_APP_BACKEND_V2_GET_URL` | `https://json.excalidraw.com/api/v2/` | Read shareable links |
| `VITE_APP_BACKEND_V2_POST_URL` | `https://json.excalidraw.com/api/v2/post/` | Create shareable links |
| `VITE_APP_AI_BACKEND` | `https://oss-ai.excalidraw.com` | AI diagram features |
| `VITE_APP_LIBRARY_BACKEND` | `…cloudfunctions.net/libraries` | Publishing shape libraries |

---

## 2. Monorepo layout

Yarn workspaces span `excalidraw-app`, `packages/*`, and `examples/*`. The packages form a strict layering: geometry and constants at the bottom, the element/scene domain model in the middle, and the React editor on top.

```mermaid
flowchart TD
    common["@excalidraw/common<br/><i>constants, colors, event bus</i>"]
    math["@excalidraw/math<br/><i>points, curves, polygons</i>"]
    fi["@excalidraw/fractional-indexing<br/><i>z-order keys</i>"]
    lp["@excalidraw/laser-pointer<br/><i>stroke smoothing</i>"]
    element["@excalidraw/element<br/><i>element model, Scene, Store</i>"]
    excalidraw["@excalidraw/excalidraw<br/><i>React editor component</i>"]
    utils["@excalidraw/utils<br/><i>headless export</i>"]
    app["excalidraw-app<br/><i>excalidraw.com</i>"]

    math --> common
    element --> common
    element --> math
    element --> fi
    excalidraw --> common
    excalidraw --> element
    excalidraw --> math
    excalidraw --> lp
    utils --> lp
    app --> excalidraw
```

| Package | Responsibility |
| --- | --- |
| `@excalidraw/common` | Constants, theme, colors, keyboard codes, queues, event emitter |
| `@excalidraw/math` | Framework-agnostic 2D geometry: points, vectors, curves, ellipses, polygons |
| `@excalidraw/fractional-indexing` | Vendored fractional-index key generation for stable element ordering |
| `@excalidraw/laser-pointer` | Smoothed laser-pointer stroke outlines |
| `@excalidraw/element` | Element types, mutation, bounds, collision, binding, `Scene`, `Store`, deltas |
| `@excalidraw/excalidraw` | The published React editor: UI, input, actions, renderer, i18n, export |
| `@excalidraw/utils` | `exportToSvg` / `exportToBlob` for consumers that do not embed the React editor |

Note that `@excalidraw/utils` is bundled rather than kept external: `scripts/buildUtils.js` inlines `common`, `element`, `math`, and `excalidraw` into a single distributable, while `scripts/buildPackage.js` leaves sibling packages external for every other package. There are also a few intentional type-level cycles (`common` imports types from `element` and `excalidraw`; `element/src/store.ts` imports `App`), which the build resolves through path aliases.

Build order, from `build:packages` in the root `package.json`:

```
common → fractional-indexing → laser-pointer → math → element → excalidraw
```

---

## 3. Inside the editor (`@excalidraw/excalidraw`)

`components/App.tsx` is the orchestrator. It owns pointer and keyboard input, holds `AppState`, drives the three canvas layers, and delegates domain work to `@excalidraw/element`.

```mermaid
flowchart TB
    idx["index.tsx<br/><i>&lt;Excalidraw /&gt; public API</i>"]
    appc["components/App.tsx<br/><i>input, tools, orchestration</i>"]

    comps["components/<br/><i>LayerUI, toolbars, dialogs</i>"]
    actions["actions/<br/><i>ActionManager, ~40 commands</i>"]
    canvases["components/canvases/<br/><i>3 stacked canvas layers</i>"]
    data["data/<br/><i>json, restore, reconcile, encryption</i>"]

    state["appState.ts + editor-jotai.ts"]
    history["history.ts<br/><i>undo/redo stacks</i>"]
    renderer["renderer/ + scene/Renderer.ts<br/><i>draw passes, culling</i>"]

    sceneobj["element/Scene.ts<br/><i>element map, selection</i>"]
    store["element/store.ts + delta.ts<br/><i>observable state, deltas</i>"]
    model["element/types.ts + geometry<br/><i>bounds, collision, binding</i>"]

    idx --> appc
    appc --> comps
    appc --> actions
    appc --> canvases
    appc --> data
    appc --> state
    actions --> history
    canvases --> renderer
    history --> store
    renderer --> sceneobj
    renderer --> model
    data --> model
    appc --> sceneobj
    sceneobj --> store
    sceneobj --> model
```

Supporting subsystems that hang off the same core:

| Directory | Responsibility |
| --- | --- |
| `wysiwyg/` | HTML textarea overlaid on the canvas for in-place text editing |
| `context/tunnels.ts` | Portal slots that let host apps inject their own UI into the editor |
| `scene/export.ts` | PNG, SVG, and clipboard export |
| `fonts/` + `subset/` | Font loading and woff2 glyph subsetting in web workers |
| `animatedTrail.ts` | Base class behind the laser pointer, eraser, and lasso trails |
| `eraser/`, `lasso/` | Trail-driven element intersection for erasing and freeform selection |
| `charts/` | Pasted spreadsheet data to bar/line/radar chart elements |
| `locales/` + `i18n.ts` | ~50 translation files and the loader |

A few pieces are worth calling out because their names do not match their location:

- The undo/redo **`Store`** lives in `@excalidraw/element` (`src/store.ts`), not in the editor package. `packages/excalidraw/history.ts` only stacks the deltas it emits.
- The **`Scene`** class (`packages/element/src/Scene.ts`) is the element collection; the `packages/excalidraw/scene/` directory is about render orchestration and export.
- `data/reconcile.ts` implements multiplayer merge, but it lives in the editor package so that any host app — not just excalidraw.com — can reuse it.

---

## 4. Rendering pipeline

Three stacked `<canvas>` elements separate concerns so that hovering a handle or moving a cursor never forces a redraw of the whole scene.

```mermaid
flowchart LR
    scene["Scene<br/><i>element map</i>"] --> renderer["scene/Renderer.ts<br/><i>getVisibleCanvasElements</i>"]
    renderer --> static["StaticCanvas<br/><i>committed elements</i>"]
    renderer --> interactive["InteractiveCanvas<br/><i>selection, handles, remote cursors</i>"]
    renderer --> newel["NewElementCanvas<br/><i>element being drawn</i>"]

    static --> staticScene["renderer/staticScene.ts"]
    interactive --> interactiveScene["renderer/interactiveScene.ts"]
    newel --> newScene["renderer/renderNewElementScene.ts"]

    staticScene --> rough["roughjs / perfect-freehand<br/><i>via element/renderElement.ts</i>"]
    interactiveScene --> snaps["renderer/renderSnaps.ts"]

    exportpath["scene/export.ts"] --> svg["renderer/staticSvgScene.ts<br/><i>SVG export</i>"]
    exportpath --> png["canvas → PNG blob"]
    scene --> exportpath
```

The static pass is throttled and culls to the visible viewport; the interactive pass runs on every frame that has pointer activity. SVG export reuses the same element shapes through a separate `staticSvgScene` pass rather than rasterizing the canvas.

---

## 5. Inside the app (`excalidraw-app`)

The app is a thin shell: it mounts the editor and adds the things that only make sense for the hosted product — collaboration, cloud persistence, share links, PWA, and the Excalidraw+ hand-off.

```mermaid
flowchart TB
    entry["index.tsx<br/><i>Sentry, registerSW</i>"] --> approot["App.tsx<br/><i>ExcalidrawWrapper</i>"]

    approot --> editorcmp["&lt;Excalidraw /&gt;<br/><i>the editor component</i>"]
    approot --> appui["App-specific UI<br/><i>ShareDialog, menus, AI, DebugCanvas</i>"]
    approot --> collabc["collab/Collab.tsx<br/><i>session lifecycle, CollabAPI</i>"]
    approot --> localdata["data/LocalData.ts<br/><i>debounced local save</i>"]
    approot --> share["data/index.ts<br/><i>share links, room links</i>"]

    collabc --> portal["collab/Portal.tsx<br/><i>socket.io + encryption</i>"]
    collabc --> fm["data/FileManager.ts<br/><i>upload/download tracking</i>"]
    collabc --> fb["data/firebase.ts<br/><i>Firestore + Storage</i>"]
    fm --> fb
    share --> fb

    localdata --> tab["data/tabSync.ts<br/><i>cross-tab reconcile</i>"]
    localdata --> ls[("localStorage")]
    localdata --> idb[("IndexedDB")]

    portal --> ws(("excalidraw-room"))
    fb --> fbsvc(("Firebase"))
    share --> jsonapi(("json.excalidraw.com"))
```

On load, `initializeScene` in `App.tsx` resolves the scene from the first source that matches, in this order:

1. `#room={roomId},{roomKey}` — join a live collaboration session
2. `#json={id},{encryptionKey}` — fetch a read-only shareable link
3. `#url=…` — fetch an external `.excalidraw` file
4. `localStorage` — the default offline scene

Collaboration is disabled when the app runs inside an iframe.

---

## 6. Collaboration

Real-time transport and durability are two separate systems. `excalidraw-room` relays encrypted frames between peers and keeps nothing; Firebase holds the encrypted scene so that a user who joins an empty room still gets the current state.

```mermaid
sequenceDiagram
    autonumber
    participant A as Client A
    participant P as Portal.tsx
    participant R as excalidraw-room
    participant B as Client B
    participant F as Firebase

    A->>P: Start session → roomId + roomKey, push #room=… to URL
    P->>R: connect, then join-room
    R-->>P: init-room / first-in-room
    P->>F: loadFromFirebase(roomId) when first in room

    Note over P,R: every payload is AES-GCM encrypted with roomKey

    A->>P: edit → syncElements()
    P->>R: server-broadcast (SCENE_UPDATE)
    R->>B: client-broadcast
    B->>B: decrypt → restoreElements → reconcileElements → bumpElementVersions
    B->>B: updateScene + fetch images from Storage

    A->>P: pointer move
    P->>R: server-volatile-broadcast (MOUSE_LOCATION, ~30fps)
    R->>B: client-broadcast (not persisted)

    loop every 20s
        P->>R: full SCENE_INIT rebroadcast
        A->>F: saveToFirebase (transactional reconcile + write)
    end

    A->>A: Stop session → final Firebase save, destroy socket, resume local save
```

The room key is generated as an AES-GCM key and carried in the URL **hash**, so it is never sent to any HTTP server. Encryption itself lives in the editor package (`packages/excalidraw/data/encryption.ts`), and `Portal.tsx` encrypts before every emit and decrypts on every receive.

Socket events (`WS_EVENTS` and `WS_SUBTYPES` in `excalidraw-app/app_constants.ts`):

| Channel | Subtypes | Persisted |
| --- | --- | --- |
| `server-broadcast` | `SCENE_INIT`, `SCENE_UPDATE` | yes |
| `server-volatile-broadcast` | `MOUSE_LOCATION`, `IDLE_STATUS`, `USER_VISIBLE_SCENE_BOUNDS` | no |
| `user-follow` | follow/unfollow another collaborator's viewport | no |

While a session is active, local saving is paused via `LocalData.pauseSave("collaboration")` so that the two persistence paths cannot fight each other.

---

## 7. Persistence and sharing

Three independent paths write scene data, and which one is active depends on the mode the user is in.

```mermaid
flowchart TB
    edit["User edits canvas"] --> onchange["onChange"]

    onchange --> solo{"Collaborating?"}
    solo -->|no| save["LocalData.save()<br/><i>debounced 300ms</i>"]
    save --> ls[("localStorage<br/>elements + appState")]
    save --> idb[("IndexedDB files-db<br/>image blobs")]
    ls --> tabsync["tabSync.ts<br/><i>version timestamps</i>"]
    tabsync --> othertab["Other tab reloads on focus"]

    solo -->|yes| sync["Portal.syncElements()"]
    sync --> relay(("excalidraw-room"))
    sync --> fbsave["saveToFirebase<br/><i>throttled 20s</i>"]
    fbsave --> fstore[("Firestore scenes/{roomId}")]
    sync --> files["FileManager<br/><i>compress + encrypt</i>"]
    files --> fbstore[("Storage /files/rooms/{roomId}/")]

    edit --> shareact["Create shareable link"]
    shareact --> export["exportToBackend()<br/><i>compress + encrypt</i>"]
    export --> jsonpost(("POST json.excalidraw.com"))
    jsonpost --> hash["#json={id},{key}"]
    export --> sharefiles[("Storage /files/shareLinks/{id}/")]
```

Browser-side stores:

| Store                               | Contents                             |
| ----------------------------------- | ------------------------------------ |
| `localStorage` `excalidraw`         | Non-deleted scene elements           |
| `localStorage` `excalidraw-state`   | Sanitized app state                  |
| `localStorage` `version-*`          | Timestamps that drive cross-tab sync |
| IndexedDB `files-db`                | Image blobs for local scenes         |
| IndexedDB `excalidraw-library-db`   | Personal shape library               |
| IndexedDB `excalidraw-ttd-chats-db` | Text-to-diagram chat history         |

`FileManager` abstracts image storage behind one interface with two backends — IndexedDB when working locally, Firebase Storage when collaborating — so the editor never needs to know which mode it is in.

---

## 8. Build and release

```mermaid
flowchart LR
    src["packages/*/src"] --> esbuild["scripts/buildPackage.js<br/><i>esbuild, siblings external</i>"]
    esbuild --> dist["packages/*/dist<br/><i>dev + prod ESM</i>"]
    dist --> npm(("npm @excalidraw/*"))

    src --> bundleutils["scripts/buildUtils.js<br/><i>esbuild, siblings inlined</i>"]
    bundleutils --> utilsdist["packages/utils/dist"]

    appsrc["excalidraw-app/"] --> vite["Vite<br/><i>aliases to package sources</i>"]
    src --> vite
    vite --> pwa["VitePWA / Workbox<br/><i>precache + runtime caching</i>"]
    vite --> build["excalidraw-app/build"]
    build --> vercel(("excalidraw.com"))
    build --> docker(("Docker image"))
```

During development Vite aliases `@excalidraw/*` straight to `packages/*/src`, so editing a package is picked up without a rebuild. Published packages are built with esbuild and keep their siblings external; only `@excalidraw/utils` inlines them.

Checks to run before committing, per `CLAUDE.md`:

```bash
yarn test:typecheck   # TypeScript
yarn test:update      # tests with snapshot updates
yarn fix              # formatting and lint autofix
```
