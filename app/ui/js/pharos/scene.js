// The Pharos of Alexandria — live procedural copperplate sea, solid stone causeway,
// monumental 3/4-height tower, soft living non-repeating fire, slow wind-borne embers,
// and one stripe-free body of light with dust. Runs at 60 fps on ordinary laptops
// (dpr <= 1.5, cached sky/masonry/harbour/beam textures, adaptive step-down, pauses
// when hidden, crisp still frames under prefers-reduced-motion).

const MAX_DPR = 1.5;

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), a | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const hash2 = (x, y) => { const n = Math.sin(x * 127.1 + y * 311.7) * 43758.5453123; return n - Math.floor(n); };
function vnoise(x, y) {
  const ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy);
  const a = hash2(ix, iy), b = hash2(ix + 1, iy), c = hash2(ix, iy + 1), d = hash2(ix + 1, iy + 1);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}
const fbm = (x, y) => 0.52 * vnoise(x, y) + 0.26 * vnoise(x * 2.03 + 11.4, y * 2.03 - 7.1) + 0.14 * vnoise(x * 4.11 - 5.2, y * 4.11 + 19.3);
const mix = (a, b, t) => a + (b - a) * t;
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const smoothstep = (e0, e1, x) => { const t = clamp((x - e0) / (e1 - e0), 0, 1); return t * t * (3 - 2 * t); };

// One mathematically stripe-free silky beam texture computed once and blitted each frame (< 0.3 ms).
// Brightest right at the fire inside the lantern throat (dx = 0), widening smoothly outward with sea mist.
function buildBeamTexture() {
  const tw = 384, th = 216, off = document.createElement('canvas');
  off.width = tw; off.height = th;
  const o = off.getContext('2d'), img = o.createImageData(tw, th), data = img.data;
  const ox = 16, oy = th * 0.5, maxR = tw - ox - 4, halfAng = Math.atan2(th * 0.48, maxR), invHalf = 1 / halfAng;
  for (let py = 0; py < th; py++) {
    const dy = py + 0.5 - oy;
    for (let px = 0; px < tw; px++) {
      const dx = px + 0.5 - ox;
      const dist = Math.hypot(dx, dy); if (dist >= maxR) continue;
      // Soft circular core inside the lantern + widening cone emerging cleanly between the columns
      const core = Math.exp(-(dx * dx + dy * dy) / (2 * 2.3 * 2.3)) * 0.92;
      let beam = 0;
      if (dx > -4) {
        const throat = 1.65 * Math.exp(-dist / 42);
        const effDy = Math.max(0, Math.abs(dy) - throat);
        const ang = Math.atan2(effDy, Math.max(1.2, dx));
        if (ang < halfAng) {
          const cone = Math.pow(Math.cos(ang * invHalf * Math.PI * 0.5), 2.55);
          const rad = smoothstep(-3.5, 2.5, dx) * Math.exp(-dist / (maxR * 0.50)) * smoothstep(maxR, maxR * 0.54, dist);
          const mist = 0.88 + 0.12 * vnoise(px * 0.024 + 3.7, py * 0.024 - 1.9);
          beam = cone * rad * mist * 1.16;
        }
      }
      const L = clamp(Math.max(core, beam), 0, 1); if (L < 0.002) continue;
      const hot = clamp(Math.exp(-dist / (maxR * 0.22)) * 0.88 + L * 0.42, 0, 1), idx = (py * tw + px) * 4;
      data[idx] = Math.round(mix(244, 255, hot));
      data[idx + 1] = Math.round(mix(190, 248, hot));
      data[idx + 2] = Math.round(mix(114, 226, hot));
      data[idx + 3] = Math.round(L * 255);
    }
  }
  o.putImageData(img, 0, 0);
  return off;
}

// Monument geometry (~3/4 window height, generous dark sky above statue crown, responsive on phones).
export function layoutOf(W, H) {
  const narrow = W < 640;
  const horizonY = Math.round(H * (narrow ? 0.68 : 0.74));
  const scale = (H * (narrow ? 0.55 : 0.695)) / 788;
  const towerX = Math.round(W * (narrow ? 0.30 : 0.255));
  const quayY = horizonY + 14 * scale, baseW = 186 * scale;
  const podH = 56 * scale, t1H = 342 * scale, t2H = 166 * scale, t3BaseH = 26 * scale, colH = 74 * scale, domeH = 38 * scale, statueH = 44 * scale;
  const podBottom = quayY - 4 * scale, podTop = podBottom - podH, t1Top = podTop - t1H;
  const t2Bottom = t1Top - 12 * scale, t2Top = t2Bottom - t2H, t3Bottom = t2Top - 9 * scale;
  const t3PlinthTop = t3Bottom - t3BaseH, colTop = t3PlinthTop - colH, colR = baseW * 0.18;
  const domeBaseY = colTop - 8 * scale, domeTopY = domeBaseY - domeH;
  const fireX = towerX, fireY = t3PlinthTop - 10 * scale;
  return {
    W, H, narrow, horizonY, scale, towerX, quayY, baseW, podH, t1H, t2H, t3BaseH, colH, domeH, statueH,
    podBottom, podTop, t1Top, t2Bottom, t2Top, t3Bottom, t3PlinthTop, colTop, colR, domeBaseY, domeTopY,
    fireX, fireY, beamOriginX: fireX, beamOriginY: fireY - 17 * scale,
  };
}

const ISLAND_PAL = {
  night: { tier: ['#090706', '#15100C', '#2B2017', '#443222'], course: 'rgba(222,184,134,0.14)', block: 'rgba(208,172,126,0.08)', rightRim: 'rgba(232,194,140,0.28)', leftRim: 'rgba(182,148,108,0.20)', cw: ['#070605', '#130F0C', '#201812', '#2D2219'], mole: ['#231B14', '#120D0A', '#070504'], stoaBody: '#18120E', stoaRoof: '#251C15', stoaRim: 'rgba(228,186,132,0.32)', cornice1: '#241B13', cornice2: '#2E2218', entab: '#221811', buttressL: '#100C09', buttressR: '#261C14', tritonL: '#17120D', tritonR: '#30241A', dome: ['#0C0907', '#1E1610', '#3B2B1E'], domeRim: 'rgba(232,194,138,0.34)', statueHalo: 'rgba(248,206,136,0.18)', statueFill: '#2A2017', statueLeft: 'rgba(222,186,140,0.52)', statueRim: 'rgba(252,222,166,0.88)' },
  sunrise: { tier: ['#120E14', '#1C161D', '#2E2226', '#986048'], course: 'rgba(242,186,138,0.11)', block: 'rgba(242,186,138,0.07)', rightRim: 'rgba(255,212,152,0.58)', leftRim: 'rgba(196,154,134,0.26)', cw: ['#110D14', '#161119', '#1D151D', '#2A1D22'], mole: ['#1F171F', '#141016', '#0B090E'], stoaBody: '#181219', stoaRoof: '#261B22', stoaRim: 'rgba(248,194,142,0.44)', cornice1: '#241B20', cornice2: '#241B21', entab: '#231A20', buttressL: '#130F16', buttressR: '#2F2225', tritonL: '#1E171D', tritonR: '#3B282A', dome: ['#130F16', '#251C22', '#5A3A34'], domeRim: 'rgba(255,214,156,0.58)', statueHalo: 'rgba(206,136,142,0.26)', statueFill: '#241A21', statueLeft: 'rgba(234,186,154,0.50)', statueRim: 'rgba(255,224,168,0.92)' },
};

