// The Pharos of Alexandria — live procedural copperplate sea, stone causeway,
// monumental 3/4-height tower, soft living non-repeating fire, slow wind-borne embers,
// and one stripe-free body of light with dust. Runs at 60 fps on ordinary laptops
// (dpr <= 1.5, cached backdrop & beam textures, adaptive step-down, pauses when hidden,
// crisp still frames under prefers-reduced-motion).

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

function hash2(x, y) {
  const n = Math.sin(x * 127.1 + y * 311.7) * 43758.5453123;
  return n - Math.floor(n);
}

function vnoise(x, y) {
  const ix = Math.floor(x), iy = Math.floor(y);
  const fx = x - ix, fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const a = hash2(ix, iy), b = hash2(ix + 1, iy);
  const c = hash2(ix, iy + 1), d = hash2(ix + 1, iy + 1);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}

function fbm(x, y) {
  return (
    0.52 * vnoise(x, y) +
    0.26 * vnoise(x * 2.03 + 11.4, y * 2.03 - 7.1) +
    0.14 * vnoise(x * 4.11 - 5.2, y * 4.11 + 19.3)
  );
}

const mix = (a, b, t) => a + (b - a) * t;
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const smoothstep = (e0, e1, x) => {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
};

// Precompute ONE mathematically stripe-free silky beam texture (origin at left-center).
// Drawn once at startup and transform-blitted each frame (< 0.3 ms).
function buildBeamTexture() {
  const tw = 384, th = 216;
  const off = document.createElement('canvas');
  off.width = tw;
  off.height = th;
  const o = off.getContext('2d');
  const img = o.createImageData(tw, th);
  const data = img.data;
  const ox = 4, oy = th * 0.5;
  const maxR = tw - 8;
  const halfAng = Math.atan2(th * 0.48, maxR);
  const invHalf = 1 / halfAng;

  for (let py = 0; py < th; py++) {
    const dy = py + 0.5 - oy;
    for (let px = 0; px < tw; px++) {
      const dx = px + 0.5 - ox;
      if (dx <= 1) continue;
      const dist = Math.hypot(dx, dy);
      if (dist >= maxR) continue;
      const ang = Math.abs(Math.atan2(dy, dx));
      if (ang >= halfAng) continue;
      const u = ang * invHalf;
      const cone = Math.pow(Math.cos(u * Math.PI * 0.5), 2.65);
      const rad = smoothstep(2, 24, dist) * Math.exp(-dist / (maxR * 0.52)) * smoothstep(maxR, maxR * 0.58, dist);
      // Gentle low-frequency sea mist (never stripes)
      const mist = 0.87 + 0.13 * vnoise(px * 0.025 + 3.7, py * 0.025 - 1.9);
      const L = clamp(cone * rad * mist * 1.18, 0, 1);
      if (L < 0.002) continue;
      const hot = clamp(L * 1.35 * (1 - dist / (maxR * 0.72)), 0, 1);
      const idx = (py * tw + px) * 4;
      data[idx] = Math.round(mix(244, 255, hot));
      data[idx + 1] = Math.round(mix(190, 246, hot));
      data[idx + 2] = Math.round(mix(114, 224, hot));
      data[idx + 3] = Math.round(L * 255);
    }
  }
  o.putImageData(img, 0, 0);
  return off;
}

// Compute monument geometry responsive to desktop (1920x1080, 1280x800) and phone viewports.
function layoutOf(W, H) {
  const narrow = W < 640;
  const horizonY = Math.round(H * (narrow ? 0.68 : 0.725));
  // Monumental tower stands ~3/4 of the window height!
  const desiredH = H * (narrow ? 0.56 : 0.735);
  const scale = desiredH / 788;
  const towerX = Math.round(W * (narrow ? 0.30 : 0.255));
  const quayY = horizonY + 14 * scale;
  const baseW = 186 * scale;
  const podH = 56 * scale;
  const t1H = 342 * scale;
  const t2H = 166 * scale;
  const t3BaseH = 26 * scale;
  const colH = 74 * scale;
  const domeH = 38 * scale;
  const statueH = 44 * scale;

  const podBottom = quayY - 4 * scale;
  const podTop = podBottom - podH;
  const t1Top = podTop - t1H;
  const t2Bottom = t1Top - 12 * scale;
  const t2Top = t2Bottom - t2H;
  const t3Bottom = t2Top - 9 * scale;
  const t3PlinthTop = t3Bottom - t3BaseH;
  const colTop = t3PlinthTop - colH;
  const colR = baseW * 0.40 * 0.45;
  const domeBaseY = colTop - 8 * scale;
  const domeTopY = domeBaseY - domeH;
  const fireX = towerX;
  const fireY = t3PlinthTop - 10 * scale;

  return {
    W, H, narrow, horizonY, scale, towerX, quayY, baseW,
    podH, t1H, t2H, t3BaseH, colH, domeH, statueH,
    podBottom, podTop, t1Top, t2Bottom, t2Top, t3Bottom, t3PlinthTop,
    colTop, colR, domeBaseY, domeTopY, fireX, fireY,
    beamOriginX: fireX + colR * 0.12,
    beamOriginY: fireY - 22 * scale,
  };
}

