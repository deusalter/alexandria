// ui.js — labels, interaction, the specimen slip, search, legend, timing, ambient mode.
import { TYPES, KINDS, PROVS, SEG_CORD } from './data.js';

const $ = (s) => document.querySelector(s);
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const fmt = (n) => n.toLocaleString('en-GB');
const TYPE_WORD = { work: 'oat flake', author: 'husk', passage: 'crumb', note: 'droplet', memory: 'sclerotium', scene: 'sporangium', character: 'sporangium', motif: 'crown', hypothesis: 'bubble', discovery: 'crystal' };
const TYPE_NAME = { work: 'work', author: 'author', passage: 'passage', note: 'note', memory: 'memory', scene: 'scene', character: 'character', motif: 'motif', hypothesis: 'hypothesis', discovery: 'discovery' };
const PROV_NAME = { book: 'the book', human: 'Ines', claude: 'Claude', codex: 'Codex', antigravity: 'Antigravity', correspondent: 'a correspondent' };
const PLATE_MM = 90; // a standard petri dish
const REDUCED = matchMedia('(prefers-reduced-motion: reduce)').matches;
const BODY_TINT = { work: '#cdbf98', passage: '#b9ab84', author: '#5a3a18', note: '#8a7a46', memory: '#8a3c08', scene: '#2c2c30', character: '#3c3c40', motif: '#c27a08', hypothesis: '#1c2430', discovery: '#bfc6b4' };
const esc = (s) => s.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
const clip = (s, n) => { s = String(s); return s.length > n ? s.slice(0, n).replace(/\s+\S*$/, '') + ' …' : s; };

export class UI {
  constructor() {
    this.root = $('#chrome'); this.labels = $('#labels'); this.hudOn = false; this.dirtyLabels = true;
  }
  fail(title, msg) { const f = $('#fail'); f.querySelector('h2').textContent = title; f.querySelector('p').textContent = msg; f.classList.add('on'); }
  loading(text) { const l = $('#loading'); if (l) l.textContent = text; }

  init(ctx) {
    this.ctx = ctx; const { W, P } = ctx;
    document.body.classList.toggle('nohud', P.hud === false && new URLSearchParams(location.search).get('hud') === '0');
    this.hudOn = !!(P.hud && new URLSearchParams(location.search).get('hud') === '1');
    $('#hud').classList.toggle('on', this.hudOn);
    // ---- title plate
    const inocName = W.g.nodes[W.inoc].label;
    $('#plate-no').textContent = `Plate ${String(P.seed).padStart(2, '0')} · n = ${fmt(W.N)} · ${fmt(W.E)} relations`;
    $('#plate-inoc').textContent = `inoculated at ${inocName}` + (P.nAsked > W.N ? ` · asked for ${fmt(P.nAsked)}; the archive grows at most ${fmt(W.N)}` : '');
    // ---- colony labels
    this.colonies = [];
    const order = Array.from({ length: W.C }, (_, c) => c).sort((a, b) => W.csize[b] - W.csize[a]);
    for (const c of order) {
      const d = el('div', 'colony'); const nm = el('div', 'cname', W.g.clusters[c].name);
      const sub = el('div', 'csub', `col. ${String(c + 1).padStart(2, '0')} · ${fmt(W.csize[c])}`);
      d.append(nm, sub); this.labels.append(d); this.colonies.push({ c, el: d, w: 0, h: 0, on: false });
    }
    // ---- node labels (pooled, decluttered with hysteresis)
    this.nodeOrder = Array.from({ length: W.N }, (_, i) => i).sort((a, b) => this.prio(b) - this.prio(a));
    this.shown = new Map(); this.pool = []; this.widthCache = new Float32Array(W.N);
    this.meas = document.createElement('canvas').getContext('2d');
    this.lastDeclutter = 0;
    this.hoverEl = el('div', 'nlabel hover'); this.labels.append(this.hoverEl);
    // ---- scale bar
    this.scale = $('#scale');
    // ---- interaction
    this.bindPointer(); this.bindKeys();
    this.buildLegend();
    if (P.legend === '1') $('#legend').classList.add('on');
    if (P.deco === '0') this.toggleSkeleton();
    // ---- ambient
    this.amb = { on: false, leg: null, dwell: 0, col: 0, sinceForage: 0, captionT: 0, visited: [] };
    if (P.ambient) this.setAmbient(true);
  }

  prio(i) {
    const W = this.ctx.W; const t = TYPES[W.type[i]];
    return W.rad[i] + (W.g.nodes[i].ref ? 1.5 : 0) + (t === 'motif' ? 4 : t === 'work' ? 2 : 0);
  }
  labelText(i) { return this.ctx.W.g.nodes[i].label; }

  loaded(ff) {
    document.body.classList.add('ready');
    this.growing = !ff;
    if (!ff) $('#growth').classList.add('on');
  }

  // ------------------------------------------------------------ pointer
  bindPointer() {
    const { ctx } = this; const cv = document.getElementById('gl'); const cam = ctx.cam;
    let down = null, moved = 0;
    cv.addEventListener('wheel', (e) => {
      e.preventDefault(); this.wake();
      if (cam.fly) cam.fly = null;
      cam.tlz = Math.min(Math.log(ctx.zoomFar * 34), Math.max(Math.log(ctx.zoomFar * 0.6), cam.tlz - e.deltaY * (e.deltaMode ? 0.05 : 0.0016)));
      cam.anchor = { sx: e.clientX, sy: e.clientY, w: ctx.toWorld(e.clientX, e.clientY) };
    }, { passive: false });
    cv.addEventListener('pointerdown', (e) => { this.wake(); down = { x: e.clientX, y: e.clientY }; moved = 0; cam.drag = true; cam.fly = null; cam.anchor = null; cam.vx = cam.vy = 0; cv.setPointerCapture(e.pointerId); });
    cv.addEventListener('pointermove', (e) => {
      this.mouse = { x: e.clientX, y: e.clientY };
      if (this.amb.on && (Math.abs(e.movementX) + Math.abs(e.movementY) > 2)) this.wake();
      if (cam.drag && down) {
        const dx = -e.movementX / cam.z, dy = e.movementY / cam.z; cam.x += dx; cam.y += dy; moved += Math.abs(e.movementX) + Math.abs(e.movementY);
        const dt = Math.max(1 / 240, this.lastDt || 1 / 60); cam.vx += (dx / dt - cam.vx) * 0.35; cam.vy += (dy / dt - cam.vy) * 0.35;
        return;
      }
      this.hoverWant = ctx.pick(e.clientX, e.clientY); this.hoverSince = performance.now();
    });
    cv.addEventListener('pointerup', (e) => {
      cam.drag = false; if (!down) return;
      if (moved < 5) { cam.vx = cam.vy = 0; const i = ctx.pick(e.clientX, e.clientY); if (i >= 0) this.select(i, true); else this.deselect(); }
      down = null;
    });
    cv.addEventListener('pointerleave', () => { this.hoverWant = -1; this.hoverSince = performance.now(); });
  }

