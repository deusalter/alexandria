Mermaid 13.0.0, MIT licence (`LICENSE`).

Served read-only at `/ui/vendor/mermaid/` from `node_modules/mermaid/dist/` (`mermaid.min.js`) by `app/server/static.mjs` and loaded lazily only on pages that contain Mermaid diagrams. Unused Mermaid builds, chunks, and `@mermaid-js/*` source packages are excluded in `app/electron-builder.yml`.
