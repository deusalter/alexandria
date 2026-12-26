// Names that a script uses and nobody declares. Such a script parses, and git may have joined it without a clash, and yet
// it stops with a ReferenceError at that line. acorn reads the script; what a name means is looked up here.
import vm from 'node:vm';
import { parse } from 'acorn';

const names = (list) => list.trim().split(/\s+/);
const LANGUAGE = new Set(vm.runInNewContext('Object.getOwnPropertyNames(globalThis)'));
const NODE = new Set(Object.getOwnPropertyNames(globalThis));
const COMMONJS = names('require module exports __dirname __filename');
const APP = new Set(names('ALEXANDRIA AX'));   // what the app's own page has, for the scripts that look at it
// What a browser gives a page. A name that is missing here fails: when it is the browser's, add it. Not here are names that
// one easily means otherwise, as name, status, event, open, close, find, stop, top and parent: say window.open.
const BROWSER = new Set(names(`
  window self document navigator location history localStorage sessionStorage console crypto performance
  addEventListener removeEventListener dispatchEvent postMessage fetch structuredClone queueMicrotask
  setTimeout clearTimeout setInterval clearInterval requestAnimationFrame cancelAnimationFrame
  getComputedStyle getSelection matchMedia createImageBitmap innerWidth innerHeight devicePixelRatio
  AbortController AbortSignal AudioContext Blob BroadcastChannel CSS CSSFontFaceRule ClipboardEvent ClipboardItem CustomEvent
  CSSStyleSheet DOMMatrix DOMParser DOMRect DocumentTimeline DataTransfer DragEvent Element Event EventSource File FileReader FocusEvent FormData
  HTMLCanvasElement HTMLElement Headers Highlight Image ImageData InputEvent IntersectionObserver KeyboardEvent
  MediaMetadata MessageChannel MouseEvent MutationObserver Node NodeFilter OffscreenCanvas Path2D PointerEvent Range Request
  ResizeObserver Response SVGElement Storage TextDecoder TextEncoder URL URLSearchParams WebGL2RenderingContext
  WebSocket WheelEvent Worker XMLSerializer
`));
const GLOBAL = new Set(names('window globalThis self'));

/**
 * [{ name, line }] of one script, each name where it is used first. place: the folder of app/ it is in. A name that comes
 * from elsewhere all the same is told at the top of the file: /* global one, two *\/
 */
