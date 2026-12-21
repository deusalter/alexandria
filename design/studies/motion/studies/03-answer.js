// 03 — The answer forming. Four alternatives to the typewriter, fed by one identical token stream.
import { el, split, rectIn, op, mix, rng, fonts, INK, clamp, lerp, md } from '../lib/kit.js';

const GRADES = ['Redaction 10', 'Redaction 20', 'Redaction 35', 'Redaction 50', 'Redaction 70', 'Redaction 100', 'Redaction'];
const V = [
  { id: 'A', name: 'develops like a print', face: '"Source Serif 4"', note: 'each word comes up out of the tray: blur 4 → 0 px, sepia latent ink to final ink, 900 ms from its arrival; the front is three lines deep and soft' },
  { id: 'B', name: 'set by the line', face: '"Source Serif 4"', note: 'a line is shown only when it is complete; until then a composing rule lengthens beneath it. Nothing half-formed is ever in front of the eye' },
  { id: 'C', name: 'condenses from marks', face: '"Source Serif 4"', note: 'tokens land as marks the length of their words (you see how much is coming); letters condense out of them at a steady reading pace, 21 words a second, never ahead of arrival' },
  { id: 'D', name: 'resolves coarse to fine', face: '"Redaction"', note: 'each word steps through seven grades of Redaction, the same metrics at every grade, so nothing reflows' },
];
const START = 500;

