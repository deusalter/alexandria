import fs from 'node:fs/promises';
import path from 'node:path';
import { setImmediate as nextTurn } from 'node:timers/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  httpError,
  sendJson,
  readRawBody,
  readJsonBody,
  decodeParam,
} from './http.mjs';

export const DEFAULT_ROUTES_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  'routes'
);

const METHOD_ORDER = ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'];

function normalizeMethods(rawMethod, sourceFile, index) {
  const list = Array.isArray(rawMethod) ? rawMethod : [rawMethod];
  if (list.length === 0) {
    throw new Error(`Route #${index} in ${sourceFile} must specify a method.`);
  }
  const seen = new Set();
  const methods = [];
  for (const item of list) {
    if (typeof item !== 'string' || !item.trim()) {
      throw new Error(`Route #${index} in ${sourceFile} has an invalid HTTP method.`);
    }
    const upper = item.trim().toUpperCase();
    if (!/^[A-Z]+$/.test(upper)) {
      throw new Error(`Route #${index} in ${sourceFile} has invalid HTTP method "${item}".`);
    }
    if (!seen.has(upper)) {
      seen.add(upper);
      methods.push(upper);
    }
  }
  return methods;
}

function compilePattern(pattern, sourceFile, index) {
  if (typeof pattern === 'string') {
    if (!pattern.startsWith('/api') || (pattern !== '/api' && !pattern.startsWith('/api/'))) {
      throw new Error(`Route #${index} in ${sourceFile} path "${pattern}" must start with /api/.`);
    }
    if (pattern.includes('?') || pattern.includes('#')) {
      throw new Error(`Route #${index} in ${sourceFile} path "${pattern}" must not include query or hash.`);
    }

    const segments = pattern.split('/').slice(1);
    const paramNames = new Set();
    const compiledSegments = [];
    const normalizedSegments = [];
    let literalCount = 0;
    let paramCount = 0;

    for (const seg of segments) {
      if (seg.startsWith(':')) {
        const name = seg.slice(1);
        if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) {
          throw new Error(`Route #${index} in ${sourceFile} has invalid parameter "${seg}".`);
        }
        if (paramNames.has(name)) {
          throw new Error(`Route #${index} in ${sourceFile} has duplicate parameter ":${name}".`);
        }
        paramNames.add(name);
        compiledSegments.push({ isParam: true, name });
        normalizedSegments.push(':*');
        paramCount += 1;
      } else {
        compiledSegments.push({ isParam: false, literal: seg });
        normalizedSegments.push(seg);
        literalCount += 1;
      }
    }

    const isStatic = paramCount === 0;
    const normalizedKey = `/${normalizedSegments.join('/')}`;

    return {
      kind: 'string',
      pattern,
      normalizedKey,
      tier: isStatic ? 0 : 1,
      literalCount,
      paramCount,
      segmentCount: compiledSegments.length,
      match(pathname) {
        if (isStatic) {
          return pathname === pattern ? { rawParams: {}, match: null } : null;
        }
        if (!pathname.startsWith('/')) return null;
        const parts = pathname.split('/').slice(1);
        if (parts.length !== compiledSegments.length) return null;
        const rawParams = {};
        for (let i = 0; i < compiledSegments.length; i++) {
          const spec = compiledSegments[i];
          const actual = parts[i];
          if (spec.isParam) {
            if (!actual) return null;
            rawParams[spec.name] = actual;
          } else if (actual !== spec.literal) {
            return null;
          }
        }
        return { rawParams, match: null };
      },
    };
  }

  if (pattern instanceof RegExp) {
    if (pattern.global || pattern.sticky) {
      throw new Error(`Route #${index} in ${sourceFile} RegExp path must not use /g or /y flags.`);
    }
    return {
      kind: 'regexp',
      pattern,
      normalizedKey: `re:${pattern.source}/${pattern.flags}`,
      tier: 2,
      literalCount: 0,
      paramCount: 0,
      segmentCount: 0,
      match(pathname) {
        const m = pattern.exec(pathname);
        if (!m) return null;
        const rawParams = m.groups ? { ...m.groups } : {};
        return { rawParams, match: m };
      },
    };
  }

  throw new Error(`Route #${index} in ${sourceFile} must have a string or RegExp path.`);
}

