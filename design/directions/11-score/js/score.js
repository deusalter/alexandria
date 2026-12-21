// The reduction: a text column with one-line staves beside it.
// y of every mark = y of the words it belongs to. Notes are written out only at the cue (reduction),
// never (tacet), or always (tutti).
import { el, sv, articulation, inkVar, AGENTS } from './app.js';

export const CUE = 0.38;           // the cue line, as a fraction of the window height
const STAFF_X = { claude: 12, codex: 33, antigravity: 54 };

export class ScoreView {
  constructor(section, opts) {
    this.section = section;
    this.opts = opts;
    this.items = [];
    this.dyn = 'reduction';
    this.answers = new Set();
    section.innerHTML = '';
    this.scroll = el('div', 'scroll');
    this.score = el('div', 'score');
    this.parthead = el('div', 'parthead', '<div class="inner"></div>');
    this.notesL = el('div', 'c-notes-l'); this.notesL.style.position = 'relative';
    this.roll = el('div', 'c-roll'); this.roll.style.position = 'relative';
    this.gut = el('div', 'c-gut'); this.gut.style.position = 'relative';
    this.column = el('div', 'column');
    this.staves = el('div', 'c-staves'); this.staves.style.position = 'relative';
    this.notesR = el('div', 'c-notes-r'); this.notesR.style.position = 'relative';
    this.layer = el('div', 'layer');
    this.svg = sv('svg', { class: 'marks' });
    this.layer.appendChild(this.svg);
    this.score.append(this.parthead, this.notesL, this.roll, this.gut, this.column, this.staves, this.notesR, this.layer);
    this.scroll.appendChild(this.score);
    section.appendChild(this.scroll);
    this.cueL = el('div', 'cue-tick'); this.cueR = el('div', 'cue-tick'); this.cueLab = el('div', 'cue-lab', 'cue');
    section.append(this.cueL, this.cueR);
    this.foot = el('div', 'foot'); section.appendChild(this.foot);
    this.ov = sv('svg', { class: 'overview' }); section.appendChild(this.ov);
    const jump = (e) => { const r = this.ov.getBoundingClientRect(); const y = (e.clientY - r.top - 4) / this.ovK; this.scroll.scrollTop = y - this.scroll.clientHeight * CUE; };
    this.ov.addEventListener('mousedown', (e) => { jump(e); const mv = (ev) => jump(ev); window.addEventListener('mousemove', mv); window.addEventListener('mouseup', () => window.removeEventListener('mousemove', mv), { once: true }); });
    this.scroll.addEventListener('scroll', () => this.schedule(), { passive: true });
    this.ro = new ResizeObserver(() => this.relayout());
    this.ro.observe(this.scroll);
    this.setDyn('reduction');
  }

  setDyn(d) {
    this.dyn = d;
    this.section.classList.remove('dyn-tacet', 'dyn-reduction', 'dyn-tutti');
    this.section.classList.add('dyn-' + d);
    document.querySelectorAll('#dyn button').forEach((b) => b.classList.toggle('on', b.dataset.dyn === d));
    this.svg.style.opacity = d === 'tacet' ? 0 : 1;
    this.svg.style.transition = 'opacity .4s ease';
    this.update(true);
  }

  // x positions (score coords) of the part staves
  geom() {
    const sr = this.score.getBoundingClientRect();
    const rx = (e) => { const r = e.getBoundingClientRect(); return { l: r.left - sr.left, r: r.right - sr.left, t: r.top - sr.top }; };
    const roll = rx(this.roll), gut = rx(this.gut), col = rx(this.column), st = rx(this.staves);
    return { sr, roll, gut, col, st, staff: (a) => st.l + STAFF_X[a] };
  }

  yOf(rect) { return rect.top - this.score.getBoundingClientRect().top; }

