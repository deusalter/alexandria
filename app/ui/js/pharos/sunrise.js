// The Pharos Sunrise: exact same Pharos of Alexandria tower, full dark statue, causeway, harbour,
// and horizon height (0.74 * H) as night. Sky painted once in Mordant watercolour washes (black ->
// violet -> rose -> gold over damp laid paper); fire extinguished with faint smoke. While one watches,
// only the sun climbs gently over the sea and the water glitter warms and widens.
const mix = (a, b, t) => a + (b - a) * t;
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const smoothstep = (e0, e1, x) => { const t = clamp((x - e0) / (e1 - e0), 0, 1); return t * t * (3 - 2 * t); };
const hash2 = (x, y) => { const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453123; return s - Math.floor(s); };
const vnoise = (x, y) => {
  const ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy);
  return mix(mix(hash2(ix, iy), hash2(ix + 1, iy), ux), mix(hash2(ix, iy + 1), hash2(ix + 1, iy + 1), ux), uy);
};
const fbm = (x, y) => 0.52 * vnoise(x, y) + 0.28 * vnoise(x * 2.03 + 11.7, y * 2.03 + 4.3)
  + 0.14 * vnoise(x * 4.1 + 3.1, y * 4.1 + 19.7) + 0.06 * vnoise(x * 8.2 + 7.4, y * 8.2 + 1.9);

const SKY_STOPS = [
  [0.00, [11, 10, 18]], [0.24, [24, 19, 36]], [0.46, [64, 39, 64]],
  [0.65, [138, 69, 76]], [0.80, [206, 118, 86]], [0.92, [240, 179, 108]], [1.00, [249, 224, 166]],
];
function skyAt(u) {
  u = clamp(u, 0, 1);
  for (let i = 0; i < SKY_STOPS.length - 1; i++) {
    const [u0, c0] = SKY_STOPS[i], [u1, c1] = SKY_STOPS[i + 1];
    if (u <= u1) { const t = smoothstep(u0, u1, u); return [mix(c0[0], c1[0], t), mix(c0[1], c1[1], t), mix(c0[2], c1[2], t)]; }
  }
  return SKY_STOPS[SKY_STOPS.length - 1][1];
}

function layoutOf(W, H) {
  const narrow = W < 720, horizonY = Math.round(H * 0.74), scale = (H * 0.695) / 788;
  const towerX = Math.round(W * (narrow ? 0.26 : 0.255)), quayY = horizonY + 11 * scale;
  const baseW = 190 * scale, podH = 66 * scale, t1H = 382 * scale, t2H = 160 * scale;
  const t3BaseH = 26 * scale, colH = 54 * scale, domeH = 44 * scale;
  const podBottom = quayY, podTop = podBottom - podH, t1Top = podTop - t1H, t2Bottom = t1Top - 2 * scale;
  const t2Top = t2Bottom - t2H, t3Bottom = t2Top - 2 * scale, t3PlinthTop = t3Bottom - t3BaseH;
  const colTop = t3PlinthTop - colH, colR = 29 * scale, domeBaseY = colTop - 4 * scale, domeTopY = domeBaseY - domeH;
  return {
    W, H, horizonY, scale, towerX, quayY, baseW, podH, t1H, t2H, t3BaseH, colH, domeH,
    podBottom, podTop, t1Top, t2Bottom, t2Top, t3PlinthTop, colTop, colR, domeBaseY, domeTopY,
    fireX: towerX, fireY: t3PlinthTop - 8 * scale, sunX: Math.round(W * (narrow ? 0.68 : 0.645)), sunR: 72 * scale,
  };
}

