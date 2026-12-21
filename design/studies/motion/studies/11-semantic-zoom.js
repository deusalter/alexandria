// 11 — Semantic zoom choreography: clusters → works → passages, with label hand-offs that never pop.
import { el, op, fonts, INK, clamp, lerp, rng, put } from '../lib/kit.js';

const MOTIFS = ['m-whiteness', 'm-blank', 'm-doubt', 'm-salt', 'm-datum', 'm-memory-art', 'm-forgetting', 'm-lighthouse', 'm-footnote', 'm-snow'];
const ss = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const KEYS = [
  { at: 0, z: 0.42, c: [0, 0] },
  { at: 700, z: 0.42, c: [0, 0] },
  { at: 3000, z: 2.1, c: 'cluster' },
  { at: 3800, z: 2.1, c: 'cluster' },
  { at: 6300, z: 13, c: 'work' },
  { at: 7700, z: 13, c: 'work' },
  { at: 9500, z: 0.42, c: [0, 0] },
  { at: 10400, z: 0.42, c: [0, 0] },
];
// label windows (zoom): fade bands overlap, and labels of different scales live in different places
const WIN = { cluster: [1.1, 1.9], work: [1.2, 2.0, 8.0, 11.5], passage: [7.5, 11] };

export default {
  id: 'semantic-zoom', n: '11', title: 'Semantic zoom choreography',
  question: 'As the graph zooms from fields to works to passages, how do labels hand over without popping or jittering?',
  answer: 'Labels never scale with the camera, and each scale owns its own place: cluster names sit above their centres, works to the right of their points, passages under theirs. The fade windows overlap by about half an octave, so a departing name is still leaving when the next ones arrive, and it leaves upward, opening its letterspacing, like a title card. The camera moves in log-zoom space, and zooming out is faster than zooming in.',
  ground: 'night', duration: 10400, poster: 3400,
  frames: [400, 1700, 2300, 3400, 4900, 5600, 6800, 8600],
  phases: [{ at: 0, name: 'far · fields' }, { at: 700, name: 'zoom in' }, { at: 3000, name: 'mid · works' }, { at: 3800, name: 'zoom in' }, { at: 6300, name: 'near · passages' }, { at: 7700, name: 'zoom out' }],
  spec: [
    { name: 'Camera: far → mid', at: 700, dur: 2300, ease: 'breath', note: 'interpolated in log(zoom), centre follows the same curve: no swoop' },
    { name: 'Cluster names leave, upward', at: 1700, dur: 900, ease: 'breath', note: `zoom ${WIN.cluster[0]}–${WIN.cluster[1]}: opacity 1 → 0, rise 22 px, tracking .18 → .42 em` },
    { name: 'Works arrive at their points', at: 1800, dur: 900, ease: 'breath', note: `zoom ${WIN.work[0]}–${WIN.work[1]}; overlaps the cluster fade by half an octave` },
    { name: 'Camera: mid → near', at: 3800, dur: 2500, ease: 'breath' },
    { name: 'Works hand over to passages', at: 5000, dur: 900, ease: 'breath', note: `works leave over zoom ${WIN.work[2]}–${WIN.work[3]} (the focused work stays as a header)` },
    { name: 'Passages arrive under their points', at: 5100, dur: 900, ease: 'breath', note: `zoom ${WIN.passage[0]}–${WIN.passage[1]}` },
    { name: 'Camera: near → far (quicker)', at: 7700, dur: 1800, ease: 'breath', note: 'out is 1.8 s, in was 4.8 s: leaving a place is not an event' },
  ],
  css: `
  [data-study=semantic-zoom] canvas { position:absolute; left:0; top:0; width:1600px; height:1000px; }
  [data-study=semantic-zoom] .lb { position:absolute; left:0; top:0; white-space:nowrap; will-change:transform,opacity; text-shadow:0 0 3px #121110, 0 0 6px #121110, 0 0 12px #121110; }
  [data-study=semantic-zoom] .lb.c { font:400 15px "EB Garamond"; text-transform:uppercase; letter-spacing:.18em; color:#d8cdb8; transform-origin:50% 50%; }
  [data-study=semantic-zoom] .lb.w { font:italic 400 14.5px "Literata"; color:#c9bfae; }
  [data-study=semantic-zoom] .lb.w.mine { color:${INK.humanN}; }
  [data-study=semantic-zoom] .lb.p { font:400 13px/1.35 "Literata"; color:#e4dac8; width:230px; white-space:normal; }
  [data-study=semantic-zoom] .lb.p b { display:block; font:400 9.5px "Departure Mono"; letter-spacing:.1em; color:#8f887b; font-weight:400; margin-bottom:2px; }
  [data-study=semantic-zoom] .lb.hd { font:italic 400 22px "Literata"; color:#efe6d4; }
  [data-study=semantic-zoom] .scale { position:absolute; left:80px; top:910px; font:400 10.5px "Departure Mono"; letter-spacing:.1em; color:#8f887b; text-transform:uppercase; display:flex; gap:26px; align-items:baseline; }
  [data-study=semantic-zoom] .scale span.on { color:#e4dac8; }
  [data-study=semantic-zoom] .scale .z { color:#e4dac8; width:70px; }
  `,
  async mount(stage, ctx) {
    await fonts(['400 15px "EB Garamond"', 'italic 400 14.5px Literata', '400 13px Literata', 'italic 400 22px Literata', '400 10px "Departure Mono"']);
    const A = ctx.A; const R = rng(5);
    const cv = el(stage, 'canvas'); const dpr = 2; cv.width = 1600 * dpr; cv.height = 1000 * dpr;
    const g = cv.getContext('2d');
    // world
    const clusters = MOTIFS.map((id, i) => {
      const m = A.get(id) || { name: id.slice(2) };
      const a = (i / MOTIFS.length) * Math.PI * 2 + 0.4 + (R() - 0.5) * 0.3;
      const rr = i === 0 ? 0 : 640 + R() * 260;
      return { id, name: m.name, x: i === 0 ? -60 : Math.cos(a) * rr * 1.3, y: i === 0 ? 30 : Math.sin(a) * rr * 0.78, works: [] };
    });
    const used = new Set();
    clusters.forEach((c, ci) => {
      const bm = A.byMotif(c.id); let ws = (bm.works || []).filter((w) => !used.has(w.id || w));
      ws = ws.map((w) => (typeof w === 'string' ? A.get(w) : w)).filter(Boolean);
      if (c.id === 'm-whiteness' && !ws.find((w) => w.id === 'w-moby-dick')) ws.unshift(A.get('w-moby-dick'));
      ws.sort((a, b) => (b.id === 'w-moby-dick') - (a.id === 'w-moby-dick') || (b.annotationCount || 0) - (a.annotationCount || 0));
      ws = ws.slice(0, 9);
      ws.forEach((w, i) => {
        used.add(w.id);
        const a = i * 2.39996 + ci, rr = 60 + Math.sqrt(i + 1) * 62;
        const W = { w, x: c.x + Math.cos(a) * rr, y: c.y + Math.sin(a) * rr * 0.85, passages: [] };
        if (w.id === 'w-moby-dick') { W.x = c.x + 20; W.y = c.y + 10; }
        c.works.push(W);
      });
      // unlabeled matter: synthetic points that thicken a field
      c.dust = []; for (let k = 0; k < 140; k++) { const a = R() * 6.283, r = Math.pow(R(), 0.6) * 260; c.dust.push([c.x + Math.cos(a) * r, c.y + Math.sin(a) * r * 0.85, R()]); }
    });
    const focusC = clusters[0];
    const md = focusC.works.find((W) => W.w.id === 'w-moby-dick');
    const blocks = A.get('t-moby-dick-42').blocks;
    blocks.forEach((b, i) => {
      const a = i * 2.39996, rr = 4.5 + Math.sqrt(i + 1) * 5.4;
      md.passages.push({ b, x: md.x + Math.cos(a) * rr * 1.25, y: md.y + Math.sin(a) * rr, labeled: [0, 2, 3, 6, 9, 13, 17, 21, 25].includes(i) });
    });
    // labels
    const L = [];
    clusters.forEach((c) => { const e = el(stage, 'div', 'lb c', c.name); L.push({ e, kind: 'c', o: c, w: 0 }); });
    clusters.forEach((c) => c.works.slice(0, 6).forEach((W) => { const e = el(stage, 'div', 'lb w' + (W.w.id.startsWith('w-tide') ? ' mine' : ''), W.w.short); L.push({ e, kind: 'w', o: W }); }));
    md.passages.filter((p) => p.labeled).forEach((p) => {
      const e = el(stage, 'div', 'lb p'); const words = p.b.text.split(' ').slice(0, 7).join(' ').replace(/[,;:—]+$/, '');
      e.innerHTML = `<b>¶${p.b.n}</b>${words}…`; L.push({ e, kind: 'p', o: p });
    });
    const hd = el(stage, 'div', 'lb hd', 'Moby-Dick');
    L.forEach((l) => { l.w2 = l.e.offsetWidth; l.h2 = l.e.offsetHeight; });
    const sc = el(stage, 'div', 'scale'); sc.innerHTML = '<span class="z"></span><span>far · fields</span><span>mid · works</span><span>near · passages</span>';
    const zEl = sc.children[0]; const tiers = [...sc.children].slice(1);
    const cent = (c) => (c === 'cluster' ? [focusC.x, focusC.y] : c === 'work' ? [md.x, md.y] : c);
    const camera = (t) => {
      let i = 0; while (i < KEYS.length - 2 && t >= KEYS[i + 1].at) i++;
      const a = KEYS[i], b = KEYS[i + 1];
      const k = a.z === b.z && String(a.c) === String(b.c) ? 0 : ctx.p(t, a.at, b.at - a.at, 'breath');
      const la = Math.log(a.z), lb = Math.log(b.z); const lz = lerp(la, lb, k); const z = Math.exp(lz);
      // centre moves so that the point under the screen centre is interpolated in screen terms (van Wijk-ish)
      const ca = cent(a.c), cb = cent(b.c);
      const u = la === lb ? k : (1 / a.z - 1 / z) / (1 / a.z - 1 / b.z);
      return { z, x: lerp(ca[0], cb[0], clamp(u)), y: lerp(ca[1], cb[1], clamp(u)) };
    };
    const S = (cam, x, y) => [800 + (x - cam.x) * cam.z, 500 + (y - cam.y) * cam.z];
    return {
      render(t) {
        const cam = camera(t);
        g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, 1600, 1000);
        // dust and edges
        clusters.forEach((c) => {
          g.fillStyle = 'rgba(160,150,132,0.32)';
          c.dust.forEach(([x, y, w]) => { const [sx, sy] = S(cam, x, y); if (sx < -10 || sx > 1610 || sy < -10 || sy > 1010) return; const r = 0.6 + w * 0.7; g.fillRect(sx - r / 2, sy - r / 2, r, r); });
          g.strokeStyle = 'rgba(190,178,156,0.16)'; g.lineWidth = 0.8;
          c.works.forEach((W) => { const [ax, ay] = S(cam, c.x, c.y), [bx, by] = S(cam, W.x, W.y); g.beginPath(); g.moveTo(ax, ay); g.lineTo(bx, by); g.stroke(); });
          c.works.forEach((W) => {
            const [sx, sy] = S(cam, W.x, W.y);
            const mine = W.w.id === 'w-tide-machine';
            g.fillStyle = mine ? INK.humanN : '#e8dcc6';
            const r = 2.2 + Math.min(3, (W.w.annotationCount || 0) / 20) + Math.min(4, cam.z / 3);
            g.beginPath(); g.arc(sx, sy, r, 0, 6.283); g.fill();
            W.passages.forEach((p) => {
              const [px, py] = S(cam, p.x, p.y);
              if (px < -10 || px > 1610 || py < -10 || py > 1010) return;
              g.strokeStyle = 'rgba(200,188,166,0.22)'; g.beginPath(); g.moveTo(sx, sy); g.lineTo(px, py); g.stroke();
              g.fillStyle = '#d9cdb7'; g.beginPath(); g.arc(px, py, 1.2 + Math.min(3, cam.z / 5), 0, 6.283); g.fill();
            });
          });
        });
        const z = cam.z;
        L.forEach((l) => {
          let a = 0, x, y, extra = '';
          if (l.kind === 'c') {
            const f = ss(WIN.cluster[0], WIN.cluster[1], z);
            a = 1 - f; [x, y] = S(cam, l.o.x, l.o.y);
            x -= l.w2 / 2; y -= 34 + 22 * f;
            l.e.style.letterSpacing = (0.18 + 0.24 * f).toFixed(3) + 'em';
            if (a > 0.01) l.w2 = l.e.offsetWidth;
          } else if (l.kind === 'w') {
            a = ss(WIN.work[0], WIN.work[1], z) * (1 - ss(WIN.work[2], WIN.work[3], z));
            [x, y] = S(cam, l.o.x, l.o.y); x += 10; y -= 9;
            if (l.o === md) a = 0; // the focused work has its own header
          } else {
            a = ss(WIN.passage[0], WIN.passage[1], z);
            [x, y] = S(cam, l.o.x, l.o.y); x -= 6; y += 8;
          }
          if (x < -300 || x > 1700 || y < -100 || y > 1100) a = 0;
          l.e.style.visibility = a > 0.005 ? 'visible' : 'hidden';
          if (a > 0.005) put(l.e, x, y, 1, a);
        });
        // the focused work: a label that becomes a header as you arrive (never two labels for one thing)
        const [hx, hy] = S(cam, md.x, md.y);
        const ha = ss(WIN.work[0], WIN.work[1], z);
        const hk = ss(3, 11, z);
        put(hd, lerp(hx + 10, hx + 14, hk), lerp(hy - 9, hy - 70, hk), lerp(14.5 / 22, 1, hk), ha);
        hd.style.transformOrigin = '0 0';
        zEl.textContent = '×' + z.toFixed(2);
        const tier = z < 1.5 ? 0 : z < 9 ? 1 : 2;
        tiers.forEach((e, i) => (e.className = i === tier ? 'on' : ''));
      },
    };
  },
};
