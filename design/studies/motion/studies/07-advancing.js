// 07 — Turning / advancing through long text. Four calm ways forward, each marking where the eye lands.
import { el, split, rectIn, put, op, fonts, INK, clamp, lerp, qpt } from '../lib/kit.js';

const LH = 26, FS = 16, COLW = 470, VIS = 12; // line height, size, measure, visible lines
const STEPS = [1500, 4700];                     // two advances (A, B, C)
const V = [
  { id: 'A', name: 'page, with a hanging catchword', note: 'the page slides away (520 ms) but its catchword stays, then travels to where the next page begins; the eye follows one word, not a page' },
  { id: 'B', name: 'scroll that settles on the grid', note: 'a flick of nine lines on a critically damped curve that lands exactly on the line grid, with the resumed line at the eye-line (38%)' },
  { id: 'C', name: 'slit-scan fold', note: 'what has been read compresses into a dense band above the eye-line and does not leave: the past is texture, not gone' },
  { id: 'D', name: 'line by line', note: 'for hyperfocus: one line at a time, 260 ms, critically damped; the read line ghosts to 18%, the next waits at 38%' },
];

export default {
  id: 'advancing', n: '07', title: 'Turning and advancing',
  question: 'How does long text move forward, and where does the eye land afterwards?',
  answer: 'Every advance hands the eye one thing to follow and lands it on the first unread word, which is marked for 600 ms. In A that thing is the catchword. In B it is the eye-line on the line grid. In C it is the fold between read and unread. In D it is the single line. No advance uses a 3D page.',
  ground: 'paper', duration: 8000, poster: 1900,
  frames: [1000, 1650, 1850, 2300, 4850, 5100, 6200, 7400],
  phases: [{ at: 0, name: 'reading' }, { at: STEPS[0], name: 'advance 1' }, { at: STEPS[1], name: 'advance 2' }, { at: 7600, name: 'reset' }],
  spec: [
    { name: 'A · page slides away', at: STEPS[0], dur: 520, ease: 'lift' },
    { name: 'A · next page slides in', at: STEPS[0] + 120, dur: 560, ease: 'settle' },
    { name: 'A · catchword travels', at: STEPS[0] + 200, dur: 700, ease: 'settle', note: 'held still for 200 ms while the page leaves under it, then an arc to the top of the new page' },
    { name: 'B · flick settles on the grid', at: STEPS[0], dur: 1000, ease: 'crit' },
    { name: 'C · fold compresses the read lines', at: STEPS[0], dur: 1000, ease: 'crit', note: 'line scale falls from 1 to 0.22 across a 70 px band above the eye-line; ink falls to 30%' },
    { name: 'D · one line', at: 1000, dur: 260, ease: 'crit', stagger: { each: 600, count: 11 } },
    { name: 'Landing mark on first unread word', at: STEPS[0] + 700, dur: 600, ease: 'breath', voice: 'human' },
  ],
  css: `
  [data-study=advancing] .q { position:absolute; width:800px; height:500px; overflow:hidden; }
  [data-study=advancing] .rule-v { position:absolute; left:800px; top:30px; width:1px; height:940px; background:#d4cab8; z-index:5; }
  [data-study=advancing] .rule-h { position:absolute; top:500px; left:30px; height:1px; width:1540px; background:#d4cab8; z-index:5; }
  [data-study=advancing] .lab { position:absolute; left:70px; top:34px; font:400 11px "Departure Mono"; letter-spacing:.14em; text-transform:uppercase; color:#958c7d; z-index:4; }
  [data-study=advancing] .lab b { color:#2a2621; font-weight:400; margin-right:10px; }
  [data-study=advancing] .win { position:absolute; left:165px; top:92px; width:${COLW}px; height:${VIS * LH}px; overflow:hidden; }
  [data-study=advancing] .ln { position:absolute; left:0; top:0; white-space:pre; font:400 ${FS}px/${LH}px "Literata"; color:#2b2823; transform-origin:0 100%; will-change:transform,opacity; font-variant-numeric:oldstyle-nums; }
  [data-study=advancing] .cw { position:absolute; font:italic 400 ${FS}px/${LH}px "Literata"; color:#5c554b; white-space:pre; z-index:3; }
  [data-study=advancing] .eye { position:absolute; left:142px; width:10px; height:1.5px; background:${INK.human}; }
  [data-study=advancing] .land { position:absolute; height:${LH - 4}px; border-bottom:1.5px solid ${INK.human}; z-index:3; }
  [data-study=advancing] .flow { position:absolute; left:-2000px; top:0; width:${COLW}px; font:400 ${FS}px/${LH}px "Literata"; }
  [data-study=advancing] .fol { position:absolute; left:165px; top:${92 + VIS * LH + 18}px; font:400 13px "EB Garamond"; color:#958c7d; font-variant-numeric:oldstyle-nums; }
  `,
  async mount(stage, ctx) {
    await fonts([`400 ${FS}px Literata`, `italic 400 ${FS}px Literata`, '400 11px "Departure Mono"', '400 13px "EB Garamond"']);
    const A = ctx.A;
    const blocks = A.get('t-moby-dick-42').blocks.slice(1, 6).map((b) => b.text);
    // lay out once, in a hidden flow, and read the lines back
    const flow = el(stage, 'div', 'flow');
    flow.innerHTML = blocks.map((b) => `<p style="margin:0;text-indent:1.4em">${b}</p>`).join('');
    const ws = split(flow, 'word', 'w');
    const lines = [];
    ws.forEach((w) => { const r = w.getBoundingClientRect(); let L = lines[lines.length - 1]; if (!L || Math.abs(L.y - r.top) > 4) { L = { y: r.top, x0: r.left, words: [] }; lines.push(L); } L.words.push({ t: w.textContent, x: r.left }); });
    const fx = flow.getBoundingClientRect().left;
    const k = stage.getBoundingClientRect().width / 1600;
    lines.forEach((L) => { L.text = L.words.map((w) => w.t).join(' '); L.indent = (L.x0 - fx) / k; });
    flow.remove();
    el(stage, 'div', 'rule-v'); el(stage, 'div', 'rule-h');
    const quads = V.map((v, qi) => {
      const q = el(stage, 'div', 'q', null, { left: (qi % 2) * 800 + 'px', top: Math.floor(qi / 2) * 500 + 'px' });
      el(q, 'div', 'lab').innerHTML = `<b>${v.id}</b>${v.name}`;
      const win = el(q, 'div', 'win');
      const lns = lines.map((L, i) => { const d = el(win, 'div', 'ln'); const sp = L.text.indexOf(' '); d.innerHTML = `<span class="fw">${L.text.slice(0, sp)}</span>${L.text.slice(sp)}`; d.fw = d.firstChild; d.style.left = L.indent + 'px'; return d; });
      if (v.id === 'B' || v.id === 'C') { win.style.webkitMaskImage = win.style.maskImage = 'linear-gradient(transparent 0, #000 22px, #000 calc(100% - 22px), transparent 100%)'; }
      const land = el(q, 'div', 'land');
      const o = { v, q, win, lns, land };
      if (v.id === 'A') {
        o.next = el(q, 'div', 'cw'); o.fol = el(q, 'div', 'fol');
      } else el(q, 'div', 'eye', null, { top: 92 + Math.round(VIS * 0.38) * LH + LH - 8 + 'px' });
      return o;
    });
    const P = ctx.p, O = ctx.o;
    const EYE = Math.round(VIS * 0.38); // eye-line row
    lines.forEach((L) => { L.fw = L.words[1] ? (L.words[1].x - L.words[0].x) / k - 5 : 60; });
    const mark = (o, t, at, row, li) => {
      const L = lines[li] || lines[0];
      o.land.style.left = 165 + L.indent - 1 + "px"; o.land.style.top = 92 + row * LH + "px"; o.land.style.width = L.fw + 2 + "px";
      op(o.land, O(t, at, 160) * (1 - O(t, at + 600, 400)));
    };
    return {
      render(t) {
        const fade = O(t, 0, 300) * (1 - O(t, 7600, 400));
        const cur = STEPS.filter((s) => t >= s).length;
        const s0 = STEPS[cur - 1] ?? -1e9;
        quads.forEach((o) => {
          op(o.win, fade);
          const id = o.v.id;
          if (id === "A") {
            const outK = cur ? P(t, s0, 520, "lift") : 1, inK = cur ? P(t, s0 + 120, 560, "settle") : 1;
            o.lns.forEach((d, i) => {
              const p = Math.floor(i / VIS), row = i % VIS;
              let x = 0, vis = 0;
              if (p === cur) { x = (1 - inK) * COLW * 1.15; vis = 1; }
              else if (cur && p === cur - 1) { x = -outK * COLW * 1.15; vis = 1; }
              d.style.transform = `translate3d(${x.toFixed(2)}px,${row * LH}px,0)`; op(d, vis);
              op(d.fw, row === 0 && p === cur && cur && t < s0 + 890 ? 0 : 1);
            });
            // the catchword: first word of the next page, hanging at the foot
            const first = (n) => (lines[n * VIS] ? lines[n * VIS].text.trim().split(" ")[0] : "");
            const travelling = cur && t < s0 + 900;
            const w = first(travelling ? cur : cur + 1);
            if (o.next.textContent !== w) o.next.textContent = w;
            const fromX = 165 + COLW - o.next.offsetWidth, fromY = 92 + VIS * LH + 2;
            const toX = 165 + (lines[cur * VIS] || lines[0]).indent, toY = 92;
            if (travelling) {
              const tr = P(t, s0 + 200, 700, "settle");
              const [cx, cy] = qpt(fromX, fromY, fromX - 160, toY - 30, toX, toY, tr);
              o.next.style.fontStyle = tr > 0.5 ? "normal" : "italic";
              o.next.style.color = tr > 0.5 ? "#2b2823" : "#5c554b";
              put(o.next, cx, cy, 1, tr < 0.98 ? 1 : 0);
            } else {
              o.next.style.fontStyle = "italic"; o.next.style.color = "#5c554b";
              put(o.next, fromX, fromY, 1, (cur ? O(t, s0 + 900, 300) : 1) * fade);
            }
            o.fol.textContent = String(212 + cur); op(o.fol, fade);
            mark(o, t, s0 + 880, 0, cur * VIS);
          } else if (id === "B" || id === "C") {
            let n = 0; STEPS.forEach((s) => { n += 9 * P(t, s, 1000, "crit"); });
            const F = EYE * LH, band = 70;
            o.lns.forEach((d, i) => {
              const sY = (i - n) * LH;
              if (id === "B") { put(d, 0, sY, 1, sY > -LH && sY < VIS * LH ? 1 : 0); return; }
              let y = sY, sc = 1, a = 1;
              if (sY < F) {
                const dd = F - sY, kk = clamp(dd / band);
                sc = lerp(1, 0.22, kk); a = lerp(1, 0.3, kk);
                const inBand = Math.min(dd, band), past = Math.max(0, dd - band);
                y = F - (inBand - (0.78 * inBand * inBand) / (2 * band)) - past * 0.22;
              }
              put(d, 0, y, 1, y > -LH && y < VIS * LH ? a : 0, ` scaleY(${sc.toFixed(4)})`);
            });
            mark(o, t, s0 + 820, EYE, cur * 9 + EYE);
          } else {
            let n = 0; for (let j = 0; j < 11; j++) n += P(t, 1000 + j * 600, 260, "crit");
            o.lns.forEach((d, i) => {
              const rel = i - n, ar = Math.abs(rel);
              const a = ar < 1 ? lerp(1, rel < 0 ? 0.18 : 0.38, ar) : ar < 2 ? lerp(rel < 0 ? 0.18 : 0.38, 0, ar - 1) : 0;
              put(d, 0, (EYE + rel) * LH, 1, a);
            });
            op(o.land, 0);
          }
        });
      },
    };
  },
};