  // ------------------------------------------------------------ keys
  bindKeys() {
    const { ctx } = this; const cam = ctx.cam;
    addEventListener('keydown', (e) => {
      if (e.target && e.target.tagName === 'INPUT') return;
      const k = e.key;
      if (this.amb.on && !(k === 'a' || k === 'A') && !e.metaKey && !e.ctrlKey && k !== 'Shift') { this.setAmbient(false); return; }
      if (this.leafOn) { if (k === 'Escape' || k === 'Backspace') { this.rise(); e.preventDefault(); } return; }
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      // arrows and W/S/Q/E pan (A and D belong to ambient and decoration, as the brief assigns them)
      const dir = { ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down', w: 'up', s: 'down', q: 'left', e: 'right', W: 'up', S: 'down', Q: 'left', E: 'right' }[k];
      if (dir) { cam.keys.add(dir); cam.fly = null; e.preventDefault(); return; }
      switch (k) {
        case 'd': case 'D': this.toggleSkeleton(); break;
        case '+': case '=': cam.tlz += 0.45; cam.anchor = null; cam.fly = null; break;
        case '-': case '_': cam.tlz -= 0.45; cam.anchor = null; cam.fly = null; break;
        case '0': case 'Home': this.deselect(); ctx.flyTo(ctx.farView(), 0.9); break;
        case '/': e.preventDefault(); this.openSearch(); break;
        case 'Escape': this.back(); break;
        case 'Enter': this.fall(); break;
        case 'y': case 'Y': this.startYears(); break;
        case 'l': case 'L': $('#legend').classList.toggle('on'); break;
        case 'p': case 'P': this.hudOn = !this.hudOn; $('#hud').classList.toggle('on', this.hudOn); break;
        case 'a': case 'A': this.setAmbient(!this.amb.on); break;
        case 'x': case 'X': this.toggleSkeleton(); break;
        case 'f': case 'F': if (this.ctx.selected >= 0) this.ctx.flyTo(this.ctx.nodeView(this.ctx.selected, true), 1); break;
      }
    });
    addEventListener('keyup', (e) => {
      const dir = { ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down', w: 'up', s: 'down', q: 'left', e: 'right', W: 'up', S: 'down', Q: 'left', E: 'right' }[e.key];
      if (dir) cam.keys.delete(dir);
    });
  }

  toggleSkeleton() {
    const s = this.ctx.state; const live = s.liveT < 0.5; s.liveT = live ? 1 : 0; s.deco = live;
    document.body.classList.toggle('skeleton', !live);
    $('#deco-state').textContent = live ? 'living' : 'skeleton';
  }

  back() {
    const ctx = this.ctx;
    if (this.leafOn) { this.rise(); return; }
    if ($('#search').classList.contains('on')) { this.closeSearch(); return; }
    if ($('#legend').classList.contains('on')) { $('#legend').classList.remove('on'); return; }
    if (ctx.selected >= 0) { this.deselect(); return; }
    ctx.flyTo(ctx.farView(), 0.9);
  }

  // ------------------------------------------------------------ selection & the specimen slip
  select(i, fly) {
    const ctx = this.ctx; ctx.selected = i; ctx.setFocus(i); this.fillSlip(i);
    const zr = Math.log2(ctx.cam.z / ctx.zoomFar);
    if (fly) ctx.flyTo(ctx.nodeView(i, zr > 3), 1);
  }
  deselect() { const ctx = this.ctx; ctx.selected = -1; $('#slip').classList.remove('on'); ctx.setFocus(ctx.hovered); }

  fillSlip(i) {
    const { W, A } = this.ctx; const n = W.g.nodes[i]; const t = TYPES[W.type[i]];
    const slip = $('#slip'); const real = !!n.ref;
    const prov = real ? (A.provenanceOf(n.ref) || PROVS[W.nprov[i]]) : PROVS[W.nprov[i]];
    $('#slip-cat').textContent = `${real ? n.ref : 'syn.' + String(i).padStart(5, '0')}`;
    $('#slip-kind').textContent = `${TYPE_NAME[t]} · ${TYPE_WORD[t]}`;
    $('#slip-title').textContent = real ? (A.label(n.ref) || n.label) : n.label;
    let text = '';
    if (real) {
      const item = A.get(n.ref); const ty = A.typeOf(n.ref);
      if (ty === 'annotation' && item) text = (item.quote ? `“${item.quote}”` : '') + (item.note ? `\n\n${item.note}` : '');
      else if (ty === 'hypothesis' && item) text = item.claim + (item.human ? `\n\nInes: ${item.human.text}` : '');
      else if (ty === 'discovery' && item) text = item.thesis + (item.explanation ? `\n\n${item.explanation}` : '');
      else if (ty === 'motif' && item) text = item.gloss;
      else if (ty === 'work' && item) text = item.note ? `${item.author}, ${item.yearLabel || item.year}.\n\n${item.note}` : `${item.author}`;
      else if (ty === 'chapter' && item) text = item.summary + (item.opening ? `\n\n${item.opening[0]}` : '');
      else if (ty === 'character' && item) text = `${item.role}. ${item.note || ''}`;
      else text = A.textOf(n.ref) || '';
      text = text.replace(/\*/g, '');
      if (text.length > 760) text = text.slice(0, 760).replace(/\s+\S*$/, '') + ' …';
    } else text = 'A synthetic specimen grown in the idiom of the archive. Its label is plausible, not true; there is no text behind it.';
    const q = $('#slip-text'); q.textContent = text; q.classList.toggle('syn', !real);
    const date = real ? A.dateOf(n.ref) : null;
    $('#slip-meta').textContent = [`${PROV_NAME[prov] || prov}`, date ? A.formatDate(date) : String(n.year), W.g.clusters[W.comm[i]].name, `${fmt(W.off[i + 1] - W.off[i])} relations`].join(' · ');
    // relations, strongest first
    const rel = [];
    for (let k = W.off[i]; k < W.off[i + 1]; k++) { const e = W.adjE[k]; rel.push({ e, nb: W.adjN[k], w: W.ew[e] * (W.econf[e]) }); }
    rel.sort((a, b) => b.w - a.w);
    const ul = $('#slip-rel'); ul.textContent = '';
    for (const r of rel.slice(0, 7)) {
      const li = el('li'); const kind = KINDS[W.ekind[r.e]], pv = PROVS[W.eprov[r.e]];
      const out = W.src[r.e] === i;
      const k = el('span', 'rk ' + (kind === 'inferred' ? 'inf ' + pv : kind === 'bridges' ? 'br' : 'est'), kind === 'inferred' ? `inferred by ${PROV_NAME[pv]} · ${(W.econf[r.e] * 100).toFixed(0)}%` : kind);
      const arrow = el('span', 'ra', out ? '→' : '←');
      const nm = el('span', 'rn', W.g.nodes[r.nb].label);
      li.append(k, arrow, nm); li.onclick = () => this.select(r.nb, true); ul.append(li);
    }
    const { lit, all } = this.ctx.litRelations(i);
    if (all.length > 7) {
      if (all.length > lit.length) { ul.append(el('li', 'more', `${fmt(lit.length)} of ${fmt(all.length)} drawn on the plate (one of each kind and colony first); the rest:`));
        for (const g of this.groupRest(i, lit, all).slice(0, 6)) ul.append(el('li', 'grp', g)); }
      else ul.append(el('li', 'more', `and ${fmt(rel.length - 7)} more, lit on the plate`));
    }
    const en = slip.querySelector('.enter') || slip.appendChild(el('div', 'enter'));
    en.innerHTML = real ? '<b>Enter</b> fall into its page' : '<b>Enter</b> — synthetic: no page behind it';
    slip.classList.add('on');
  }

  // ------------------------------------------------------------ enter from where you were
  enterFrom(i) {
    const ctx = this.ctx; this.select(i, false);
    this.entryT = setTimeout(() => { if (ctx.selected === i && !this.leafOn) ctx.flyTo(ctx.nodeView(i, false), 1.25); }, 1300);
  }

  // ------------------------------------------------------------ fall into a page (and rise back)
  fall() {
    const ctx = this.ctx, i = ctx.selected; if (i < 0 || this.leafOn) return;
    const n = ctx.W.g.nodes[i];
    if (!n.ref) {   // a synthetic body has no page: say so where the reader is looking
      $('#slip-text').textContent = `Nothing to fall into: this body is synthetic. It was grown to fill the plate to ${fmt(ctx.W.N)} and has no record behind it; its label is plausible, not true. Its relations are real within the plate and are listed below.`;
      const sl = $('#slip'); sl.classList.remove('answer'); void sl.offsetWidth; sl.classList.add('answer'); return;
    }
    this.fillLeaf(i);
    const [sx, sy] = ctx.toScreen(ctx.W.x[i], ctx.W.y[i]); const r0 = Math.max(6, ctx.W.rad[i] * ctx.cam.z);
    this.leafFrom = { sx, sy, r0, view: { x: ctx.cam.x, y: ctx.cam.y, w: innerWidth / ctx.cam.z } };
    const lf = $('#leaf'); this.leafOn = true; lf.classList.add('on'); lf.setAttribute('aria-hidden', 'false'); lf.scrollTop = 0;
    const tint = BODY_TINT[TYPES[ctx.W.type[i]]] || '#3a3220';
    const R = Math.hypot(Math.max(sx, innerWidth - sx), Math.max(sy, innerHeight - sy)) + 20;
    if (REDUCED) { lf.style.clipPath = 'none'; lf.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 160 }); }
    else {
      // the body becomes the page: its disc opens to fill the view, its colour settling into the reading ground
      this.leafAnim = lf.animate([{ clipPath: `circle(${r0}px at ${sx}px ${sy}px)`, backgroundColor: tint }, { clipPath: `circle(${R * 0.35}px at ${sx}px ${sy}px)`, backgroundColor: tint, offset: 0.35 },
        { clipPath: `circle(${R}px at ${sx}px ${sy}px)`, backgroundColor: '#0a0b08' }], { duration: 820, easing: 'cubic-bezier(0.55,0,0.2,1)', fill: 'forwards' });
      ctx.cam.anchor = { sx, sy, w: [ctx.W.x[i], ctx.W.y[i]] }; ctx.cam.tlz = Math.log(ctx.zoomFar * 34); ctx.cam.fly = null;
      lf.querySelector('.lf-col').animate([{ opacity: 0, transform: 'translateY(14px)' }, { opacity: 0, offset: 0.45 }, { opacity: 1, transform: 'none' }], { duration: 820, easing: 'cubic-bezier(0.16,1,0.3,1)' });
    }
    document.body.classList.add('leaf');
  }
  rise() {
    const ctx = this.ctx; if (!this.leafOn) return; const lf = $('#leaf'), f = this.leafFrom; this.leafOn = false; lf.setAttribute('aria-hidden', 'true');
    const done = () => { lf.classList.remove('on'); lf.style.clipPath = ''; if (this.leafAnim) this.leafAnim.cancel(); document.body.classList.remove('leaf'); };
    if (REDUCED || !f) { done(); if (f) ctx.setCamView(f.view); return; }
    const R = Math.hypot(innerWidth, innerHeight);
    if (this.leafAnim) this.leafAnim.cancel();
    const a = lf.animate([{ clipPath: `circle(${R}px at ${f.sx}px ${f.sy}px)`, backgroundColor: '#0a0b08' }, { clipPath: `circle(${f.r0}px at ${f.sx}px ${f.sy}px)`, backgroundColor: '#0a0b08' }], { duration: 560, easing: 'cubic-bezier(0.5,0,0.9,0.4)', fill: 'forwards' });
    a.onfinish = done; ctx.flyTo(f.view, 0.5);
  }
  fillLeaf(i) {
    const { W, A } = this.ctx; const n = W.g.nodes[i]; const t = TYPES[W.type[i]]; const ref = n.ref; const ty = A.typeOf(ref); const item = A.get(ref);
    const lf = $('#leaf'); const q = (s) => lf.querySelector(s);
    q('.lf-cat').textContent = ref; q('.lf-kind').textContent = `${TYPE_NAME[t]} · ${TYPE_WORD[t]}`;
    q('.lf-title').textContent = A.label(ref) || n.label;
    const prov = A.provenanceOf(ref) || PROVS[W.nprov[i]]; const date = A.dateOf(ref);
    q('.lf-by').textContent = [PROV_NAME[prov] || prov, date ? A.formatDate(date) : String(n.year), `colony ${W.g.clusters[W.comm[i]].name}`].join(' · ');
    const body = q('.lf-body'); body.textContent = '';
    const para = (text, cls) => { for (const p of String(text).split(/\n\n+/)) { if (!p.trim()) continue; const e = el('p', cls); e.innerHTML = esc(p).replace(/\*([^*]+)\*/g, '<em>$1</em>'); body.append(e); } };
    const m = /^(t-[^:]+):(\d+)$/.exec(ref);
    if (m) { // a block of an anchor text: its neighbours stay in view, dimmed
      const k = +m[2]; const prev = A.textOf(`${m[1]}:${k - 1}`), next = A.textOf(`${m[1]}:${k + 1}`);
      if (prev) para(clip(prev, 420), 'ctx'); para(A.textOf(ref) || ''); if (next) para(clip(next, 420), 'ctx');
    } else if (ty === 'annotation' && item) { if (item.quote) { const e = el('p', 'quote'); e.textContent = `“${item.quote}”`; body.append(e); } if (item.note) para(item.note); }
    else if (ty === 'hypothesis' && item) { para(item.claim || ''); if (item.human) para(`Ines: ${item.human.text}`); }
    else if (ty === 'discovery' && item) { para(item.thesis || ''); if (item.explanation) para(item.explanation); }
    else if (ty === 'motif' && item) para(item.gloss || '');
    else if (ty === 'work' && item) { para(`${item.author}, ${item.yearLabel || item.year}.`); if (item.note) para(item.note);
      const ps = (item.passages || []).slice(0, 6); for (const p of ps) { const tx = A.textOf(p); if (tx) { const e = el('p', 'quote'); e.textContent = clip(tx, 360); body.append(e); } } }
    else if (ty === 'chapter' && item) { if (item.summary) para(item.summary); const tx = A.textOf(ref); if (tx) para(clip(tx, 5200)); }
    else { const tx = A.textOf(ref); if (tx) para(clip(tx, 5200)); else if (item && item.note) para(item.note); }
    // what was written on it
    const notes = q('.lf-notes'); notes.textContent = '';
    const ann = (A.annotationsOn && A.annotationsOn(ref)) || [];
    for (const a of ann.slice(0, 8)) { const it = typeof a === 'string' ? A.get(a) : a; if (!it) continue; const pv = A.provenanceOf(it.id) || 'human';
      const d = el('div', 'nt ' + pv); d.append(el('b', null, `${PROV_NAME[pv] || pv}${it.date ? ' · ' + A.formatDate(it.date) : ''}`)); const tx = el('span'); tx.textContent = (it.quote ? `“${clip(it.quote, 140)}” — ` : '') + String(it.note || '').replace(/\*/g, ''); d.append(tx); notes.append(d); }
    // its relations, lettered: direction, kind, whose hand, confidence
    const ol = q('.lf-rel'); ol.textContent = '';
    const { lit, all } = this.ctx.litRelations(i); const L = 'abcdefghijklmnopqrstuvwxyz';
    lit.forEach((k, j) => { const e = W.adjE[k], nb = W.adjN[k]; const kind = KINDS[W.ekind[e]], pv = PROVS[W.eprov[e]]; const out = W.src[e] === i;
      const li = el('li'); li.append(el('span', 'lt', j < 26 ? L[j] : L[(j / 26 | 0) - 1] + L[j % 26]));
      li.append(el('span', 'kd ' + (kind === 'inferred' ? 'inf ' + pv : kind === 'bridges' ? 'br' : ''), kind === 'inferred' ? `${PROV_NAME[pv]} ${(W.econf[e] * 100).toFixed(0)}%` : `${kind} · ${PROV_NAME[pv] || pv}`));
      li.append(el('span', 'ar', out ? '→' : '←')); li.append(el('span', 'nm' + (W.g.nodes[nb].ref ? '' : ' syn'), W.g.nodes[nb].label));
      li.onclick = () => { this.rise(); setTimeout(() => this.select(nb, true), 300); }; ol.append(li); });
    if (all.length > lit.length) for (const g of this.groupRest(i, lit, all)) ol.append(el('li', 'grp', g));
  }
  // the relations not drawn, summarised by kind and destination colony
  groupRest(i, lit, all) {
    const W = this.ctx.W; const litSet = new Set(lit); const gs = new Map();
    for (const k of all) { if (litSet.has(k)) continue; const e = W.adjE[k]; const key = `${KINDS[W.ekind[e]]}|${W.comm[W.adjN[k]]}`; gs.set(key, (gs.get(key) || 0) + 1); }
    return [...gs.entries()].sort((a, b) => b[1] - a[1]).map(([key, c]) => { const [kd, col] = key.split('|'); return `${fmt(c)} more ${kd} → ${W.g.clusters[+col].name}`; });
  }