  // measure every item's vertical span from its words
  measure() {
    const top = this.score.getBoundingClientRect().top;
    for (const it of this.items) {
      let rects = null;
      if (it.range) { const r = it.range(); if (r) rects = r.getClientRects(); }
      if ((!rects || !rects.length) && it.el) rects = [it.el.getBoundingClientRect()];
      if (!rects || !rects.length) { it.y0 = it.y1 = null; continue; }
      let y0 = Infinity, y1 = -Infinity;
      for (const r of rects) { if (r.height < 2) continue; y0 = Math.min(y0, r.top); y1 = Math.max(y1, r.bottom); }
      it.y0 = y0 - top + 4; it.y1 = y1 - top - 4;
    }
  }

  relayout() {
    if (!this.section.classList.contains('on')) { this.dirty = true; return; }
    this.dirty = false;
    this.measure();
    this.draw();
    this.placeCue();
    this.update(true);
    for (const a of this.answers) a.reposition?.();
  }

  placeCue() {
    const g = this.geom();
    const sec = this.section.getBoundingClientRect();
    const y = this.scroll.clientHeight * CUE;
    const off = g.sr.left - sec.left;
    Object.assign(this.cueL.style, { top: y + 'px', left: off + g.roll.l - 22 + 'px' });
    Object.assign(this.cueR.style, { top: y + 'px', left: off + g.st.r + 4 + 'px' });

  }

  // staves, bar lines, rehearsal numbers, marks
  draw() {
    const g = this.geom();
    const H = this.score.scrollHeight;
    this.svg.setAttribute('width', g.sr.width); this.svg.setAttribute('height', H);
    this.svg.innerHTML = '';
    const top = this.column.offsetTop + (this.opts.staffTop?.() ?? 110);
    const bottom = this.opts.staffBottom ? this.opts.staffBottom() : H - window.innerHeight * 0.5 + 40;
    const staffG = sv('g', { class: 'staves' }, this.svg);
    // each agent's part is a coloured band the height of the movement: the page is built from its parts
    for (const a of AGENTS) {
      const x = g.staff(a);
      sv('rect', { x: x - 7, y: top, width: 14, height: bottom - top, fill: inkVar(a), 'fill-opacity': .13 }, staffG);
      sv('rect', { x: x - 7, y: top - 2, width: 14, height: 4, fill: inkVar(a) }, staffG);
    }
    // Ines's part: a vermilion field behind her roll, ruled heavier at the edge that faces the words
    sv('rect', { x: g.roll.l + 2, y: top, width: Math.max(0, g.roll.r - g.roll.l - 6), height: Math.max(0, bottom - top), fill: 'var(--ines)', 'fill-opacity': .07 }, staffG);
    sv('rect', { x: g.roll.r - 5, y: top, width: 2, height: bottom - top, fill: 'var(--ines)', 'fill-opacity': .55 }, staffG);
    this.opts.rollGuides?.(staffG, g, top, bottom);
    // bars: a system bracket in the gutter for each, the rehearsal number boxed at its head;
    // a bar line crosses each part's band, never the words
    this.gut.querySelectorAll('.reh').forEach((e) => e.remove());
    const bars = this.opts.bars();
    const ys = bars.map((b) => b.el.getBoundingClientRect().top - g.sr.top + 5);
    bars.forEach((b, i) => {
      const y = ys[i], y2 = (i + 1 < ys.length ? ys[i + 1] : bottom) - 12;
      const bx = g.gut.r - 8;
      sv('path', { d: `M${bx + 7} ${y + 22} L${bx} ${y + 26} L${bx} ${y2} L${bx + 7} ${y2 + 4}`, fill: 'none', stroke: this.opts.bracket || 'var(--ink)', 'stroke-width': 3, 'stroke-linejoin': 'miter', class: 'sysbr' }, staffG);
      for (const a of AGENTS) sv('rect', { x: g.staff(a) - 7, y: y - 1, width: 14, height: 2, fill: inkVar(a), 'fill-opacity': .6 }, staffG);
      const reh = el('div', 'reh', b.label);
      reh.style.top = y - 3 + 'px';
      this.gut.appendChild(reh);
    });
    // marks
    for (const it of this.items) {
      if (it.y0 == null) continue;
      const x = it.part === 'ines' ? g.roll.l + this.opts.rollX(it) : g.staff(it.part);
      if (it.kind === 'rest') { it.mark = sv('g', {}, this.svg); sv('rect', { x: x - 5, y: it.y0, width: 10, height: 4, fill: inkVar(it.part) }, it.mark); sv('line', { x1: x - 8, x2: x + 8, y1: it.y0, y2: it.y0, stroke: inkVar(it.part), 'stroke-width': 1 }, it.mark); continue; }
      it.mark = articulation(this.svg, it.part, x, it.y0, Math.max(it.y1, it.y0 + 6), { w: it.part === 'ines' ? 3.2 : 3, cap: it.kind === 'note' || it.kind === 'objection', objection: it.kind === 'objection' });
      it.mark.style.transition = 'opacity .3s ease';
    }
    this.drawOverview(g, top, bottom);
    this.opts.afterDraw?.(g);
  }

