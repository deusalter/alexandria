# Server routes

Every `*.mjs` file in this directory (except files starting with `_` or `.`) is discovered automatically on startup by `app/server/router.mjs`. Do not edit `app/server/index.mjs` to add an endpoint.

Export a `routes` array of route definitions:

```js
export const routes = [
  {
    method: 'GET', // string or array of HTTP methods
    path: '/api/example/:id', // string with optional :param segments, or RegExp
    paramLabels: { id: 'example id' }, // optional human labels for 400 error messages
    async handler(req, res, ctx) {
      // ctx: { archiveDir, method, pathname, url, query, params, match,
      //        httpError, sendJson, readRawBody, readJsonBody }
      ctx.sendJson(res, 200, { id: ctx.params.id });
    },
  },
];
```

- Static paths match before parameterized paths, and parameterized paths match before `RegExp` paths.
- String `:param` values are decoded and checked against `/`, `\`, `.`, `..`, and NUL bytes (`400` on invalid values). `RegExp` routes receive raw capture groups and must validate them.
- Matching a path with the wrong method returns `405` with an `Allow` header automatically.
- Duplicate `(method, path)` registrations across files fail startup.