  // ------------------------------------------------------------ the years: the plate regrown in the order the archive was made
  startYears() {
    const ctx = this.ctx; this.years = ctx.replayYears(1.45); this.deselect();
    const v = ctx.farView(); v.w *= 1.02; ctx.flyTo(v, 1.0);
    $('#years').classList.add('on');
  }
  updateYears() {
    if (!this.years) return; const ctx = this.ctx, W = ctx.W, y = this.years; const st = ctx.simTime;
    if (st < y.t0) { $('#years .yy').textContent = ''; $('#years .ys').textContent = 'the plate is wiped; it will regrow in the order the archive was made'; return; }
    const yr = y.year(); let n = 0; for (let i = 0; i < W.N; i++) if ((W.g.nodes[i].year || 2011) <= yr) n++;
    $('#years .yy').textContent = String(yr); $('#years .ys').textContent = `${fmt(n)} of ${fmt(W.N)} bodies had entered the archive`;
    if (st > y.end) { this.years = null; setTimeout(() => $('#years').classList.remove('on'), 2500); }
  }

  // ------------------------------------------------------------ search
  openSearch() {
    const s = $('#search'); s.classList.add('on'); document.body.classList.add('searching'); const inp = $('#search input'); inp.value = ''; inp.focus(); this.results = []; this.sel = 0; this.renderResults();
    inp.oninput = () => this.runSearch(inp.value);
    inp.onkeydown = (e) => {
      if (e.key === 'Escape') { this.closeSearch(); e.preventDefault(); }
      else if (e.key === 'ArrowDown') { this.sel = Math.min(this.results.length - 1, this.sel + 1); this.renderResults(); e.preventDefault(); }
      else if (e.key === 'ArrowUp') { this.sel = Math.max(0, this.sel - 1); this.renderResults(); e.preventDefault(); }
      else if (e.key === 'Enter') { const r = this.results[this.sel]; if (r) this.go(r); e.preventDefault(); }
    };
  }
  closeSearch() { $('#search').classList.remove('on'); document.body.classList.remove('searching'); $('#search input').blur(); }
  runSearch(q) {
    const { W } = this.ctx; q = q.trim().toLowerCase(); this.results = []; this.sel = 0;
    if (q.length >= 1) {
      W.g.clusters.forEach((c, k) => { if (c.name.toLowerCase().includes(q)) this.results.push({ kind: 'colony', c: k, label: c.name, score: c.name.toLowerCase().startsWith(q) ? 3 : 2 }); });
      for (const i of this.nodeOrder) {
        const lab = W.g.nodes[i].label; const L = lab.toLowerCase(); const p = L.indexOf(q);
        if (p >= 0) this.results.push({ kind: 'node', i, label: lab, score: (p === 0 ? 1.5 : 1) + (W.g.nodes[i].ref ? 0.5 : 0) + W.nweight[i] });
        if (this.results.length > 400) break;
      }
      this.results.sort((a, b) => b.score - a.score); this.results = this.results.slice(0, 7);
    }
    this.renderResults();
  }
  renderResults() {
    const { W } = this.ctx; const ul = $('#search ul'); ul.textContent = '';
    this.results.forEach((r, k) => {
      const li = el('li', k === this.sel ? 'sel' : '');
      li.append(el('span', 'sl', r.label));
      li.append(el('span', 'st', r.kind === 'colony' ? 'colony' : `${TYPE_NAME[TYPES[W.type[r.i]]]} · ${W.g.clusters[W.comm[r.i]].name}`));
      li.onmousedown = (e) => { e.preventDefault(); this.go(r); }; ul.append(li);
    });
  }
  go(r) {
    this.closeSearch();
    if (r.kind === 'colony') { this.deselect(); this.ctx.flyTo(this.ctx.colonyView(r.c), 1); }
    else { this.ctx.selected = r.i; this.ctx.setFocus(r.i); this.fillSlip(r.i); this.ctx.flyTo(this.ctx.nodeView(r.i, true), 1.1); }
  }