  // the whole movement at once: a miniature of every part, with the window bracketed
  drawOverview(g, top, bottom) {
    const W = 50, H = Math.max(200, this.section.clientHeight - 150);
    const k = H / Math.max(1, bottom - top + 60); this.ovK = k; this.ovTop = top;
    const o = this.ov; o.innerHTML = '';
    o.setAttribute('width', W + 8); o.setAttribute('height', H + 8);
    const Y = (y) => 4 + (y - top) * k;
    const bars = this.opts.bars();
    const ys = bars.map((b) => b.el.getBoundingClientRect().top - g.sr.top + 5);
    ys.push(bottom - 60);
    for (let i = 0; i < bars.length; i++) sv('rect', { x: 26, y: Y(ys[i]), width: 5, height: Math.max(1, (ys[i + 1] - ys[i]) * k - 1.5), fill: 'var(--faint)' }, o);
    sv('line', { x1: 23.5, x2: 23.5, y1: 4, y2: H + 4, stroke: 'var(--rule)', 'stroke-width': 1 }, o);
    const AX = { claude: 37, codex: 42, antigravity: 47 };
    for (const a of Object.keys(AX)) sv('line', { x1: AX[a], x2: AX[a], y1: 4, y2: H + 4, stroke: 'var(--rule-2)', 'stroke-width': 1 }, o);
    for (const it of this.items) {
      if (it.y0 == null || it.kind === 'rest') continue;
      const y0 = Y(it.y0), h = Math.max(2, (it.y1 - it.y0) * k);
      if (it.part === 'ines') { const rx = this.opts.rollX(it) / 112 * 21; sv('rect', { x: rx, y: y0, width: 2, height: h, fill: 'var(--ines)' }, o); }
      else sv('line', { x1: AX[it.part], x2: AX[it.part], y1: y0, y2: y0 + h, stroke: inkVar(it.part), 'stroke-width': 2, 'stroke-dasharray': it.part === 'codex' ? '1.5 1.5' : it.part === 'antigravity' ? '4 1.5' : 'none' }, o);
    }
    this.ovWin = sv('rect', { x: 0.5, y: 0, width: W + 1, height: 10, fill: 'none', stroke: 'var(--ink-2)', 'stroke-width': 1 }, o);
    this.ovCue = sv('line', { x1: -4, x2: W + 6, y1: 0, y2: 0, stroke: 'var(--ines)', 'stroke-width': 1 }, o);
    this.updateOverview();
  }
  updateOverview() {
    if (!this.ovWin) return;
    const k = this.ovK, t = this.ovTop, st = this.scroll.scrollTop, ch = this.scroll.clientHeight;
    this.ovWin.setAttribute('y', 4 + (st - t) * k); this.ovWin.setAttribute('height', Math.max(6, ch * k));
    const cy = 4 + (st + ch * CUE - t) * k; this.ovCue.setAttribute('y1', cy); this.ovCue.setAttribute('y2', cy);
  }

