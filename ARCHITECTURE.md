# Excalidraw Architecture

Excalidraw is a Yarn workspaces monorepo. The editable whiteboard ships as a reusable React library (`@excalidraw/excalidraw`), while `excalidraw-app` wraps that library with hosting concerns such as collaboration, persistence, sharing, and analytics.

## High-level overview

```mermaid
flowchart TB
  subgraph consumers [Consumers]
    App["excalidraw-app<br/>(excalidraw.com)"]
    Embeds["Host apps / examples<br/>(Next.js, browser script)"]
    Docs["dev-docs"]
  end

  subgraph library [Published library]
    Excalidraw["@excalidraw/excalidraw<br/>React editor component"]
    Utils["@excalidraw/utils<br/>export helpers"]
  end

  subgraph core [Core packages]
    Element["@excalidraw/element"]
    Math["@excalidraw/math"]
    Common["@excalidraw/common"]
    Fractional["@excalidraw/fractional-indexing"]
    Laser["@excalidraw/laser-pointer"]
  end

  App --> Excalidraw
  Embeds --> Excalidraw
  Docs --> Excalidraw
  App --> Common
  App --> Element

  Excalidraw --> Element
  Excalidraw --> Math
  Excalidraw --> Common
  Excalidraw --> Laser
  Utils --> Laser

  Element --> Math
  Element --> Common
  Element --> Fractional
  Math --> Common
```

## Package layers

Packages are built bottom-up (`common` → `math` / `fractional-indexing` / `laser-pointer` → `element` → `excalidraw`).

| Package | Role |
| --- | --- |
| `@excalidraw/common` | Shared constants, utilities, events, colors, keys |
| `@excalidraw/math` | Geometry primitives (points, curves, polygons, vectors) |
| `@excalidraw/fractional-indexing` | Ordering keys for z-index / scene order |
| `@excalidraw/laser-pointer` | Laser pointer trail math |
| `@excalidraw/element` | Element model, scene store, mutations, collision, bounds |
| `@excalidraw/excalidraw` | Full React editor: UI, actions, renderer, history, i18n |
| `@excalidraw/utils` | Standalone export helpers (`exportToSvg`, `exportToBlob`, …) |
| `excalidraw-app` | Product shell around the editor (not published to npm) |

```mermaid
flowchart BT
  Common["common"]
  Math["math"]
  Fractional["fractional-indexing"]
  Laser["laser-pointer"]
  Element["element"]
  Excalidraw["excalidraw"]
  Utils["utils"]
  App["excalidraw-app"]

  Math --> Common
  Element --> Common
  Element --> Math
  Element --> Fractional
  Excalidraw --> Common
  Excalidraw --> Math
  Excalidraw --> Element
  Excalidraw --> Laser
  Utils --> Laser
  App --> Excalidraw
  App --> Element
  App --> Common
```

## Runtime architecture (excalidraw.com)

`excalidraw-app` owns product features that are intentionally outside the embeddable library: live collaboration, Firebase-backed room/file storage, shareable links, local IndexedDB persistence, Sentry, and Excalidraw+ entry points.

```mermaid
flowchart LR
  Browser["Browser<br/>Vite / PWA"]

  subgraph appShell [excalidraw-app]
    AppUI["App.tsx"]
    Collab["collab/<br/>Collab + Portal"]
    Data["data/<br/>LocalData, FileManager, Firebase"]
    Share["share/<br/>ShareDialog, QR"]
  end

  subgraph editor ["@excalidraw/excalidraw"]
    Component["Excalidraw component"]
    Actions["actions"]
    Scene["scene + element store"]
    Renderer["renderer<br/>canvas / SVG"]
    History["history"]
  end

  Browser --> AppUI
  AppUI --> Component
  AppUI --> Collab
  AppUI --> Data
  AppUI --> Share
  Component --> Actions
  Actions --> Scene
  Scene --> Renderer
  Actions --> History

  Collab <-->|"Socket.IO + E2E encryption"| WS["excalidraw-room<br/>WebSocket server"]
  Data <-->|"scene + files"| Firebase["Firebase<br/>Firestore + Storage"]
  Data <-->|"offline drafts"| IDB["IndexedDB / localStorage"]
  Data <-->|"shareable JSON"| Backend["Backend V2<br/>json.excalidraw.com"]
  Share --> Backend
  AppUI -.->|"optional"| Plus["Excalidraw+"]
  AppUI -.->|"libraries"| Libraries["libraries.excalidraw.com"]
```

