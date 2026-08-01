# Excalidraw architecture

Excalidraw is a browser-first, local-first whiteboard. This repository contains
the reusable editor and the `excalidraw.com` application; the collaboration and
sharing backends are external services.

```mermaid
flowchart TB
  user([User])

  subgraph browser["Browser — excalidraw-app"]
    direction TB
    shell["Application shell<br/>excalidraw-app/App.tsx"]
    collab["Collaboration controller<br/>collab/Collab.tsx + Portal.tsx"]
    sharing["Sharing and import/export<br/>data/index.ts"]
    localData["LocalData<br/>data/LocalData.ts"]
    pwa["PWA service worker<br/>VitePWA / Workbox"]

    subgraph editor["@excalidraw/excalidraw — reusable editor"]
      direction TB
      editorApp["Editor controller<br/>components/App.tsx"]
      actions["Tools and ActionManager<br/>actions/"]
      state["Scene + Store + History<br/>@excalidraw/element + history.ts"]
      renderer["Canvas and SVG renderer<br/>scene/ + renderer/"]
      codec["Restore, reconcile, encode,<br/>encrypt, and export<br/>data/"]

      editorApp --> actions
      actions --> state
      state --> renderer
      state <--> codec
    end

    subgraph storage["Client persistence"]
      localStorage[("localStorage<br/>elements + app state")]
      indexedDB[("IndexedDB<br/>images + libraries + AI history")]
      cache[("Cache Storage<br/>application assets")]
    end

    shell --> editorApp
    shell --> localData
    shell --> sharing
    shell --> collab
    localData --> localStorage
    localData --> indexedDB
    pwa --> cache
    collab <--> codec
    sharing <--> codec
  end

  subgraph services["External services — not in this repository"]
    websocket["Collaboration WebSocket<br/>excalidraw-room / Socket.IO"]
    firebase[("Firebase<br/>Firestore scene snapshots<br/>+ Storage image files")]
    jsonApi[("Share-link JSON API<br/>encrypted scene payloads")]
    ai["AI backend<br/>text-to-diagram"]
    plus["Excalidraw+"]
    sentry["Sentry"]
    library["Libraries CDN + API"]
  end

  user --> shell
  renderer --> user
  collab <-->|"encrypted realtime updates"| websocket
  collab <-->|"encrypted snapshots and files"| firebase
  sharing <-->|"encrypted readonly scenes"| jsonApi
  shell -->|"diagram generation"| ai
  shell -->|"export"| plus
  shell -->|"errors and telemetry"| sentry
  editorApp <-->|"shape libraries"| library

  classDef app fill:#f2f1ed,stroke:#26251e,color:#26251e;
  classDef core fill:#ebeae5,stroke:#26251e,color:#26251e;
  classDef data fill:#f7f7f4,stroke:#26251e,color:#26251e;
  classDef external fill:#fff0e8,stroke:#f54e00,color:#26251e;
  class shell,collab,sharing,localData,pwa app;
  class editorApp,actions,state,renderer,codec core;
  class localStorage,indexedDB,cache data;
  class websocket,firebase,jsonApi,ai,plus,sentry,library external;
```

## Package relationships

```mermaid
flowchart LR
  web["excalidraw-app"] --> excalidraw["@excalidraw/excalidraw"]
  examples["Integration examples"] --> excalidraw
  excalidraw --> element["@excalidraw/element"]
  excalidraw --> common["@excalidraw/common"]
  excalidraw --> math["@excalidraw/math"]
  excalidraw --> laser["@excalidraw/laser-pointer"]
  element --> common
  element --> math
  element --> indexing["@excalidraw/fractional-indexing"]
  utils["@excalidraw/utils"] --> laser
```

## Runtime flow

1. `excalidraw-app/index.tsx` boots the React application, and the application
   shell embeds the editor exported by `packages/excalidraw/index.tsx`.
2. Editor actions update the element `Store`, `Scene`, and undo/redo history;
   the renderer turns that state into the interactive canvas.
3. Outside a collaboration session, scene state is saved to `localStorage` and
   binary files to IndexedDB. Cross-tab synchronization detects newer browser
   state.
4. During collaboration, Socket.IO carries encrypted incremental updates while
   Firebase stores encrypted scene snapshots and image files. Remote elements
   are reconciled into the local scene.
5. Read-only share links send compressed, encrypted scenes to the external JSON
   API. The URL fragment retains the decryption material, so the backend does
   not receive it.

The app has no in-repository application backend. Service locations are supplied
through Vite environment variables; `.env.production` documents the production
endpoints.