  // the score makes room for a part that is playing: her margin rests, the answering staff opens at reading size
  setAnswering() {
    const live = [...this.answers].filter((a) => !a.folded);
    const n = live.length;
    const was = this.section.dataset.answering || '0';
    this.section.dataset.answering = String(Math.min(2, n));
    live.forEach((a, i) => a.el.dataset.voice = n > 1 ? String(i + 1) : '');
    if (was !== this.section.dataset.answering) this.morph();
  }
  morph() {
    const t0 = performance.now(); cancelAnimationFrame(this.mraf);
    const step = () => { this.relayout(); if (performance.now() - t0 < 820) this.mraf = requestAnimationFrame(step); };
    this.mraf = requestAnimationFrame(step);
  }

  schedule() { if (!this.raf) this.raf = requestAnimationFrame(() => { this.raf = 0; this.update(); }); }

  // which notes are sounding, and where they are written
  update(force) {
    if (!this.items.length) { this.updateOverview(); return; }
    const cue = this.scroll.scrollTop + this.scroll.clientHeight * CUE;
    const sides = { l: [], r: [] };
    const blockedR = [...this.answers].filter((a) => a.y0 != null).map((a) => [a.y0 - 30, a.y0 + a.h + 30]);
    for (const it of this.items) {
      if (!it.note || it.y0 == null) continue;
      let on, y;
      const h = it.h || (it.h = it.note.offsetHeight || 60);
      if (this.dyn === 'tutti') { on = true; y = it.y0 - 4; }
      else if (this.dyn === 'tacet') { on = false; y = it.y0; }
      else {
        on = it.y0 <= cue + 200 && it.y1 >= cue - 70;
        y = Math.min(Math.max(cue - 22, it.y0 - 4), Math.max(it.y0 - 4, it.y1 - h));
      }
      if (it.side === 'r' && blockedR.some(([a, b]) => y + h > a && y < b)) on = false;
      it.want = y; it.on = on;
      if (on) sides[it.side].push(it);
      else it.note.classList.add('off');
      if (it.mark) it.mark.style.opacity = this.dyn === 'reduction' ? (on ? 1 : 0.55) : 1;
    }
    for (const s of ['l', 'r']) {
      const list = sides[s].sort((a, b) => a.want - b.want || a.order - b.order);
      let floor = s === 'l' && this.opts.floorL ? this.opts.floorL() : -Infinity;
      for (const it of list) {
        const y = Math.max(it.want, floor);
        it.note.style.top = y + 'px';
        it.note.classList.remove('off');
        floor = y + it.h + 18;
      }
    }
    this.updateOverview();
    this.opts.onUpdate?.(cue);
  }

  // a note element for an item, written in its part's face
  noteFor(it) {
    const n = el('div', `note ${it.side} ${it.part} off`);
    n.innerHTML = it.html;
    (it.side === 'l' ? this.notesL : this.notesR).appendChild(n);
    it.note = n;
    return n;
  }

  setItems(items) {
    this.notesL.querySelectorAll('.note').forEach((n) => n.remove());
    this.notesR.querySelectorAll('.note').forEach((n) => n.remove());
    this.items = items;
    items.forEach((it, i) => { it.order = i; it.side = it.part === 'ines' ? 'l' : 'r'; if (it.html) this.noteFor(it); });
  }

  addItem(it) {
    it.order = this.items.length; it.side = it.part === 'ines' ? 'l' : 'r';
    this.items.push(it); if (it.html) this.noteFor(it);
    this.relayout();
  }

  scrollToY(y, smooth) {
    this.scroll.scrollTo({ top: Math.max(0, y - this.scroll.clientHeight * CUE + 20), behavior: smooth ? 'smooth' : 'auto' });
  }
}

export function partInk(p) { return inkVar(p); }