export function compileRoute(def, sourceFile, index = 0, order = 0) {
  if (!def || typeof def !== 'object') {
    throw new Error(`Route #${index} in ${sourceFile} must be an object.`);
  }
  if (typeof def.handler !== 'function') {
    throw new Error(`Route #${index} in ${sourceFile} must define a handler function.`);
  }
  const methods = normalizeMethods(def.method, sourceFile, index);
  const compiled = compilePattern(def.path, sourceFile, index);
  const paramLabels =
    def.paramLabels && typeof def.paramLabels === 'object' ? { ...def.paramLabels } : {};

  return {
    sourceFile,
    methods,
    handler: def.handler,
    paramLabels,
    order,
    ...compiled,
  };
}

function compareRoutes(a, b) {
  if (a.tier !== b.tier) return a.tier - b.tier;
  if (a.literalCount !== b.literalCount) return b.literalCount - a.literalCount;
  if (a.paramCount !== b.paramCount) return a.paramCount - b.paramCount;
  if (a.segmentCount !== b.segmentCount) return b.segmentCount - a.segmentCount;
  return a.order - b.order;
}

function sortAllowMethods(methodsSet) {
  const list = [...methodsSet];
  list.sort((a, b) => {
    const ia = METHOD_ORDER.indexOf(a);
    const ib = METHOD_ORDER.indexOf(b);
    if (ia !== -1 && ib !== -1) return ia - ib;
    if (ia !== -1) return -1;
    if (ib !== -1) return 1;
    return a.localeCompare(b, 'en');
  });
  return list;
}

async function listRouteFiles(dir) {
  const entries = await fs.readdir(dir, { withFileTypes: true });
  return entries
    .filter(
      (entry) =>
        entry.isFile() &&
        entry.name.endsWith('.mjs') &&
        !entry.name.startsWith('_') &&
        !entry.name.startsWith('.')
    )
    .map((entry) => entry.name)
    .sort((a, b) => a.localeCompare(b, 'en'));
}

async function importRouteModules(dir, files) {
  return Promise.all(
    files.map(async (fileName) => {
      const filePath = path.join(dir, fileName);
      try {
        const mod = await import(pathToFileURL(filePath).href);
        return { fileName, mod };
      } catch (err) {
        throw new Error(
          `Failed to load route module ${fileName}: ${err?.message || err}`,
          { cause: err }
        );
      }
    })
  );
}

function compileRouteModules(loaded) {
  const compiled = [];
  const registered = new Map();
  let order = 0;

  for (const { fileName, mod } of loaded) {
    const defs = Array.isArray(mod.routes)
      ? mod.routes
      : Array.isArray(mod.default)
        ? mod.default
        : null;

    if (!defs) {
      throw new Error(`Route module ${fileName} must export a routes array.`);
    }

    for (let i = 0; i < defs.length; i++) {
      const route = compileRoute(defs[i], fileName, i, order++);
      for (const method of route.methods) {
        const key = `${method} ${route.normalizedKey}`;
        const prev = registered.get(key);
        if (prev) {
          throw new Error(
            `Duplicate route ${method} ${route.pattern} in ${fileName} (already registered in ${prev}).`
          );
        }
        registered.set(key, fileName);
      }
      compiled.push(route);
    }
  }

  compiled.sort(compareRoutes);
  return Object.freeze(compiled);
}

/**
 * Discover and load all route modules from `routesDir` (every `*.mjs` file
 * whose name does not start with `_` or `.`).
 */
export async function loadRoutes(routesDir = DEFAULT_ROUTES_DIR) {
  const dir = path.resolve(routesDir);
  const files = await listRouteFiles(dir);
  const loaded = await importRouteModules(dir, files);
  return compileRouteModules(loaded);
}

/**
 * Load a fast boot subset of routes before listening, then load the remaining
 * route modules in parallel in the background. Any request that does not match
 * a boot route transparently awaits `loadRest()` before dispatching against
 * the full sorted route table.
 */
