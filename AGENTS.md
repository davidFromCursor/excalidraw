# AGENTS.md

## Cursor Cloud specific instructions

Excalidraw is a Yarn (classic, v1) workspaces monorepo. The main runnable product is the
web app in `excalidraw-app` (the whiteboard at excalidraw.com). Core editor logic lives in
`packages/*` (`@excalidraw/excalidraw`, `common`, `element`, `math`, `utils`, etc.) and is
consumed via path aliases, so you do NOT need to build the packages to run the app or tests.

Node `>=18` is required (this VM uses Node 22). Dependencies are installed by the startup
update script (`yarn install`), so you normally don't need to reinstall.

### Running the app (dev server)
- From the repo root: `yarn start` (delegates to `excalidraw-app`, runs Vite).
- The dev server listens on **port 3001** (set by `VITE_APP_PORT` in `.env.development`), not the Vite default 3000.
- The app is fully client-side; core whiteboard features (drawing, local IndexedDB persistence,
  export) work with no backend. Firebase and the shareable-link backend default to hosted
  Excalidraw dev instances and work out of the box.
- Optional feature backends are NOT in this repo: live collaboration (`excalidraw-room`, expected
  on port 3002) and AI features (expected on port 3016) live in separate Excalidraw repos. Their
  absence is expected and does not indicate a broken environment.

### Lint / typecheck / test / build (all from repo root)
- Typecheck: `yarn test:typecheck` (`tsc`).
- Lint: `yarn test:code` (`eslint --max-warnings=0`). Auto-fix everything with `yarn fix`.
- Tests: `yarn test:app --watch=false` (Vitest, ~1700 tests). Update snapshots with `yarn test:update`.
- Everything at once: `yarn test:all`.

### Non-obvious notes
- The Vite dev server runs `vite-plugin-checker`, which prints ESLint/TypeScript results in a
  box that is prefixed with the word `ERROR` even when the counts are `Found 0 errors` — that
  banner is just the plugin's formatting and does NOT mean the build failed. Judge success by
  the "0 errors" counts.
- `@typescript-eslint` prints a warning that the installed TypeScript version (5.9.x) is newer
  than officially supported; this is benign.
- The `.husky/pre-commit` hook has its `yarn lint-staged` line commented out, so commits do not
  run lint automatically — run lint/typecheck yourself before committing.
