// Procedural canvas art for the three onboarding directions, drawn in the exact language of
// Alexandria's graphs (Cloisonné enamel, Uranographia star atlas, Murmuration dusk flocks)
// and bookcloth shelf spines. Passed directly to Playwright page.evaluate (100% CSP-safe).

export const CLASSICS = [
  { name: 'phaedrus', title: 'Phaedrus', author: 'Plato', year: 'c. 370 BC', h: 196, w: 15, color: '#C5A03D', light: true },
  { name: 'divine-comedy', title: 'The Divine Comedy', author: 'Dante Alighieri', year: 'c. 1321', h: 231, w: 29, color: '#3D3F22' },
  { name: 'urn-burial', title: 'Religio Medici', author: 'Sir Thomas Browne', year: '1643', h: 203, w: 18, color: '#5E1C16' },
  { name: 'frankenstein', title: 'Frankenstein', author: 'Mary Shelley', year: '1818', h: 221, w: 22, color: '#A8552D' },
  { name: 'emerson-essays', title: 'Essays', author: 'Ralph Waldo Emerson', year: '1841', h: 217, w: 21, color: '#A3262F' },
  { name: 'moby-dick', title: 'Moby-Dick', author: 'Herman Melville', year: '1851', h: 208, w: 46, color: '#1F1D1B' },
  { name: 'walden', title: 'Walden', author: 'Henry David Thoreau', year: '1854', h: 223, w: 28, color: '#CBB88A', light: true },
  { name: 'leaves-of-grass', title: 'Leaves of Grass', author: 'Walt Whitman', year: '1855', h: 236, w: 30, color: '#2B3A32' },
  { name: 'origin-of-species', title: 'Origin of Species', author: 'Charles Darwin', year: '1859', h: 216, w: 35, color: '#2A2620' },
  { name: 'heart-of-darkness', title: 'Heart of Darkness', author: 'Joseph Conrad', year: '1899', h: 213, w: 16, color: '#4B7140' },
];

export const SALT_NOVEL = {
  name: 'salt-assize',
  title: 'The Salt Assize',
  author: 'Your manuscript',
  year: '12 chapters',
  h: 238,
  w: 36,
  color: '#8E3317',
  yours: true,
};