function buildSky(L) {
  const sw = Math.min(640, Math.max(320, Math.round(L.W * 0.45)));
  const sh = Math.max(200, Math.round((L.horizonY / L.W) * sw) + 2);
  const off = document.createElement('canvas'); off.width = sw; off.height = sh;
  const o = off.getContext('2d'), img = o.createImageData(sw, sh), d = img.data;
  const sxSun = (L.sunX / L.W) * sw, sySun = sh;
  for (let py = 0; py < sh; py++) {
    const yFrac = py / sh;
    for (let px = 0; px < sw; px++) {
      const tooth = fbm(px * 0.16, py * 0.16) * 0.65 + vnoise(px * 0.65, py * 0.65) * 0.35;
      const laid = vnoise(px * 0.05, py * 0.95) * 0.5 + 0.5;
      const wx = fbm(px * 0.009 + 2.3, py * 0.013 + 5.1) - 0.5;
      const wy = fbm(px * 0.011 + 14.1, py * 0.010 + 1.7) - 0.5;
      const distSun = Math.hypot((px - sxSun) * 0.62, (py - sySun) * 1.15) / sh;
      const uWash = clamp(yFrac + wy * 0.11 + wx * 0.04 + Math.exp(-distSun * distSun * 2.6) * 0.28, 0, 1);
      let [r, g, b] = skyAt(uWash);
      const w1 = fbm(px * 0.008 + wx * 1.8, py * 0.024 + 3.4);
      const band1 = smoothstep(0.32, 0.64, yFrac) * (1 - smoothstep(0.72, 0.96, yFrac));
      const edge1 = smoothstep(0.46, 0.56, w1) * (1 - smoothstep(0.56, 0.68, w1));
      const cloud1 = smoothstep(0.44, 0.72, w1) * band1;
      r = mix(r, 176, cloud1 * 0.24) - edge1 * band1 * 18;
      g = mix(g, 88, cloud1 * 0.24) - edge1 * band1 * 14;
      b = mix(b, 84, cloud1 * 0.22) - edge1 * band1 * 10;
      const gold = Math.exp(-distSun * 2.15) * (0.68 + 0.32 * fbm(px * 0.011 + 8.2, py * 0.02 + 9.6));
      r = mix(r, 255, clamp(gold * 0.54, 0, 0.76));
      g = mix(g, 232, clamp(gold * 0.50, 0, 0.72));
      b = mix(b, 168, clamp(gold * 0.42, 0, 0.64));
      const gran = 1 + (tooth - 0.5) * mix(0.035, 0.072, smoothstep(0.25, 0.95, yFrac)) * 2.2 + (laid - 0.5) * 0.018;
      const idx = (py * sw + px) * 4;
      d[idx] = clamp(Math.round(r * gran), 0, 255);
      d[idx + 1] = clamp(Math.round(g * gran), 0, 255);
      d[idx + 2] = clamp(Math.round(b * gran), 0, 255);
      d[idx + 3] = 255;
    }
  }
  o.putImageData(img, 0, 0);
  return off;
}