export async function loadRoutesTwoTier(bootFileNames, routesDir = DEFAULT_ROUTES_DIR, { hints = [] } = {}) {
  const dir = path.resolve(routesDir);
  const files = await listRouteFiles(dir);
  const bootSet = new Set(bootFileNames);
  const bootFiles = files.filter((f) => bootSet.has(f));
  const restFiles = files.filter((f) => !bootSet.has(f));
  const loadedByFile = new Map();
  const pendingByFile = new Map();
  const loadOne = (fileName) => {
    if (loadedByFile.has(fileName)) return Promise.resolve(loadedByFile.get(fileName));
    if (!pendingByFile.has(fileName)) {
      pendingByFile.set(
        fileName,
        importRouteModules(dir, [fileName]).then(
          ([item]) => {
            loadedByFile.set(fileName, item);
            pendingByFile.delete(fileName);
            return item;
          },
          (err) => {
            pendingByFile.delete(fileName);
            throw err;
          }
        )
      );
    }
    return pendingByFile.get(fileName);
  };

  const bootLoaded = await Promise.all(bootFiles.map(loadOne));
  let activeRoutes = compileRouteModules(bootLoaded);

  if (restFiles.length === 0) {
    return {
      bootRoutes: activeRoutes,
      fullRoutes: activeRoutes,
      loadRest: () => Promise.resolve(activeRoutes),
      warmRest: () => Promise.resolve(activeRoutes),
      resolve: () => Promise.resolve(activeRoutes),
    };
  }

  let fullRoutes = null;
  let restPromise = null;
  const rebuildActive = () => {
    const present = files.filter((f) => loadedByFile.has(f)).map((f) => loadedByFile.get(f));
    activeRoutes = compileRouteModules(present);
    if (present.length === files.length) fullRoutes = activeRoutes;
    return activeRoutes;
  };
  const loadRest = () => {
    if (fullRoutes) return Promise.resolve(fullRoutes);
    if (!restPromise) {
      restPromise = Promise.all(restFiles.map(loadOne)).then(
        () => rebuildActive(),
        (err) => {
          restPromise = null;
          throw err;
        }
      );
    }
    return restPromise;
  };

  let warmPromise = null;
  const warmRest = ({ shouldPause } = {}) => {
    if (fullRoutes) return Promise.resolve(fullRoutes);
    if (warmPromise) return warmPromise;
    warmPromise = (async () => {
      for (const fileName of restFiles) {
        if (fullRoutes) return fullRoutes;
        if (loadedByFile.has(fileName)) continue;
        if (typeof shouldPause === 'function' && shouldPause()) return activeRoutes;
        await loadOne(fileName);
        rebuildActive();
        await nextTurn();
      }
      return fullRoutes || activeRoutes;
    })().finally(() => {
      warmPromise = null;
    });
    return warmPromise;
  };

  const resolve = async (method, pathname) => {
    if (fullRoutes) return fullRoutes;
    if (hasRouteMatch(activeRoutes, method, pathname)) return activeRoutes;
    for (const [prefix, fileName] of hints) {
      if ((pathname === prefix || pathname.startsWith(`${prefix}/`)) && restFiles.includes(fileName) && !loadedByFile.has(fileName)) {
        await loadOne(fileName);
        rebuildActive();
        if (hasRouteMatch(activeRoutes, method, pathname)) return activeRoutes;
      }
    }
    return loadRest();
  };

  return {
    bootRoutes: activeRoutes,
    get fullRoutes() {
      return fullRoutes;
    },
    loadRest,
    warmRest,
    resolve,
  };
}

/** Whether `routes` has an exact method + path match for `(method, pathname)`. */
export function hasRouteMatch(routes, method, pathname) {
  const upper = String(method || 'GET').toUpperCase();
  for (const route of routes) {
    if (route.methods.includes(upper) && route.match(pathname)) return true;
  }
  return false;
}

/**
 * Match and dispatch an `/api/**` request against a compiled route table.
 */
export async function dispatchApi(routes, req, res, parsedUrl, archiveDir) {
  const method = (req.method || 'GET').toUpperCase();
  const pathname = parsedUrl.pathname;
  const allowedMethods = new Set();

  for (const route of routes) {
    const matched = route.match(pathname);
    if (!matched) continue;

    if (route.methods.includes(method)) {
      const params = {};
      if (route.kind === 'string') {
        for (const [key, rawValue] of Object.entries(matched.rawParams)) {
          params[key] = decodeParam(rawValue, route.paramLabels[key] || key);
        }
      } else {
        Object.assign(params, matched.rawParams);
      }

      const ctx = {
        archiveDir,
        method,
        pathname,
        url: parsedUrl,
        query: parsedUrl.searchParams,
        params,
        match: matched.match,
        httpError,
        sendJson,
        readRawBody,
        readJsonBody,
      };

      await route.handler(req, res, ctx);
      return;
    }

    for (const m of route.methods) {
      allowedMethods.add(m);
    }
  }

  if (allowedMethods.size > 0) {
    sendJson(
      res,
      405,
      { error: 'Method not allowed.' },
      { Allow: sortAllowMethods(allowedMethods).join(', ') }
    );
    return;
  }

  sendJson(res, 404, { error: 'Unknown API endpoint.' });
}