/** Self-contained page-side canvas painter passed directly to `page.evaluate(runCanvasDraws, draws)`. */
export function runCanvasDraws(draws) {
  function mulberry32(a) {
    return function () {
      let t = (a += 0x6D2B79F5);
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function hexRgb(hex) {
    const h = hex.replace('#', '');
    return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
  }
  function rgba(hex, a) {
    const [r, g, b] = hexRgb(hex);
    return `rgba(${r},${g},${b},${a})`;
  }

  function drawObscuraSlit(canvas) {
    const ctx = canvas.getContext('2d'), W = canvas.width, H = canvas.height;
    ctx.fillStyle = '#070504'; ctx.fillRect(0, 0, W, H);
    const sy = H * 0.56;
    const cone = ctx.createLinearGradient(0, sy, 0, H);
    cone.addColorStop(0, 'rgba(244, 198, 122, 0.26)');
    cone.addColorStop(0.38, 'rgba(218, 152, 82, 0.08)');
    cone.addColorStop(1, 'rgba(218, 152, 82, 0)');
    ctx.beginPath(); ctx.moveTo(W * 0.28, sy); ctx.lineTo(W * 0.72, sy); ctx.lineTo(W * 0.94, H); ctx.lineTo(W * 0.06, H); ctx.closePath();
    ctx.fillStyle = cone; ctx.fill();
    ctx.strokeStyle = 'rgba(233, 186, 120, 0.12)'; ctx.lineWidth = 0.8;
    for (let i = 0; i <= 14; i++) {
      const t = i / 14;
      ctx.beginPath(); ctx.moveTo(W * (0.28 + t * 0.44), sy); ctx.lineTo(W * (0.06 + t * 0.88), H); ctx.stroke();
    }
    const slitGlow = ctx.createRadialGradient(W * 0.5, sy, 2, W * 0.5, sy, 520);
    slitGlow.addColorStop(0, 'rgba(255, 238, 196, 0.94)');
    slitGlow.addColorStop(0.35, 'rgba(233, 163, 107, 0.30)');
    slitGlow.addColorStop(1, 'rgba(233, 163, 107, 0)');
    ctx.fillStyle = slitGlow; ctx.fillRect(W * 0.16, sy - 28, W * 0.68, 56);
    ctx.fillStyle = '#FFF7E2'; ctx.fillRect(W * 0.28, sy - 1, W * 0.44, 2);
    ctx.strokeStyle = 'rgba(214, 174, 118, 0.32)'; ctx.lineWidth = 1;
    const m = 48, L = 26;
    [[m, m, 1, 1], [W - m, m, -1, 1], [m, H - m, 1, -1], [W - m, H - m, -1, -1]].forEach(([x, y, dx, dy]) => {
      ctx.beginPath(); ctx.moveTo(x + dx * L, y); ctx.lineTo(x, y); ctx.lineTo(x, y + dy * L); ctx.stroke();
    });
  }

  function drawCloisonne(canvas, opts = {}) {
    const ctx = canvas.getContext('2d'), W = canvas.width, H = canvas.height;
    const rng = mulberry32(opts.seed || 4129);
    const night = !!opts.night, legenda = !!opts.legenda;
    const progress = opts.progress == null ? 1 : opts.progress;
    const streamFrom = opts.streamFrom || null;

    ctx.fillStyle = legenda ? (night ? '#12101A' : '#1A1824') : (opts.warmGround ? '#17120F' : '#0B0908');
    ctx.fillRect(0, 0, W, H);

    const kiln = ctx.createRadialGradient(W * 0.48, H * 0.46, 10, W * 0.48, H * 0.46, Math.max(W, H) * 0.68);
    kiln.addColorStop(0, legenda ? 'rgba(46, 56, 140, 0.28)' : 'rgba(130, 62, 28, 0.22)');
    kiln.addColorStop(0.55, legenda ? 'rgba(32, 20, 56, 0.14)' : 'rgba(35, 58, 78, 0.14)');
    kiln.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = kiln; ctx.fillRect(0, 0, W, H);

    const clusters = [
      { name: 'The Salt Assize', kind: 'yours', x: 0.44, y: 0.44, r: 0.17, hue: legenda ? '#2B42D8' : '#A93E19', count: 44, bornAt: 0.06 },
      { name: 'Characters', kind: 'yours', x: 0.26, y: 0.34, r: 0.115, hue: legenda ? '#C72C6F' : '#274764', count: 28, bornAt: 0.14 },
      { name: 'World', kind: 'yours', x: 0.31, y: 0.66, r: 0.115, hue: legenda ? '#0C8A67' : '#27483B', count: 26, bornAt: 0.24 },
      { name: 'Threads', kind: 'yours', x: 0.56, y: 0.25, r: 0.09, hue: legenda ? '#D9620F' : '#7E2A40', count: 20, bornAt: 0.35 },
      { name: 'Moby-Dick', kind: 'book', x: 0.67, y: 0.48, r: 0.135, hue: '#214568', count: 34, bornAt: 0.42 },
      { name: 'Walden', kind: 'book', x: 0.57, y: 0.72, r: 0.105, hue: '#2E5B45', count: 26, bornAt: 0.58 },
      { name: 'The Divine Comedy', kind: 'book', x: 0.78, y: 0.27, r: 0.105, hue: '#6D2C3A', count: 24, bornAt: 0.68 },
      { name: 'Frankenstein', kind: 'book', x: 0.80, y: 0.68, r: 0.095, hue: '#8E4323', count: 22, bornAt: 0.78 },
      { name: 'Phaedrus', kind: 'book', x: 0.17, y: 0.57, r: 0.085, hue: '#8F7328', count: 18, bornAt: 0.86 },
      { name: 'Religio Medici', kind: 'book', x: 0.42, y: 0.18, r: 0.075, hue: '#4A315A', count: 16, bornAt: 0.92 },
    ];

    const ox = (opts.offsetX || 0) * W;
    const allCells = [];
    for (let ci = 0; ci < clusters.length; ci++) {
      const c = clusters[ci];
      c.cx = ox + c.x * W; c.cy = c.y * H;
      const R = c.r * Math.min(W, H);
      c.R = R; c.cells = [];
      for (let i = 0; i < c.count; i++) {
        const golden = i * 2.3999632 + ci * 0.7;
        const rad = Math.sqrt((i + 0.6) / c.count) * R * (0.88 + rng() * 0.28);
        const px = c.cx + Math.cos(golden) * rad;
        const py = c.cy + Math.sin(golden) * rad * 0.86;
        const cellR = (10 + (1 - rad / (R * 1.2)) * 18) * (0.78 + rng() * 0.44);
        const sides = 5 + Math.floor(rng() * 3);
        const rot = rng() * Math.PI * 2;
        const localBorn = c.bornAt + (rad / (R * 1.25)) * 0.16;
        const verts = [];
        for (let k = 0; k < sides; k++) {
          const a = rot + (k / sides) * Math.PI * 2;
          const rr = cellR * (0.76 + rng() * 0.36);
          verts.push([px + Math.cos(a) * rr, py + Math.sin(a) * rr]);
        }
        const cell = { cx: px, cy: py, r: cellR, verts, c, born: localBorn, tone: rng() };
        c.cells.push(cell);
        allCells.push(cell);
      }
    }

    for (const cell of allCells) {
      if (progress >= cell.born) continue;
      ctx.beginPath();
      cell.verts.forEach(([x, y], idx) => (idx ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
      ctx.closePath();
      ctx.fillStyle = 'rgba(255,245,225,0.018)'; ctx.fill();
      ctx.strokeStyle = 'rgba(218,184,116,0.13)'; ctx.lineWidth = 0.75; ctx.stroke();
    }

    for (const cell of allCells) {
      const age = progress - cell.born;
      if (age < 0) continue;
      const fresh = Math.max(0, 1 - age / 0.14);
      const [r, g, b] = hexRgb(cell.c.hue);
      const lift = 0.72 + cell.tone * 0.48;
      const rr = Math.min(255, Math.round(r * lift + fresh * 110));
      const gg = Math.min(255, Math.round(g * lift + fresh * 85));
      const bb = Math.min(255, Math.round(b * lift + fresh * 40));

      ctx.beginPath();
      cell.verts.forEach(([x, y], idx) => (idx ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
      ctx.closePath();
      const grad = ctx.createRadialGradient(cell.cx - cell.r * 0.25, cell.cy - cell.r * 0.25, 1, cell.cx, cell.cy, cell.r * 1.15);
      grad.addColorStop(0, `rgba(${Math.min(255, rr + 48)},${Math.min(255, gg + 44)},${Math.min(255, bb + 36)},${(0.90 + fresh * 0.1).toFixed(2)})`);
      grad.addColorStop(0.7, `rgba(${rr},${gg},${bb},0.84)`);
      grad.addColorStop(1, `rgba(${Math.round(rr * 0.42)},${Math.round(gg * 0.42)},${Math.round(bb * 0.42)},0.95)`);
      ctx.fillStyle = grad; ctx.fill();
      ctx.strokeStyle = fresh > 0.25 ? `rgba(255,232,160,${(0.65 + fresh * 0.35).toFixed(2)})` : 'rgba(226,192,122,0.56)';
      ctx.lineWidth = fresh > 0.25 ? 1.65 : 1.05; ctx.stroke();

      if (cell.tone > 0.72) {
        ctx.beginPath(); ctx.arc(cell.cx, cell.cy, fresh > 0.2 ? 3.2 : 2.1, 0, Math.PI * 2);
        ctx.fillStyle = fresh > 0.2 ? '#FFF6D8' : 'rgba(248, 238, 212, 0.85)'; ctx.fill();
      }
    }

    const ties = [[0, 1], [0, 2], [0, 3], [0, 4], [1, 2], [1, 8], [2, 5], [3, 4], [4, 5], [4, 6], [4, 7], [5, 7], [0, 9], [3, 6], [2, 8], [1, 9]];
    for (const [a, b] of ties) {
      const ca = clusters[a], cb = clusters[b];
      if (progress < Math.max(ca.bornAt, cb.bornAt) + 0.04) continue;
      const mx = (ca.cx + cb.cx) * 0.5 + (cb.cy - ca.cy) * 0.14;
      const my = (ca.cy + cb.cy) * 0.5 - (cb.cx - ca.cx) * 0.14;
      ctx.beginPath(); ctx.moveTo(ca.cx, ca.cy); ctx.quadraticCurveTo(mx, my, cb.cx, cb.cy);
      const glowing = Math.abs(progress - Math.max(ca.bornAt, cb.bornAt)) < 0.22;
      ctx.strokeStyle = glowing ? 'rgba(255, 224, 138, 0.72)' : 'rgba(232, 196, 118, 0.34)';
      ctx.lineWidth = glowing ? 1.8 : 1.1; ctx.stroke();
    }

    if (streamFrom && progress < 0.98) {
      const sx0 = streamFrom.x * W, sy0 = streamFrom.y * H;
      const active = clusters.filter(c => Math.abs(progress - c.bornAt) < 0.28);
      for (let si = 0; si < 38; si++) {
        const target = active[si % Math.max(1, active.length)] || clusters[0];
        const cell = target.cells[Math.floor(rng() * target.cells.length)];
        const t = 0.12 + rng() * 0.85, u = 1 - t;
        const cpx = (sx0 + cell.cx) * 0.5 + (rng() - 0.5) * 260;
        const cpy = Math.min(sy0, cell.cy) - 80 - rng() * 220;
        ctx.beginPath(); ctx.moveTo(sx0, sy0); ctx.quadraticCurveTo(cpx, cpy, cell.cx, cell.cy);
        ctx.strokeStyle = legenda ? 'rgba(141, 156, 255, 0.16)' : 'rgba(248, 206, 112, 0.16)';
        ctx.lineWidth = 0.9; ctx.stroke();
        const px = u * u * sx0 + 2 * u * t * cpx + t * t * cell.cx;
        const py = u * u * sy0 + 2 * u * t * cpy + t * t * cell.cy;
        const glow = ctx.createRadialGradient(px, py, 0.5, px, py, 11);
        glow.addColorStop(0, '#FFF9E6');
        glow.addColorStop(0.35, legenda ? 'rgba(141, 156, 255, 0.85)' : 'rgba(246, 198, 92, 0.85)');
        glow.addColorStop(1, 'rgba(246, 198, 92, 0)');
        ctx.fillStyle = glow; ctx.beginPath(); ctx.arc(px, py, 11, 0, Math.PI * 2); ctx.fill();
      }
    }

    if (!opts.noLabels) {
      for (const c of clusters) {
        if (progress < c.bornAt + 0.02) continue;
        ctx.save();
        if (c.kind === 'yours') {
          ctx.font = '400 22px "La Belle Aurore", cursive';
          const tw = ctx.measureText(c.name).width, pw = tw + 24, ph = 30;
          ctx.fillStyle = '#F7F4EC'; ctx.strokeStyle = '#C9A24A'; ctx.lineWidth = 1.25;
          ctx.shadowColor = 'rgba(0,0,0,0.65)'; ctx.shadowBlur = 10;
          ctx.fillRect(c.cx - pw / 2, c.cy - ph / 2, pw, ph);
          ctx.shadowBlur = 0; ctx.strokeRect(c.cx - pw / 2, c.cy - ph / 2, pw, ph);
          ctx.fillStyle = '#1B1A20'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
          ctx.fillText(c.name, c.cx, c.cy + 2);
        } else {
          ctx.font = '500 13px "Junicode", "EB Garamond", serif';
          const upper = c.name.toUpperCase(), tw = ctx.measureText(upper).width + 20;
          ctx.fillStyle = 'rgba(10, 8, 7, 0.72)'; ctx.fillRect(c.cx - tw / 2, c.cy - 12, tw, 24);
          ctx.strokeStyle = 'rgba(232, 198, 128, 0.42)'; ctx.lineWidth = 0.8; ctx.strokeRect(c.cx - tw / 2, c.cy - 12, tw, 24);
          ctx.fillStyle = '#F4EBD6'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
          ctx.fillText(upper, c.cx, c.cy + 0.5);
        }
        ctx.restore();
      }
    }
  }

  function drawUranographia(canvas, opts = {}) {
    const ctx = canvas.getContext('2d'), W = canvas.width, H = canvas.height;
    const rng = mulberry32(opts.seed || 7711);
    const progress = opts.progress == null ? 1 : opts.progress;
    const stage = opts.stage || 'full';
    const legenda = !!opts.legenda;
    const streamFrom = opts.streamFrom || null;

    const bg = ctx.createRadialGradient(W * 0.5, H * 0.46, 20, W * 0.5, H * 0.5, W * 0.72);
    if (legenda) {
      bg.addColorStop(0, '#1D1A2B'); bg.addColorStop(0.55, '#15131E'); bg.addColorStop(1, '#0D0B12');
    } else {
      bg.addColorStop(0, '#11162B'); bg.addColorStop(0.55, '#090C18'); bg.addColorStop(1, '#04050B');
    }
    ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);

    const cx = W * 0.5, cy = H * (opts.centerY || 0.48);
    if (stage !== 'star') {
      ctx.save(); ctx.translate(cx, cy); ctx.rotate(-0.34);
      const band = ctx.createLinearGradient(0, -H * 0.28, 0, H * 0.28);
      band.addColorStop(0, 'rgba(180, 196, 238, 0)');
      band.addColorStop(0.5, legenda ? 'rgba(141, 156, 255, 0.065)' : 'rgba(218, 202, 168, 0.055)');
      band.addColorStop(1, 'rgba(180, 196, 238, 0)');
      ctx.fillStyle = band; ctx.fillRect(-W, -H * 0.28, W * 2, H * 0.56);
      ctx.restore();
    }

    ctx.save();
    const gold = legenda ? 'rgba(165, 174, 245,' : 'rgba(222, 188, 122,';
    const rings = stage === 'star' ? [120, 240, 380] : [160, 310, 470, 650, 860];
    for (let i = 0; i < rings.length; i++) {
      ctx.beginPath(); ctx.arc(cx, cy, rings[i], 0, Math.PI * 2);
      ctx.strokeStyle = gold + (i === 2 ? '0.20)' : '0.10)');
      ctx.lineWidth = i === 2 ? 1.1 : 0.75;
      ctx.setLineDash(i % 2 === 1 ? [4, 6] : []); ctx.stroke();
    }
    ctx.setLineDash([]);
    const spokeCount = stage === 'star' ? 12 : 24;
    for (let i = 0; i < spokeCount; i++) {
      const a = (i / spokeCount) * Math.PI * 2;
      ctx.beginPath(); ctx.moveTo(cx + Math.cos(a) * 90, cy + Math.sin(a) * 90);
      ctx.lineTo(cx + Math.cos(a) * 980, cy + Math.sin(a) * 980);
      ctx.strokeStyle = gold + '0.055)'; ctx.lineWidth = 0.7; ctx.stroke();
    }
    const mainR = stage === 'star' ? 380 : 470;
    for (let d = 0; d < 180; d++) {
      const a = (d / 180) * Math.PI * 2, major = d % 15 === 0, len = major ? 12 : 5;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a) * (mainR - len / 2), cy + Math.sin(a) * (mainR - len / 2));
      ctx.lineTo(cx + Math.cos(a) * (mainR + len / 2), cy + Math.sin(a) * (mainR + len / 2));
      ctx.strokeStyle = gold + (major ? '0.32)' : '0.14)'); ctx.lineWidth = major ? 1.0 : 0.6; ctx.stroke();
    }
    ctx.restore();

    const bgStars = stage === 'star' ? 180 : 900;
    for (let i = 0; i < bgStars; i++) {
      const x = rng() * W, y = rng() * H, r = 0.4 + Math.pow(rng(), 3) * 1.8, a = 0.14 + rng() * 0.65;
      ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(244, 236, 218, ${a.toFixed(2)})`; ctx.fill();
    }

    if (stage === 'star') {
      const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, 130);
      g.addColorStop(0, '#FFFDF5'); g.addColorStop(0.12, 'rgba(246, 214, 146, 0.85)');
      g.addColorStop(0.4, 'rgba(232, 168, 86, 0.18)'); g.addColorStop(1, 'rgba(232, 168, 86, 0)');
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(cx, cy, 130, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = 'rgba(255, 245, 220, 0.82)'; ctx.lineWidth = 1.2;
      ctx.beginPath(); ctx.moveTo(cx - 110, cy); ctx.lineTo(cx + 110, cy); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(cx, cy - 110); ctx.lineTo(cx, cy + 110); ctx.stroke();
      ctx.beginPath(); ctx.arc(cx, cy, 4.5, 0, Math.PI * 2); ctx.fillStyle = '#FFFFFF'; ctx.fill();
      return;
    }

    const constellations = [
      { name: 'The Salt Assize', x: 0.46, y: 0.44, r: 0.15, col: legenda ? '#8D9CFF' : '#F4C97A', count: 36, bornAt: 0.04, yours: true },
      { name: 'Characters', x: 0.27, y: 0.33, r: 0.10, col: legenda ? '#FF7DB0' : '#E89B72', count: 24, bornAt: 0.12, yours: true },
      { name: 'World', x: 0.30, y: 0.62, r: 0.10, col: legenda ? '#48D3A3' : '#96C5B0', count: 22, bornAt: 0.22, yours: true },
      { name: 'Threads', x: 0.56, y: 0.23, r: 0.08, col: legenda ? '#FFA955' : '#E2B466', count: 16, bornAt: 0.32, yours: true },
      { name: 'Moby-Dick', x: 0.69, y: 0.46, r: 0.12, col: '#A8C7F0', count: 28, bornAt: 0.42 },
      { name: 'Walden', x: 0.60, y: 0.68, r: 0.095, col: '#A6D6B8', count: 20, bornAt: 0.56 },
      { name: 'The Divine Comedy', x: 0.78, y: 0.26, r: 0.09, col: '#F0AE8E', count: 18, bornAt: 0.66 },
      { name: 'Frankenstein', x: 0.81, y: 0.64, r: 0.085, col: '#D8B4E8', count: 16, bornAt: 0.76 },
      { name: 'Phaedrus', x: 0.16, y: 0.52, r: 0.08, col: '#F2DC96', count: 14, bornAt: 0.84 },
      { name: 'Religio Medici', x: 0.41, y: 0.17, r: 0.075, col: '#C4C0E8', count: 12, bornAt: 0.90 },
    ];

    const starsOf = [];
    for (let ci = 0; ci < constellations.length; ci++) {
      const c = constellations[ci]; c.cx = c.x * W; c.cy = c.y * H;
      const R = c.r * Math.min(W, H), pts = [];
      for (let i = 0; i < c.count; i++) {
        const a = rng() * Math.PI * 2, d = Math.pow(rng(), 0.72) * R;
        pts.push({ x: c.cx + Math.cos(a) * d * 1.12, y: c.cy + Math.sin(a) * d * 0.84, mag: 1.2 + Math.pow(rng(), 2.2) * 3.8, born: c.bornAt + (d / R) * 0.15, col: c.col });
      }
      starsOf.push(pts);
    }

    for (let ci = 0; ci < constellations.length; ci++) {
      const c = constellations[ci]; if (progress < c.bornAt) continue;
      const pts = starsOf[ci];
      ctx.beginPath(); ctx.arc(c.cx, c.cy, c.r * Math.min(W, H) * 0.92, 0, Math.PI * 2);
      ctx.strokeStyle = rgba(c.col, 0.13); ctx.lineWidth = 0.8; ctx.setLineDash([3, 6]); ctx.stroke(); ctx.setLineDash([]);
      ctx.beginPath();
      for (let i = 0; i < pts.length - 1; i++) {
        if (progress < pts[i].born || progress < pts[i + 1].born) continue;
        if (i % 3 === 0 || i < 6) { ctx.moveTo(pts[i].x, pts[i].y); ctx.lineTo(pts[i + 1].x, pts[i + 1].y); }
      }
      ctx.strokeStyle = rgba(c.col, 0.28); ctx.lineWidth = 0.85; ctx.stroke();
    }

    const cross = [[0, 1], [0, 2], [0, 3], [0, 4], [1, 2], [4, 5], [4, 6], [2, 5], [0, 9], [1, 8], [5, 7], [3, 6]];
    for (const [a, b] of cross) {
      const ca = constellations[a], cb = constellations[b];
      if (progress < Math.max(ca.bornAt, cb.bornAt) + 0.03) continue;
      const mx = (ca.cx + cb.cx) * 0.5 + (cb.cy - ca.cy) * 0.16;
      const my = (ca.cy + cb.cy) * 0.5 - (cb.cx - ca.cx) * 0.16;
      ctx.beginPath(); ctx.moveTo(ca.cx, ca.cy); ctx.quadraticCurveTo(mx, my, cb.cx, cb.cy);
      ctx.strokeStyle = legenda ? 'rgba(162, 174, 255, 0.24)' : 'rgba(232, 200, 134, 0.24)';
      ctx.lineWidth = 0.95; ctx.stroke();
    }

    if (streamFrom && progress < 0.98) {
      const sx0 = streamFrom.x * W, sy0 = streamFrom.y * H;
      for (let i = 0; i < 64; i++) {
        const pts = starsOf[i % 6], target = pts[i % pts.length];
        const cpx = sx0 + (target.x - sx0) * 0.35 + (rng() - 0.5) * 280;
        const cpy = sy0 - 160 - rng() * 320;
        ctx.beginPath(); ctx.moveTo(sx0, sy0); ctx.quadraticCurveTo(cpx, cpy, target.x, target.y);
        ctx.strokeStyle = rgba(target.col, 0.16); ctx.lineWidth = 0.9; ctx.stroke();
        const t = 0.1 + rng() * 0.86, u = 1 - t;
        const px = u * u * sx0 + 2 * u * t * cpx + t * t * target.x;
        const py = u * u * sy0 + 2 * u * t * cpy + t * t * target.y;
        const g = ctx.createRadialGradient(px, py, 0, px, py, 10);
        g.addColorStop(0, '#FFFFFF'); g.addColorStop(0.4, rgba(target.col, 0.85)); g.addColorStop(1, rgba(target.col, 0));
        ctx.fillStyle = g; ctx.beginPath(); ctx.arc(px, py, 10, 0, Math.PI * 2); ctx.fill();
      }
    }

    for (let ci = 0; ci < constellations.length; ci++) {
      const c = constellations[ci], pts = starsOf[ci];
      for (const s of pts) {
        if (progress < s.born) continue;
        const g = ctx.createRadialGradient(s.x, s.y, 0, s.x, s.y, s.mag * 4.5);
        g.addColorStop(0, '#FFFDF8'); g.addColorStop(0.35, rgba(s.col, 0.72)); g.addColorStop(1, rgba(s.col, 0));
        ctx.fillStyle = g; ctx.beginPath(); ctx.arc(s.x, s.y, s.mag * 4.5, 0, Math.PI * 2); ctx.fill();
        if (s.mag > 3.6) {
          ctx.strokeStyle = rgba(s.col, 0.55); ctx.lineWidth = 0.8;
          ctx.beginPath(); ctx.moveTo(s.x - 13, s.y); ctx.lineTo(s.x + 13, s.y); ctx.stroke();
          ctx.beginPath(); ctx.moveTo(s.x, s.y - 13); ctx.lineTo(s.x, s.y + 13); ctx.stroke();
        }
      }
      if (progress >= c.bornAt && !opts.noLabels) {
        ctx.save();
        ctx.beginPath(); ctx.arc(c.cx, c.cy, 4.2, 0, Math.PI * 2); ctx.fillStyle = '#FFFDF5'; ctx.fill();
        ctx.font = c.yours ? 'italic 400 22px "Cormorant Garamond", serif' : '500 13px "Bodoni Moda", serif';
        ctx.fillStyle = c.yours ? '#FFFBF0' : '#F4EFE4';
        ctx.shadowColor = 'rgba(7, 6, 14, 0.96)';
        ctx.shadowBlur = 10;
        ctx.textAlign = 'center'; ctx.textBaseline = 'top';
        ctx.fillText(c.yours ? c.name : c.name.toUpperCase(), c.cx, c.cy + 14);
        ctx.restore();
      }
    }
  }

  function drawMurmuration(canvas, opts = {}) {
    const ctx = canvas.getContext('2d'), W = canvas.width, H = canvas.height;
    const rng = mulberry32(opts.seed || 9031);
    const sky = ctx.createLinearGradient(0, 0, 0, H);
    sky.addColorStop(0, '#1B1A19'); sky.addColorStop(0.46, '#484540');
    sky.addColorStop(0.76, '#A8A092'); sky.addColorStop(0.92, '#D7CEBE'); sky.addColorStop(1, '#141312');
    ctx.fillStyle = sky; ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = 'rgba(20, 18, 16, 0.94)'; ctx.fillRect(0, H * 0.915, W, H * 0.085);

    const flocks = [
      { name: 'The Salt Assize', x: 0.62, y: 0.38, rx: 220, ry: 95, n: 420, angle: -0.22 },
      { name: 'Moby-Dick', x: 0.78, y: 0.56, rx: 165, ry: 72, n: 300, angle: 0.18 },
      { name: 'Characters', x: 0.44, y: 0.28, rx: 135, ry: 60, n: 220, angle: -0.35 },
      { name: 'Walden', x: 0.76, y: 0.24, rx: 120, ry: 52, n: 180, angle: -0.1 },
      { name: 'World', x: 0.55, y: 0.64, rx: 120, ry: 55, n: 180, angle: 0.25 },
    ];
    for (const fl of flocks) {
      const fx = fl.x * W, fy = fl.y * H, ca = Math.cos(fl.angle), sa = Math.sin(fl.angle);
      for (let i = 0; i < fl.n; i++) {
        const u = (rng() + rng() + rng()) / 3 - 0.5, v = (rng() + rng() + rng()) / 3 - 0.5;
        const lx = u * fl.rx * 2.5, ly = v * fl.ry * 2.5 + Math.sin(u * 6.5) * 28;
        const x = fx + lx * ca - ly * sa, y = fy + lx * sa + ly * ca;
        const sz = 2.0 + rng() * 3.8, tilt = fl.angle + (rng() - 0.5) * 0.4;
        ctx.save(); ctx.translate(x, y); ctx.rotate(tilt);
        ctx.beginPath(); ctx.moveTo(-sz, 0.8); ctx.quadraticCurveTo(-sz * 0.3, -sz * 0.7, 0, 0);
        ctx.quadraticCurveTo(sz * 0.3, -sz * 0.7, sz, 0.8);
        ctx.strokeStyle = i % 37 === 0 ? '#C9432A' : `rgba(18, 17, 16, ${(0.48 + rng() * 0.48).toFixed(2)})`;
        ctx.lineWidth = i % 37 === 0 ? 1.5 : 1.25; ctx.stroke(); ctx.restore();
      }
      if (!opts.noLabels) {
        ctx.save();
        ctx.strokeStyle = 'rgba(235, 229, 214, 0.55)'; ctx.lineWidth = 0.85;
        ctx.beginPath(); ctx.moveTo(fx, fy - fl.ry * 0.65); ctx.lineTo(fx + 26, fy - fl.ry * 0.65 - 24); ctx.stroke();
        ctx.font = 'italic 400 22px "Instrument Serif", serif'; ctx.fillStyle = '#F2ECE0';
        ctx.shadowColor = 'rgba(12,11,10,0.85)'; ctx.shadowBlur = 8;
        ctx.fillText(fl.name, fx + 32, fy - fl.ry * 0.65 - 20);
        ctx.restore();
      }
    }
    ctx.font = '400 12px "IBM Plex Sans", sans-serif'; ctx.fillStyle = 'rgba(235, 229, 214, 0.68)';
    ['1321', '1643', '1818', '1851', '1854', '1899', '2026'].forEach((yr, i) => {
      const x = W * (0.14 + i * 0.125);
      ctx.fillRect(x, H * 0.915 - 6, 1, 6); ctx.fillText(yr, x - 12, H * 0.915 + 18);
    });
  }

  function drawShelfSpines(canvas, books, opts = {}) {
    const ctx = canvas.getContext('2d'), W = canvas.width, H = canvas.height;
    const night = !!opts.night;
    const outlinesAfter = opts.outlinesAfter == null ? books.length : opts.outlinesAfter;
    const scale = opts.scale || 1.12, gap = opts.gap || 6, floor = H - (opts.floorPad || 26);
    ctx.clearRect(0, 0, W, H);
    const totalW = books.reduce((s, b) => s + b.w * scale + gap, -gap);
    let x = opts.align === 'left' ? (opts.padLeft || 32) : (W - totalW) / 2;
    ctx.fillStyle = night ? 'rgba(216, 200, 172, 0.30)' : 'rgba(36, 32, 28, 0.35)';
    ctx.fillRect(opts.align === 'left' ? 0 : x - 60, floor, opts.align === 'left' ? W : totalW + 120, 1.5);
    books.forEach((b, idx) => {
      const bw = Math.round(b.w * scale), bh = Math.round(b.h * scale * 0.84), y = floor - bh;
      if (idx >= outlinesAfter) {
        ctx.strokeStyle = night ? 'rgba(216, 200, 172, 0.35)' : 'rgba(36, 32, 28, 0.30)';
        ctx.lineWidth = 1; ctx.setLineDash([4, 4]); ctx.strokeRect(x + 0.5, y + 0.5, bw - 1, bh - 1); ctx.setLineDash([]);
      } else {
        const grad = ctx.createLinearGradient(x, y, x + bw, y);
        grad.addColorStop(0, 'rgba(0,0,0,0.22)'); grad.addColorStop(0.22, 'rgba(255,255,255,0.12)');
        grad.addColorStop(0.82, 'rgba(0,0,0,0.04)'); grad.addColorStop(1, 'rgba(0,0,0,0.28)');
        ctx.fillStyle = b.color; ctx.fillRect(x, y, bw, bh);
        ctx.fillStyle = grad; ctx.fillRect(x, y, bw, bh);
        ctx.fillStyle = b.light ? 'rgba(36,32,28,0.38)' : 'rgba(236,216,166,0.52)';
        ctx.fillRect(x + 3, y + 12, bw - 6, 1.5); ctx.fillRect(x + 3, y + bh - 14, bw - 6, 1.5);
        if (b.yours) { ctx.fillStyle = '#F2C96B'; ctx.fillRect(x + 3, y + 17, bw - 6, 1); }
        ctx.save(); ctx.translate(x + bw / 2, y + bh / 2); ctx.rotate(Math.PI / 2);
        ctx.font = `${b.yours ? 'italic 500 ' : '400 '}${Math.min(15, Math.max(11, bw * 0.44))}px "Alegreya", serif`;
        ctx.fillStyle = b.light ? '#24201C' : '#F3EDDD'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText(b.title, 0, 1); ctx.restore();
      }
      x += bw + gap;
    });
  }

  for (const d of draws) {
    const el = document.getElementById(d.id);
    if (!el) continue;
    if (d.op === 'slit') drawObscuraSlit(el);
    else if (d.op === 'cloisonne') drawCloisonne(el, d.opts);
    else if (d.op === 'uranographia') drawUranographia(el, d.opts);
    else if (d.op === 'murmuration') drawMurmuration(el, d.opts);
    else if (d.op === 'spines') drawShelfSpines(el, d.books, d.opts);
  }
}
