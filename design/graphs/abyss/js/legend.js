// legend.js — the key to the water, drawn by hand in Canvas2D in the same idiom as the shaders.
export const RULE =
  'Every organism is a record and every thread between two of them is a real relation; light moves only along those threads, outward from an organism you touched or one a caption is quoting — what drifts, sways or twinkles on its own is decoration, and D withdraws it.';
export const RULE_LONG =
  'Organisms: one per node — form is its type, colour its provenance, size its degree, depth and dimness its age; a lit nucleus marks a real record, glass without a nucleus marks generated filler. A colony’s body is grown from its own real chains: the float is its heaviest organism and every stem segment is a true edge. Single chains appear when both their ends are in view, or while light passes along them; between colonies, a current stands for all the real chains between two colonies, its thickness their number. Decoration — marine snow, sway, the twinkling of single organisms, comb-row iridescence, glow in the water — never forms a line between organisms and is withdrawn by D.';

const W = 52, H = 30;
function cv(host) {
  const c = document.createElement('canvas');
  const d = Math.min(2, window.devicePixelRatio || 1);
  c.width = W * d; c.height = H * d;
  host.appendChild(c);
  const g = c.getContext('2d'); g.scale(d, d);
  g.fillStyle = '#000'; g.fillRect(0, 0, W, H);
  g.globalCompositeOperation = 'lighter';
  return g;
}
function glowDot(g, x, y, r, col, a = 1) {
  const gr = g.createRadialGradient(x, y, 0, x, y, r * 3);
  gr.addColorStop(0, col); gr.addColorStop(0.25, col.replace(/[\d.]+\)$/, (0.35 * a) + ')')); gr.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = gr; g.beginPath(); g.arc(x, y, r * 3, 0, Math.PI * 2); g.fill();
}
function rgba(hex, a) { const n = parseInt(hex.slice(1), 16); return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${a})`; }
function stroke(g, col, w = 1) { g.strokeStyle = col; g.lineWidth = w; g.shadowColor = col; g.shadowBlur = 4; }

const ORG = {
  ctenophore(g, c) {
    stroke(g, rgba(c, 0.8)); g.beginPath(); g.ellipse(26, 15, 7.5, 10.5, 0, 0, Math.PI * 2); g.stroke();
    const cols = ['#ff6d6d', '#ffd36b', '#6dffb0', '#6db6ff'];
    for (let k = 0; k < 4; k++) { const u = -0.78 + 0.52 * k; stroke(g, rgba(cols[k].replace('#', '#'), 0.7), 0.8); g.beginPath(); for (let y = -9.5; y <= 9.5; y += 1) { const x = 26 + u * 7.5 * Math.sqrt(Math.max(0, 1 - (y / 10.5) ** 2)); y === -9.5 ? g.moveTo(x, 15 + y) : g.lineTo(x, 15 + y); } g.stroke(); }
  },
  medusa(g, c) {
    stroke(g, rgba(c, 0.85)); g.beginPath(); g.ellipse(26, 13, 9, 8, 0, Math.PI, 0); g.stroke();
    for (let k = 0; k < 6; k++) { const x = 18.5 + k * 3; stroke(g, rgba(c, 0.45), 0.7); g.beginPath(); g.moveTo(x, 13); g.quadraticCurveTo(x + 2, 20, x - 1, 28); g.stroke(); }
    for (let k = 0; k < 7; k++) glowDot(g, 17.5 + k * 2.85, 13, 0.7, rgba(c, 1));
  },
  dinoflagellate(g, c) { stroke(g, rgba(c, 0.85)); g.beginPath(); g.arc(26, 15, 7, 0, Math.PI * 2); g.stroke(); g.beginPath(); g.moveTo(19.5, 15); g.quadraticCurveTo(26, 13, 32.5, 15); g.stroke(); glowDot(g, 27.5, 13, 1.6, rgba(c, 1)); },
  flagellate(g, c) { stroke(g, rgba(c, 0.85)); g.beginPath(); g.ellipse(26, 10, 4, 5.5, 0, 0, Math.PI * 2); g.stroke(); stroke(g, rgba(c, 0.6), 0.8); g.beginPath(); g.moveTo(26, 15.5); g.bezierCurveTo(23, 19, 29, 23, 25, 28); g.stroke(); glowDot(g, 26, 10, 1.5, rgba(c, 1)); },
  noctiluca(g, c) { stroke(g, rgba(c, 0.8)); g.beginPath(); g.arc(26, 14, 9, 0, Math.PI * 2); g.stroke(); [[23, 11], [29, 13], [25, 17], [28, 9], [22, 15]].forEach(([x, y]) => glowDot(g, x, y, 0.7, rgba(c, 1))); g.beginPath(); g.moveTo(28, 23); g.lineTo(31, 28); g.stroke(); },
  salp(g, c) { stroke(g, rgba(c, 0.85)); g.beginPath(); g.ellipse(26, 15, 5.5, 11, 0, 0, Math.PI * 2); g.stroke(); stroke(g, rgba(c, 0.45), 0.8); for (let y = -7; y <= 7; y += 3.5) { g.beginPath(); g.moveTo(21.5, 15 + y); g.lineTo(30.5, 15 + y); g.stroke(); } glowDot(g, 26, 21, 1.4, rgba(c, 1)); },
  copepod(g, c) { stroke(g, rgba(c, 0.85)); g.beginPath(); g.ellipse(26, 15, 4, 7, 0, 0, Math.PI * 2); g.stroke(); stroke(g, rgba(c, 0.55), 0.7); g.beginPath(); g.moveTo(25, 9); g.lineTo(12, 13); g.moveTo(27, 9); g.lineTo(40, 13); g.moveTo(26, 22); g.lineTo(24, 28); g.moveTo(26, 22); g.lineTo(28, 28); g.stroke(); glowDot(g, 26, 9.5, 1.1, rgba(c, 1)); },
  pyrosome(g, c) { stroke(g, rgba(c, 0.7)); g.beginPath(); g.roundRect(22.5, 4, 7, 22, 3.5); g.stroke(); for (let y = 7; y < 25; y += 3) for (let x = 24.3; x < 29; x += 2.6) glowDot(g, x + ((y / 3) % 2) * 1.2 - 0.6, y, 0.45, rgba(c, 0.9)); },
  lantern(g, c) { stroke(g, rgba(c, 0.6)); g.setLineDash([2.5, 2.5]); g.beginPath(); g.arc(26, 15, 8, 0, Math.PI * 2); g.stroke(); g.setLineDash([]); g.beginPath(); g.arc(26, 15, 4, 0, Math.PI * 2); g.stroke(); glowDot(g, 26, 15, 1.3, rgba(c, 0.8)); },
  radiolarian(g, c) { stroke(g, rgba(c, 0.6), 0.7); for (let k = 0; k < 14; k++) { const a = k / 14 * Math.PI * 2; g.beginPath(); g.moveTo(26 + Math.cos(a) * 4.5, 15 + Math.sin(a) * 4.5); g.lineTo(26 + Math.cos(a) * 12, 15 + Math.sin(a) * 12); g.stroke(); } stroke(g, rgba(c, 0.85)); g.beginPath(); g.arc(26, 15, 4.5, 0, Math.PI * 2); g.stroke(); glowDot(g, 26, 15, 1.6, rgba(c, 1)); },
};

function chain(g, c, { thread = 0.5, beads = 0, doublet = false, per = 6, beadR = 1.1, blink = false, width = 1 } = {}) {
  const pt = (t) => { const x0 = 4, x1 = 48, y0 = 9, y1 = 9; const cx = 26, cy = 25; const it = 1 - t; return [it * it * x0 + 2 * it * t * cx + t * t * x1, it * it * y0 + 2 * it * t * cy + t * t * y1]; };
  if (thread > 0) { stroke(g, rgba(c, thread), width); g.beginPath(); for (let k = 0; k <= 40; k++) { const [x, y] = pt(k / 40); k ? g.lineTo(x, y) : g.moveTo(x, y); } g.stroke(); }
  if (beads > 0) {
    let n = 0; const steps = 400; let acc = 0, prev = pt(0);
    for (let k = 1; k <= steps; k++) {
      const p = pt(k / steps); acc += Math.hypot(p[0] - prev[0], p[1] - prev[1]); prev = p;
      if (acc >= per) { acc = 0; n++; const a = blink ? (n % 3 === 1 ? 0.35 : 1) : 1; glowDot(g, p[0], p[1], beadR, rgba(c, beads * a)); if (doublet) { const q = pt(Math.min(1, k / steps + 0.025)); glowDot(g, q[0], q[1], beadR, rgba(c, beads * a)); } }
    }
  }
}

export function buildLegend(host, PAL) {
  host.innerHTML = '';
  const sec = (t) => { const d = document.createElement('div'); d.className = 'sec'; d.textContent = t; host.appendChild(d); };
  const item = (draw, html) => { draw(cv(host)); const d = document.createElement('div'); d.className = 'lt'; d.innerHTML = html; host.appendChild(d); };
  const B = PAL[0], Hm = PAL[1];
  sec('organisms — one per node; form is type');
  item((g) => ORG.ctenophore(g, B), 'work <em>ctenophore</em>');
  item((g) => ORG.medusa(g, Hm), 'motif <em>medusa</em>');
  item((g) => ORG.dinoflagellate(g, B), 'passage <em>dinoflagellate</em>');
  item((g) => ORG.flagellate(g, Hm), 'note <em>flagellate</em>');
  item((g) => ORG.noctiluca(g, Hm), 'memory <em>noctiluca</em>');
  item((g) => ORG.salp(g, Hm), 'scene <em>salp</em>');
  item((g) => ORG.copepod(g, Hm), 'character <em>copepod</em>');
  item((g) => ORG.pyrosome(g, B), 'author <em>pyrosome</em>');
  item((g) => ORG.lantern(g, PAL[2]), 'hypothesis <em>lantern</em>');
  item((g) => ORG.radiolarian(g, PAL[4]), 'discovery <em>radiolarian</em>');
  item((g) => { glowDot(g, 26, 15, 3.2, rgba(B, 0.7)); glowDot(g, 26, 15, 1.1, 'rgba(255,240,215,1)'); }, 'a lit nucleus <em>a real record from the archive</em>');
  item((g) => { stroke(g, rgba(B, 0.45)); g.beginPath(); g.arc(26, 15, 6, 0, Math.PI * 2); g.stroke(); glowDot(g, 26, 15, 1.6, rgba(B, 0.25)); }, 'glass, no nucleus <em>generated filler; no text behind it</em>');
  sec('the body — a colony grown from its own real chains');
  item((g) => { g.strokeStyle = rgba(Hm, 0.55); g.lineWidth = 0.7; let px = 8, py = 26, th = -0.6; g.beginPath(); g.moveTo(px, py); for (let k = 0; k < 60; k++) { th += 0.004 * k; px += Math.cos(th) * 0.9; py += Math.sin(th) * 0.9; g.lineTo(px, py); if (k % 5 === 0) glowDot(g, px, py, 0.8, rgba(Hm, 0.9)); } g.stroke(); glowDot(g, 8, 26, 2.2, rgba(B, 1)); }, 'float and coiled stem <em>stem segments are true edges</em>');
  item((g) => chain(g, '#80c7f2', { thread: 0.35, beads: 0.55, per: 7, beadR: 1.2, width: 1.2 }), 'a current between colonies <em>thickness = number of real chains</em>');
  sec('chains — one per real edge; both ends always on an organism');
  item((g) => chain(g, B, { thread: 0.8 }), 'mucus thread <em>contains · wrote</em>');
  item((g) => chain(g, Hm, { thread: 0.35, beads: 1, per: 6 }), 'zooid chain <em>annotates · cites · recalls · drafts</em>');
  item((g) => chain(g, Hm, { thread: 0.35, beads: 1, per: 8, doublet: true }), 'doublets <em>echoes</em>');
  item((g) => chain(g, PAL[3], { thread: 0, beads: 0.9, per: 4.5, blink: true }), 'no thread, close beads <em>inferred, sure</em>');
  item((g) => chain(g, PAL[2], { thread: 0, beads: 0.8, per: 12, blink: true }), 'no thread, sparse beads <em>inferred, doubtful</em>');
  item((g) => chain(g, Hm, { thread: 0.7, beads: 1, per: 5, beadR: 1.6, width: 1.6 }), 'great siphonophore <em>bridges between colonies</em>');
  sec('light — colour is provenance');
  const sw = (c, t) => item((g) => { glowDot(g, 26, 15, 2.6, rgba(c, 1)); }, t);
  sw(PAL[0], 'the book'); sw(PAL[1], 'her own hand');
  sw(PAL[2], 'Claude Code'); sw(PAL[3], 'Codex');
  sw(PAL[4], 'Antigravity');
  item((g) => { chain(g, Hm, { thread: 0.25, beads: 0.5, per: 6 }); glowDot(g, 30, 20.3, 2.5, 'rgba(220,245,255,1)'); glowDot(g, 33, 18.6, 1.4, rgba(Hm, 0.8)); }, 'a signal travelling a chain <em>only when you touch: the true neighbourhood answers</em>');
  sec('decoration — withdrawn by D');
  item((g) => { for (let k = 0; k < 14; k++) glowDot(g, 4 + (k * 37) % 46, 3 + (k * 17) % 25, 0.5, 'rgba(200,215,220,0.6)'); }, 'marine snow <em>lit only by nearby light</em>');
  item((g) => { const gr = g.createRadialGradient(26, 15, 0, 26, 15, 22); gr.addColorStop(0, rgba(B, 0.45)); gr.addColorStop(1, 'rgba(0,0,0,0)'); g.fillStyle = gr; g.fillRect(0, 0, 52, 30); }, 'glow in the water, sway, twinkles <em>a twinkle never travels</em>');
}
