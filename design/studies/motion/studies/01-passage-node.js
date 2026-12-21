// 01 — Passage → node. The selected glyphs themselves leave the page and become the node's label.
import { el, split, rectIn, put, op, mix, rng, fonts, INK, qpt, clamp, lerp } from '../lib/kit.js';

const PHRASE = 'a dumb blankness, full of meaning';
const NODE = { x: 800, y: 470 };
const LABEL_PX = 16, BODY_PX = 21;

// Neighbours, all real corpus things, assembled in the order they entered her archive.
const NEIGH = [
  { ref: 'a-019', who: 'human', date: '11 Nov 2012 · her note', text: 'Both, and he won’t choose.', ang: -150, r: 300 },
  { ref: 'h-2013-01-13', who: 'human', date: '13 Jan 2013 · journal', text: 'Four whites at the map desk', ang: -104, r: 250 },
  { ref: 'p-walden-2', who: 'book', date: 'Thoreau · Walden, 1854', text: 'Is not our own interior white on the chart?', ang: -40, r: 320 },
  { ref: 'h-2019-03-17', who: 'human', date: '17 Mar 2019 · dictated', text: 'It felt like too much.', ang: 12, r: 345 },
  { ref: 'ms-unlit/07', who: 'human', date: '14 Feb 2021 · Unlit, ch. 7', text: 'But it would be read.', ang: 64, r: 255 },
  { ref: 'cl-i-02', who: 'claude', date: 'Claude · interpretation, 0.7', text: 'Dumb is mute, not stupid.', ang: 118, r: 290 },
  { ref: 'ag-i-01', who: 'antigravity', date: 'Antigravity · interpretation, 0.7', text: 'Locke’s secondary qualities, by way of Newton', ang: 162, r: 345 },
];

const T = {
  wash: 260, washDur: 520,
  peel: 960, peelDur: 520, stag: 11,
  fadeText: 940, fadeDur: 460,
  iris: 1120, irisDur: 1150,
  fly: 1330, flyDur: 820,
  cond: 1980, condDur: 480, dot: 2180,
  assemble: 2450, each: 115, edgeDur: 560,
  ret: 5500, retEdges: 340,
  back: 5680, backDur: 860, close: 5650, closeDur: 860,
  page: 6460, pageDur: 480, mark: 6800,
};

