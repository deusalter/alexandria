// 10 — Time travel in human memory: fifteen years as strata; scrubbing breathes; arrival opens a fissure.
import { el, put, op, fonts, INK, clamp, lerp, rng } from '../lib/kit.js';

const X0 = 230, X1 = 1370, LINE = 430; // field, and the depth line (the present scrub position)
const YEARS = []; for (let y = 2026; y >= 2011; y--) YEARS.push(y);
const HOPS = [
  { id: 'h-2019-03-17', from: 600, dur: 2100, open: 2750, close: 6100 },
  { id: 'h-2013-01-13', from: 6500, dur: 1700, open: 8250, close: 11300 },
];
const DUR = 12000, GAP = 360;

export default {
  id: 'strata', n: '10', title: 'Time travel in human memory',
  question: 'What does it feel like to travel fifteen years down through her archive and arrive at one day?',
  answer: 'Like taking a core sample. Years lie as strata, newest on top. A scrub is a dive in which the column breathes: it compresses with speed so that all fifteen years can be seen at once, and thickens again on arrival. At the date, the strata split along a fissure, and the entry surfaces in it in her own hand, still dated.',
  ground: 'paper', duration: DUR, poster: 3600,
  frames: [300, 1100, 1700, 2400, 2900, 3600, 7200, 8800],
  phases: [{ at: 0, name: 'today' }, { at: HOPS[0].from, name: 'dive' }, { at: HOPS[0].open, name: '17 Mar 2019' }, { at: HOPS[1].from, name: 'dive' }, { at: HOPS[1].open, name: '13 Jan 2013' }],
  spec: [
    { name: 'Dive to 2019', at: HOPS[0].from, dur: HOPS[0].dur, ease: 'breath', note: 'position on a symmetric ease; the column’s scale follows speed, 1 → 0.42 → 1 (it breathes)' },
    { name: 'Date readout ticks', at: HOPS[0].from, dur: HOPS[0].dur, ease: 'linear', note: 'month by month at the depth line; never animated itself' },
    { name: 'Fissure opens', at: HOPS[0].open, dur: 620, ease: 'crit', note: `strata above lift ${GAP / 2} px, below drop ${GAP / 2} px` },
    { name: 'Entry surfaces in her hand', at: HOPS[0].open + 220, dur: 560, ease: 'settle', voice: 'human', note: 'rises 10 px out of the fissure' },
    { name: 'Fissure closes', at: HOPS[0].close, dur: 360, ease: 'lift' },
    { name: 'Dive to 2013', at: HOPS[1].from, dur: HOPS[1].dur, ease: 'breath' },
    { name: 'Fissure opens', at: HOPS[1].open, dur: 620, ease: 'crit' },
    { name: 'Entry surfaces', at: HOPS[1].open + 220, dur: 560, ease: 'settle', voice: 'human' },
  ],
  css: `
  [data-study=strata] .band { position:absolute; left:${X0}px; width:${X1 - X0}px; top:0; transform-origin:0 0; will-change:transform; }
  [data-study=strata] .band i { position:absolute; top:0; width:1px; background:#6d5a48; }
  [data-study=strata] .band i.m { width:2px; background:${INK.human}; }
  [data-study=strata] .yr { position:absolute; left:120px; top:0; font:400 13px "EB Garamond"; letter-spacing:.06em; color:#4d463d; font-variant-numeric:lining-nums; }
  [data-study=strata] .depth { position:absolute; left:${X0 - 30}px; width:${X1 - X0 + 60}px; top:${LINE}px; height:1px; background:${INK.human}; opacity:.55; }
  [data-study=strata] .read { position:absolute; left:${X1 + 26}px; top:${LINE - 9}px; font:400 13px "Departure Mono"; letter-spacing:.06em; color:${INK.human}; white-space:pre; }
  [data-study=strata] .read small { display:block; font-size:10px; color:#a2836f; margin-top:3px; }
  [data-study=strata] .entry { position:absolute; left:${X0 + 40}px; width:840px; top:0; z-index:4; }
  [data-study=strata] .sky { position:absolute; left:0; top:0; width:1600px; height:120px; background:linear-gradient(var(--paper) 55%, rgba(239,232,218,0)); z-index:5; }
  [data-study=strata] .entry .h { font:400 10px "Departure Mono"; letter-spacing:.1em; text-transform:uppercase; color:#a2836f; }
  [data-study=strata] .entry .t { font:italic 400 24px/1.2 "Alegreya"; color:${INK.human}; margin:4px 0 8px; }
  [data-study=strata] .entry p { margin:0 0 .3em; font:italic 400 18px/1.45 "Alegreya"; color:#5a2a1a; }
  [data-study=strata] .lead { position:absolute; width:1px; background:${INK.human}; transform-origin:0 0; }
  [data-study=strata] .surface { position:absolute; left:${X0 - 30}px; width:${X1 - X0 + 60}px; height:1px; background:#2b2823; }
  [data-study=strata] .ttl { z-index:6; position:absolute; left:120px; top:56px; font:400 11px "Departure Mono"; letter-spacing:.16em; text-transform:uppercase; color:#958c7d; }
  `,
  async mount(stage, ctx) {
    await fonts(['400 13px "EB Garamond"', '400 13px "Departure Mono"', 'italic 400 24px Alegreya', 'italic 400 18px Alegreya']);
    const A = ctx.A;
    el(stage, 'div', 'sky');
    el(stage, 'div', 'ttl', 'Human memory · Ines Varley · 9 Jan 2011 – 14 Dec 2026');
    const items = A.timeline().filter((x) => x.provenance === 'human');
    const mems = new Set(A.memories.map((m) => m.id));
    const count = {}; items.forEach((x) => { const y = +x.date.slice(0, 4); count[y] = (count[y] || 0) + 1; });
    // world: depth in px at zoom 1; thickness by how much she wrote that year
    let acc = 30; const band = {};
    const R = rng(11);
    const hatch = (i) => {
      const ang = [0, 0, 90, 0, 0, 90, 0, 0][i % 8];
      const gap = 3 + (i * 7) % 4, ink = (0.16 + ((i * 5) % 7) * 0.025).toFixed(3);
      return ang === 90 ? `repeating-linear-gradient(90deg, rgba(60,48,36,${ink}) 0 1px, transparent 1px ${gap + 3}px)` : `repeating-linear-gradient(0deg, rgba(60,48,36,${ink}) 0 1px, transparent 1px ${gap}px)`;
    };
    YEARS.forEach((y, i) => {
      const h = 34 + (count[y] || 0) * 3.4;
      const e = el(stage, 'div', 'band', null, { height: h + 'px', background: hatch(i), borderTop: '1px solid rgba(60,48,36,.6)' });
      const lab = el(stage, 'div', 'yr', String(y));
      band[y] = { y0: acc, h, e, lab };
      acc += h + 2;
    });
    const worldH = acc;
    const dayY = (iso) => { const y = +iso.slice(0, 4); const b = band[y]; const d0 = Date.UTC(y, 0, 1), d1 = Date.UTC(y + 1, 0, 1); const f = (Date.parse(iso) - d0) / (d1 - d0); return b.y0 + (1 - f) * b.h; };
    // marks: x by a stable hash, y by date inside the year (newer higher)
    items.forEach((x) => {
      const y = +x.date.slice(0, 4); const b = band[y]; if (!b) return;
      const m = el(b.e, 'i', mems.has(x.id) ? 'm' : '');
      const yy = dayY(x.date) - b.y0; const hh = mems.has(x.id) ? 10 : 6;
      m.style.left = (40 + R() * (X1 - X0 - 80)).toFixed(1) + 'px'; m.style.top = clamp(yy - hh / 2, 1, b.h - hh - 1) + 'px'; m.style.height = hh + 'px';
      if (!mems.has(x.id)) m.style.opacity = '.45';
    });
    const surface = el(stage, 'div', 'surface');
    const depth = el(stage, 'div', 'depth');
    const read = el(stage, 'div', 'read');
    const entries = HOPS.map((h) => {
      const m = A.get(h.id); const e = el(stage, 'div', 'entry');
      e.innerHTML = `<div class="h">${m.kind} · ${A.formatDate(m.date)} · ${m.source}</div><div class="t">${m.title}</div>` + (h.id.endsWith('03-17') ? m.text.slice(2, 4) : m.text.slice(0, 3)).map((p) => `<p>${p.replace(/\*([^*]+)\*/g, '<em>$1</em>')}</p>`).join('');
      return { h, e, wy: dayY(m.date) };
    });
    // camera: depth (world y at the line) and zoom, both pure functions of t
    const cam = (t) => {
      let wy = dayY('2026-12-14'), v = 0;
      let prev = wy;
      for (const e of entries) {
        const k = ctx.p(t, e.h.from, e.h.dur, 'breath');
        const k2 = ctx.p(t - 16, e.h.from, e.h.dur, 'breath');
        const ny = lerp(prev, e.wy, k); v += Math.abs(lerp(prev, e.wy, k) - lerp(prev, e.wy, k2)) / 16;
        wy = t >= e.h.from ? ny : wy; prev = e.wy;
      }
      const z = ctx.reduced ? 1 : lerp(1, 0.42, clamp(v / 0.55));
      return { wy, z };
    };
    const dateAt = (wy) => {
      for (const y of YEARS) { const b = band[y]; if (wy >= b.y0 - 1 && wy <= b.y0 + b.h + 2) { const f = clamp(1 - (wy - b.y0) / b.h); const d = new Date(Date.UTC(y, 0, 1) + f * 365.25 * 864e5); return d; } }
      return new Date(Date.UTC(2011, 0, 9));
    };
    const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    return {
      render(t) {
        const { wy, z } = cam(t);
        // fissure
        let gap = 0, splitW = null, which = null;
        entries.forEach((e) => {
          const o = ctx.p(t, e.h.open, 620, 'crit') * (1 - ctx.p(t, e.h.close, 360, 'lift'));
          if (o > 0) { gap = GAP * o; splitW = e.wy; which = e; }
          const a = ctx.o(t, e.h.open + 220, 560) * (1 - ctx.o(t, e.h.close, 240));
          const rise = 10 * (1 - ctx.p(t, e.h.open + 220, 560, 'settle'));
          e.hh = e.hh || e.e.offsetHeight;
          put(e.e, 0, LINE - GAP / 2 + (GAP - e.hh) / 2 + rise, 1, a);
          e.e.style.left = X0 + 40 + 'px';
        });
        const sy = (w) => LINE + (w - wy) * z + (splitW == null ? 0 : w <= splitW ? -gap / 2 : gap / 2);
        YEARS.forEach((y) => {
          const b = band[y];
          const top = sy(b.y0); const inSplit = splitW != null && splitW > b.y0 && splitW < b.y0 + b.h;
          b.e.style.transform = `translate3d(0,${top.toFixed(2)}px,0) scaleY(${z.toFixed(4)})`;
          if (inSplit) {
            // the band that holds the day splits with the fissure: clip it into two halves
            const cut = (splitW - b.y0);
            b.e.style.clipPath = gap > 0.5 ? `polygon(0 0, 100% 0, 100% ${cut}px, 0 ${cut}px)` : 'none';
            if (!b.lower) { b.lower = b.e.cloneNode(true); b.e.parentNode.insertBefore(b.lower, b.e.nextSibling); }
            b.lower.style.display = gap > 0.5 ? 'block' : 'none';
            b.lower.style.transform = `translate3d(0,${(top + gap).toFixed(2)}px,0) scaleY(${z.toFixed(4)})`;
            b.lower.style.clipPath = `polygon(0 ${cut}px, 100% ${cut}px, 100% 100%, 0 100%)`;
          } else { b.e.style.clipPath = 'none'; if (b.lower) b.lower.style.display = 'none'; }
          put(b.lab, 120, top + (b.h * z) / 2 - 9 + (inSplit && gap > 0 ? -gap / 2 * 0 : 0), 1, clamp(1 - Math.abs(top + (b.h * z) / 2 - LINE) / 900 + 0.15));
        });
        op(depth, 0.55 * (1 - clamp(gap / (GAP * 0.4))));
        put(surface, X0 - 30, sy(band[2026].y0) - 6, 1, 1);
        const d = dateAt(wy);
        const exact = which && gap > GAP * 0.5 ? A.formatDate(A.get(which.h.id).date) : `${String(d.getUTCDate()).padStart(2, ' ')} ${MON[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
        read.innerHTML = `${exact}<small>${which && gap > GAP * 0.5 ? 'arrived' : z < 0.9 ? 'diving' : 'depth line'}</small>`;
      },
    };
  },
};