function buildTowerLayer(L, dpr) {
  const off = document.createElement('canvas'); off.width = Math.round(L.W * dpr); off.height = Math.round(L.H * dpr);
  const c = off.getContext('2d'); c.scale(dpr, dpr);
  const { scale: s, towerX, quayY, baseW, podH, t2Bottom, podBottom, podTop, t1Top, t2Top, t3BaseH, t3PlinthTop, colTop, colH, colR, domeBaseY, domeTopY, fireX, fireY } = L;

  const stone = (x0, x1) => {
    const g = c.createLinearGradient(x0, 0, x1, 0);
    g.addColorStop(0, '#120E14'); g.addColorStop(0.54, '#1C161D'); g.addColorStop(0.86, '#2E2226');
    g.addColorStop(0.96, '#5A3A34'); g.addColorStop(1, '#986048');
    return g;
  };
  const hatch = (topY, botY, topHW, botHW, rows, cols) => {
    c.save(); c.beginPath();
    c.moveTo(towerX - topHW, topY); c.lineTo(towerX + topHW, topY);
    c.lineTo(towerX + botHW, botY); c.lineTo(towerX - botHW, botY); c.closePath(); c.clip();
    c.strokeStyle = 'rgba(242,186,138,0.10)'; c.lineWidth = 0.72 * s;
    for (let r = 1; r < rows; r++) {
      const y = mix(topY, botY, r / rows), yNext = mix(topY, botY, (r + 1) / rows);
      c.beginPath(); c.moveTo(towerX - botHW - 4, y); c.lineTo(towerX + botHW + 4, y); c.stroke();
      const step = (botHW * 2) / cols, offX = (r % 2) * step * 0.5;
      for (let k = 0; k <= cols; k++) { const x = towerX - botHW + k * step + offX; c.beginPath(); c.moveTo(x, y); c.lineTo(x, yNext); c.stroke(); }
    }
    c.restore();
  };

  // Solid stone causeway (Heptastadion)
  const cwTop = quayY - 26 * s, cwBot = quayY + 6 * s, cwRight = towerX - baseW * 0.52 + 8 * s;
  const archSpan = 60 * s, archW = 36 * s, archH = 21 * s, archN = Math.ceil((cwRight + 20) / archSpan) + 1;
  c.fillStyle = '#141016';
  c.beginPath(); c.moveTo(-20, cwTop); c.lineTo(cwRight, cwTop); c.lineTo(cwRight, cwBot); c.lineTo(-20, cwBot); c.closePath();
  for (let i = 0; i < archN; i++) {
    const cx = cwRight - 28 * s - i * archSpan, rx = archW * 0.5;
    c.moveTo(cx + rx, cwBot); c.lineTo(cx + rx, cwTop + 14 * s);
    c.ellipse(cx, cwTop + 14 * s, rx, archH * 0.55, 0, 0, Math.PI, true); c.lineTo(cx - rx, cwBot); c.closePath();
  }
  c.fill('evenodd');
  c.strokeStyle = 'rgba(232,168,122,0.34)'; c.lineWidth = 1.15 * s;
  c.beginPath(); c.moveTo(-20, cwTop + 0.5); c.lineTo(cwRight, cwTop + 0.5); c.stroke();

  // Harbour quay, tiny classical stoa & small skiff
  const quayR = towerX + baseW * 0.5 + 114 * s;
  c.fillStyle = '#151016'; c.fillRect(towerX - baseW * 0.5 - 40 * s, quayY - 8 * s, baseW + 154 * s, 14 * s);
  c.strokeStyle = 'rgba(236,174,126,0.38)'; c.lineWidth = 1.0 * s;
  c.beginPath(); c.moveTo(towerX - baseW * 0.5 - 40 * s, quayY - 8 * s); c.lineTo(quayR, quayY - 8 * s); c.stroke();
  const sx = towerX + baseW * 0.5 + 24 * s, sw = 48 * s, sh = 15 * s;
  c.fillStyle = '#181219'; c.fillRect(sx, quayY - 8 * s - sh, sw, sh);
  c.beginPath(); c.moveTo(sx - 4 * s, quayY - 8 * s - sh); c.lineTo(sx + sw * 0.5, quayY - 8 * s - sh - 9 * s); c.lineTo(sx + sw + 4 * s, quayY - 8 * s - sh); c.closePath(); c.fill();
  const bx = towerX + baseW * 0.5 + 88 * s, by = quayY + 13 * s;
  c.fillStyle = '#140F16';
  c.beginPath(); c.moveTo(bx - 16 * s, by - 4 * s); c.quadraticCurveTo(bx - 12 * s, by + 5 * s, bx, by + 5 * s);
  c.quadraticCurveTo(bx + 14 * s, by + 5 * s, bx + 18 * s, by - 6 * s); c.lineTo(bx + 12 * s, by - 2 * s); c.lineTo(bx - 11 * s, by - 2 * s); c.closePath(); c.fill();
  c.strokeStyle = 'rgba(252,202,142,0.56)'; c.lineWidth = 1.0 * s; c.stroke();
  c.beginPath(); c.moveTo(bx - 1 * s, by - 2 * s); c.lineTo(bx - 1 * s, by - 19 * s); c.moveTo(bx - 8 * s, by - 13 * s); c.lineTo(bx + 11 * s, by - 16 * s); c.stroke();

  // Podium, Tier 1, Balcony + Tritons, Tier 2
  const podHW = baseW * 0.57, t1BotHW = baseW * 0.47, t1TopHW = baseW * 0.37, t2BotHW = t1TopHW * 0.78, t2TopHW = t2BotHW * 0.88;
  c.fillStyle = stone(towerX - podHW, towerX + podHW); c.fillRect(towerX - podHW, podTop, podHW * 2, podH);
  c.fillStyle = '#09070B'; c.beginPath(); c.arc(towerX - 38 * s, podBottom - 18 * s, 11 * s, Math.PI, 0); c.lineTo(towerX - 27 * s, podBottom); c.lineTo(towerX - 49 * s, podBottom); c.closePath(); c.fill();
  c.fillStyle = stone(towerX - t1BotHW, towerX + t1BotHW);
  c.beginPath(); c.moveTo(towerX - t1TopHW, t1Top); c.lineTo(towerX + t1TopHW, t1Top); c.lineTo(towerX + t1BotHW, podTop); c.lineTo(towerX - t1BotHW, podTop); c.closePath(); c.fill();
  hatch(t1Top, podTop, t1TopHW, t1BotHW, 26, 8);
  c.strokeStyle = 'rgba(255,212,152,0.58)'; c.lineWidth = 1.5 * s; c.beginPath(); c.moveTo(towerX + t1TopHW, t1Top); c.lineTo(towerX + t1BotHW, podTop); c.stroke();
  for (let i = 0; i < 5; i++) { const wy = mix(podTop - 42 * s, t1Top + 34 * s, i / 4), wx = towerX + (i % 2 === 0 ? 14 : -12) * s; c.fillStyle = '#0D090E'; c.fillRect(wx - 3.2 * s, wy - 7.5 * s, 6.4 * s, 15 * s); }

  c.fillStyle = '#241B20'; c.fillRect(towerX - t1TopHW - 8 * s, t1Top - 11 * s, (t1TopHW + 8 * s) * 2, 11 * s);
  [-1, 1].forEach((side) => {
    const tx = towerX + side * (t1TopHW + 5 * s), ty = t1Top - 11 * s;
    c.fillStyle = side > 0 ? '#362528' : '#1E171D';
    c.beginPath(); c.moveTo(tx - 4 * s, ty); c.lineTo(tx - 2.5 * s, ty - 22 * s); c.lineTo(tx + side * 6 * s, ty - 27 * s); c.lineTo(tx + 3.5 * s, ty - 14 * s); c.lineTo(tx + 4 * s, ty); c.closePath(); c.fill();
  });

  c.fillStyle = stone(towerX - t2BotHW, towerX + t2BotHW);
  c.beginPath(); c.moveTo(towerX - t2TopHW, t2Top); c.lineTo(towerX + t2TopHW, t2Top); c.lineTo(towerX + t2BotHW, t2Bottom); c.lineTo(towerX - t2BotHW, t2Bottom); c.closePath(); c.fill();
  hatch(t2Top, t2Bottom, t2TopHW, t2BotHW, 12, 6);
  c.strokeStyle = 'rgba(255,212,152,0.58)'; c.lineWidth = 1.4 * s; c.beginPath(); c.moveTo(towerX + t2TopHW, t2Top); c.lineTo(towerX + t2BotHW, t2Bottom); c.stroke();

  // Tier 3 lantern plinth, extinguished brazier + faint smoke, peristyle columns, dome
  c.fillStyle = '#241B21'; c.fillRect(towerX - t2TopHW - 5 * s, t2Top - 7 * s, (t2TopHW + 5 * s) * 2, 7 * s);
  c.fillStyle = stone(towerX - colR - 6 * s, towerX + colR + 6 * s); c.fillRect(towerX - colR - 6 * s, t3PlinthTop, (colR + 6 * s) * 2, t3BaseH);
  const coal = c.createRadialGradient(fireX, fireY + 3 * s, 1, fireX, fireY, 15 * s);
  coal.addColorStop(0, 'rgba(242,136,74,0.38)'); coal.addColorStop(0.5, 'rgba(182,76,52,0.12)'); coal.addColorStop(1, 'rgba(140,56,44,0)');
  c.fillStyle = coal; c.beginPath(); c.arc(fireX, fireY, 15 * s, 0, Math.PI * 2); c.fill();
  for (let i = 0; i < 7; i++) {
    const u = i / 6, sr = (7 + u * 24) * s, sg = c.createRadialGradient(fireX + (6 + u * 88) * s, fireY - (14 + u * 78) * s, 1, fireX + (6 + u * 88) * s, fireY - (14 + u * 78) * s, sr);
    sg.addColorStop(0, `rgba(218,186,176,${(0.10 * (1 - u)).toFixed(3)})`); sg.addColorStop(1, 'rgba(180,150,148,0)');
    c.fillStyle = sg; c.beginPath(); c.arc(fireX + (6 + u * 88) * s, fireY - (14 + u * 78) * s, sr, 0, Math.PI * 2); c.fill();
  }
  [-0.96, -0.66, -0.26, 0.26, 0.66, 0.96].forEach((fl, idx) => {
    const cx = towerX + colR * fl, cw = (idx === 0 || idx === 5 ? 5.2 : 4.1) * s;
    c.fillStyle = idx === 0 || idx === 5 ? '#151017' : 'rgba(22,16,22,0.90)'; c.fillRect(cx - cw * 0.5, colTop + 5 * s, cw, colH - 9 * s);
    c.fillStyle = 'rgba(255,212,154,0.45)'; c.fillRect(cx + cw * 0.25, colTop + 6 * s, 1.15 * s, colH - 11 * s);
    c.fillStyle = '#251C21'; c.fillRect(cx - cw * 0.82, colTop + 1 * s, cw * 1.64, 4.5 * s); c.fillRect(cx - cw * 0.80, t3PlinthTop - 4.5 * s, cw * 1.60, 4.5 * s);
  });
  c.fillStyle = '#231A20'; c.fillRect(towerX - colR - 8 * s, colTop - 4 * s, (colR + 8 * s) * 2, 7.5 * s);
  c.fillStyle = stone(towerX - colR - 4 * s, towerX + colR + 4 * s);
  c.beginPath(); c.moveTo(towerX - colR - 4 * s, domeBaseY); c.quadraticCurveTo(towerX - colR * 0.62, domeTopY + 8 * s, towerX, domeTopY);
  c.quadraticCurveTo(towerX + colR * 0.62, domeTopY + 8 * s, towerX + colR + 4 * s, domeBaseY); c.closePath(); c.fill();
  c.strokeStyle = 'rgba(255,214,156,0.54)'; c.lineWidth = 1.2 * s;
  c.beginPath(); c.moveTo(towerX, domeTopY); c.quadraticCurveTo(towerX + colR * 0.62, domeTopY + 8 * s, towerX + colR + 4 * s, domeBaseY); c.stroke();

  // Full dark classical statue figure on the dome (matching night's monumental silhouette, not a bare spike)
  const stY = domeTopY - 2 * s;
  c.fillStyle = '#191318';
  c.fillRect(towerX - 10 * s, stY - 8 * s, 20 * s, 9 * s);
  c.beginPath();
  c.moveTo(towerX - 7.5 * s, stY - 8 * s); c.lineTo(towerX - 6.5 * s, stY - 26 * s);
  c.lineTo(towerX - 9.5 * s, stY - 38 * s); c.lineTo(towerX - 4.5 * s, stY - 45 * s);
  c.lineTo(towerX + 5.5 * s, stY - 45 * s); c.lineTo(towerX + 9.5 * s, stY - 35 * s);
  c.lineTo(towerX + 7.2 * s, stY - 22 * s); c.lineTo(towerX + 7.8 * s, stY - 8 * s);
  c.closePath(); c.fill();
  c.beginPath(); c.arc(towerX, stY - 50.5 * s, 5.0 * s, 0, Math.PI * 2); c.fill();
  c.strokeStyle = 'rgba(255,214,156,0.52)'; c.lineWidth = 1.15 * s;
  c.beginPath();
  c.moveTo(towerX + 6.5 * s, stY - 43 * s); c.lineTo(towerX + 9.5 * s, stY - 35 * s); c.lineTo(towerX + 7.5 * s, stY - 9 * s);
  c.moveTo(towerX + 10.5 * s, stY - 8 * s); c.lineTo(towerX + 10.5 * s, stY - 60 * s);
  c.moveTo(towerX + 7.6 * s, stY - 55 * s); c.lineTo(towerX + 7.6 * s, stY - 62 * s);
  c.moveTo(towerX + 13.4 * s, stY - 55 * s); c.lineTo(towerX + 13.4 * s, stY - 62 * s);
  c.moveTo(towerX + 7.6 * s, stY - 55 * s); c.lineTo(towerX + 13.4 * s, stY - 55 * s);
  c.stroke();
  return off;
}