export function undeclared(src, { place = '', module = true, commonjs = false } = {}) {
  const ast = parse(src, { ecmaVersion: 'latest', sourceType: module ? 'module' : 'script', allowHashBang: true, allowReturnOutsideFunction: commonjs });
  const used = [];
  const open = (up, fn = false) => ({ up, fn, names: new Set() });
  const homeOf = (scope) => { while (!scope.fn) scope = scope.up; return scope; }; // where `var` goes

  // Declares what a pattern binds, and looks into its defaults and computed keys.
  function bind(p, to, scope) {
    if (!p) return;
    if (p.type === 'Identifier') to.names.add(p.name);
    else if (p.type === 'ObjectPattern') {
      for (const x of p.properties) {
        if (x.type === 'Property' && x.computed) look(x.key, scope);
        bind(x.type === 'Property' ? x.value : x.argument, to, scope);
      }
    } else if (p.type === 'ArrayPattern') for (const x of p.elements) bind(x, to, scope);
    else if (p.type === 'RestElement') bind(p.argument, to, scope);
    else if (p.type === 'AssignmentPattern') { bind(p.left, to, scope); look(p.right, scope); }
  }
  function each(node, scope, skip = []) {
    for (const key in node) {
      if (skip.includes(key)) continue;
      const v = node[key];
      if (Array.isArray(v)) for (const x of v) look(x, scope);
      else if (v && typeof v.type === 'string') look(v, scope);
    }
  }
  function look(node, scope) {
    if (!node) return;
    switch (node.type) {
      case 'Identifier': used.push({ name: node.name, at: node.start, scope }); return;
      case 'VariableDeclaration':
        for (const d of node.declarations) { bind(d.id, node.kind === 'var' ? homeOf(scope) : scope, scope); look(d.init, scope); }
        return;
      case 'FunctionDeclaration': case 'FunctionExpression': case 'ArrowFunctionExpression': {
        if (node.id && node.type === 'FunctionDeclaration') scope.names.add(node.id.name);
        const own = open(scope, true);
        if (node.id && node.type === 'FunctionExpression') own.names.add(node.id.name);
        if (node.type !== 'ArrowFunctionExpression') own.names.add('arguments');
        for (const p of node.params) bind(p, own, own);
        if (node.body.type === 'BlockStatement') each(node.body, own); else look(node.body, own);
        return;
      }
      case 'ClassDeclaration': case 'ClassExpression': {
        if (node.id && node.type === 'ClassDeclaration') scope.names.add(node.id.name);
        const own = open(scope);
        if (node.id) own.names.add(node.id.name);
        each(node, own, ['id']);
        return;
      }
      case 'MethodDefinition': case 'PropertyDefinition': case 'Property':
        if (node.computed) look(node.key, scope);
        look(node.value, scope);
        return;
      case 'StaticBlock': each(node, open(scope, true)); return;
      case 'BlockStatement': case 'ForStatement': case 'ForInStatement': case 'ForOfStatement': case 'SwitchStatement': each(node, open(scope)); return;
      case 'CatchClause': { const own = open(scope); bind(node.param, own, own); look(node.body, own); return; }
      case 'MemberExpression': look(node.object, scope); if (node.computed) look(node.property, scope); return;
      // What a script puts on the window itself is there for the rest of it, and for the functions it runs in a page.
      case 'AssignmentExpression':
        if (node.left.type === 'MemberExpression' && !node.left.computed && GLOBAL.has(node.left.object.name)) top.names.add(node.left.property.name);
        each(node, scope);
        return;
      case 'CallExpression':
        if (node.callee.object?.name === 'Object' && node.callee.property.name === 'assign' && GLOBAL.has(node.arguments[0]?.name)) {
          for (const x of node.arguments.slice(1)) for (const p of x.properties || []) if (p.key && !p.computed) top.names.add(p.key.name ?? String(p.key.value));
        }
        each(node, scope);
        return;
      case 'LabeledStatement': look(node.body, scope); return;
      case 'BreakStatement': case 'ContinueStatement': case 'MetaProperty': case 'ExportAllDeclaration': return;
      case 'ImportDeclaration': for (const s of node.specifiers) scope.names.add(s.local.name); return;
      case 'ExportNamedDeclaration':
        if (node.declaration) look(node.declaration, scope);
        else if (!node.source) for (const s of node.specifiers) look(s.local, scope);
        return;
      // `typeof x` is how one asks whether there is an x.
      case 'UnaryExpression': if (node.operator !== 'typeof' || node.argument.type !== 'Identifier') look(node.argument, scope); return;
      default: each(node, scope);
    }
  }
  const top = open(null, true);
  each(ast, top);
  const told = [...src.matchAll(/\/\*\s*globals?\s([\w$,\s]+)\*\//g)].flatMap((m) => names(m[1].replaceAll(',', ' ')));
  const known = [LANGUAGE, new Set(told), new Set(commonjs ? COMMONJS : []), ...(place === 'ui' ? [BROWSER] : place === 'server' ? [NODE] : [NODE, BROWSER, APP])], out = new Map();
  for (const { name, at, scope } of used) {
    if (known.some((k) => k.has(name))) continue;
    let s = scope; while (s && !s.names.has(name)) s = s.up;
    if (!s && !out.has(name)) out.set(name, { name, line: src.slice(0, at).split('\n').length });
  }
  return [...out.values()];
}
