// 04 — Residue. The long answer folds down into a gloss that stays; a copy of the whole travels to memory.
import { el, svg, rectIn, put, op, fonts, INK, qpt, clamp, lerp, md, drawPath } from '../lib/kit.js';

const T = {
  peel: 900, peelDur: 380,
  fly: 1250, flyDur: 1150,
  fold: 1050, foldDur: 800,
  gloss: 1900, glossDur: 700,
  shift: 1950, shiftDur: 600,
  split: 2500, splitDur: 520,
  refs: 2900, refDur: 520,
  reset: 7000, resetDur: 600,
};
const SLOT = { x0: 330, y: 862, w: 214, gap: 14 };
const OLD = ['cl-i-02', 'cl-i-01', 'cl-h-09', 'cl-i-06', 'cl-u-01'];

export default {
  id: 'residue', n: '04', title: 'Residue',
  question: 'When an exchange ends, what stays on the page, what leaves, and where does it go?',
  answer: 'A copy of the whole answer peels off and travels to Claude’s memory, where it is filed as two slips, an interpretation and a research question. The answer on the page folds down to the height of the sentence it was about and opens again as a gloss of under forty words. Her cross-references are drawn last.',
  ground: 'paper', duration: 7800, poster: 3600,
  frames: [400, 1100, 1450, 1800, 2200, 2700, 3600, 7400],
  phases: [{ at: 0, name: 'answer' }, { at: T.peel, name: 'copy' }, { at: T.fold, name: 'fold' }, { at: T.gloss, name: 'gloss' }, { at: T.split, name: 'filed' }, { at: T.refs, name: 'refs' }, { at: T.reset, name: 'reset' }],
  spec: [
    { name: 'Copy peels off the answer', at: T.peel, dur: T.peelDur, ease: 'lift', voice: 'claude', note: '6 px down-right: a sheet lifted from a sheet' },
    { name: 'Copy shrinks and travels to memory', at: T.fly, dur: T.flyDur, ease: 'settle', voice: 'claude', note: 'one arc; scale 1 → 0.2, so the text is still visibly text in flight' },
    { name: 'Answer folds to its sentence', at: T.fold, dur: T.foldDur, ease: 'lift', note: 'scaleY toward the anchor line, ink fading as it folds' },
    { name: 'Gloss unfolds in place', at: T.gloss, dur: T.glossDur, ease: 'crit', voice: 'claude' },
    { name: 'Memory makes room', at: T.shift, dur: T.shiftDur, ease: 'crit', stagger: { each: 40, count: 5 }, note: 'the slips already there move one place along before the copy lands' },
    { name: 'Copy files as two slips', at: T.split, dur: T.splitDur, ease: 'crit', voice: 'claude', note: 'cl-i-03 and cl-r-02, the items the summons actually wrote' },
    { name: 'Her cross-references draw', at: T.refs, dur: T.refDur, ease: 'ink', voice: 'human', stagger: { each: 160, count: 2 } },
    { name: 'Study resets', at: T.reset, dur: T.resetDur, ease: 'breath' },
  ],
  css: `
  [data-study=residue] .rd { position:absolute; left:250px; top:120px; width:560px; font:400 19px/1.62 "Literata"; color:#2b2823; font-variant-numeric:oldstyle-nums; }
  [data-study=residue] .rd p { margin:0 0 .7em; }
  [data-study=residue] .rd .sp { font:400 14px "EB Garamond"; letter-spacing:.12em; font-variant-caps:all-small-caps; color:#7a7265; margin-right:.5em; }
  [data-study=residue] .rd .anc { background:rgba(154,59,31,.10); }
  [data-study=residue] .rh { position:absolute; left:250px; top:74px; font:400 14px "EB Garamond"; letter-spacing:.1em; font-variant-caps:all-small-caps; color:#7a7265; }
  [data-study=residue] .ans { position:absolute; left:900px; top:96px; width:440px; font:400 14.5px/1.5 "Source Serif 4"; color:#3d342a; transform-origin: 0 0; }
  [data-study=residue] .ans p { margin:0 0 .55em; }
  [data-study=residue] .ans .pr { font:italic 400 15px "Alegreya"; color:${INK.human}; margin-bottom:.8em; }
  [data-study=residue] .ans .pr i { color:${INK.claude}; }
  [data-study=residue] .ans .sg { font:400 12px "EB Garamond"; letter-spacing:.12em; font-variant-caps:all-small-caps; color:${INK.claude}; }
  [data-study=residue] .ans.copy { z-index:6; background:var(--paper); box-shadow: 0 0 0 1px rgba(165,103,26,.0); }
  [data-study=residue] .gl { position:absolute; left:900px; width:330px; font:italic 400 16.5px/1.45 "Source Serif 4"; color:${INK.claude}; transform-origin:0 0; }
  [data-study=residue] .gl .sg { font-style:normal; font:400 12px "EB Garamond"; letter-spacing:.12em; font-variant-caps:all-small-caps; }
  [data-study=residue] .gl::before { content:""; position:absolute; left:-18px; top:6px; bottom:6px; width:1.5px; background:${INK.claude}; opacity:.6; }
  [data-study=residue] .mem { position:absolute; left:0; top:830px; width:1600px; height:170px; border-top:1px solid #d6ccba; background:#e7dfcf; }
  [data-study=residue] .mem .ml { position:absolute; left:80px; top:30px; width:220px; font:400 11px/1.6 "Departure Mono"; letter-spacing:.12em; text-transform:uppercase; color:${INK.claude}; }
  [data-study=residue] .mem .ml small { display:block; color:#8f8574; letter-spacing:.06em; text-transform:none; margin-top:4px; }
  [data-study=residue] .slip { z-index:3; position:absolute; left:0; top:0; width:${SLOT.w}px; height:104px; background:#f3ede1; border:1px solid #d3c7b3; padding:10px 12px; font:400 13.5px/1.3 "Source Serif 4"; color:#3d342a; overflow:hidden; }
  [data-study=residue] .slip span { display:-webkit-box; -webkit-line-clamp:3; -webkit-box-orient:vertical; overflow:hidden; }
  [data-study=residue] .slip b { display:block; font:400 10px "Departure Mono"; letter-spacing:.08em; color:${INK.claude}; font-weight:400; margin-bottom:5px; }
  [data-study=residue] .slip.new { border-color:${INK.claude}; }
  [data-study=residue] .ref { position:absolute; font:italic 400 15px "Alegreya"; color:${INK.human}; white-space:nowrap; }
  [data-study=residue] .ref span { font:400 10px "Departure Mono"; font-style:normal; letter-spacing:.06em; margin-left:6px; color:#a56a55; }
  [data-study=residue] svg.lk { position:absolute; left:0; top:0; overflow:visible; }
  [data-study=residue] svg.lk path { fill:none; stroke:${INK.human}; stroke-width:1; opacity:.7; }
  `,
  async mount(stage, ctx) {
    await fonts(['400 19px Literata', '400 14.5px "Source Serif 4"', 'italic 400 16.5px "Source Serif 4"', 'italic 400 15px Alegreya', '400 14px "EB Garamond"', '400 11px "Departure Mono"']);
    const A = ctx.A; const S = A.get('s-04');
    el(stage, 'div', 'rh', 'Plato · Phaedrus · 274–275 · Jowett');
    const rd = el(stage, 'div', 'rd');
    const b9 = A.get('t-phaedrus-274:9').text; const q = S.anchor.quote; const qi = b9.indexOf(q);
    const st = b9.lastIndexOf('. ', qi - 200) + 2;
    const b10 = A.get('t-phaedrus-274:10').text, b11 = A.get('t-phaedrus-274:11');
    rd.innerHTML = `<p><span class="sp">Socrates</span>… ${b9.slice(st, qi)}<span class="anc">${q}</span>${b9.slice(qi + q.length)}</p><p><span class="sp">Phaedrus</span>${b10}</p>` + (b11 ? `<p><span class="sp">${b11.speaker}</span>${b11.text}</p>` : '');
    const anc = rd.querySelector('.anc');
    const ar = [...anc.getClientRects()]; const aR = rectIn(anc, stage);
    const ancY = rectIn(anc, stage).y;
    const mk = (cls) => {
      const a = el(stage, 'div', 'ans ' + cls);
      a.innerHTML = `<p class="pr"><i>@claude</i> is Thamus right about my notebooks?</p>` + S.response.map((p) => `<p>${md(p)}</p>`).join('') + `<span class="sg">— Claude · 8 Apr 2025</span>`;
      return a;
    };
    const ans = mk('orig');
    const copy = mk('copy');
    const aBox = rectIn(ans, stage);
    const gl = el(stage, 'div', 'gl'); gl.innerHTML = `${S.residue.gloss.replace(' — Claude', '')} <span class="sg">— Claude</span>`;
    gl.style.top = ancY - 6 + 'px';
    const mem = el(stage, 'div', 'mem');
    el(mem, 'div', 'ml').innerHTML = `Claude Code · memory<small>interpretations, research, hypotheses — its own, fallible, revisable</small>`;
    const slotX = (i) => SLOT.x0 + i * (SLOT.w + SLOT.gap);
    const old = OLD.map((id, i) => {
      const m = A.get(id); const s = el(stage, 'div', 'slip');
      s.innerHTML = `<b>${id} · ${A.formatDate(m.date || m.updated || m.created || '2025-01-01')}</b><span>${m.title || m.claim}</span>`;
      return { s, i };
    });
    const news = S.residue.memory.map((id, j) => {
      const m = A.get(id); const s = el(stage, 'div', 'slip new');
      s.innerHTML = `<b>${id} · 8 Apr 2025</b><span>${m.title || m.question}</span>`;
      return s;
    });
    // cross-references (hers): small tags below the gloss
    const lk = svg(stage, 'svg', { class: 'lk', width: 1600, height: 1000 });
    const refs = S.residue.crossrefs.map((c, i) => {
      const r = el(stage, 'div', 'ref'); const h = A.get(c.to);
      r.innerHTML = `${c.label}<span>${A.formatDate(h.date)}</span>`;
      return { r, c };
    });
    const glR = rectIn(gl, stage);
    refs.forEach((o, i) => {
      o.x = 920; o.y = glR.y + glR.h + 26 + i * 28;
      o.r.style.left = o.x + 'px'; o.r.style.top = o.y + 'px';
      const sx = 826, sy = aR.y + aR.h - 12;
      o.p = svg(lk, 'path', { d: `M${sx},${sy} C${sx + 40},${sy} ${o.x - 50},${o.y + 11} ${o.x - 6},${o.y + 11}`, pathLength: 1 });
    });
    const aCx = aBox.x, aCy = aBox.y;
    const P = ctx.p, O = ctx.o;
    return {
      render(t) {
        const rs = O(t, T.reset, T.resetDur);
        // the original answer folds toward the anchor line
        const f = P(t, T.fold, T.foldDur, 'lift');
        const back = P(t, T.reset, T.resetDur, 'settle');
        const sy = lerp(1, 0.04, f * (1 - back));
        const oy = ancY - aBox.y; // fold origin, relative to the block
        ans.style.transformOrigin = `0 ${oy}px`;
        ans.style.transform = `scaleY(${sy.toFixed(4)})`;
        op(ans, lerp(1, 0, O(t, T.fold + 200, T.foldDur - 200)) * (1 - rs) + rs);
        // the copy
        const peel = P(t, T.peel, T.peelDur, 'lift');
        const fly = P(t, T.fly, T.flyDur, 'settle');
        const sc = lerp(1, 0.2, fly);
        const tx = slotX(0) - 6, ty = SLOT.y + 4;
        const [x, y] = qpt(aCx + 6 * peel, aCy + 6 * peel, aCx + 140, SLOT.y - 60, tx, ty, fly);
        copy.style.transformOrigin = '0 0';
        put(copy, x - aCx, y - aCy, sc);
        const sp = P(t, T.split, T.splitDur, 'crit');
        op(copy, t >= T.peel && t < T.split + 160 ? (1 - O(t, T.split, 160)) : 0);
        copy.style.boxShadow = `0 0 0 ${(1 / sc).toFixed(2)}px rgba(165,103,26,${(0.5 * peel).toFixed(2)})`;
        // gloss unfolds
        const g = P(t, T.gloss, T.glossDur, 'crit');
        gl.style.transform = `scaleY(${lerp(0.04, 1, g).toFixed(4)})`;
        op(gl, O(t, T.gloss, 300) * (1 - rs));
        // memory: make room, then two slips
        const sh = (i) => P(t, T.shift + i * 40, T.shiftDur, 'crit') * (1 - back);
        old.forEach(({ s, i }) => put(s, slotX(i + 2 * sh(i)), SLOT.y, 1, 1));
        news.forEach((s, j) => {
          put(s, slotX(0) + j * (SLOT.w + SLOT.gap) * sp, SLOT.y + (1 - sp) * 6, 1, t >= T.split ? O(t, T.split, 200) * (1 - rs) : 0);
        });
        refs.forEach((o, i) => {
          const k = P(t, T.refs + i * 160, T.refDur, 'ink');
          drawPath(o.p, k * (1 - rs));
          op(o.r, O(t, T.refs + i * 160 + 260, 400) * (1 - rs));
        });
      },
    };
  },
};
