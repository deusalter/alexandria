// Procedural copperplate engraving, feathered mezzotint Pharos beam, continuous burin
// Mediterranean sea (night intaglio, Mordant enamel waves, Legenda coloured-pencil waves),
// distinct classical engraved ships, Voronoi-packed Cloisonné blooms, and calligraphic
// rising ember-lights for Direction 4: The Pharos (v2).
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

  // Exact 2D convex polygon clipping against half-plane (used to build genuine Voronoi Cloisonné cells!)
  function clipPolyHalfPlane(poly, px, py, nx, ny) {
    const out = [];
    const n = poly.length;
    if (!n) return out;
    let prev = poly[n - 1];
    let prevD = (prev[0] - px) * nx + (prev[1] - py) * ny;
    for (let i = 0; i < n; i++) {
      const curr = poly[i];
      const currD = (curr[0] - px) * nx + (curr[1] - py) * ny;
      if (currD <= 0) {
        if (prevD > 0) {
          const t = prevD / (prevD - currD);
          out.push([prev[0] + (curr[0] - prev[0]) * t, prev[1] + (curr[1] - prev[1]) * t]);
        }
        out.push(curr);
      } else if (prevD <= 0) {
        const t = prevD / (prevD - currD);
        out.push([prev[0] + (curr[0] - prev[0]) * t, prev[1] + (curr[1] - prev[1]) * t]);
      }
      prev = curr;
      prevD = currD;
    }
    return out;
  }

  // Build true Voronoi leaded-glass cells clipped cleanly to an organic octagonal/circular rosette
  function buildVoronoiRosette(cx, cy, R, count, rng) {
    const sites = [];
    for (let i = 0; i < count; i++) {
      const golden = i * 2.3999632 + rng() * 0.14;
      const rad = Math.sqrt((i + 0.35) / count) * R * 0.90;
      sites.push({
        x: cx + Math.cos(golden) * rad,
        y: cy + Math.sin(golden) * rad * 0.88,
        radNorm: rad / R,
        tone: rng(),
      });
    }
    // Outer rosette boundary polygon (14 gently organic sides)
    const outer = [];
    const N = 14;
    for (let k = 0; k < N; k++) {
      const a = (k / N) * Math.PI * 2;
      const rr = R * (0.94 + Math.sin(k * 2.3 + cx * 0.01) * 0.07 + rng() * 0.05);
      outer.push([cx + Math.cos(a) * rr, cy + Math.sin(a) * rr * 0.90]);
    }
    const cells = [];
    for (let i = 0; i < sites.length; i++) {
      let poly = outer.map((p) => [p[0], p[1]]);
      const a = sites[i];
      for (let j = 0; j < sites.length; j++) {
        if (i === j) continue;
        const b = sites[j];
        const mx = (a.x + b.x) * 0.5;
        const my = (a.y + b.y) * 0.5;
        const dx = b.x - a.x, dy = b.y - a.y;
        const len = Math.hypot(dx, dy);
        if (len < 1e-4) continue;
        // Inset by 1.0px for crisp dark lead came channel
        const nx = dx / len, ny = dy / len;
        poly = clipPolyHalfPlane(poly, mx - nx * 0.9, my - ny * 0.9, nx, ny);
        if (poly.length < 3) break;
      }
      if (poly.length >= 3) {
        let sx = 0, sy = 0;
        for (const p of poly) { sx += p[0]; sy += p[1]; }
        const pcx = sx / poly.length, pcy = sy / poly.length;
        let maxD = 0;
        for (const p of poly) maxD = Math.max(maxD, Math.hypot(p[0] - pcx, p[1] - pcy));
        cells.push({ cx: pcx, cy: pcy, r: maxD, verts: poly, radNorm: a.radNorm, tone: a.tone });
      }
    }
    return { cells, outer };
  }

  // Subtle copperplate plate-mark border & corner registration ticks
  function drawPlateMark(ctx, W, H, light = false) {
    const m = 22;
    ctx.save();
    ctx.strokeStyle = light ? 'rgba(36, 32, 28, 0.13)' : 'rgba(218, 184, 134, 0.12)';
    ctx.lineWidth = 0.85;
    ctx.strokeRect(m, m, W - m * 2, H - m * 2);
    ctx.strokeStyle = light ? 'rgba(255, 255, 255, 0.44)' : 'rgba(0, 0, 0, 0.45)';
    ctx.strokeRect(m + 1, m + 1, W - m * 2 - 2, H - m * 2 - 2);
    const tick = 10;
    ctx.strokeStyle = light ? 'rgba(36, 32, 28, 0.18)' : 'rgba(226, 192, 138, 0.17)';
    ctx.lineWidth = 0.7;
    [[m, m, 1, 1], [W - m, m, -1, 1], [m, H - m, 1, -1], [W - m, H - m, -1, -1]].forEach(([x, y, dx, dy]) => {
      ctx.beginPath();
      ctx.moveTo(x - dx * 5, y); ctx.lineTo(x + dx * tick, y);
      ctx.moveTo(x, y - dy * 5); ctx.lineTo(x, y + dy * tick);
      ctx.stroke();
    });
    ctx.restore();
  }

  // Organic copperplate night sky (staggered non-repeating burin sky lines, zero vertical banding)
  function drawEngravedNightSky(ctx, W, H, horizonY, lampX, lampY, opts = {}) {
    const rng = mulberry32(opts.seed || 701);
    const skyGrad = ctx.createLinearGradient(0, 0, 0, horizonY);
    skyGrad.addColorStop(0, '#050404');
    skyGrad.addColorStop(0.52, '#0A0807');
    skyGrad.addColorStop(0.84, '#130F0B');
    skyGrad.addColorStop(1, '#1C150F');
    ctx.fillStyle = skyGrad;
    ctx.fillRect(0, 0, W, horizonY + 2);

    // Subtle horizon warmth near the Pharos
    const hGlow = ctx.createRadialGradient(lampX, horizonY, 20, lampX, horizonY, W * 0.56);
    hGlow.addColorStop(0, 'rgba(182, 118, 58, 0.16)');
    hGlow.addColorStop(0.45, 'rgba(96, 64, 36, 0.075)');
    hGlow.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = hGlow;
    ctx.fillRect(0, 0, W, horizonY + 2);

    // Fine horizontal copperplate sky-burin lines with irregular organic stagger (zero column banding!)
    ctx.save();
    let y = 7;
    let row = 0;
    while (y < horizonY - 2) {
      const t = y / horizonY;
      const step = mix(3.1, 6.2, Math.pow(t, 1.3));
      const baseAlpha = mix(0.088, 0.044, t);
      ctx.lineWidth = mix(0.62, 0.42, t);
      let x = -((row * 73.7) % 140);
      while (x < W) {
        const len = 75 + hash2(x * 0.017, row * 1.13) * 145;
        const mx = x + len * 0.5;
        const n = fbm(mx * 0.0022, y * 0.0055);
        const distLamp = Math.hypot(mx - lampX, y - lampY);
        const nearLamp = smoothstep(340, 45, distLamp);
        const alpha = baseAlpha * (0.45 + 0.80 * smoothstep(0.28, 0.72, n)) * (1 - nearLamp * 0.55);
        if (alpha > 0.01) {
          const r = Math.round(mix(128, 224, nearLamp));
          const g = Math.round(mix(112, 178, nearLamp));
          const b = Math.round(mix(96, 122, nearLamp));
          ctx.strokeStyle = `rgba(${r},${g},${b},${alpha.toFixed(3)})`;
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

    // Soft nocturnal sea-clouds
    for (let i = 0; i < 16; i++) {
      const cx = rng() * W;
      const cy = horizonY * (0.14 + rng() * 0.66);
      const cw = 220 + rng() * 380;
      const ch = 14 + rng() * 24;
      const cg = ctx.createRadialGradient(cx, cy, 4, cx, cy, cw * 0.5);
      cg.addColorStop(0, 'rgba(30, 24, 19, 0.30)');
      cg.addColorStop(1, 'rgba(12, 10, 8, 0)');
      ctx.fillStyle = cg;
      ctx.beginPath();
      ctx.ellipse(cx, cy, cw * 0.5, ch, 0, 0, Math.PI * 2);
      ctx.fill();
    }

    // Quiet etched drypoint stars
    const starCount = opts.starCount ?? 110;
    for (let i = 0; i < starCount; i++) {
      const sx = 34 + rng() * (W - 68);
      const sy = 28 + Math.pow(rng(), 1.32) * (horizonY * 0.76);
      const distLamp = Math.hypot(sx - lampX, sy - lampY);
      if (distLamp < 155) continue;
      const mag = rng();
      const alpha = (0.16 + mag * 0.42) * smoothstep(150, 420, distLamp) * (1 - (sy / horizonY) * 0.55);
      const rad = mag > 0.91 ? 1.4 : mag > 0.65 ? 0.95 : 0.6;
      ctx.fillStyle = `rgba(240, 226, 200, ${alpha.toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(sx, sy, rad, 0, Math.PI * 2);
      ctx.fill();
      if (mag > 0.93) {
        ctx.strokeStyle = `rgba(240, 226, 200, ${(alpha * 0.48).toFixed(3)})`;
        ctx.lineWidth = 0.55;
        ctx.beginPath();
        ctx.moveTo(sx - 5, sy); ctx.lineTo(sx + 5, sy);
        ctx.moveTo(sx, sy - 5); ctx.lineTo(sx, sy + 5);
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  // Classical 3-tiered Pharos of Alexandria + rocky Heptastadion mole in copperplate engraving
  function drawPharosTower(ctx, W, H, baseX, horizonY, scale = 1, opts = {}) {
    const s = scale;
    const totalH = 360 * s;
    const baseW = 78 * s;
    const moleY = horizonY + 12 * s;

    ctx.save();
    // 1. Rocky breakwater mole (Heptastadion) with seawall and surf stipple
    ctx.beginPath();
    ctx.moveTo(0, moleY + 18 * s);
    ctx.lineTo(0, moleY - 12 * s);
    ctx.quadraticCurveTo(baseX * 0.36, moleY - 16 * s, baseX * 0.66, moleY - 11 * s);
    ctx.lineTo(baseX - baseW * 0.78, moleY - 8 * s);
    ctx.lineTo(baseX + baseW * 0.78, moleY - 7 * s);
    ctx.quadraticCurveTo(baseX + baseW * 1.24, moleY + 2 * s, baseX + baseW * 1.56, moleY + 10 * s);
    ctx.lineTo(baseX + baseW * 1.72, moleY + 15 * s);
    ctx.lineTo(0, moleY + 18 * s);
    ctx.closePath();
    const moleGrad = ctx.createLinearGradient(0, moleY - 16 * s, 0, moleY + 16 * s);
    moleGrad.addColorStop(0, '#1D1712');
    moleGrad.addColorStop(0.55, '#0F0C09');
    moleGrad.addColorStop(1, '#070504');
    ctx.fillStyle = moleGrad;
    ctx.fill();

    // Irregular rock & masonry hatching along the mole
    ctx.strokeStyle = 'rgba(206, 172, 128, 0.22)';
    ctx.lineWidth = 0.7 * s;
    for (let x = 6; x < baseX + baseW * 1.42; x += (5.5 + hash2(x, 7) * 4) * s) {
      const rim = x < baseX + baseW * 0.78 ? moleY - 9 * s : moleY + (x - (baseX + baseW * 0.78)) * 0.22 - 7 * s;
      ctx.beginPath();
      ctx.moveTo(x, rim);
      ctx.lineTo(x - 3.5 * s, rim + (10 + hash2(x, 13) * 6) * s);
      ctx.stroke();
    }
    // Delicate foam waterline highlight
    ctx.strokeStyle = 'rgba(238, 210, 162, 0.34)';
    ctx.lineWidth = 0.8 * s;
    ctx.beginPath();
    ctx.moveTo(0, moleY + 12 * s);
    for (let x = 0; x <= baseX + baseW * 1.7; x += 10 * s) {
      ctx.lineTo(x, moleY + 12 * s + Math.sin(x * 0.08) * 1.3 * s);
    }
    ctx.stroke();

    // Helper for engraved ashlar masonry tiers
    const podTop = moleY - 26 * s;
    const drawBlock = (x, y, bw, tw, h) => {
      ctx.beginPath();
      ctx.moveTo(x - bw / 2, y);
      ctx.lineTo(x - tw / 2, y - h);
      ctx.lineTo(x + tw / 2, y - h);
      ctx.lineTo(x + bw / 2, y);
      ctx.closePath();
      const g = ctx.createLinearGradient(x - bw / 2, y, x + bw / 2, y);
      g.addColorStop(0, '#0C0907');
      g.addColorStop(0.54, '#1B1510');
      g.addColorStop(0.84, '#3D2E20');
      g.addColorStop(1, '#755638');
      ctx.fillStyle = g;
      ctx.fill();

      const courses = Math.max(4, Math.round(h / (7.5 * s)));
      for (let i = 1; i < courses; i++) {
        const f = i / courses;
        const cy = y - f * h;
        const half = mix(bw, tw, f) * 0.5;
        ctx.strokeStyle = 'rgba(226, 188, 136, 0.16)';
        ctx.lineWidth = 0.6 * s;
        ctx.beginPath();
        ctx.moveTo(x - half + 1, cy);
        ctx.lineTo(x + half - 1, cy);
        ctx.stroke();
      }
      ctx.strokeStyle = 'rgba(6, 5, 4, 0.56)';
      ctx.lineWidth = 0.78 * s;
      for (let k = 0; k < 7; k++) {
        const u = -0.46 + k * 0.082;
        ctx.beginPath();
        ctx.moveTo(x + bw * u, y - 1);
        ctx.lineTo(x + tw * u, y - h + 1);
        ctx.stroke();
      }
      ctx.strokeStyle = 'rgba(246, 210, 152, 0.46)';
      ctx.lineWidth = 0.95 * s;
      ctx.beginPath();
      ctx.moveTo(x + bw / 2, y);
      ctx.lineTo(x + tw / 2, y - h);
      ctx.stroke();
      ctx.strokeStyle = 'rgba(186, 152, 112, 0.24)';
      ctx.lineWidth = 0.7 * s;
      ctx.beginPath();
      ctx.moveTo(x - bw / 2, y);
      ctx.lineTo(x - tw / 2, y - h);
      ctx.stroke();
    };

    // Podium + arched gate at base
    drawBlock(baseX, moleY - 5 * s, baseW * 1.32, baseW * 1.16, 22 * s);
    ctx.fillStyle = '#070504';
    ctx.beginPath();
    ctx.arc(baseX + 8 * s, moleY - 12 * s, 5.2 * s, Math.PI, 0);
    ctx.lineTo(baseX + 13.2 * s, moleY - 5 * s);
    ctx.lineTo(baseX + 2.8 * s, moleY - 5 * s);
    ctx.closePath();
    ctx.fill();

    // Tier 1: Square battered limestone tower
    const t1H = totalH * 0.47;
    const t1Top = podTop - t1H;
    drawBlock(baseX, podTop, baseW, baseW * 0.78, t1H);
    for (let i = 0; i < 3; i++) {
      const wy = podTop - t1H * (0.28 + i * 0.24);
      ctx.fillStyle = '#070504';
      ctx.fillRect(baseX - 2.3 * s, wy - 7 * s, 4.6 * s, 11 * s);
      ctx.fillStyle = 'rgba(246, 190, 102, 0.44)';
      ctx.fillRect(baseX - 1.1 * s, wy - 5 * s, 2.2 * s, 7 * s);
    }
    // Tier 1 cornice & classical corner acroteria
    ctx.fillStyle = '#32241A';
    ctx.fillRect(baseX - baseW * 0.45, t1Top - 5.5 * s, baseW * 0.90, 6.5 * s);
    ctx.strokeStyle = 'rgba(248, 214, 156, 0.58)';
    ctx.lineWidth = 0.9 * s;
    ctx.beginPath();
    ctx.moveTo(baseX - baseW * 0.45, t1Top - 5.5 * s);
    ctx.lineTo(baseX + baseW * 0.45, t1Top - 5.5 * s);
    ctx.stroke();
    [-0.41, 0.41].forEach((off) => {
      ctx.fillStyle = '#261C15';
      ctx.fillRect(baseX + baseW * off - 2.2 * s, t1Top - 14 * s, 4.4 * s, 9 * s);
    });

    // Tier 2: Octagonal drum
    const t2H = totalH * 0.255;
    const t2Base = t1Top - 5.5 * s;
    const t2Top = t2Base - t2H;
    drawBlock(baseX, t2Base, baseW * 0.65, baseW * 0.55, t2H);
    ctx.strokeStyle = 'rgba(234, 196, 140, 0.26)';
    ctx.lineWidth = 0.7 * s;
    [-0.14, 0.14].forEach((f) => {
      ctx.beginPath();
      ctx.moveTo(baseX + baseW * f, t2Base);
      ctx.lineTo(baseX + baseW * f * 0.85, t2Top);
      ctx.stroke();
    });
    ctx.fillStyle = '#3B2C1F';
    ctx.fillRect(baseX - baseW * 0.34, t2Top - 4.5 * s, baseW * 0.68, 5 * s);
    ctx.strokeStyle = 'rgba(255, 226, 170, 0.72)';
    ctx.lineWidth = 1.0 * s;
    ctx.beginPath();
    ctx.moveTo(baseX - baseW * 0.34, t2Top - 4.5 * s);
    ctx.lineTo(baseX + baseW * 0.34, t2Top - 4.5 * s);
    ctx.stroke();

    // Tier 3: Open cylindrical peristyle tholos
    const t3Base = t2Top - 4.5 * s;
    const t3H = totalH * 0.148;
    const t3Top = t3Base - t3H;
    const tholosR = baseW * 0.245;
    const lampY = t3Base - t3H * 0.50;

    // Velvety inner hearth glow behind columns
    const fireGlow = ctx.createRadialGradient(baseX, lampY, 2 * s, baseX, lampY, tholosR * 2.5);
    fireGlow.addColorStop(0, 'rgba(255, 252, 236, 0.98)');
    fireGlow.addColorStop(0.28, 'rgba(252, 210, 128, 0.86)');
    fireGlow.addColorStop(0.65, 'rgba(212, 126, 52, 0.34)');
    fireGlow.addColorStop(1, 'rgba(180, 96, 36, 0)');
    ctx.fillStyle = fireGlow;
    ctx.beginPath();
    ctx.arc(baseX, lampY, tholosR * 2.5, 0, Math.PI * 2);
    ctx.fill();

    // Slender peristyle columns
    [-0.94, -0.56, -0.18, 0.18, 0.56, 0.94].forEach((f, idx) => {
      const cx = baseX + tholosR * f;
      const isOuter = idx === 0 || idx === 5;
      ctx.fillStyle = isOuter ? '#1B140E' : 'rgba(28, 20, 14, 0.80)';
      ctx.fillRect(cx - 1.35 * s, t3Top, 2.7 * s, t3H);
      ctx.fillStyle = 'rgba(255, 230, 174, 0.58)';
      ctx.fillRect(cx + (f < 0 ? 1.0 * s : -1.3 * s), t3Top + 2 * s, 0.7 * s, t3H - 4 * s);
    });

    // Cupola dome & classical finial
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
    domeG.addColorStop(1, '#684B30');
    ctx.fillStyle = domeG;
    ctx.fill();
    ctx.strokeStyle = 'rgba(246, 210, 148, 0.45)';
    ctx.lineWidth = 0.85 * s;
    ctx.stroke();

    ctx.strokeStyle = 'rgba(234, 200, 146, 0.55)';
    ctx.lineWidth = 1.1 * s;
    ctx.beginPath();
    ctx.moveTo(baseX, t3Top - 30 * s);
    ctx.lineTo(baseX, t3Top - 48 * s);
    ctx.stroke();
    ctx.fillStyle = '#EBC98B';
    ctx.beginPath();
    ctx.arc(baseX, t3Top - 40 * s, 2.2 * s, 0, Math.PI * 2);
    ctx.fill();

    // Velvety mezzotint lamp halo (soft painterly radiance, subtle burin rays)
    if (!opts.skipLampHalo) {
      const hs = opts.haloScale || 1;
      const haloR = hs * 290 * s;
      const halo = ctx.createRadialGradient(baseX, lampY, 2, baseX, lampY, haloR);
      halo.addColorStop(0, 'rgba(255, 252, 236, 0.96)');
      halo.addColorStop(0.07, 'rgba(252, 218, 142, 0.64)');
      halo.addColorStop(0.20, 'rgba(222, 146, 70, 0.25)');
      halo.addColorStop(0.46, 'rgba(164, 98, 44, 0.09)');
      halo.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.fillStyle = halo;
      ctx.beginPath();
      ctx.arc(baseX, lampY, haloR, 0, Math.PI * 2);
      ctx.fill();

      // Delicate short mezzotint rays (never spiky)
      for (let i = 0; i < 32; i++) {
        const a = (i / 32) * Math.PI * 2 + 0.05;
        const len = (42 + (i % 2 === 0 ? 48 : 24)) * s * hs;
        const rg = ctx.createLinearGradient(baseX, lampY, baseX + Math.cos(a) * len, lampY + Math.sin(a) * len);
        rg.addColorStop(0, 'rgba(255, 242, 202, 0.24)');
        rg.addColorStop(0.5, 'rgba(235, 184, 108, 0.06)');
        rg.addColorStop(1, 'rgba(235, 184, 108, 0)');
        ctx.strokeStyle = rg;
        ctx.lineWidth = 0.7;
        ctx.beginPath();
        ctx.moveTo(baseX + Math.cos(a) * 14 * s, lampY + Math.sin(a) * 14 * s);
        ctx.lineTo(baseX + Math.cos(a) * len, lampY + Math.sin(a) * len);
        ctx.stroke();
      }

      ctx.fillStyle = '#FFFDF5';
      ctx.beginPath();
      ctx.arc(baseX, lampY, 6.2 * s, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.restore();
    return { x: baseX, y: lampY, moleY };
  }

  // Soft feathered volumetric mezzotint Pharos beam (ZERO sharp triangle edges!)
  function drawPharosBeam(ctx, lx, ly, angleRad, spreadRad, length, opts = {}) {
    const intensity = opts.intensity ?? 1;
    const warmHex = opts.warmColor || '#F6C97E';
    const [wr, wg, wb] = hexRgb(warmHex);
    const rng = mulberry32(opts.seed || 991);

    ctx.save();
    ctx.globalCompositeOperation = 'screen';

    // 7 stacked concentric Gaussian-feathered cones -> silky soft atmospheric edge!
    const bands = [
      { mult: 1.72, a0: 0.06, a1: 0.025, a2: 0.008 },
      { mult: 1.44, a0: 0.08, a1: 0.036, a2: 0.012 },
      { mult: 1.20, a0: 0.11, a1: 0.050, a2: 0.017 },
      { mult: 0.98, a0: 0.14, a1: 0.064, a2: 0.022 },
      { mult: 0.76, a0: 0.16, a1: 0.072, a2: 0.024 },
      { mult: 0.54, a0: 0.17, a1: 0.070, a2: 0.020 },
      { mult: 0.32, a0: 0.20, a1: 0.065, a2: 0.014 },
    ];
    for (const b of bands) {
      const sp = spreadRad * b.mult;
      const x1 = lx + Math.cos(angleRad - sp) * length;
      const y1 = ly + Math.sin(angleRad - sp) * length;
      const x2 = lx + Math.cos(angleRad + sp) * length;
      const y2 = ly + Math.sin(angleRad + sp) * length;
      const g = ctx.createLinearGradient(lx, ly, lx + Math.cos(angleRad) * length, ly + Math.sin(angleRad) * length);
      g.addColorStop(0, `rgba(255, 246, 218, ${(b.a0 * intensity).toFixed(3)})`);
      g.addColorStop(0.28, `rgba(${wr},${wg},${wb},${(b.a1 * intensity).toFixed(3)})`);
      g.addColorStop(0.68, `rgba(${wr},${wg},${wb},${(b.a2 * intensity).toFixed(3)})`);
      g.addColorStop(1, `rgba(${wr},${wg},${wb},0)`);
      ctx.beginPath();
      ctx.moveTo(lx, ly);
      ctx.lineTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.closePath();
      ctx.fillStyle = g;
      ctx.fill();
    }

    // Feathered drypoint mezzotint rays falling smoothly to 0 at edges
    const rays = opts.rays ?? 42;
    for (let i = 0; i < rays; i++) {
      const f = (i / (rays - 1)) * 2 - 1;
      const a = angleRad + f * spreadRad * 1.12 + (rng() - 0.5) * 0.01;
      const edgeFade = Math.pow(Math.cos(clamp(Math.abs(f), 0, 1) * Math.PI * 0.5), 2.1);
      if (edgeFade < 0.02) continue;
      const rLen = length * (0.62 + rng() * 0.36);
      const rg = ctx.createLinearGradient(lx, ly, lx + Math.cos(a) * rLen, ly + Math.sin(a) * rLen);
      const a0 = 0.16 * edgeFade * intensity;
      rg.addColorStop(0, `rgba(255, 246, 220, ${a0.toFixed(3)})`);
      rg.addColorStop(0.42, `rgba(${wr},${wg},${wb},${(a0 * 0.42).toFixed(3)})`);
      rg.addColorStop(1, `rgba(${wr},${wg},${wb},0)`);
      ctx.strokeStyle = rg;
      ctx.lineWidth = i % 4 === 0 ? 1.0 : 0.55;
      ctx.beginPath();
      ctx.moveTo(lx + Math.cos(a) * 16, ly + Math.sin(a) * 16);
      ctx.lineTo(lx + Math.cos(a) * rLen, ly + Math.sin(a) * rLen);
      ctx.stroke();
    }

    // Fine sea-mist motes
    const motes = opts.motes ?? 80;
    for (let i = 0; i < motes; i++) {
      const dist = 55 + Math.pow(rng(), 0.78) * length * 0.85;
      const f = (rng() * 2 - 1);
      const edgeFade = Math.pow(Math.cos(Math.abs(f) * Math.PI * 0.5), 1.8);
      const a = angleRad + f * spreadRad * 0.98;
      const mx = lx + Math.cos(a) * dist;
      const my = ly + Math.sin(a) * dist;
      const fade = (1 - dist / length) * edgeFade;
      ctx.fillStyle = `rgba(255, 244, 214, ${(fade * 0.38 * intensity).toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(mx, my, 0.55 + rng() * 1.25, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.restore();
  }

  // Continuous organic copperplate sea (ZERO grid/brick artifacts!)
  // Modes: 'night' | 'mordant-split' | 'legenda-split'
  function drawEngravedSea(ctx, W, H, horizonY, opts = {}) {
    const seaH = H - horizonY;
    const mode = opts.mode || 'night';
    const lampX = opts.lampX ?? W * 0.15;
    const beamFootX = opts.beamFootX ?? null;
    const beamFootW = opts.beamFootW ?? W * 0.24;
    const extraLights = opts.lights || [];
    const splitTopX = opts.splitTopX ?? W * 0.585;
    const splitBotX = opts.splitBotX ?? W * 0.495;
    const splitAtY = (y) => mix(splitTopX, splitBotX, clamp(y / H, 0, 1));

    ctx.save();
    // 1. Base water tone
    if (mode === 'night') {
      const wg = ctx.createLinearGradient(0, horizonY, 0, H);
      wg.addColorStop(0, '#0D0A08');
      wg.addColorStop(0.28, '#080606');
      wg.addColorStop(1, '#040304');
      ctx.fillStyle = wg;
      ctx.fillRect(0, horizonY, W, seaH);
    } else if (mode === 'mordant-split') {
      ctx.fillStyle = '#EFE6D2';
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
      ctx.fillStyle = '#EFEFE8';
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

    // Subtle horizon line
    ctx.strokeStyle = mode === 'night' ? 'rgba(218, 184, 134, 0.28)' : 'rgba(116, 98, 76, 0.26)';
    ctx.lineWidth = 0.85;
    ctx.beginPath();
    ctx.moveTo(0, horizonY + 0.5);
    ctx.lineTo(W, horizonY + 0.5);
    ctx.stroke();

    // Organic flowing wave-wash ribbons for Mordant (enamel) and Legenda (coloured-pencil plate)
    if (mode === 'mordant-split' || mode === 'legenda-split') {
      const mDayPal = ['#A93E19', '#274764', '#27483B', '#B8842E', '#7E2A40'];
      const mNightPal = ['#B84A20', '#2D5880', '#2A5B47', '#D69436', '#8E324B'];
      const lDayPal = ['#2438C8', '#39A3DC', '#F3CD2B', '#CF2F72', '#57AB48'];
      const lNightPal = ['#788DFF', '#45B8F0', '#F5D342', '#FF72AB', '#48D3A3'];

      const drawRibbons = (isNight) => {
        ctx.save();
        ctx.beginPath();
        if (isNight) {
          ctx.moveTo(splitAtY(horizonY), horizonY);
          ctx.lineTo(W, horizonY); ctx.lineTo(W, H);
          ctx.lineTo(splitAtY(H), H);
        } else {
          ctx.moveTo(0, horizonY);
          ctx.lineTo(splitAtY(horizonY), horizonY);
          ctx.lineTo(splitAtY(H), H); ctx.lineTo(0, H);
        }
        ctx.closePath();
        ctx.clip();

        const pal = mode === 'mordant-split'
          ? (isNight ? mNightPal : mDayPal)
          : (isNight ? lNightPal : lDayPal);
        const rows = 26;
        for (let r = 0; r < rows; r++) {
          const t0 = Math.pow(r / rows, 1.85);
          const t1 = Math.pow((r + 1) / rows, 1.85);
          const y0 = horizonY + t0 * seaH;
          const y1 = horizonY + t1 * seaH;
          const amp = mix(1.4, 7.2, t0);
          let x = -((r * 119.3) % 180);
          let seg = 0;
          while (x < W + 60) {
            const w = mix(95, 240, t0) * (0.72 + hash2(r * 3.1, seg * 5.7) * 0.65);
            const colHex = pal[Math.floor(hash2(r * 7 + seg * 13, isNight ? 9 : 2) * pal.length)];
            const [cr, cg, cb] = hexRgb(colHex);
            const alpha = mode === 'mordant-split'
              ? (isNight ? 0.24 : 0.13)
              : (isNight ? 0.19 : 0.12);
            const ph = r * 1.17 + seg * 0.8;
            ctx.beginPath();
            ctx.moveTo(x, y0 + Math.sin(x * 0.011 + ph) * amp);
            ctx.bezierCurveTo(
              x + w * 0.33, y0 - amp * 0.9,
              x + w * 0.66, y0 + amp * 1.0,
              x + w, y0 + Math.sin((x + w) * 0.011 + ph) * amp
            );
            ctx.lineTo(x + w, y1 + Math.sin((x + w) * 0.011 + ph) * amp * 0.85);
            ctx.bezierCurveTo(
              x + w * 0.66, y1 + amp * 0.9,
              x + w * 0.33, y1 - amp * 0.8,
              x, y1 + Math.sin(x * 0.011 + ph) * amp * 0.85
            );
            ctx.closePath();
            ctx.fillStyle = `rgba(${cr},${cg},${cb},${alpha.toFixed(3)})`;
            ctx.fill();
            // Mordant: fine cloisonné gold/sepia wave seams
            if (mode === 'mordant-split') {
              ctx.strokeStyle = isNight ? 'rgba(226, 190, 126, 0.22)' : 'rgba(64, 48, 34, 0.16)';
              ctx.lineWidth = mix(0.5, 1.1, t0);
              ctx.stroke();
            }
            x += w * 0.94;
            seg++;
          }
        }
        ctx.restore();
      };
      drawRibbons(false);
      drawRibbons(true);
    }

    // Swell height field shared by continuous lines and organic highlight strokes
    const waveY = (x, yBase, tp, i) => {
      const amp = mix(0.55, 6.2, tp);
      const w1 = Math.sin(x * mix(0.018, 0.0068, tp) + i * 0.62);
      const w2 = Math.cos(x * mix(0.031, 0.012, tp) - i * 0.41 + 1.3);
      return yBase + (w1 * 0.62 + w2 * 0.38) * amp;
    };

    const lightAt = (xm, yBase, t, tp) => {
      const colHalfW = mix(22, 185, Math.pow(t, 1.32));
      const lampDist = Math.abs(xm - lampX) / colHalfW;
      const lampShimmer = Math.exp(-lampDist * lampDist * 1.45);

      let beamLit = 0;
      if (beamFootX != null) {
        const bw = beamFootW * mix(0.62, 1.45, tp);
        const bd = (xm - beamFootX) / bw;
        beamLit = Math.exp(-bd * bd * 1.15) * (0.48 + 0.52 * (1 - tp * 0.42));
      }

      let extraLit = 0;
      for (const L of extraLights) {
        const lw = L.w * mix(0.55, 1.45, tp);
        const ld = (xm - L.x) / lw;
        extraLit = Math.max(extraLit, Math.exp(-ld * ld * 1.5) * L.strength);
      }
      return clamp(lampShimmer * 0.95 + beamLit * 1.05 + extraLit, 0, 1.35);
    };

    // Pass 1: Continuous undulating copperplate burin wave lines across full width (zero brick breaks!)
    const rowCount = opts.rows || 148;
    for (let i = 1; i <= rowCount; i++) {
      const t = i / rowCount;
      const tp = Math.pow(t, 2.08);
      const yBase = horizonY + tp * seaH;
      const lw = mix(0.45, 1.45, tp);

      if (mode === 'night') {
        ctx.strokeStyle = `rgba(116, 102, 88, ${(mix(0.11, 0.24, tp)).toFixed(3)})`;
        ctx.lineWidth = lw;
        ctx.beginPath();
        for (let x = 0; x <= W; x += 14) {
          const y = waveY(x, yBase, tp, i);
          if (x === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.stroke();
      } else {
        // Split Day / Night continuous wave lines
        const sx = splitAtY(yBase);
        // Day side
        ctx.strokeStyle = mode === 'mordant-split'
          ? `rgba(48, 38, 30, ${mix(0.16, 0.30, tp).toFixed(3)})`
          : `rgba(36, 35, 43, ${mix(0.15, 0.28, tp).toFixed(3)})`;
        ctx.lineWidth = lw * 0.85;
        ctx.beginPath();
        for (let x = 0; x <= sx; x += 12) {
          const y = waveY(x, yBase, tp, i);
          if (x === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.stroke();
        // Night side
        ctx.strokeStyle = mode === 'mordant-split'
          ? `rgba(208, 172, 122, ${mix(0.12, 0.24, tp).toFixed(3)})`
          : `rgba(176, 184, 240, ${mix(0.12, 0.24, tp).toFixed(3)})`;
        ctx.beginPath();
        for (let x = sx; x <= W; x += 12) {
          const y = waveY(x, yBase, tp, i);
          if (x === sx) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.stroke();

        // Legenda: fluid coloured-pencil contour flicks along wave swells
        if (mode === 'legenda-split' && i % 2 === 0) {
          let x = (i * 53.7) % 90;
          while (x < W) {
            const len = mix(22, 85, tp) * (0.6 + hash2(x * 0.02, i) * 0.8);
            const isN = x + len * 0.5 >= sx;
            const pick = hash2(i, x * 0.05);
            ctx.strokeStyle = isN
              ? (pick > 0.5 ? 'rgba(141, 156, 255, 0.34)' : 'rgba(245, 211, 66, 0.26)')
              : (pick > 0.5 ? 'rgba(36, 56, 200, 0.30)' : 'rgba(57, 163, 220, 0.32)');
            ctx.lineWidth = mix(0.8, 1.5, tp);
            ctx.beginPath();
            ctx.moveTo(x, waveY(x, yBase, tp, i));
            ctx.quadraticCurveTo(x + len * 0.5, waveY(x + len * 0.5, yBase, tp, i) - 1.2, x + len, waveY(x + len, yBase, tp, i));
            ctx.stroke();
            x += len + mix(24, 95, tp) * (0.5 + hash2(i * 1.7, x * 0.01));
          }
        }
      }

      // Pass 2: Organic staggered luminous crest glints (irregular lengths, tapered curves — ZERO grid columns!)
      if (mode === 'night' || mode === 'mordant-split') {
        let x = -((i * 89.3) % 130);
        while (x < W) {
          const seg = mix(14, 92, tp) * (0.55 + hash2(x * 0.019, i * 2.3) * 0.95);
          const xm = x + seg * 0.5;
          const lit = lightAt(xm, yBase, t, tp);
          const n = fbm(xm * 0.005, tp * 7.5 + i * 0.08);
          const isNightSide = mode === 'night' || xm >= splitAtY(yBase);
          if (isNightSide && lit > 0.14 && n > 0.42) {
            const gAmt = clamp((lit - 0.10) * 1.1 * smoothstep(0.40, 0.82, n), 0, 1);
            if (gAmt > 0.06) {
              const r = Math.round(mix(178, 255, gAmt));
              const g = Math.round(mix(128, 238, gAmt));
              const b = Math.round(mix(74, 190, gAmt));
              const alpha = clamp(0.14 + gAmt * 0.78, 0.12, 0.90);
              const gx = ctx.createLinearGradient(x, 0, x + seg, 0);
              gx.addColorStop(0, `rgba(${r},${g},${b},0)`);
              gx.addColorStop(0.25, `rgba(${r},${g},${b},${alpha.toFixed(3)})`);
              gx.addColorStop(0.75, `rgba(${r},${g},${b},${alpha.toFixed(3)})`);
              gx.addColorStop(1, `rgba(${r},${g},${b},0)`);
              ctx.strokeStyle = gx;
              ctx.lineWidth = mix(0.65, 2.3, tp) * (0.65 + gAmt * 0.55);
              ctx.beginPath();
              ctx.moveTo(x, waveY(x, yBase, tp, i));
              ctx.quadraticCurveTo(xm, waveY(xm, yBase, tp, i) - mix(0.3, 1.5, tp), x + seg, waveY(x + seg, yBase, tp, i));
              ctx.stroke();
            }
          }
          x += seg + mix(6, 36, tp) * (0.4 + hash2(i * 3.1, x * 0.013));
        }
      }
    }
    ctx.restore();
  }

  // Distinct classical 17th-century copperplate ships ('caravel' = 3-masted merchantman; 'xebec' = 2-masted lateen vessel)
  function drawEngravedShip(ctx, cx, waterY, scale = 1, opts = {}) {
    const s = scale;
    const lit = opts.lit ?? 0.65;
    const laden = !!opts.laden;
    const rig = opts.rig || 'caravel';
    const facingLeft = opts.facingLeft !== false;
    const dir = facingLeft ? -1 : 1;

    ctx.save();
    ctx.translate(cx, waterY);

    const hullL = (rig === 'xebec' ? 116 : 138) * s;
    const hullH = (laden ? 16 : rig === 'xebec' ? 15 : 19) * s;
    const sink = laden ? 5 * s : 0;

    // 1. Rippled organic dark hull & stern-lantern reflection in water
    for (let r = 0; r < 15; r++) {
      const ry = 3 * s + r * 3.1 * s;
      const drift = Math.sin(r * 1.7 + cx * 0.05) * 4 * s;
      const rw = hullL * (0.46 - r * 0.024) * (0.82 + Math.cos(r * 1.4) * 0.18);
      ctx.strokeStyle = `rgba(4, 3, 3, ${(0.52 - r * 0.03).toFixed(3)})`;
      ctx.lineWidth = 1.7 * s;
      ctx.beginPath();
      ctx.moveTo(-rw + drift, ry);
      ctx.lineTo(rw + drift, ry);
      ctx.stroke();
      const lx = -dir * hullL * 0.44 + drift * 0.6;
      const lrw = (2.8 + r * 1.0) * s;
      ctx.strokeStyle = `rgba(248, 206, 128, ${(0.36 * (1 - r / 15) * (0.5 + lit * 0.5)).toFixed(3)})`;
      ctx.lineWidth = 0.95 * s;
      ctx.beginPath();
      ctx.moveTo(lx - lrw, ry + 1);
      ctx.lineTo(lx + lrw, ry + 1);
      ctx.stroke();
    }

    // 2. Hull silhouette
    ctx.beginPath();
    ctx.moveTo(dir * hullL * 0.58, -hullH * 0.68 + sink);
    ctx.quadraticCurveTo(dir * hullL * 0.45, 2 * s, dir * hullL * 0.34, 3 * s);
    ctx.lineTo(-dir * hullL * 0.42, 3 * s);
    ctx.quadraticCurveTo(-dir * hullL * 0.50, -hullH * 0.4 + sink, -dir * hullL * 0.52, -hullH * (rig === 'xebec' ? 1.15 : 1.40) + sink);
    ctx.lineTo(-dir * hullL * 0.24, -hullH * (rig === 'xebec' ? 0.96 : 1.18) + sink);
    ctx.quadraticCurveTo(0, -hullH * 0.52 + sink, dir * hullL * 0.38, -hullH * 0.80 + sink);
    ctx.closePath();
    const hullG = ctx.createLinearGradient(0, -hullH * 1.4, 0, 3 * s);
    hullG.addColorStop(0, lit > 0.5 ? '#2E2318' : '#1A1410');
    hullG.addColorStop(0.55, '#130E0B');
    hullG.addColorStop(1, '#080605');
    ctx.fillStyle = hullG;
    ctx.fill();
    ctx.strokeStyle = `rgba(234, 198, 142, ${(0.28 + lit * 0.38).toFixed(3)})`;
    ctx.lineWidth = 0.85 * s;
    ctx.stroke();

    // Hull plank lines
    for (let p = 0; p < 3; p++) {
      const py = -hullH * (0.24 + p * 0.22) + sink;
      ctx.strokeStyle = `rgba(218, 180, 128, ${(0.12 + lit * 0.16).toFixed(3)})`;
      ctx.lineWidth = 0.55 * s;
      ctx.beginPath();
      ctx.moveTo(dir * hullL * 0.44, py);
      ctx.quadraticCurveTo(0, py + 2.8 * s, -dir * hullL * 0.48, py - 2.6 * s);
      ctx.stroke();
    }

    // Bowsprit
    ctx.strokeStyle = `rgba(228, 192, 140, ${(0.34 + lit * 0.34).toFixed(3)})`;
    ctx.lineWidth = 1.0 * s;
    ctx.beginPath();
    ctx.moveTo(dir * hullL * 0.46, -hullH * 0.72 + sink);
    ctx.lineTo(dir * hullL * 0.84, -hullH * 1.56 + sink);
    ctx.stroke();

    // 3. Masts & sails (caravel vs sleek lateen xebec)
    const masts = rig === 'xebec'
      ? [
          { x: dir * hullL * 0.14, h: 86 * s, sailW: 44 * s, sailH: 64 * s, lateen: true },
          { x: -dir * hullL * 0.24, h: 66 * s, sailW: 34 * s, sailH: 48 * s, lateen: true },
        ]
      : [
          { x: dir * hullL * 0.22, h: 74 * s, sailW: 34 * s, sailH: 46 * s },
          { x: -dir * hullL * 0.04, h: 98 * s, sailW: 48 * s, sailH: 62 * s },
          { x: -dir * hullL * 0.31, h: 66 * s, sailW: 30 * s, sailH: 40 * s, lateen: true },
        ];

    // Rigging hairlines
    ctx.strokeStyle = `rgba(214, 180, 134, ${(0.16 + lit * 0.18).toFixed(3)})`;
    ctx.lineWidth = 0.55 * s;
    masts.forEach((m, idx) => {
      const topY = -hullH * 0.7 + sink - m.h;
      ctx.beginPath();
      ctx.moveTo(m.x, topY + m.h * 0.18); ctx.lineTo(m.x - 10 * s, -hullH * 0.7 + sink);
      ctx.moveTo(m.x, topY + m.h * 0.18); ctx.lineTo(m.x + 10 * s, -hullH * 0.7 + sink);
      if (idx === 0) {
        ctx.moveTo(m.x, topY + 6 * s); ctx.lineTo(dir * hullL * 0.78, -hullH * 1.44 + sink);
      } else {
        ctx.moveTo(m.x, topY + 6 * s); ctx.lineTo(masts[idx - 1].x, -hullH * 0.7 + sink - masts[idx - 1].h * 0.4);
      }
      ctx.stroke();
    });

    masts.forEach((m) => {
      const baseY = -hullH * 0.72 + sink;
      const topY = baseY - m.h;

      ctx.strokeStyle = `rgba(224, 188, 138, ${(0.40 + lit * 0.36).toFixed(3)})`;
      ctx.lineWidth = 1.3 * s;
      ctx.beginPath(); ctx.moveTo(m.x, baseY); ctx.lineTo(m.x, topY); ctx.stroke();

      // Pennant
      ctx.strokeStyle = `rgba(238, 206, 152, ${(0.35 + lit * 0.42).toFixed(3)})`;
      ctx.lineWidth = 0.8 * s;
      ctx.beginPath();
      ctx.moveTo(m.x, topY + 1 * s);
      ctx.quadraticCurveTo(m.x - dir * 8 * s, topY - 2 * s, m.x - dir * 18 * s, topY + 3 * s);
      ctx.stroke();

      if (laden) {
        const yardY = topY + m.h * 0.34;
        ctx.strokeStyle = `rgba(236, 202, 148, ${(0.45 + lit * 0.40).toFixed(3)})`;
        ctx.lineWidth = 1.15 * s;
        ctx.beginPath(); ctx.moveTo(m.x - m.sailW * 0.42, yardY); ctx.lineTo(m.x + m.sailW * 0.42, yardY); ctx.stroke();
        ctx.fillStyle = `rgba(228, 198, 152, ${(0.22 + lit * 0.28).toFixed(3)})`;
        ctx.beginPath(); ctx.ellipse(m.x, yardY + 2.5 * s, m.sailW * 0.38, 4.2 * s, 0, 0, Math.PI * 2); ctx.fill();
      } else if (m.lateen) {
        const y1 = topY - 6 * s, x1 = m.x + dir * (m.sailW * 0.68);
        const y2 = baseY - 14 * s, x2 = m.x - dir * (m.sailW * 0.85);
        const y3 = baseY - 6 * s, x3 = m.x + dir * (m.sailW * 0.54);
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.quadraticCurveTo(m.x + dir * 4 * s, (y1 + y2) * 0.48, x2, y2);
        ctx.quadraticCurveTo(m.x - dir * 2 * s, y3 + 5 * s, x3, y3);
        ctx.quadraticCurveTo(m.x + dir * (m.sailW * 0.78), (y1 + y3) * 0.5, x1, y1);
        ctx.closePath();
        const sg = ctx.createLinearGradient(x2, y2, x1, y1);
        sg.addColorStop(0, 'rgba(38, 29, 22, 0.70)');
        sg.addColorStop(0.55, `rgba(174, 142, 102, ${(0.24 + lit * 0.32).toFixed(2)})`);
        sg.addColorStop(1, `rgba(246, 224, 178, ${(0.22 + lit * 0.52).toFixed(2)})`);
        ctx.fillStyle = sg; ctx.fill();
        ctx.strokeStyle = `rgba(242, 214, 166, ${(0.36 + lit * 0.40).toFixed(2)})`;
        ctx.lineWidth = 0.85 * s; ctx.stroke();
        // Diagonal lateen yard spar
        ctx.lineWidth = 1.15 * s;
        ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
      } else {
        [
          { yTop: topY + m.h * 0.40, h: m.sailH * 0.52, w: m.sailW },
          { yTop: topY + m.h * 0.14, h: m.sailH * 0.34, w: m.sailW * 0.70 },
        ].forEach((tr) => {
          const left = m.x - tr.w * 0.5, right = m.x + tr.w * 0.5, belly = dir * tr.w * 0.24;
          ctx.beginPath();
          ctx.moveTo(left, tr.yTop); ctx.lineTo(right, tr.yTop);
          ctx.quadraticCurveTo(right + belly, tr.yTop + tr.h * 0.52, right - tr.w * 0.06, tr.yTop + tr.h);
          ctx.quadraticCurveTo(m.x + belly * 0.5, tr.yTop + tr.h * 0.90, left + tr.w * 0.06, tr.yTop + tr.h);
          ctx.quadraticCurveTo(left + belly, tr.yTop + tr.h * 0.52, left, tr.yTop);
          ctx.closePath();
          const sg = ctx.createLinearGradient(left, tr.yTop, right, tr.yTop);
          sg.addColorStop(0, `rgba(248, 228, 184, ${(0.24 + lit * 0.54).toFixed(2)})`);
          sg.addColorStop(0.55, `rgba(176, 144, 102, ${(0.22 + lit * 0.30).toFixed(2)})`);
          sg.addColorStop(1, 'rgba(34, 26, 20, 0.72)');
          ctx.fillStyle = sg; ctx.fill();
          ctx.save(); ctx.clip();
          ctx.strokeStyle = `rgba(26, 20, 15, ${(0.28 + (1 - lit) * 0.18).toFixed(2)})`;
          ctx.lineWidth = 0.55 * s;
          for (let hy = tr.yTop + 3.5 * s; hy < tr.yTop + tr.h; hy += 3.8 * s) {
            ctx.beginPath();
            ctx.moveTo(left - 2, hy);
            ctx.quadraticCurveTo(m.x + belly * 0.5, hy + 1.8 * s, right + 4, hy - 0.5 * s);
            ctx.stroke();
          }
          ctx.restore();
          ctx.strokeStyle = `rgba(240, 212, 162, ${(0.36 + lit * 0.40).toFixed(2)})`;
          ctx.lineWidth = 0.8 * s; ctx.stroke();
          ctx.lineWidth = 1.15 * s;
          ctx.beginPath(); ctx.moveTo(left - 3 * s, tr.yTop); ctx.lineTo(right + 3 * s, tr.yTop); ctx.stroke();
        });
      }
    });

    // Warm stern & deck lanterns
    const drawLantern = (lx, ly, r) => {
      const lg = ctx.createRadialGradient(lx, ly, 0.4, lx, ly, r * 6.5);
      lg.addColorStop(0, 'rgba(255, 250, 228, 0.95)');
      lg.addColorStop(0.28, 'rgba(248, 198, 106, 0.48)');
      lg.addColorStop(1, 'rgba(248, 198, 106, 0)');
      ctx.fillStyle = lg;
      ctx.beginPath(); ctx.arc(lx, ly, r * 6.5, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#FFFBEF';
      ctx.beginPath(); ctx.arc(lx, ly, r, 0, Math.PI * 2); ctx.fill();
    };
    drawLantern(-dir * hullL * 0.49, -hullH * (rig === 'xebec' ? 1.24 : 1.50) + sink, 2.0 * s);
    if (laden) {
      drawLantern(-dir * hullL * 0.14, -hullH * 0.92 + sink, 1.6 * s);
      drawLantern(dir * hullL * 0.22, -hullH * 0.98 + sink, 1.5 * s);
    }

    ctx.restore();
  }

  // Genuine Voronoi-packed leaded-glass Cloisonné rosettes (faithful to app/ui/graphs/cloisonne!)
  function drawCloisonneClusters(ctx, clusters, opts = {}) {
    const rng = mulberry32(opts.seed || 4129);
    const progress = opts.progress ?? 1;
    const opacity = opts.opacity ?? 1;
    const showLabels = opts.showLabels !== false;
    const drawLinks = opts.drawLinks !== false;
    const wireframeUnlit = !!opts.wireframeUnlit;

    ctx.save();
    ctx.globalAlpha = opacity;

    const placed = clusters.map((c) => {
      const { cells, outer } = buildVoronoiRosette(c.cx, c.cy, c.R, c.count, rng);
      const enriched = cells.map((cell) => ({
        ...cell,
        born: c.bornAt + cell.radNorm * 0.16,
        hue: c.hue,
      }));
      return { ...c, cells: enriched, outer };
    });

    // Subtle real link arcs
    if (drawLinks && opts.links) {
      for (const [ia, ib] of opts.links) {
        const a = placed[ia], b = placed[ib];
        if (!a || !b) continue;
        const bothLit = progress >= a.bornAt && progress >= b.bornAt;
        const oneLit = progress >= a.bornAt || progress >= b.bornAt;
        if (!oneLit && !wireframeUnlit) continue;
        const mx = (a.cx + b.cx) * 0.5;
        const my = (a.cy + b.cy) * 0.5 - Math.hypot(b.cx - a.cx, b.cy - a.cy) * 0.13;
        ctx.save();
        ctx.beginPath();
        ctx.moveTo(a.cx, a.cy);
        ctx.quadraticCurveTo(mx, my, b.cx, b.cy);
        ctx.strokeStyle = bothLit ? 'rgba(240, 206, 144, 0.34)' : 'rgba(218, 186, 134, 0.13)';
        ctx.lineWidth = bothLit ? 1.1 : 0.7;
        if (!bothLit) ctx.setLineDash([4, 6]);
        ctx.stroke();
        ctx.restore();
      }
    }

    // Unglazed wireframe leadwork waiting for incoming lights
    if (wireframeUnlit) {
      for (const c of placed) {
        for (const cell of c.cells) {
          if (progress >= cell.born) continue;
          ctx.beginPath();
          cell.verts.forEach(([x, y], idx) => (idx ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
          ctx.closePath();
          ctx.fillStyle = 'rgba(255, 244, 222, 0.016)';
          ctx.fill();
          ctx.strokeStyle = 'rgba(216, 188, 138, 0.18)';
          ctx.lineWidth = 0.75;
          ctx.stroke();
        }
      }
    }

    // Glazed Voronoi stained-glass rosettes
    for (const c of placed) {
      if (progress >= c.bornAt) {
        const [hr, hg, hb] = hexRgb(c.hue);
        const cg = ctx.createRadialGradient(c.cx, c.cy, 4, c.cx, c.cy, c.R * 1.48);
        cg.addColorStop(0, `rgba(${hr},${hg},${hb},0.28)`);
        cg.addColorStop(0.65, `rgba(${hr},${hg},${hb},0.08)`);
        cg.addColorStop(1, `rgba(${hr},${hg},${hb},0)`);
        ctx.fillStyle = cg;
        ctx.beginPath();
        ctx.arc(c.cx, c.cy, c.R * 1.48, 0, Math.PI * 2);
        ctx.fill();

        // Dark lead backing under the rosette so came channels read cleanly
        ctx.beginPath();
        c.outer.forEach(([x, y], idx) => (idx ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
        ctx.closePath();
        ctx.fillStyle = 'rgba(12, 9, 8, 0.72)';
        ctx.fill();
      }

      for (const cell of c.cells) {
        const age = progress - cell.born;
        if (age < 0) continue;
        const fresh = clamp(1 - age / 0.16, 0, 1);
        const [r, g, b] = hexRgb(cell.hue);
        const lift = 0.74 + cell.tone * 0.44;
        const rr = Math.min(255, Math.round(r * lift + fresh * 110));
        const gg = Math.min(255, Math.round(g * lift + fresh * 86));
        const bb = Math.min(255, Math.round(b * lift + fresh * 42));

        ctx.beginPath();
        cell.verts.forEach(([x, y], idx) => (idx ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
        ctx.closePath();
        const grad = ctx.createRadialGradient(cell.cx - cell.r * 0.22, cell.cy - cell.r * 0.22, 1, cell.cx, cell.cy, cell.r * 1.15);
        grad.addColorStop(0, `rgba(${Math.min(255, rr + 56)},${Math.min(255, gg + 48)},${Math.min(255, bb + 40)},0.95)`);
        grad.addColorStop(0.68, `rgba(${rr},${gg},${bb},0.88)`);
        grad.addColorStop(1, `rgba(${Math.round(rr * 0.42)},${Math.round(gg * 0.42)},${Math.round(bb * 0.42)},0.96)`);
        ctx.fillStyle = grad;
        ctx.fill();

        // Warm gilded lead rim
        ctx.strokeStyle = fresh > 0.22
          ? `rgba(255, 238, 178, ${(0.75 + fresh * 0.25).toFixed(2)})`
          : 'rgba(228, 194, 130, 0.62)';
        ctx.lineWidth = fresh > 0.22 ? 1.45 : 1.05;
        ctx.stroke();

        // Tiny brass stud at selected cell centers
        if (cell.tone > 0.78 || fresh > 0.35) {
          ctx.fillStyle = fresh > 0.35 ? '#FFF8DE' : 'rgba(246, 218, 158, 0.78)';
          ctx.beginPath();
          ctx.arc(cell.cx, cell.cy, fresh > 0.35 ? 2.0 : 1.25, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      // Outer brass frame ring around lit rosette
      if (progress >= c.bornAt) {
        ctx.beginPath();
        c.outer.forEach(([x, y], idx) => (idx ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
        ctx.closePath();
        ctx.strokeStyle = 'rgba(232, 198, 136, 0.44)';
        ctx.lineWidth = 1.6;
        ctx.stroke();
      }
    }

    if (showLabels) {
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      for (const c of placed) {
        const lit = progress >= c.bornAt;
        if (!lit && !wireframeUnlit) continue;
        const size = c.primary ? 24 : 19;
        ctx.font = `italic ${size}px "IM Fell Double Pica", Georgia, serif`;
        const ly = c.cy + c.R * 0.94 + 20;
        ctx.fillStyle = 'rgba(6, 5, 4, 0.84)';
        ctx.fillText(c.name, c.cx + 1.5, ly + 1.5);
        ctx.fillStyle = lit ? 'rgba(250, 240, 218, 0.97)' : 'rgba(218, 200, 170, 0.42)';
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
    drawEngravedSea(ctx, W, H, horizonY, { mode: 'night', lampX: towerX, rows: 150 });
    drawPharosTower(ctx, W, H, towerX, horizonY, 1.04, { haloScale: 1.24 });
    drawPlateMark(ctx, W, H, false);
  }

  // ==================== STILL 2: THE BEAM OVER THE SHELF ====================
  function drawStillBeamShelf(canvas) {
    const ctx = canvas.getContext('2d'), W = canvas.width, H = canvas.height;
    const horizonY = Math.round(H * 0.575);
    const towerX = Math.round(W * 0.13);

    drawEngravedNightSky(ctx, W, H, horizonY, towerX, horizonY - 285, { seed: 202, starCount: 95 });
    drawEngravedSea(ctx, W, H, horizonY, {
      mode: 'night',
      lampX: towerX,
      beamFootX: W * 0.56,
      beamFootW: W * 0.30,
      rows: 142,
    });
    const lamp = drawPharosTower(ctx, W, H, towerX, horizonY, 0.98, { haloScale: 1.05 });

    // Wide feathered beam sweeping gracefully across the water & sky
    const beamAngle = 0.085;
    const beamSpread = 0.285;
    const beamLen = W * 0.96;
    drawPharosBeam(ctx, lamp.x, lamp.y, beamAngle, beamSpread, beamLen, {
      intensity: 1.06,
      rays: 48,
      motes: 100,
      seed: 205,
    });

    // Paint the revealed worlds onto an offscreen layer and fade them softly with the beam's cone (ZERO hard clips!)
    const off = document.createElement('canvas');
    off.width = W; off.height = H;
    const o = off.getContext('2d');

    // 1. Engraved celestial / planet meridian in far right of beam
    o.save();
    const px = W * 0.78, py = H * 0.25, pr = 132;
    o.strokeStyle = 'rgba(242, 212, 158, 0.26)';
    o.lineWidth = 0.95;
    o.beginPath(); o.arc(px, py, pr, 0, Math.PI * 2); o.stroke();
    for (let k = -2; k <= 2; k++) {
      o.beginPath();
      o.ellipse(px, py, pr * Math.abs(Math.cos(k * 0.34)), pr, 0.22, 0, Math.PI * 2);
      o.strokeStyle = 'rgba(242, 212, 158, 0.14)';
      o.stroke();
      o.beginPath();
      o.ellipse(px, py + k * 28, pr * Math.sqrt(Math.max(0.1, 1 - (k * 28 / pr) ** 2)), 14, 0.18, 0, Math.PI * 2);
      o.stroke();
    }
    o.restore();

    // 2. Voronoi Cloisonné enamel blooms emerging in upper-center of beam
    drawCloisonneClusters(o, [
      { name: '', cx: W * 0.44, cy: H * 0.23, R: 74, hue: '#274764', count: 22, bornAt: 0 },
      { name: '', cx: W * 0.56, cy: H * 0.19, R: 62, hue: '#A93E19', count: 18, bornAt: 0 },
      { name: '', cx: W * 0.63, cy: H * 0.28, R: 50, hue: '#27483B', count: 15, bornAt: 0 },
    ], { seed: 211, progress: 1, opacity: 0.74, showLabels: false, drawLinks: true, links: [[0, 1], [1, 2], [0, 2]] });

    // 3. Wheeling murmuration flock ribbon
    o.save();
    const rngF = mulberry32(219);
    for (let i = 0; i < 68; i++) {
      const u = i / 68;
      const bx = W * (0.31 + u * 0.54) + (rngF() - 0.5) * 44;
      const by = H * (0.33 - Math.sin(u * Math.PI) * 0.14 + u * 0.04) + (rngF() - 0.5) * 32;
      const bs = 2.6 + rngF() * 3.0;
      const a = 0.28 + Math.sin(u * Math.PI) * 0.46;
      o.strokeStyle = `rgba(248, 224, 178, ${a.toFixed(2)})`;
      o.lineWidth = 1.05;
      o.beginPath();
      o.moveTo(bx - bs * 1.4, by - bs * 0.4);
      o.quadraticCurveTo(bx - bs * 0.3, by - bs * 0.9, bx, by);
      o.quadraticCurveTo(bx + bs * 0.4, by - bs * 0.8, bx + bs * 1.5, by - bs * 0.2);
      o.stroke();
    }
    o.restore();

    // 4. Full intact bookshelf standing squarely in the warm heart of the beam (ZERO clipped spines!)
    const shelfY = Math.round(H * 0.545);
    const shelfX = Math.round(W * 0.355);
    const books = [
      { title: 'Phaedrus', w: 29, h: 174, col: '#A8822F', ink: '#1D160C' },
      { title: 'Divine Comedy', w: 39, h: 204, col: '#3B4225', ink: '#EEDDBB' },
      { title: 'Religio Medici', w: 31, h: 184, col: '#63221C', ink: '#F2E2C6' },
      { title: 'Frankenstein', w: 34, h: 196, col: '#9B4B24', ink: '#F6E8CE' },
      { title: 'Essays', w: 32, h: 188, col: '#8E262E', ink: '#F5E5C8' },
      { title: 'Moby-Dick', w: 50, h: 214, col: '#1C222B', ink: '#F2E4C6' },
      { title: 'Walden', w: 36, h: 198, col: '#BFA979', ink: '#221C14' },
      { title: 'Leaves of Grass', w: 38, h: 210, col: '#283D34', ink: '#EDE0C4' },
      { title: 'Origin of Species', w: 43, h: 194, col: '#342C24', ink: '#EDE0C4' },
    ];
    let curX = shelfX;
    for (const bk of books) {
      const bx = curX, by = shelfY - bk.h;
      const bg = o.createLinearGradient(bx, by, bx + bk.w, by);
      bg.addColorStop(0, '#FFF1D2');
      bg.addColorStop(0.08, bk.col);
      bg.addColorStop(0.84, bk.col);
      bg.addColorStop(1, '#090706');
      o.fillStyle = bg;
      o.fillRect(bx, by, bk.w, bk.h);
      o.fillStyle = 'rgba(255, 236, 188, 0.22)';
      o.fillRect(bx, by, 3.5, bk.h);
      o.fillStyle = 'rgba(232, 194, 124, 0.56)';
      o.fillRect(bx + 2, by + 16, bk.w - 4, 1.5);
      o.fillRect(bx + 2, by + 22, bk.w - 4, 1);
      o.fillRect(bx + 2, by + bk.h - 20, bk.w - 4, 1.5);
      o.save();
      o.translate(bx + bk.w * 0.52, by + bk.h * 0.52);
      o.rotate(-Math.PI / 2);
      o.fillStyle = bk.ink;
      o.font = 'italic 16px "IM Fell Double Pica", Georgia, serif';
      o.textAlign = 'center';
      o.textBaseline = 'middle';
      o.fillText(bk.title, 0, 0);
      o.restore();
      o.strokeStyle = 'rgba(240, 212, 162, 0.28)';
      o.lineWidth = 0.8;
      o.strokeRect(bx, by, bk.w, bk.h);
      curX += bk.w + 3;
    }
    const ledgeG = o.createLinearGradient(shelfX - 36, shelfY, curX + 48, shelfY);
    ledgeG.addColorStop(0, 'rgba(246, 212, 148, 0)');
    ledgeG.addColorStop(0.14, 'rgba(246, 212, 148, 0.72)');
    ledgeG.addColorStop(0.86, 'rgba(246, 212, 148, 0.55)');
    ledgeG.addColorStop(1, 'rgba(246, 212, 148, 0)');
    o.strokeStyle = ledgeG;
    o.lineWidth = 1.8;
    o.beginPath(); o.moveTo(shelfX - 36, shelfY + 1); o.lineTo(curX + 48, shelfY + 1); o.stroke();

    // 5. Candlelit open reading leaf with a hand's note in the margin (warm parchment blending naturally into lamplight!)
    const leafX = curX + 42, leafY = shelfY - 238, leafW = 382, leafH = 240;
    const leafBg = o.createLinearGradient(leafX, leafY, leafX + leafW, leafY + leafH);
    leafBg.addColorStop(0, 'rgba(242, 232, 208, 0.94)');
    leafBg.addColorStop(0.75, 'rgba(232, 218, 190, 0.88)');
    leafBg.addColorStop(1, 'rgba(208, 190, 158, 0.78)');
    o.fillStyle = leafBg;
    o.fillRect(leafX, leafY, leafW, leafH);
    o.strokeStyle = 'rgba(66, 48, 32, 0.28)';
    o.lineWidth = 1;
    o.strokeRect(leafX + 6, leafY + 6, leafW - 12, leafH - 12);

    o.fillStyle = '#241E18';
    o.font = 'italic 22px "IM Fell Double Pica", Georgia, serif';
    o.fillText('Loomings', leafX + 24, leafY + 38);
    o.font = '15.5px "Libre Caslon Text", Georgia, serif';
    const lines = [
      'Call me Ishmael. Some years ago—',
      'never mind how long precisely—',
      'having little or no money in my',
      'purse, and nothing particular to',
      'interest me on shore, I thought I',
      'would sail about a little and see',
      'the watery part of the world.',
    ];
    o.fillStyle = 'rgba(224, 169, 46, 0.36)';
    o.fillRect(leafX + 22, leafY + 142, 208, 19);
    o.fillRect(leafX + 22, leafY + 164, 190, 19);
    o.fillStyle = '#241E18';
    lines.forEach((ln, idx) => o.fillText(ln, leafX + 24, leafY + 68 + idx * 22));

    // Hand's note in the margin + solid tether
    o.strokeStyle = '#9A3414';
    o.lineWidth = 1.15;
    o.beginPath(); o.moveTo(leafX + 232, leafY + 154); o.lineTo(leafX + 256, leafY + 154); o.stroke();
    o.fillStyle = '#7A2A10';
    o.font = 'italic 16px "Alegreya", Georgia, serif';
    o.fillText('Every voyage', leafX + 262, leafY + 144);
    o.fillText('begins at the', leafX + 262, leafY + 165);
    o.fillText('waterline.', leafX + 262, leafY + 186);

    // Apply soft feathered beam mask via destination-in (smooth fade into night, zero hard clipping!)
    o.globalCompositeOperation = 'destination-in';
    const maskG = o.createRadialGradient(W * 0.56, H * 0.42, 80, W * 0.56, H * 0.42, W * 0.42);
    maskG.addColorStop(0, 'rgba(255,255,255,1)');
    maskG.addColorStop(0.68, 'rgba(255,255,255,0.96)');
    maskG.addColorStop(0.92, 'rgba(255,255,255,0.45)');
    maskG.addColorStop(1, 'rgba(255,255,255,0)');
    o.fillStyle = maskG;
    o.fillRect(0, 0, W, H);

    ctx.drawImage(off, 0, 0);
    drawPlateMark(ctx, W, H, false);
  }

  // ==================== STILL 3 & 4: YOUR LOOK (MORDANT / LEGENDA HALF DAY & HALF NIGHT) ====================
  function drawStillLookCanvas(canvas, opts = {}) {
    const ctx = canvas.getContext('2d'), W = canvas.width, H = canvas.height;
    const theme = opts.theme || 'mordant';
    const isLegenda = theme === 'legenda';
    const horizonY = Math.round(H * 0.745);
    const splitTopX = Math.round(W * 0.585);
    const splitBotX = Math.round(W * 0.495);
    const splitAtY = (y) => mix(splitTopX, splitBotX, clamp(y / H, 0, 1));
    const towerX = Math.round(W * 0.072);

    // 1. Left Day Ground
    ctx.fillStyle = isLegenda ? '#F3F3EE' : '#F3EDDD';
    ctx.fillRect(0, 0, W, horizonY + 1);
    const rngP = mulberry32(isLegenda ? 404 : 303);
    ctx.fillStyle = isLegenda ? 'rgba(36, 35, 43, 0.016)' : 'rgba(110, 94, 76, 0.024)';
    for (let i = 0; i < 700; i++) ctx.fillRect(rngP() * W * 0.62, rngP() * horizonY, 1 + rngP() * 3, 1);

    // 2. Right Night Ground + Voronoi-packed Cloisonné / Bestiary graph (clear of reading sheet!)
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(splitTopX, 0); ctx.lineTo(W, 0);
    ctx.lineTo(W, horizonY + 1); ctx.lineTo(splitAtY(horizonY), horizonY + 1);
    ctx.closePath();
    ctx.clip();

    ctx.fillStyle = isLegenda ? '#14121A' : '#100C0A';
    ctx.fillRect(0, 0, W, horizonY + 1);

    const kGlow = ctx.createRadialGradient(W * 0.79, H * 0.36, 15, W * 0.79, H * 0.36, W * 0.40);
    kGlow.addColorStop(0, isLegenda ? 'rgba(54, 68, 178, 0.24)' : 'rgba(154, 72, 32, 0.22)');
    kGlow.addColorStop(0.55, isLegenda ? 'rgba(148, 36, 92, 0.10)' : 'rgba(36, 66, 92, 0.14)');
    kGlow.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = kGlow;
    ctx.fillRect(W * 0.45, 0, W * 0.55, horizonY + 1);

    const clusters = isLegenda ? [
      { name: 'The Salt Assize', cx: W * 0.77, cy: H * 0.34, R: 112, hue: '#2B42D8', count: 32, bornAt: 0, primary: true },
      { name: 'Characters', cx: W * 0.905, cy: H * 0.19, R: 72, hue: '#CF2F72', count: 20, bornAt: 0 },
      { name: 'Moby-Dick', cx: W * 0.895, cy: H * 0.53, R: 84, hue: '#39A3DC', count: 24, bornAt: 0 },
      { name: 'Walden', cx: W * 0.69, cy: H * 0.57, R: 64, hue: '#0A8A66', count: 18, bornAt: 0 },
      { name: 'Phaedrus', cx: W * 0.71, cy: H * 0.15, R: 58, hue: '#D9620F', count: 16, bornAt: 0 },
    ] : [
      { name: 'The Salt Assize', cx: W * 0.77, cy: H * 0.34, R: 112, hue: '#A93E19', count: 32, bornAt: 0, primary: true },
      { name: 'Characters', cx: W * 0.905, cy: H * 0.19, R: 72, hue: '#274764', count: 20, bornAt: 0 },
      { name: 'Moby-Dick', cx: W * 0.895, cy: H * 0.53, R: 84, hue: '#27483B', count: 24, bornAt: 0 },
      { name: 'Walden', cx: W * 0.69, cy: H * 0.57, R: 64, hue: '#7E2A40', count: 18, bornAt: 0 },
      { name: 'Phaedrus', cx: W * 0.71, cy: H * 0.15, R: 58, hue: '#9A782C', count: 16, bornAt: 0 },
    ];
    drawCloisonneClusters(ctx, clusters, {
      seed: isLegenda ? 441 : 331,
      progress: 1,
      opacity: 0.96,
      showLabels: true,
      drawLinks: true,
      links: [[0, 1], [0, 2], [0, 3], [0, 4], [2, 3], [1, 4]],
    });
    ctx.restore();

    // 3. Split Day / Night Sea wearing this theme's organic wave material
    drawEngravedSea(ctx, W, H, horizonY, {
      mode: isLegenda ? 'legenda-split' : 'mordant-split',
      lampX: towerX,
      beamFootX: splitAtY(horizonY + 85),
      beamFootW: W * 0.22,
      splitTopX,
      splitBotX,
      rows: 92,
    });

    // 4. Classical Pharos standing at left headland
    const lamp = drawPharosTower(ctx, W, H, towerX, horizonY, 0.70, { haloScale: 0.85 });

    // Subtle beam turning toward the lit world on the horizon (Mordant near left, Legenda at center-right)
    const targetX = isLegenda ? W * 0.575 : W * 0.195;
    const beamAng = Math.atan2(horizonY - lamp.y, targetX - lamp.x);
    drawPharosBeam(ctx, lamp.x, lamp.y, beamAng, 0.15, Math.hypot(targetX - lamp.x, horizonY - lamp.y) * 1.12, {
      intensity: 0.36,
      warmColor: isLegenda ? '#9BAEFF' : '#F6C97E',
      rays: 18,
      motes: 24,
      seed: isLegenda ? 411 : 311,
    });

    // 5. Crisp glowing diagonal Pharos light-axis dividing Day & Night
    ctx.save();
    const axisRgb = isLegenda ? '141, 156, 255' : '244, 198, 122';
    ctx.strokeStyle = `rgba(${axisRgb}, 0.22)`;
    ctx.lineWidth = 18;
    ctx.beginPath(); ctx.moveTo(splitTopX, 0); ctx.lineTo(splitBotX, H); ctx.stroke();
    ctx.strokeStyle = isLegenda ? 'rgba(218, 226, 255, 0.76)' : 'rgba(255, 240, 206, 0.76)';
    ctx.lineWidth = 1.25;
    ctx.beginPath(); ctx.moveTo(splitTopX, 0); ctx.lineTo(splitBotX, H); ctx.stroke();
    ctx.restore();
  }

  // ==================== STILL 5: TWO SHIPS ON THE HORIZON WITH THEIR NAMES ====================
  function drawStillShips(canvas) {
    const ctx = canvas.getContext('2d'), W = canvas.width, H = canvas.height;
    const horizonY = Math.round(H * 0.555);
    const towerX = Math.round(W * 0.13);

    drawEngravedNightSky(ctx, W, H, horizonY, towerX, horizonY - 280, { seed: 505, starCount: 112 });
    drawEngravedSea(ctx, W, H, horizonY, {
      mode: 'night',
      lampX: towerX,
      beamFootX: W * 0.555,
      beamFootW: W * 0.21,
      lights: [
        { x: W * 0.555, w: 72, strength: 0.78 },
        { x: W * 0.795, w: 48, strength: 0.38 },
      ],
      rows: 148,
    });

    const lamp = drawPharosTower(ctx, W, H, towerX, horizonY, 0.96, { haloScale: 1.0 });

    const ship1X = Math.round(W * 0.555), ship1Y = horizonY + 8;
    const ship2X = Math.round(W * 0.795), ship2Y = horizonY + 3;
    const ang = Math.atan2((ship1Y - 28) - lamp.y, ship1X - lamp.x);
    drawPharosBeam(ctx, lamp.x, lamp.y, ang, 0.16, W * 0.82, {
      intensity: 0.92,
      rays: 36,
      motes: 75,
      seed: 515,
    });

    // Two distinct classical vessels: stately 3-masted caravel + slender 2-masted lateen xebec
    drawEngravedShip(ctx, ship2X, ship2Y, 0.84, { lit: 0.38, rig: 'xebec', facingLeft: true });
    drawEngravedShip(ctx, ship1X, ship1Y, 1.06, { lit: 0.96, rig: 'caravel', facingLeft: true });

    // Whisper-thin engraved plumb-lines up to their names
    ctx.save();
    const drawPlumb = (x, yBottom, yTop, alpha) => {
      const g = ctx.createLinearGradient(x, yBottom, x, yTop);
      g.addColorStop(0, `rgba(238, 206, 152, ${alpha})`);
      g.addColorStop(1, `rgba(238, 206, 152, ${(alpha * 0.25).toFixed(3)})`);
      ctx.strokeStyle = g;
      ctx.lineWidth = 0.8;
      ctx.beginPath(); ctx.moveTo(x, yBottom); ctx.lineTo(x, yTop); ctx.stroke();
      ctx.fillStyle = `rgba(248, 224, 174, ${alpha})`;
      ctx.beginPath(); ctx.arc(x, yTop, 2.0, 0, Math.PI * 2); ctx.fill();
    };
    drawPlumb(ship1X, ship1Y - 124, ship1Y - 208, 0.56);
    drawPlumb(ship2X, ship2Y - 96, ship2Y - 168, 0.34);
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

    drawEngravedNightSky(ctx, W, H, horizonY, towerX, horizonY - 220, { seed: 606, starCount: 85 });

    // 1. Half-grown Voronoi Cloisonné sky with real links & waiting unglazed outlines
    const skyClusters = [
      { name: 'The Salt Assize', cx: W * 0.34, cy: H * 0.29, R: 108, hue: '#A93E19', count: 34, bornAt: 0.05, primary: true },
      { name: 'Characters', cx: W * 0.185, cy: H * 0.19, R: 70, hue: '#274764', count: 22, bornAt: 0.12 },
      { name: 'World', cx: W * 0.225, cy: H * 0.45, R: 68, hue: '#27483B', count: 20, bornAt: 0.20 },
      { name: 'Moby-Dick', cx: W * 0.525, cy: H * 0.33, R: 84, hue: '#214568', count: 26, bornAt: 0.34 },
      { name: 'Walden', cx: W * 0.455, cy: H * 0.135, R: 60, hue: '#2E5B45', count: 18, bornAt: 0.44 },
      // Still arriving on the right sky (faint engraved lead outlines):
      { name: 'The Divine Comedy', cx: W * 0.69, cy: H * 0.20, R: 76, hue: '#6D2C3A', count: 22, bornAt: 0.58 },
      { name: 'Phaedrus', cx: W * 0.835, cy: H * 0.29, R: 64, hue: '#94742B', count: 18, bornAt: 0.72 },
      { name: 'Threads', cx: W * 0.605, cy: H * 0.105, R: 50, hue: '#7E2A40', count: 15, bornAt: 0.66 },
    ];
    const placed = drawCloisonneClusters(ctx, skyClusters, {
      seed: 616,
      progress: 0.54,
      opacity: 0.96,
      showLabels: true,
      drawLinks: true,
      wireframeUnlit: true,
      links: [[0, 1], [0, 2], [0, 3], [0, 4], [1, 2], [3, 4], [3, 5], [4, 7], [5, 6], [5, 7]],
    });

    // 2. Continuous engraved sea reflecting the Pharos and the river of lights
    drawEngravedSea(ctx, W, H, horizonY, {
      mode: 'night',
      lampX: towerX,
      beamFootX: W * 0.56,
      beamFootW: W * 0.28,
      lights: [
        { x: shipX, w: 96, strength: 0.88 },
        { x: W * 0.62, w: 125, strength: 0.62 },
        { x: W * 0.48, w: 110, strength: 0.48 },
      ],
      rows: 118,
    });

    const lamp = drawPharosTower(ctx, W, H, towerX, horizonY, 0.78, { haloScale: 0.88 });
    const ang = Math.atan2(shipY - 30 - lamp.y, shipX - lamp.x);
    drawPharosBeam(ctx, lamp.x, lamp.y, ang, 0.13, W * 0.74, {
      intensity: 0.44,
      rays: 22,
      motes: 38,
      seed: 626,
    });

    // 3. Ships: Calibre xebec waiting out at sea; Marrow Sound caravel riding low & STILL LADEN in harbour
    drawEngravedShip(ctx, ship2X, ship2Y, 0.72, { lit: 0.30, rig: 'xebec', facingLeft: true });
    drawEngravedShip(ctx, shipX, shipY, 1.05, { lit: 0.94, rig: 'caravel', laden: true, facingLeft: true });

    // 4. Delicate calligraphic river of crisp pinpoint sparks & gossamer ember-trails (NEVER blobby balls!)
    ctx.save();
    ctx.globalCompositeOperation = 'screen';
    const rngS = mulberry32(638);
    const targets = [placed[3], placed[4], placed[5], placed[7], placed[0], placed[2]];

    for (let i = 0; i < 34; i++) {
      const tgt = targets[i % targets.length];
      const sx = shipX + (rngS() - 0.5) * 74;
      const sy = shipY - 12 - rngS() * 18;
      const tx = tgt.cx + (rngS() - 0.5) * tgt.R * 1.05;
      const ty = tgt.cy + (rngS() - 0.5) * tgt.R * 0.85;
      const cp1x = mix(sx, tx, 0.32) - (35 + rngS() * 95);
      const cp1y = horizonY - (16 + rngS() * 95);
      const cp2x = mix(sx, tx, 0.70) + (rngS() - 0.5) * 70;
      const cp2y = mix(sy, ty, 0.62) - (25 + rngS() * 70);

      // Gossamer thread
      const lg = ctx.createLinearGradient(sx, sy, tx, ty);
      lg.addColorStop(0, 'rgba(255, 228, 162, 0.24)');
      lg.addColorStop(0.5, 'rgba(233, 168, 104, 0.14)');
      lg.addColorStop(1, 'rgba(255, 240, 198, 0.03)');
      ctx.strokeStyle = lg;
      ctx.lineWidth = 0.55 + rngS() * 0.45;
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.bezierCurveTo(cp1x, cp1y, cp2x, cp2y, tx, ty);
      ctx.stroke();

      // 8–12 fine pinpoint ember sparks with delicate motion-wakes along each curve
      const ptAt = (u) => {
        const inv = 1 - u;
        return [
          inv ** 3 * sx + 3 * inv ** 2 * u * cp1x + 3 * inv * u ** 2 * cp2x + u ** 3 * tx,
          inv ** 3 * sy + 3 * inv ** 2 * u * cp1y + 3 * inv * u ** 2 * cp2y + u ** 3 * ty,
        ];
      };
      const count = 8 + Math.floor(rngS() * 5);
      for (let k = 0; k < count; k++) {
        const u = clamp(Math.pow(rngS(), 0.88), 0.04, 0.99);
        const [bx, by] = ptAt(u);
        const [px, py] = ptAt(Math.max(0, u - 0.035));
        const jitterX = (rngS() - 0.5) * 14 * (0.3 + u * 0.7);
        const jitterY = (rngS() - 0.5) * 12 * (0.3 + u * 0.7);
        const x1 = bx + jitterX, y1 = by + jitterY;
        const x0 = px + jitterX * 0.85, y0 = py + jitterY * 0.85;

        // Delicate tapered comet-wake
        const tg = ctx.createLinearGradient(x0, y0, x1, y1);
        tg.addColorStop(0, 'rgba(244, 186, 98, 0)');
        tg.addColorStop(1, 'rgba(255, 242, 204, 0.68)');
        ctx.strokeStyle = tg;
        ctx.lineWidth = 0.85 + rngS() * 0.65;
        ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.stroke();

        // Crisp pinpoint spark with subtle tight halo (no big blobby yellow circles!)
        const sr = 0.9 + rngS() * 1.45;
        const haloR = sr * (3.6 + rngS() * 2.2);
        const sg = ctx.createRadialGradient(x1, y1, 0.2, x1, y1, haloR);
        sg.addColorStop(0, 'rgba(255, 252, 238, 0.95)');
        sg.addColorStop(0.35, 'rgba(248, 198, 108, 0.42)');
        sg.addColorStop(1, 'rgba(233, 148, 72, 0)');
        ctx.fillStyle = sg;
        ctx.beginPath(); ctx.arc(x1, y1, haloR, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = '#FFFDF5';
        ctx.beginPath(); ctx.arc(x1, y1, sr * 0.75, 0, Math.PI * 2); ctx.fill();
      }
    }
    ctx.restore();

    drawPlateMark(ctx, W, H, false);
  }

  // ==================== STILL 7: FIRST PAGE (SOFT RADIANT DAYLIGHT ON PAPER) ====================
  function drawStillFirstPageBg(canvas) {
    const ctx = canvas.getContext('2d'), W = canvas.width, H = canvas.height;
    ctx.fillStyle = '#EFE6D2';
    ctx.fillRect(0, 0, W, H);

    // Warm subtle wove paper grain
    const rng = mulberry32(707);
    ctx.fillStyle = 'rgba(110, 94, 76, 0.025)';
    for (let i = 0; i < 1500; i++) ctx.fillRect(rng() * W, rng() * H, 1 + rng() * 3.5, 1);

    // Soft radial daylight pool warming the center reading sheet (zero hard diagonal edge lines!)
    const pool = ctx.createRadialGradient(W * 0.46, H * 0.42, 60, W * 0.48, H * 0.46, W * 0.56);
    pool.addColorStop(0, 'rgba(255, 250, 236, 0.65)');
    pool.addColorStop(0.55, 'rgba(255, 246, 224, 0.22)');
    pool.addColorStop(1, 'rgba(176, 148, 106, 0.08)');
    ctx.fillStyle = pool;
    ctx.fillRect(0, 0, W, H);

    // Whisper-faint continuous engraved sea contour receding at the very bottom margin
    const seaY = H - 64;
    ctx.strokeStyle = 'rgba(110, 94, 76, 0.11)';
    ctx.lineWidth = 0.65;
    for (let r = 0; r < 6; r++) {
      const y = seaY + r * r * 1.15;
      ctx.beginPath();
      for (let x = 36; x <= W - 36; x += 18) {
        const w = Math.sin(x * 0.011 + r * 0.9) * 1.3;
        if (x === 36) ctx.moveTo(x, y + w);
        else ctx.lineTo(x, y + w);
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