function drawTier(ctx, s, x, yBottom, bw, tw, h, courseH = 9.5, pal = ISLAND_PAL.night) {
  ctx.beginPath();
  ctx.moveTo(x - bw / 2, yBottom); ctx.lineTo(x - tw / 2, yBottom - h);
  ctx.lineTo(x + tw / 2, yBottom - h); ctx.lineTo(x + bw / 2, yBottom);
  ctx.closePath();
  const g = ctx.createLinearGradient(x - bw / 2, yBottom, x + bw / 2, yBottom);
  g.addColorStop(0, pal.tier[0]); g.addColorStop(0.48, pal.tier[1]); g.addColorStop(0.84, pal.tier[2]); g.addColorStop(1, pal.tier[3]);
  ctx.fillStyle = g; ctx.fill();
  const ch = courseH * s, courses = Math.max(4, Math.round(h / ch));
  for (let i = 1; i < courses; i++) {
    const f = i / courses, cy = yBottom - f * h, half = mix(bw, tw, f) * 0.5;
    ctx.strokeStyle = pal.course; ctx.lineWidth = 0.65 * s;
    ctx.beginPath(); ctx.moveTo(x - half + 1, cy); ctx.lineTo(x + half - 1, cy); ctx.stroke();
    const blocks = Math.max(4, Math.round((half * 2) / (22 * s))), offB = (i % 2) * 0.5;
    for (let b = 1; b < blocks; b++) {
      const bx = x - half + ((b + offB) / blocks) * (half * 2);
      if (bx > x + half - 4) continue;
      ctx.strokeStyle = pal.block;
      ctx.beginPath(); ctx.moveTo(bx, cy); ctx.lineTo(bx, cy + ch * 0.92); ctx.stroke();
    }
  }
  ctx.save(); ctx.clip();
  ctx.strokeStyle = 'rgba(4,3,3,0.52)'; ctx.lineWidth = 0.85 * s;
  for (let k = 0; k < 10; k++) {
    const u = -0.49 + k * 0.056;
    ctx.beginPath(); ctx.moveTo(x + bw * u, yBottom); ctx.lineTo(x + tw * u, yBottom - h); ctx.stroke();
  }
  ctx.restore();
  ctx.strokeStyle = pal.rightRim; ctx.lineWidth = 1.15 * s;
  ctx.beginPath(); ctx.moveTo(x + bw / 2, yBottom); ctx.lineTo(x + tw / 2, yBottom - h); ctx.stroke();
  ctx.strokeStyle = pal.leftRim; ctx.lineWidth = 0.8 * s;
  ctx.beginPath(); ctx.moveTo(x - bw / 2, yBottom); ctx.lineTo(x - tw / 2, yBottom - h); ctx.stroke();
}

// Build static sky + stars (backdrop) and transparent stone causeway + harbour + podium (foreground over water).
function buildStaticLayers(L) {
  const { W, H, horizonY } = L;

  const sky = document.createElement('canvas'); sky.width = W; sky.height = H;
  const ctx = sky.getContext('2d'), rng = mulberry32(417);

  const skyGrad = ctx.createLinearGradient(0, 0, 0, horizonY);
  skyGrad.addColorStop(0, '#040404'); skyGrad.addColorStop(0.55, '#090707');
  skyGrad.addColorStop(0.86, '#110D0A'); skyGrad.addColorStop(1, '#18120C');
  ctx.fillStyle = skyGrad; ctx.fillRect(0, 0, W, horizonY + 2);

  let y = 6, row = 0;
  while (y < horizonY - 2) {
    const t = y / horizonY, step = mix(3.4, 6.6, Math.pow(t, 1.25)), baseA = mix(0.082, 0.040, t);
    ctx.lineWidth = mix(0.62, 0.42, t);
    let x = -((row * 73.7) % 140);
    while (x < W) {
      const len = 76 + hash2(x * 0.017, row * 1.13) * 140, n = fbm((x + len * 0.5) * 0.0022, y * 0.0055);
      const a = baseA * (0.45 + 0.8 * smoothstep(0.28, 0.72, n));
      if (a > 0.01) {
        ctx.strokeStyle = `rgba(126,110,94,${a.toFixed(3)})`;
        ctx.beginPath(); ctx.moveTo(Math.max(0, x), y); ctx.lineTo(Math.min(W, x + len - 2.5), y); ctx.stroke();
      }
      x += len + 2 + hash2(row, x * 0.03) * 5;
    }
    y += step; row++;
  }

  const starCount = Math.round(clamp((W * H) / 15000, 60, 145));
  for (let i = 0; i < starCount; i++) {
    const sx = 12 + rng() * (W - 24), sy = 14 + Math.pow(rng(), 1.32) * (horizonY * 0.80), mag = rng();
    const alpha = (0.16 + mag * 0.42) * (1 - (sy / horizonY) * 0.52);
    ctx.fillStyle = `rgba(240,226,200,${alpha.toFixed(3)})`;
    ctx.beginPath(); ctx.arc(sx, sy, mag > 0.91 ? 1.35 : mag > 0.65 ? 0.9 : 0.55, 0, Math.PI * 2); ctx.fill();
    if (mag > 0.93) {
      ctx.strokeStyle = `rgba(240,226,200,${(alpha * 0.46).toFixed(3)})`; ctx.lineWidth = 0.55;
      ctx.beginPath(); ctx.moveTo(sx - 4.5, sy); ctx.lineTo(sx + 4.5, sy); ctx.moveTo(sx, sy - 4.5); ctx.lineTo(sx, sy + 4.5); ctx.stroke();
    }
  }

  const fg = document.createElement('canvas'); fg.width = W; fg.height = H;
  drawPharosIsland(fg.getContext('2d'), L, 'night');
  return { sky, fg };
}