  // ------------------------------------------------------------ legend: drawn, not iconified
  buildLegend() {
    const lg = $('#legend .marks');
    const add = (draw, name, note) => {
      const row = el('div', 'mk'); const cv = document.createElement('canvas'); cv.width = 132; cv.height = 40; cv.style.width = '66px'; cv.style.height = '20px';
      draw(cv.getContext('2d')); row.append(cv); const tx = el('div', 'mt'); tx.append(el('b', null, name), el('span', null, note)); row.append(tx); lg.append(row);
    };
    const vein = (c, w, col, beads, dark) => { c.lineCap = 'round';
      c.strokeStyle = dark || 'rgba(70,40,5,0.6)'; c.lineWidth = w + 2; c.beginPath(); c.moveTo(8, 26); c.bezierCurveTo(40, 8, 80, 34, 124, 16); c.stroke();
      c.strokeStyle = col; c.lineWidth = w; if (beads) c.setLineDash(beads); c.beginPath(); c.moveTo(8, 26); c.bezierCurveTo(40, 8, 80, 34, 124, 16); c.stroke(); c.setLineDash([]);
      c.strokeStyle = 'rgba(255,250,230,0.7)'; c.lineWidth = Math.max(1, w * 0.18); c.beginPath(); c.moveTo(10, 24); c.bezierCurveTo(40, 6, 80, 32, 122, 14); c.stroke(); };
    add((c) => vein(c, 10, '#e9a51c'), 'Vein', 'a real relation between the two bodies at its ends; thickness = how many relations it carries');
    add((c) => vein(c, 3, '#f2cf55'), 'Single vein', 'one relation a human or a book asserted, carrying no others');
    add((c) => { vein(c, 6, '#e9a51c'); c.fillStyle = '#efe2bd'; c.beginPath(); c.arc(66, 20, 6, 0, 7); c.fill(); }, 'Every fork is a body', 'veins meet only at real, named bodies; the plate invents no branch points');
    add((c) => { c.strokeStyle = 'rgba(255,224,140,0.85)'; c.lineWidth = 1.5; c.beginPath(); c.moveTo(8, 30); c.quadraticCurveTo(66, 2, 124, 26); c.stroke(); c.fillStyle = '#fff0c0'; c.beginPath(); c.arc(90, 12, 3, 0, 7); c.fill(); }, 'True chord', 'on hover: a relation carried by other veins, drawn end to end; the bead runs source → target');
    const st = this.ctx.STAIN; const rgb = (a) => `rgb(${a.map((v) => Math.round(v * 255)).join(',')})`;
    add((c) => { vein(c, 3, rgb(st.claude), [7, 5], 'rgba(0,0,0,0)'); }, 'Tentative vein', 'inferred by an agent, stained: Claude · safranin');
    add((c) => { vein(c, 3, rgb(st.codex), [5, 7], 'rgba(0,0,0,0)'); }, '', 'Codex · methylene blue — beads cover the confidence');
    add((c) => { vein(c, 3, rgb(st.antigravity), [3, 9], 'rgba(0,0,0,0)'); }, '', 'Antigravity · malachite green — and it is reinforced as often');
    add((c) => { vein(c, 7, '#6b3510', [4, 3], '#2a1204'); }, 'Rhizomorph cord', 'a bridge: a rare long-range discovery between colonies');
    add((c) => { c.strokeStyle = 'rgba(215,215,195,0.55)'; c.lineWidth = 1; for (let k = 0; k < 9; k++) { c.beginPath(); c.moveTo(10, 20); let x = 10, y = 20, a = -0.6 + k * 0.15; for (let s = 0; s < 14; s++) { a += (Math.sin(k * 7 + s) * 0.25); x += Math.cos(a) * 6; y += Math.sin(a) * 6; c.lineTo(x, y); } c.stroke(); } },
      'Fringe', 'decoration: exploratory hyphae that end in nothing; D removes them');
    const body = (draw, name, note) => add((c) => { c.translate(66, 20); draw(c); }, name, note);
    body((c) => { c.fillStyle = '#e4d6b2'; c.beginPath(); c.ellipse(0, 0, 14, 10, 0.3, 0, 7); c.fill(); c.strokeStyle = '#f0b52a'; c.lineWidth = 2; c.stroke(); }, 'Oat flake · crumb', 'a work · a passage (the book’s words: food)');
    body((c) => { c.fillStyle = '#6e4a1e'; c.beginPath(); c.ellipse(0, 0, 13, 7, 0, 0, 7); c.fill(); }, 'Husk', 'an author');
    body((c) => { const g = c.createRadialGradient(-3, -3, 1, 0, 0, 10); g.addColorStop(0, '#fff'); g.addColorStop(0.3, '#e8c870'); g.addColorStop(1, 'rgba(120,90,30,0.6)'); c.fillStyle = g; c.beginPath(); c.arc(0, 0, 9, 0, 7); c.fill(); }, 'Droplet', 'a note — clear if hers, stained if an agent’s');
    body((c) => { c.fillStyle = '#b05a10'; c.beginPath(); for (let k = 0; k < 12; k++) { const a = k / 12 * 6.283, r = 9 + (k % 3) * 1.5; c.lineTo(Math.cos(a) * r, Math.sin(a) * r); } c.fill(); }, 'Sclerotium', 'a memory — the dormant, hardened form');
    body((c) => { c.fillStyle = '#3a3a3e'; c.beginPath(); c.arc(0, 0, 8, 0, 7); c.fill(); c.fillStyle = '#c8cf8a'; c.fillRect(-2, -3, 2, 2); c.fillRect(3, 1, 2, 2); }, 'Sporangium', 'a scene or character of her own writing');
    body((c) => { c.fillStyle = '#e7a018'; c.beginPath(); for (let k = 0; k <= 24; k++) { const a = k / 24 * 6.283, r = 10 + 2.2 * Math.sin(a * 3 + 1) + 1.2 * Math.sin(a * 7); c.lineTo(Math.cos(a) * r, Math.sin(a) * r); } c.fill(); c.fillStyle = '#ffd774'; c.beginPath(); c.arc(-1, -1, 4, 0, 7); c.fill(); }, 'Plasmodial knot', 'a motif — the colony’s namesake');
    body((c) => { c.fillStyle = '#e9dcb7'; c.beginPath(); c.ellipse(-26, 0, 9, 7, 0.3, 0, 7); c.fill(); c.strokeStyle = 'rgba(190,186,176,0.9)'; c.lineWidth = 2; c.fillStyle = 'rgba(150,146,138,0.25)'; c.beginPath(); c.ellipse(20, 0, 9, 7, 0.3, 0, 7); c.fill(); c.stroke(); }, 'Whole · hollow', 'a real record (wet, solid) · a synthetic body grown to fill the plate (an empty grey cast; no page behind it)');
    body((c) => { c.strokeStyle = rgb(st.codex); c.lineWidth = 1.5; c.beginPath(); c.arc(0, 0, 9, 0, 7); c.stroke(); }, 'Bubble', 'an agent’s hypothesis');
    body((c) => { c.fillStyle = '#e8eedd'; c.beginPath(); for (let k = 0; k < 6; k++) { const a = k / 6 * 6.283; c.lineTo(Math.cos(a) * 10, Math.sin(a) * 10); } c.fill(); }, 'Crystal', 'an agent’s discovery');
  }

