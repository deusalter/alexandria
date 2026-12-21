/* Legenda — util.js : small shared helpers. Everything hangs off window.LG. */
(function () {
  'use strict';
  const LG = (window.LG = window.LG || {});

  /* deterministic random */
  LG.rng = function (seed) {
    let a = seed >>> 0;
    return function () {
      a |= 0; a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  };
  LG.hash = function (str) {
    let h = 2166136261;
    for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
    return h >>> 0;
  };
  LG.clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  LG.lerp = (a, b, t) => a + (b - a) * t;
  LG.smooth = (t) => { t = LG.clamp(t, 0, 1); return t * t * (3 - 2 * t); };

  /* smooth 1-D value noise, period-free enough for jitter */
  LG.noise1 = function (x, seed) {
    const i = Math.floor(x), f = x - i;
    const h = (n) => { let v = Math.imul((n ^ seed) | 0, 0x27d4eb2d); v ^= v >>> 15; v = Math.imul(v, 0x85ebca6b); v ^= v >>> 13; return ((v >>> 0) / 4294967296) * 2 - 1; };
    const u = f * f * (3 - 2 * f);
    return h(i) * (1 - u) + h(i + 1) * u;
  };

  /* DOM */
  LG.el = function (tag, attrs, kids) {
    const e = document.createElement(tag);
    if (attrs) for (const k in attrs) {
      const v = attrs[k];
      if (v == null || v === false) continue;
      if (k === 'class') e.className = v;
      else if (k === 'html') e.innerHTML = v;
      else if (k === 'text') e.textContent = v;
      else if (k === 'style' && typeof v === 'object') Object.assign(e.style, v);
      else if (k.startsWith('on') && typeof v === 'function') e.addEventListener(k.slice(2), v);
      else e.setAttribute(k, v === true ? '' : v);
    }
    // a reference that is followed by script is still a link: it takes focus and answers Enter
    if (tag === 'a' && !e.hasAttribute('href')) { e.setAttribute('tabindex', '0'); e.setAttribute('role', 'link'); }
    if (kids != null) (Array.isArray(kids) ? kids : [kids]).forEach((c) => { if (c != null && c !== false) e.append(c.nodeType ? c : document.createTextNode(String(c))); });
    return e;
  };
  LG.$ = (sel, root) => (root || document).querySelector(sel);
  LG.$$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));
  LG.esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  /* light markdown used by the corpus: *italics* only */
  LG.md = (s) => LG.esc(s).replace(/\*([^*]+)\*/g, '<em>$1</em>');
  LG.sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  LG.raf = () => new Promise((r) => requestAnimationFrame(r));
  LG.reduced = () => window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  /* palette is read from CSS custom properties so day / night stay in one place */
  LG.css = function (name) { return getComputedStyle(document.documentElement).getPropertyValue(name).trim(); };
  LG.isNight = () => document.documentElement.classList.contains('night');
  LG.ink = function (who) {
    const map = { book: '--ink', human: '--blue', ines: '--blue', claude: '--rose', codex: '--viridian', antigravity: '--orange', correspondent: '--sepia', archive: '--graphite' };
    return LG.css(map[who] || '--graphite');
  };
  LG.hexA = function (hex, a) {
    hex = hex.replace('#', '');
    if (hex.length === 3) hex = hex.split('').map((c) => c + c).join('');
    const n = parseInt(hex, 16);
    return 'rgba(' + ((n >> 16) & 255) + ',' + ((n >> 8) & 255) + ',' + (n & 255) + ',' + a + ')';
  };
  LG.rgb = function (hex) {
    hex = hex.replace('#', '');
    if (hex.length === 3) hex = hex.split('').map((c) => c + c).join('');
    const n = parseInt(hex, 16);
    return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
  };

  LG.A = window.ALEXANDRIA;
  LG.agentIds = ['claude', 'codex', 'antigravity'];
  LG.fmtDate = (iso) => (LG.A ? LG.A.formatDate(iso) : iso);
  LG.year = (iso) => +String(iso).slice(0, 4);
})();