## Editor internals

Inside `@excalidraw/excalidraw`, user input becomes actions that mutate the element/scene model; the renderer paints static and interactive canvases from that model. State for UI concerns is also tracked in app state and Jotai atoms.

```mermaid
flowchart TB
  Input["Pointer / keyboard / UI"]
  Actions["ActionManager<br/>packages/excalidraw/actions"]
  AppState["AppState + editor Jotai"]
  Elements["@excalidraw/element<br/>Scene, store, mutateElement"]
  History["history.ts<br/>undo / redo"]
  Static["renderer/staticScene"]
  Interactive["renderer/interactiveScene"]
  Canvas["HTML Canvas / SVG export"]

  Input --> Actions
  Actions --> AppState
  Actions --> Elements
  Actions --> History
  Elements --> Static
  Elements --> Interactive
  AppState --> Interactive
  Static --> Canvas
  Interactive --> Canvas
```

### Notable editor modules

- **`components/App.tsx`** — editor root; wires tools, canvases, and imperative API
- **`actions/`** — discrete user commands (align, export, history, properties, …)
- **`scene/` + `renderer/`** — scene normalization and canvas/SVG painting
- **`data/`** — restore, reconcile, encode/encrypt, library, blob I/O
- **`history.ts`** — undo/redo stack driven by element store increments
- **`fonts/`, `wysiwyg/`, `mermaid.ts`** — text, inline editing, Mermaid import

## Collaboration data flow

Collaboration is implemented in the app layer. Scene updates are encrypted client-side, broadcast over Socket.IO through [excalidraw-room](https://github.com/excalidraw/excalidraw-room), and reconciled into each peer’s element store. Binary files (images) go through Firebase Storage; durable room snapshots use Firestore.

```mermaid
sequenceDiagram
  participant UserA as Client A
  participant PortalA as Portal (A)
  participant Room as excalidraw-room
  participant PortalB as Portal (B)
  participant UserB as Client B
  participant FB as Firebase

  UserA->>PortalA: local scene change
  PortalA->>PortalA: encrypt payload
  PortalA->>Room: Socket.IO broadcast
  Room->>PortalB: relay to room peers
  PortalB->>PortalB: decrypt
  PortalB->>UserB: reconcileElements to scene
  UserA->>FB: upload images / persist room
  UserB->>FB: load missing files / snapshot
```

## Build and tooling

| Concern | Tooling |
| --- | --- |
| App bundling | Vite (`excalidraw-app`) |
| Package builds | esbuild (`scripts/buildPackage.js`, `buildBase.js`) |
| Types | TypeScript project references / `tsc` |
| Tests | Vitest + Testing Library |
| Docs site | Docusaurus (`dev-docs`) |
| Deploy | Vercel (`vercel.json`); Docker image for self-hosting |

```mermaid
flowchart LR
  Src["packages/* source"]
  Esbuild["esbuild<br/>build:packages"]
  Dist["packages/*/dist"]
  AppSrc["excalidraw-app"]
  Vite["Vite build"]
  Build["excalidraw-app/build"]
  Npm["npm: @excalidraw/*"]

  Src --> Esbuild --> Dist
  Dist --> Vite
  AppSrc --> Vite --> Build
  Dist --> Npm
```

## Where to change what

| Goal | Start here |
| --- | --- |
| Editor UX, tools, rendering | `packages/excalidraw/` |
| Element behavior, hit-testing, ordering | `packages/element/` |
| Geometry helpers | `packages/math/` |
| Shared constants/utilities | `packages/common/` |
| Live collab, Firebase, sharing UI | `excalidraw-app/` |
| npm embed docs / integration | `dev-docs/` and `examples/` |