// Single shared Pharos island silhouette & masonry used by both night (scene.js) and sunrise (sunrise.js).
export function drawPharosIsland(f, L, mode = 'night') {
  const pal = ISLAND_PAL[mode] || ISLAND_PAL.night, isSunrise = mode === 'sunrise';
  const { scale: s, towerX, quayY, baseW, podH, t1H, t2H, t3BaseH, colH, domeH, statueH,
    podBottom, podTop, t1Top, t2Bottom, t2Top, t3Bottom, colTop, colR, domeBaseY, domeTopY } = L;

  // 1. Solid stone causeway (Heptastadion) emerging gradually out of the dark at x=0
  const cwEnd = towerX - baseW * 0.56;
  if (cwEnd > 24) {
    const deckY = quayY - 30 * s, archCount = Math.max(3, Math.round(cwEnd / (68 * s)));
    const span = cwEnd / archCount, pierW = span * 0.28, archR = (span - pierW) * 0.5, springY = quayY - 4 * s;
    if (!isSunrise) for (let k = 0; k < archCount; k++) {
      const mid = (k + 0.5) * span;
      f.fillStyle = 'rgba(4,3,3,0.78)';
      f.beginPath(); f.arc(mid, springY, archR, Math.PI, 0);
      f.lineTo(mid + archR, quayY + 6 * s); f.lineTo(mid - archR, quayY + 6 * s); f.closePath(); f.fill();
    }
    f.save();
    f.beginPath(); f.moveTo(0, deckY); f.lineTo(cwEnd + 14 * s, deckY); f.lineTo(cwEnd + 14 * s, quayY + 9 * s);
    for (let k = archCount - 1; k >= 0; k--) {
      const mid = (k + 0.5) * span, axR = mid + archR, axL = mid - archR;
      f.lineTo(axR + 3 * s, quayY + 9 * s); f.lineTo(axR, springY);
      f.arc(mid, springY, archR, 0, Math.PI, true); f.lineTo(axL - 3 * s, quayY + 9 * s);
    }
    f.lineTo(0, quayY + 9 * s); f.closePath();
    const stoneG = f.createLinearGradient(0, deckY, cwEnd, deckY);
    stoneG.addColorStop(0, pal.cw[0]); stoneG.addColorStop(0.35, pal.cw[1]);
    stoneG.addColorStop(0.75, pal.cw[2]); stoneG.addColorStop(1, pal.cw[3]);
    f.fillStyle = stoneG; f.fill();
    f.clip();
    for (let cy = deckY + 6 * s; cy < quayY + 8 * s; cy += 6.5 * s) {
      const lg = f.createLinearGradient(0, cy, cwEnd, cy);
      lg.addColorStop(0, 'rgba(180,148,112,0.02)'); lg.addColorStop(0.5, 'rgba(188,152,112,0.09)'); lg.addColorStop(1, 'rgba(218,178,128,0.16)');
      f.strokeStyle = lg; f.lineWidth = 0.65 * s;
      f.beginPath(); f.moveTo(0, cy); f.lineTo(cwEnd + 14 * s, cy); f.stroke();
    }
    for (let k = 0; k <= archCount; k++) {
      const px = k * span, rev = smoothstep(0.05, 0.9, px / cwEnd);
      f.fillStyle = `rgba(6,4,3,${(0.45 * rev).toFixed(2)})`; f.fillRect(px - pierW * 0.5, deckY + 8 * s, pierW * 0.52, quayY - deckY);
      f.fillStyle = `rgba(222,182,132,${(0.12 * rev).toFixed(3)})`; f.fillRect(px + pierW * 0.14, deckY + 8 * s, pierW * 0.34, quayY - deckY);
    }
    f.restore();
    const rimG = f.createLinearGradient(0, deckY, cwEnd, deckY);
    rimG.addColorStop(0, isSunrise ? 'rgba(232,168,122,0.22)' : 'rgba(200,164,118,0.03)');
    rimG.addColorStop(0.5, isSunrise ? 'rgba(242,182,132,0.34)' : 'rgba(210,170,122,0.18)');
    rimG.addColorStop(1, isSunrise ? 'rgba(255,204,148,0.44)' : 'rgba(236,196,142,0.34)');
    f.strokeStyle = rimG; f.lineWidth = 1.1 * s;
    f.beginPath(); f.moveTo(0, deckY + 0.5); f.lineTo(cwEnd + 12 * s, deckY + 0.5); f.stroke();
    for (let k = 0; k < archCount; k++) {
      const mid = (k + 0.5) * span, rev = isSunrise ? 1 : smoothstep(0.05, 0.95, mid / cwEnd);
      f.strokeStyle = `rgba(216,178,130,${(0.22 * rev).toFixed(3)})`; f.lineWidth = 0.85 * s;
      f.beginPath(); f.arc(mid, springY, archR, Math.PI, 0); f.stroke();
    }
  }

  // 2. Harbour quay, stoa, and curved breakwater arm
  const moleL = towerX - baseW * 0.88, moleR = towerX + baseW * 1.48;
  f.beginPath(); f.moveTo(moleL, quayY + 12 * s); f.lineTo(moleL + 8 * s, quayY - 12 * s);
  f.lineTo(towerX + baseW * 0.72, quayY - 11 * s); f.lineTo(towerX + baseW * 0.86, quayY - 2 * s);
  f.lineTo(moleR - 18 * s, quayY - 2 * s); f.quadraticCurveTo(moleR, quayY + 3 * s, moleR + 12 * s, quayY + 12 * s); f.closePath();
  const moleG = f.createLinearGradient(0, quayY - 12 * s, 0, quayY + 12 * s);
  moleG.addColorStop(0, pal.mole[0]); moleG.addColorStop(0.55, pal.mole[1]); moleG.addColorStop(1, pal.mole[2]);
  f.fillStyle = moleG; f.fill();
  f.strokeStyle = isSunrise ? 'rgba(240,180,132,0.28)' : 'rgba(210,174,128,0.22)'; f.lineWidth = 0.7 * s;
  for (let x = moleL + 10 * s; x < moleR; x += 9 * s) {
    const top = x < towerX + baseW * 0.72 ? quayY - 11 * s : quayY - 2 * s;
    f.beginPath(); f.moveTo(x, top); f.lineTo(x - 3 * s, quayY + 10 * s); f.stroke();
  }
  // Tiny harbour stoa beside podium
  const stoaX = towerX + baseW * 0.78, stoaW = 54 * s, stoaH = 16 * s;
  f.fillStyle = pal.stoaBody; f.fillRect(stoaX, quayY - 2 * s - stoaH, stoaW, stoaH);
  f.beginPath(); f.moveTo(stoaX - 2 * s, quayY - 2 * s - stoaH); f.lineTo(stoaX + stoaW * 0.5, quayY - 2 * s - stoaH - 7 * s);
  f.lineTo(stoaX + stoaW + 2 * s, quayY - 2 * s - stoaH); f.closePath();
  f.fillStyle = pal.stoaRoof; f.fill(); f.strokeStyle = pal.stoaRim; f.lineWidth = 0.65 * s; f.stroke();
  for (let c = 0; c < 6; c++) { f.fillStyle = 'rgba(236,186,120,0.27)'; f.fillRect(stoaX + 5 * s + c * 8.2 * s, quayY - 2 * s - stoaH + 4 * s, 2.4 * s, 9 * s); }

  // 3. Monumental Pharos: podium, square tower + Tritons, octagon, round base, cupola, classical statue
  drawTier(f, s, towerX, podBottom, baseW * 1.24, baseW * 1.10, podH, 10, pal);
  [-0.56, 0.56].forEach((side) => {
    f.fillStyle = side < 0 ? pal.buttressL : pal.buttressR; f.fillRect(towerX + baseW * side - 12 * s, podTop - 6 * s, 24 * s, podH + 6 * s);
    f.strokeStyle = 'rgba(222,184,134,0.22)'; f.lineWidth = 0.75 * s; f.strokeRect(towerX + baseW * side - 12 * s, podTop - 6 * s, 24 * s, podH + 6 * s);
  });
  f.fillStyle = '#060504';
  f.beginPath(); f.arc(towerX - baseW * 0.22, podBottom - 20 * s, 11 * s, Math.PI, 0);
  f.lineTo(towerX - baseW * 0.22 + 11 * s, podBottom); f.lineTo(towerX - baseW * 0.22 - 11 * s, podBottom); f.closePath();
  f.fill(); f.strokeStyle = 'rgba(216,178,128,0.24)'; f.lineWidth = 0.85 * s; f.stroke();

  drawTier(f, s, towerX, podTop, baseW, baseW * 0.74, t1H, 10.5, pal);
  for (let i = 0; i < 6; i++) {
    const fl = 0.14 + i * 0.145, wy = podTop - t1H * fl, wx = towerX + (i % 2 === 0 ? -18 : 16) * s * (1 - fl * 0.25);
    f.fillStyle = '#070507'; f.fillRect(wx - 3.2 * s, wy - 9 * s, 6.4 * s, 15 * s);
  }
  const c1W = baseW * 0.86;
  f.fillStyle = pal.cornice1; f.fillRect(towerX - c1W * 0.5, t1Top - 12 * s, c1W, 13 * s);
  for (let d = -c1W * 0.46; d <= c1W * 0.46; d += 7 * s) { f.fillStyle = 'rgba(230,192,136,0.22)'; f.fillRect(towerX + d, t1Top - 1 * s, 3.5 * s, 4 * s); }
  f.strokeStyle = 'rgba(238,200,144,0.36)'; f.lineWidth = 1.1 * s;
  f.beginPath(); f.moveTo(towerX - c1W * 0.5, t1Top - 12 * s); f.lineTo(towerX + c1W * 0.5, t1Top - 12 * s); f.stroke();

  [-1, 1].forEach((side) => {
    const tx = towerX + side * (c1W * 0.46), ty = t1Top - 12 * s;
    f.fillStyle = side > 0 ? pal.tritonR : pal.tritonL; f.strokeStyle = 'rgba(232,194,138,0.32)'; f.lineWidth = 0.85 * s;
    f.fillRect(tx - 5 * s, ty - 7 * s, 10 * s, 7 * s);
    f.beginPath(); f.moveTo(tx - side * 3 * s, ty - 7 * s); f.quadraticCurveTo(tx - side * 6 * s, ty - 16 * s, tx, ty - 24 * s);
    f.lineTo(tx + side * 4 * s, ty - 28 * s); f.lineTo(tx + side * 8 * s, ty - 31 * s); f.lineTo(tx + side * 3 * s, ty - 22 * s);
    f.quadraticCurveTo(tx + side * 5 * s, ty - 14 * s, tx + side * 3 * s, ty - 7 * s); f.closePath(); f.fill(); f.stroke();
    f.beginPath(); f.arc(tx, ty - 26 * s, 2.5 * s, 0, Math.PI * 2); f.fill();
  });

  const t2BW = baseW * 0.58, t2TW = baseW * 0.49;
  drawTier(f, s, towerX, t2Bottom, t2BW, t2TW, t2H, 9, pal);
  f.strokeStyle = 'rgba(232,194,138,0.24)'; f.lineWidth = 0.9 * s;
  [-0.18, 0.18].forEach((fl) => { f.beginPath(); f.moveTo(towerX + t2BW * fl, t2Bottom); f.lineTo(towerX + t2TW * fl, t2Top); f.stroke(); });
  for (let i = 0; i < 2; i++) {
    const wy = t2Bottom - t2H * (0.34 + i * 0.36);
    f.fillStyle = '#060504'; f.beginPath(); f.arc(towerX, wy - 7 * s, 3.6 * s, Math.PI, 0);
    f.lineTo(towerX + 3.6 * s, wy + 7 * s); f.lineTo(towerX - 3.6 * s, wy + 7 * s); f.closePath(); f.fill();
  }
  const c2W = t2TW * 1.18;
  f.fillStyle = pal.cornice2; f.fillRect(towerX - c2W * 0.5, t2Top - 9 * s, c2W, 10 * s);
  f.strokeStyle = 'rgba(244,206,148,0.40)'; f.lineWidth = 1.1 * s;
  f.beginPath(); f.moveTo(towerX - c2W * 0.5, t2Top - 9 * s); f.lineTo(towerX + c2W * 0.5, t2Top - 9 * s); f.stroke();

  const cylW = baseW * 0.40;
  drawTier(f, s, towerX, t3Bottom, cylW, cylW * 0.96, t3BaseH, 7.5, pal);
  if (!isSunrise) { f.fillStyle = 'rgba(20,15,11,0.76)'; f.fillRect(towerX - colR * 0.85, colTop + 4 * s, colR * 0.34, colH - 8 * s); }
  f.fillStyle = pal.entab; f.fillRect(towerX - colR * 1.16, colTop - 8 * s, colR * 2.32, 9 * s);
  f.strokeStyle = 'rgba(240,202,146,0.34)'; f.lineWidth = 0.95 * s; f.strokeRect(towerX - colR * 1.16, colTop - 8 * s, colR * 2.32, 9 * s);

  f.beginPath(); f.moveTo(towerX - colR * 1.08, domeBaseY);
  f.quadraticCurveTo(towerX - colR * 0.86, domeTopY + 8 * s, towerX, domeTopY);
  f.quadraticCurveTo(towerX + colR * 0.86, domeTopY + 8 * s, towerX + colR * 1.08, domeBaseY); f.closePath();
  const domeG = f.createLinearGradient(towerX - colR, domeBaseY, towerX + colR, domeBaseY);
  domeG.addColorStop(0, pal.dome[0]); domeG.addColorStop(0.65, pal.dome[1]); domeG.addColorStop(1, pal.dome[2]);
  f.fillStyle = domeG; f.fill(); f.strokeStyle = pal.domeRim; f.lineWidth = 0.95 * s; f.stroke();
  [-0.55, -0.18, 0.18, 0.55].forEach((fl) => {
    f.beginPath(); f.moveTo(towerX + colR * fl, domeBaseY);
    f.quadraticCurveTo(towerX + colR * fl * 0.65, domeTopY + domeH * 0.4, towerX, domeTopY);
    f.strokeStyle = 'rgba(222,184,132,0.16)'; f.lineWidth = 0.65 * s; f.stroke();
  });

  // Classical statue of Zeus Soter / Poseidon on summit — unmistakable against both night and sunrise skies
  const pedY = domeTopY - 8 * s;
  const halo = f.createRadialGradient(towerX + 2 * s, pedY - 24 * s, 2 * s, towerX + 2 * s, pedY - 24 * s, 38 * s);
  halo.addColorStop(0, pal.statueHalo); halo.addColorStop(1, 'rgba(0,0,0,0)');
  f.fillStyle = halo; f.beginPath(); f.arc(towerX + 2 * s, pedY - 24 * s, 38 * s, 0, Math.PI * 2); f.fill();
  f.fillStyle = pal.cornice2; f.fillRect(towerX - 8 * s, pedY, 16 * s, 9 * s);
  f.strokeStyle = pal.statueLeft; f.lineWidth = 0.9 * s; f.strokeRect(towerX - 8 * s, pedY, 16 * s, 9 * s);
  f.fillStyle = pal.statueFill; f.strokeStyle = pal.statueLeft; f.lineWidth = 1.0 * s;
  f.beginPath();
  f.moveTo(towerX - 6.2 * s, pedY); f.lineTo(towerX - 6.8 * s, pedY - 19 * s); f.lineTo(towerX - 9.4 * s, pedY - 30 * s);
  f.lineTo(towerX - 3.2 * s, pedY - 35 * s); f.lineTo(towerX + 3.8 * s, pedY - 35 * s); f.lineTo(towerX + 10.2 * s, pedY - 31 * s);
  f.lineTo(towerX + 6.4 * s, pedY - 19 * s); f.lineTo(towerX + 5.8 * s, pedY); f.closePath();
  f.fill(); f.stroke();
  f.beginPath(); f.arc(towerX, pedY - 39 * s, 4.1 * s, 0, Math.PI * 2); f.fill(); f.stroke();
  f.strokeStyle = pal.statueRim; f.lineWidth = 1.25 * s;
  f.beginPath();
  f.moveTo(towerX + 3.8 * s, pedY - 35 * s); f.lineTo(towerX + 10.2 * s, pedY - 31 * s);
  f.lineTo(towerX + 6.4 * s, pedY - 19 * s); f.lineTo(towerX + 5.8 * s, pedY);
  f.moveTo(towerX + 11 * s, pedY); f.lineTo(towerX + 11 * s, pedY - statueH - 5 * s);
  f.moveTo(towerX + 7.6 * s, pedY - statueH - 1 * s); f.lineTo(towerX + 7.6 * s, pedY - statueH - 7 * s);
  f.moveTo(towerX + 14.4 * s, pedY - statueH - 1 * s); f.lineTo(towerX + 14.4 * s, pedY - statueH - 7 * s);
  f.moveTo(towerX + 7.6 * s, pedY - statueH - 1 * s); f.lineTo(towerX + 14.4 * s, pedY - statueH - 1 * s);
  f.stroke();
}