export default {
  id: 'answer', n: '03', title: 'The answer forming',
  question: 'What can replace token-by-token typing, so that a reader can follow an answer while it is still arriving?',
  answer: 'Any form in which the layout is decided before the ink arrives, and the eye is never asked to read a half-made word. Developing and coarse-to-fine are calm to watch. Setting by the line is the most legible. Marks-then-letters shows how much is coming and lets the reveal run at reading pace, however bursty the stream.',
  ground: 'night', duration: 9200, poster: 2600,
  frames: [700, 1300, 1900, 2600, 3400, 4400, 6200, 8900],
  phases: [{ at: 0, name: 'summoned' }, { at: START, name: 'stream' }, { at: 5400, name: 'complete' }, { at: 8600, name: 'reset' }],
  spec: [
    { name: 'Token stream (shared)', at: START, dur: 5000, ease: 'linear', note: 'bursts of 1–4 words every 40–100 ms (about 35 words a second); 150 ms rests at sentence ends; identical in all four' },
    { name: 'A · word develops', at: START, dur: 900, ease: 'breath', voice: 'claude', stagger: { each: 36, count: 127 }, note: V[0].note },
    { name: 'B · line set', at: START + 400, dur: 280, ease: 'settle', voice: 'claude', stagger: { each: 360, count: 13 }, note: V[1].note },
    { name: 'C · mark lands', at: START, dur: 140, ease: 'settle', voice: 'claude', stagger: { each: 36, count: 127 } },
    { name: 'C · letters condense', at: START + 180, dur: 260, ease: 'breath', voice: 'claude', stagger: { each: 48, count: 127 }, note: V[2].note },
    { name: 'D · seven grades', at: START, dur: 720, ease: 'steps8', voice: 'claude', stagger: { each: 36, count: 127 }, note: V[3].note },
    { name: 'All four clear', at: 8600, dur: 500, ease: 'depart' },
  ],
  css: `
  [data-study=answer] .q { position:absolute; width:800px; height:500px; }
  [data-study=answer] .rule-v { position:absolute; left:800px; top:40px; width:1px; height:920px; background:#2c2a26; }
  [data-study=answer] .rule-h { position:absolute; top:500px; left:40px; height:1px; width:1520px; background:#2c2a26; }
  [data-study=answer] .lab { position:absolute; left:72px; top:44px; font:400 11px "Departure Mono"; letter-spacing:.14em; text-transform:uppercase; color:#7c7569; }
  [data-study=answer] .lab b { color:${INK.claudeN}; font-weight:400; margin-right:10px; }
  [data-study=answer] .pr { position:absolute; left:72px; top:70px; font:italic 400 15px "Alegreya"; color:${INK.humanN}; }
  [data-study=answer] .pr i { color:${INK.claudeN}; }
  [data-study=answer] .txt { position:absolute; left:72px; top:108px; width:480px; font:400 15.5px/1.56 "Source Serif 4"; color:#d9d0bf; font-variant-numeric:oldstyle-nums; }
  [data-study=answer] .txt p { margin:0 0 .5em; }
  [data-study=answer] .txt.D { font-family:"Redaction"; font-size:16.5px; line-height:1.5; }
  [data-study=answer] .w { will-change: opacity, filter; }
  [data-study=answer] .mk { position:absolute; height:7px; border-radius:1px; background:#5d574d; transform-origin:0 100%; }
  [data-study=answer] .stick { position:absolute; height:1px; background:${INK.claudeN}; transform-origin:0 50%; opacity:.7; }
  [data-study=answer] .sig { position:absolute; left:72px; font:400 12px "EB Garamond"; letter-spacing:.12em; font-variant-caps:all-small-caps; color:${INK.claudeN}; }
  `,
  async mount(stage, ctx) {
    await fonts(['400 15.5px "Source Serif 4"', 'italic 400 15.5px "Source Serif 4"', 'italic 400 15px Alegreya', '400 11px "Departure Mono"', '400 12px "EB Garamond"', ...GRADES.map((g) => `400 16.5px "${g}"`), 'italic 400 16.5px Redaction']);
    const A = ctx.A; const S = A.get('s-04');
    const paras = S.response.slice(0, 3);
    el(stage, 'div', 'rule-v'); el(stage, 'div', 'rule-h');
    // one shared stream schedule
    const R = rng(7);
    const nWords = paras.join(' ').split(/\s+/).length;
    const arr = []; let tt = START;
    while (arr.length < nWords) {
      const burst = 1 + Math.floor(R() * 4);
      for (let b = 0; b < burst && arr.length < nWords; b++) arr.push(tt);
      tt += 40 + R() * 60;
    }
    // sentence rests
    const flat = paras.join(' ').split(/\s+/);
    let shift = 0; for (let i = 0; i < flat.length; i++) { arr[i] += shift; if (/[.?!:]["”’]?$/.test(flat[i])) shift += 150; }
    const streamEnd = arr[arr.length - 1];
    const quads = V.map((v, qi) => {
      const q = el(stage, 'div', 'q', null, { left: (qi % 2) * 800 + 'px', top: Math.floor(qi / 2) * 500 + 'px' });
      el(q, 'div', 'lab').innerHTML = `<b>${v.id}</b>${v.name}`;
      el(q, 'div', 'pr').innerHTML = `<i>@claude</i> is Thamus right about my notebooks?`;
      const tx = el(q, 'div', 'txt ' + v.id);
      tx.innerHTML = paras.map((p) => `<p>${md(p)}</p>`).join('');
      const words = split(tx, 'word', 'w');
      const wr = words.map((w) => rectIn(w, stage));
      // lines
      const lines = []; wr.forEach((r, i) => { let L = lines.find((l) => Math.abs(l.y - r.y) < 3); if (!L) { L = { y: r.y, h: r.h, x0: r.x, x1: r.x + r.w, idx: [] }; lines.push(L); } L.x1 = Math.max(L.x1, r.x + r.w); L.idx.push(i); });
      lines.forEach((L) => { L.done = Math.max(...L.idx.map((i) => arr[i])); });
      const txr = rectIn(tx, stage);
      const sig = el(q, 'div', 'sig', '— Claude'); sig.style.top = txr.y + txr.h - Math.floor(qi / 2) * 500 + 4 + 'px';
      const out = { v, q, words, wr, lines, sig };
      if (v.id === 'B') out.sticks = lines.map((L) => el(stage, 'div', 'stick', null, { left: L.x0 + 'px', top: L.y + L.h - 2 + 'px', width: 480 + 'px' }));
      if (v.id === 'C') {
        // reveal at reading pace, never before arrival + 180 ms
        let rv = 0; out.rev = arr.map((a, i) => { rv = Math.max(a + 180, rv + 48); return rv; });
        out.marks = wr.map((r) => el(stage, 'div', 'mk', null, { left: r.x + 1 + 'px', top: r.y + r.h * 0.8 - 7 + 'px', width: Math.max(3, r.w - 2) + 'px' }));
      }
      return out;
    });
    const P = ctx.p, O = ctx.o, Rr = ctx.r;
    return {
      render(t) {
        const clear = 1 - O(t, 8600, 500);
        quads.forEach((Q) => {
          const id = Q.v.id;
          op(Q.sig, O(t, streamEnd + 500, 500) * clear);
          if (id === 'A') {
            Q.words.forEach((w, i) => {
              const k = O(t, arr[i], 900);
              op(w, k * clear);
              w.style.filter = k > 0 && k < 1 && !ctx.reduced ? `blur(${(4 * (1 - k) * (1 - k)).toFixed(2)}px)` : 'none';
              w.style.color = mix('#8a6a45', '#d9d0bf', clamp(k * 1.3 - 0.3));
            });
          } else if (id === 'B') {
            Q.lines.forEach((L, li) => {
              const set = P(t, L.done + 60, 280, 'settle');
              const vis = t >= L.done + 60;
              L.idx.forEach((i) => { const w = Q.words[i]; op(w, (vis ? O(t, L.done + 60, 240) : 0) * clear); w.style.transform = `translateY(${(5 * (1 - set)).toFixed(2)}px)`; });
              // composing rule: grows with words received on this line, vanishes when the line is set
              const got = L.idx.filter((i) => arr[i] <= t).length / L.idx.length;
              const first = arr[L.idx[0]];
              const st = Q.sticks[li];
              const lastW = Q.wr[L.idx[L.idx.length - 1]];
              st.style.width = lastW.x + lastW.w - L.x0 + 'px';
              st.style.transform = `scaleX(${got.toFixed(3)})`;
              op(st, t >= first && !vis ? 0.75 : 0);
            });
          } else if (id === 'C') {
            Q.words.forEach((w, i) => {
              const land = P(t, arr[i], 140, 'settle');
              const rv = O(t, Q.rev[i], 260);
              const m = Q.marks[i];
              m.style.transform = `scale(${(0.6 + 0.4 * land).toFixed(3)},${(lerp(1, 0.15, P(t, Q.rev[i], 260, 'settle'))).toFixed(3)})`;
              op(m, (t >= arr[i] ? 0.9 * (1 - rv) : 0) * clear);
              op(w, rv * clear);
            });
          } else {
            Q.words.forEach((w, i) => {
              const k = Rr(t, arr[i], 720);
              const g = Math.min(GRADES.length - 1, Math.floor(k * GRADES.length));
              const fam = ctx.reduced ? 'Redaction' : GRADES[g];
              if (w._f !== fam) { w.style.fontFamily = `"${fam}"`; w._f = fam; }
              op(w, (t >= arr[i] ? lerp(0.55, 1, k) : 0) * clear);
            });
          }
        });
      },
    };
  },
};
