/* Zwischenraum — core: namespace, helpers, materials (hessian, grain), router, rebate, lamp, flying prints.
   Classic script. Everything hangs off window.Z. */
(function () {
  'use strict';
  const A = window.ALEXANDRIA;
  const Z = window.Z = { A, views: {}, state: { lamp: 'lamp', route: null }, tex: {} };

  /* ---------- small helpers ---------- */
  Z.esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  /* light markdown: *italics* only (the corpus uses nothing else) */
  Z.md = (s) => Z.esc(s).replace(/\*([^*]+)\*/g, '<em>$1</em>');
  Z.h = function (tag, attrs, ...kids) {
    const m = tag.match(/^([a-z0-9]+)?((?:[.#][\w-]+)*)$/i);
    const el = document.createElement(m[1] || 'div');
    (m[2].match(/[.#][\w-]+/g) || []).forEach((t) => t[0] === '.' ? el.classList.add(t.slice(1)) : (el.id = t.slice(1)));
    if (attrs && (typeof attrs !== 'object' || attrs.nodeType || Array.isArray(attrs))) { kids.unshift(attrs); attrs = null; }
    for (const k in attrs || {}) {
      const v = attrs[k];
      if (v == null || v === false) continue;
      if (k === 'html') el.innerHTML = v;
      else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
      else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else if (k === 'data') for (const d in v) el.dataset[d] = v[d];
      else el.setAttribute(k, v === true ? '' : v);
    }
    const add = (c) => { if (c == null || c === false) return; if (Array.isArray(c)) c.forEach(add); else el.append(c.nodeType ? c : document.createTextNode(String(c))); };
    kids.forEach(add);
    return el;
  };
  Z.$ = (s, r) => (r || document).querySelector(s);
  Z.$$ = (s, r) => Array.from((r || document).querySelectorAll(s));
  Z.hash = (s) => { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; };
  Z.rng = (seed) => { let a = (typeof seed === 'string' ? Z.hash(seed) : seed) >>> 0; return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; };
  Z.clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  Z.lerp = (a, b, t) => a + (b - a) * t;
  const ROM = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI', 'XII'];
  /* archival date: 17 III 2019 */
  Z.rdate = (iso) => { if (!iso) return ''; const [y, m, d] = iso.slice(0, 10).split('-').map(Number); return `${d} ${ROM[m - 1]} ${y}`; };
  Z.rdateShort = (iso) => { const [y, m, d] = iso.slice(0, 10).split('-').map(Number); return `${d}.${ROM[m - 1]}.${String(y).slice(2)}`; };
  Z.roman = (n) => { const t = [[1000, 'M'], [900, 'CM'], [500, 'D'], [400, 'CD'], [100, 'C'], [90, 'XC'], [50, 'L'], [40, 'XL'], [10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I']]; let s = ''; for (const [v, r] of t) while (n >= v) { s += r; n -= v; } return s; };
  Z.words = (n) => n.toLocaleString('en-GB');
  Z.wait = (ms) => new Promise((r) => setTimeout(r, ms));
  Z.frame = () => new Promise((r) => requestAnimationFrame(() => r()));

  /* ---------- provenance ---------- */
  Z.AGENTS = {
    claude: { id: 'claude', name: 'Claude Code', short: 'Claude', handle: '@claude', notch: 'v', key: 'cl', toner: 'selenium' },
    codex: { id: 'codex', name: 'Codex', short: 'Codex', handle: '@codex', notch: 'sq', key: 'cx', toner: 'cyan' },
    antigravity: { id: 'antigravity', name: 'Antigravity', short: 'Antigravity', handle: '@antigravity', notch: 'rd', key: 'ag', toner: 'gold' },
  };
  Z.prov = (id) => A.provenanceOf(id);
  /* the notch code: an agent's signature, cut into the edge of its film. Returned as an inline SVG. */
  Z.notch = (agent, size) => {
    const s = size || 12, k = Z.AGENTS[agent] ? Z.AGENTS[agent].notch : 'v';
    let p = '';
    /* each notch: the bite (filled with cloth) and the cut edge (an open stroke) */
    const cut = (d) => `<path class="bite" d="${d} Z"/><path class="cut" d="${d}"/>`;
    if (k === 'v') p = cut('M0.5 -1 L0.5 0 L7 9 L13.5 0 L13.5 -1');
    if (k === 'sq') p = cut('M0 -1 V7 H5.5 V-1') + cut('M8.5 -1 V7 H14 V-1');
    if (k === 'rd') p = cut('M0 -1 V0 A3 3.6 0 0 0 6 0 V-1') + cut('M7.5 -1 V0 A3 3.6 0 0 0 13.5 0 V-1') + cut('M15 -1 V0 A3 3.6 0 0 0 21 0 V-1');
    const w = k === 'rd' ? 21 : 14;
    return `<svg class="notch notch-${agent}" viewBox="0 -1 ${w} 10" overflow="visible" width="${(w / 9 * s * 0.75).toFixed(1)}" height="${(s * 0.75).toFixed(1)}" aria-label="${agent}">${p}</svg>`;
  };
  /* the edges of a sheet of film: clear base lit from behind, with the maker's edge printing dark on it,
     and the agent's notch code cut out of the top edge, big enough to read as a signature */
  const STOCK = { claude: 'SELENIUM 5063', codex: 'MICROFILM 2468', antigravity: 'SCREEN 7302' };
  Z.filmEdge = (agent, date, extra) => { const a = Z.AGENTS[agent] || { name: agent };
    return '<div class="fedge"><span class="cutout">' + Z.notch(agent, 19) + '</span><b>' + a.name + '</b><span>' + Z.rdateShort(date) + '</span><span class="sp"></span>' + (extra || '') + '</div>'; };
  Z.filmFoot = (agent) => '<div class="ffoot"><span>' + (STOCK[agent] || '') + '</span><span class="sp"></span><span>SAFETY FILM</span><span class="sp"></span><span>▸ ' + (agent === 'codex' ? '2' : agent === 'antigravity' ? '3' : '1') + 'A</span></div>';
  /* short human label for any corpus id, in furniture register */
  Z.label = (id) => {
    const e0 = A.entry(id); if (!e0) return id;
    const e = { type: e0.type, item: e0.item, parent: e0.parent ? A.get(e0.parent) : null }, it = e.item;
    switch (e.type) {
      case 'block': { const t = e.parent; return `${A.get(t.workId).short} · ${t.short} · ¶${it.n}`; }
      case 'footnote': return `${A.get(e.parent.workId).short} · ${e.parent.short} · note ${it.mark}`;
      case 'text': return `${A.get(it.workId).short} · ${it.short}`;
      case 'passage': return `${A.get(it.workId).short} · ${it.loc.split(' (')[0]}`;
      case 'chapter': return `${A.get(it.manuscriptId).title} · ${it.n} · ${it.title}`;
      case 'memory': return `${it.kind.replace('-', ' ')} · ${Z.rdate(it.date)} · ${it.title}`;
      case 'work': return it.short;
      case 'manuscript': return it.title;
      case 'annotation': return `her note · ${Z.rdate(it.date)}`;
      case 'character': return it.name;
      default: return A.label(id);
    }
  };

  /* ---------- materials ---------- */
  /* hessian: a plain weave with slubs. Black is a cloth here. */
  function hessian(dark) {
    const P = 6, N = 128, S = P * N, c = document.createElement('canvas'); c.width = c.height = S;
    const ctx = c.getContext('2d'), img = ctx.createImageData(S, S), d = img.data, r = Z.rng(dark ? 41 : 43);
    const warp = new Float32Array(N), weft = new Float32Array(N), wo = new Float32Array(N), fo = new Float32Array(N);
    const wf = new Float32Array(N), wp = new Float32Array(N), ff = new Float32Array(N), fp = new Float32Array(N), TAU = Math.PI * 2;
    for (let i = 0; i < N; i++) { wf[i] = TAU * (2 + ((r() * 5) | 0)) / S; ff[i] = TAU * (2 + ((r() * 5) | 0)) / S; wp[i] = r() * TAU; fp[i] = r() * TAU; }
    for (let i = 0; i < N; i++) { warp[i] = 0.55 + r() * 0.75; weft[i] = 0.5 + r() * 0.8; wo[i] = (r() - 0.5) * 1.6; fo[i] = (r() - 0.5) * 1.6; if (r() < 0.05) warp[i] *= 1.5; if (r() < 0.05) weft[i] *= 1.55; }
    const base = dark ? [13, 13, 12] : [203, 199, 189], amp = dark ? 17 : -26, gap = dark ? -7 : -34;
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
      const cx = (x / P) | 0, cy = (y / P) | 0;
      const fx = ((x + wo[cy]) % P + P) % P / P, fy = ((y + fo[cx]) % P + P) % P / P;
      const over = ((cx + cy) & 1) === 0;
      const pw = Math.sin(fx * Math.PI), pf = Math.sin(fy * Math.PI);
      /* each thread swells and thins along its length */
      const wl = 0.72 + 0.4 * Math.sin(y * wf[cx] + wp[cx]) * Math.sin(y * 0.013 + wp[cx] * 2), fl = 0.72 + 0.4 * Math.sin(x * ff[cy] + fp[cy]) * Math.sin(x * 0.011 + fp[cy] * 2);
      let v = over ? Math.pow(pw, 0.7 / wl) * (0.45 + 0.55 * pf) * warp[cx] * wl : Math.pow(pf, 0.7 / fl) * (0.45 + 0.55 * pw) * weft[cy] * fl;
      const hole = (1 - pw) * (1 - pf);            // the dark between threads
      let l = v * amp + hole * hole * gap * 2.2 + (r() - 0.5) * (dark ? 5 : 9);
      const i = (y * S + x) * 4;
      d[i] = base[0] + l * 1.04; d[i + 1] = base[1] + l; d[i + 2] = base[2] + l * 0.93; d[i + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
    return c.toDataURL('image/png');
  }
  /* photographic grain: a neutral noise tile laid over prints with overlay blending */
  function grain(seed, amp, size) {
    const S = size || 256, c = document.createElement('canvas'); c.width = c.height = S;
    const ctx = c.getContext('2d'), img = ctx.createImageData(S, S), d = img.data, r = Z.rng(seed);
    for (let i = 0; i < S * S; i++) {
      const n = (r() + r() + r() - 1.5) / 1.5;             // roughly gaussian
      const v = 128 + n * amp;
      d[i * 4] = d[i * 4 + 1] = d[i * 4 + 2] = v; d[i * 4 + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
    return c.toDataURL('image/png');
  }
  Z.buildMaterials = () => {
    const root = document.documentElement.style;
    root.setProperty('--hessian-dark', `url(${hessian(true)})`);
    root.setProperty('--hessian-light', `url(${hessian(false)})`);
    root.setProperty('--grain', `url(${grain(5, 46)})`);
    root.setProperty('--grain-fine', `url(${grain(9, 22)})`);
  };

  /* ---------- router ---------- */
  const ROUTES = {
    'library': 'library', 'reader': 'reader', 'studio': 'studio', 'summon': 'summon',
    'human-memory': 'memory', 'agent-memory': 'agents', 'discovery': 'discovery', 'graph': 'graph',
  };
  Z.parse = (hash) => {
    const raw = (hash || '').replace(/^#/, '') || 'library';
    const [path, qs] = raw.split('?');
    const parts = path.split('/').map(decodeURIComponent);
    const name = parts.shift();
    const q = {}; (qs || '').split('&').filter(Boolean).forEach((kv) => { const [k, v] = kv.split('='); q[k] = decodeURIComponent(v == null ? '1' : v); });
    /* ids such as ms-unlit/07 contain a slash: rejoin */
    return { name: ROUTES[name] ? name : 'library', args: parts, arg: parts.join('/'), q };
  };
  let current = null, navToken = 0;
  Z.go = (hash, opts) => {
    if (opts && opts.replace) history.replaceState(null, '', '#' + hash.replace(/^#/, ''));
    else location.hash = hash;
    if (opts && opts.replace) route();
  };
  async function route() {
    const token = ++navToken, r = Z.parse(location.hash), view = Z.$('#view');
    if (r.q.lamp) Z.setLamp(r.q.lamp);
    Z.closeContact && Z.closeContact(true);
    /* same view asked to update in place (e.g. reader -> summon on the same leaf) */
    if (current && current.name === ROUTES[r.name] && current.inst.update && current.inst.update(r) !== false) { Z.state.route = r; Z.rebate(); return; }
    document.body.classList.add('dark-between');
    if (current) { await Z.wait(150); if (token !== navToken) return; try { current.inst.unmount && current.inst.unmount(); } catch (e) { console.error(e); } }
    view.innerHTML = ''; view.className = 'v-' + ROUTES[r.name];
    document.body.dataset.view = ROUTES[r.name];
    Z.state.route = r;
    const inst = Z.views[ROUTES[r.name]](view, r);
    current = { name: ROUTES[r.name], inst: inst || {} };
    Z.rebate();
    await Z.frame(); await Z.frame();
    document.body.classList.remove('dark-between');
    window.dispatchEvent(new CustomEvent('z:arrived', { detail: r }));
  }
  Z.route = route;
  Z.current = () => current;

  /* ---------- the rebate: film-edge lettering, the only persistent chrome ---------- */
  Z.rebateText = '';
  Z.setRebate = (t) => { Z.rebateText = t; const e = Z.$('#rebate .where'); if (e) e.innerHTML = t; };
  Z.rebate = () => {
    const r = Z.state.route || Z.parse(location.hash), el = Z.$('#rebate');
    const fr = (code, hash, title, on) => `<a class="fr${on ? ' on' : ''}" href="#${hash}" title="${title}">${code}</a>`;
    const n = r.name, dn = n === 'discovery' ? (r.arg || 'd-01') : null;
    const dNum = (d) => parseInt(d.id.slice(2), 10);
    const tafeln = A.discoveries.map((d) => `<a class="fr t s-${d.status}${dn === d.id ? ' on' : ''}" href="#discovery/${d.id}" title="Tafel ${dNum(d)} · ${Z.esc(d.title)} · ${d.status}">${dNum(d)}</a>`).join('');
    el.innerHTML =
      `<span class="mark">ALEXANDRIA</span><span class="where">${Z.rebateText}</span>` +
      `<nav class="frames">` +
      fr('A', 'graph', 'Tafel A · the atlas entire (graph)', n === 'graph') +
      fr('B', 'library', 'Tafel B · Bibliothek (library)', n === 'library') +
      fr('C', 'human-memory', 'Tafel C · Mnemosyne (human memory)', n === 'human-memory') +
      fr('N', 'agent-memory', 'N · the negative file (agent memory)', n === 'agent-memory') +
      `<i class="gap"></i>` +
      fr('T¹', 'reader', 'Tisch · the book', n === 'reader' || (n === 'summon')) +
      fr('T²', 'studio', 'Tisch · the manuscript', n === 'studio') +
      `<i class="gap"></i><span class="tafeln">${tafeln}</span></nav>` +
      `<button class="sheet" title="Contact sheet (Space)">CONTACT&nbsp;SHEET<kbd>␣</kbd></button>` +
      `<span class="wedge" title="Lamp: night · lamp · daylight (L)"><button data-l="night"></button><button data-l="lamp"></button><button data-l="day"></button></span>`;
    Z.$$('.wedge button', el).forEach((b) => { b.classList.toggle('on', b.dataset.l === Z.state.lamp); b.onclick = () => Z.setLamp(b.dataset.l); });
    Z.$('.sheet', el).onclick = () => Z.toggleContact && Z.toggleContact();
  };
  Z.setLamp = (l) => {
    if (!['night', 'lamp', 'day'].includes(l)) return;
    Z.state.lamp = l; document.body.dataset.lamp = l;
    Z.$$('#rebate .wedge button').forEach((b) => b.classList.toggle('on', b.dataset.l === l));
    window.dispatchEvent(new CustomEvent('z:lamp', { detail: l }));
  };

  /* ---------- flying print: a thing that is re-pinned from one plate to another ---------- */
  /* from/to: DOMRects (or elements). node: an element to clone (or html). Returns a promise. */
  Z.reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
  Z.fly = (from, to, node, opts) => {
    opts = opts || {};
    const fr = from.getBoundingClientRect ? from.getBoundingClientRect() : from;
    const tr = to.getBoundingClientRect ? to.getBoundingClientRect() : to;
    const host = Z.$('#fly'), g = Z.h('.flier' + (opts.cls ? '.' + opts.cls : ''));
    if (typeof node === 'string') g.innerHTML = node; else if (node) g.append(node.cloneNode(true));
    Object.assign(g.style, { left: fr.left + 'px', top: fr.top + 'px', width: fr.width + 'px', height: fr.height + 'px' });
    host.append(g);
    const sx = tr.width / Math.max(1, fr.width), sy = tr.height / Math.max(1, fr.height);
    const a = g.animate([
      { transform: 'translate(0,0) scale(1)', opacity: 1 },
      { transform: `translate(${tr.left - fr.left}px, ${tr.top - fr.top}px) scale(${opts.keepSize ? 1 : sx}, ${opts.keepSize ? 1 : sy})`, opacity: opts.fade == null ? 1 : opts.fade },
    ], { duration: opts.ms || 620, easing: 'cubic-bezier(.5,.05,.2,1)', fill: 'forwards' });
    return a.finished.then(() => { if (!opts.hold) g.remove(); return g; });
  };
  /* carry something across a route change: store a rect+html, the next view may claim it */
  Z.carry = null;

  /* ---------- what she has done in this room is kept: fixed glosses, pencil notes, verdicts ----------
     In memory for the session and in localStorage between visits. ?fresh clears it. */
  Z.store = (() => {
    const KEY = 'zwischenraum-r2'; let d = { residues: [], notes: [] };
    try { if (/[?&]fresh\b/.test(location.hash)) localStorage.removeItem(KEY); const raw = localStorage.getItem(KEY); if (raw) d = Object.assign(d, JSON.parse(raw)); } catch (e) { /* private mode: memory only */ }
    const save = () => { try { localStorage.setItem(KEY, JSON.stringify(d)); } catch (e) { /* ignore */ } };
    return {
      residues: (doc) => d.residues.filter((r) => r.doc === doc),
      addResidue: (doc, s, struck) => { d.residues.push({ doc, s, struck: !!struck }); save(); },
      notes: (doc) => d.notes.filter((n) => n.doc === doc),
      addNote: (doc, n) => { d.notes.push(Object.assign({ doc }, n)); save(); },
      setNote: (doc, key, text) => { const n = d.notes.find((x) => x.doc === doc && x.key === key); if (n) { n.text = text; save(); } },
    };
  })();

  /* ---------- the way back: where the app sent her, Esc returns ---------- */
  Z.sent = null;
  Z.send = (hash, label) => { Z.sent = { from: location.hash.replace(/^#/, ''), to: hash.replace(/^#/, '').split('?')[0], label: label || '' }; Z.go(hash); };

  /* ---------- keys ---------- */
  Z.keys = [];           // view-level handlers: (e) => true if handled
  Z.typing = (e) => { const t = e.target; return t && (t.isContentEditable || /^(INPUT|TEXTAREA)$/.test(t.tagName)); };
  window.addEventListener('keydown', (e) => {
    if (e.defaultPrevented) return;
    for (let i = Z.keys.length - 1; i >= 0; i--) if (Z.keys[i](e) === true) { e.preventDefault(); return; }
    if (Z.typing(e) || e.ctrlKey || e.metaKey || e.altKey) return;
    const k = e.key;
    if (k === 'Escape' && Z.sent && location.hash.replace(/^#/, '').split('?')[0] === Z.sent.to) { const back = Z.sent.from; Z.sent = null; Z.go(back); return; }
    const onTable = ['reader', 'studio', 'summon'].includes(document.body.dataset.view);
    if ((k === ' ' && !onTable) || k === ';') { e.preventDefault(); Z.toggleContact && Z.toggleContact(); }
    else if (k === 'l' || k === 'L') Z.setLamp({ night: 'lamp', lamp: 'day', day: 'night' }[Z.state.lamp]);
    else if (k === 'A') { const c = current && current.inst && current.inst.table; Z.go(c && c.doc ? 'graph?focus=' + c.doc.id + '&rise=1' : 'graph'); } else if (k === 'B') Z.go('library'); else if (k === 'C') Z.go('human-memory');
    else if (k === 'N') Z.go('agent-memory'); else if (k === 'T') Z.go('reader'); else if (k === 'M') Z.go('studio');
    else if (k === 'D') Z.go('discovery');
  });
})();
