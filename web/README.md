# The web app

React and TypeScript, built with Vite into the Python package. The guide is [docs/DEVELOPMENT.md, The web app](../docs/DEVELOPMENT.md#the-web-app): its "First hour" walks through running, testing and changing it.

- `npm ci` once, then `npm run dev:mock` (no Python needed) or `npm run dev` beside `uv run agx serve`.
- `npm run check` before a change is done; `npm run e2e:mock` for the browser tests; `npm run build` to ship.
