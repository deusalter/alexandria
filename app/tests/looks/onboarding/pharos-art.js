// Procedural copperplate engraving, mezzotint Pharos beam, engraved Mediterranean sea
// (night intaglio, Mordant enamel waves, Legenda coloured-pencil waves), classical engraved
// ships, and rising Cloisonné / Uranographia sky for Direction 4: The Pharos.
// Passed directly to Playwright page.evaluate (100% CSP-safe, zero external assets).

export function runPharosDraws(draws) {
  function mulberry32(a) {
    return function () {
      let t = (a += 0x6D2B79F5);
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function hash2(x, y) {
    let n = Math.sin(x * 127.1 + y * 311.7) * 43758.5453123;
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
    let s = 0, amp = 0.5, f = 1;
    for (let i = 0; i < 4; i++) {
      s += amp * vnoise(x * f, y * f);
      f *= 2.04;
      amp *= 0.5;
    }
    return s;
  }
  function hexRgb(hex) {
    const h = hex.replace('#', '');
    return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
  }
  function mix(a, b, t) { return a + (b - a) * t; }
  function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }
  function smoothstep(e0, e1, x) {
    const t = clamp((x - e0) / (e1 - e0), 0, 1);
    return t * t * (3 - 2 * t);
  }

  // Subtle copperplate plate-mark & fine intaglio paper/plate stipple
  function drawPlateMark(ctx, W, H, light = false) {
    const m = 22;
    ctx.save();
    ctx.strokeStyle = light ? 'rgba(36, 32, 28, 0.14)' : 'rgba(218, 184, 134, 0.13)';
    ctx.lineWidth = 0.9;
    ctx.strokeRect(m, m, W - m * 2, H - m * 2);
    ctx.strokeStyle = light ? 'rgba(255, 255, 255, 0.45)' : 'rgba(0, 0, 0, 0.45)';
    ctx.strokeRect(m + 1, m + 1, W - m * 2 - 2, H - m * 2 - 2);
    // Fine registration burin hairlines at corners
    const tick = 10;
    ctx.strokeStyle = light ? 'rgba(36, 32, 28, 0.20)' : 'rgba(226, 192, 138, 0.18)';
    ctx.lineWidth = 0.75;
    [[m, m, 1, 1], [W - m, m, -1, 1], [m, H - m, 1, -1], [W - m, H - m, -1, -1]].forEach(([x, y, dx, dy]) => {
      ctx.beginPath();
      ctx.moveTo(x - dx * 5, y); ctx.lineTo(x + dx * tick, y);
      ctx.moveTo(x, y - dy * 5); ctx.lineTo(x, y + dy * tick);
      ctx.stroke();
    });
    ctx.restore();
  }

  // Fine copperplate night sky with ruled horizontal sky-burin lines and drypoint stars
  function drawEngravedNightSky(ctx, W, H, horizonY, lampX, lampY, opts = {}) {
    const rng = mulberry32(opts.seed || 701);
    const skyGrad = ctx.createLinearGradient(0, 0, 0, horizonY);
    skyGrad.addColorStop(0, '#050404');
    skyGrad.addColorStop(0.55, '#0B0908');
    skyGrad.addColorStop(0.86, '#14100C');
    skyGrad.addColorStop(1, '#1D1610');
    ctx.fillStyle = skyGrad;
    ctx.fillRect(0, 0, W, horizonY + 2);

    // Subtle atmospheric warmth along the horizon around the Pharos
    const hGlow = ctx.createRadialGradient(lampX, horizonY, 20, lampX, horizonY, W * 0.55);
    hGlow.addColorStop(0, 'rgba(176, 112, 54, 0.17)');
    hGlow.addColorStop(0.45, 'rgba(92, 62, 36, 0.08)');
    hGlow.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = hGlow;
    ctx.fillRect(0, 0, W, horizonY + 2);

    // Ruled horizontal engraving sky lines (classic 17th-century copperplate burin sky)
    ctx.save();
    let y = 8;
    let row = 0;
    while (y < horizonY - 2) {
      const t = y / horizonY;
      const step = mix(3.2, 6.4, Math.pow(t, 1.35));
      const baseAlpha = mix(0.11, 0.055, t);
      ctx.lineWidth = mix(0.65, 0.45, t);
      const segs = 48;
      const segW = W / segs;
      for (let s = 0; s < segs; s++) {
        const sx = s * segW;
        const mx = sx + segW * 0.5;
        const n = fbm(mx * 0.0024 + row * 0.03, y * 0.006);
        const distLamp = Math.hypot(mx - lampX, y - lampY);
        const nearLamp = smoothstep(320, 40, distLamp);
        const cloudBreak = smoothstep(0.32, 0.72, n);
        const alpha = baseAlpha * (0.45 + 0.85 * cloudBreak) * (1 - nearLamp * 0.65);
        if (alpha < 0.012) continue;
        // Slight warm copper lift near lamp
        const r = Math.round(mix(124, 224, nearLamp));
        const g = Math.round(mix(108, 178, nearLamp));
        const b = Math.round(mix(92, 118, nearLamp));
        ctx.strokeStyle = `rgba(${r},${g},${b},${alpha.toFixed(3)})`;
        ctx.beginPath();
        ctx.moveTo(sx + 1, y + (n - 0.5) * 1.1);
        ctx.lineTo(sx + segW - 1.5, y + (n - 0.5) * 1.1);
        ctx.stroke();
      }
      y += step;
      row++;
    }

    // Subtle engraved cloud bands high above the sea
    for (let i = 0; i < 18; i++) {
      const cx = rng() * W;
      const cy = horizonY * (0.14 + rng() * 0.68);
      const cw = 180 + rng() * 340;
      const ch = 14 + rng() * 26;
      const cg = ctx.createRadialGradient(cx, cy, 4, cx, cy, cw * 0.5);
      cg.addColorStop(0, 'rgba(32, 26, 21, 0.34)');
      cg.addColorStop(1, 'rgba(12, 10, 8, 0)');
      ctx.fillStyle = cg;
      ctx.beginPath();
      ctx.ellipse(cx, cy, cw * 0.5, ch, 0, 0, Math.PI * 2);
      ctx.fill();
    }

    // Drypoint stars (quiet, etched pinpricks — never flashy)
    const starCount = opts.starCount ?? 115;
    for (let i = 0; i < starCount; i++) {
      const sx = 32 + rng() * (W - 64);
      const sy = 28 + Math.pow(rng(), 1.35) * (horizonY * 0.76);
      const distLamp = Math.hypot(sx - lampX, sy - lampY);
      if (distLamp < 150) continue;
      const mag = rng();
      const alpha = (0.18 + mag * 0.42) * smoothstep(140, 420, distLamp) * (1 - (sy / horizonY) * 0.55);
      const rad = mag > 0.9 ? 1.5 : mag > 0.65 ? 1.0 : 0.65;
      ctx.fillStyle = `rgba(238, 224, 198, ${alpha.toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(sx, sy, rad, 0, Math.PI * 2);
      ctx.fill();
      if (mag > 0.92) {
        ctx.strokeStyle = `rgba(238, 224, 198, ${(alpha * 0.55).toFixed(3)})`;
        ctx.lineWidth = 0.6;
        ctx.beginPath();
        ctx.moveTo(sx - 5.5, sy); ctx.lineTo(sx + 5.5, sy);
        ctx.moveTo(sx, sy - 5.5); ctx.lineTo(sx, sy + 5.5);
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  // Classical 3-tiered Pharos of Alexandria + rocky Heptastadion mole in copperplate engraving
  function drawPharosTower(ctx, W, H, baseX, horizonY, scale = 1, opts = {}) {
    const s = scale;
    const totalH = 355 * s;
    const baseW = 72 * s;
    const moleY = horizonY + 12 * s;
    const lampCenterY = moleY - totalH * 0.915;

    ctx.save();
    // 1. Rocky breakwater mole (Heptastadion) stretching from left edge
    ctx.beginPath();
    ctx.moveTo(0, moleY + 16 * s);
    ctx.lineTo(0, moleY - 12 * s);
    ctx.quadraticCurveTo(baseX * 0.35, moleY - 16 * s, baseX * 0.68, moleY - 11 * s);
    ctx.lineTo(baseX - baseW * 0.72, moleY - 8 * s);
    ctx.lineTo(baseX + baseW * 0.72, moleY - 7 * s);
    ctx.quadraticCurveTo(baseX + baseW * 1.18, moleY + 2 * s, baseX + baseW * 1.48, moleY + 9 * s);
    ctx.lineTo(baseX + baseW * 1.65, moleY + 14 * s);
    ctx.lineTo(0, moleY + 18 * s);
    ctx.closePath();
    const moleGrad = ctx.createLinearGradient(0, moleY - 16 * s, 0, moleY + 16 * s);
    moleGrad.addColorStop(0, '#1C1611');
    moleGrad.addColorStop(0.55, '#0F0C09');
    moleGrad.addColorStop(1, '#070504');
    ctx.fillStyle = moleGrad;
    ctx.fill();

    // Engraved masonry & rock hatching on the mole
    ctx.strokeStyle = 'rgba(202, 168, 124, 0.24)';
    ctx.lineWidth = 0.75 * s;
    for (let x = 8; x < baseX + baseW * 1.35; x += 7 * s) {
      const rim = x < baseX + baseW * 0.75 ? moleY - 9 * s : moleY + (x - (baseX + baseW * 0.75)) * 0.22 - 7 * s;
      ctx.beginPath();
      ctx.moveTo(x, rim);
      ctx.lineTo(x - 4 * s, rim + 14 * s);
      ctx.stroke();
    }
    // Bright copper-white surf stipple kissing the breakwater waterline
    ctx.strokeStyle = 'rgba(235, 206, 156, 0.32)';
    ctx.lineWidth = 0.85 * s;
    for (let x = 4; x < baseX + baseW * 1.65; x += 14 * s) {
      const len = (5 + hash2(x, 11) * 9) * s;
      ctx.beginPath();
      ctx.moveTo(x, moleY + 12 * s + hash2(x, 3) * 3 * s);
      ctx.lineTo(x + len, moleY + 12 * s + hash2(x, 3) * 3 * s);
      ctx.stroke();
    }

    // 2. Stepped podium base
    const podTop = moleY - 26 * s;
    const drawBlock = (x, y, bw, tw, h, litRight = true) => {
      // Main dark-warm limestone body
      ctx.beginPath();
      ctx.moveTo(x - bw / 2, y);
      ctx.lineTo(x - tw / 2, y - h);
      ctx.lineTo(x + tw / 2, y - h);
      ctx.lineTo(x + bw / 2, y);
      ctx.closePath();
      const g = ctx.createLinearGradient(x - bw / 2, y, x + bw / 2, y);
      g.addColorStop(0, '#0D0A08');
      g.addColorStop(0.58, '#1A140F');
      g.addColorStop(0.86, '#3A2C1F');
      g.addColorStop(1, litRight ? '#6E5134' : '#2C2118');
      ctx.fillStyle = g;
      ctx.fill();

      // Engraved ashlar horizontal courses
      const courses = Math.max(4, Math.round(h / (7.5 * s)));
      for (let i = 1; i < courses; i++) {
        const f = i / courses;
        const cy = y - f * h;
        const half = mix(bw, tw, f) * 0.5;
        ctx.strokeStyle = 'rgba(222, 184, 132, 0.16)';
        ctx.lineWidth = 0.65 * s;
        ctx.beginPath();
        ctx.moveTo(x - half + 1, cy);
        ctx.lineTo(x + half - 1, cy);
        ctx.stroke();
      }
      // Vertical intaglio shadow hatching on left (unlit) face
      ctx.strokeStyle = 'rgba(6, 5, 4, 0.55)';
      ctx.lineWidth = 0.8 * s;
      for (let k = 0; k < 7; k++) {
        const u = -0.46 + k * 0.085;
        ctx.beginPath();
        ctx.moveTo(x + bw * u, y - 1);
        ctx.lineTo(x + tw * u, y - h + 1);
        ctx.stroke();
      }
      // Lit right-edge highlight stroke (copperplate rim light from lamp)
      ctx.strokeStyle = 'rgba(244, 206, 146, 0.44)';
      ctx.lineWidth = 1.0 * s;
      ctx.beginPath();
      ctx.moveTo(x + bw / 2, y);
      ctx.lineTo(x + tw / 2, y - h);
      ctx.stroke();
      // Left outer contour
      ctx.strokeStyle = 'rgba(182, 148, 108, 0.25)';
      ctx.lineWidth = 0.75 * s;
      ctx.beginPath();
      ctx.moveTo(x - bw / 2, y);
      ctx.lineTo(x - tw / 2, y - h);
      ctx.stroke();
    };

    // Podium
    drawBlock(baseX, moleY - 5 * s, baseW * 1.28, baseW * 1.14, 21 * s);
    // Tier 1: Square slightly battered tower
    const t1H = totalH * 0.48;
    const t1Top = podTop - t1H;
    drawBlock(baseX, podTop, baseW, baseW * 0.78, t1H);
    // Recessed slit windows on Tier 1
    for (let i = 0; i < 3; i++) {
      const wy = podTop - t1H * (0.28 + i * 0.24);
      ctx.fillStyle = '#070504';
      ctx.fillRect(baseX - 2.2 * s, wy - 7 * s, 4.4 * s, 11 * s);
      ctx.fillStyle = 'rgba(242, 184, 96, 0.42)';
      ctx.fillRect(baseX - 1.1 * s, wy - 5 * s, 2.2 * s, 7 * s);
    }
    // Tier 1 cornice & corner acroteria
    ctx.fillStyle = '#302319';
    ctx.fillRect(baseX - baseW * 0.44, t1Top - 5 * s, baseW * 0.88, 6 * s);
    ctx.strokeStyle = 'rgba(246, 210, 152, 0.56)';
    ctx.lineWidth = 0.9 * s;
    ctx.beginPath();
    ctx.moveTo(baseX - baseW * 0.44, t1Top - 5 * s);
    ctx.lineTo(baseX + baseW * 0.44, t1Top - 5 * s);
    ctx.stroke();
    // Subtle corner pedestals/statuettes on parapet
    [-0.41, 0.41].forEach((off) => {
      ctx.fillStyle = '#241B14';
      ctx.fillRect(baseX + baseW * off - 2 * s, t1Top - 13 * s, 4 * s, 8 * s);
    });

    // Tier 2: Octagonal drum
    const t2H = totalH * 0.25;
    const t2Base = t1Top - 5 * s;
    const t2Top = t2Base - t2H;
    drawBlock(baseX, t2Base, baseW * 0.66, baseW * 0.56, t2H);
    // Octagon facet ridge lines
    ctx.strokeStyle = 'rgba(232, 194, 138, 0.26)';
    ctx.lineWidth = 0.75 * s;
    [-0.14, 0.14].forEach((f) => {
      ctx.beginPath();
      ctx.moveTo(baseX + baseW * f, t2Base);
      ctx.lineTo(baseX + baseW * f * 0.85, t2Top);
      ctx.stroke();
    });
    // Tier 2 cornice & gallery rail
    ctx.fillStyle = '#3A2B1F';
    ctx.fillRect(baseX - baseW * 0.34, t2Top - 4.5 * s, baseW * 0.68, 5 * s);
    ctx.strokeStyle = 'rgba(255, 224, 166, 0.72)';
    ctx.lineWidth = 1.0 * s;
    ctx.beginPath();
    ctx.moveTo(baseX - baseW * 0.34, t2Top - 4.5 * s);
    ctx.lineTo(baseX + baseW * 0.34, t2Top - 4.5 * s);
    ctx.stroke();

    // Tier 3: Open cylindrical peristyle tholos (columns around the burning lamp)
    const t3Base = t2Top - 4.5 * s;
    const t3H = totalH * 0.145;
    const t3Top = t3Base - t3H;
    const tholosR = baseW * 0.25;
    const lampY = t3Base - t3H * 0.50;

    // Warm inner fireglow behind the columns
    const fireGlow = ctx.createRadialGradient(baseX, lampY, 2 * s, baseX, lampY, tholosR * 2.2);
    fireGlow.addColorStop(0, 'rgba(255, 251, 232, 0.98)');
    fireGlow.addColorStop(0.32, 'rgba(250, 206, 122, 0.85)');
    fireGlow.addColorStop(0.68, 'rgba(208, 122, 48, 0.34)');
    fireGlow.addColorStop(1, 'rgba(180, 96, 36, 0)');
    ctx.fillStyle = fireGlow;
    ctx.beginPath();
    ctx.arc(baseX, lampY, tholosR * 2.2, 0, Math.PI * 2);
    ctx.fill();

    // Slender peristyle columns silhouetted in front of the fire
    const colOffsets = [-0.94, -0.56, -0.18, 0.18, 0.56, 0.94];
    colOffsets.forEach((f, idx) => {
      const cx = baseX + tholosR * f;
      const isOuter = idx === 0 || idx === colOffsets.length - 1;
      ctx.fillStyle = isOuter ? '#1B140E' : 'rgba(28, 20, 14, 0.82)';
      ctx.fillRect(cx - 1.35 * s, t3Top, 2.7 * s, t3H);
      // Warm rim reflection on inner edge of column
      ctx.fillStyle = 'rgba(255, 228, 168, 0.58)';
      ctx.fillRect(cx + (f < 0 ? 1.0 * s : -1.3 * s), t3Top + 2 * s, 0.7 * s, t3H - 4 * s);
    });

    // Cupola dome & classical finial above the tholos
    ctx.beginPath();
    ctx.moveTo(baseX - tholosR * 1.15, t3Top + 1 * s);
    ctx.lineTo(baseX + tholosR * 1.15, t3Top + 1 * s);
    ctx.lineTo(baseX + tholosR * 1.02, t3Top - 4 * s);
    ctx.quadraticCurveTo(baseX + tholosR * 0.72, t3Top - 25 * s, baseX, t3Top - 30 * s);
    ctx.quadraticCurveTo(baseX - tholosR * 0.72, t3Top - 25 * s, baseX - tholosR * 1.02, t3Top - 4 * s);
    ctx.closePath();
    const domeG = ctx.createLinearGradient(baseX - tholosR, t3Top, baseX + tholosR, t3Top);
    domeG.addColorStop(0, '#0E0B08');
    domeG.addColorStop(0.65, '#251C14');
    domeG.addColorStop(1, '#64482D');
    ctx.fillStyle = domeG;
    ctx.fill();
    ctx.strokeStyle = 'rgba(244, 206, 144, 0.45)';
    ctx.lineWidth = 0.85 * s;
    ctx.stroke();

    // Finial spire
    ctx.strokeStyle = 'rgba(232, 198, 144, 0.55)';
    ctx.lineWidth = 1.1 * s;
    ctx.beginPath();
    ctx.moveTo(baseX, t3Top - 30 * s);
    ctx.lineTo(baseX, t3Top - 48 * s);
    ctx.stroke();
    ctx.fillStyle = '#E8C688';
    ctx.beginPath();
    ctx.arc(baseX, t3Top - 40 * s, 2.2 * s, 0, Math.PI * 2);
    ctx.fill();

    // 3. The lit incandescent lamp flame + delicate engraved mezzotint radiance
    if (!opts.skipLampHalo) {
      const haloR = (opts.haloScale || 1) * 260 * s;
      const halo = ctx.createRadialGradient(baseX, lampY, 2, baseX, lampY, haloR);
      halo.addColorStop(0, 'rgba(255, 250, 232, 0.95)');
      halo.addColorStop(0.08, 'rgba(252, 214, 134, 0.62)');
      halo.addColorStop(0.24, 'rgba(218, 142, 66, 0.24)');
      halo.addColorStop(0.55, 'rgba(156, 92, 42, 0.08)');
      halo.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.fillStyle = halo;
      ctx.beginPath();
      ctx.arc(baseX, lampY, haloR, 0, Math.PI * 2);
      ctx.fill();

      // Delicate burin radial rays (classical printmaking light-aura, never cheesy lens flare)
      const rayCount = 36;
      for (let i = 0; i < rayCount; i++) {
        const a = (i / rayCount) * Math.PI * 2 + 0.07;
        const len = (54 + (i % 3 === 0 ? 78 : i % 2 === 0 ? 44 : 24)) * s * (opts.haloScale || 1);
        const rg = ctx.createLinearGradient(baseX, lampY, baseX + Math.cos(a) * len, lampY + Math.sin(a) * len);
        rg.addColorStop(0, 'rgba(255, 240, 198, 0.34)');
        rg.addColorStop(0.45, 'rgba(235, 184, 108, 0.10)');
        rg.addColorStop(1, 'rgba(235, 184, 108, 0)');
        ctx.strokeStyle = rg;
        ctx.lineWidth = i % 3 === 0 ? 0.9 : 0.55;
        ctx.beginPath();
        ctx.moveTo(baseX + Math.cos(a) * 14 * s, lampY + Math.sin(a) * 14 * s);
        ctx.lineTo(baseX + Math.cos(a) * len, lampY + Math.sin(a) * len);
        ctx.stroke();
      }

      // Bright mirror-heart core
      ctx.fillStyle = '#FFFDF4';
      ctx.beginPath();
      ctx.arc(baseX, lampY, 6.5 * s, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.restore();
    return { x: baseX, y: lampY, moleY };
  }

  // Volumetric mezzotint Pharos beam (4 optical layers + engraved ray lines + dust motes)
  function drawPharosBeam(ctx, lx, ly, angleRad, spreadRad, length, opts = {}) {
    const intensity = opts.intensity ?? 1;
    const warmHex = opts.warmColor || '#F6C97E';
    const [wr, wg, wb] = hexRgb(warmHex);
    const rng = mulberry32(opts.seed || 991);

    ctx.save();
    ctx.globalCompositeOperation = 'screen';

    // Layer 1: Wide atmospheric scatter cone
    const wideSpread = spreadRad * 1.48;
    const x1w = lx + Math.cos(angleRad - wideSpread) * length;
    const y1w = ly + Math.sin(angleRad - wideSpread) * length;
    const x2w = lx + Math.cos(angleRad + wideSpread) * length;
    const y2w = ly + Math.sin(angleRad + wideSpread) * length;
    const g1 = ctx.createLinearGradient(lx, ly, lx + Math.cos(angleRad) * length, ly + Math.sin(angleRad) * length);
    g1.addColorStop(0, `rgba(${wr},${wg},${wb},${(0.28 * intensity).toFixed(3)})`);
    g1.addColorStop(0.25, `rgba(${wr},${wg},${wb},${(0.14 * intensity).toFixed(3)})`);
    g1.addColorStop(0.68, `rgba(${wr},${wg},${wb},${(0.055 * intensity).toFixed(3)})`);
    g1.addColorStop(1, `rgba(${wr},${wg},${wb},0)`);
    ctx.beginPath();
    ctx.moveTo(lx, ly);
    ctx.lineTo(x1w, y1w);
    ctx.lineTo(x2w, y2w);
    ctx.closePath();
    ctx.fillStyle = g1;
    ctx.fill();

    // Layer 2: Focused core optical cone
    const x1 = lx + Math.cos(angleRad - spreadRad) * length;
    const y1 = ly + Math.sin(angleRad - spreadRad) * length;
    const x2 = lx + Math.cos(angleRad + spreadRad) * length;
    const y2 = ly + Math.sin(angleRad + spreadRad) * length;
    const g2 = ctx.createLinearGradient(lx, ly, lx + Math.cos(angleRad) * length, ly + Math.sin(angleRad) * length);
    g2.addColorStop(0, `rgba(255, 248, 224, ${(0.56 * intensity).toFixed(3)})`);
    g2.addColorStop(0.18, `rgba(${wr},${wg},${wb},${(0.26 * intensity).toFixed(3)})`);
    g2.addColorStop(0.62, `rgba(${wr},${wg},${wb},${(0.11 * intensity).toFixed(3)})`);
    g2.addColorStop(1, `rgba(${wr},${wg},${wb},0)`);
    ctx.beginPath();
    ctx.moveTo(lx, ly);
    ctx.lineTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.closePath();
    ctx.fillStyle = g2;
    ctx.fill();

    // Layer 3: Mezzotint engraved drypoint rays inside the cone
    const rays = opts.rays ?? 38;
    for (let i = 0; i < rays; i++) {
      const f = (i / (rays - 1)) * 2 - 1; // -1..1
      const a = angleRad + f * spreadRad * 1.06 + (rng() - 0.5) * 0.008;
      const edgeFade = 1 - Math.pow(Math.abs(f), 1.7);
      const rLen = length * (0.68 + rng() * 0.34);
      const rg = ctx.createLinearGradient(lx, ly, lx + Math.cos(a) * rLen, ly + Math.sin(a) * rLen);
      const a0 = (0.14 + 0.16 * edgeFade) * intensity;
      rg.addColorStop(0, `rgba(255, 246, 218, ${a0.toFixed(3)})`);
      rg.addColorStop(0.42, `rgba(${wr},${wg},${wb},${(a0 * 0.45).toFixed(3)})`);
      rg.addColorStop(1, `rgba(${wr},${wg},${wb},0)`);
      ctx.strokeStyle = rg;
      ctx.lineWidth = i % 4 === 0 ? 1.15 : 0.65;
      ctx.beginPath();
      ctx.moveTo(lx + Math.cos(a) * 16, ly + Math.sin(a) * 16);
      ctx.lineTo(lx + Math.cos(a) * rLen, ly + Math.sin(a) * rLen);
      ctx.stroke();
    }

    // Layer 4: Floating sea-mist motes illuminated inside the beam
    const motes = opts.motes ?? 85;
    for (let i = 0; i < motes; i++) {
      const dist = 50 + Math.pow(rng(), 0.8) * length * 0.88;
      const f = (rng() * 2 - 1) * spreadRad * 0.92;
      const a = angleRad + f;
      const mx = lx + Math.cos(a) * dist;
      const my = ly + Math.sin(a) * dist;
      const fade = (1 - dist / length) * (1 - Math.abs(f) / spreadRad);
      const r = 0.6 + rng() * 1.4;
      ctx.fillStyle = `rgba(255, 244, 214, ${(fade * 0.42 * intensity).toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(mx, my, r, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.restore();
  }

  // Engraved copperplate Mediterranean sea (mode: 'night' | 'mordant-split' | 'legenda-split')
  function drawEngravedSea(ctx, W, H, horizonY, opts = {}) {
    const seaH = H - horizonY;
    const mode = opts.mode || 'night';
    const lampX = opts.lampX ?? W * 0.15;
    const beamFootX = opts.beamFootX ?? null; // x where sweeping beam hits water
    const beamFootW = opts.beamFootW ?? W * 0.24;
    const extraLights = opts.lights || []; // [{ x, w, strength, color }]
    const splitTopX = opts.splitTopX ?? W * 0.5;
    const splitBotX = opts.splitBotX ?? W * 0.44;
    const splitAtY = (y) => mix(splitTopX, splitBotX, clamp(y / H, 0, 1));

    // Base water fill
    ctx.save();
    if (mode === 'night') {
      const wg = ctx.createLinearGradient(0, horizonY, 0, H);
      wg.addColorStop(0, '#0D0A08');
      wg.addColorStop(0.28, '#080707');
      wg.addColorStop(1, '#040304');
      ctx.fillStyle = wg;
      ctx.fillRect(0, horizonY, W, seaH);
    } else if (mode === 'mordant-split') {
      // Day left (warm wove paper), Night right (obsidian copperplate)
      ctx.fillStyle = '#EAE0C8';
      ctx.fillRect(0, horizonY, W, seaH);
      ctx.beginPath();
      ctx.moveTo(splitAtY(horizonY), horizonY);
      ctx.lineTo(W, horizonY);
      ctx.lineTo(W, H);
      ctx.lineTo(splitAtY(H), H);
      ctx.closePath();
      const ng = ctx.createLinearGradient(0, horizonY, 0, H);
      ng.addColorStop(0, '#120E0B');
      ng.addColorStop(1, '#070505');
      ctx.fillStyle = ng;
      ctx.fill();
    } else if (mode === 'legenda-split') {
      ctx.fillStyle = '#ECECE5';
      ctx.fillRect(0, horizonY, W, seaH);
      ctx.beginPath();
      ctx.moveTo(splitAtY(horizonY), horizonY);
      ctx.lineTo(W, horizonY);
      ctx.lineTo(W, H);
      ctx.lineTo(splitAtY(H), H);
      ctx.closePath();
      const ng = ctx.createLinearGradient(0, horizonY, 0, H);
      ng.addColorStop(0, '#16131D');
      ng.addColorStop(1, '#0B0910');
      ctx.fillStyle = ng;
      ctx.fill();
    }

    // Crisp engraved horizon line
    ctx.strokeStyle = mode === 'night' ? 'rgba(218, 184, 134, 0.30)' : 'rgba(124, 102, 78, 0.35)';
    ctx.lineWidth = 0.85;
    ctx.beginPath();
    ctx.moveTo(0, horizonY + 0.5);
    ctx.lineTo(W, horizonY + 0.5);
    ctx.stroke();

    // Enamel wave facets for Mordant & Legenda split seas (before burin lines so lines engrave over them)
    if (mode === 'mordant-split' || mode === 'legenda-split') {
      const mDayPal = ['#A93E19', '#274764', '#27483B', '#B6812D', '#6E513A'];
      const mNightPal = ['#B84A20', '#2D5880', '#2A5B47', '#D69436', '#7E2A40'];
      const lDayPal = ['#2438C8', '#39A3DC', '#F3CD2B', '#CF2F72', '#57AB48'];
      const lNightPal = ['#6E84FF', '#45B8F0', '#F5D342', '#FF72AB', '#48D3A3'];
      const rows = 28;
      for (let r = 0; r < rows; r++) {
        const t0 = Math.pow(r / rows, 1.9);
        const t1 = Math.pow((r + 1) / rows, 1.9);
        const y0 = horizonY + t0 * seaH;
        const y1 = horizonY + t1 * seaH;
        const cellW = mix(34, 118, t0);
        const cols = Math.ceil(W / cellW) + 1;
        for (let c = 0; c < cols; c++) {
          const x0 = c * cellW + (r % 2) * cellW * 0.45 - 20;
          const xm = x0 + cellW * 0.5;
          const ym = (y0 + y1) * 0.5;
          const isNight = xm >= splitAtY(ym);
          const n = fbm(xm * 0.0042, r * 0.38);
          const pal = mode === 'mordant-split'
            ? (isNight ? mNightPal : mDayPal)
            : (isNight ? lNightPal : lDayPal);
          const colHex = pal[Math.floor(hash2(c + 7, r * 3 + 13) * pal.length)];
          const [cr, cg, cb] = hexRgb(colHex);
          const alpha = mode === 'mordant-split'
            ? (isNight ? (0.14 + n * 0.24) : (0.09 + n * 0.14))
            : (isNight ? (0.12 + n * 0.20) : (0.10 + n * 0.14));

          const crest = Math.sin(xm * 0.015 + r * 0.9) * mix(1.2, 5.5, t0);
          ctx.beginPath();
          ctx.moveTo(x0, y0 + crest);
          ctx.quadraticCurveTo(xm, y0 - crest * 0.6, x0 + cellW, y0 + crest * 0.7);
          ctx.lineTo(x0 + cellW * 0.94, y1 + crest * 0.5);
          ctx.quadraticCurveTo(xm, y1 - crest * 0.5, x0 + cellW * 0.06, y1 + crest * 0.8);
          ctx.closePath();
          ctx.fillStyle = `rgba(${cr},${cg},${cb},${alpha.toFixed(3)})`;
          ctx.fill();
          if (mode === 'mordant-split') {
            ctx.strokeStyle = isNight
              ? `rgba(226, 188, 122, ${(0.12 + n * 0.16).toFixed(3)})`
              : `rgba(58, 44, 32, ${(0.10 + n * 0.12).toFixed(3)})`;
            ctx.lineWidth = mix(0.45, 1.05, t0);
            ctx.stroke();
          }
        }
      }
    }

    // 130+ perspective-foreshortened engraved copperplate wave rows
    const rowCount = opts.rows || 132;
    for (let i = 1; i <= rowCount; i++) {
      const t = i / rowCount;
      const tp = Math.pow(t, 2.08);
      const yBase = horizonY + tp * seaH;
      const segLen = mix(10, 28, tp);
      const waveAmp = mix(0.6, 5.4, tp);
      const baseW = mix(0.55, 2.25, tp);

      for (let x = 0; x < W; x += segLen) {
        const xm = x + segLen * 0.5;
        const swell = Math.sin(xm * mix(0.022, 0.0085, tp) + i * 0.72) * 0.55
                    + Math.cos(xm * mix(0.041, 0.015, tp) - i * 0.48) * 0.45;
        const n = fbm(xm * 0.0055, tp * 8.5);
        const crest = (swell * 0.5 + 0.5) * 0.62 + n * 0.38; // 0 = dark trough, 1 = bright crest

        // Compute illumination from Pharos lamp reflection column + beam footprint + ship/spark lights
        const colHalfW = mix(24, 170, Math.pow(t, 1.35));
        const lampDist = Math.abs(xm - lampX) / colHalfW;
        const lampShimmer = Math.exp(-lampDist * lampDist * 1.45) * (0.45 + 0.55 * smoothstep(0.38, 0.85, crest));

        let beamLit = 0;
        if (beamFootX != null) {
          const bw = beamFootW * mix(0.65, 1.38, tp);
          const bd = (xm - beamFootX) / bw;
          beamLit = Math.exp(-bd * bd * 1.25) * (0.35 + 0.65 * smoothstep(0.30, 0.82, crest)) * (0.45 + 0.55 * (1 - tp * 0.45));
        }

        let extraLit = 0;
        for (const L of extraLights) {
          const lw = L.w * mix(0.55, 1.4, tp);
          const ld = (xm - L.x) / lw;
          const yDecay = L.yMax ? smoothstep(L.yMax, horizonY, yBase) : 1;
          extraLit = Math.max(extraLit, Math.exp(-ld * ld * 1.6) * L.strength * yDecay * (0.4 + 0.6 * smoothstep(0.35, 0.82, crest)));
        }

        const totalLit = clamp(lampShimmer * 0.92 + beamLit * 1.05 + extraLit, 0, 1.25);

        const y0 = yBase + Math.sin(x * 0.016 + i * 0.65) * waveAmp * (0.4 + n * 0.6);
        const y1 = yBase + Math.sin((x + segLen) * 0.016 + i * 0.65) * waveAmp * (0.4 + n * 0.6);

        if (mode === 'night') {
          // Dark engraved trough stroke OR illuminated gold-ivory crest glint
          if (totalLit > 0.16 && crest > 0.44) {
            const gAmt = clamp((totalLit - 0.12) * 1.15, 0, 1);
            const r = Math.round(mix(168, 255, gAmt));
            const g = Math.round(mix(120, 236, gAmt));
            const b = Math.round(mix(72, 186, gAmt));
            const alpha = clamp(0.20 + gAmt * 0.72 * (0.55 + 0.45 * crest), 0.14, 0.92);
            ctx.strokeStyle = `rgba(${r},${g},${b},${alpha.toFixed(3)})`;
            ctx.lineWidth = baseW * mix(0.55, 1.15, gAmt);
            ctx.beginPath();
            ctx.moveTo(x + 1, y0);
            ctx.lineTo(x + segLen * mix(0.55, 0.95, crest), y1);
            ctx.stroke();
          } else {
            // Subtle cool umber/iron burin wave line
            const alpha = mix(0.10, 0.34, 1 - crest) * mix(0.65, 1.0, tp);
            const r = Math.round(mix(92, 146, totalLit));
            const g = Math.round(mix(82, 118, totalLit));
            const b = Math.round(mix(74, 88, totalLit));
            ctx.strokeStyle = `rgba(${r},${g},${b},${alpha.toFixed(3)})`;
            ctx.lineWidth = baseW * mix(1.05, 0.45, crest);
            ctx.beginPath();
            ctx.moveTo(x, y0);
            ctx.lineTo(x + segLen * 0.92, y1);
            ctx.stroke();

            // Deep foreground intaglio cross-hatching inside dark wave troughs
            if (tp > 0.28 && crest < 0.36 && (Math.floor(x / segLen) + i) % 2 === 0) {
              ctx.strokeStyle = `rgba(128, 112, 96, ${(0.08 + (0.36 - crest) * 0.28).toFixed(3)})`;
              ctx.lineWidth = 0.6;
              ctx.beginPath();
              ctx.moveTo(x + 2, y0 - 1.5);
              ctx.lineTo(x + segLen * 0.45, y0 + mix(3, 8, tp));
              ctx.stroke();
            }
          }
        } else {
          // Mordant or Legenda split day/night sea
          const isNight = xm >= splitAtY(yBase);
          if (mode === 'mordant-split') {
            if (isNight) {
              const hot = clamp(totalLit, 0, 1);
              ctx.strokeStyle = hot > 0.25 && crest > 0.5
                ? `rgba(248, 212, 146, ${(0.28 + hot * 0.56).toFixed(3)})`
                : `rgba(196, 158, 110, ${(0.14 + (1 - crest) * 0.20).toFixed(3)})`;
            } else {
              ctx.strokeStyle = crest > 0.65
                ? `rgba(169, 62, 25, ${(0.18 + (crest - 0.5) * 0.32).toFixed(3)})`
                : `rgba(42, 34, 28, ${(0.18 + (1 - crest) * 0.28).toFixed(3)})`;
            }
            ctx.lineWidth = baseW * mix(0.85, 0.45, crest);
            ctx.beginPath();
            ctx.moveTo(x, y0);
            ctx.lineTo(x + segLen * 0.88, y1);
            ctx.stroke();
          } else {
            // Legenda: fine lamp-black pen line + coloured-pencil Admiralty/cerulean/yolk hatching
            if (isNight) {
              ctx.strokeStyle = crest > 0.62
                ? `rgba(141, 156, 255, ${(0.28 + crest * 0.35).toFixed(3)})`
                : `rgba(211, 204, 189, ${(0.14 + (1 - crest) * 0.20).toFixed(3)})`;
            } else {
              ctx.strokeStyle = crest > 0.66
                ? `rgba(36, 56, 200, ${(0.24 + (crest - 0.5) * 0.36).toFixed(3)})`
                : `rgba(36, 35, 43, ${(0.18 + (1 - crest) * 0.26).toFixed(3)})`;
            }
            ctx.lineWidth = baseW * mix(0.72, 0.42, crest);
            ctx.beginPath();
            ctx.moveTo(x, y0);
            ctx.lineTo(x + segLen * 0.9, y1);
            ctx.stroke();
            // Coloured-pencil diagonal nib strokes on selected wave crests
            if (crest > 0.58 && (Math.floor(x / segLen) + i) % 3 === 0) {
              ctx.strokeStyle = isNight
                ? 'rgba(245, 211, 66, 0.26)'
                : 'rgba(57, 163, 220, 0.30)';
              ctx.lineWidth = 1.05;
              ctx.beginPath();
              ctx.moveTo(x + 2, y0 + 1);
              ctx.lineTo(x + segLen * 0.55, y0 - 2.5);
              ctx.stroke();
            }
          }
        }
      }
    }
    ctx.restore();
  }

  // Classical 17th-century Blaeu/Hollar copperplate engraved ship on the horizon (NEVER cartoon/game-like)
  function drawEngravedShip(ctx, cx, waterY, scale = 1, opts = {}) {
    const s = scale;
    const lit = opts.lit ?? 0.65; // 0..1 how much Pharos beam touches the sails
    const laden = !!opts.laden; // sitting low & full in the harbour, sails half-brailed
    const facingLeft = opts.facingLeft !== false;
    const dir = facingLeft ? -1 : 1;

    ctx.save();
    ctx.translate(cx, waterY);

    const hullL = 132 * s;
    const hullH = (laden ? 16 : 19) * s;
    const sink = laden ? 4.5 * s : 0;

    // 1. Dark rippled water reflection directly beneath the hull
    for (let r = 0; r < 14; r++) {
      const ry = 3 * s + r * 3.2 * s;
      const rw = hullL * (0.48 - r * 0.025) * (0.85 + Math.sin(r * 1.9) * 0.15);
      ctx.strokeStyle = `rgba(4, 3, 3, ${(0.55 - r * 0.032).toFixed(3)})`;
      ctx.lineWidth = 1.8 * s;
      ctx.beginPath();
      ctx.moveTo(-rw, ry);
      ctx.lineTo(rw, ry);
      ctx.stroke();
      // Stern lantern shimmering reflection in water
      const lx = -dir * hullL * 0.44;
      const lrw = (3 + r * 1.1) * s;
      ctx.strokeStyle = `rgba(248, 206, 128, ${(0.38 * (1 - r / 14) * (0.5 + lit * 0.5)).toFixed(3)})`;
      ctx.lineWidth = 1.0 * s;
      ctx.beginPath();
      ctx.moveTo(lx - lrw, ry + 1);
      ctx.lineTo(lx + lrw, ry + 1);
      ctx.stroke();
    }

    // 2. Hull silhouette (slender Mediterranean caravel/merchantman, raised stern castle, low waist, sweeping bowsprit)
    ctx.beginPath();
    ctx.moveTo(dir * hullL * 0.56, -hullH * 0.65 + sink); // prow stem
    ctx.quadraticCurveTo(dir * hullL * 0.44, 2 * s, dir * hullL * 0.34, 3 * s); // cutwater to waterline
    ctx.lineTo(-dir * hullL * 0.42, 3 * s); // keel waterline
    ctx.quadraticCurveTo(-dir * hullL * 0.50, -hullH * 0.4 + sink, -dir * hullL * 0.52, -hullH * 1.38 + sink); // high stern transom
    ctx.lineTo(-dir * hullL * 0.24, -hullH * 1.18 + sink); // stern castle rail
    ctx.quadraticCurveTo(0, -hullH * 0.55 + sink, dir * hullL * 0.36, -hullH * 0.82 + sink); // sweeping sheerline waist
    ctx.closePath();
    const hullG = ctx.createLinearGradient(0, -hullH * 1.4, 0, 3 * s);
    hullG.addColorStop(0, lit > 0.5 ? '#2C2117' : '#1A1410');
    hullG.addColorStop(0.5, '#130E0B');
    hullG.addColorStop(1, '#080605');
    ctx.fillStyle = hullG;
    ctx.fill();

    // Engraved hull planking & rim highlight
    ctx.strokeStyle = `rgba(232, 194, 138, ${(0.28 + lit * 0.38).toFixed(3)})`;
    ctx.lineWidth = 0.85 * s;
    ctx.stroke();
    for (let p = 0; p < 3; p++) {
      const py = -hullH * (0.25 + p * 0.22) + sink;
      ctx.strokeStyle = `rgba(216, 178, 126, ${(0.12 + lit * 0.16).toFixed(3)})`;
      ctx.lineWidth = 0.55 * s;
      ctx.beginPath();
      ctx.moveTo(dir * hullL * 0.44, py);
      ctx.quadraticCurveTo(0, py + 3 * s, -dir * hullL * 0.48, py - 3 * s);
      ctx.stroke();
    }

    // Bowsprit spar
    ctx.strokeStyle = `rgba(226, 190, 138, ${(0.34 + lit * 0.32).toFixed(3)})`;
    ctx.lineWidth = 1.0 * s;
    ctx.beginPath();
    ctx.moveTo(dir * hullL * 0.45, -hullH * 0.72 + sink);
    ctx.lineTo(dir * hullL * 0.82, -hullH * 1.62 + sink);
    ctx.stroke();

    // 3. Three classical masts + engraved sails (billowing lateen/square canvas hatched like copperplate)
    const masts = [
      { x: dir * hullL * 0.22, h: 74 * s, sailW: 34 * s, sailH: 46 * s },
      { x: -dir * hullL * 0.04, h: 98 * s, sailW: 48 * s, sailH: 62 * s },
      { x: -dir * hullL * 0.31, h: 66 * s, sailW: 30 * s, sailH: 40 * s, lateen: true },
    ];

    // Standing rigging hairlines first
    ctx.strokeStyle = `rgba(214, 180, 134, ${(0.16 + lit * 0.18).toFixed(3)})`;
    ctx.lineWidth = 0.55 * s;
    masts.forEach((m, idx) => {
      const topY = -hullH * 0.7 + sink - m.h;
      ctx.beginPath();
      // Shrouds down to gunwale
      ctx.moveTo(m.x, topY + m.h * 0.18); ctx.lineTo(m.x - 10 * s, -hullH * 0.7 + sink);
      ctx.moveTo(m.x, topY + m.h * 0.18); ctx.lineTo(m.x + 10 * s, -hullH * 0.7 + sink);
      // Forestay
      if (idx === 0) {
        ctx.moveTo(m.x, topY + 6 * s); ctx.lineTo(dir * hullL * 0.76, -hullH * 1.48 + sink);
      } else {
        ctx.moveTo(m.x, topY + 6 * s); ctx.lineTo(masts[idx - 1].x, -hullH * 0.7 + sink - masts[idx - 1].h * 0.38);
      }
      ctx.stroke();
    });

    // Sails & masts
    masts.forEach((m) => {
      const baseY = -hullH * 0.72 + sink;
      const topY = baseY - m.h;

      // Mast spar
      ctx.strokeStyle = `rgba(224, 188, 138, ${(0.40 + lit * 0.36).toFixed(3)})`;
      ctx.lineWidth = 1.35 * s;
      ctx.beginPath();
      ctx.moveTo(m.x, baseY);
      ctx.lineTo(m.x, topY);
      ctx.stroke();

      // Delicate pennant at truck
      ctx.strokeStyle = `rgba(238, 206, 152, ${(0.35 + lit * 0.42).toFixed(3)})`;
      ctx.lineWidth = 0.8 * s;
      ctx.beginPath();
      ctx.moveTo(m.x, topY + 1 * s);
      ctx.quadraticCurveTo(m.x - dir * 8 * s, topY - 2 * s, m.x - dir * 18 * s, topY + 3 * s);
      ctx.stroke();

      if (laden) {
        // Half-brailed / furled yards at anchor (visibly riding heavy & laden)
        const yardY = topY + m.h * 0.34;
        ctx.strokeStyle = `rgba(236, 202, 148, ${(0.45 + lit * 0.40).toFixed(3)})`;
        ctx.lineWidth = 1.15 * s;
        ctx.beginPath();
        ctx.moveTo(m.x - m.sailW * 0.42, yardY);
        ctx.lineTo(m.x + m.sailW * 0.42, yardY);
        ctx.stroke();
        // Furled canvas bundle along the yard
        ctx.fillStyle = `rgba(228, 198, 152, ${(0.22 + lit * 0.28).toFixed(3)})`;
        ctx.beginPath();
        ctx.ellipse(m.x, yardY + 2.5 * s, m.sailW * 0.38, 4.2 * s, 0, 0, Math.PI * 2);
        ctx.fill();
      } else if (m.lateen) {
        // Graceful triangular lateen sail on the mizzen
        const y1 = topY - 4 * s, x1 = m.x + dir * 20 * s;
        const y2 = baseY - 14 * s, x2 = m.x - dir * 26 * s;
        const y3 = baseY - 8 * s, x3 = m.x + dir * 16 * s;
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.quadraticCurveTo(m.x + dir * 4 * s, (y1 + y2) * 0.5, x2, y2);
        ctx.quadraticCurveTo(m.x - dir * 2 * s, y3 + 4 * s, x3, y3);
        ctx.quadraticCurveTo(m.x + dir * 24 * s, (y1 + y3) * 0.5, x1, y1);
        ctx.closePath();
        const sg = ctx.createLinearGradient(x2, y2, x1, y1);
        sg.addColorStop(0, `rgba(42, 32, 24, ${(0.65).toFixed(2)})`);
        sg.addColorStop(0.55, `rgba(174, 142, 102, ${(0.24 + lit * 0.34).toFixed(2)})`);
        sg.addColorStop(1, `rgba(246, 224, 178, ${(0.22 + lit * 0.52).toFixed(2)})`);
        ctx.fillStyle = sg;
        ctx.fill();
        ctx.strokeStyle = `rgba(242, 214, 166, ${(0.34 + lit * 0.42).toFixed(2)})`;
        ctx.lineWidth = 0.8 * s;
        ctx.stroke();
      } else {
        // Lower & upper billowing engraved square sails
        const tiers = [
          { yTop: topY + m.h * 0.40, h: m.sailH * 0.52, w: m.sailW },
          { yTop: topY + m.h * 0.14, h: m.sailH * 0.34, w: m.sailW * 0.70 },
        ];
        tiers.forEach((tr) => {
          const left = m.x - tr.w * 0.5;
          const right = m.x + tr.w * 0.5;
          const belly = dir * tr.w * 0.24;
          ctx.beginPath();
          ctx.moveTo(left, tr.yTop);
          ctx.lineTo(right, tr.yTop);
          ctx.quadraticCurveTo(right + belly, tr.yTop + tr.h * 0.52, right - tr.w * 0.06, tr.yTop + tr.h);
          ctx.quadraticCurveTo(m.x + belly * 0.5, tr.yTop + tr.h * 0.90, left + tr.w * 0.06, tr.yTop + tr.h);
          ctx.quadraticCurveTo(left + belly, tr.yTop + tr.h * 0.52, left, tr.yTop);
          ctx.closePath();

          const sg = ctx.createLinearGradient(left, tr.yTop, right, tr.yTop);
          if (facingLeft) {
            sg.addColorStop(0, `rgba(248, 228, 184, ${(0.24 + lit * 0.54).toFixed(2)})`);
            sg.addColorStop(0.55, `rgba(176, 144, 102, ${(0.22 + lit * 0.30).toFixed(2)})`);
            sg.addColorStop(1, 'rgba(34, 26, 20, 0.72)');
          } else {
            sg.addColorStop(0, 'rgba(34, 26, 20, 0.72)');
            sg.addColorStop(0.45, `rgba(176, 144, 102, ${(0.22 + lit * 0.30).toFixed(2)})`);
            sg.addColorStop(1, `rgba(248, 228, 184, ${(0.24 + lit * 0.54).toFixed(2)})`);
          }
          ctx.fillStyle = sg;
          ctx.fill();

          // Fine copperplate contour hatching lines curving along the sailcloth
          ctx.save();
          ctx.clip();
          ctx.strokeStyle = `rgba(26, 20, 15, ${(0.28 + (1 - lit) * 0.20).toFixed(2)})`;
          ctx.lineWidth = 0.55 * s;
          for (let hy = tr.yTop + 3.5 * s; hy < tr.yTop + tr.h; hy += 3.8 * s) {
            ctx.beginPath();
            ctx.moveTo(left - 2, hy);
            ctx.quadraticCurveTo(m.x + belly * 0.5, hy + 1.8 * s, right + 4, hy - 0.5 * s);
            ctx.stroke();
          }
          ctx.restore();

          // Yardarm & sail edge
          ctx.strokeStyle = `rgba(240, 212, 162, ${(0.36 + lit * 0.40).toFixed(2)})`;
          ctx.lineWidth = 0.8 * s;
          ctx.stroke();
          ctx.lineWidth = 1.15 * s;
          ctx.beginPath();
          ctx.moveTo(left - 3 * s, tr.yTop);
          ctx.lineTo(right + 3 * s, tr.yTop);
          ctx.stroke();
        });
      }
    });

    // 4. Warm stern lantern (+ deck lanterns when laden at anchor)
    const drawLantern = (lx, ly, r) => {
      const lg = ctx.createRadialGradient(lx, ly, 0.5, lx, ly, r * 7);
      lg.addColorStop(0, 'rgba(255, 250, 228, 0.96)');
      lg.addColorStop(0.28, 'rgba(248, 198, 106, 0.52)');
      lg.addColorStop(1, 'rgba(248, 198, 106, 0)');
      ctx.fillStyle = lg;
      ctx.beginPath();
      ctx.arc(lx, ly, r * 7, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#FFFBEF';
      ctx.beginPath();
      ctx.arc(lx, ly, r, 0, Math.PI * 2);
      ctx.fill();
    };
    drawLantern(-dir * hullL * 0.49, -hullH * 1.50 + sink, 2.2 * s);
    if (laden) {
      drawLantern(-dir * hullL * 0.14, -hullH * 0.92 + sink, 1.8 * s);
      drawLantern(dir * hullL * 0.22, -hullH * 0.98 + sink, 1.7 * s);
    }

    ctx.restore();
  }

  // Cloisonné leaded-glass bloom painter (used in Still 2 beam glimpse, Still 3/4 night half, Still 6 sky)
  function drawCloisonneClusters(ctx, clusters, opts = {}) {
    const rng = mulberry32(opts.seed || 4129);
    const progress = opts.progress ?? 1;
    const opacity = opts.opacity ?? 1;
    const showLabels = opts.showLabels !== false;
    const drawLinks = opts.drawLinks !== false;
    const wireframeUnlit = !!opts.wireframeUnlit;

    ctx.save();
    ctx.globalAlpha = opacity;

    const placed = clusters.map((c, ci) => {
      const cells = [];
      for (let i = 0; i < c.count; i++) {
        const golden = i * 2.3999632 + ci * 0.7;
        const rad = Math.sqrt((i + 0.5) / c.count) * c.R * (0.86 + rng() * 0.28);
        const px = c.cx + Math.cos(golden) * rad;
        const py = c.cy + Math.sin(golden) * rad * 0.84;
        const cellR = (8.5 + (1 - rad / (c.R * 1.25)) * 16) * (0.76 + rng() * 0.44) * (opts.cellScale || 1);
        const sides = 5 + Math.floor(rng() * 3);
        const rot = rng() * Math.PI * 2;
        const localBorn = c.bornAt + (rad / (c.R * 1.25)) * 0.18;
        const verts = [];
        for (let k = 0; k < sides; k++) {
          const a = rot + (k / sides) * Math.PI * 2;
          const rr = cellR * (0.75 + rng() * 0.35);
          verts.push([px + Math.cos(a) * rr, py + Math.sin(a) * rr]);
        }
        cells.push({ cx: px, cy: py, r: cellR, verts, born: localBorn, tone: rng(), hue: c.hue });
      }
      return { ...c, cells };
    });

    // Subtle real link arcs between related works/notes
    if (drawLinks && opts.links) {
      for (const [ia, ib] of opts.links) {
        const a = placed[ia], b = placed[ib];
        if (!a || !b) continue;
        const bothLit = progress >= a.bornAt && progress >= b.bornAt;
        const oneLit = progress >= a.bornAt || progress >= b.bornAt;
        if (!oneLit && !wireframeUnlit) continue;
        const mx = (a.cx + b.cx) * 0.5;
        const my = (a.cy + b.cy) * 0.5 - Math.hypot(b.cx - a.cx, b.cy - a.cy) * 0.14;
        ctx.save();
        ctx.beginPath();
        ctx.moveTo(a.cx, a.cy);
        ctx.quadraticCurveTo(mx, my, b.cx, b.cy);
        ctx.strokeStyle = bothLit
          ? 'rgba(240, 206, 142, 0.36)'
          : 'rgba(218, 186, 132, 0.14)';
        ctx.lineWidth = bothLit ? 1.15 : 0.75;
        if (!bothLit) ctx.setLineDash([4, 6]);
        ctx.stroke();
        ctx.restore();
      }
    }

    // Unglazed wireframe cells waiting for lights
    if (wireframeUnlit) {
      for (const c of placed) {
        for (const cell of c.cells) {
          if (progress >= cell.born) continue;
          ctx.beginPath();
          cell.verts.forEach(([x, y], idx) => (idx ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
          ctx.closePath();
          ctx.fillStyle = 'rgba(255, 244, 220, 0.015)';
          ctx.fill();
          ctx.strokeStyle = 'rgba(216, 186, 134, 0.15)';
          ctx.lineWidth = 0.7;
          ctx.stroke();
        }
      }
    }

    // Glazed enamel cells
    for (const c of placed) {
      // Soft ambient kiln glow behind lit cluster
      if (progress >= c.bornAt) {
        const [hr, hg, hb] = hexRgb(c.hue);
        const cg = ctx.createRadialGradient(c.cx, c.cy, 4, c.cx, c.cy, c.R * 1.45);
        cg.addColorStop(0, `rgba(${hr},${hg},${hb},0.22)`);
        cg.addColorStop(1, `rgba(${hr},${hg},${hb},0)`);
        ctx.fillStyle = cg;
        ctx.beginPath();
        ctx.arc(c.cx, c.cy, c.R * 1.45, 0, Math.PI * 2);
        ctx.fill();
      }
      for (const cell of c.cells) {
        const age = progress - cell.born;
        if (age < 0) continue;
        const fresh = clamp(1 - age / 0.15, 0, 1);
        const [r, g, b] = hexRgb(cell.hue);
        const lift = 0.72 + cell.tone * 0.48;
        const rr = Math.min(255, Math.round(r * lift + fresh * 115));
        const gg = Math.min(255, Math.round(g * lift + fresh * 88));
        const bb = Math.min(255, Math.round(b * lift + fresh * 42));

        ctx.beginPath();
        cell.verts.forEach(([x, y], idx) => (idx ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
        ctx.closePath();
        const grad = ctx.createRadialGradient(cell.cx - cell.r * 0.25, cell.cy - cell.r * 0.25, 1, cell.cx, cell.cy, cell.r * 1.15);
        grad.addColorStop(0, `rgba(${Math.min(255, rr + 52)},${Math.min(255, gg + 46)},${Math.min(255, bb + 38)},${(0.92 + fresh * 0.08).toFixed(2)})`);
        grad.addColorStop(0.7, `rgba(${rr},${gg},${bb},0.84)`);
        grad.addColorStop(1, `rgba(${Math.round(rr * 0.40)},${Math.round(gg * 0.40)},${Math.round(bb * 0.40)},0.96)`);
        ctx.fillStyle = grad;
        ctx.fill();
        ctx.strokeStyle = fresh > 0.22
          ? `rgba(255, 236, 174, ${(0.72 + fresh * 0.28).toFixed(2)})`
          : 'rgba(226, 192, 126, 0.56)';
        ctx.lineWidth = fresh > 0.22 ? 1.5 : 1.05;
        ctx.stroke();

        // Tiny gilded brass stud on central/fresh cells
        if (cell.tone > 0.74 || fresh > 0.3) {
          ctx.fillStyle = fresh > 0.3 ? '#FFF7DC' : 'rgba(244, 214, 152, 0.76)';
          ctx.beginPath();
          ctx.arc(cell.cx, cell.cy, fresh > 0.3 ? 2.2 : 1.4, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }

    // Readable constellation names (>= 18px, NEVER uppercase!)
    if (showLabels) {
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      for (const c of placed) {
        const lit = progress >= c.bornAt;
        if (!lit && !wireframeUnlit) continue;
        const size = c.primary ? 24 : 19;
        ctx.font = `italic ${size}px "IM Fell Double Pica", Georgia, serif`;
        const ly = c.cy + c.R * 0.86 + 18;
        ctx.fillStyle = 'rgba(6, 5, 4, 0.78)';
        ctx.fillText(c.name, c.cx + 1.5, ly + 1.5);
        ctx.fillStyle = lit ? 'rgba(248, 238, 216, 0.96)' : 'rgba(216, 198, 168, 0.36)';
        ctx.fillText(c.name, c.cx, ly);
      }
    }
    ctx.restore();
    return placed;
  }

  // ==================== STILL 1: THE SEA WITH THE LAMP LIT ====================
  function drawStillLamp(canvas) {
    const ctx = canvas.getContext('2d'), W = canvas.width, H = canvas.height;
    const horizonY = Math.round(H * 0.505);
    const towerX = Math.round(W * 0.165);

    drawEngravedNightSky(ctx, W, H, horizonY, towerX, horizonY - 300, { seed: 101, starCount: 130 });
    drawEngravedSea(ctx, W, H, horizonY, {
      mode: 'night',
      lampX: towerX,
      rows: 138,
    });
    // Draw Pharos with luminous newly lit lamp (no wide sweep yet — pure stillness)
    drawPharosTower(ctx, W, H, towerX, horizonY, 1.04, { haloScale: 1.25 });
    drawPlateMark(ctx, W, H, false);
  }

  // ==================== STILL 2: THE BEAM OVER THE SHELF ====================
  function drawStillBeamShelf(canvas) {
    const ctx = canvas.getContext('2d'), W = canvas.width, H = canvas.height;
    const horizonY = Math.round(H * 0.56);
    const towerX = Math.round(W * 0.135);

    drawEngravedNightSky(ctx, W, H, horizonY, towerX, horizonY - 285, { seed: 202, starCount: 95 });
    drawEngravedSea(ctx, W, H, horizonY, {
      mode: 'night',
      lampX: towerX,
      beamFootX: W * 0.58,
      beamFootW: W * 0.28,
      rows: 132,
    });
    const lamp = drawPharosTower(ctx, W, H, towerX, horizonY, 0.98, { haloScale: 1.05 });

    // Sweeping beam from lantern rightward over the shelf, open leaf, enamel graph, flock & planet
    const beamAngle = 0.085; // slightly below horizontal, sweeping toward right-center
    const beamSpread = 0.255;
    const beamLen = W * 0.92;
    drawPharosBeam(ctx, lamp.x, lamp.y, beamAngle, beamSpread, beamLen, {
      intensity: 1.08,
      rays: 46,
      motes: 110,
      seed: 205,
    });

    // Clip to the beam's cone so what it passes over appears ONLY inside its light
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(lamp.x, lamp.y);
    ctx.lineTo(lamp.x + Math.cos(beamAngle - beamSpread * 1.15) * beamLen, lamp.y + Math.sin(beamAngle - beamSpread * 1.15) * beamLen);
    ctx.lineTo(lamp.x + Math.cos(beamAngle + beamSpread * 1.15) * beamLen, lamp.y + Math.sin(beamAngle + beamSpread * 1.15) * beamLen);
    ctx.closePath();
    ctx.clip();

    // 1. Upper-beam glimpse: engraved planet meridian & celestial arcs
    ctx.save();
    const px = W * 0.77, py = H * 0.26, pr = 128;
    ctx.strokeStyle = 'rgba(238, 206, 150, 0.24)';
    ctx.lineWidth = 0.9;
    ctx.beginPath(); ctx.arc(px, py, pr, 0, Math.PI * 2); ctx.stroke();
    for (let k = -2; k <= 2; k++) {
      ctx.beginPath();
      ctx.ellipse(px, py, pr * Math.abs(Math.cos(k * 0.34)), pr, 0.22, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(238, 206, 150, 0.13)';
      ctx.stroke();
      ctx.beginPath();
      ctx.ellipse(px, py + k * 28, pr * Math.sqrt(Math.max(0.1, 1 - (k * 28 / pr) ** 2)), 14, 0.18, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();

    // 2. Upper-center beam glimpse: Cloisonné enamel blooms catching the beam
    drawCloisonneClusters(ctx, [
      { name: '', cx: W * 0.45, cy: H * 0.24, R: 74, hue: '#274764', count: 22, bornAt: 0 },
      { name: '', cx: W * 0.56, cy: H * 0.19, R: 58, hue: '#A93E19', count: 16, bornAt: 0 },
      { name: '', cx: W * 0.62, cy: H * 0.28, R: 48, hue: '#27483B', count: 14, bornAt: 0 },
    ], { seed: 211, progress: 1, opacity: 0.62, showLabels: false, drawLinks: false, cellScale: 0.78 });

    // 3. Wheeling murmuration flock ribbon sweeping across the upper beam
    ctx.save();
    const rngF = mulberry32(219);
    for (let i = 0; i < 64; i++) {
      const u = i / 64;
      const bx = W * (0.34 + u * 0.52) + (rngF() - 0.5) * 44;
      const by = H * (0.34 - Math.sin(u * Math.PI) * 0.14 + u * 0.04) + (rngF() - 0.5) * 34;
      const bs = 2.6 + rngF() * 3.2;
      const a = 0.26 + Math.sin(u * Math.PI) * 0.45;
      ctx.strokeStyle = `rgba(244, 218, 172, ${a.toFixed(2)})`;
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.moveTo(bx - bs * 1.4, by - bs * 0.4);
      ctx.quadraticCurveTo(bx - bs * 0.3, by - bs * 0.9, bx, by);
      ctx.quadraticCurveTo(bx + bs * 0.4, by - bs * 0.8, bx + bs * 1.5, by - bs * 0.2);
      ctx.stroke();
    }
    ctx.restore();

    // 4. Center-heart of the beam: A shelf of Alexandria's books (illuminated spines + gilt bands)
    const shelfY = Math.round(H * 0.595);
    const shelfX = Math.round(W * 0.33);
    const books = [
      { title: 'Phaedrus', w: 28, h: 178, col: '#A8822F', ink: '#1D160C' },
      { title: 'Divine Comedy', w: 40, h: 212, col: '#3B4225', ink: '#EEDDBB' },
      { title: 'Religio Medici', w: 30, h: 186, col: '#63221C', ink: '#F2E2C6' },
      { title: 'Frankenstein', w: 34, h: 202, col: '#9B4B24', ink: '#F6E8CE' },
      { title: 'Essays', w: 32, h: 194, col: '#8E262E', ink: '#F5E5C8' },
      { title: 'Moby-Dick', w: 54, h: 222, col: '#1C222B', ink: '#F2E4C6' },
      { title: 'Walden', w: 36, h: 204, col: '#BFA979', ink: '#221C14' },
      { title: 'Leaves of Grass', w: 38, h: 216, col: '#283D34', ink: '#EDE0C4' },
      { title: 'Origin of Species', w: 44, h: 198, col: '#342C24', ink: '#EDE0C4' },
    ];
    let curX = shelfX;
    for (const bk of books) {
      const bx = curX, by = shelfY - bk.h;
      const bg = ctx.createLinearGradient(bx, by, bx + bk.w, by);
      bg.addColorStop(0, '#FFF1D2');
      bg.addColorStop(0.08, bk.col);
      bg.addColorStop(0.84, bk.col);
      bg.addColorStop(1, '#090706');
      ctx.fillStyle = bg;
      ctx.fillRect(bx, by, bk.w, bk.h);
      // Warm rim-light on left edge facing Pharos
      ctx.fillStyle = 'rgba(255, 236, 188, 0.24)';
      ctx.fillRect(bx, by, 3.5, bk.h);
      // Gilt raised bands
      ctx.fillStyle = 'rgba(232, 194, 124, 0.56)';
      ctx.fillRect(bx + 2, by + 18, bk.w - 4, 1.5);
      ctx.fillRect(bx + 2, by + 24, bk.w - 4, 1);
      ctx.fillRect(bx + 2, by + bk.h - 22, bk.w - 4, 1.5);
      // Spine title rotated vertically (readable >= 15px)
      ctx.save();
      ctx.translate(bx + bk.w * 0.52, by + bk.h * 0.52);
      ctx.rotate(-Math.PI / 2);
      ctx.fillStyle = bk.ink;
      ctx.font = 'italic 16px "IM Fell Double Pica", Georgia, serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(bk.title, 0, 0);
      ctx.restore();
      // Subtle engraved outline
      ctx.strokeStyle = 'rgba(240, 212, 162, 0.28)';
      ctx.lineWidth = 0.8;
      ctx.strokeRect(bx, by, bk.w, bk.h);
      curX += bk.w + 3;
    }
    // Fine hairline shelf ledge catching the Pharos beam
    const ledgeG = ctx.createLinearGradient(shelfX - 36, shelfY, curX + 48, shelfY);
    ledgeG.addColorStop(0, 'rgba(246, 212, 148, 0)');
    ledgeG.addColorStop(0.15, 'rgba(246, 212, 148, 0.72)');
    ledgeG.addColorStop(0.85, 'rgba(246, 212, 148, 0.55)');
    ledgeG.addColorStop(1, 'rgba(246, 212, 148, 0)');
    ctx.strokeStyle = ledgeG;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(shelfX - 36, shelfY + 1);
    ctx.lineTo(curX + 48, shelfY + 1);
    ctx.stroke();

    // 5. Open illuminated reading leaf with a hand's note in the margin (right of the shelf, inside beam)
    const leafX = curX + 54, leafY = shelfY - 252, leafW = 376, leafH = 252;
    ctx.save();
    ctx.shadowColor = 'rgba(0, 0, 0, 0.55)';
    ctx.shadowBlur = 28;
    ctx.fillStyle = '#F3EDDD';
    ctx.fillRect(leafX, leafY, leafW, leafH);
    ctx.restore();
    // Subtle plate-mark edge on the leaf
    ctx.strokeStyle = 'rgba(36, 32, 28, 0.22)';
    ctx.lineWidth = 1;
    ctx.strokeRect(leafX + 6, leafY + 6, leafW - 12, leafH - 12);
    // Warm sunlit wash across left edge of leaf
    const lg = ctx.createLinearGradient(leafX, leafY, leafX + leafW, leafY + leafH);
    lg.addColorStop(0, 'rgba(255, 240, 198, 0.24)');
    lg.addColorStop(0.5, 'rgba(255, 240, 198, 0)');
    lg.addColorStop(1, 'rgba(36, 26, 18, 0.10)');
    ctx.fillStyle = lg;
    ctx.fillRect(leafX, leafY, leafW, leafH);

    // Printed book text on the leaf
    ctx.fillStyle = '#24201C';
    ctx.font = 'italic 22px "IM Fell Double Pica", Georgia, serif';
    ctx.fillText('Loomings', leafX + 26, leafY + 42);
    ctx.font = '15.5px "Libre Caslon Text", Georgia, serif';
    const lines = [
      'Call me Ishmael. Some years ago—',
      'never mind how long precisely—',
      'having little or no money in my',
      'purse, and nothing particular to',
      'interest me on shore, I thought I',
      'would sail about a little and see',
      'the watery part of the world.',
    ];
    // Warm ochre highlight wash on line 5-6
    ctx.fillStyle = 'rgba(224, 169, 46, 0.34)';
    ctx.fillRect(leafX + 24, leafY + 150, 206, 20);
    ctx.fillRect(leafX + 24, leafY + 172, 188, 20);
    ctx.fillStyle = '#24201C';
    lines.forEach((ln, idx) => {
      ctx.fillText(ln, leafX + 26, leafY + 74 + idx * 22);
    });
    // Hand's note in the right margin + fine solid tether
    ctx.strokeStyle = '#A93E19';
    ctx.lineWidth = 1.1;
    ctx.beginPath();
    ctx.moveTo(leafX + 230, leafY + 162);
    ctx.lineTo(leafX + 252, leafY + 162);
    ctx.stroke();
    ctx.fillStyle = '#7E2E14';
    ctx.font = 'italic 15.5px "Alegreya", Georgia, serif';
    ctx.fillText('Every voyage', leafX + 258, leafY + 152);
    ctx.fillText('begins at the', leafX + 258, leafY + 172);
    ctx.fillText('waterline.', leafX + 258, leafY + 192);

    ctx.restore(); // end beam clip

    drawPlateMark(ctx, W, H, false);
  }

  // ==================== STILL 3 & 4: YOUR LOOK (MORDANT / LEGENDA HALF DAY & HALF NIGHT) ====================
  function drawStillLookCanvas(canvas, opts = {}) {
    const ctx = canvas.getContext('2d'), W = canvas.width, H = canvas.height;
    const theme = opts.theme || 'mordant';
    const isLegenda = theme === 'legenda';
    const horizonY = Math.round(H * 0.74);
    const splitTopX = Math.round(W * 0.565);
    const splitBotX = Math.round(W * 0.455);
    const splitAtY = (y) => mix(splitTopX, splitBotX, clamp(y / H, 0, 1));
    const towerX = Math.round(W * 0.088);

    // 1. Left Day Sky/Paper ground (wove paper for Mordant, salt pan for Legenda)
    ctx.fillStyle = isLegenda ? '#F3F3EE' : '#F3EDDD';
    ctx.fillRect(0, 0, W, horizonY + 1);

    // Subtle paper grain lines on day side
    const rngP = mulberry32(isLegenda ? 404 : 303);
    ctx.fillStyle = isLegenda ? 'rgba(36, 35, 43, 0.018)' : 'rgba(110, 94, 76, 0.025)';
    for (let i = 0; i < 650; i++) {
      ctx.fillRect(rngP() * W * 0.6, rngP() * horizonY, 1 + rngP() * 3, 1);
    }

    // 2. Right Night Half (wiped copperplate for Mordant, carta nera for Legenda) + LIVE GRAPH!
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(splitTopX, 0);
    ctx.lineTo(W, 0);
    ctx.lineTo(W, horizonY + 1);
    ctx.lineTo(splitAtY(horizonY), horizonY + 1);
    ctx.closePath();
    ctx.clip();

    ctx.fillStyle = isLegenda ? '#14121A' : '#100C0A';
    ctx.fillRect(0, 0, W, horizonY + 1);

    // Warm kiln/lamp ambient glow on night half
    const kGlow = ctx.createRadialGradient(W * 0.78, H * 0.36, 15, W * 0.78, H * 0.36, W * 0.42);
    kGlow.addColorStop(0, isLegenda ? 'rgba(54, 68, 178, 0.24)' : 'rgba(154, 72, 32, 0.22)');
    kGlow.addColorStop(0.55, isLegenda ? 'rgba(148, 36, 92, 0.10)' : 'rgba(36, 66, 92, 0.14)');
    kGlow.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = kGlow;
    ctx.fillRect(W * 0.4, 0, W * 0.6, horizonY + 1);

    // Cloisonné / Bestiary leaded-enamel graph glowing on the night side!
    const clusters = isLegenda ? [
      { name: 'The Salt Assize', cx: W * 0.74, cy: H * 0.34, R: 128, hue: '#2B42D8', count: 38, bornAt: 0, primary: true },
      { name: 'Characters', cx: W * 0.89, cy: H * 0.21, R: 84, hue: '#CF2F72', count: 24, bornAt: 0 },
      { name: 'Moby-Dick', cx: W * 0.87, cy: H * 0.51, R: 96, hue: '#39A3DC', count: 28, bornAt: 0 },
      { name: 'Walden', cx: W * 0.64, cy: H * 0.56, R: 74, hue: '#0A8A66', count: 20, bornAt: 0 },
      { name: 'Phaedrus', cx: W * 0.65, cy: H * 0.16, R: 66, hue: '#D9620F', count: 18, bornAt: 0 },
    ] : [
      { name: 'The Salt Assize', cx: W * 0.74, cy: H * 0.34, R: 128, hue: '#A93E19', count: 38, bornAt: 0, primary: true },
      { name: 'Characters', cx: W * 0.89, cy: H * 0.21, R: 84, hue: '#274764', count: 24, bornAt: 0 },
      { name: 'Moby-Dick', cx: W * 0.87, cy: H * 0.51, R: 96, hue: '#27483B', count: 28, bornAt: 0 },
      { name: 'Walden', cx: W * 0.64, cy: H * 0.56, R: 74, hue: '#7E2A40', count: 20, bornAt: 0 },
      { name: 'Phaedrus', cx: W * 0.65, cy: H * 0.16, R: 66, hue: '#9A782C', count: 18, bornAt: 0 },
    ];
    drawCloisonneClusters(ctx, clusters, {
      seed: isLegenda ? 441 : 331,
      progress: 1,
      opacity: 0.94,
      showLabels: true,
      drawLinks: true,
      links: [[0, 1], [0, 2], [0, 3], [0, 4], [2, 3], [1, 4]],
    });
    ctx.restore();

    // 3. Split Day / Night Sea wearing this theme's exact wave material!
    drawEngravedSea(ctx, W, H, horizonY, {
      mode: isLegenda ? 'legenda-split' : 'mordant-split',
      lampX: towerX,
      beamFootX: splitAtY(horizonY + 80),
      beamFootW: W * 0.22,
      splitTopX,
      splitBotX,
      rows: 84,
    });

    // 4. Classical Pharos standing at left headland (engraved ink silhouette on day paper)
    drawPharosTower(ctx, W, H, towerX, horizonY, 0.72, { haloScale: 0.85 });

    // 5. Crisp diagonal Pharos light-axis separating Day & Night
    ctx.save();
    const beamAxisG = ctx.createLinearGradient(splitTopX - 60, 0, splitTopX + 60, 0);
    const axisRgb = isLegenda ? '141, 156, 255' : '244, 198, 122';
    beamAxisG.addColorStop(0, `rgba(${axisRgb}, 0)`);
    beamAxisG.addColorStop(0.47, `rgba(${axisRgb}, 0.22)`);
    beamAxisG.addColorStop(0.5, 'rgba(255, 250, 232, 0.68)');
    beamAxisG.addColorStop(0.53, `rgba(${axisRgb}, 0.22)`);
    beamAxisG.addColorStop(1, `rgba(${axisRgb}, 0)`);
    ctx.strokeStyle = beamAxisG;
    ctx.lineWidth = 22;
    ctx.beginPath();
    ctx.moveTo(splitTopX, 0);
    ctx.lineTo(splitBotX, H);
    ctx.stroke();
    // Hairline optical edge
    ctx.strokeStyle = isLegenda ? 'rgba(220, 228, 255, 0.75)' : 'rgba(255, 240, 206, 0.75)';
    ctx.lineWidth = 1.25;
    ctx.beginPath();
    ctx.moveTo(splitTopX, 0);
    ctx.lineTo(splitBotX, H);
    ctx.stroke();
    ctx.restore();

    // Subtle light shaft fanning gently from Pharos lantern toward the split horizon
    const lampX = towerX, lampY = horizonY - 224;
    drawPharosBeam(ctx, lampX, lampY, 0.24, 0.16, W * 0.56, {
      intensity: 0.34,
      warmColor: isLegenda ? '#B6C4FF' : '#F6C97E',
      rays: 18,
      motes: 24,
      seed: isLegenda ? 411 : 311,
    });
  }

  // ==================== STILL 5: TWO SHIPS ON THE HORIZON WITH THEIR NAMES ====================
  function drawStillShips(canvas) {
    const ctx = canvas.getContext('2d'), W = canvas.width, H = canvas.height;
    const horizonY = Math.round(H * 0.555);
    const towerX = Math.round(W * 0.13);

    drawEngravedNightSky(ctx, W, H, horizonY, towerX, horizonY - 280, { seed: 505, starCount: 110 });
    drawEngravedSea(ctx, W, H, horizonY, {
      mode: 'night',
      lampX: towerX,
      beamFootX: W * 0.55,
      beamFootW: W * 0.20,
      lights: [
        { x: W * 0.55, w: 68, strength: 0.75 },
        { x: W * 0.79, w: 46, strength: 0.38 },
      ],
      rows: 136,
    });

    const lamp = drawPharosTower(ctx, W, H, towerX, horizonY, 0.96, { haloScale: 1.0 });

    // Sweeping beam resting gently across the nearer ship (Marrow Sound Vault)
    const ship1X = Math.round(W * 0.555), ship1Y = horizonY + 8;
    const ship2X = Math.round(W * 0.795), ship2Y = horizonY + 3;
    const ang = Math.atan2((ship1Y - 26) - lamp.y, ship1X - lamp.x);
    drawPharosBeam(ctx, lamp.x, lamp.y, ang, 0.145, W * 0.80, {
      intensity: 0.92,
      rays: 34,
      motes: 75,
      seed: 515,
    });

    // Two exquisitely engraved classical ships on the horizon (grave, print-like, never cartoon)
    drawEngravedShip(ctx, ship2X, ship2Y, 0.82, { lit: 0.36, facingLeft: true });
    drawEngravedShip(ctx, ship1X, ship1Y, 1.06, { lit: 0.96, facingLeft: true });

    // Whisper-thin engraved plumb-lines connecting ships up to their names
    ctx.save();
    const drawPlumb = (x, yBottom, yTop, alpha) => {
      const g = ctx.createLinearGradient(x, yBottom, x, yTop);
      g.addColorStop(0, `rgba(238, 206, 152, ${alpha})`);
      g.addColorStop(1, `rgba(238, 206, 152, ${(alpha * 0.28).toFixed(3)})`);
      ctx.strokeStyle = g;
      ctx.lineWidth = 0.85;
      ctx.beginPath();
      ctx.moveTo(x, yBottom);
      ctx.lineTo(x, yTop);
      ctx.stroke();
      ctx.fillStyle = `rgba(248, 224, 174, ${alpha})`;
      ctx.beginPath();
      ctx.arc(x, yTop, 2.2, 0, Math.PI * 2);
      ctx.fill();
    };
    drawPlumb(ship1X, ship1Y - 126, ship1Y - 210, 0.55);
    drawPlumb(ship2X, ship2Y - 98, ship2Y - 172, 0.34);
    ctx.restore();

    drawPlateMark(ctx, W, H, false);
  }

  // ==================== STILL 6: LIGHTS COMING ASHORE WITH THE SKY HALF GROWN ====================
  function drawStillComingAshore(canvas) {
    const ctx = canvas.getContext('2d'), W = canvas.width, H = canvas.height;
    const horizonY = Math.round(H * 0.665);
    const towerX = Math.round(W * 0.095);
    const shipX = Math.round(W * 0.755), shipY = horizonY + 26;
    const ship2X = Math.round(W * 0.895), ship2Y = horizonY + 4;

    drawEngravedNightSky(ctx, W, H, horizonY, towerX, horizonY - 220, { seed: 606, starCount: 75 });

    // 1. Half-grown sky of the person's real notes & books (Cloisonné blooms + real link arcs + waiting outlines)
    const skyClusters = [
      { name: 'The Salt Assize', cx: W * 0.34, cy: H * 0.28, R: 112, hue: '#A93E19', count: 38, bornAt: 0.05, primary: true },
      { name: 'Characters', cx: W * 0.19, cy: H * 0.20, R: 74, hue: '#274764', count: 24, bornAt: 0.12 },
      { name: 'World', cx: W * 0.23, cy: H * 0.45, R: 72, hue: '#27483B', count: 22, bornAt: 0.20 },
      { name: 'Moby-Dick', cx: W * 0.52, cy: H * 0.34, R: 88, hue: '#214568', count: 28, bornAt: 0.34 },
      { name: 'Walden', cx: W * 0.45, cy: H * 0.14, R: 64, hue: '#2E5B45', count: 20, bornAt: 0.44 },
      // Still arriving / waiting in engraved outlines on the right sky:
      { name: 'The Divine Comedy', cx: W * 0.69, cy: H * 0.20, R: 78, hue: '#6D2C3A', count: 24, bornAt: 0.58 },
      { name: 'Phaedrus', cx: W * 0.83, cy: H * 0.29, R: 66, hue: '#94742B', count: 18, bornAt: 0.72 },
      { name: 'Threads', cx: W * 0.61, cy: H * 0.11, R: 54, hue: '#7E2A40', count: 16, bornAt: 0.66 },
    ];
    const placed = drawCloisonneClusters(ctx, skyClusters, {
      seed: 616,
      progress: 0.54, // SKY HALF GROWN!
      opacity: 0.96,
      showLabels: true,
      drawLinks: true,
      wireframeUnlit: true,
      links: [[0, 1], [0, 2], [0, 3], [0, 4], [1, 2], [3, 4], [3, 5], [4, 7], [5, 6], [5, 7]],
    });

    // 2. Engraved sea illuminated by both the Pharos and the river of lights crossing the water
    drawEngravedSea(ctx, W, H, horizonY, {
      mode: 'night',
      lampX: towerX,
      beamFootX: W * 0.54,
      beamFootW: W * 0.26,
      lights: [
        { x: shipX, w: 96, strength: 0.85 },
        { x: W * 0.61, w: 120, strength: 0.65 },
        { x: W * 0.48, w: 110, strength: 0.52 },
      ],
      rows: 108,
    });

    const lamp = drawPharosTower(ctx, W, H, towerX, horizonY, 0.78, { haloScale: 0.88 });
    const ang = Math.atan2(shipY - 30 - lamp.y, shipX - lamp.x);
    drawPharosBeam(ctx, lamp.x, lamp.y, ang, 0.12, W * 0.74, {
      intensity: 0.48,
      rays: 22,
      motes: 42,
      seed: 626,
    });

    // 3. Ships: Calibre waiting further out; Marrow Sound Vault riding low & STILL LADEN in harbour
    drawEngravedShip(ctx, ship2X, ship2Y, 0.70, { lit: 0.30, facingLeft: true });
    drawEngravedShip(ctx, shipX, shipY, 1.05, { lit: 0.92, laden: true, facingLeft: true });

    // 4. Calligraphic stream of golden-copper lights lifting from the laden ship, crossing the water, and rising into the half-grown sky!
    ctx.save();
    ctx.globalCompositeOperation = 'screen';
    const rngS = mulberry32(636);
    const targets = [placed[3], placed[4], placed[5], placed[0], placed[2]];

    // Gossamer curved light filaments from ship waist into arriving sky constellations
    for (let i = 0; i < 26; i++) {
      const tgt = targets[i % targets.length];
      const sx = shipX + (rngS() - 0.5) * 76;
      const sy = shipY - 12 - rngS() * 18;
      const tx = tgt.cx + (rngS() - 0.5) * tgt.R * 1.1;
      const ty = tgt.cy + (rngS() - 0.5) * tgt.R * 0.9;
      const cp1x = mix(sx, tx, 0.35) - (40 + rngS() * 90);
      const cp1y = horizonY - (10 + rngS() * 75);
      const cp2x = mix(sx, tx, 0.72) + (rngS() - 0.5) * 60;
      const cp2y = mix(sy, ty, 0.65) - (30 + rngS() * 60);

      const lg = ctx.createLinearGradient(sx, sy, tx, ty);
      lg.addColorStop(0, 'rgba(255, 232, 168, 0.36)');
      lg.addColorStop(0.45, 'rgba(233, 163, 107, 0.20)');
      lg.addColorStop(1, 'rgba(255, 240, 198, 0.04)');
      ctx.strokeStyle = lg;
      ctx.lineWidth = 0.7 + rngS() * 0.85;
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.bezierCurveTo(cp1x, cp1y, cp2x, cp2y, tx, ty);
      ctx.stroke();

      // 6–8 glowing sparks riding along each curved trajectory
      const sparksOnPath = 6 + Math.floor(rngS() * 4);
      for (let k = 0; k < sparksOnPath; k++) {
        const u = Math.pow(rngS(), 0.85);
        const inv = 1 - u;
        const bx = inv ** 3 * sx + 3 * inv ** 2 * u * cp1x + 3 * inv * u ** 2 * cp2x + u ** 3 * tx;
        const by = inv ** 3 * sy + 3 * inv ** 2 * u * cp1y + 3 * inv * u ** 2 * cp2y + u ** 3 * ty;
        const sr = 1.2 + rngS() * 2.4;
        const glowR = sr * (4.5 + rngS() * 3.5);
        const sg = ctx.createRadialGradient(bx, by, 0.3, bx, by, glowR);
        sg.addColorStop(0, 'rgba(255, 250, 232, 0.96)');
        sg.addColorStop(0.32, 'rgba(248, 194, 102, 0.56)');
        sg.addColorStop(1, 'rgba(233, 148, 72, 0)');
        ctx.fillStyle = sg;
        ctx.beginPath();
        ctx.arc(bx, by, glowR, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#FFFDF5';
        ctx.beginPath();
        ctx.arc(bx, by, sr * 0.65, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.restore();

    drawPlateMark(ctx, W, H, false);
  }

  // ==================== STILL 7: FIRST PAGE (WARM BEAM ON OPEN PAPER) ====================
  function drawStillFirstPageBg(canvas) {
    const ctx = canvas.getContext('2d'), W = canvas.width, H = canvas.height;
    // Warm Mordant wove paper ground
    ctx.fillStyle = '#EFE6D2';
    ctx.fillRect(0, 0, W, H);

    // Subtle linen paper tooth
    const rng = mulberry32(707);
    ctx.fillStyle = 'rgba(110, 94, 76, 0.028)';
    for (let i = 0; i < 1400; i++) {
      ctx.fillRect(rng() * W, rng() * H, 1 + rng() * 3.5, 1);
    }

    // Soft warm daylight beam falling diagonally from the upper-left across the open page
    const beam = ctx.createLinearGradient(0, 0, W * 0.82, H * 0.86);
    beam.addColorStop(0, 'rgba(255, 249, 232, 0.58)');
    beam.addColorStop(0.45, 'rgba(255, 246, 224, 0.24)');
    beam.addColorStop(1, 'rgba(168, 134, 88, 0.08)');
    ctx.fillStyle = beam;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(W * 0.68, 0);
    ctx.lineTo(W * 0.94, H);
    ctx.lineTo(W * 0.08, H);
    ctx.closePath();
    ctx.fill();

    // Very faint whisper of engraved sea horizon receding at the bottom edge (memory of the harbour)
    const seaY = H - 72;
    ctx.strokeStyle = 'rgba(110, 94, 76, 0.12)';
    ctx.lineWidth = 0.7;
    for (let r = 0; r < 8; r++) {
      const y = seaY + r * r * 1.1;
      ctx.beginPath();
      for (let x = 32; x < W - 32; x += 28) {
        const w = Math.sin(x * 0.012 + r) * 1.4;
        ctx.moveTo(x, y + w);
        ctx.lineTo(x + 18, y + w);
      }
      ctx.stroke();
    }

    drawPlateMark(ctx, W, H, true);
  }

  for (const d of draws) {
    const el = document.getElementById(d.id);
    if (!el) continue;
    el.width = d.w;
    el.height = d.h;
    if (d.fn === 'lamp') drawStillLamp(el);
    else if (d.fn === 'beam-shelf') drawStillBeamShelf(el);
    else if (d.fn === 'look') drawStillLookCanvas(el, d.opts);
    else if (d.fn === 'ships') drawStillShips(el);
    else if (d.fn === 'coming-ashore') drawStillComingAshore(el);
    else if (d.fn === 'first-page-bg') drawStillFirstPageBg(el);
  }
}