// Render static night sky, stone causeway, harbour, smallest boat, and monumental Pharos masonry
// onto an offscreen canvas (rebuilt only on resize).
function buildStaticBackdrop(L) {
  const { W, H, horizonY, scale: s, towerX, quayY, baseW, podH, t1H, t2H, t3BaseH, colH, domeH, statueH,
    podBottom, podTop, t1Top, t2Bottom, t2Top, t3Bottom, t3PlinthTop, colTop, colR, domeBaseY, domeTopY } = L;
  const off = document.createElement('canvas');
  off.width = W;
  off.height = H;
  const ctx = off.getContext('2d');
  const rng = mulberry32(417);

  // 1. Night sky gradient (full bleed to window edge — no border!)
  const skyGrad = ctx.createLinearGradient(0, 0, 0, horizonY);
  skyGrad.addColorStop(0, '#040404');
  skyGrad.addColorStop(0.55, '#090707');
  skyGrad.addColorStop(0.86, '#110D0A');
  skyGrad.addColorStop(1, '#18120C');
  ctx.fillStyle = skyGrad;
  ctx.fillRect(0, 0, W, horizonY + 2);

  // Staggered copperplate horizontal sky lines
  let y = 6, row = 0;
  while (y < horizonY - 2) {
    const t = y / horizonY;
    const step = mix(3.4, 6.6, Math.pow(t, 1.25));
    const baseA = mix(0.082, 0.040, t);
    ctx.lineWidth = mix(0.62, 0.42, t);
    let x = -((row * 73.7) % 140);
    while (x < W) {
      const len = 76 + hash2(x * 0.017, row * 1.13) * 140;
      const n = fbm((x + len * 0.5) * 0.0022, y * 0.0055);
      const a = baseA * (0.45 + 0.8 * smoothstep(0.28, 0.72, n));
      if (a > 0.01) {
        ctx.strokeStyle = `rgba(126,110,94,${a.toFixed(3)})`;
        ctx.beginPath();
        ctx.moveTo(Math.max(0, x), y);
        ctx.lineTo(Math.min(W, x + len - 2.5), y);
        ctx.stroke();
      }
      x += len + 2 + hash2(row, x * 0.03) * 5;
    }
    y += step;
    row++;
  }

  // Quiet drypoint stars
  const starCount = Math.round(clamp((W * H) / 15000, 60, 145));
  for (let i = 0; i < starCount; i++) {
    const sx = 12 + rng() * (W - 24);
    const sy = 14 + Math.pow(rng(), 1.32) * (horizonY * 0.80);
    const mag = rng();
    const alpha = (0.16 + mag * 0.42) * (1 - (sy / horizonY) * 0.52);
    const rad = mag > 0.91 ? 1.35 : mag > 0.65 ? 0.9 : 0.55;
    ctx.fillStyle = `rgba(240, 226, 200, ${alpha.toFixed(3)})`;
    ctx.beginPath();
    ctx.arc(sx, sy, rad, 0, Math.PI * 2);
    ctx.fill();
    if (mag > 0.93) {
      ctx.strokeStyle = `rgba(240, 226, 200, ${(alpha * 0.46).toFixed(3)})`;
      ctx.lineWidth = 0.55;
      ctx.beginPath();
      ctx.moveTo(sx - 4.5, sy); ctx.lineTo(sx + 4.5, sy);
      ctx.moveTo(sx, sy - 4.5); ctx.lineTo(sx, sy + 4.5);
      ctx.stroke();
    }
  }

  // 2. SOLID STONE CAUSEWAY (HEPTASTADION) EMERGING OUT OF THE DARK!
  // Solid dressed stone spandrel wall, battered cutwater piers, recessed barrel-vault soffits,
  // emerging gradually from darkness on the far left into warm masonry toward the Pharos.
  const cwEnd = towerX - baseW * 0.56;
  if (cwEnd > 24) {
    const deckY = quayY - 30 * s;
    const archCount = Math.max(3, Math.round(cwEnd / (68 * s)));
    const span = cwEnd / archCount;
    const pierW = span * 0.28;
    const archR = (span - pierW) * 0.5;
    const springY = quayY - 5 * s;

    // Dark recessed barrel-vault underside shadows behind the stone arches
    for (let k = 0; k < archCount; k++) {
      const mid = (k + 0.5) * span;
      ctx.fillStyle = '#040303';
      ctx.beginPath();
      ctx.arc(mid, springY, archR, Math.PI, 0);
      ctx.lineTo(mid + archR, quayY + 8 * s);
      ctx.lineTo(mid - archR, quayY + 8 * s);
      ctx.closePath();
      ctx.fill();
    }

    // Solid stone bridge masonry body (deck + spandrels + thick battered piers)
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(0, deckY);
    ctx.lineTo(cwEnd + 14 * s, deckY);
    ctx.lineTo(cwEnd + 14 * s, quayY + 9 * s);
    for (let k = archCount - 1; k >= 0; k--) {
      const mid = (k + 0.5) * span;
      const axR = mid + archR;
      const axL = mid - archR;
      ctx.lineTo(axR + 3 * s, quayY + 9 * s);
      ctx.lineTo(axR, springY);
      ctx.arc(mid, springY, archR, 0, Math.PI, true);
      ctx.lineTo(axL - 3 * s, quayY + 9 * s);
    }
    ctx.lineTo(0, quayY + 9 * s);
    ctx.closePath();

    // Gradient emerges naturally out of deep darkness at x=0 into solid stone near the Pharos!
    const stoneG = ctx.createLinearGradient(0, deckY, cwEnd, deckY);
    stoneG.addColorStop(0, '#070605');
    stoneG.addColorStop(0.35, '#130F0C');
    stoneG.addColorStop(0.75, '#201812');
    stoneG.addColorStop(1, '#2D2219');
    ctx.fillStyle = stoneG;
    ctx.fill();

    // Clip masonry courses & stone joints strictly inside the solid stone viaduct
    ctx.clip();
    for (let cy = deckY + 6 * s; cy < quayY + 8 * s; cy += 6.5 * s) {
      const f = clamp((cy - deckY) / (38 * s), 0, 1);
      const lg = ctx.createLinearGradient(0, cy, cwEnd, cy);
      lg.addColorStop(0, 'rgba(180,148,112,0.02)');
      lg.addColorStop(0.5, `rgba(188,152,112,${(0.10 - f * 0.03).toFixed(3)})`);
      lg.addColorStop(1, `rgba(218,178,128,${(0.18 - f * 0.05).toFixed(3)})`);
      ctx.strokeStyle = lg;
      ctx.lineWidth = 0.65 * s;
      ctx.beginPath(); ctx.moveTo(0, cy); ctx.lineTo(cwEnd + 14 * s, cy); ctx.stroke();
    }
    // Cutwater pier vertical bevel shading
    for (let k = 0; k <= archCount; k++) {
      const px = k * span;
      const reveal = smoothstep(0.05, 0.9, px / cwEnd);
      ctx.fillStyle = `rgba(6, 4, 3, ${(0.45 * reveal).toFixed(2)})`;
      ctx.fillRect(px - pierW * 0.5, deckY + 8 * s, pierW * 0.52, quayY - deckY);
      ctx.fillStyle = `rgba(222, 182, 132, ${(0.12 * reveal).toFixed(3)})`;
      ctx.fillRect(px + pierW * 0.14, deckY + 8 * s, pierW * 0.34, quayY - deckY);
    }
    ctx.restore();

    // Stepped stone parapet rim & subtle dressed arch voussoirs (fading out to the left dark)
    const rimG = ctx.createLinearGradient(0, deckY, cwEnd, deckY);
    rimG.addColorStop(0, 'rgba(200,164,118,0.03)');
    rimG.addColorStop(0.5, 'rgba(210,170,122,0.18)');
    rimG.addColorStop(1, 'rgba(236,196,142,0.34)');
    ctx.strokeStyle = rimG;
    ctx.lineWidth = 1.1 * s;
    ctx.beginPath(); ctx.moveTo(0, deckY + 0.5); ctx.lineTo(cwEnd + 12 * s, deckY + 0.5); ctx.stroke();

    for (let k = 0; k < archCount; k++) {
      const mid = (k + 0.5) * span;
      const reveal = smoothstep(0.05, 0.95, mid / cwEnd);
      ctx.strokeStyle = `rgba(216, 178, 130, ${(0.22 * reveal).toFixed(3)})`;
      ctx.lineWidth = 0.85 * s;
      ctx.beginPath(); ctx.arc(mid, springY, archR, Math.PI, 0); ctx.stroke();
    }
  }

  // 3. HARBOUR QUAY, STOA & BREAKWATER AT THE FOOT
  const moleL = towerX - baseW * 0.88;
  const moleR = towerX + baseW * 1.48;
  ctx.beginPath();
  ctx.moveTo(moleL, quayY + 14 * s);
  ctx.lineTo(moleL + 8 * s, quayY - 12 * s);
  ctx.lineTo(towerX + baseW * 0.72, quayY - 11 * s);
  ctx.lineTo(towerX + baseW * 0.86, quayY - 2 * s);
  ctx.lineTo(moleR - 18 * s, quayY - 2 * s);
  ctx.quadraticCurveTo(moleR, quayY + 3 * s, moleR + 14 * s, quayY + 14 * s);
  ctx.closePath();
  const moleG = ctx.createLinearGradient(0, quayY - 12 * s, 0, quayY + 14 * s);
  moleG.addColorStop(0, '#221A14');
  moleG.addColorStop(0.55, '#120D0A');
  moleG.addColorStop(1, '#070504');
  ctx.fillStyle = moleG;
  ctx.fill();
  ctx.strokeStyle = 'rgba(210, 174, 128, 0.22)';
  ctx.lineWidth = 0.7 * s;
  for (let x = moleL + 10 * s; x < moleR; x += 9 * s) {
    const top = x < towerX + baseW * 0.72 ? quayY - 11 * s : quayY - 2 * s;
    ctx.beginPath(); ctx.moveTo(x, top); ctx.lineTo(x - 3 * s, quayY + 11 * s); ctx.stroke();
  }

  // Tiny classical harbour stoa / warehouse beside the podium
  const stoaX = towerX + baseW * 0.78, stoaW = 54 * s, stoaH = 16 * s;
  ctx.fillStyle = '#18120E';
  ctx.fillRect(stoaX, quayY - 2 * s - stoaH, stoaW, stoaH);
  ctx.beginPath();
  ctx.moveTo(stoaX - 2 * s, quayY - 2 * s - stoaH);
  ctx.lineTo(stoaX + stoaW * 0.5, quayY - 2 * s - stoaH - 7 * s);
  ctx.lineTo(stoaX + stoaW + 2 * s, quayY - 2 * s - stoaH);
  ctx.closePath();
  ctx.fillStyle = '#241B14';
  ctx.fill();
  ctx.strokeStyle = 'rgba(228, 186, 132, 0.30)';
  ctx.lineWidth = 0.65 * s;
  ctx.stroke();
  for (let c = 0; c < 6; c++) {
    ctx.fillStyle = 'rgba(232, 182, 112, 0.26)';
    ctx.fillRect(stoaX + 5 * s + c * 8.2 * s, quayY - 2 * s - stoaH + 4 * s, 2.4 * s, 9 * s);
  }

  // 4. MONUMENTAL PHAROS MASONRY (PODIUM, GREAT SQUARE STOREY, TRITONS, OCTAGON, ROUND BASE, DOME, STATUE)
  const drawTier = (x, yBottom, bw, tw, h, courseH = 9.5) => {
    ctx.beginPath();
    ctx.moveTo(x - bw / 2, yBottom);
    ctx.lineTo(x - tw / 2, yBottom - h);
    ctx.lineTo(x + tw / 2, yBottom - h);
    ctx.lineTo(x + bw / 2, yBottom);
    ctx.closePath();
    const g = ctx.createLinearGradient(x - bw / 2, yBottom, x + bw / 2, yBottom);
    g.addColorStop(0, '#090706');
    g.addColorStop(0.45, '#15100C');
    g.addColorStop(0.80, '#2B2017');
    g.addColorStop(1, '#443222');
    ctx.fillStyle = g;
    ctx.fill();

    const ch = courseH * s;
    const courses = Math.max(4, Math.round(h / ch));
    for (let i = 1; i < courses; i++) {
      const f = i / courses;
      const cy = yBottom - f * h;
      const half = mix(bw, tw, f) * 0.5;
      ctx.strokeStyle = 'rgba(222, 184, 134, 0.14)';
      ctx.lineWidth = 0.65 * s;
      ctx.beginPath(); ctx.moveTo(x - half + 1, cy); ctx.lineTo(x + half - 1, cy); ctx.stroke();
      const blocks = Math.max(4, Math.round((half * 2) / (22 * s)));
      const offB = (i % 2) * 0.5;
      for (let b = 1; b < blocks; b++) {
        const bx = x - half + ((b + offB) / blocks) * (half * 2);
        if (bx > x + half - 4) continue;
        ctx.strokeStyle = 'rgba(208, 172, 126, 0.08)';
        ctx.beginPath(); ctx.moveTo(bx, cy); ctx.lineTo(bx, cy + ch * 0.92); ctx.stroke();
      }
    }
    ctx.save();
    ctx.clip();
    ctx.strokeStyle = 'rgba(4, 3, 3, 0.56)';
    ctx.lineWidth = 0.85 * s;
    for (let k = 0; k < 10; k++) {
      const u = -0.49 + k * 0.056;
      ctx.beginPath(); ctx.moveTo(x + bw * u, yBottom); ctx.lineTo(x + tw * u, yBottom - h); ctx.stroke();
    }
    ctx.restore();
    ctx.strokeStyle = 'rgba(232, 194, 140, 0.28)';
    ctx.lineWidth = 1.05 * s;
    ctx.beginPath(); ctx.moveTo(x + bw / 2, yBottom); ctx.lineTo(x + tw / 2, yBottom - h); ctx.stroke();
    ctx.strokeStyle = 'rgba(182, 148, 108, 0.20)';
    ctx.lineWidth = 0.8 * s;
    ctx.beginPath(); ctx.moveTo(x - bw / 2, yBottom); ctx.lineTo(x - tw / 2, yBottom - h); ctx.stroke();
  };

  // Fortified podium & vaulted gateway
  drawTier(towerX, podBottom, baseW * 1.24, baseW * 1.10, podH, 10);
  [-0.56, 0.56].forEach((side) => {
    ctx.fillStyle = side < 0 ? '#100C09' : '#261C14';
    ctx.fillRect(towerX + baseW * side - 12 * s, podTop - 6 * s, 24 * s, podH + 6 * s);
    ctx.strokeStyle = 'rgba(222, 184, 134, 0.20)';
    ctx.lineWidth = 0.75 * s;
    ctx.strokeRect(towerX + baseW * side - 12 * s, podTop - 6 * s, 24 * s, podH + 6 * s);
  });
  ctx.fillStyle = '#060504';
  ctx.beginPath();
  ctx.arc(towerX - baseW * 0.22, podBottom - 20 * s, 11 * s, Math.PI, 0);
  ctx.lineTo(towerX - baseW * 0.22 + 11 * s, podBottom);
  ctx.lineTo(towerX - baseW * 0.22 - 11 * s, podBottom);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = 'rgba(216, 178, 128, 0.24)';
  ctx.lineWidth = 0.85 * s;
  ctx.stroke();

  // Storey 1: Great square tapering tower
  drawTier(towerX, podTop, baseW, baseW * 0.74, t1H, 10.5);
  for (let i = 0; i < 6; i++) {
    const f = 0.14 + i * 0.145;
    const wy = podTop - t1H * f;
    const wx = towerX + (i % 2 === 0 ? -18 : 16) * s * (1 - f * 0.25);
    ctx.fillStyle = '#050404';
    ctx.fillRect(wx - 3.2 * s, wy - 9 * s, 6.4 * s, 15 * s);
  }
  const c1W = baseW * 0.86;
  ctx.fillStyle = '#241B13';
  ctx.fillRect(towerX - c1W * 0.5, t1Top - 12 * s, c1W, 13 * s);
  for (let d = -c1W * 0.46; d <= c1W * 0.46; d += 7 * s) {
    ctx.fillStyle = 'rgba(230, 192, 136, 0.22)';
    ctx.fillRect(towerX + d, t1Top - 1 * s, 3.5 * s, 4 * s);
  }
  ctx.strokeStyle = 'rgba(238, 200, 144, 0.34)';
  ctx.lineWidth = 1.1 * s;
  ctx.beginPath(); ctx.moveTo(towerX - c1W * 0.5, t1Top - 12 * s); ctx.lineTo(towerX + c1W * 0.5, t1Top - 12 * s); ctx.stroke();

  // Corner Triton statues
  [-1, 1].forEach((side) => {
    const tx = towerX + side * (c1W * 0.46), ty = t1Top - 12 * s;
    ctx.fillStyle = side > 0 ? '#30241A' : '#17120D';
    ctx.strokeStyle = 'rgba(232, 194, 138, 0.30)';
    ctx.lineWidth = 0.85 * s;
    ctx.fillRect(tx - 5 * s, ty - 7 * s, 10 * s, 7 * s);
    ctx.beginPath();
    ctx.moveTo(tx - side * 3 * s, ty - 7 * s);
    ctx.quadraticCurveTo(tx - side * 6 * s, ty - 16 * s, tx, ty - 24 * s);
    ctx.lineTo(tx + side * 4 * s, ty - 28 * s);
    ctx.lineTo(tx + side * 8 * s, ty - 31 * s);
    ctx.lineTo(tx + side * 3 * s, ty - 22 * s);
    ctx.quadraticCurveTo(tx + side * 5 * s, ty - 14 * s, tx + side * 3 * s, ty - 7 * s);
    ctx.closePath();
    ctx.fill(); ctx.stroke();
    ctx.beginPath(); ctx.arc(tx, ty - 26 * s, 2.5 * s, 0, Math.PI * 2); ctx.fill();
  });

  // Storey 2: Octagonal drum
  const t2BW = baseW * 0.58, t2TW = baseW * 0.49;
  drawTier(towerX, t2Bottom, t2BW, t2TW, t2H, 9);
  ctx.strokeStyle = 'rgba(232, 194, 138, 0.24)';
  ctx.lineWidth = 0.9 * s;
  [-0.18, 0.18].forEach((f) => {
    ctx.beginPath(); ctx.moveTo(towerX + t2BW * f, t2Bottom); ctx.lineTo(towerX + t2TW * f, t2Top); ctx.stroke();
  });
  for (let i = 0; i < 2; i++) {
    const wy = t2Bottom - t2H * (0.34 + i * 0.36);
    ctx.fillStyle = '#060504';
    ctx.beginPath();
    ctx.arc(towerX, wy - 7 * s, 3.6 * s, Math.PI, 0);
    ctx.lineTo(towerX + 3.6 * s, wy + 7 * s);
    ctx.lineTo(towerX - 3.6 * s, wy + 7 * s);
    ctx.closePath();
    ctx.fill();
  }
  const c2W = t2TW * 1.18;
  ctx.fillStyle = '#2E2218';
  ctx.fillRect(towerX - c2W * 0.5, t2Top - 9 * s, c2W, 10 * s);
  ctx.strokeStyle = 'rgba(244, 206, 148, 0.38)';
  ctx.lineWidth = 1.1 * s;
  ctx.beginPath(); ctx.moveTo(towerX - c2W * 0.5, t2Top - 9 * s); ctx.lineTo(towerX + c2W * 0.5, t2Top - 9 * s); ctx.stroke();

  // Storey 3: Round plinth + brazier + dome + classical statue on top
  const cylW = baseW * 0.40;
  drawTier(towerX, t3Bottom, cylW, cylW * 0.96, t3BaseH, 7.5);

  // Back parabolic bronze mirror silhouette
  ctx.fillStyle = 'rgba(20, 15, 11, 0.76)';
  ctx.fillRect(towerX - colR * 0.85, colTop + 4 * s, colR * 0.34, colH - 8 * s);

  // Entablature & ribbed classical cupola dome
  ctx.fillStyle = '#221811';
  ctx.fillRect(towerX - colR * 1.16, colTop - 8 * s, colR * 2.32, 9 * s);
  ctx.strokeStyle = 'rgba(240, 202, 146, 0.32)';
  ctx.lineWidth = 0.95 * s;
  ctx.strokeRect(towerX - colR * 1.16, colTop - 8 * s, colR * 2.32, 9 * s);

  ctx.beginPath();
  ctx.moveTo(towerX - colR * 1.08, domeBaseY);
  ctx.quadraticCurveTo(towerX - colR * 0.86, domeTopY + 8 * s, towerX, domeTopY);
  ctx.quadraticCurveTo(towerX + colR * 0.86, domeTopY + 8 * s, towerX + colR * 1.08, domeBaseY);
  ctx.closePath();
  const domeG = ctx.createLinearGradient(towerX - colR, domeBaseY, towerX + colR, domeBaseY);
  domeG.addColorStop(0, '#0C0907');
  domeG.addColorStop(0.65, '#1E1610');
  domeG.addColorStop(1, '#3B2B1E');
  ctx.fillStyle = domeG;
  ctx.fill();
  ctx.strokeStyle = 'rgba(232, 194, 138, 0.30)';
  ctx.lineWidth = 0.9 * s;
  ctx.stroke();
  [-0.55, -0.18, 0.18, 0.55].forEach((f) => {
    ctx.beginPath();
    ctx.moveTo(towerX + colR * f, domeBaseY);
    ctx.quadraticCurveTo(towerX + colR * f * 0.65, domeTopY + domeH * 0.4, towerX, domeTopY);
    ctx.strokeStyle = 'rgba(222, 184, 132, 0.16)';
    ctx.lineWidth = 0.65 * s;
    ctx.stroke();
  });

  // Pedestal & Classical Statue of Zeus Soter / Poseidon on summit
  const pedY = domeTopY - 8 * s;
  ctx.fillStyle = '#241B14';
  ctx.fillRect(towerX - 7 * s, pedY, 14 * s, 9 * s);
  ctx.strokeStyle = 'rgba(236, 198, 144, 0.34)';
  ctx.lineWidth = 0.8 * s;
  ctx.strokeRect(towerX - 7 * s, pedY, 14 * s, 9 * s);
  ctx.fillStyle = '#1B140E';
  ctx.beginPath();
  ctx.moveTo(towerX - 5.2 * s, pedY);
  ctx.lineTo(towerX - 6.0 * s, pedY - 18 * s);
  ctx.lineTo(towerX - 8.2 * s, pedY - 28 * s);
  ctx.lineTo(towerX - 2.5 * s, pedY - 32 * s);
  ctx.lineTo(towerX + 3.2 * s, pedY - 32 * s);
  ctx.lineTo(towerX + 9.2 * s, pedY - 29 * s);
  ctx.lineTo(towerX + 5.6 * s, pedY - 18 * s);
  ctx.lineTo(towerX + 4.8 * s, pedY);
  ctx.closePath();
  ctx.fill(); ctx.stroke();
  ctx.beginPath(); ctx.arc(towerX, pedY - 35.5 * s, 3.6 * s, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
  ctx.strokeStyle = 'rgba(242, 210, 154, 0.42)';
  ctx.lineWidth = 1.05 * s;
  ctx.beginPath();
  ctx.moveTo(towerX + 9.5 * s, pedY);
  ctx.lineTo(towerX + 9.5 * s, pedY - statueH - 2 * s);
  ctx.moveTo(towerX + 6.5 * s, pedY - statueH + 1 * s);
  ctx.lineTo(towerX + 6.5 * s, pedY - statueH - 4 * s);
  ctx.moveTo(towerX + 12.5 * s, pedY - statueH + 1 * s);
  ctx.lineTo(towerX + 12.5 * s, pedY - statueH - 4 * s);
  ctx.moveTo(towerX + 6.5 * s, pedY - statueH + 1 * s);
  ctx.lineTo(towerX + 12.5 * s, pedY - statueH + 1 * s);
  ctx.stroke();

  return off;
}

/**
 * Mounts the live Pharos canvas scene inside `canvas`.
 * Returns `{ renderAt(t, opts), setReduced(bool), pause(), resume(), destroy() }`.
 */
export function createPharosScene(canvas, opts = {}) {
  const ctx = canvas.getContext('2d', { alpha: false });
  const beamTex = buildBeamTexture();
  let reduced = Boolean(opts.reducedMotion);
  let L = null;
  let backdrop = null;
  let dpr = 1;
  let quality = 1.0; // adaptive step-down when frames run over 22 ms
  let slowFrames = 0;

  // Persistent ember particles: varied sizes, slow buoyancy, one shared wind, some brightening & going out
  const rngE = mulberry32(8831);
  const embers = Array.from({ length: 42 }, () => ({
    age: rngE(),
    life: 2.6 + rngE() * 4.4,
    size: 0.55 + Math.pow(rngE(), 1.8) * 2.1,
    vx: 16 + rngE() * 26,
    vy: 14 + rngE() * 24,
    phase: rngE() * 6.283,
    curl: 0.6 + rngE() * 1.4,
    bright: 0.5 + rngE() * 0.5,
  }));

  // Persistent sea-mist dust motes drifting lazily inside the soft beam
  const rngM = mulberry32(9917);
  const motes = Array.from({ length: 110 }, () => ({
    dist: 0.06 + Math.pow(rngM(), 0.78) * 0.86,
    angFrac: rngM() * 2 - 1,
    size: 0.5 + rngM() * 1.35,
    speed: 0.008 + rngM() * 0.016,
    drift: rngM() * 6.283,
    bright: 0.35 + rngM() * 0.65,
  }));

  // Precomputed per-row irrational phases & jitter to break up ANY lens/net moiré in the near water!
  const rngW = mulberry32(31415);
  const MAX_ROWS = 124;
  const waterRows = Array.from({ length: MAX_ROWS }, (_, i) => ({
    jitterT: (rngW() - 0.5) * 0.0045,
    p1: rngW() * 6.283,
    p2: rngW() * 6.283,
    p3: rngW() * 6.283,
    k1: 0.82 + rngW() * 0.36,
    k2: 0.78 + rngW() * 0.44,
    seedX: rngW() * 200,
    speed: 0.25 + (i / MAX_ROWS) * 0.55,
  }));

  function resize() {
    const rect = canvas.getBoundingClientRect();
    const cssW = Math.max(320, Math.round(rect.width || window.innerWidth));
    const cssH = Math.max(240, Math.round(rect.height || window.innerHeight));
    dpr = Math.min(window.devicePixelRatio || 1, MAX_DPR);
    canvas.width = Math.round(cssW * dpr);
    canvas.height = Math.round(cssH * dpr);
    L = layoutOf(cssW, cssH);
    backdrop = buildStaticBackdrop(L);
  }

  // Soft living non-repeating fire + flickering light on columns, dome underside, and stone below
  function drawFireAndFlicker(t, firePower) {
    const { scale: s, towerX, fireX, fireY, colTop, colH, colR, t3PlinthTop, domeBaseY, domeTopY,
      t1Top, t1H, podTop, t2Top, t2H, baseW } = L;

    // Non-repeating incommensurate flicker
    const flicker = firePower < 0.22
      ? 0.92 + 0.08 * Math.sin(t * 4.7)
      : 0.86 + 0.07 * Math.sin(t * 5.13 + 0.4) + 0.05 * Math.sin(t * 8.41 + 1.9) + 0.04 * (vnoise(t * 3.1, 1.7) - 0.5);
    const live = clamp(firePower * flicker, 0, 1.15);

    ctx.save();

    // 1. Live flickering firelight washing across the sky, underside of cupola dome, and right stone wall!
    if (live > 0.04) {
      ctx.globalCompositeOperation = 'screen';
      const glowR = (90 + 220 * firePower) * s;
      const skyGlow = ctx.createRadialGradient(fireX, fireY - 16 * s, 4 * s, fireX, fireY - 16 * s, glowR);
      skyGlow.addColorStop(0, `rgba(255, 224, 152, ${(0.34 * live).toFixed(3)})`);
      skyGlow.addColorStop(0.26, `rgba(232, 134, 48, ${(0.20 * live).toFixed(3)})`);
      skyGlow.addColorStop(0.62, `rgba(148, 68, 24, ${(0.07 * live).toFixed(3)})`);
      skyGlow.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.fillStyle = skyGlow;
      ctx.beginPath();
      ctx.arc(fireX, fireY - 16 * s, glowR, 0, Math.PI * 2);
      ctx.fill();

      // Flickering warm firelight dancing on the right-hand stonework below the colonnade
      const stoneWash = ctx.createLinearGradient(towerX - baseW * 0.1, t2Top, towerX + baseW * 0.55, podTop);
      stoneWash.addColorStop(0, `rgba(246, 174, 82, ${(0.24 * live).toFixed(3)})`);
      stoneWash.addColorStop(0.45, `rgba(218, 128, 52, ${(0.12 * live).toFixed(3)})`);
      stoneWash.addColorStop(1, 'rgba(180, 92, 34, 0)');
      ctx.fillStyle = stoneWash;
      ctx.beginPath();
      ctx.moveTo(towerX, t2Top);
      ctx.lineTo(towerX + baseW * 0.25, t2Top);
      ctx.lineTo(towerX + baseW * 0.50, podTop);
      ctx.lineTo(towerX + baseW * 0.06, podTop);
      ctx.closePath();
      ctx.fill();

      // Flickering warm bounce under the cupola eaves & octagonal cornice
      const underDome = ctx.createRadialGradient(fireX, domeBaseY + 2 * s, 2 * s, fireX, domeBaseY + 2 * s, colR * 1.45);
      underDome.addColorStop(0, `rgba(255, 206, 118, ${(0.55 * live).toFixed(3)})`);
      underDome.addColorStop(1, 'rgba(220, 120, 42, 0)');
      ctx.fillStyle = underDome;
      ctx.beginPath();
      ctx.ellipse(fireX, domeBaseY + 2 * s, colR * 1.25, 11 * s, 0, 0, Math.PI * 2);
      ctx.fill();

      // Subtle warm glow inside the climbing slit windows of the tower
      for (let i = 0; i < 6; i++) {
        const f = 0.14 + i * 0.145;
        const wy = podTop - t1H * f;
        const wx = towerX + (i % 2 === 0 ? -18 : 16) * s * (1 - f * 0.25);
        ctx.fillStyle = `rgba(246, 176, 84, ${(0.18 + 0.34 * live).toFixed(2)})`;
        ctx.fillRect(wx - 1.3 * s, wy - 6 * s, 2.6 * s, 9 * s);
      }
      for (let i = 0; i < 2; i++) {
        const wy = t2Top + t2H * (0.30 + i * 0.36);
        ctx.fillStyle = `rgba(250, 188, 96, ${(0.22 + 0.42 * live).toFixed(2)})`;
        ctx.fillRect(towerX - 1.5 * s, wy - 5 * s, 3 * s, 9 * s);
      }
    }

    // 2. Brazier bowl
    ctx.globalCompositeOperation = 'source-over';
    const bzW = 30 * s, bzH = 12 * s;
    ctx.fillStyle = '#18110C';
    ctx.beginPath();
    ctx.moveTo(fireX - bzW * 0.55, fireY + 2 * s);
    ctx.lineTo(fireX + bzW * 0.55, fireY + 2 * s);
    ctx.lineTo(fireX + bzW * 0.36, fireY + bzH);
    ctx.lineTo(fireX - bzW * 0.36, fireY + bzH);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = `rgba(238, 178, 96, ${(0.24 + live * 0.42).toFixed(2)})`;
    ctx.lineWidth = 0.85 * s;
    ctx.stroke();

    // 3. SOFT-BODIED NON-REPEATING FIRE (white heart, yellow veil, orange veil licking upwards!)
    ctx.globalCompositeOperation = 'screen';
    const wind = 0.38 + 0.14 * Math.sin(t * 1.17) + 0.08 * Math.sin(t * 2.71);
    const drawVeilPuff = (px, py, rx, ry, r, g, b, a) => {
      ctx.save();
      ctx.translate(px, py);
      ctx.scale(1, ry / Math.max(0.5, rx));
      const pg = ctx.createRadialGradient(0, 0, 0, 0, 0, rx);
      pg.addColorStop(0, `rgba(${r},${g},${b},${a.toFixed(3)})`);
      pg.addColorStop(0.52, `rgba(${r},${g},${b},${(a * 0.48).toFixed(3)})`);
      pg.addColorStop(1, `rgba(${r},${g},${b},0)`);
      ctx.fillStyle = pg;
      ctx.beginPath();
      ctx.arc(0, 0, rx, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    };

    const flameScale = mix(0.28, 1.0, smoothstep(0.05, 0.95, firePower));

    // Outer licking orange veil (8 rising soft organic billows, never repeating)
    const outerN = firePower < 0.25 ? 3 : 8;
    for (let i = 0; i < outerN; i++) {
      const cycle = (t * (0.95 + i * 0.11) + i * 0.371) % 1;
      const sway = Math.sin(t * (2.1 + i * 0.63) + i * 2.1) * (5 + cycle * 11) * s * flameScale;
      const px = fireX + sway + cycle * wind * 20 * s * flameScale;
      const py = fireY - (4 + cycle * 48 * flameScale) * s;
      const rx = (15 - cycle * 7) * s * flameScale;
      const ry = (19 + cycle * 12) * s * flameScale;
      const a = Math.sin(cycle * Math.PI) * (0.48 + 0.16 * live);
      drawVeilPuff(px, py, rx, ry, 226, 86, 22, a);
    }

    // Inner licking yellow-gold veil (7 luminous soft billows)
    const midN = firePower < 0.25 ? 2 : 7;
    for (let i = 0; i < midN; i++) {
      const cycle = (t * (1.28 + i * 0.13) + i * 0.527 + 0.15) % 1;
      const sway = Math.sin(t * (2.9 + i * 0.71) + i * 1.4) * (3.5 + cycle * 7.5) * s * flameScale;
      const px = fireX + sway + cycle * wind * 12 * s * flameScale;
      const py = fireY - (3 + cycle * 36 * flameScale) * s;
      const rx = (11.5 - cycle * 5.2) * s * flameScale;
      const ry = (15 + cycle * 9) * s * flameScale;
      const a = Math.sin(cycle * Math.PI) * (0.64 + 0.14 * live);
      drawVeilPuff(px, py, rx, ry, 255, 198, 72, a);
    }

    // Soft pulsing white heart right over the brazier coals
    for (let i = 0; i < 3; i++) {
      const sway = Math.sin(t * (3.7 + i * 1.1) + i * 2.3) * 2.2 * s * flameScale;
      const rise = Math.cos(t * (4.1 + i * 0.9) + i) * 2.4 * s * flameScale;
      const rx = (8.5 - i * 1.6) * s * flameScale;
      const ry = (11.5 - i * 1.4) * s * flameScale;
      drawVeilPuff(fireX + sway, fireY - (7 + i * 4) * s * flameScale + rise, rx, ry, 255, 252, 236, 0.82 - i * 0.14);
    }

    // 4. Silhouetted foreground peristyle columns in front of the fire (with live flickering inner rims!)
    ctx.globalCompositeOperation = 'source-over';
    const cols = [-0.96, -0.66, -0.26, 0.26, 0.66, 0.96];
    cols.forEach((f, idx) => {
      const cx = towerX + colR * f;
      const isOuter = idx === 0 || idx === cols.length - 1;
      const cw = (isOuter ? 5.2 : 4.2) * s;
      ctx.fillStyle = isOuter ? '#150F0B' : 'rgba(20, 14, 10, 0.86)';
      ctx.fillRect(cx - cw * 0.5, colTop + 5 * s, cw, colH - 9 * s);
      // Flickering firelight rim on the column edge facing the flame
      ctx.fillStyle = `rgba(255, 218, 138, ${(0.18 + live * 0.66).toFixed(2)})`;
      ctx.fillRect(cx + (f < 0 ? cw * 0.22 : -cw * 0.52), colTop + 6 * s, 1.35 * s, colH - 11 * s);
      ctx.fillStyle = '#261C14';
      ctx.fillRect(cx - cw * 0.82, colTop + 1 * s, cw * 1.64, 4.5 * s);
      ctx.fillRect(cx - cw * 0.80, t3PlinthTop - 4.5 * s, cw * 1.60, 4.5 * s);
    });

    // 5. Slow organic embers carried by one wind — different sizes, some brightening, some fading out
    ctx.globalCompositeOperation = 'screen';
    const emberLimit = Math.round(embers.length * quality * (firePower < 0.25 ? 0.22 : 1));
    for (let i = 0; i < emberLimit; i++) {
      const e = embers[i];
      const u = ((t / e.life) + e.age) % 1;
      // One shared wind direction curling rightward & gently upward
      const ex = fireX + (e.vx * u * e.life * 0.85 + Math.sin(u * 5.2 + e.phase) * 9 * e.curl) * s;
      const ey = fireY - (12 + e.vy * u * e.life * 0.85 + Math.cos(u * 4.1 + e.phase) * 5) * s;
      // Fade in smoothly, twinkle gently, some die early and go out cleanly
      const fadeOut = Math.pow(1 - u, 1.55);
      const fadeIn = smoothstep(0, 0.12, u);
      const pulse = 0.62 + 0.38 * Math.sin(t * 3.4 + e.phase * 3);
      const alpha = fadeIn * fadeOut * pulse * e.bright * (0.35 + 0.65 * firePower);
      if (alpha < 0.03) continue;
      const r = e.size * s * (0.65 + 0.35 * (1 - u));
      const eg = ctx.createRadialGradient(ex, ey, 0, ex, ey, r * 3.4);
      eg.addColorStop(0, `rgba(255, 244, 206, ${alpha.toFixed(3)})`);
      eg.addColorStop(0.42, `rgba(244, 152, 56, ${(alpha * 0.55).toFixed(3)})`);
      eg.addColorStop(1, 'rgba(200, 82, 24, 0)');
      ctx.fillStyle = eg;
      ctx.beginPath();
      ctx.arc(ex, ey, r * 3.4, 0, Math.PI * 2);
      ctx.fill();
    }

    // Subtle rising smoke veil curling softly above the fire
    if (firePower > 0.3) {
      ctx.globalCompositeOperation = 'source-over';
      for (let i = 0; i < 6; i++) {
        const u = ((t * 0.09) + i / 6) % 1;
        const sx = fireX + (18 + u * 165 + Math.sin(u * 4.5 + i) * 14) * s;
        const sy = domeTopY - (10 + u * 95) * s;
        const sr = (20 + u * 54) * s;
        const sg = ctx.createRadialGradient(sx, sy, 2, sx, sy, sr);
        sg.addColorStop(0, `rgba(42, 32, 26, ${(0.16 * (1 - u) * firePower).toFixed(3)})`);
        sg.addColorStop(1, 'rgba(12, 10, 8, 0)');
        ctx.fillStyle = sg;
        ctx.beginPath();
        ctx.arc(sx, sy, sr, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    ctx.restore();
  }

  // Organic engraved dark sea — broken up with domain-warped FBM & irrational row phases
  // so the near water NEVER forms geometric net/lens pockets!
  function drawOrganicWater(t, firePower, beamFootX, beamFootW, beamFootPower, forwardSweep) {
    const { W, H, horizonY, towerX, quayY, scale: s, baseW } = L;
    const seaH = H - horizonY;

    ctx.save();
    const wg = ctx.createLinearGradient(0, horizonY, 0, H);
    wg.addColorStop(0, '#0C0907');
    wg.addColorStop(0.30, '#070606');
    wg.addColorStop(1, '#030303');
    ctx.fillStyle = wg;
    ctx.fillRect(0, horizonY, W, seaH);

    // Horizon line
    ctx.strokeStyle = `rgba(214, 180, 130, ${(0.16 + firePower * 0.13).toFixed(3)})`;
    ctx.lineWidth = 0.85;
    ctx.beginPath();
    ctx.moveTo(0, horizonY + 0.5);
    ctx.lineTo(W, horizonY + 0.5);
    ctx.stroke();

    // Small harbour breakwater arm & smallest boat moored beside the monumental Pharos
    const moleR = towerX + baseW * 1.48;
    const armY = quayY + 26 * s;
    ctx.strokeStyle = '#140F0B';
    ctx.lineWidth = 4.5 * s;
    ctx.beginPath();
    ctx.moveTo(moleR + 6 * s, quayY + 12 * s);
    ctx.quadraticCurveTo(moleR + 52 * s, armY, moleR - 20 * s, armY + 6 * s);
    ctx.stroke();
    ctx.strokeStyle = `rgba(224, 188, 138, ${(0.14 + firePower * 0.22).toFixed(2)})`;
    ctx.lineWidth = 0.8 * s;
    ctx.beginPath();
    ctx.moveTo(moleR + 6 * s, quayY + 10 * s);
    ctx.quadraticCurveTo(moleR + 52 * s, armY - 2 * s, moleR - 20 * s, armY + 4 * s);
    ctx.stroke();

    const rowCount = Math.round(clamp((seaH / 2.6) * quality, 54, MAX_ROWS));
    const xStep = quality < 0.8 ? 22 : 16;

    // Asymmetric domain-warped water swell height (zero periodic lattice!)
    const swellY = (x, yBase, tp, rw) => {
      const amp = mix(0.45, 5.2, tp);
      const drift = t * rw.speed;
      const wx = x * mix(0.014, 0.0044, tp);
      const warp = (vnoise(wx * 1.3 + drift * 0.14, rw.p1) - 0.5) * 1.9;
      const w1 = Math.sin(wx * rw.k1 + warp + drift * 0.48 + rw.p1);
      const w2 = Math.sin(wx * 2.17 * rw.k2 - drift * 0.31 + rw.p2) * 0.42;
      const w3 = Math.cos(wx * 0.53 + drift * 0.19 + rw.p3) * 0.35;
      return yBase + (w1 + w2 + w3) * 0.58 * amp;
    };

    const lightAt = (xm, tRow, tp) => {
      const colHalfW = mix(22, 165, Math.pow(tRow, 1.3));
      const fd = Math.abs(xm - towerX) / colHalfW;
      const fireShim = Math.exp(-fd * fd * 1.45) * firePower * 0.82;

      let beamLit = 0;
      if (beamFootX != null && beamFootPower > 0.02) {
        const bw = beamFootW * mix(0.62, 1.55, tp);
        const bd = (xm - beamFootX) / bw;
        beamLit = Math.exp(-bd * bd * 1.12) * beamFootPower * (0.45 + 0.55 * (1 - tp * 0.32));
      }

      let fwdLit = 0;
      if (forwardSweep > 0.02) {
        const center = mix(towerX + W * 0.16, W * 0.56, Math.pow(tRow, 0.72));
        const hw = mix(52, W * 0.36, Math.pow(tRow, 0.85));
        const pd = (xm - center) / hw;
        fwdLit = Math.exp(-pd * pd * 1.18) * forwardSweep * (0.52 + 0.65 * Math.pow(tRow, 0.45));
      }
      return clamp(fireShim + beamLit + fwdLit, 0, 1.4);
    };

    for (let i = 1; i <= rowCount; i++) {
      const rw = waterRows[i - 1];
      const tRow = clamp(i / rowCount + rw.jitterT, 0.002, 1);
      const tp = Math.pow(tRow, 2.02);
      const yBase = horizonY + tp * seaH;
      const lw = mix(0.45, 1.35, tp);

      // Broken organic dark burin water lines (not rigid parallel sine curves!)
      ctx.strokeStyle = `rgba(114, 100, 86, ${(mix(0.10, 0.22, tp)).toFixed(3)})`;
      ctx.lineWidth = lw;
      ctx.beginPath();
      let penDown = false;
      for (let x = 0; x <= W; x += xStep) {
        const gap = vnoise(x * 0.008 + rw.seedX, i * 0.63 + t * 0.06);
        const y = swellY(x, yBase, tp, rw);
        if (gap < 0.26 && tp > 0.18) {
          penDown = false;
          continue;
        }
        if (!penDown) { ctx.moveTo(x, y); penDown = true; }
        else ctx.lineTo(x, y);
      }
      ctx.stroke();

      // Organic tapered golden reflection glints on real wave crests
      let x = -((rw.seedX * 1.7 + t * 9 * rw.speed) % 140);
      let segIdx = 0;
      while (x < W) {
        const seg = mix(12, 86, tp) * (0.48 + hash2(segIdx * 1.9 + rw.seedX, i * 2.7) * 1.05);
        const xm = x + seg * 0.5;
        const lit = lightAt(xm, tRow, tp);
        if (lit > 0.11) {
          const n = vnoise(xm * 0.0065 - t * 0.22 * rw.speed, i * 0.41 + rw.p2);
          if (n > 0.44) {
            const gAmt = clamp((lit - 0.08) * 1.15 * smoothstep(0.42, 0.84, n), 0, 1);
            if (gAmt > 0.06) {
              const r = Math.round(mix(190, 255, gAmt));
              const g = Math.round(mix(126, 240, gAmt));
              const b = Math.round(mix(64, 194, gAmt));
              const alpha = clamp(0.14 + gAmt * 0.80, 0.12, 0.92);
              const gx = ctx.createLinearGradient(x, 0, x + seg, 0);
              gx.addColorStop(0, `rgba(${r},${g},${b},0)`);
              gx.addColorStop(0.24, `rgba(${r},${g},${b},${alpha.toFixed(3)})`);
              gx.addColorStop(0.76, `rgba(${r},${g},${b},${alpha.toFixed(3)})`);
              gx.addColorStop(1, `rgba(${r},${g},${b},0)`);
              ctx.strokeStyle = gx;
              ctx.lineWidth = mix(0.6, 2.2, tp) * (0.65 + gAmt * 0.52);
              ctx.beginPath();
              ctx.moveTo(x, swellY(x, yBase, tp, rw));
              ctx.lineTo(xm, swellY(xm, yBase, tp, rw));
              ctx.lineTo(x + seg, swellY(x + seg, yBase, tp, rw));
              ctx.stroke();
            }
          }
        }
        x += seg + mix(8, 42, tp) * (0.42 + hash2(i * 3.1, segIdx * 2.3));
        segIdx++;
      }
    }

    // Smallest boat bobbing gently at the quay inside the sheltered harbour (shows monumental scale!)
    const boatX = towerX + baseW * 1.18;
    const boatY = quayY + 22 * s + Math.sin(t * 1.35) * 1.2 * s;
    ctx.save();
    ctx.translate(boatX, boatY);
    ctx.rotate(Math.sin(t * 1.1 + 0.8) * 0.025);
    ctx.beginPath();
    ctx.moveTo(-18 * s, -2 * s);
    ctx.quadraticCurveTo(-12 * s, 4 * s, 12 * s, 4 * s);
    ctx.quadraticCurveTo(18 * s, 0, 20 * s, -4 * s);
    ctx.quadraticCurveTo(2 * s, -1 * s, -18 * s, -2 * s);
    ctx.closePath();
    ctx.fillStyle = '#120D0A';
    ctx.fill();
    ctx.strokeStyle = `rgba(236, 202, 150, ${(0.32 + firePower * 0.36).toFixed(2)})`;
    ctx.lineWidth = 0.75 * s;
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, -1 * s); ctx.lineTo(0, -24 * s);
    ctx.moveTo(-11 * s, -19 * s); ctx.lineTo(13 * s, -9 * s);
    ctx.stroke();
    const bl = ctx.createRadialGradient(-14 * s, -4 * s, 0.3, -14 * s, -4 * s, 9 * s);
    bl.addColorStop(0, 'rgba(255, 246, 212, 0.94)');
    bl.addColorStop(1, 'rgba(244, 186, 98, 0)');
    ctx.fillStyle = bl;
    ctx.beginPath(); ctx.arc(-14 * s, -4 * s, 9 * s, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#FFFCE8';
    ctx.beginPath(); ctx.arc(-14 * s, -4 * s, 1.25 * s, 0, Math.PI * 2); ctx.fill();
    ctx.restore();

    ctx.restore();
  }

  // Transform-blit the precomputed silky stripe-free beam texture + drifting dust motes!
  function drawBeamAndDust(t, angleRad, length, spreadScale, alpha) {
    if (alpha < 0.01) return;
    const { beamOriginX: lx, beamOriginY: ly, W, H } = L;
    ctx.save();
    ctx.globalCompositeOperation = 'screen';
    ctx.globalAlpha = clamp(alpha, 0, 1);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.translate(lx, ly);
    ctx.rotate(angleRad);
    const drawH = length * 0.56 * spreadScale;
    ctx.drawImage(beamTex, 0, -drawH * 0.5, length, drawH);

    // Fine sea-mist dust motes drifting softly inside the single body of light
    const halfSpread = Math.atan2(drawH * 0.45, length);
    const count = Math.round(motes.length * quality);
    for (let i = 0; i < count; i++) {
      const m = motes[i];
      const dist = ((m.dist + t * m.speed) % 0.92) * length;
      const aOff = m.angFrac * halfSpread * 0.82 + Math.sin(t * 0.35 + m.drift) * 0.015;
      const mx = Math.cos(aOff) * dist;
      const my = Math.sin(aOff) * dist;
      const edgeFade = Math.pow(Math.cos(clamp(Math.abs(m.angFrac), 0, 1) * Math.PI * 0.5), 2.0);
      const radFade = smoothstep(24, 90, dist) * Math.exp(-dist / (length * 0.58));
      const ma = edgeFade * radFade * m.bright * 0.65;
      if (ma < 0.03) continue;
      ctx.fillStyle = `rgba(255, 246, 218, ${ma.toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(mx, my, m.size, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  // Map elapsed time `t` (0..10+ seconds) to the exact drama of the first ten seconds
  function renderAt(t) {
    if (!L || !backdrop) resize();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    // 0.0..1.8s: dark sea, one stroke / first spark catches
    // 1.8..5.4s: fire catches & builds, one soft body of light pours across the sea
    // 5.4..9.4s: light swings round toward you, racing across the near water; "Alexandria" appears
    const firePower = mix(0.14, 1.0, smoothstep(1.3, 3.6, t));
    const beamAlpha = smoothstep(2.0, 4.4, t);
    const sweep = smoothstep(4.8, 8.8, t);

    const beamAngle = mix(0.28, 0.46, sweep);
    const beamLen = L.W * mix(0.92, 1.18, sweep);
    const beamSpread = mix(1.0, 1.38, sweep);
    const beamFootX = L.W * mix(0.74, 0.58, sweep);
    const beamFootW = L.W * mix(0.24, 0.36, sweep);
    const forwardSweep = smoothstep(5.2, 8.8, t) * 1.08;

    // 1. Blit cached sky + causeway + harbour + monumental Pharos masonry
    ctx.drawImage(backdrop, 0, 0, L.W, L.H);
    // 2. Organic animated engraved water with live fire & beam reflections
    drawOrganicWater(t, firePower, beamFootX, beamFootW, beamAlpha * 0.92, forwardSweep);
    // 3. Soft living non-repeating fire, flickering light on stonework, foreground columns, embers
    drawFireAndFlicker(t, firePower);
    // 4. One silky stripe-free body of light with drifting dust motes
    drawBeamAndDust(t, beamAngle, beamLen, beamSpread, beamAlpha * 0.98);

    // Return how visible "Alexandria" should be (0..1)
    return { nameAlpha: smoothstep(6.2, 8.6, t), ready: t >= 8.2 };
  }

  let raf = 0;
  let running = false;
  let startMs = 0;
  let elapsed = 0;
  let lastFrameMs = 0;
  let onTick = opts.onTick || null;

  function frame(now) {
    if (!running) return;
    if (lastFrameMs) {
      const dt = now - lastFrameMs;
      if (dt > 24) {
        slowFrames++;
        if (slowFrames >= 6 && quality > 0.55) {
          quality = Math.max(0.55, quality - 0.15);
          slowFrames = 0;
        }
      } else {
        slowFrames = Math.max(0, slowFrames - 1);
      }
    }
    lastFrameMs = now;
    elapsed = (now - startMs) / 1000;
    const info = renderAt(elapsed);
    if (onTick) onTick(elapsed, info);
    raf = requestAnimationFrame(frame);
  }

  function start(fromSec = 0) {
    elapsed = fromSec;
    if (reduced) {
      const info = renderAt(elapsed);
      if (onTick) onTick(elapsed, info);
      return;
    }
    running = true;
    lastFrameMs = 0;
    startMs = performance.now() - elapsed * 1000;
    raf = requestAnimationFrame(frame);
  }

  function pause() {
    running = false;
    if (raf) { cancelAnimationFrame(raf); raf = 0; }
  }

  function resume() {
    if (reduced || running) return;
    start(elapsed);
  }

  const onVis = () => { if (document.hidden) pause(); else resume(); };
  const onResize = () => {
    resize();
    if (!running) {
      const info = renderAt(elapsed);
      if (onTick) onTick(elapsed, info);
    }
  };
  document.addEventListener('visibilitychange', onVis);
  window.addEventListener('resize', onResize);
  resize();

  return {
    start,
    renderAt: (t) => { elapsed = t; const info = renderAt(t); if (onTick) onTick(t, info); return info; },
    pause,
    resume,
    setReduced: (v) => { reduced = Boolean(v); if (reduced) pause(); },
    destroy() {
      pause();
      document.removeEventListener('visibilitychange', onVis);
      window.removeEventListener('resize', onResize);
      backdrop = null;
    },
  };
}