export function createPharosSunrise(canvas, { reducedMotion = false } = {}) {
  const ctx = canvas.getContext('2d', { alpha: false });
  let dpr = 1, L = null, skyTex = null, towerTex = null, raf = 0, running = false, startMs = 0, elapsed = 0;

  function resize() {
    dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    const W = Math.max(320, Math.round(canvas.clientWidth || window.innerWidth));
    const H = Math.max(240, Math.round(canvas.clientHeight || window.innerHeight));
    canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
    L = layoutOf(W, H); skyTex = buildSky(L); towerTex = buildTowerLayer(L, dpr);
  }

  function renderAt(t) {
    if (!L || !skyTex) resize();
    const { W, H, horizonY, scale: s, sunX, sunR } = L, seaH = H - horizonY;
    // Only the sun climbs gently a little and the water warms while one watches; nothing else moves.
    const climb = smoothstep(0, 6.5, clamp(t, 0, 7));
    const sunY = horizonY + mix(18 * s, -6 * s, climb);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.drawImage(skyTex, 0, 0, W, horizonY + 2);

    // Rising sun melting smoothly into golden morning atmosphere
    ctx.save(); ctx.beginPath(); ctx.rect(0, 0, W, horizonY); ctx.clip();
    const veil = ctx.createRadialGradient(sunX, horizonY, sunR * 0.4, sunX, horizonY, W * mix(0.45, 0.56, climb));
    veil.addColorStop(0, `rgba(255,242,202,${mix(0.68, 0.84, climb).toFixed(3)})`);
    veil.addColorStop(0.22, `rgba(252,206,132,${mix(0.38, 0.50, climb).toFixed(3)})`);
    veil.addColorStop(0.52, 'rgba(222,126,96,0.16)'); veil.addColorStop(1, 'rgba(130,62,82,0)');
    ctx.fillStyle = veil; ctx.fillRect(0, 0, W, horizonY);
    const disc = ctx.createRadialGradient(sunX, sunY - sunR * 0.12, 2, sunX, sunY, sunR * 1.45);
    disc.addColorStop(0, 'rgba(255,253,240,1)'); disc.addColorStop(0.46, 'rgba(255,245,214,0.96)');
    disc.addColorStop(0.62, 'rgba(255,224,158,0.72)'); disc.addColorStop(0.80, 'rgba(248,184,114,0.28)'); disc.addColorStop(1, 'rgba(235,146,94,0)');
    ctx.fillStyle = disc; ctx.beginPath(); ctx.arc(sunX, sunY, sunR * 1.45, 0, Math.PI * 2); ctx.fill();
    ctx.restore();

    // Sea warming gently under the rising sun
    const seaBg = ctx.createLinearGradient(0, horizonY, 0, H);
    seaBg.addColorStop(0, '#1B1622'); seaBg.addColorStop(0.18, '#14111B'); seaBg.addColorStop(0.58, '#0D0B13'); seaBg.addColorStop(1, '#08070B');
    ctx.fillStyle = seaBg; ctx.fillRect(0, horizonY, W, seaH);
    const wGlow = ctx.createRadialGradient(sunX, horizonY + 12, 16, sunX, horizonY + seaH * 0.36, W * mix(0.34, 0.44, climb));
    wGlow.addColorStop(0, `rgba(255,224,154,${mix(0.32, 0.48, climb).toFixed(3)})`);
    wGlow.addColorStop(0.38, `rgba(232,146,94,${mix(0.14, 0.22, climb).toFixed(3)})`); wGlow.addColorStop(1, 'rgba(40,22,34,0)');
    ctx.fillStyle = wGlow; ctx.fillRect(0, horizonY, W, seaH);

    const rowCount = 74;
    const swellY = (x, yBase, tp, seed) => yBase + Math.sin(x * (0.0085 - tp * 0.004) + seed) * mix(0.45, 3.4, tp);
    ctx.lineCap = 'round';
    for (let i = 1; i <= rowCount; i++) {
      const tp = Math.pow(clamp(i / rowCount + (hash2(i, 41.3) - 0.5) * 0.009, 0.002, 1), 1.98);
      const yBase = horizonY + tp * seaH, seed = hash2(i, 9.7) * 80;
      const pathHalfW = mix(W * 0.08, W * mix(0.30, 0.39, climb), Math.pow(tp, 0.72));
      let x = -((seed * 2.3) % 160), segIdx = 0;
      while (x < W) {
        const shv = hash2(segIdx * 3.7 + seed, i * 4.1);
        const seg = shv < 0.26 ? mix(12, 34, tp) : shv < 0.70 ? mix(32, 90, tp) : mix(80, 190, tp);
        const xm = x + seg * 0.5, dx = (xm - sunX) / pathHalfW;
        const env = Math.max(Math.exp(-dx * dx * 1.45), Math.exp(-Math.pow((xm - sunX) / (pathHalfW * 2.1), 2)) * (1 - tp * 0.55) * 0.30);
        if (env > 0.04) {
          const patch = fbm(xm * 0.0045 + 1.7, yBase * 0.015 + 3.2);
          const gAmt = clamp(env * smoothstep(0.26, 0.68, patch + env * 0.24) * mix(0.84, 1.08, climb), 0, 1);
          if (gAmt > 0.05) {
            const r = Math.round(mix(216, 255, gAmt)), g = Math.round(mix(126, 242, gAmt)), b = Math.round(mix(96, 196, gAmt));
            const a = clamp(0.16 + gAmt * 0.82, 0.14, 0.96).toFixed(3);
            const gx = ctx.createLinearGradient(x, 0, x + seg, 0);
            gx.addColorStop(0, `rgba(${r},${g},${b},0)`); gx.addColorStop(0.2, `rgba(${r},${g},${b},${a})`);
            gx.addColorStop(0.8, `rgba(${r},${g},${b},${a})`); gx.addColorStop(1, `rgba(${r},${g},${b},0)`);
            ctx.strokeStyle = gx; ctx.lineWidth = mix(0.8, 2.7, tp) * (0.65 + gAmt * 0.6);
            ctx.beginPath(); ctx.moveTo(x, swellY(x, yBase, tp, seed)); ctx.lineTo(xm, swellY(xm, yBase, tp, seed)); ctx.lineTo(x + seg, swellY(x + seg, yBase, tp, seed)); ctx.stroke();
          }
        }
        x += seg + mix(12, 64, tp) * (0.35 + hash2(i * 5.1, segIdx * 2.7) * 0.95);
        segIdx++;
      }
    }
    ctx.drawImage(towerTex, 0, 0, W, H);
  }

  function frame(now) {
    if (!running) return;
    elapsed = (now - startMs) / 1000;
    renderAt(elapsed);
    if (elapsed < 7.5) raf = requestAnimationFrame(frame); else running = false;
  }
  const start = (fromSec = 0) => {
    elapsed = fromSec;
    if (reducedMotion) { renderAt(2.8); return; }
    running = true; startMs = performance.now() - elapsed * 1000; raf = requestAnimationFrame(frame);
  };
  const pause = () => { running = false; if (raf) { cancelAnimationFrame(raf); raf = 0; } };
  const onVis = () => { if (document.hidden) pause(); else if (!reducedMotion && elapsed < 7.5) start(elapsed); };
  const onResize = () => { resize(); renderAt(reducedMotion ? 2.8 : elapsed); };
  document.addEventListener('visibilitychange', onVis);
  window.addEventListener('resize', onResize);
  resize();

  return {
    start, renderAt: (t) => { elapsed = t; renderAt(t); }, pause,
    destroy() { pause(); document.removeEventListener('visibilitychange', onVis); window.removeEventListener('resize', onResize); skyTex = towerTex = null; },
  };
}
