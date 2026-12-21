// 02 — The summons: three arrivals. The same gesture (typing a handle) answered by three temperaments.
import { el, svg, split, rectIn, put, op, mix, fonts, INK, qpt, clamp, lerp, md, drawPath } from '../lib/kit.js';

const CPS = 30; // ms per typed character: a fluent typist, not a demo
const TAKES = [
  {
    agent: 'claude', len: 5000, summons: 's-07', ms: 'ms-unlit/07', head: 'The Unlit Coast · 7 · The White on the Sheet',
    name: 'Claude Code', temper: 'the close reader', sig: 'arrives by reading: an underline passes through the sentence at reading pace, pausing at stops',
  },
  {
    agent: 'codex', len: 4600, summons: 's-02', ms: 'ms-unlit/17', head: 'The Unlit Coast · 17 · Unlit',
    name: 'Codex', temper: 'the philologist-engineer', sig: 'arrives by measuring: registration marks jump to the sentence in four steps; words are numbered at a metronome',
  },
  {
    agent: 'antigravity', len: 5600, summons: 's-11', ms: 'ms-datum/15', head: 'Datum · 15 · What She Calls Things',
    name: 'Antigravity', temper: 'the associative researcher', sig: 'arrives sideways: distant things swing in from beyond the page on loose springs and are tied to the phrase',
  },
];
let acc = 0; for (const k of TAKES) { k.at = acc; acc += k.len; }
const DUR = acc;
const SAT = [
  { text: 'anomia · circumlocution', sub: 'naming by function when the noun is lost', y: -190 },
  { text: 'kenning · the whale-road', sub: 'Old English, Old Norse', y: -112 },
  { text: 'Unlit, ch. 12 · “the old man”', sub: 'the sea-taboo: you do not call him', y: -34 },
];

