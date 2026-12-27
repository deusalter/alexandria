// Monumental Pharos of Alexandria (3/4 window height, great square storey + corner Tritons,
// octagon, round storey + open colonnade + classical statue, arched Heptastadion causeway,
// small harbour & smallest boat at its foot), real roaring fire (not a bulb), mathematically
// stripe-free volumetric body of light with dust, continuous burin sea, and Voronoi Cloisonné
// sky for the 6 stills of Direction 4: The Pharos (v3).
// Passed directly to Playwright page.evaluate (100% CSP-safe, zero external assets).

export function runPharosV3Draws(draws) {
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

  // Exact convex polygon clipping for Voronoi Cloisonné rosettes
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

  function drawPlateMark(ctx, W, H, light = false) {
    const m = 22;
    ctx.save();
    ctx.strokeStyle = light ? 'rgba(36, 32, 28, 0.13)' : 'rgba(218, 184, 134, 0.11)';
    ctx.lineWidth = 0.85;
    ctx.strokeRect(m, m, W - m * 2, H - m * 2);
    ctx.strokeStyle = light ? 'rgba(255, 255, 255, 0.44)' : 'rgba(0, 0, 0, 0.45)';
    ctx.strokeRect(m + 1, m + 1, W - m * 2 - 2, H - m * 2 - 2);
    const tick = 10;
    ctx.strokeStyle = light ? 'rgba(36, 32, 28, 0.18)' : 'rgba(226, 192, 138, 0.16)';
    ctx.lineWidth = 0.7;
    [[m, m, 1, 1], [W - m, m, -1, 1], [m, H - m, 1, -1], [W - m, H - m, -1, -1]].forEach(([x, y, dx, dy]) => {
      ctx.beginPath();
      ctx.moveTo(x - dx * 5, y); ctx.lineTo(x + dx * tick, y);
      ctx.moveTo(x, y - dy * 5); ctx.lineTo(x, y + dy * tick);
      ctx.stroke();
    });
    ctx.restore();
  }

  // Organic copperplate night sky (staggered non-repeating burin lines, zero vertical banding)
  function drawEngravedNightSky(ctx, W, H, horizonY, fireX, fireY, opts = {}) {
    const rng = mulberry32(opts.seed || 701);
    const firePower = opts.firePower ?? 1; // 0.15 for first spark, 1.0 for roaring fire
    const skyGrad = ctx.createLinearGradient(0, 0, 0, horizonY);
    skyGrad.addColorStop(0, '#040404');
    skyGrad.addColorStop(0.55, '#090707');
    skyGrad.addColorStop(0.86, '#110D0A');
    skyGrad.addColorStop(1, '#19130D');
    ctx.fillStyle = skyGrad;
    ctx.fillRect(0, 0, W, horizonY + 2);

    // Subtle atmospheric fire-glow on the sky around the colonnade
    if (firePower > 0.05) {
      const aGlow = ctx.createRadialGradient(fireX, fireY, 12, fireX, fireY, W * 0.48);
      aGlow.addColorStop(0, `rgba(218, 128, 48, ${(0.22 * firePower).toFixed(3)})`);
      aGlow.addColorStop(0.32, `rgba(148, 78, 32, ${(0.11 * firePower).toFixed(3)})`);
      aGlow.addColorStop(0.68, `rgba(68, 42, 24, ${(0.04 * firePower).toFixed(3)})`);
      aGlow.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.fillStyle = aGlow;
      ctx.fillRect(0, 0, W, horizonY + 2);
    }

    // Fine staggered copperplate sky-burin lines
    ctx.save();
    let y = 7;
    let row = 0;
    while (y < horizonY - 2) {
      const t = y / horizonY;
      const step = mix(3.2, 6.2, Math.pow(t, 1.25));
      const baseAlpha = mix(0.085, 0.042, t);
      ctx.lineWidth = mix(0.60, 0.42, t);
      let x = -((row * 73.7) % 140);
      while (x < W) {
        const len = 78 + hash2(x * 0.017, row * 1.13) * 145;
        const mx = x + len * 0.5;
        const n = fbm(mx * 0.0022, y * 0.0055);
        const distFire = Math.hypot(mx - fireX, y - fireY);
        const nearFire = smoothstep(380, 50, distFire) * firePower;
        const alpha = baseAlpha * (0.45 + 0.80 * smoothstep(0.28, 0.72, n)) * (1 - nearFire * 0.45);
        if (alpha > 0.01) {
          const r = Math.round(mix(124, 224, nearFire));
          const g = Math.round(mix(108, 168, nearFire));
          const b = Math.round(mix(92, 108, nearFire));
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

    // Faint nocturnal clouds
    for (let i = 0; i < 16; i++) {
      const cx = rng() * W;
      const cy = horizonY * (0.14 + rng() * 0.68);
      const cw = 220 + rng() * 380;
      const ch = 14 + rng() * 24;
      const cg = ctx.createRadialGradient(cx, cy, 4, cx, cy, cw * 0.5);
      cg.addColorStop(0, 'rgba(28, 22, 18, 0.28)');
      cg.addColorStop(1, 'rgba(10, 8, 7, 0)');
      ctx.fillStyle = cg;
      ctx.beginPath();
      ctx.ellipse(cx, cy, cw * 0.5, ch, 0, 0, Math.PI * 2);
      ctx.fill();
    }

    // Quiet etched drypoint stars
    const starCount = opts.starCount ?? 135;
    for (let i = 0; i < starCount; i++) {
      const sx = 34 + rng() * (W - 68);
      const sy = 28 + Math.pow(rng(), 1.32) * (horizonY * 0.78);
      const distFire = Math.hypot(sx - fireX, sy - fireY);
      if (distFire < 140 * firePower + 55) continue;
      const mag = rng();
      const alpha = (0.16 + mag * 0.44) * smoothstep(90, 380, distFire) * (1 - (sy / horizonY) * 0.52);
      const rad = mag > 0.91 ? 1.4 : mag > 0.65 ? 0.95 : 0.6;
      ctx.fillStyle = `rgba(240, 226, 200, ${alpha.toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(sx, sy, rad, 0, Math.PI * 2);
      ctx.fill();
      if (mag > 0.93) {
        ctx.strokeStyle = `rgba(240, 226, 200, ${(alpha * 0.46).toFixed(3)})`;
        ctx.lineWidth = 0.55;
        ctx.beginPath();
        ctx.moveTo(sx - 5, sy); ctx.lineTo(sx + 5, sy);
        ctx.moveTo(sx, sy - 5); ctx.lineTo(sx, sy + 5);
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  // Continuous organic engraved copperplate sea (zero brick artifacts!)
  function drawEngravedSea(ctx, W, H, horizonY, opts = {}) {
    const seaH = H - horizonY;
    const fireX = opts.fireX ?? W * 0.255;
    const firePower = opts.firePower ?? 1;
    const beamFootX = opts.beamFootX ?? null;
    const beamFootW = opts.beamFootW ?? W * 0.28;
    const beamFootPower = opts.beamFootPower ?? 1;
    const forwardSweep = opts.forwardSweep ?? 0; // 0..1 for Still 1c: light running straight toward the viewer!
    const extraLights = opts.lights || [];

    ctx.save();
    const wg = ctx.createLinearGradient(0, horizonY, 0, H);
    wg.addColorStop(0, '#0C0907');
    wg.addColorStop(0.28, '#070606');
    wg.addColorStop(1, '#030303');
    ctx.fillStyle = wg;
    ctx.fillRect(0, horizonY, W, seaH);

    // Horizon rule
    ctx.strokeStyle = `rgba(214, 180, 130, ${(0.18 + firePower * 0.14).toFixed(3)})`;
    ctx.lineWidth = 0.85;
    ctx.beginPath();
    ctx.moveTo(0, horizonY + 0.5);
    ctx.lineTo(W, horizonY + 0.5);
    ctx.stroke();

    const waveY = (x, yBase, tp, i) => {
      const amp = mix(0.55, 6.4, tp);
      const w1 = Math.sin(x * mix(0.019, 0.0068, tp) + i * 0.62);
      const w2 = Math.cos(x * mix(0.033, 0.012, tp) - i * 0.41 + 1.3);
      return yBase + (w1 * 0.62 + w2 * 0.38) * amp;
    };

    const lightAt = (xm, yBase, t, tp) => {
      // Vertical fire reflection column below the tower
      const colHalfW = mix(24, 180, Math.pow(t, 1.3));
      const fireDist = Math.abs(xm - fireX) / colHalfW;
      const fireShimmer = Math.exp(-fireDist * fireDist * 1.4) * firePower;

      // Sweeping beam across the harbour water
      let beamLit = 0;
      if (beamFootX != null) {
        const bw = beamFootW * mix(0.60, 1.55, tp);
        const bd = (xm - beamFootX) / bw;
        beamLit = Math.exp(-bd * bd * 1.1) * beamFootPower * (0.45 + 0.55 * (1 - tp * 0.35));
      }

      // Forward-running path of light racing straight toward the viewer (Still 1c!)
      let fwdLit = 0;
      if (forwardSweep > 0) {
        const center = mix(fireX + W * 0.18, W * 0.56, Math.pow(t, 0.72));
        const hw = mix(52, W * 0.36, Math.pow(t, 0.85));
        const fd = (xm - center) / hw;
        fwdLit = Math.exp(-fd * fd * 1.15) * forwardSweep * (0.55 + 0.65 * Math.pow(t, 0.45));
      }

      let extraLit = 0;
      for (const L of extraLights) {
        const lw = L.w * mix(0.55, 1.45, tp);
        const ld = (xm - L.x) / lw;
        extraLit = Math.max(extraLit, Math.exp(-ld * ld * 1.6) * L.strength);
      }
      return clamp(fireShimmer * 0.88 + beamLit + fwdLit + extraLit, 0, 1.45);
    };

    const rowCount = opts.rows || 145;
    for (let i = 1; i <= rowCount; i++) {
      const t = i / rowCount;
      const tp = Math.pow(t, 2.05);
      const yBase = horizonY + tp * seaH;
      const lw = mix(0.45, 1.45, tp);

      // Continuous burin wave line
      ctx.strokeStyle = `rgba(116, 102, 88, ${(mix(0.11, 0.25, tp)).toFixed(3)})`;
      ctx.lineWidth = lw;
      ctx.beginPath();
      for (let x = 0; x <= W; x += 14) {
        const y = waveY(x, yBase, tp, i);
        if (x === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();

      // Organic tapered golden-ivory crest glints (irregular x & length -> zero grid!)
      let x = -((i * 89.3) % 130);
      while (x < W) {
        const seg = mix(14, 96, tp) * (0.55 + hash2(x * 0.019, i * 2.3) * 0.95);
        const xm = x + seg * 0.5;
        const lit = lightAt(xm, yBase, t, tp);
        const n = fbm(xm * 0.0052, tp * 7.8 + i * 0.08);
        if (lit > 0.12 && n > 0.40) {
          const gAmt = clamp((lit - 0.09) * 1.12 * smoothstep(0.38, 0.80, n), 0, 1);
          if (gAmt > 0.05) {
            const r = Math.round(mix(188, 255, gAmt));
            const g = Math.round(mix(124, 240, gAmt));
            const b = Math.round(mix(64, 194, gAmt));
            const alpha = clamp(0.14 + gAmt * 0.80, 0.12, 0.92);
            const gx = ctx.createLinearGradient(x, 0, x + seg, 0);
            gx.addColorStop(0, `rgba(${r},${g},${b},0)`);
            gx.addColorStop(0.24, `rgba(${r},${g},${b},${alpha.toFixed(3)})`);
            gx.addColorStop(0.76, `rgba(${r},${g},${b},${alpha.toFixed(3)})`);
            gx.addColorStop(1, `rgba(${r},${g},${b},0)`);
            ctx.strokeStyle = gx;
            ctx.lineWidth = mix(0.65, 2.35, tp) * (0.65 + gAmt * 0.55);
            ctx.beginPath();
            ctx.moveTo(x, waveY(x, yBase, tp, i));
            ctx.quadraticCurveTo(xm, waveY(xm, yBase, tp, i) - mix(0.3, 1.5, tp), x + seg, waveY(x + seg, yBase, tp, i));
            ctx.stroke();
          }
        }
        x += seg + mix(6, 36, tp) * (0.4 + hash2(i * 3.1, x * 0.013));
      }
    }
    ctx.restore();
  }

  // MATHEMATICALLY STRIPE-FREE VOLUMETRIC BODY OF LIGHT WITH DUST IN IT!
  // Computed per-pixel on a 480x270 offscreen surface and smoothly upscaled — ZERO polygon edges, ZERO stripes!
  function drawSoftBeam(ctx, W, H, lx, ly, angleRad, halfSpreadRad, opts = {}) {
    const intensity = opts.intensity ?? 1.0;
    const decayLen = opts.decayLen ?? W * 0.55;
    const maxLen = opts.maxLen ?? W * 1.18;
    const power = opts.edgePower ?? 2.55;
    const [cr, cg, cb] = hexRgb(opts.color || '#F5C476');
    const [wr, wg, wb] = [255, 246, 222];

    const sw = 480, sh = 270;
    const scaleX = W / sw, scaleY = H / sh;
    const off = document.createElement('canvas');
    off.width = sw; off.height = sh;
    const o = off.getContext('2d');
    const img = o.createImageData(sw, sh);
    const data = img.data;

    const ca = Math.cos(angleRad), sa = Math.sin(angleRad);
    const invHalf = 1 / halfSpreadRad;

    for (let py = 0; py < sh; py++) {
      const y = (py + 0.5) * scaleY;
      const dy = y - ly;
      for (let px = 0; px < sw; px++) {
        const x = (px + 0.5) * scaleX;
        const dx = x - lx;
        const dist = Math.hypot(dx, dy);
        if (dist < 4 || dist > maxLen) continue;

        // Signed angle from beam axis via dot & cross (fast, no wraparound discontinuity!)
        const fwd = (dx * ca + dy * sa) / dist;
        if (fwd <= 0.05) continue;
        const angDiff = Math.acos(clamp(fwd, -1, 1));
        if (angDiff >= halfSpreadRad) continue;

        const u = angDiff * invHalf; // 0 at axis -> 1 at smooth edge
        const cone = Math.pow(Math.cos(u * Math.PI * 0.5), power);
        const nearOrigin = smoothstep(6, 55, dist);
        const rad = nearOrigin * Math.exp(-dist / decayLen) * smoothstep(maxLen, maxLen * 0.58, dist);
        // Very gentle organic mist variation (low frequency, never stripes!)
        const mist = 0.88 + 0.12 * vnoise(px * 0.022 + 4.3, py * 0.022 - 2.1);
        const L = clamp(cone * rad * mist * intensity, 0, 1);
        if (L < 0.002) continue;

        const hot = clamp(L * 1.35 * (1 - dist / (maxLen * 0.7)), 0, 1);
        const idx = (py * sw + px) * 4;
        data[idx] = Math.round(mix(cr, wr, hot));
        data[idx + 1] = Math.round(mix(cg, wg, hot));
        data[idx + 2] = Math.round(mix(cb, wb, hot));
        data[idx + 3] = Math.round(L * 255);
      }
    }
    o.putImageData(img, 0, 0);

    ctx.save();
    ctx.globalCompositeOperation = 'screen';
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(off, 0, 0, W, H);

    // Delicate floating sea-mist dust motes inside the soft body of light
    const rng = mulberry32(opts.seed || 811);
    const motes = opts.motes ?? 140;
    for (let i = 0; i < motes; i++) {
      const dist = 48 + Math.pow(rng(), 0.76) * maxLen * 0.82;
      const f = (rng() * 2 - 1);
      const ang = angleRad + f * halfSpreadRad * 0.85;
      const mx = lx + Math.cos(ang) * dist;
      const my = ly + Math.sin(ang) * dist;
      if (mx < 0 || mx > W || my < 0 || my > H) continue;
      const edgeFade = Math.pow(Math.cos(Math.abs(f) * Math.PI * 0.5), 2.0);
      const radFade = Math.exp(-dist / (decayLen * 1.15));
      const a = clamp(edgeFade * radFade * (0.25 + rng() * 0.55) * intensity, 0, 0.72);
      if (a < 0.03) continue;
      const r = 0.55 + rng() * 1.45;
      ctx.fillStyle = `rgba(255, 245, 216, ${a.toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(mx, my, r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  // Real roaring open beacon fire inside the Pharos colonnade (flames, smoke wisps, drifting sparks — NEVER a bulb!)
  function drawBeaconFire(ctx, fx, fy, scale, power = 1, seed = 909) {
    const s = scale;
    const rng = mulberry32(seed);
    ctx.save();

    // Stone & bronze fire-brazier altar inside the colonnade
    const bzW = 30 * s, bzH = 12 * s;
    ctx.fillStyle = '#18110C';
    ctx.beginPath();
    ctx.moveTo(fx - bzW * 0.55, fy + 2 * s);
    ctx.lineTo(fx + bzW * 0.55, fy + 2 * s);
    ctx.lineTo(fx + bzW * 0.36, fy + bzH);
    ctx.lineTo(fx - bzW * 0.36, fy + bzH);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = `rgba(238, 178, 96, ${(0.25 + power * 0.45).toFixed(2)})`;
    ctx.lineWidth = 0.9 * s;
    ctx.stroke();

    if (power < 0.25) {
      // Still 1a: ONE first spark catching in the dry resin wood of the brazier!
      const g = ctx.createRadialGradient(fx, fy - 2 * s, 1, fx, fy - 2 * s, 64 * s);
      g.addColorStop(0, 'rgba(255, 246, 206, 0.92)');
      g.addColorStop(0.18, 'rgba(242, 152, 54, 0.52)');
      g.addColorStop(0.55, 'rgba(178, 76, 24, 0.14)');
      g.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.arc(fx, fy - 2 * s, 64 * s, 0, Math.PI * 2); ctx.fill();

      // Tiny first curling tongue of flame
      ctx.beginPath();
      ctx.moveTo(fx - 5 * s, fy + 2 * s);
      ctx.quadraticCurveTo(fx - 6 * s, fy - 7 * s, fx + 1 * s, fy - 14 * s);
      ctx.quadraticCurveTo(fx + 6 * s, fy - 6 * s, fx + 4 * s, fy + 2 * s);
      ctx.closePath();
      ctx.fillStyle = '#FFCE70';
      ctx.fill();
      ctx.fillStyle = '#FFFCE8';
      ctx.beginPath(); ctx.ellipse(fx, fy - 2 * s, 2.6 * s, 4.2 * s, 0, 0, Math.PI * 2); ctx.fill();

      // 8 tiny nascent sparks lifting
      for (let i = 0; i < 8; i++) {
        const ex = fx + (rng() - 0.35) * 28 * s;
        const ey = fy - (12 + rng() * 44) * s;
        ctx.fillStyle = `rgba(255, 212, 128, ${(0.35 + rng() * 0.55).toFixed(2)})`;
        ctx.beginPath(); ctx.arc(ex, ey, (0.7 + rng() * 0.9) * s, 0, Math.PI * 2); ctx.fill();
      }
      ctx.restore();
      return;
    }

    // Roaring fire (Stills 1b, 1c):
    // 1. Curling dark-umber & amber-lit smoke plume drifting rightward above the colonnade
    for (let i = 0; i < 16; i++) {
      const u = i / 16;
      const sx = fx + (14 + u * 160 + Math.sin(u * 6) * 14) * s;
      const sy = fy - (34 + u * 110) * s;
      const sr = (18 + u * 54) * s;
      const sg = ctx.createRadialGradient(sx, sy, 2, sx, sy, sr);
      sg.addColorStop(0, `rgba(${Math.round(mix(92, 34, u))}, ${Math.round(mix(56, 28, u))}, ${Math.round(mix(32, 24, u))}, ${(0.22 * (1 - u * 0.72)).toFixed(3)})`);
      sg.addColorStop(1, 'rgba(18, 14, 12, 0)');
      ctx.fillStyle = sg;
      ctx.beginPath(); ctx.arc(sx, sy, sr, 0, Math.PI * 2); ctx.fill();
    }

    // 2. Warm velvety firelight radiance enveloping the colonnade
    const glowR = 230 * s * power;
    const halo = ctx.createRadialGradient(fx, fy - 14 * s, 4 * s, fx, fy - 14 * s, glowR);
    halo.addColorStop(0, 'rgba(255, 244, 200, 0.92)');
    halo.addColorStop(0.12, 'rgba(250, 174, 72, 0.62)');
    halo.addColorStop(0.32, 'rgba(214, 102, 34, 0.28)');
    halo.addColorStop(0.65, 'rgba(138, 56, 20, 0.09)');
    halo.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = halo;
    ctx.beginPath(); ctx.arc(fx, fy - 14 * s, glowR, 0, Math.PI * 2); ctx.fill();

    // 3. Layered organic flame tongues licking upward (crimson -> amber -> incandescent white-gold!)
    const drawTongue = (ox, w, h, lean, color, alpha) => {
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.beginPath();
      ctx.moveTo(fx + ox - w * 0.5, fy + 2 * s);
      ctx.bezierCurveTo(
        fx + ox - w * 0.72, fy - h * 0.35,
        fx + ox + lean * 0.3 - w * 0.22, fy - h * 0.72,
        fx + ox + lean, fy - h
      );
      ctx.bezierCurveTo(
        fx + ox + lean * 0.5 + w * 0.34, fy - h * 0.68,
        fx + ox + w * 0.68, fy - h * 0.30,
        fx + ox + w * 0.5, fy + 2 * s
      );
      ctx.closePath();
      ctx.fillStyle = color;
      ctx.fill();
      ctx.restore();
    };

    // Deep orange-red outer flames
    drawTongue(-6 * s, 26 * s, 54 * s, 10 * s, '#C84712', 0.85);
    drawTongue(7 * s, 24 * s, 50 * s, 14 * s, '#D45418', 0.82);
    drawTongue(0, 28 * s, 60 * s, 6 * s, '#E26A1E', 0.88);
    // Bright amber middle tongues
    drawTongue(-4 * s, 18 * s, 44 * s, 7 * s, '#F59F34', 0.92);
    drawTongue(5 * s, 16 * s, 40 * s, 11 * s, '#F8B446', 0.90);
    drawTongue(0, 20 * s, 48 * s, 4 * s, '#FBC85C', 0.94);
    // White-hot dancing inner flame heart
    drawTongue(-1 * s, 12 * s, 30 * s, 3 * s, '#FFF3C4', 0.96);
    drawTongue(2 * s, 8 * s, 22 * s, 5 * s, '#FFFDF2', 0.98);

    // 4. Drifting golden wood-sparks & embers carried on the sea breeze
    ctx.save();
    ctx.globalCompositeOperation = 'screen';
    for (let i = 0; i < 48; i++) {
      const u = Math.pow(rng(), 0.78);
      const ex = fx + (rng() - 0.25) * 42 * s + u * 165 * s;
      const ey = fy - (14 + u * 135 + (rng() - 0.5) * 38) * s;
      const er = (0.65 + (1 - u) * 1.45) * s;
      const ea = (1 - u * 0.75) * (0.45 + rng() * 0.55);
      // Tiny ember streak
      ctx.strokeStyle = `rgba(255, 204, 112, ${(ea * 0.65).toFixed(2)})`;
      ctx.lineWidth = er * 0.85;
      ctx.beginPath();
      ctx.moveTo(ex - 4 * s, ey + 3 * s);
      ctx.lineTo(ex, ey);
      ctx.stroke();
      ctx.fillStyle = `rgba(255, 244, 206, ${ea.toFixed(2)})`;
      ctx.beginPath(); ctx.arc(ex, ey, er, 0, Math.PI * 2); ctx.fill();
    }
    ctx.restore();
    ctx.restore();
  }

  // THE MONUMENTAL PHAROS OF ALEXANDRIA — Wonder of the World (~3/4 of window height = ~800px!)
  // Great square storey + corner Tritons, octagon, round storey + open colonnade + classical statue,
  // arched Heptastadion stone causeway, small harbour basin, and the smallest boat beside it!
  function drawMonumentalPharos(ctx, W, H, baseX, horizonY, opts = {}) {
    const s = opts.scale ?? 1.0; // at s=1.0, total height is ~790px (73% of 1080px!)
    const firePower = opts.firePower ?? 1.0;
    const quayY = horizonY + 14 * s;

    // Proportional heights (total = 788 * s px!)
    const podH = 56 * s;      // fortified sea-podium
    const t1H = 342 * s;      // great square tapering storey
    const t2H = 166 * s;      // octagonal second storey
    const t3BaseH = 26 * s;   // cylindrical plinth
    const colH = 74 * s;      // open peristyle colonnade around the fire
    const domeH = 38 * s;     // ribbed classical cupola
    const statueH = 44 * s;   // classical statue of Zeus Soter / Poseidon on top!

    const baseW = 186 * s;

    ctx.save();

    // ---------- 1. ARCHED STONE CAUSEWAY (HEPTASTADION) FROM LEFT SHORE ----------
    const causewayEnd = baseX - baseW * 0.62;
    const deckY = quayY - 26 * s;
    const arches = 6;
    const archSpan = causewayEnd / arches;

    // Dark reflections of causeway piers in the sea
    for (let k = 0; k <= arches; k++) {
      const px = k * archSpan;
      for (let r = 0; r < 10; r++) {
        const ry = quayY + 4 * s + r * 3.8 * s;
        ctx.strokeStyle = `rgba(3, 2, 2, ${(0.48 - r * 0.04).toFixed(2)})`;
        ctx.lineWidth = 2.4 * s;
        ctx.beginPath(); ctx.moveTo(px - 7 * s, ry); ctx.lineTo(px + 7 * s, ry); ctx.stroke();
      }
    }

    // Solid stone bridge spandrel + semicircular vault cutouts
    ctx.beginPath();
    ctx.moveTo(0, deckY);
    ctx.lineTo(causewayEnd + 10 * s, deckY);
    ctx.lineTo(causewayEnd + 10 * s, quayY + 6 * s);
    for (let k = arches - 1; k >= 0; k--) {
      const axR = (k + 1) * archSpan - 6 * s;
      const axL = k * archSpan + 6 * s;
      const mid = (axL + axR) * 0.5;
      const r = (axR - axL) * 0.5;
      ctx.lineTo(axR, quayY + 6 * s);
      ctx.lineTo(axR, quayY - 6 * s);
      ctx.arc(mid, quayY - 6 * s, r, 0, Math.PI, true);
      ctx.lineTo(axL, quayY + 6 * s);
    }
    ctx.lineTo(0, quayY + 6 * s);
    ctx.closePath();
    const cwG = ctx.createLinearGradient(0, deckY, 0, quayY + 6 * s);
    cwG.addColorStop(0, mix(24, 48, firePower) > 30 ? '#271E17' : '#16110D');
    cwG.addColorStop(1, '#090706');
    ctx.fillStyle = cwG;
    ctx.fill();
    // Parapet top highlight catching the firelight
    ctx.strokeStyle = `rgba(224, 178, 122, ${(0.18 + firePower * 0.28).toFixed(2)})`;
    ctx.lineWidth = 1.0 * s;
    ctx.beginPath(); ctx.moveTo(0, deckY); ctx.lineTo(causewayEnd + 8 * s, deckY); ctx.stroke();
    // Fine ashlar arch voussoirs
    ctx.strokeStyle = `rgba(196, 158, 114, ${(0.14 + firePower * 0.14).toFixed(2)})`;
    ctx.lineWidth = 0.7 * s;
    for (let k = 0; k < arches; k++) {
      const mid = (k + 0.5) * archSpan;
      const r = archSpan * 0.5 - 6 * s;
      ctx.beginPath(); ctx.arc(mid, quayY - 6 * s, r, Math.PI, 0); ctx.stroke();
    }

    // ---------- 2. SMALL HARBOUR QUAY, BREAKWATER & STOA AT THE FOOT ----------
    const moleL = baseX - baseW * 0.88;
    const moleR = baseX + baseW * 1.48;
    ctx.beginPath();
    ctx.moveTo(moleL, quayY + 14 * s);
    ctx.lineTo(moleL + 8 * s, quayY - 12 * s);
    ctx.lineTo(baseX + baseW * 0.72, quayY - 11 * s);
    ctx.lineTo(baseX + baseW * 0.86, quayY - 2 * s);
    ctx.lineTo(moleR - 18 * s, quayY - 2 * s);
    ctx.quadraticCurveTo(moleR, quayY + 3 * s, moleR + 14 * s, quayY + 14 * s);
    ctx.closePath();
    const moleG = ctx.createLinearGradient(0, quayY - 12 * s, 0, quayY + 14 * s);
    moleG.addColorStop(0, '#221A14');
    moleG.addColorStop(0.55, '#120D0A');
    moleG.addColorStop(1, '#070504');
    ctx.fillStyle = moleG;
    ctx.fill();
    // Seawall stone hatching
    ctx.strokeStyle = `rgba(210, 174, 128, ${(0.14 + firePower * 0.16).toFixed(2)})`;
    ctx.lineWidth = 0.7 * s;
    for (let x = moleL + 10 * s; x < moleR; x += 9 * s) {
      const top = x < baseX + baseW * 0.72 ? quayY - 11 * s : quayY - 2 * s;
      ctx.beginPath(); ctx.moveTo(x, top); ctx.lineTo(x - 3 * s, quayY + 11 * s); ctx.stroke();
    }

    // Tiny classical harbour stoa / warehouse beside the podium (accentuates colossal tower scale!)
    const stoaX = baseX + baseW * 0.78, stoaW = 54 * s, stoaH = 16 * s;
    ctx.fillStyle = '#18120E';
    ctx.fillRect(stoaX, quayY - 2 * s - stoaH, stoaW, stoaH);
    // Tiny pedimented gable roof & colonnade notches
    ctx.beginPath();
    ctx.moveTo(stoaX - 2 * s, quayY - 2 * s - stoaH);
    ctx.lineTo(stoaX + stoaW * 0.5, quayY - 2 * s - stoaH - 7 * s);
    ctx.lineTo(stoaX + stoaW + 2 * s, quayY - 2 * s - stoaH);
    ctx.closePath();
    ctx.fillStyle = '#241B14';
    ctx.fill();
    ctx.strokeStyle = `rgba(228, 186, 132, ${(0.20 + firePower * 0.25).toFixed(2)})`;
    ctx.lineWidth = 0.65 * s;
    ctx.stroke();
    for (let c = 0; c < 6; c++) {
      ctx.fillStyle = 'rgba(232, 182, 112, 0.30)';
      ctx.fillRect(stoaX + 5 * s + c * 8.2 * s, quayY - 2 * s - stoaH + 4 * s, 2.5 * s, 9 * s);
    }

    // Tiny harbour breakwater arm curving out in front to shelter the small boat
    const armY = quayY + 26 * s;
    ctx.strokeStyle = '#140F0B';
    ctx.lineWidth = 5 * s;
    ctx.beginPath();
    ctx.moveTo(moleR + 8 * s, quayY + 12 * s);
    ctx.quadraticCurveTo(moleR + 54 * s, armY, moleR - 22 * s, armY + 6 * s);
    ctx.stroke();
    ctx.strokeStyle = `rgba(228, 192, 142, ${(0.18 + firePower * 0.24).toFixed(2)})`;
    ctx.lineWidth = 0.8 * s;
    ctx.beginPath();
    ctx.moveTo(moleR + 8 * s, quayY + 10 * s);
    ctx.quadraticCurveTo(moleR + 54 * s, armY - 2 * s, moleR - 22 * s, armY + 4 * s);
    ctx.stroke();

    // ---------- 3. THE SMALLEST BOAT BESIDE THE TOWER (TELLS HOW HUGE THE PHAROS IS!) ----------
    const boatX = baseX + baseW * 1.18, boatY = quayY + 22 * s;
    ctx.save();
    ctx.translate(boatX, boatY);
    // Tiny hull (only ~36px long beside an 800px tower!)
    ctx.beginPath();
    ctx.moveTo(-18 * s, -2 * s);
    ctx.quadraticCurveTo(-12 * s, 4 * s, 12 * s, 4 * s);
    ctx.quadraticCurveTo(18 * s, 0, 20 * s, -4 * s);
    ctx.quadraticCurveTo(2 * s, -1 * s, -18 * s, -2 * s);
    ctx.closePath();
    ctx.fillStyle = '#120D0A';
    ctx.fill();
    ctx.strokeStyle = `rgba(236, 202, 150, ${(0.34 + firePower * 0.36).toFixed(2)})`;
    ctx.lineWidth = 0.75 * s;
    ctx.stroke();
    // Single slender lateen mast & furled sail yard
    ctx.beginPath();
    ctx.moveTo(0, -1 * s); ctx.lineTo(0, -24 * s);
    ctx.moveTo(-11 * s, -19 * s); ctx.lineTo(13 * s, -9 * s);
    ctx.stroke();
    // Tiny warm boat-lamp pinpoint + ripple
    const bl = ctx.createRadialGradient(-14 * s, -4 * s, 0.3, -14 * s, -4 * s, 9 * s);
    bl.addColorStop(0, 'rgba(255, 246, 212, 0.95)');
    bl.addColorStop(1, 'rgba(244, 186, 98, 0)');
    ctx.fillStyle = bl;
    ctx.beginPath(); ctx.arc(-14 * s, -4 * s, 9 * s, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#FFFCE8';
    ctx.beginPath(); ctx.arc(-14 * s, -4 * s, 1.3 * s, 0, Math.PI * 2); ctx.fill();
    ctx.restore();

    // ---------- 4. ENGRAVED ASHLAR TIER HELPER ----------
    const drawTier = (x, yBottom, bw, tw, h, optsT = {}) => {
      const litR = mix(0.28, 1.0, firePower);
      ctx.beginPath();
      ctx.moveTo(x - bw / 2, yBottom);
      ctx.lineTo(x - tw / 2, yBottom - h);
      ctx.lineTo(x + tw / 2, yBottom - h);
      ctx.lineTo(x + bw / 2, yBottom);
      ctx.closePath();

      const g = ctx.createLinearGradient(x - bw / 2, yBottom, x + bw / 2, yBottom);
      g.addColorStop(0, '#090706');
      g.addColorStop(0.42, '#14100C');
      g.addColorStop(0.76, `rgb(${Math.round(mix(28, 66, litR))}, ${Math.round(mix(22, 48, litR))}, ${Math.round(mix(18, 34, litR))})`);
      g.addColorStop(1, `rgb(${Math.round(mix(44, 134, litR))}, ${Math.round(mix(34, 94, litR))}, ${Math.round(mix(26, 58, litR))})`);
      ctx.fillStyle = g;
      ctx.fill();

      // Engraved ashlar limestone courses + staggered vertical masonry joints
      const courseH = (optsT.courseH || 9.5) * s;
      const courses = Math.max(4, Math.round(h / courseH));
      for (let i = 1; i < courses; i++) {
        const f = i / courses;
        const cy = yBottom - f * h;
        const half = mix(bw, tw, f) * 0.5;
        ctx.strokeStyle = `rgba(226, 188, 138, ${(0.11 + firePower * 0.11).toFixed(3)})`;
        ctx.lineWidth = 0.65 * s;
        ctx.beginPath(); ctx.moveTo(x - half + 1, cy); ctx.lineTo(x + half - 1, cy); ctx.stroke();
        // Staggered ashlar vertical joints
        const blocks = Math.max(4, Math.round((half * 2) / (22 * s)));
        const off = (i % 2) * 0.5;
        for (let b = 1; b < blocks; b++) {
          const bx = x - half + ((b + off) / blocks) * (half * 2);
          if (bx > x + half - 4) continue;
          ctx.strokeStyle = `rgba(210, 174, 128, ${(0.07 + firePower * 0.06).toFixed(3)})`;
          ctx.beginPath(); ctx.moveTo(bx, cy); ctx.lineTo(bx, cy + courseH * 0.92); ctx.stroke();
        }
      }

      // Deep copperplate shadow cross-hatching on the left unlit wall
      ctx.save();
      ctx.clip();
      ctx.strokeStyle = 'rgba(4, 3, 3, 0.58)';
      ctx.lineWidth = 0.85 * s;
      for (let k = 0; k < 10; k++) {
        const u = -0.49 + k * 0.056;
        ctx.beginPath(); ctx.moveTo(x + bw * u, yBottom); ctx.lineTo(x + tw * u, yBottom - h); ctx.stroke();
      }
      ctx.restore();

      // Crisp copperplate outer contours & fire-lit right arris
      ctx.strokeStyle = `rgba(248, 210, 148, ${(0.22 + firePower * 0.44).toFixed(3)})`;
      ctx.lineWidth = 1.15 * s;
      ctx.beginPath(); ctx.moveTo(x + bw / 2, yBottom); ctx.lineTo(x + tw / 2, yBottom - h); ctx.stroke();
      ctx.strokeStyle = `rgba(182, 148, 108, ${(0.18 + firePower * 0.12).toFixed(3)})`;
      ctx.lineWidth = 0.8 * s;
      ctx.beginPath(); ctx.moveTo(x - bw / 2, yBottom); ctx.lineTo(x - tw / 2, yBottom - h); ctx.stroke();
    };

    // ---------- 5. FORTIFIED PODIUM & GRAND ENTRY PORTAL ----------
    const podBottom = quayY - 4 * s;
    const podTop = podBottom - podH;
    drawTier(baseX, podBottom, baseW * 1.24, baseW * 1.10, podH, { courseH: 10 });
    // Corner buttress bastions on podium
    [-0.56, 0.56].forEach((side) => {
      ctx.fillStyle = side < 0 ? '#110D0A' : '#2E2218';
      ctx.fillRect(baseX + baseW * side - 12 * s, podTop - 6 * s, 24 * s, podH + 6 * s);
      ctx.strokeStyle = `rgba(232, 194, 138, ${(0.16 + firePower * 0.22).toFixed(2)})`;
      ctx.lineWidth = 0.75 * s;
      ctx.strokeRect(baseX + baseW * side - 12 * s, podTop - 6 * s, 24 * s, podH + 6 * s);
    });
    // Grand vaulted arched gateway at podium foot
    ctx.fillStyle = '#060504';
    ctx.beginPath();
    ctx.arc(baseX - baseW * 0.22, podBottom - 20 * s, 11 * s, Math.PI, 0);
    ctx.lineTo(baseX - baseW * 0.22 + 11 * s, podBottom);
    ctx.lineTo(baseX - baseW * 0.22 - 11 * s, podBottom);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = `rgba(222, 184, 132, ${(0.20 + firePower * 0.22).toFixed(2)})`;
    ctx.lineWidth = 0.9 * s;
    ctx.stroke();

    // ---------- 6. STOREY 1: GREAT SQUARE TAPERING TOWER + CORNER TRITONS ----------
    const t1Top = podTop - t1H;
    drawTier(baseX, podTop, baseW, baseW * 0.74, t1H, { courseH: 10.5 });

    // Narrow climbing slit embrasures (marking the inner spiral ramp!)
    for (let i = 0; i < 6; i++) {
      const f = 0.14 + i * 0.145;
      const wy = podTop - t1H * f;
      const wx = baseX + (i % 2 === 0 ? -18 : 16) * s * (1 - f * 0.25);
      ctx.fillStyle = '#050404';
      ctx.fillRect(wx - 3.2 * s, wy - 9 * s, 6.4 * s, 15 * s);
      ctx.fillStyle = `rgba(244, 174, 82, ${(0.12 + firePower * 0.34).toFixed(2)})`;
      ctx.fillRect(wx - 1.4 * s, wy - 6 * s, 2.8 * s, 9 * s);
    }

    // Massive projecting cornice & battlemented parapet of Storey 1
    const c1W = baseW * 0.86;
    ctx.fillStyle = '#2B2016';
    ctx.fillRect(baseX - c1W * 0.5, t1Top - 12 * s, c1W, 13 * s);
    // Engraved dentil molding under cornice
    for (let d = -c1W * 0.46; d <= c1W * 0.46; d += 7 * s) {
      ctx.fillStyle = `rgba(244, 206, 146, ${(0.18 + firePower * 0.30).toFixed(2)})`;
      ctx.fillRect(baseX + d, t1Top - 1 * s, 3.5 * s, 4 * s);
    }
    ctx.strokeStyle = `rgba(252, 214, 152, ${(0.28 + firePower * 0.48).toFixed(2)})`;
    ctx.lineWidth = 1.2 * s;
    ctx.beginPath(); ctx.moveTo(baseX - c1W * 0.5, t1Top - 12 * s); ctx.lineTo(baseX + c1W * 0.5, t1Top - 12 * s); ctx.stroke();

    // Engraved classical corner Triton statues blowing conch horns at the corners of Storey 1!
    [-1, 1].forEach((side) => {
      const tx = baseX + side * (c1W * 0.46);
      const ty = t1Top - 12 * s;
      ctx.save();
      ctx.fillStyle = side > 0 ? '#3E2E20' : '#19130E';
      ctx.strokeStyle = `rgba(244, 204, 144, ${(0.24 + firePower * 0.42).toFixed(2)})`;
      ctx.lineWidth = 0.85 * s;
      // Pedestal
      ctx.fillRect(tx - 5 * s, ty - 7 * s, 10 * s, 7 * s);
      // Coiled sea-tail + torso + raised horn arm
      ctx.beginPath();
      ctx.moveTo(tx - side * 3 * s, ty - 7 * s);
      ctx.quadraticCurveTo(tx - side * 6 * s, ty - 16 * s, tx, ty - 24 * s);
      ctx.lineTo(tx + side * 4 * s, ty - 28 * s); // conch trumpet raised outward!
      ctx.lineTo(tx + side * 8 * s, ty - 31 * s);
      ctx.lineTo(tx + side * 3 * s, ty - 22 * s);
      ctx.quadraticCurveTo(tx + side * 5 * s, ty - 14 * s, tx + side * 3 * s, ty - 7 * s);
      ctx.closePath();
      ctx.fill(); ctx.stroke();
      // Tiny head
      ctx.beginPath(); ctx.arc(tx, ty - 26 * s, 2.5 * s, 0, Math.PI * 2); ctx.fill();
      ctx.restore();
    });

    // ---------- 7. STOREY 2: OCTAGONAL SECOND STOREY ----------
    const t2Bottom = t1Top - 12 * s;
    const t2Top = t2Bottom - t2H;
    const t2BW = baseW * 0.58, t2TW = baseW * 0.49;
    drawTier(baseX, t2Bottom, t2BW, t2TW, t2H, { courseH: 9 });

    // Distinct octagonal facet vertical arris lines (3 visible faces!)
    ctx.strokeStyle = `rgba(244, 206, 148, ${(0.18 + firePower * 0.30).toFixed(2)})`;
    ctx.lineWidth = 0.9 * s;
    [-0.18, 0.18].forEach((f) => {
      ctx.beginPath();
      ctx.moveTo(baseX + t2BW * f, t2Bottom);
      ctx.lineTo(baseX + t2TW * f, t2Top);
      ctx.stroke();
    });
    // Tall arched lancet windows on central octagonal facet
    for (let i = 0; i < 2; i++) {
      const wy = t2Bottom - t2H * (0.34 + i * 0.36);
      ctx.fillStyle = '#060504';
      ctx.beginPath();
      ctx.arc(baseX, wy - 7 * s, 3.6 * s, Math.PI, 0);
      ctx.lineTo(baseX + 3.6 * s, wy + 7 * s);
      ctx.lineTo(baseX - 3.6 * s, wy + 7 * s);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = `rgba(248, 186, 94, ${(0.12 + firePower * 0.40).toFixed(2)})`;
      ctx.fillRect(baseX - 1.5 * s, wy - 5 * s, 3 * s, 9 * s);
    }

    // Octagonal upper cornice & gallery parapet
    const c2W = t2TW * 1.18;
    ctx.fillStyle = '#3B2B1E';
    ctx.fillRect(baseX - c2W * 0.5, t2Top - 9 * s, c2W, 10 * s);
    ctx.strokeStyle = `rgba(255, 224, 162, ${(0.30 + firePower * 0.55).toFixed(2)})`;
    ctx.lineWidth = 1.2 * s;
    ctx.beginPath(); ctx.moveTo(baseX - c2W * 0.5, t2Top - 9 * s); ctx.lineTo(baseX + c2W * 0.5, t2Top - 9 * s); ctx.stroke();

    // ---------- 8. STOREY 3: ROUND BASE + OPEN PERISTYLE COLONNADE + ROARING FIRE! ----------
    const t3Bottom = t2Top - 9 * s;
    const t3PlinthTop = t3Bottom - t3BaseH;
    const cylW = baseW * 0.40;
    drawTier(baseX, t3Bottom, cylW, cylW * 0.96, t3BaseH, { courseH: 7.5 });

    const colTop = t3PlinthTop - colH;
    const colR = cylW * 0.45;
    const fireX = baseX;
    const fireY = t3PlinthTop - 10 * s;

    // Back-side curved bronze parabolic mirror silhouette behind the fire
    ctx.fillStyle = 'rgba(22, 16, 12, 0.72)';
    ctx.fillRect(baseX - colR * 0.85, colTop + 4 * s, colR * 0.34, colH - 8 * s);
    // Warm inner mirror gleam catching the fire
    ctx.strokeStyle = `rgba(255, 218, 146, ${(0.20 + firePower * 0.65).toFixed(2)})`;
    ctx.lineWidth = 1.5 * s;
    ctx.beginPath();
    ctx.moveTo(baseX - colR * 0.52, colTop + 6 * s);
    ctx.quadraticCurveTo(baseX - colR * 0.66, (colTop + t3PlinthTop) * 0.5, baseX - colR * 0.52, t3PlinthTop - 6 * s);
    ctx.stroke();

    // DRAW THE REAL ROARING BEACON FIRE INSIDE THE COLONNADE!
    drawBeaconFire(ctx, fireX, fireY, s * 1.12, firePower, opts.seed || 909);

    // 8 slender classical fluted columns silhouetted cleanly in front of the roaring fire!
    const cols = [-0.96, -0.66, -0.26, 0.26, 0.66, 0.96];
    cols.forEach((f, idx) => {
      const cx = baseX + colR * f;
      const isOuter = idx === 0 || idx === cols.length - 1;
      const cw = (isOuter ? 5.2 : 4.2) * s;
      // Column shaft
      ctx.fillStyle = isOuter ? '#18110C' : 'rgba(24, 17, 12, 0.86)';
      ctx.fillRect(cx - cw * 0.5, colTop + 5 * s, cw, colH - 9 * s);
      // Warm fire-lit inner rim on every column
      ctx.fillStyle = `rgba(255, 224, 152, ${(0.22 + firePower * 0.62).toFixed(2)})`;
      ctx.fillRect(cx + (f < 0 ? cw * 0.22 : -cw * 0.52), colTop + 6 * s, 1.3 * s, colH - 11 * s);
      // Capital & plinth base
      ctx.fillStyle = '#2B2016';
      ctx.fillRect(cx - cw * 0.82, colTop + 1 * s, cw * 1.64, 4.5 * s);
      ctx.fillRect(cx - cw * 0.80, t3PlinthTop - 4.5 * s, cw * 1.60, 4.5 * s);
    });

    // Circular entablature architrave above the colonnade
    ctx.fillStyle = '#261C14';
    ctx.fillRect(baseX - colR * 1.16, colTop - 8 * s, colR * 2.32, 9 * s);
    ctx.strokeStyle = `rgba(252, 214, 152, ${(0.28 + firePower * 0.48).toFixed(2)})`;
    ctx.lineWidth = 1.0 * s;
    ctx.strokeRect(baseX - colR * 1.16, colTop - 8 * s, colR * 2.32, 9 * s);

    // ---------- 9. RIBBED CLASSICAL CUPOLA DOME & STATUE ON TOP ----------
    const domeBaseY = colTop - 8 * s;
    const domeTopY = domeBaseY - domeH;
    ctx.beginPath();
    ctx.moveTo(baseX - colR * 1.08, domeBaseY);
    ctx.quadraticCurveTo(baseX - colR * 0.86, domeTopY + 8 * s, baseX, domeTopY);
    ctx.quadraticCurveTo(baseX + colR * 0.86, domeTopY + 8 * s, baseX + colR * 1.08, domeBaseY);
    ctx.closePath();
    const domeG = ctx.createLinearGradient(baseX - colR, domeBaseY, baseX + colR, domeBaseY);
    domeG.addColorStop(0, '#0C0907');
    domeG.addColorStop(0.62, '#221912');
    domeG.addColorStop(1, `rgb(${Math.round(mix(44, 118, firePower))}, ${Math.round(mix(34, 84, firePower))}, ${Math.round(mix(24, 52, firePower))})`);
    ctx.fillStyle = domeG;
    ctx.fill();
    ctx.strokeStyle = `rgba(244, 204, 144, ${(0.26 + firePower * 0.34).toFixed(2)})`;
    ctx.lineWidth = 0.9 * s;
    ctx.stroke();
    // Engraved cupola ribs
    [-0.55, -0.18, 0.18, 0.55].forEach((f) => {
      ctx.beginPath();
      ctx.moveTo(baseX + colR * f, domeBaseY);
      ctx.quadraticCurveTo(baseX + colR * f * 0.65, domeTopY + domeH * 0.4, baseX, domeTopY);
      ctx.strokeStyle = `rgba(232, 194, 138, ${(0.14 + firePower * 0.20).toFixed(2)})`;
      ctx.lineWidth = 0.65 * s;
      ctx.stroke();
    });

    // Pedestal & Classical Engraved Statue of Zeus Soter / Poseidon on the summit!
    const pedY = domeTopY - 8 * s;
    ctx.fillStyle = '#2A1F16';
    ctx.fillRect(baseX - 7 * s, pedY, 14 * s, 9 * s);
    ctx.strokeStyle = `rgba(244, 208, 150, ${(0.28 + firePower * 0.36).toFixed(2)})`;
    ctx.lineWidth = 0.8 * s;
    ctx.strokeRect(baseX - 7 * s, pedY, 14 * s, 9 * s);

    // Draped standing classical figure holding a tall vertical staff/sceptre
    const stBase = pedY;
    ctx.fillStyle = '#1E1610';
    ctx.strokeStyle = `rgba(246, 212, 156, ${(0.34 + firePower * 0.42).toFixed(2)})`;
    ctx.lineWidth = 0.85 * s;
    ctx.beginPath();
    // Standing contrapposto cloak silhouette
    ctx.moveTo(baseX - 5.2 * s, stBase);
    ctx.lineTo(baseX - 6.0 * s, stBase - 18 * s);
    ctx.lineTo(baseX - 8.2 * s, stBase - 28 * s); // left shoulder cloak
    ctx.lineTo(baseX - 2.5 * s, stBase - 32 * s);
    ctx.lineTo(baseX + 3.2 * s, stBase - 32 * s);
    ctx.lineTo(baseX + 9.2 * s, stBase - 29 * s); // raised right arm holding staff!
    ctx.lineTo(baseX + 5.6 * s, stBase - 18 * s);
    ctx.lineTo(baseX + 4.8 * s, stBase);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    // Noble head & crown
    ctx.beginPath();
    ctx.arc(baseX, stBase - 35.5 * s, 3.6 * s, 0, Math.PI * 2);
    ctx.fill(); ctx.stroke();
    // Vertical sceptre / trident staff held beside the statue
    ctx.strokeStyle = `rgba(248, 218, 162, ${(0.36 + firePower * 0.46).toFixed(2)})`;
    ctx.lineWidth = 1.05 * s;
    ctx.beginPath();
    ctx.moveTo(baseX + 9.5 * s, stBase);
    ctx.lineTo(baseX + 9.5 * s, stBase - statueH - 2 * s);
    ctx.stroke();
    // Tiny trident prongs at top of staff
    ctx.lineWidth = 0.8 * s;
    ctx.beginPath();
    ctx.moveTo(baseX + 6.5 * s, stBase - statueH + 1 * s);
    ctx.lineTo(baseX + 6.5 * s, stBase - statueH - 4 * s);
    ctx.moveTo(baseX + 12.5 * s, stBase - statueH + 1 * s);
    ctx.lineTo(baseX + 12.5 * s, stBase - statueH - 4 * s);
    ctx.moveTo(baseX + 6.5 * s, stBase - statueH + 1 * s);
    ctx.lineTo(baseX + 12.5 * s, stBase - statueH + 1 * s);
    ctx.stroke();

    ctx.restore();
    return { x: fireX, y: fireY - 18 * s, quayY };
  }

  // Cloisonné Voronoi sky clusters (used in Station 2: the sentence becomes the sky!)
  function drawCloisonneSky(ctx, clusters, opts = {}) {
    const rng = mulberry32(opts.seed || 5150);
    const links = opts.links || [];
    const placed = clusters.map((c) => {
      const { cells, outer } = buildVoronoiRosette(c.cx, c.cy, c.R, c.count, rng);
      return { ...c, cells, outer };
    });

    ctx.save();
    // Subtle engraved celestial constellation arcs & links
    for (const [ia, ib] of links) {
      const a = placed[ia], b = placed[ib];
      if (!a || !b) continue;
      const mx = (a.cx + b.cx) * 0.5;
      const my = (a.cy + b.cy) * 0.5 - Math.hypot(b.cx - a.cx, b.cy - a.cy) * 0.14;
      ctx.strokeStyle = a.active || b.active ? 'rgba(244, 208, 144, 0.36)' : 'rgba(216, 186, 134, 0.16)';
      ctx.lineWidth = a.active || b.active ? 1.15 : 0.75;
      ctx.beginPath(); ctx.moveTo(a.cx, a.cy); ctx.quadraticCurveTo(mx, my, b.cx, b.cy); ctx.stroke();
    }

    for (const c of placed) {
      const [hr, hg, hb] = hexRgb(c.hue);
      const glowA = c.active ? 0.34 : 0.16;
      const cg = ctx.createRadialGradient(c.cx, c.cy, 4, c.cx, c.cy, c.R * 1.6);
      cg.addColorStop(0, `rgba(${hr},${hg},${hb},${glowA})`);
      cg.addColorStop(1, `rgba(${hr},${hg},${hb},0)`);
      ctx.fillStyle = cg;
      ctx.beginPath(); ctx.arc(c.cx, c.cy, c.R * 1.6, 0, Math.PI * 2); ctx.fill();

      ctx.beginPath();
      c.outer.forEach(([x, y], idx) => (idx ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
      ctx.closePath();
      ctx.fillStyle = c.active ? 'rgba(12, 9, 8, 0.78)' : 'rgba(12, 9, 8, 0.55)';
      ctx.fill();

      c.cells.forEach((cell, idx) => {
        const isHeroCell = c.active && idx === 0;
        const [r, g, b] = isHeroCell ? [246, 188, 72] : [hr, hg, hb];
        const lift = (c.active ? 0.80 : 0.56) + cell.tone * 0.38;
        const rr = Math.min(255, Math.round(r * lift + (isHeroCell ? 45 : 0)));
        const gg = Math.min(255, Math.round(g * lift + (isHeroCell ? 38 : 0)));
        const bb = Math.min(255, Math.round(b * lift + (isHeroCell ? 18 : 0)));
        ctx.beginPath();
        cell.verts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
        ctx.closePath();
        const grad = ctx.createRadialGradient(cell.cx - cell.r * 0.2, cell.cy - cell.r * 0.2, 1, cell.cx, cell.cy, cell.r * 1.15);
        grad.addColorStop(0, `rgba(${Math.min(255, rr + 54)},${Math.min(255, gg + 46)},${Math.min(255, bb + 38)},${c.active ? 0.96 : 0.72})`);
        grad.addColorStop(0.7, `rgba(${rr},${gg},${bb},${c.active ? 0.90 : 0.62})`);
        grad.addColorStop(1, `rgba(${Math.round(rr * 0.40)},${Math.round(gg * 0.40)},${Math.round(bb * 0.40)},0.94)`);
        ctx.fillStyle = grad;
        ctx.fill();
        ctx.strokeStyle = isHeroCell ? 'rgba(255, 246, 208, 0.95)' : (c.active ? 'rgba(232, 198, 134, 0.64)' : 'rgba(210, 180, 132, 0.32)');
        ctx.lineWidth = isHeroCell ? 1.8 : 1.0;
        ctx.stroke();

        if (isHeroCell) {
          // Radiant new star-mark heart!
          const hg2 = ctx.createRadialGradient(cell.cx, cell.cy, 1, cell.cx, cell.cy, cell.r * 2.4);
          hg2.addColorStop(0, 'rgba(255, 252, 236, 0.95)');
          hg2.addColorStop(0.32, 'rgba(250, 206, 112, 0.55)');
          hg2.addColorStop(1, 'rgba(250, 206, 112, 0)');
          ctx.fillStyle = hg2;
          ctx.beginPath(); ctx.arc(cell.cx, cell.cy, cell.r * 2.4, 0, Math.PI * 2); ctx.fill();
        }
      });

      // Cluster title
      ctx.font = `italic ${c.active ? 26 : 19}px "IM Fell Double Pica", Georgia, serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const ly = c.cy + c.R * 0.94 + 22;
      ctx.fillStyle = 'rgba(6, 5, 4, 0.86)';
      ctx.fillText(c.name, c.cx + 1.5, ly + 1.5);
      ctx.fillStyle = c.active ? 'rgba(252, 242, 220, 0.98)' : 'rgba(220, 202, 174, 0.58)';
      ctx.fillText(c.name, c.cx, ly);
    }
    ctx.restore();
    return placed;
  }

  // ==================== STILL 1A: BLACK SEA, TOWER, ONE STROKE / FIRST SPARK ====================
  function draw1aDark(canvas) {
    const ctx = canvas.getContext('2d'), W = canvas.width, H = canvas.height;
    const horizonY = Math.round(H * 0.725);
    const towerX = Math.round(W * 0.265);

    drawEngravedNightSky(ctx, W, H, horizonY, towerX, horizonY - 620, { seed: 101, firePower: 0.16, starCount: 155 });
    drawEngravedSea(ctx, W, H, horizonY, { fireX: towerX, firePower: 0.18, rows: 145 });
    drawMonumentalPharos(ctx, W, H, towerX, horizonY, { scale: 0.99, firePower: 0.16, seed: 111 });
    drawPlateMark(ctx, W, H, false);
  }

  // ==================== STILL 1B: THE FIRE CATCHES, ONE SOFT BODY OF LIGHT ====================
  function draw1bFire(canvas) {
    const ctx = canvas.getContext('2d'), W = canvas.width, H = canvas.height;
    const horizonY = Math.round(H * 0.725);
    const towerX = Math.round(W * 0.265);

    drawEngravedNightSky(ctx, W, H, horizonY, towerX, horizonY - 620, { seed: 101, firePower: 0.98, starCount: 140 });
    drawEngravedSea(ctx, W, H, horizonY, {
      fireX: towerX,
      firePower: 0.95,
      beamFootX: W * 0.68,
      beamFootW: W * 0.28,
      beamFootPower: 0.92,
      rows: 148,
    });
    const fire = drawMonumentalPharos(ctx, W, H, towerX, horizonY, { scale: 0.99, firePower: 1.0, seed: 122 });

    // ONE velvety stripe-free body of light pouring down-right across the black sea!
    drawSoftBeam(ctx, W, H, fire.x, fire.y, 0.34, 0.36, {
      intensity: 0.95,
      decayLen: W * 0.48,
      maxLen: W * 0.95,
      edgePower: 2.6,
      motes: 145,
      seed: 132,
    });
    drawPlateMark(ctx, W, H, false);
  }

  // ==================== STILL 1C: LIGHT RUNS OVER THE WATER TOWARDS YOU, "ALEXANDRIA" ====================
  function draw1cName(canvas) {
    const ctx = canvas.getContext('2d'), W = canvas.width, H = canvas.height;
    const horizonY = Math.round(H * 0.725);
    const towerX = Math.round(W * 0.265);

    drawEngravedNightSky(ctx, W, H, horizonY, towerX, horizonY - 620, { seed: 101, firePower: 1.0, starCount: 125 });
    drawEngravedSea(ctx, W, H, horizonY, {
      fireX: towerX,
      firePower: 0.96,
      beamFootX: W * 0.60,
      beamFootW: W * 0.34,
      beamFootPower: 0.85,
      forwardSweep: 1.05, // bright shimmering path racing straight across the water toward you!
      rows: 152,
    });
    const fire = drawMonumentalPharos(ctx, W, H, towerX, horizonY, { scale: 0.99, firePower: 1.0, seed: 133 });

    // Wide velvety beam swinging round toward the viewer, cradling "Alexandria" in warm dust-filled light
    drawSoftBeam(ctx, W, H, fire.x, fire.y, 0.46, 0.54, {
      intensity: 1.06,
      decayLen: W * 0.64,
      maxLen: W * 1.15,
      edgePower: 2.35,
      motes: 175,
      seed: 144,
    });
    drawPlateMark(ctx, W, H, false);
  }

  // ==================== STATION 1 BG: SOFT BEAM FALLING ON ONE OPEN BOOK PAGE ====================
  function drawStation1Bg(canvas) {
    const ctx = canvas.getContext('2d'), W = canvas.width, H = canvas.height;
    const horizonY = Math.round(H * 0.82);
    const towerX = Math.round(W * 0.085);

    drawEngravedNightSky(ctx, W, H, horizonY, towerX, horizonY - 520, { seed: 201, firePower: 0.78, starCount: 90 });
    drawEngravedSea(ctx, W, H, horizonY, {
      fireX: towerX,
      firePower: 0.72,
      beamFootX: W * 0.50,
      beamFootW: W * 0.32,
      beamFootPower: 0.55,
      rows: 88,
    });
    const fire = drawMonumentalPharos(ctx, W, H, towerX, horizonY, { scale: 0.72, firePower: 0.88, seed: 205 });

    // One silky stripe-free beam bathing the real Reader page centered in the window
    drawSoftBeam(ctx, W, H, fire.x, fire.y, 0.24, 0.44, {
      intensity: 0.94,
      decayLen: W * 0.60,
      maxLen: W * 1.06,
      edgePower: 2.5,
      motes: 120,
      seed: 208,
    });
    drawPlateMark(ctx, W, H, false);
  }

  // ==================== STATION 2 BG: THE MARKED SENTENCE LIFTS INTO THE SKY (GRAPH) ====================
  function drawStation2Bg(canvas) {
    const ctx = canvas.getContext('2d'), W = canvas.width, H = canvas.height;
    const horizonY = Math.round(H * 0.82);
    const towerX = Math.round(W * 0.085);

    drawEngravedNightSky(ctx, W, H, horizonY, towerX, horizonY - 500, { seed: 301, firePower: 0.70, starCount: 110 });
    drawEngravedSea(ctx, W, H, horizonY, {
      fireX: towerX,
      firePower: 0.65,
      beamFootX: W * 0.48,
      beamFootW: W * 0.28,
      beamFootPower: 0.42,
      rows: 86,
    });
    const fire = drawMonumentalPharos(ctx, W, H, towerX, horizonY, { scale: 0.68, firePower: 0.84, seed: 305 });

    // Soft beam sweeping upward into the sky where the mark takes its place
    drawSoftBeam(ctx, W, H, fire.x, fire.y, 0.06, 0.38, {
      intensity: 0.64,
      decayLen: W * 0.56,
      maxLen: W * 0.98,
      edgePower: 2.6,
      motes: 90,
      seed: 308,
    });

    // Real Voronoi Cloisonné sky — Moby-Dick glowing with the newly arrived golden sentence-star!
    const clusters = [
      { name: 'Moby-Dick', cx: W * 0.56, cy: H * 0.36, R: 124, hue: '#234A70', count: 30, active: true },
      { name: 'Walden', cx: W * 0.36, cy: H * 0.21, R: 68, hue: '#2E5B45', count: 18, active: false },
      { name: 'Phaedrus', cx: W * 0.78, cy: H * 0.20, R: 64, hue: '#96762C', count: 16, active: false },
      { name: 'The Divine Comedy', cx: W * 0.84, cy: H * 0.56, R: 72, hue: '#6D2C3A', count: 20, active: false },
      { name: 'Religio Medici', cx: W * 0.41, cy: H * 0.58, R: 58, hue: '#533763', count: 15, active: false },
    ];
    const placed = drawCloisonneSky(ctx, clusters, {
      seed: 315,
      links: [[0, 1], [0, 2], [0, 3], [0, 4], [1, 2], [2, 3]],
    });

    // Delicate calligraphic arc of rising light lifting straight from the marked sentence on the page
    // at lower-left (0.24W, 0.69H) right into the golden heart cell of Moby-Dick (0.56W, 0.36H)!
    const sx = W * 0.265, sy = H * 0.675;
    const tx = placed[0].cells[0].cx, ty = placed[0].cells[0].cy;
    const cp1x = W * 0.35, cp1y = H * 0.66;
    const cp2x = W * 0.43, cp2y = H * 0.36;

    ctx.save();
    ctx.globalCompositeOperation = 'screen';
    const arcG = ctx.createLinearGradient(sx, sy, tx, ty);
    arcG.addColorStop(0, 'rgba(255, 224, 146, 0.62)');
    arcG.addColorStop(0.5, 'rgba(250, 198, 108, 0.42)');
    arcG.addColorStop(1, 'rgba(255, 248, 222, 0.88)');
    ctx.strokeStyle = arcG;
    ctx.lineWidth = 1.6;
    ctx.beginPath(); ctx.moveTo(sx, sy); ctx.bezierCurveTo(cp1x, cp1y, cp2x, cp2y, tx, ty); ctx.stroke();

    // Fine rising ember sparks along the sentence's flight path
    const rngA = mulberry32(333);
    const pt = (u) => {
      const inv = 1 - u;
      return [
        inv ** 3 * sx + 3 * inv ** 2 * u * cp1x + 3 * inv * u ** 2 * cp2x + u ** 3 * tx,
        inv ** 3 * sy + 3 * inv ** 2 * u * cp1y + 3 * inv * u ** 2 * cp2y + u ** 3 * ty,
      ];
    };
    for (let k = 0; k < 38; k++) {
      const u = clamp(k / 38 + (rngA() - 0.5) * 0.03, 0.02, 0.99);
      const [bx, by] = pt(u);
      const jx = (rngA() - 0.5) * 14 * Math.sin(u * Math.PI);
      const jy = (rngA() - 0.5) * 12 * Math.sin(u * Math.PI);
      const sr = 1.0 + rngA() * 1.5;
      const sg = ctx.createRadialGradient(bx + jx, by + jy, 0.2, bx + jx, by + jy, sr * 5);
      sg.addColorStop(0, 'rgba(255, 252, 236, 0.96)');
      sg.addColorStop(0.35, 'rgba(248, 198, 104, 0.45)');
      sg.addColorStop(1, 'rgba(248, 198, 104, 0)');
      ctx.fillStyle = sg;
      ctx.beginPath(); ctx.arc(bx + jx, by + jy, sr * 5, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#FFFDF5';
      ctx.beginPath(); ctx.arc(bx + jx, by + jy, sr * 0.7, 0, Math.PI * 2); ctx.fill();
    }

    // Fine tether line from the lit star to the reading card on the right
    ctx.strokeStyle = 'rgba(250, 224, 162, 0.52)';
    ctx.lineWidth = 1.0;
    ctx.beginPath(); ctx.moveTo(tx + 12, ty + 2); ctx.lineTo(W * 0.678, H * 0.405); ctx.stroke();
    ctx.restore();

    drawPlateMark(ctx, W, H, false);
  }

  // ==================== STATION 3 BG: SOFT BEAM FALLING ON AN EMPTY WRITING SHEET ====================
  function drawStation3Bg(canvas) {
    const ctx = canvas.getContext('2d'), W = canvas.width, H = canvas.height;
    const horizonY = Math.round(H * 0.82);
    const towerX = Math.round(W * 0.085);

    drawEngravedNightSky(ctx, W, H, horizonY, towerX, horizonY - 520, { seed: 401, firePower: 0.82, starCount: 85 });
    drawEngravedSea(ctx, W, H, horizonY, {
      fireX: towerX,
      firePower: 0.76,
      beamFootX: W * 0.52,
      beamFootW: W * 0.34,
      beamFootPower: 0.58,
      rows: 88,
    });
    const fire = drawMonumentalPharos(ctx, W, H, towerX, horizonY, { scale: 0.72, firePower: 0.90, seed: 405 });

    // Soft stripe-free beam illuminating the writing sheet & the mark waiting beside it
    drawSoftBeam(ctx, W, H, fire.x, fire.y, 0.23, 0.46, {
      intensity: 0.96,
      decayLen: W * 0.62,
      maxLen: W * 1.08,
      edgePower: 2.5,
      motes: 120,
      seed: 408,
    });
    drawPlateMark(ctx, W, H, false);
  }

  for (const d of draws) {
    const el = document.getElementById(d.id);
    if (!el) continue;
    el.width = d.w;
    el.height = d.h;
    if (d.fn === '1a-dark') draw1aDark(el);
    else if (d.fn === '1b-fire') draw1bFire(el);
    else if (d.fn === '1c-name') draw1cName(el);
    else if (d.fn === 's1-mark') drawStation1Bg(el);
    else if (d.fn === 's2-sky') drawStation2Bg(el);
    else if (d.fn === 's3-write') drawStation3Bg(el);
  }
}