export default {
  id: 'passage-node', n: '01', title: 'Passage → node',
  question: 'When a sentence is sent to the graph, what travels?',
  answer: 'The glyphs themselves. The selected words peel up from their middle and fly as one rigid word-shape to become the node’s label. The highlight condenses into the node point, and the graph opens as an iris from where the node will be. The page only dims; it never moves. The way back is quicker, and the glyphs land before the page returns.',
  ground: 'paper', duration: 8200, poster: 3900,
  frames: [600, 1450, 1800, 2300, 2900, 3900, 5800, 7600],
  phases: [
    { at: 0, name: 'rest' }, { at: T.wash, name: 'select' }, { at: T.peel, name: 'peel' }, { at: T.fly, name: 'fly' },
    { at: T.assemble, name: 'assemble' }, { at: T.ret, name: 'return' }, { at: T.page, name: 'page' },
  ],
  spec: [
    { name: 'Selection wash sweeps', at: T.wash, dur: T.washDur, ease: 'ink', voice: 'human', note: 'left to right, in reading direction' },
    { name: 'Glyphs peel up', at: T.peel, dur: T.peelDur, ease: 'lift', stagger: { each: T.stag, count: 17 }, note: 'from the phrase’s centre outward, 7 px rise and ×1.08; a cloth picked up by its middle' },
    { name: 'Page text dims (never moves)', at: T.fadeText, dur: T.fadeDur, ease: 'breath' },
    { name: 'Field opens as an iris', at: T.iris, dur: T.irisDur, ease: 'settle', note: 'a circle from the node point; each glyph changes ink as the edge passes it' },
    { name: 'Word-shape flies to label', at: T.fly, dur: T.flyDur, ease: 'settle', note: 'rigid: one arc for the whole phrase, scale 1.08 → 0.76, so it stays readable in flight' },
    { name: 'Highlight condenses to node', at: T.cond, dur: T.condDur, ease: 'lift' },
    { name: 'Node point', at: T.dot, dur: 520, ease: 'crit' },
    { name: 'Neighbours, by date', at: T.assemble, dur: T.edgeDur, ease: 'ink', stagger: { each: T.each, count: NEIGH.length }, note: 'edges grow out from the node; marks land on the critically damped spring; labels 120 ms after' },
    { name: 'Neighbours withdraw', at: T.ret, dur: T.retEdges, ease: 'depart', note: 'all at once, because nobody needs to watch an exit' },
    { name: 'Glyphs return', at: T.back, dur: T.backDur, ease: 'settle' },
    { name: 'Iris closes', at: T.close, dur: T.closeDur, ease: 'lift' },
    { name: 'Page returns around them', at: T.page, dur: T.pageDur, ease: 'breath' },
    { name: 'Margin keeps a mark', at: T.mark, dur: 480, ease: 'crit', voice: 'human' },
  ],
  css: `
  [data-study=passage-node] .page { position:absolute; left:470px; top:132px; width:660px; font:400 ${BODY_PX}px/1.62 "Literata"; color:#2b2823;
     font-variant-numeric: oldstyle-nums; hanging-punctuation: first; }
  [data-study=passage-node] .page p { margin:0; text-indent: 1.4em; }
  [data-study=passage-node] .page p.first { text-indent:0; }
  [data-study=passage-node] .rh { position:absolute; left:470px; top:80px; width:660px; display:flex; justify-content:space-between;
     font:400 14px/1 "EB Garamond"; letter-spacing:.1em; font-variant-caps: all-small-caps; color:#6d655a; }
  [data-study=passage-node] .clip { position:absolute; left:0; top:0; width:1600px; height:881px; overflow:hidden; }
  [data-study=passage-node] .folio { position:absolute; left:470px; top:924px; font:400 14px "EB Garamond"; color:#8a8274; font-variant-numeric: oldstyle-nums; }
  [data-study=passage-node] .iris { position:absolute; left:${NODE.x - 1300}px; top:${NODE.y - 1300}px; width:2600px; height:2600px; border-radius:50%;
     background: radial-gradient(circle, ${INK.night} 0 69%, rgba(18,17,16,0) 71%); transform:scale(0); will-change:transform; }
  [data-study=passage-node] .wash { position:absolute; left:0; top:0; background:rgba(154,59,31,.17); transform-origin:0 0; will-change:transform; }
  [data-study=passage-node] .gl { position:absolute; left:0; top:0; font:400 ${BODY_PX}px/normal "Literata"; white-space:pre; transform-origin:0 0; will-change:transform; z-index:5; }
  [data-study=passage-node] .dot { position:absolute; left:${NODE.x - 7}px; top:${NODE.y - 7}px; width:14px; height:14px; border-radius:50%;
     background:${INK.humanN}; box-shadow:0 0 0 6px rgba(224,144,108,.13); }
  [data-study=passage-node] .far { position:absolute; inset:0; }
  [data-study=passage-node] .far i { position:absolute; width:2px; height:2px; border-radius:50%; background:#8f887b; }
  [data-study=passage-node] .edge { position:absolute; height:1px; transform-origin:0 50%; }
  [data-study=passage-node] .edge.agent { background-image: repeating-linear-gradient(90deg, currentColor 0 3px, transparent 3px 7px) !important; background-color: transparent !important; }
  [data-study=passage-node] .nb { position:absolute; width:9px; height:9px; margin:-4.5px 0 0 -4.5px; border-radius:50%; }
  [data-study=passage-node] .nb.book { border:1.5px solid ${INK.nink}; }
  [data-study=passage-node] .nb.human { background:${INK.humanN}; }
  [data-study=passage-node] .nb.claude { border:1.5px solid ${INK.claudeN}; }
  [data-study=passage-node] .nb.antigravity { border:1.5px solid ${INK.antigravityN}; }
  [data-study=passage-node] .lb { position:absolute; width:300px; font:400 16px/1.3 "Literata"; color:${INK.nink}; }
  [data-study=passage-node] .lb .d { display:block; font:400 10px/1.5 "Departure Mono"; letter-spacing:.08em; color:#7f786c; margin-bottom:3px; font-style:normal; }
  [data-study=passage-node] .lb.human { font-family:"Alegreya"; font-style:italic; color:#e9b59b; font-size:17px; }
  [data-study=passage-node] .lb.claude { font-family:"Source Serif 4"; font-style:italic; color:${INK.claudeN}; }
  [data-study=passage-node] .lb.antigravity { font-family:"Bricolage Grotesque"; font-size:15px; color:${INK.antigravityN}; }
  [data-study=passage-node] .lb.left { text-align:right; }
  [data-study=passage-node] .mmark { position:absolute; width:9px; height:9px; border:1.5px solid ${INK.human}; border-radius:50%; }
  [data-study=passage-node] .mlab { position:absolute; font:400 10px "Departure Mono"; letter-spacing:.08em; color:${INK.human}; }
  `,
  async mount(stage, ctx) {
    await fonts([`400 ${BODY_PX}px Literata`, '400 14px "EB Garamond"', 'italic 400 17px Alegreya', 'italic 400 16px "Source Serif 4"', '400 15px "Bricolage Grotesque"', '400 10px "Departure Mono"']);
    const A = ctx.A;
    const iris = el(stage, 'div', 'iris');
    const far = el(stage, 'div', 'far');
    const R = rng(42);
    for (let i = 0; i < 280; i++) {
      const a = R() * Math.PI * 2, r = 170 + Math.pow(R(), 0.7) * 820;
      const x = NODE.x + Math.cos(a) * r * 1.25, y = NODE.y + Math.sin(a) * r * 0.72;
      el(far, 'i', '', null, { left: x + 'px', top: y + 'px', opacity: (0.15 + R() * 0.4).toFixed(2), transform: `scale(${(0.6 + R() * 1.1).toFixed(2)})` });
    }
    const clip = el(stage, 'div', 'clip');
    const rh = el(clip, 'div', 'rh'); rh.innerHTML = '<span>Moby-Dick</span><span>xlii · The Whiteness of the Whale</span>';
    const page = el(clip, 'div', 'page');
    const txt = A.get('t-moby-dick-42:26').text;
    const prev = A.get('t-moby-dick-42:25').text;
    const i0 = txt.indexOf(PHRASE);
    const tail = prev.split(/(?<=[.;?!])\s+/).slice(-2).join(' ');
    page.innerHTML = `<p class="first">${tail}</p><p>${txt.slice(0, i0)}<span class="sel">${PHRASE}</span>${txt.slice(i0 + PHRASE.length)}</p>`;
    const folio = el(stage, 'div', 'folio', '213');
    const sel = page.querySelector('.sel');
    const src = split(sel, 'char', 'sg');
    const srcR = src.map((s) => rectIn(s, stage));
    const O0 = { x: srcR[0].x, y: srcR[0].y };
    const srcOff = srcR.map((r) => ({ x: r.x - O0.x, y: r.y - O0.y }));
    const lineR = { x: srcR[0].x - 2, y: srcR[0].y + 2, w: srcR[srcR.length - 1].x + srcR[srcR.length - 1].w - srcR[0].x + 4, h: srcR[0].h - 3 };
    const wash = el(stage, 'div', 'wash', null, { width: lineR.w + 'px', height: lineR.h + 'px' });
    // target layout (measure once, then discard)
    const meas = el(stage, 'div', '', null, { position: 'absolute', left: '0', top: '0', whiteSpace: 'pre', font: `400 ${BODY_PX}px Literata`, visibility: 'hidden' });
    meas.textContent = PHRASE; const mg = split(meas, 'char', 'm'); const mR = mg.map((m) => rectIn(m, stage)); const mW = rectIn(meas, stage).w; meas.remove();
    const dstOff = mR.map((r) => ({ x: r.x - mR[0].x, y: r.y - mR[0].y }));
    const k = LABEL_PX / BODY_PX;
    const D0 = { x: NODE.x - (mW * k) / 2, y: NODE.y + 16 };
    const gl = src.map((s) => { const g = el(stage, 'span', 'gl', s.textContent); g.style.opacity = '0'; return g; });
    const mid = (src.length - 1) / 2;
    const dot = el(stage, 'div', 'dot');
    const nb = NEIGH.map((n) => {
      const a = (n.ang * Math.PI) / 180;
      const x = NODE.x + Math.cos(a) * n.r * 1.32, y = NODE.y + 6 + Math.sin(a) * n.r * 0.8;
      const len = Math.hypot(x - NODE.x, y - NODE.y);
      const agent = n.who === 'claude' || n.who === 'antigravity';
      const col = { human: INK.humanN, book: INK.nink2, claude: INK.claudeN, antigravity: INK.antigravityN }[n.who];
      const e = el(stage, 'div', 'edge' + (agent ? ' agent' : ''), null, { left: NODE.x + 'px', top: NODE.y + 'px', width: len - 8 + 'px', background: col, color: col, opacity: agent ? '.8' : '.45' });
      const m = el(stage, 'div', 'nb ' + n.who, null, { left: x + 'px', top: y + 'px' });
      const left = Math.cos(a) < -0.1;
      const lb = el(stage, 'div', 'lb ' + n.who + (left ? ' left' : ''));
      lb.innerHTML = `<span class="d">${n.date}</span>${n.text}`;
      const up = Math.sin(a) < -0.45, down = Math.sin(a) > 0.45;
      lb.style.left = (left ? x - 314 : x + 14) + 'px';
      lb.style.top = (up ? y - 52 : down ? y + 4 : y - 22) + 'px';
      return { e, m, lb, ang: Math.atan2(y - NODE.y, x - NODE.x) };
    });
    const mmark = el(stage, 'div', 'mmark', null, { left: '436px', top: lineR.y + 9 + 'px' });
    const mlab = el(stage, 'div', 'mlab', 'GRAPH', { left: '386px', top: lineR.y + 9 + 'px' });

    const P = ctx.p, O = ctx.o;
    const ctrl = { x: (O0.x + D0.x) / 2 + 60, y: Math.min(O0.y, D0.y) - 90 };
    // group pose at time t: origin, scale, mix (0 = page offsets, 1 = label offsets)
    const pose = (t) => {
      const peel = P(t, T.peel, T.peelDur, 'lift');
      const go = P(t, T.fly, T.flyDur, 'settle');
      const back = P(t, T.back, T.backDur, 'settle');
      let x, y, s;
      if (back > 0) { [x, y] = qpt(D0.x, D0.y, ctrl.x - 40, ctrl.y + 30, O0.x, O0.y, back); s = lerp(k, 1, back); return { x, y, s, m: 1 - back, peel: 0 }; }
      [x, y] = qpt(O0.x, O0.y - 7 * peel, ctrl.x, ctrl.y, D0.x, D0.y, go);
      s = lerp(lerp(1, 1.08, peel), k, go);
      return { x, y, s, m: go, peel };
    };
    const irisR = (t) => 1300 * P(t, T.iris, T.irisDur, 'settle') * (1 - P(t, T.close, T.closeDur, 'lift'));
    return {
      render(t) {
        const away = O(t, T.fadeText, T.fadeDur) * (1 - O(t, T.page, T.pageDur));
        op(clip, 1 - away); op(folio, 1 - away);
        const ir = irisR(t);
        iris.style.transform = `scale(${(ir / 1300).toFixed(5)})`;
        const ff = O(t, T.iris + 500, 900) * (1 - O(t, T.ret, 500));
        op(far, ff); far.style.visibility = ff > 0.005 ? 'visible' : 'hidden';
        far.style.transformOrigin = `${NODE.x}px ${NODE.y}px`;
        far.style.transform = `scale(${(1.08 - 0.08 * P(t, T.iris, 3000, 'settle')).toFixed(4)})`;
        const g0 = pose(t);
        const flying = t >= T.peel && t < T.page + 60;
        sel.style.visibility = flying ? 'hidden' : 'visible';
        gl.forEach((g, i) => {
          if (!flying) { g.style.opacity = '0'; return; }
          // individual peel: centre first
          const pi = P(t, T.peel + Math.abs(i - mid) * T.stag, T.peelDur * 0.7, 'lift') * (1 - g0.m) * (t < T.back ? 1 : 0);
          const ox = lerp(srcOff[i].x, dstOff[i].x, g0.m), oy = lerp(srcOff[i].y, dstOff[i].y, g0.m);
          const x = g0.x + ox * g0.s, y = g0.y + oy * g0.s + 7 * (g0.peel - pi);
          const d = Math.hypot(x + 5 - NODE.x, y + 12 - NODE.y);
          const inside = clamp((ir * 0.7 - d) / 70);
          g.style.opacity = '1';
          g.style.color = mix(INK.ink, '#f3e9d6', inside);
          g.style.textShadow = inside > 0.5 ? '0 0 4px #121110, 0 0 8px #121110, 0 0 2px #121110' : 'none';
          put(g, x, y, g0.s);
        });
        // wash rides with the phrase, then condenses into the node point
        const sweep = P(t, T.wash, T.washDur, 'ink');
        const c = P(t, T.cond, T.condDur, 'lift');
        const wx = g0.x + (lineR.x - O0.x) * g0.s, wy = g0.y + (lineR.y - O0.y) * g0.s;
        const ww = lineR.w * g0.s * sweep, wh = lineR.h * g0.s;
        const fx = lerp(wx, NODE.x - 7, c), fy = lerp(wy, NODE.y - 7, c);
        const fw = lerp(ww, 14, c), fh = lerp(wh, 14, c);
        wash.style.transform = `translate(${fx.toFixed(2)}px,${fy.toFixed(2)}px) scale(${(fw / lineR.w).toFixed(4)},${(fh / lineR.h).toFixed(4)})`;
        wash.style.borderRadius = c > 0.75 ? '50%' : '0';
        wash.style.background = c > 0 ? mix('#e6c9b8', INK.humanN, c) : '';
        op(wash, sweep > 0 && t < T.dot + 300 ? lerp(1, 0.9, c) * (1 - O(t, T.dot + 80, 200)) : 0);
        const dp = P(t, T.dot, 520, 'crit') * (1 - P(t, T.ret, T.retEdges + 160, 'depart'));
        dot.style.transform = `scale(${dp.toFixed(4)})`; op(dot, dp > 0.01 ? 1 : 0);
        const out = P(t, T.ret, T.retEdges, 'depart');
        nb.forEach((n, i) => {
          const at = T.assemble + i * T.each;
          const g = P(t, at, T.edgeDur, 'ink') * (1 - out);
          n.e.style.transform = `rotate(${n.ang}rad) scaleX(${g.toFixed(4)})`;
          n.e.style.visibility = g > 0.002 ? 'visible' : 'hidden';
          const m = P(t, at + T.edgeDur - 160, 420, 'crit');
          n.m.style.transform = `scale(${(m * (1 - out)).toFixed(4)})`;
          op(n.m, m > 0.01 ? 1 - out : 0);
          op(n.lb, O(t, at + T.edgeDur - 40, 460) * (1 - O(t, T.ret, 240)));
          n.lb.style.transform = `translateY(${(4 * (1 - P(t, at + T.edgeDur - 40, 520, 'settle'))).toFixed(2)}px)`;
        });
        const mm = P(t, T.mark, 480, 'crit');
        mmark.style.transform = `scale(${mm.toFixed(4)})`; op(mmark, mm > 0.01 ? 1 : 0); op(mlab, O(t, T.mark + 120, 400));
      },
    };
  },
};
