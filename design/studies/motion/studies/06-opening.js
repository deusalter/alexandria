// 06 — Opening a book. Three non-skeuomorphic ways from a spine on the shelf to the page.
import { el, split, rectIn, put, op, fonts, INK, clamp, lerp, mix } from '../lib/kit.js';

const BASE = 760;                  // shelf baseline
const PAGE = { x: 500, w: 600 };   // the reader's paper
const TAKE = 4300;
const VARIANTS = [
  { id: 'A', name: 'the spine becomes the edge', note: 'the spine narrows to its own edge-line, the line travels to the column’s margin and stands full height, and the paper opens rightward from it' },
  { id: 'B', name: 'the title becomes the first line', note: 'the paper rises out of the spine; the spine’s own letters turn a quarter and travel up to set the page’s first line' },
  { id: 'C', name: 'the neighbours part', note: 'the shelf opens at the book like a crowd stepping aside, nearest first, and the gap they leave is the page' },
];

export default {
  id: 'opening', n: '06', title: 'Opening a book',
  question: 'How does a book go from the shelf to the reader without a fake page-turn?',
  answer: 'By turning something the shelf already has into something the page needs. In A the spine’s edge becomes the column’s margin. In B the title on the spine becomes the first line of the page. In C the gap the neighbours leave becomes the page. Each move takes under a second and a half, and the text appears only once the paper has stopped.',
  ground: 'night', duration: TAKE * 3, poster: 1500,
  frames: [1000, 1500, 2300, TAKE + 900, TAKE + 1400, TAKE + 2200, 2 * TAKE + 1300, 2 * TAKE + 2400],
  phases: VARIANTS.map((v, i) => ({ at: i * TAKE, name: v.id + ' · ' + v.name.split(' ').slice(1, 3).join(' ') })),
  spec: [
    { name: 'A · neighbours dim', at: 500, dur: 400, ease: 'breath' },
    { name: 'A · spine narrows to its edge', at: 600, dur: 360, ease: 'lift' },
    { name: 'A · edge travels and stands', at: 900, dur: 600, ease: 'settle', note: 'height first, then position: the line is the column’s left margin' },
    { name: 'A · paper opens from the line', at: 1400, dur: 650, ease: 'settle' },
    { name: 'A · text appears', at: 1950, dur: 450, ease: 'breath' },
    { name: 'B · paper rises from the spine', at: TAKE + 600, dur: 800, ease: 'settle' },
    { name: 'B · title glyphs turn and travel', at: TAKE + 650, dur: 900, ease: 'settle', stagger: { each: 30, count: 9 }, note: 'rotate −90° → 0°, 13 → 30 px; first letter leads' },
    { name: 'B · chapter and text', at: TAKE + 1600, dur: 450, ease: 'breath' },
    { name: 'C · neighbours part, nearest first', at: 2 * TAKE + 500, dur: 800, ease: 'settle', stagger: { each: 22, count: 14 } },
    { name: 'C · the gap fills with paper', at: 2 * TAKE + 750, dur: 700, ease: 'settle' },
    { name: 'C · text appears', at: 2 * TAKE + 1450, dur: 450, ease: 'breath' },
  ],
  css: `
  [data-study=opening] .take { position:absolute; inset:0; }
  [data-study=opening] .sp { position:absolute; left:0; top:0; transform-origin:0 0; will-change:transform; }
  [data-study=opening] .sp i { position:absolute; left:50%; top:16px; writing-mode:vertical-rl; transform:translateX(-50%); font:400 13px/1 "EB Garamond"; font-style:normal; letter-spacing:.1em; font-variant-caps:all-small-caps; white-space:nowrap; }
  [data-study=opening] .shelf { position:absolute; left:120px; width:1360px; top:${BASE + 1}px; height:1px; background:#4a443b; }
  [data-study=opening] .paper { position:absolute; left:${PAGE.x}px; top:0; width:${PAGE.w}px; height:1000px; background:#ece5d6; transform-origin:0 0; }
  [data-study=opening] .edge { position:absolute; left:0; top:0; width:1.5px; height:1000px; background:#c8bea9; transform-origin:0 0; }
  [data-study=opening] .txt { position:absolute; left:${PAGE.x + 70}px; top:150px; width:${PAGE.w - 140}px; color:#2b2823; }
  [data-study=opening] .txt .hd { font:400 30px/1 "EB Garamond"; letter-spacing:.1em; font-variant-caps:all-small-caps; height:30px; white-space:pre; }
  [data-study=opening] .txt .ch { margin-top:22px; font:400 14px "EB Garamond"; letter-spacing:.12em; font-variant-caps:all-small-caps; color:#7a7265; }
  [data-study=opening] .txt .ct { font:italic 400 24px/1.2 "Literata"; margin:6px 0 30px; }
  [data-study=opening] .txt p { margin:0; font:400 18.5px/1.62 "Literata"; text-indent:1.4em; font-variant-numeric:oldstyle-nums; }
  [data-study=opening] .txt p:first-of-type { text-indent:0; }
  [data-study=opening] .gl { position:absolute; left:0; top:0; font:400 13px/1 "EB Garamond"; letter-spacing:.1em; font-variant-caps:all-small-caps; transform-origin:0 0; white-space:pre; }
  [data-study=opening] .vl { position:absolute; left:120px; top:900px; font:400 11px "Departure Mono"; letter-spacing:.14em; text-transform:uppercase; color:#8f887b; }
  [data-study=opening] .vl b { color:#e0d7c6; font-weight:400; margin-right:10px; }
  `,
  async mount(stage, ctx) {
    await fonts(['400 13px "EB Garamond"', '400 30px "Instrument Serif"', 'italic 400 24px Literata', '400 18.5px Literata', '400 11px "Departure Mono"']);
    const A = ctx.A;
    const md = A.works.find((w) => w.id === 'w-moby-dick');
    const others = A.works.filter((w) => w.id !== 'w-moby-dick' && w.spineMm > 0);
    const row = [...others.slice(0, 13), md, ...others.slice(13, 28)];
    const text = A.get('t-moby-dick-42');
    const lum = (c) => { const n = parseInt(c.slice(1), 16); return ((n >> 16) * 0.3 + ((n >> 8) & 255) * 0.59 + (n & 255) * 0.11) / 255; };
    const build = (L) => {
      el(L, 'div', 'shelf');
      const W = row.reduce((s, w) => s + w.spineMm * 1.25 + 3, 0);
      const mi = row.indexOf(md);
      let x = 800 - row.slice(0, mi).reduce((s, w) => s + w.spineMm * 1.25 + 3, 0) - (md.spineMm * 1.25) / 2;
      const sp = row.map((w, i) => {
        const wd = w.spineMm * 1.25, ht = w.heightMm * 2.05;
        const e = el(L, 'div', 'sp', null, { width: wd + 'px', height: ht + 'px', background: w.spineColor });
        const lab = el(e, 'i', '', w.short.length > 26 ? w.short.slice(0, 24) + '…' : w.short);
        lab.style.color = lum(w.spineColor) > 0.55 ? 'rgba(40,34,28,.8)' : 'rgba(240,232,216,.78)';
        const o = { e, lab, x, y: BASE - ht, w: wd, h: ht, i, d: i - mi };
        x += wd + 3; return o;
      });
      put(sp[mi].e, sp[mi].x, sp[mi].y);
      sp.forEach((s) => put(s.e, s.x, s.y));
      const paper = el(L, 'div', 'paper');
      const txt = el(L, 'div', 'txt');
      txt.innerHTML = `<div class="hd">Moby-Dick</div><div class="ch">Chapter 42</div><div class="ct">${text.title}</div>` + text.blocks.slice(0, 2).map((b) => `<p>${b.text}</p>`).join('');
      // clip text to the page height
      txt.style.height = '760px'; txt.style.overflow = 'hidden';
      return { sp, mid: sp[mi], paper, txt };
    };
    const takes = VARIANTS.map((v, n) => {
      const L = el(stage, 'div', 'take');
      const b = build(L);
      el(L, 'div', 'vl').innerHTML = `<b>${v.id}</b>${v.name}`;
      const o = { v, L, ...b };
      if (v.id === 'A') o.edge = el(L, 'div', 'edge');
      if (v.id === 'B') {
        // the spine's title, as separate glyphs, measured in its vertical setting
        const lab = b.mid.lab; const g = split(lab, 'char', 'c');
        const gr = g.map((c) => rectIn(c, stage));
        const hd = b.txt.querySelector('.hd'); hd.style.visibility = 'hidden';
        const tmp = el(stage, 'div', 'txt'); tmp.innerHTML = '<div class="hd">Moby-Dick</div>'; const tg = split(tmp.firstChild, 'char', 'c'); const tr = tg.map((c) => rectIn(c, stage)); tmp.remove();
        o.glyphs = g.map((c, i) => ({ el: el(L, 'span', 'gl', c.textContent), a: gr[i], b: tr[i] }));
        o.labGlyphs = g;
      }
      return o;
    });
    const P = ctx.p, O = ctx.o;
    return {
      render(T) {
        takes.forEach((q, n) => {
          const t = T - n * TAKE;
          const vis = t >= 0 && t < TAKE;
          q.L.style.visibility = vis ? 'visible' : 'hidden';
          if (!vis) return;
          op(q.L, (n === 0 ? 1 : O(t, 0, 300)) * (1 - O(t, TAKE - 300, 300)));
          const m = q.mid;
          if (q.v.id === 'A') {
            const dimK = O(t, 500, 400);
            q.sp.forEach((s) => { if (s !== m) { op(s.e, 1 - 0.85 * dimK); put(s.e, s.x + Math.sign(s.d) * 18 * P(t, 500, 700, 'settle'), s.y); } });
            const nar = P(t, 600, 360, 'lift');
            const stand = P(t, 900, 600, 'settle');
            // spine narrows to its left edge
            put(m.e, m.x, m.y, 1, 1 - O(t, 850, 120), '');
            m.e.style.transform += ` scale(${lerp(1, 0.02, nar).toFixed(4)},1)`;
            // the edge line: from the spine's left edge to the page margin, from spine height to full height
            const ex = lerp(m.x, PAGE.x, stand), ey = lerp(m.y, 0, stand), eh = lerp(m.h, 1000, stand);
            q.edge.style.transform = `translate(${ex.toFixed(2)}px,${ey.toFixed(2)}px) scaleY(${(eh / 1000).toFixed(4)})`;
            op(q.edge, t >= 850 ? 1 - O(t, 2600, 500) : 0);
            const openK = P(t, 1400, 650, 'settle');
            q.paper.style.transform = `scaleX(${openK.toFixed(4)})`; op(q.paper, openK > 0.001 ? 1 : 0);
            op(q.txt, O(t, 1950, 450));
          } else if (q.v.id === 'B') {
            const dimK = O(t, 450, 450);
            q.sp.forEach((s) => { if (s !== m) op(s.e, 1 - 0.85 * dimK); });
            const rise = P(t, 600, 800, 'settle');
            // paper rises out of the spine's rectangle
            const px = lerp(m.x, PAGE.x, rise), py = lerp(m.y, 0, rise), pw = lerp(m.w, PAGE.w, rise), ph = lerp(m.h, 1000, rise);
            q.paper.style.transformOrigin = '0 0';
            q.paper.style.transform = `translate(${(px - PAGE.x).toFixed(2)}px,${py.toFixed(2)}px) scale(${(pw / PAGE.w).toFixed(4)},${(ph / 1000).toFixed(4)})`;
            q.paper.style.background = mix(md.spineColor, '#ece5d6', rise);
            op(q.paper, t >= 600 ? 1 : 0);
            op(m.e, 1 - O(t, 600, 200));
            const fly = t >= 600;
            q.labGlyphs.forEach((c) => (c.style.visibility = fly ? 'hidden' : 'visible'));
            q.glyphs.forEach((g, i) => {
              const k = P(t, 650 + i * 30, 900, 'settle');
              const s = lerp(1, 30 / 13, k);
              // vertical glyph box: rotate from 90deg (as on the spine) to 0
              const x = lerp(g.a.x + g.a.w, g.b.x, k), y = lerp(g.a.y, g.b.y, k);
              g.el.style.color = mix('#2a2621', '#2b2823', k);
              put(g.el, x, y, s, fly ? 1 : 0, ` rotate(${lerp(90, 0, k).toFixed(2)}deg)`);
            });
            op(q.txt, O(t, 1600, 450));
          } else {
            const part = (s) => P(t, 500 + Math.abs(s.d) * 22, 800, 'settle');
            const gapL = PAGE.x - 12, gapR = PAGE.x + PAGE.w + 12;
            q.sp.forEach((s) => {
              if (s === m) return;
              const k = part(s);
              const dx = s.d < 0 ? Math.min(0, gapL - (m.x)) : Math.max(0, gapR - (m.x + m.w));
              put(s.e, s.x + dx * k, s.y, 1, 1 - 0.55 * O(t, 900, 600));
            });
            const fill = P(t, 750, 700, 'settle');
            const px = lerp(m.x, PAGE.x, fill), pw = lerp(m.w, PAGE.w, fill), py = lerp(m.y, 0, fill), ph = lerp(m.h, 1000, fill);
            q.paper.style.transform = `translate(${(px - PAGE.x).toFixed(2)}px,${py.toFixed(2)}px) scale(${(pw / PAGE.w).toFixed(4)},${(ph / 1000).toFixed(4)})`;
            q.paper.style.background = mix(md.spineColor, '#ece5d6', fill);
            op(q.paper, t >= 750 ? 1 : 0); op(m.e, 1 - O(t, 750, 160));
            op(q.txt, O(t, 1450, 450));
          }
        });
      },
    };
  },
};