  // ------------------------------------------------------------ ambient
  setAmbient(on) {
    const a = this.amb; if (a.on === on) return; a.on = on;
    document.body.classList.toggle('ambient', on);
    const ctx = this.ctx;
    if (on) { if (this.leafOn) this.rise(); this.deselect(); $('#legend').classList.remove('on'); a.leg = null; a.dwell = 0; a.sinceForage = 19.5; a.captionT = 7.6; a.acts = 0; a.capN = 0; a.col = ctx.W.comm[ctx.W.inoc]; this.ambStep(true); }
    else { ctx.cam.fly = null; this.hideCaption(); if (!this.years) $('#years').classList.remove('on'); }
  }
  wake() { if (this.amb.on) this.setAmbient(false); }
  ambNeighbours(c) {
    const W = this.ctx.W; const out = new Set();
    for (let s = 0; s < W.G; s++) if (W.segCls[s] === SEG_CORD && !W.segs[s].tent) { const a = W.comm[W.segEnds[s * 2]], b = W.comm[W.segEnds[s * 2 + 1]]; if (a === c) out.add(b); if (b === c) out.add(a); }
    return [...out];
  }
  ambStep(first) {
    const ctx = this.ctx, a = this.amb, W = ctx.W;
    // travel along a real cord to a related colony; avoid recently visited ones
    let nb = this.ambNeighbours(a.col).filter((c) => !a.visited.includes(c));
    if (!nb.length) nb = Array.from({ length: W.C }, (_, c) => c).filter((c) => c !== a.col && !a.visited.slice(-4).includes(c));
    const pickR = Math.abs(Math.sin(ctx.simTime * 12.9898 + a.visited.length * 78.233)) % 1;
    const next = first ? a.col : nb[Math.floor(pickR * nb.length) % nb.length];
    a.visited.push(next); if (a.visited.length > 8) a.visited.shift();
    a.col = next;
    // alternate between a whole colony and a close look at one of its real bodies
    const real = []; for (let i = 0; i < W.N; i++) if (W.comm[i] === next && W.g.nodes[i].ref) real.push(i);
    a.mode = (a.visited.length % 3 === 0 && real.length) ? 'body' : 'colony';
    if (a.mode === 'body') { a.body = real[Math.floor(pickR * 997) % real.length]; ctx.flyTo(ctx.nodeView(a.body, false), 3.2, () => { a.dwell = 0; a.base = { x: ctx.cam.x, y: ctx.cam.y, z: ctx.cam.z }; }); }
    else { const v = ctx.colonyView(next); v.w *= 1.15; ctx.flyTo(v, first ? 0.01 : 3.4, () => { a.dwell = 0; a.base = { x: ctx.cam.x, y: ctx.cam.y, z: ctx.cam.z }; }); }
    a.leg = true; a.base = null;
  }
  ambUpdate(dt, t) {
    const a = this.amb, ctx = this.ctx, cam = ctx.cam;
    if (!a.on) return;
    if (cam.fly) return;
    if (this.years) { a.dwell = 0; a.base = null; a.yearsWas = true; return; }
    if (a.yearsWas) { a.yearsWas = false; this.ambStep(false); return; }
    if (a.base) {
      a.dwell += dt;
      // a slow drift and breathing zoom: incommensurate periods, never a dead stop
      const w = innerWidth / a.base.z;
      cam.x = a.base.x + Math.sin(a.dwell * 0.071) * 0.05 * w + a.dwell * 0.004 * w;
      cam.y = a.base.y + Math.sin(a.dwell * 0.113 + 1.3) * 0.035 * w;
      cam.z = a.base.z * (1 + a.dwell * 0.006); cam.lz = cam.tlz = Math.log(cam.z);
      a.sinceForage += dt; a.captionT += dt;
      if (a.sinceForage > 26 && a.mode === 'colony' && a.dwell > 2) {
        a.acts++; a.sinceForage = 0; a.captionT = 0;
        if (a.acts % 3 === 0) { this.hideCaption(); this.startYears(); return; }
        ctx.forage(a.col); this.caption(ctx.W.g.clusters[a.col].name, 're-foraging: the colony withdraws to its centre and finds its food again, along the same relations', true);
      }
      else if (a.captionT > 9 && a.dwell > 1.5) { this.ambCaption(); a.captionT = 0; }
      if (a.dwell > (a.mode === 'body' ? 16 : 22)) this.ambStep(false);
    }
  }
  ambCaption() {
    const ctx = this.ctx, W = ctx.W, A = ctx.A, a = this.amb;
    if (a.mode === 'body' && a.body != null) {
      const n = W.g.nodes[a.body]; let tx = A.textOf(n.ref) || ''; tx = tx.replace(/\*/g, '').split(/\n\n/)[0];
      if (tx.length > 230) tx = tx.slice(0, 230).replace(/\s+\S*$/, '') + ' …';
      this.caption(tx || n.label, A.label(n.ref) || n.label, false);
    } else {
      a.capN = (a.capN || 0) + 1;
      const qt = a.capN % 2 === 0 ? this.quoteIn(a.col) : null;
      if (qt) { this.caption(qt.text, qt.by, false); return; }
      const cl = W.g.clusters[a.col]; const mot = A.get(cl.motif);
      this.caption(cl.name, mot && mot.gloss ? mot.gloss : cl.keywords.slice(0, 3).join(' · '), true);
    }
  }
  // a real quotation from a real record in this colony (never a synthetic label)
  quoteIn(c) {
    const { W, A } = this.ctx; const pool = [];
    for (let i = 0; i < W.N; i++) { if (W.comm[i] !== c) continue; const r = W.g.nodes[i].ref; if (!r) continue; const ty = A.typeOf(r); if (ty === 'text' || ty === 'block' || ty === 'passage' || ty === 'annotation' || /^t-.+:\d+$/.test(r) || /^p-/.test(r)) pool.push(i); }
    if (!pool.length) return null;
    this.qn = (this.qn || 0) + 7; const i = pool[(this.qn * 2654435761 >>> 0) % pool.length]; const r = W.g.nodes[i].ref; const it = A.get(r);
    let tx = A.typeOf(r) === 'annotation' && it ? (it.note || it.quote || '') : (A.textOf(r) || ''); tx = String(tx).replace(/\*/g, '').split(/\n\n/)[0];
    if (!tx || tx.length < 30) return null;
    const sent = tx.match(/[^.!?]+[.!?]+[”’"]?/g) || [tx]; let out = ''; for (const s2 of sent) { if ((out + s2).length > 230) break; out += s2; } if (!out) out = clip(tx, 220);
    const pv = A.provenanceOf(r); const d = A.dateOf(r);
    return { text: out.trim(), by: [A.label(r) || W.g.nodes[i].label, pv === 'book' ? null : (PROV_NAME[pv] || pv), d ? A.formatDate(d) : null].filter(Boolean).join(' · ') };
  }
  caption(main, sub, isName) {
    const c = $('#caption'); c.classList.remove('on'); c.classList.toggle('name', !!isName);
    clearTimeout(this.capT1); clearTimeout(this.capT2);
    this.capT1 = setTimeout(() => { c.querySelector('.cm').textContent = main; c.querySelector('.cs').textContent = sub || ''; c.classList.add('on'); }, 900);
    this.capT2 = setTimeout(() => c.classList.remove('on'), 8200);
  }
  hideCaption() { $('#caption').classList.remove('on'); clearTimeout(this.capT1); clearTimeout(this.capT2); }

  // ------------------------------------------------------------ per frame
  beforeFrame(dt, t) {
    this.lastDt = dt;
    const ctx = this.ctx;
    // hover intent (80 ms), suppressed while the camera is travelling
    if (this.hoverWant !== undefined && performance.now() - this.hoverSince > 80 && !ctx.cam.drag) {
      if (this.hoverWant !== ctx.hovered) { ctx.hovered = this.hoverWant; if (ctx.selected < 0) ctx.setFocus(ctx.hovered); }
      if (ctx.selected >= 0) ctx.setFocus(ctx.hovered >= 0 ? ctx.hovered : ctx.selected);
    }
    this.ambUpdate(dt, t);
    this.updateYears();
  }

  afterFrame(dt, t) {
    const ctx = this.ctx, W = ctx.W, cam = ctx.cam;
    const zr = Math.log2(cam.z / ctx.zoomFar);
    const sm = (a, b, x) => { const u = Math.min(1, Math.max(0, (x - a) / (b - a))); return u * u * (3 - 2 * u); };
    // ---- colony names: far, fading as you descend
    const cw = 1 - sm(1.3, 2.4, zr);
    const placed = this.chromeRects().map((r) => r.slice());
    for (const co of this.colonies) {
      // the name sits just outside the colony, on the side facing the rim of the dish
      if (!co.w) { const r = co.el.getBoundingClientRect(); co.w = r.width || 120; co.h = r.height || 30; }
      let ox = W.ccx[co.c] - W.plate.x, oy = W.ccy[co.c] - W.plate.y; const od = Math.hypot(ox, oy);
      if (od < W.plate.r * 0.12) { ox = 0; oy = -1; } else { ox /= od; oy /= od; }
      const R = W.cr[co.c] * cam.z * 0.95 + 6;
      const [ax, ay] = ctx.toScreen(W.ccx[co.c] + ox * R / cam.z, W.ccy[co.c] + oy * R / cam.z);
      let x0, y0;
      if (ox > 0.38) { x0 = ax; y0 = ay - co.h / 2; co.el.style.textAlign = 'left'; }
      else if (ox < -0.38) { x0 = ax - co.w; y0 = ay - co.h / 2; co.el.style.textAlign = 'right'; }
      else { x0 = ax - co.w / 2; y0 = oy > 0 ? ay - co.h : ay; co.el.style.textAlign = 'center'; }
      const x1 = x0 + co.w, y1 = y0 + co.h;
      let ok = cw > 0.02 && x1 > 0 && y1 > 0 && x0 < innerWidth && y0 < innerHeight;
      if (ok) for (const p of placed) if (x0 < p[2] + 8 && x1 > p[0] - 8 && y0 < p[3] + 4 && y1 > p[1] - 4) { ok = false; break; }
      if (ok) placed.push([x0, y0, x1, y1]);
      co.el.style.transform = `translate3d(${(x0).toFixed(1)}px, ${(y0).toFixed(1)}px, 0)`;
      co.el.style.opacity = ok ? (cw * (ctx.state.hover > 0.5 ? 0.35 : 1)).toFixed(3) : 0;
    }
    // ---- node labels
    const now = performance.now();
    if (now - this.lastDeclutter > 110 || this.dirtyLabels) { this.declutter(zr); this.lastDeclutter = now; this.dirtyLabels = false; }
    for (const [i, e] of this.shown) {
      const [sx, sy] = ctx.toScreen(W.x[i], W.y[i]); const r = W.rad[i] * cam.z;
      const still = !cam.fly && !cam.drag && Math.abs(cam.vx) + Math.abs(cam.vy) < 1e-3 && Math.abs(cam.tlz - cam.lz) < 1e-3;
      const X = sx + r + 5, Y = sy - 8;
      e.style.transform = `translate3d(${still ? Math.round(X) : X.toFixed(1)}px, ${still ? Math.round(Y) : Y.toFixed(1)}px, 0)`;
    }
    // hovered / selected label always present
    const hi = ctx.hovered >= 0 ? ctx.hovered : ctx.selected;
    if (this._hid !== undefined && this._hid !== hi) { const e = this.shown.get(this._hid); if (e) e.style.visibility = ""; }
    if (hi >= 0) { const e = this.shown.get(hi); if (e) e.style.visibility = "hidden"; this._hid = hi;
      const [sx, sy] = ctx.toScreen(W.x[hi], W.y[hi]); const r = W.rad[hi] * cam.z * 1.5;
      this.hoverEl.textContent = W.g.nodes[hi].label; this.hoverEl.style.transform = `translate3d(${Math.round(sx + r + 8)}px, ${Math.round(sy - 9)}px, 0)`; this.hoverEl.classList.add('on');
      this.hoverEl.dataset.t = TYPES[W.type[hi]];
    } else this.hoverEl.classList.remove('on');
    // ---- scale bar (the plate is a 90 mm dish)
    const mmPerUnit = PLATE_MM / (W.plate.r * 2); const pxPerMm = cam.z / mmPerUnit;
    const targetPx = 110; let mm = targetPx / pxPerMm; const pow = Math.pow(10, Math.floor(Math.log10(mm))); const m = mm / pow; const nice = m < 1.5 ? 1 : m < 3.5 ? 2 : m < 7.5 ? 5 : 10; mm = nice * pow;
    const px = mm * pxPerMm; this.scale.querySelector('.bar').style.width = px.toFixed(1) + 'px';
    this.scale.querySelector('.lab').textContent = mm >= 1 ? `${+mm.toPrecision(3)} mm` : `${Math.round(mm * 1000)} µm`;
    // ---- growth caption (the loading moment)
    if (this.growing) {
      let reached = 0; const st = ctx.simTime; for (let i = 0; i < W.N; i += 1) if (W.nodeArrive[i] <= st) reached++;
      $('#growth .gn').textContent = `${fmt(reached)} of ${fmt(W.N)} bodies reached`;
      if (st > W.growEnd + 1.5) { this.growing = false; $('#growth').classList.remove('on'); }
    }
    // ---- HUD
    if (this.hudOn) {
      const s = ctx.stats;
      $('#hud').textContent = `frame ${s.frame.toFixed(2)} ms  p95 ${(s.p95 || 0).toFixed(1)} ms` + (s.gpu ? `  ·  gpu ${s.gpu.toFixed(2)} ms` : '  ·  gpu timer n/a') +
        `\n${fmt(W.agentCount)} vein agents · ${fmt(W.FW * W.FH)} hyphae · field ${s.field}² · ${s.steps} step/frame · tier ${s.tier}\n${fmt(W.N)} bodies · ${fmt(W.E)} relations · ${fmt(W.G)} vein segments · zoom ${zr.toFixed(2)}`;
    }
  }

  declutter(zr) {
    const ctx = this.ctx, W = ctx.W, cam = ctx.cam;
    const max = zr < 3.2 ? 55 : 90, cell = 64; const VWc = innerWidth, VHc = innerHeight;
    const gw = Math.ceil(VWc / cell) + 1, gh = Math.ceil(VHc / cell) + 1, grid = new Array(gw * gh); const acc = [];
    const minR = zr < 1.2 ? 1e9 : zr < 2.4 ? 4.0 : zr < 3.6 ? 3.0 : 6.0;   // screen radius a body needs before it is named
    this.meas.font = '13px "EB Garamond"';
    const tryPlace = (i) => {
      const r = W.rad[i] * cam.z; if (r < minR) return false;
      const [sx, sy] = ctx.toScreen(W.x[i], W.y[i]); if (sx < -40 || sy < 10 || sx > VWc - 20 || sy > VHc - 10) return false;
      const w = this.widthCache[i] || (this.widthCache[i] = this.meas.measureText(this.labelText(i)).width * (this.isBig(i) ? 1.14 : 1) + 4);
      const x0 = sx + r + 3, y0 = sy - 10, x1 = x0 + w + 6, y1 = sy + 9;
      const c0 = Math.max(0, Math.floor(x0 / cell)), c1 = Math.min(gw - 1, Math.floor(x1 / cell)), r0 = Math.max(0, Math.floor(y0 / cell)), r1 = Math.min(gh - 1, Math.floor(y1 / cell));
      const strong = this.isBig(i);
      for (let rr = r0; rr <= r1; rr++) for (let c = c0; c <= c1; c++) { const l = grid[rr * gw + c]; if (!l) continue; for (const k of l) { const a = acc[k]; if (strong && a[0] === -1) continue; if (x0 < a[3] && x1 > a[1] && y0 < a[4] && y1 > a[2]) return false; } }
      const k = acc.push([i, x0, y0, x1, y1]) - 1; for (let rr = r0; rr <= r1; rr++) for (let c = c0; c <= c1; c++) (grid[rr * gw + c] ||= []).push(k);
      return true;
    };
    // bodies are not to be written over: large visible bodies claim their discs first
    if (zr > 2.4) {
      let nb = 0;
      for (const i of this.nodeOrder) {
        const r = W.rad[i] * cam.z; if (r < 4) break; const [sx, sy] = ctx.toScreen(W.x[i], W.y[i]);
        if (sx < -r || sy < -r || sx > VWc + r || sy > VHc + r) continue;
        const k = acc.push([-1, sx - r, sy - r, sx + r, sy + r]) - 1;
        const c0 = Math.max(0, Math.floor((sx - r) / cell)), c1 = Math.min(gw - 1, Math.floor((sx + r) / cell)), r0 = Math.max(0, Math.floor((sy - r) / cell)), r1 = Math.min(gh - 1, Math.floor((sy + r) / cell));
        for (let rr = r0; rr <= r1; rr++) for (let c = c0; c <= c1; c++) (grid[rr * gw + c] ||= []).push(k);
        if (++nb > 400) break;
      }
    }
    // chrome is occupied ground too: title, rule, scale, keys, slip, captions
    for (const r of this.chromeRects()) { const k = acc.push([-2, r[0], r[1], r[2], r[3]]) - 1;
      const c0 = Math.max(0, Math.floor(r[0] / cell)), c1 = Math.min(gw - 1, Math.floor(r[2] / cell)), r0 = Math.max(0, Math.floor(r[1] / cell)), r1 = Math.min(gh - 1, Math.floor(r[3] / cell));
      for (let rr = r0; rr <= r1; rr++) for (let c = c0; c <= c1; c++) (grid[rr * gw + c] ||= []).push(k); }
    const nBlock = acc.length;
    // an opened body: only the bodies its lit relations reach are named, so the selection reads as one sentence
    const selI = ctx.selected;
    if (selI >= 0) {
      if (this._litFor !== selI) { this._litFor = selI; const { lit } = ctx.litRelations(selI); this._litN = new Set(lit.map((k) => W.adjN[k])); }
      for (const i of this.shown.keys()) if (this._litN.has(i)) tryPlace(i);
      for (const i of this.nodeOrder) { if (acc.length - nBlock >= 40) break; if (this._litN.has(i) && !this.shown.has(i)) tryPlace(i); }
    } else {
      for (const i of this.shown.keys()) tryPlace(i);
      for (const i of this.nodeOrder) { if (acc.length - nBlock >= max) break; if (!this.shown.has(i)) tryPlace(i); }
    }
    const keep = new Set(acc.map((a) => a[0]));
    for (const [i, e] of this.shown) if (!keep.has(i)) { e.classList.remove('on'); this.shown.delete(i); setTimeout(() => this.pool.push(e), 260); }
    for (const a of acc) {
      if (a[0] < 0 || this.shown.has(a[0])) continue;
      const e = this.pool.pop() || this.labels.appendChild(el('div', 'nlabel')); e.style.visibility = "";
      e.textContent = this.labelText(a[0]); e.dataset.t = TYPES[W.type[a[0]]]; e.classList.toggle('big', this.isBig(a[0])); e.classList.toggle('syn', !W.g.nodes[a[0]].ref);
      this.shown.set(a[0], e); requestAnimationFrame(() => e.classList.add('on'));
    }
  }
  chromeRects() {
    const out = []; if (document.body.classList.contains('ambient')) return out;
    for (const sel of ['#title', '#scale', '#keys', '#slip.on', '#growth.on', '#hud.on', '#legend.on', '#years.on']) {
      const e = document.querySelector(sel); if (!e) continue; const r = e.getBoundingClientRect(); if (r.width < 2) continue; out.push([r.left - 6, r.top - 4, r.right + 6, r.bottom + 4]); }
    return out;
  }
  isBig(i) { const t = TYPES[this.ctx.W.type[i]]; return t === 'motif' || (t === 'work' && this.ctx.W.nweight[i] > 0.5); }
}