export function drawHarbourSkiff(ctx, L, { t = 0, firePower = 0.85, sunrise = false } = {}) {
  const { towerX, quayY, baseW, scale: s } = L, moleR = towerX + baseW * 1.48, armY = quayY + 24 * s;
  ctx.save();
  ctx.strokeStyle = sunrise ? '#151018' : '#140F0B'; ctx.lineWidth = 4.5 * s;
  ctx.beginPath(); ctx.moveTo(moleR + 6 * s, quayY + 10 * s); ctx.quadraticCurveTo(moleR + 50 * s, armY, moleR - 20 * s, armY + 6 * s); ctx.stroke();
  ctx.strokeStyle = sunrise ? 'rgba(246,192,138,0.44)' : `rgba(224,188,138,${(0.16 + firePower * 0.22).toFixed(2)})`; ctx.lineWidth = 0.85 * s;
  ctx.beginPath(); ctx.moveTo(moleR + 6 * s, quayY + 8 * s); ctx.quadraticCurveTo(moleR + 50 * s, armY - 2 * s, moleR - 20 * s, armY + 4 * s); ctx.stroke();
  ctx.translate(towerX + baseW * 1.18, quayY + 20 * s + (sunrise ? 0 : Math.sin(t * 1.35) * 1.2 * s));
  if (!sunrise) ctx.rotate(Math.sin(t * 1.1 + 0.8) * 0.025);
  ctx.beginPath(); ctx.moveTo(-18 * s, -2 * s); ctx.quadraticCurveTo(-12 * s, 4 * s, 12 * s, 4 * s);
  ctx.quadraticCurveTo(18 * s, 0, 20 * s, -4 * s); ctx.quadraticCurveTo(2 * s, -1 * s, -18 * s, -2 * s); ctx.closePath();
  ctx.fillStyle = sunrise ? '#140F16' : '#120D0A'; ctx.fill();
  ctx.strokeStyle = sunrise ? 'rgba(252,202,142,0.56)' : `rgba(236,202,150,${(0.32 + firePower * 0.36).toFixed(2)})`; ctx.lineWidth = 0.85 * s; ctx.stroke();
  ctx.beginPath(); ctx.moveTo(0, -1 * s); ctx.lineTo(0, -24 * s); ctx.moveTo(-11 * s, -19 * s); ctx.lineTo(13 * s, -9 * s); ctx.stroke();
  if (!sunrise) {
    const bl = ctx.createRadialGradient(-14 * s, -4 * s, 0.3, -14 * s, -4 * s, 9 * s);
    bl.addColorStop(0, 'rgba(255,246,212,0.94)'); bl.addColorStop(1, 'rgba(244,186,98,0)');
    ctx.fillStyle = bl; ctx.beginPath(); ctx.arc(-14 * s, -4 * s, 9 * s, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#FFFCE8'; ctx.beginPath(); ctx.arc(-14 * s, -4 * s, 1.25 * s, 0, Math.PI * 2); ctx.fill();
  }
  ctx.restore();
}

/** Mounts the live Pharos scene inside `canvas`. */
export function createPharosScene(canvas, opts = {}) {
  const ctx = canvas.getContext('2d', { alpha: false });
  const beamTex = buildBeamTexture();
  let reduced = Boolean(opts.reducedMotion), L = null, layers = null, dpr = 1, quality = 1.0, slowFrames = 0;

  const rngE = mulberry32(8831);
  const embers = Array.from({ length: 42 }, () => ({
    age: rngE(), life: 2.6 + rngE() * 4.4, size: 0.55 + Math.pow(rngE(), 1.8) * 2.1,
    vx: 16 + rngE() * 26, vy: 14 + rngE() * 24, phase: rngE() * 6.283, curl: 0.6 + rngE() * 1.4, bright: 0.5 + rngE() * 0.5,
  }));
  const rngM = mulberry32(9917);
  const motes = Array.from({ length: 110 }, () => ({
    dist: 0.06 + Math.pow(rngM(), 0.78) * 0.86, angFrac: rngM() * 2 - 1,
    size: 0.5 + rngM() * 1.35, speed: 0.008 + rngM() * 0.016, drift: rngM() * 6.283, bright: 0.35 + rngM() * 0.65,
  }));
  const rngW = mulberry32(31415), MAX_ROWS = 120;
  const waterRows = Array.from({ length: MAX_ROWS }, (_, i) => ({
    jitterT: (rngW() - 0.5) * 0.0045, p1: rngW() * 6.283, p2: rngW() * 6.283, p3: rngW() * 6.283,
    k1: 0.82 + rngW() * 0.36, k2: 0.78 + rngW() * 0.44, seedX: rngW() * 200, speed: 0.25 + (i / MAX_ROWS) * 0.55,
  }));

  function resize() {
    const rect = canvas.getBoundingClientRect();
    const cssW = Math.max(320, Math.round(rect.width || window.innerWidth));
    const cssH = Math.max(240, Math.round(rect.height || window.innerHeight));
    dpr = Math.min(window.devicePixelRatio || 1, MAX_DPR);
    canvas.width = Math.round(cssW * dpr); canvas.height = Math.round(cssH * dpr);
    L = layoutOf(cssW, cssH); layers = buildStaticLayers(L);
  }

  function drawOrganicWater(t, firePower, beamFootX, beamFootW, beamFootPower, forwardSweep) {
    const { W, H, horizonY, towerX } = L, seaH = H - horizonY;
    ctx.save();
    const wg = ctx.createLinearGradient(0, horizonY, 0, H);
    wg.addColorStop(0, '#0C0907'); wg.addColorStop(0.30, '#070606'); wg.addColorStop(1, '#030303');
    ctx.fillStyle = wg; ctx.fillRect(0, horizonY, W, seaH);
    ctx.strokeStyle = `rgba(214,180,130,${(0.16 + firePower * 0.13).toFixed(3)})`; ctx.lineWidth = 0.85;
    ctx.beginPath(); ctx.moveTo(0, horizonY + 0.5); ctx.lineTo(W, horizonY + 0.5); ctx.stroke();

    const rowCount = Math.round(clamp((seaH / 2.6) * quality, 52, MAX_ROWS)), xStep = quality < 0.8 ? 22 : 16;
    const swellY = (x, yBase, tp, rw) => {
      const amp = mix(0.45, 5.2, tp), drift = t * rw.speed, wx = x * mix(0.014, 0.0044, tp);
      const warp = (vnoise(wx * 1.3 + drift * 0.14, rw.p1) - 0.5) * 1.9;
      return yBase + (Math.sin(wx * rw.k1 + warp + drift * 0.48 + rw.p1) + Math.sin(wx * 2.17 * rw.k2 - drift * 0.31 + rw.p2) * 0.42 + Math.cos(wx * 0.53 + drift * 0.19 + rw.p3) * 0.35) * 0.58 * amp;
    };
    const lightAt = (xm, tRow, tp) => {
      // Narrow broken reflection column straight under the lantern's fire
      const fd = Math.abs(xm - towerX) / mix(14, 58, Math.pow(tRow, 1.12));
      let lit = Math.exp(-fd * fd * 1.85) * firePower * 1.18;
      if (beamFootX != null && beamFootPower > 0.02) {
        const bd = (xm - beamFootX) / (beamFootW * mix(0.68, 1.65, tp));
        lit += Math.exp(-bd * bd * 1.05) * beamFootPower * (0.58 + 0.52 * (1 - tp * 0.25));
      }
      if (forwardSweep > 0.02) {
        const pd = (xm - mix(towerX + W * 0.16, W * 0.56, Math.pow(tRow, 0.72))) / mix(64, W * 0.42, Math.pow(tRow, 0.85));
        lit += Math.exp(-pd * pd * 1.08) * forwardSweep * (0.68 + 0.72 * Math.pow(tRow, 0.42));
      }
      return clamp(lit, 0, 1.65);
    };

    for (let i = 1; i <= rowCount; i++) {
      const rw = waterRows[i - 1], tRow = clamp(i / rowCount + rw.jitterT, 0.002, 1);
      const tp = Math.pow(tRow, 2.02), yBase = horizonY + tp * seaH;
      // Outside the light: whisper-quiet dark water swells (almost nothing beside the lit patches)
      ctx.strokeStyle = `rgba(112,98,84,${mix(0.055, 0.12, tp).toFixed(3)})`; ctx.lineWidth = mix(0.4, 1.0, tp);
      ctx.beginPath();
      let pen = false;
      for (let x = 0; x <= W; x += xStep) {
        if (vnoise(x * 0.005 + rw.seedX, i * 0.57 + t * 0.04) < 0.36) { pen = false; continue; }
        const y = swellY(x, yBase, tp, rw);
        if (!pen) { ctx.moveTo(x, y); pen = true; } else ctx.lineTo(x, y);
      }
      ctx.stroke();

      // Long broken glitter in drifting patches where the light falls (fanning toward viewer + fire column under tower)
      let x = -((rw.seedX * 2.1) % 140), segIdx = 0;
      while (x < W) {
        const shape = hash2(segIdx * 3.7 + rw.seedX, i * 4.1);
        const seg = shape > 0.54
          ? mix(40, 185, tp) * (0.65 + hash2(i * 1.9, segIdx * 2.9) * 0.75)
          : mix(10, 46, tp) * (0.55 + hash2(segIdx * 2.3, i * 3.3) * 0.85);
        const xm = x + seg * 0.5;
        const lit = lightAt(xm, tRow, tp);
        if (lit > 0.12) {
          const patch = fbm(xm * 0.0028 - t * 0.055, tp * 4.2 + 1.3);
          const ripple = vnoise(xm * 0.0075 - t * 0.16 * rw.speed, i * 0.52 + rw.p2);
          const pMask = smoothstep(0.28, 0.68, patch + lit * 0.14);
          const rMask = smoothstep(0.22, 0.68, ripple + lit * 0.12);
          let gAmt = clamp((lit - 0.08) * 1.32 * pMask * rMask, 0, 1);
          if (gAmt > 0.01) {
            if (station === 1 && W > 760) {
              // Paper is opaque: keep sea glitter clear of the open book's footprint (even during fade-in),
              // leaving only a soft warm reflection below the book's lower edge.
              const bookL = W * 0.34, bookR = W * 0.96, bookBot = H * 0.875;
              if (xm > bookL && xm < bookR && yBase < bookBot) gAmt = 0;
            }
            if (station > 0 && gAmt > 0.01) {
              const cueX = W * (W <= 760 ? 0.50 : 0.58), cueY = H - (W <= 760 ? 70 : clamp(H * 0.046, 28, 58) + 16);
              const cd = Math.hypot((xm - cueX) / (W <= 760 ? 175 : 250), (yBase - cueY) / 50);
              gAmt *= smoothstep(0.50, 1.55, cd);
            }
            // Quiet the specular water under bottom-right Skip / Leave so they stay crisp at every second.
            const navX = W - Math.max(82, W * 0.055), navY = H - Math.max(34, H * 0.036);
            const nd = Math.hypot((xm - navX) / 140, (yBase - navY) / 48);
            gAmt *= smoothstep(0.45, 1.45, nd);
          }
          if (gAmt > 0.04) {
            const r = Math.round(mix(196, 255, gAmt)), g = Math.round(mix(132, 242, gAmt)), b = Math.round(mix(66, 200, gAmt));
            const a = clamp(0.16 + gAmt * 0.82, 0.14, 0.96).toFixed(3);
            const gx = ctx.createLinearGradient(x, 0, x + seg, 0);
            gx.addColorStop(0, `rgba(${r},${g},${b},0)`); gx.addColorStop(0.20, `rgba(${r},${g},${b},${a})`);
            gx.addColorStop(0.80, `rgba(${r},${g},${b},${a})`); gx.addColorStop(1, `rgba(${r},${g},${b},0)`);
            ctx.strokeStyle = gx; ctx.lineWidth = mix(0.75, 2.65, tp) * (0.68 + gAmt * 0.62);
            ctx.beginPath();
            const steps = seg > 70 ? 4 : 2;
            for (let k = 0; k <= steps; k++) {
              const px = x + (seg * k) / steps;
              const py = swellY(px, yBase, tp, rw);
              if (k === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
            }
            ctx.stroke();
          }
        }
        x += seg + mix(10, 56, tp) * (0.30 + hash2(i * 5.3, segIdx * 2.7) * 1.05);
        segIdx++;
      }
    }
    ctx.restore();
  }

  const drawHarbourBoat = (t, firePower) => drawHarbourSkiff(ctx, L, { t, firePower, sunrise: false });

  function drawFireAndFlicker(t, firePower, drawBeamFn) {
    const { scale: s, towerX, fireX, fireY, colTop, colH, colR, t3PlinthTop, domeBaseY, domeTopY, t1H, podTop, t2Top, t2Bottom, t2H, baseW } = L;
    const flicker = firePower < 0.22
      ? 0.92 + 0.08 * Math.sin(t * 4.7)
      : 0.86 + 0.07 * Math.sin(t * 5.13 + 0.4) + 0.05 * Math.sin(t * 8.41 + 1.9) + 0.04 * (vnoise(t * 3.1, 1.7) - 0.5);
    const live = clamp(firePower * flicker, 0, 1.15);
    ctx.save();

    if (live > 0.04) {
      ctx.globalCompositeOperation = 'screen';
      const glowR = (90 + 220 * firePower) * s;
      const sg = ctx.createRadialGradient(fireX, fireY - 16 * s, 4 * s, fireX, fireY - 16 * s, glowR);
      sg.addColorStop(0, `rgba(255,224,152,${(0.34 * live).toFixed(3)})`); sg.addColorStop(0.26, `rgba(232,134,48,${(0.20 * live).toFixed(3)})`);
      sg.addColorStop(0.62, `rgba(148,68,24,${(0.07 * live).toFixed(3)})`); sg.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = sg; ctx.beginPath(); ctx.arc(fireX, fireY - 16 * s, glowR, 0, Math.PI * 2); ctx.fill();

      const sw = ctx.createLinearGradient(towerX - baseW * 0.1, t2Top, towerX + baseW * 0.55, podTop);
      sw.addColorStop(0, `rgba(246,174,82,${(0.24 * live).toFixed(3)})`); sw.addColorStop(0.45, `rgba(218,128,52,${(0.12 * live).toFixed(3)})`); sw.addColorStop(1, 'rgba(180,92,34,0)');
      ctx.fillStyle = sw;
      ctx.beginPath(); ctx.moveTo(towerX, t2Top); ctx.lineTo(towerX + baseW * 0.25, t2Top); ctx.lineTo(towerX + baseW * 0.50, podTop); ctx.lineTo(towerX + baseW * 0.06, podTop); ctx.closePath(); ctx.fill();

      const ud = ctx.createRadialGradient(fireX, domeBaseY + 2 * s, 2 * s, fireX, domeBaseY + 2 * s, colR * 1.45);
      ud.addColorStop(0, `rgba(255,206,118,${(0.55 * live).toFixed(3)})`); ud.addColorStop(1, 'rgba(220,120,42,0)');
      ctx.fillStyle = ud; ctx.beginPath(); ctx.ellipse(fireX, domeBaseY + 2 * s, colR * 1.25, 11 * s, 0, 0, Math.PI * 2); ctx.fill();

      for (let i = 0; i < 6; i++) {
        const fl = 0.14 + i * 0.145, wy = podTop - t1H * fl, wx = towerX + (i % 2 === 0 ? -18 : 16) * s * (1 - fl * 0.25);
        ctx.fillStyle = `rgba(246,176,84,${(0.18 + 0.34 * live).toFixed(2)})`; ctx.fillRect(wx - 1.3 * s, wy - 6 * s, 2.6 * s, 9 * s);
      }
      for (let i = 0; i < 2; i++) {
        ctx.fillStyle = `rgba(250,188,96,${(0.22 + 0.42 * live).toFixed(2)})`; ctx.fillRect(towerX - 1.5 * s, t2Top + t2H * (0.30 + i * 0.36) - 5 * s, 3 * s, 9 * s);
      }
    }

    ctx.globalCompositeOperation = 'source-over';
    ctx.fillStyle = '#18110C';
    ctx.beginPath(); ctx.moveTo(fireX - 16.5 * s, fireY + 2 * s); ctx.lineTo(fireX + 16.5 * s, fireY + 2 * s);
    ctx.lineTo(fireX + 10.8 * s, fireY + 12 * s); ctx.lineTo(fireX - 10.8 * s, fireY + 12 * s); ctx.closePath();
    ctx.fill(); ctx.strokeStyle = `rgba(238,178,96,${(0.24 + live * 0.42).toFixed(2)})`; ctx.lineWidth = 0.85 * s; ctx.stroke();

    // Soft-bodied non-repeating fire: orange veil, yellow veil, white heart
    ctx.globalCompositeOperation = 'screen';
    const wind = 0.38 + 0.14 * Math.sin(t * 1.17) + 0.08 * Math.sin(t * 2.71);
    const fs = mix(0.28, 1.0, smoothstep(0.05, 0.95, firePower));
    const puff = (px, py, rx, ry, r, g, b, a) => {
      ctx.save(); ctx.translate(px, py); ctx.scale(1, ry / Math.max(0.5, rx));
      const pg = ctx.createRadialGradient(0, 0, 0, 0, 0, rx);
      pg.addColorStop(0, `rgba(${r},${g},${b},${a.toFixed(3)})`); pg.addColorStop(0.52, `rgba(${r},${g},${b},${(a * 0.48).toFixed(3)})`); pg.addColorStop(1, `rgba(${r},${g},${b},0)`);
      ctx.fillStyle = pg; ctx.beginPath(); ctx.arc(0, 0, rx, 0, Math.PI * 2); ctx.fill(); ctx.restore();
    };
    for (let i = 0; i < (firePower < 0.25 ? 3 : 8); i++) {
      const cy = (t * (0.95 + i * 0.11) + i * 0.371) % 1;
      const sway = Math.sin(t * (2.1 + i * 0.63) + i * 2.1) * (5 + cy * 11) * s * fs;
      puff(fireX + sway + cy * wind * 20 * s * fs, fireY - (4 + cy * 48 * fs) * s, (15 - cy * 7) * s * fs, (19 + cy * 12) * s * fs, 226, 86, 22, Math.sin(cy * Math.PI) * (0.48 + 0.16 * live));
    }
    for (let i = 0; i < (firePower < 0.25 ? 2 : 7); i++) {
      const cy = (t * (1.28 + i * 0.13) + i * 0.527 + 0.15) % 1;
      const sway = Math.sin(t * (2.9 + i * 0.71) + i * 1.4) * (3.5 + cy * 7.5) * s * fs;
      puff(fireX + sway + cy * wind * 12 * s * fs, fireY - (3 + cy * 36 * fs) * s, (11.5 - cy * 5.2) * s * fs, (15 + cy * 9) * s * fs, 255, 198, 72, Math.sin(cy * Math.PI) * (0.64 + 0.14 * live));
    }
    for (let i = 0; i < 3; i++) {
      puff(fireX + Math.sin(t * (3.7 + i * 1.1) + i * 2.3) * 2.2 * s * fs, fireY - (7 + i * 4) * s * fs + Math.cos(t * (4.1 + i * 0.9) + i) * 2.4 * s * fs, (8.5 - i * 1.6) * s * fs, (11.5 - i * 1.4) * s * fs, 255, 252, 236, 0.82 - i * 0.14);
    }

    // Beam originates INSIDE the lantern right at the fire heart, BEFORE foreground columns so it passes between them!
    if (drawBeamFn) drawBeamFn();

    // Repaint lantern plinth & cornice stone from layers.fg over the beam so light never spills onto masonry below the rightmost column
    ctx.globalCompositeOperation = 'source-over';
    if (layers?.fg) {
      const mx = Math.max(0, Math.floor((towerX - baseW * 0.5) * dpr));
      const mw = Math.min(layers.fg.width - mx, Math.ceil(baseW * dpr));
      const py = Math.max(0, Math.floor(t3PlinthTop * dpr));
      const ph = Math.min(layers.fg.height - py, Math.ceil((t2Bottom - t3PlinthTop) * dpr));
      if (mw > 0 && ph > 0) ctx.drawImage(layers.fg, mx, py, mw, ph, mx / dpr, py / dpr, mw / dpr, ph / dpr);
      const cyTop = Math.max(0, Math.floor((domeTopY - 4 * s) * dpr));
      const chTop = Math.min(layers.fg.height - cyTop, Math.ceil((colTop + 2 * s - (domeTopY - 4 * s)) * dpr));
      if (mw > 0 && chTop > 0) ctx.drawImage(layers.fg, mx, cyTop, mw, chTop, mx / dpr, cyTop / dpr, mw / dpr, chTop / dpr);
    }

    // Foreground peristyle columns silhouetted in front of the fire & emerging beam (with live flickering fire rims)
    [-0.96, -0.66, -0.26, 0.26, 0.66, 0.96].forEach((fl, idx) => {
      const cx = towerX + colR * fl, cw = (idx === 0 || idx === 5 ? 5.2 : 4.2) * s;
      ctx.fillStyle = idx === 0 || idx === 5 ? '#150F0B' : 'rgba(20,14,10,0.84)';
      ctx.fillRect(cx - cw * 0.5, colTop + 5 * s, cw, colH - 9 * s);
      ctx.fillStyle = `rgba(255,218,138,${(0.22 + live * 0.68).toFixed(2)})`;
      ctx.fillRect(cx + (fl < 0 ? cw * 0.22 : -cw * 0.52), colTop + 6 * s, 1.4 * s, colH - 11 * s);
      ctx.fillStyle = '#261C14';
      ctx.fillRect(cx - cw * 0.82, colTop + 1 * s, cw * 1.64, 4.5 * s);
      ctx.fillRect(cx - cw * 0.80, t3PlinthTop - 4.5 * s, cw * 1.60, 4.5 * s);
    });

    // Slow wind-borne embers of varied sizes, some going out
    ctx.globalCompositeOperation = 'screen';
    const emberLimit = Math.round(embers.length * quality * (firePower < 0.25 ? 0.22 : 1));
    for (let i = 0; i < emberLimit; i++) {
      const e = embers[i], u = ((t / e.life) + e.age) % 1;
      const ex = fireX + (e.vx * u * e.life * 0.85 + Math.sin(u * 5.2 + e.phase) * 9 * e.curl) * s;
      const ey = fireY - (12 + e.vy * u * e.life * 0.85 + Math.cos(u * 4.1 + e.phase) * 5) * s;
      const a = smoothstep(0, 0.12, u) * Math.pow(1 - u, 1.55) * (0.62 + 0.38 * Math.sin(t * 3.4 + e.phase * 3)) * e.bright * (0.35 + 0.65 * firePower);
      if (a < 0.03) continue;
      const r = e.size * s * (0.65 + 0.35 * (1 - u)), eg = ctx.createRadialGradient(ex, ey, 0, ex, ey, r * 3.4);
      eg.addColorStop(0, `rgba(255,244,206,${a.toFixed(3)})`); eg.addColorStop(0.42, `rgba(244,152,56,${(a * 0.55).toFixed(3)})`); eg.addColorStop(1, 'rgba(200,82,24,0)');
      ctx.fillStyle = eg; ctx.beginPath(); ctx.arc(ex, ey, r * 3.4, 0, Math.PI * 2); ctx.fill();
    }
    if (firePower > 0.3) {
      ctx.globalCompositeOperation = 'source-over';
      for (let i = 0; i < 6; i++) {
        const u = ((t * 0.09) + i / 6) % 1, sr = (20 + u * 54) * s;
        const sx = fireX + (18 + u * 165 + Math.sin(u * 4.5 + i) * 14) * s, sy = domeTopY - (10 + u * 95) * s;
        const sg = ctx.createRadialGradient(sx, sy, 2, sx, sy, sr);
        sg.addColorStop(0, `rgba(42,32,26,${(0.16 * (1 - u) * firePower).toFixed(3)})`); sg.addColorStop(1, 'rgba(12,10,8,0)');
        ctx.fillStyle = sg; ctx.beginPath(); ctx.arc(sx, sy, sr, 0, Math.PI * 2); ctx.fill();
      }
    }
    ctx.restore();
  }

  function drawBeamAndDust(t, angleRad, length, spreadScale, alpha) {
    if (alpha < 0.01) return;
    const { beamOriginX: lx, beamOriginY: ly } = L;
    ctx.save();
    ctx.globalCompositeOperation = 'screen'; ctx.globalAlpha = clamp(alpha, 0, 1);
    ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
    ctx.translate(lx, ly); ctx.rotate(angleRad);
    const drawH = length * 0.56 * spreadScale;
    ctx.drawImage(beamTex, -length * (16 / 384), -drawH * 0.5, length, drawH);
    const halfSpread = Math.atan2(drawH * 0.45, length), count = Math.round(motes.length * quality);
    for (let i = 0; i < count; i++) {
      const m = motes[i], dist = ((m.dist + t * m.speed) % 0.92) * length;
      const aOff = m.angFrac * halfSpread * 0.82 + Math.sin(t * 0.35 + m.drift) * 0.015;
      const ma = Math.pow(Math.cos(clamp(Math.abs(m.angFrac), 0, 1) * Math.PI * 0.5), 2) * smoothstep(24, 90, dist) * Math.exp(-dist / (length * 0.58)) * m.bright * 0.65;
      if (ma < 0.03) continue;
      ctx.fillStyle = `rgba(255,246,218,${ma.toFixed(3)})`;
      ctx.beginPath(); ctx.arc(Math.cos(aOff) * dist, Math.sin(aOff) * dist, m.size, 0, Math.PI * 2); ctx.fill();
    }
    ctx.restore();
  }

  // Station lighting targets: 0 = arrival, 1 = open book (warm thin beam, never grey haze), 2 = sky stars (aims at Moby-Dick), 3 = writing sheet
  const STATION_TARGETS = [
    null,
    { angle: 0.25, lenMul: 1.08, spread: 1.18, beamA: 0.78, waterA: 0.42 },
    { angle: 0.09, lenMul: 1.24, spread: 1.22, beamA: 0.82, waterA: 0.34 },
    { angle: 0.31, lenMul: 1.22, spread: 1.42, beamA: 0.82, waterA: 0.44 },
  ];
  let station = 0, curPose = { angle: 0.46, lenMul: 1.18, spread: 1.38, beamA: 0.98, waterA: 1.0 };

  function renderAt(t) {
    if (!L || !layers) resize();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const tgt = STATION_TARGETS[station];
    const firePower = tgt ? 1.0 : mix(0.24, 1.0, smoothstep(0.35, 2.0, t));
    const beamAlpha = tgt ? tgt.beamA : smoothstep(0.85, 2.8, t), sweep = smoothstep(2.4, 5.4, t);
    const arrivalPose = { angle: mix(0.28, 0.46, sweep), lenMul: mix(0.92, 1.18, sweep), spread: mix(1.0, 1.38, sweep), beamA: beamAlpha * 0.98, waterA: 1.0 };
    if (!tgt) {
      // Arrival follows the exact deterministic ignition curve with zero initial beam flash.
      Object.assign(curPose, arrivalPose);
    } else {
      const k = reduced || !running ? 1 : 0.08;
      curPose.angle = mix(curPose.angle, tgt.angle, k);
      curPose.lenMul = mix(curPose.lenMul, tgt.lenMul, k);
      curPose.spread = mix(curPose.spread, tgt.spread, k);
      curPose.beamA = mix(curPose.beamA, tgt.beamA, k);
      curPose.waterA = mix(curPose.waterA, tgt.waterA, k);
    }
    ctx.drawImage(layers.sky, 0, 0, L.W, L.H);
    const wPower = (tgt ? 0.85 : beamAlpha * 0.92) * curPose.waterA;
    const fSweep = (tgt ? 0.65 : smoothstep(2.6, 5.4, t) * 1.08) * curPose.waterA;
    drawOrganicWater(t, firePower, L.W * mix(0.74, 0.58, tgt ? 1 : sweep), L.W * mix(0.24, 0.36, tgt ? 1 : sweep), wPower, fSweep);
    ctx.drawImage(layers.fg, 0, 0, L.W, L.H);
    drawHarbourBoat(t, firePower);
    drawFireAndFlicker(t, firePower, () => {
      drawBeamAndDust(t, curPose.angle, L.W * curPose.lenMul, curPose.spread, curPose.beamA);
    });
    return { nameAlpha: tgt ? 0 : smoothstep(3.6, 5.4, t), ready: t >= 5.2 };
  }

  let raf = 0, running = false, paused = false, startMs = 0, elapsed = 0, lastFrameMs = 0;
  const onTick = opts.onTick || null;
  function frame(now) {
    if (!running) return;
    if (lastFrameMs) {
      if (now - lastFrameMs > 24) { if (++slowFrames >= 6 && quality > 0.55) { quality = Math.max(0.55, quality - 0.15); slowFrames = 0; } }
      else slowFrames = Math.max(0, slowFrames - 1);
    }
    lastFrameMs = now; elapsed = (now - startMs) / 1000;
    const info = renderAt(elapsed); if (onTick) onTick(elapsed, info);
    raf = requestAnimationFrame(frame);
  }
  function start(fromSec = 0) {
    paused = false; elapsed = fromSec;
    if (reduced) { const info = renderAt(elapsed); if (onTick) onTick(elapsed, info); return; }
    running = true; lastFrameMs = 0; startMs = performance.now() - elapsed * 1000;
    raf = requestAnimationFrame(frame);
  }
  const stopLoop = () => { running = false; if (raf) { cancelAnimationFrame(raf); raf = 0; } };
  const pause = () => { paused = true; stopLoop(); };
  const resume = () => { if (!reduced && !running) start(elapsed); };
  const onVis = () => { if (document.hidden) stopLoop(); else if (!paused) resume(); };
  const onResize = () => { resize(); if (!running) { const info = renderAt(elapsed); if (onTick) onTick(elapsed, info); } };
  document.addEventListener('visibilitychange', onVis);
  window.addEventListener('resize', onResize);
  resize();

  return {
    start,
    renderAt: (t) => { elapsed = t; const info = renderAt(t); if (onTick) onTick(t, info); return info; },
    setStation: (idx) => {
      station = idx || 0;
      if (STATION_TARGETS[station] && (reduced || !running)) Object.assign(curPose, STATION_TARGETS[station]);
      if (!running) { const info = renderAt(Math.max(elapsed, 9.5)); if (onTick) onTick(elapsed, info); }
    },
    pause,
    resume,
    setReduced: (v) => { reduced = Boolean(v); if (reduced) pause(); },
    destroy() { pause(); document.removeEventListener('visibilitychange', onVis); window.removeEventListener('resize', onResize); layers = null; },
  };
}