export default {
  id: 'summons', n: '02', title: 'The summons — three arrivals',
  question: 'How does each agent arrive at the exact place it was called, without a panel?',
  answer: 'Each arrives in its own manner, and the manner is its temperament. Claude reads the sentence first, at reading pace, on a critically damped curve. Codex measures it in quantised steps and counts. Antigravity swings distant things in from beyond the page on a loose spring and ties them to the phrase. All three answer in the margin beside the sentence, never in a panel.',
  ground: 'paper', duration: DUR, poster: 3300,
  frames: [1500, 2500, 4200, 6400, 8800, 10400, 11400, 14400],
  phases: TAKES.map((k) => ({ at: k.at, name: k.name })),
  spec: [
    { name: 'Her prompt is typed', at: 400, dur: 1900, ease: 'linear', voice: 'human', note: `${CPS} ms a character; the handle is recognised 90 ms after its last letter` },
    { name: 'Handle takes the agent’s ink', at: 700, dur: 240, ease: 'breath', voice: 'claude' },
    { name: 'Claude: reading underline', at: 790, dur: 1150, ease: 'linear', voice: 'claude', note: 'per word: 40 ms + 16 ms a letter; 110 ms rest after punctuation' },
    { name: 'Claude: margin rule grows', at: 1950, dur: 560, ease: 'crit', voice: 'claude' },
    { name: 'Claude: first sentence develops', at: 2550, dur: 700, ease: 'breath', voice: 'claude', stagger: { each: 140, count: 3 } },
    { name: 'Codex: marks jump to the sentence', at: 5000 + 620, dur: 420, ease: 'steps4', voice: 'codex', note: 'four discrete steps, no easing' },
    { name: 'Codex: words numbered', at: 5000 + 1080, dur: 35, ease: 'linear', voice: 'codex', stagger: { each: 35, count: 16 }, note: 'a metronome: exactly 35 ms a word' },
    { name: 'Codex: count steps to 41', at: 5000 + 1700, dur: 640, ease: 'steps8', voice: 'codex' },
    { name: 'Antigravity: satellites swing in', at: 9600 + 980, dur: 1100, ease: 'loose', voice: 'antigravity', stagger: { each: 150, count: 3 }, note: 'from beyond the right edge on arcs; ζ = 0.42, the only overshoot in the system' },
    { name: 'Antigravity: threads tie them', at: 9600 + 2050, dur: 600, ease: 'ink', voice: 'antigravity', stagger: { each: 120, count: 3 } },
    { name: 'Take dissolves', at: 4700, dur: 300, ease: 'depart' },
  ],
  css: `
  [data-study=summons] .take { position:absolute; inset:0; }
  [data-study=summons] .head { position:absolute; left:380px; top:262px; font:400 14px "EB Garamond"; letter-spacing:.1em; font-variant-caps:all-small-caps; color:#7a7265; }
  [data-study=summons] .who { position:absolute; left:380px; top:208px; font:400 11px "Departure Mono"; letter-spacing:.14em; text-transform:uppercase; color:#9a9284; }
  [data-study=summons] .who b { font-weight:400; }
  [data-study=summons] .para { position:absolute; left:380px; top:336px; width:640px; font:400 20px/1.62 "Newsreader"; color:#2b2823; font-variant-numeric:oldstyle-nums; }
  [data-study=summons] .para .anc { background: rgba(154,59,31,.10); box-shadow: 0 0 0 1px rgba(154,59,31,0); }
  [data-study=summons] .note { position:absolute; left:380px; width:640px; font:italic 400 20px/1.45 "Alegreya"; color:${INK.human}; padding-left:18px; border-left:1.5px solid rgba(154,59,31,.5); }
  [data-study=summons] .note .tc { opacity:0; }
  [data-study=summons] .caret { position:absolute; width:1.5px; height:22px; background:${INK.human}; }
  [data-study=summons] .ul { position:absolute; height:1.5px; background:${INK.claude}; transform-origin:0 50%; }
  [data-study=summons] .mrule { position:absolute; width:1.5px; background:${INK.claude}; transform-origin:50% 0; }
  [data-study=summons] .ans { position:absolute; left:1100px; width:330px; font:italic 400 17px/1.45 "Source Serif 4"; }
  [data-study=summons] .ans .sg { display:block; margin-top:6px; font:400 12px "EB Garamond"; font-style:normal; letter-spacing:.12em; font-variant-caps:all-small-caps; }
  [data-study=summons] .ans.codex { font:400 14.5px/1.55 "IBM Plex Mono"; font-style:normal; }
  [data-study=summons] .ans.antigravity { font:400 16px/1.45 "Bricolage Grotesque"; font-style:normal; }
  [data-study=summons] .crop { position:absolute; width:12px; height:12px; border-color:${INK.codex}; border-style:solid; border-width:0; }
  [data-study=summons] .idx { position:absolute; font:400 8px "Departure Mono"; color:${INK.codex}; opacity:.85; transform:translateX(-50%); }
  [data-study=summons] .count { position:absolute; left:1100px; font:400 44px/1 "IBM Plex Mono"; color:${INK.codex}; font-variant-numeric:tabular-nums; letter-spacing:-.02em; }
  [data-study=summons] .count small { display:block; font:400 11px/1.5 "Departure Mono"; letter-spacing:.06em; color:${INK.codex}; margin-top:6px; }
  [data-study=summons] .sat { position:absolute; left:0; top:0; font:400 15px/1.25 "Bricolage Grotesque"; color:${INK.antigravity}; white-space:nowrap; }
  [data-study=summons] .sat small { display:block; font-size:12px; color:#5f8f82; }
  [data-study=summons] .sat::before { content:""; position:absolute; left:-14px; top:6px; width:7px; height:7px; border-radius:50%; border:1.5px solid ${INK.antigravity}; }
  [data-study=summons] svg.th { position:absolute; left:0; top:0; width:1600px; height:1000px; overflow:visible; }
  [data-study=summons] svg.th path { fill:none; stroke:${INK.antigravity}; stroke-width:1.1; opacity:.7; }
  [data-study=summons] .tick { position:absolute; left:380px; top:930px; display:flex; gap:22px; font:400 10px "Departure Mono"; letter-spacing:.14em; text-transform:uppercase; color:#b2aa9b; }
  [data-study=summons] .tick span.on { color:#5c554b; }
  `,
  async mount(stage, ctx) {
    await fonts(['400 20px Newsreader', 'italic 400 20px Newsreader', 'italic 400 20px Alegreya', 'italic 400 17px "Source Serif 4"', '400 14.5px "IBM Plex Mono"', '400 44px "IBM Plex Mono"', '400 16px "Bricolage Grotesque"', '400 14px "EB Garamond"', '400 10px "Departure Mono"']);
    const A = ctx.A;
    const ticks = el(stage, 'div', 'tick');
    const tickEls = TAKES.map((k, i) => el(ticks, 'span', '', `${['i', 'ii', 'iii'][i]} · ${k.name}`));
    const takes = TAKES.map((k) => {
      const S = A.get(k.summons);
      const L = el(stage, 'div', 'take');
      el(L, 'div', 'who').innerHTML = `<b>${k.name}</b> — ${k.temper}`;
      el(L, 'div', 'head', k.head);
      const full = A.textOf(k.ms).split('\n\n').find((p) => p.includes(S.anchor.quote));
      const i0 = full.indexOf(S.anchor.quote);
      const para = el(L, 'div', 'para');
      para.innerHTML = md(full.slice(0, i0)) + `<span class="anc">${md(S.anchor.quote)}</span>` + md(full.slice(i0 + S.anchor.quote.length));
      const anc = para.querySelector('.anc');
      const pr = rectIn(para, stage);
      const note = el(L, 'div', 'note'); note.style.top = pr.y + pr.h + 26 + 'px';
      note.textContent = S.prompt;
      const tc = split(note, 'char', 'tc');
      const handleLen = S.prompt.indexOf(' ');
      const caret = el(L, 'div', 'caret');
      const tcR = tc.map((c) => rectIn(c, stage));
      const words = split(anc, 'word', 'aw');
      const wR = words.map((w) => rectIn(w, stage));
      const aR = rectIn(anc, stage);
      const aRects = [...anc.getClientRects()];
      const ansTop = Math.max(pr.y, wR[0].y - 2);
      const T0 = 400, hEnd = T0 + handleLen * CPS, R = hEnd + 90, F = T0 + S.prompt.length * CPS;
      const ans = el(L, 'div', 'ans ' + k.agent);
      const first = S.response[0].split(/(?<=[.])\s/)[0];
      ans.innerHTML = md(first) + `<span class="sg">— ${k.name}</span>`;
      ans.style.color = INK[k.agent];
      const out = { k, L, tc, tcR, caret, handleLen, T0, R, F, ans, words, wR, aR, anc, ansTop };
      if (k.agent === 'claude') {
        // reading schedule
        let tt = R + 0; const sched = [];
        words.forEach((w, i) => {
          const txt = w.textContent; const d = 40 + txt.length * 16; sched.push([tt, d]); tt += d + (/[.,;:]$/.test(txt) ? 110 : 0);
        });
        out.readEnd = tt;
        out.ul = words.map((w, i) => {
          const r = wR[i]; const nx = i < words.length - 1 && Math.abs(wR[i + 1].y - r.y) < 4 ? wR[i + 1].x : r.x + r.w;
          return el(L, 'div', 'ul', null, { left: r.x + 'px', top: r.y + r.h - 1 + 'px', width: nx - r.x + 'px' });
        });
        out.sched = sched;
        out.mrule = el(L, 'div', 'mrule', null, { left: '1080px', top: ansTop + 4 + 'px', height: '120px' });
        out.ansAt = Math.max(F + 180, out.readEnd + 500);
        ans.style.top = ansTop + 'px';
      } else if (k.agent === 'codex') {
        const hb = tcR.slice(0, handleLen);
        const hx0 = hb[0].x, hx1 = hb[hb.length - 1].x + hb[hb.length - 1].w, hy0 = hb[0].y, hy1 = hb[0].y + hb[0].h;
        const bx0 = Math.min(...aRects.map((r) => r.left)), bx1 = Math.max(...aRects.map((r) => r.right));
        const st = rectIn(anc, stage); const kx = st.w / (bx1 - bx0 || 1);
        const box1 = { x0: aR.x - 8, x1: aR.x + aR.w + 8, y0: Math.min(...wR.map((r) => r.y)) - 16, y1: Math.max(...wR.map((r) => r.y + r.h)) + 4 };
        // multi-line anchor: span to the column
        if (wR.some((r) => Math.abs(r.y - wR[0].y) > 4)) { box1.x0 = Math.min(...wR.map((r) => r.x)) - 8; box1.x1 = Math.max(...wR.map((r) => r.x + r.w)) + 8; }
        out.box0 = { x0: hx0 - 4, x1: hx1 + 4, y0: hy0, y1: hy1 }; out.box1 = box1;
        out.crops = [0, 1, 2, 3].map((c) => {
          const e = el(L, 'div', 'crop');
          e.style.borderTopWidth = c < 2 ? '1.5px' : '0'; e.style.borderBottomWidth = c >= 2 ? '1.5px' : '0';
          e.style.borderLeftWidth = c % 2 === 0 ? '1.5px' : '0'; e.style.borderRightWidth = c % 2 === 1 ? '1.5px' : '0';
          return e;
        });
        out.idx = words.map((w, i) => el(L, 'div', 'idx', String(i + 1), { left: wR[i].x + wR[i].w / 2 + 'px', top: wR[i].y - 7 + 'px' }));
        out.count = el(L, 'div', 'count'); out.count.style.top = ansTop + 'px';
        out.countN = el(out.count, 'span', '', '0');
        el(out.count, 'small', '', 'instances of “unlit” · HEAD c41e9a7');
        out.ansAt = Math.max(F + 150, R + 1900);
        ans.style.top = ansTop + 84 + 'px';
      } else {
        const ar = aR; const ax = ar.x + ar.w, ay = ar.y + ar.h / 2;
        out.sats = SAT.map((s, i) => {
          const e = el(L, 'div', 'sat'); e.innerHTML = `${s.text}<small>${s.sub}</small>`;
          const tx = 1118 + (i === 1 ? 40 : 0), ty = ay + s.y - 12;
          return { e, x0: 1680 + i * 60, y0: ty + (i - 1) * 260, tx, ty, cx: 1500, cy: ty - 160 + i * 120 };
        });
        const th = svg(L, 'svg', { class: 'th', viewBox: '0 0 1600 1000' });
        out.threads = out.sats.map((s) => {
          const mx = ar.x + ar.w / 2, my = ar.y - 2;
          const p = svg(th, 'path', { d: `M${mx},${my} C${mx + 30},${my - 90} ${s.tx - 150},${s.ty + 10} ${s.tx - 18},${s.ty + 10}`, pathLength: 1 });
          return p;
        });
        out.ansAt = Math.max(F + 150, R + 2300);
        ans.style.top = ay + 20 + 'px';
      }
      return out;
    });

    const P = ctx.p, O = ctx.o;
    return {
      render(T) {
        takes.forEach((q, n) => {
          const k = q.k; const t = T - k.at;
          const vis = t >= -1 && t < k.len;
          q.L.style.visibility = vis ? 'visible' : 'hidden';
          if (!vis) return;
          op(q.L, (n === 0 ? 1 : O(t, 0, 320)) * (1 - O(t, k.len - 320, 300)));
          op(tickEls[n], 1); tickEls[n].className = 'on'; tickEls.forEach((e, j) => { if (j !== n) e.className = ''; });
          // typing (not motion: shown even under reduced motion)
          const typed = Math.floor(clamp((t - q.T0) / CPS, 0, q.tc.length));
          const hk = O(t, q.R, 240);
          q.tc.forEach((c, i) => {
            c.style.opacity = i < typed ? '1' : '0';
            if (i < q.handleLen) c.style.color = mix(INK.human, INK[k.agent], hk);
          });
          const last = typed > 0 ? q.tcR[typed - 1] : { x: q.tcR[0].x, w: 0, y: q.tcR[0].y, h: q.tcR[0].h };
          const blink = typed >= q.tc.length ? (Math.floor((t - q.F) / 530) % 2 === 0 ? 1 : 0) : 1;
          put(q.caret, last.x + last.w + 1, last.y + 2, 1, t >= q.T0 - 300 && t < q.ansAt + 200 ? blink : 0);
          // the first sentence of the answer, in the margin
          const a = O(t, q.ansAt, 700);
          op(q.ans, a); q.ans.style.filter = a < 1 ? `blur(${((1 - a) * 2.5).toFixed(2)}px)` : 'none';
          q.ans.style.transform = `translateY(${(4 * (1 - P(t, q.ansAt, 800, 'settle'))).toFixed(2)}px)`;
          if (k.agent === 'claude') {
            q.ul.forEach((u, i) => { const [s, d] = q.sched[i]; u.style.transform = `scaleX(${ctx.r(t, s, d).toFixed(4)})`; });
            const m = P(t, q.readEnd + 60, 560, 'crit');
            q.mrule.style.transform = `scaleY(${m.toFixed(4)})`; op(q.mrule, m > 0.01 ? 1 : 0);
          } else if (k.agent === 'codex') {
            const j = P(t, q.R + 140, 420, 'steps4');
            const b = { x0: lerp(q.box0.x0, q.box1.x0, j), x1: lerp(q.box0.x1, q.box1.x1, j), y0: lerp(q.box0.y0, q.box1.y0, j), y1: lerp(q.box0.y1, q.box1.y1, j) };
            const vis2 = t >= q.R ? 1 : 0;
            [[b.x0, b.y0], [b.x1 - 12, b.y0], [b.x0, b.y1 - 12], [b.x1 - 12, b.y1 - 12]].forEach(([x, y], c) => put(q.crops[c], x, y, 1, vis2));
            q.idx.forEach((e, i) => op(e, t >= q.R + 600 + i * 35 ? 1 : 0));
            const c = P(t, q.R + 1220, 640, 'steps8');
            q.countN.textContent = String(Math.round(41 * c));
            op(q.count, t >= q.R + 1180 ? 1 : 0);
          } else {
            q.sats.forEach((s, i) => {
              const g = P(t, q.R + 300 + i * 150, 1100, 'loose');
              const [x, y] = qpt(s.x0, s.y0, s.cx, s.cy, s.tx, s.ty, g);
              put(s.e, x, y, 1, t >= q.R + 300 + i * 150 ? 1 : 0);
            });
            q.threads.forEach((p, i) => drawPath(p, P(t, q.R + 1370 + i * 120, 600, 'ink')));
          }
        });
      },
    };
  },
};
