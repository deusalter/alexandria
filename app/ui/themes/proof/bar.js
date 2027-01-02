// Progressive Proof's left bar face: a press-sheet gripper margin with a quiet 5-ink halftone ramp,
// 4-plate registration target locked to the active place, and a Bayer 8x8 pen-blue wash starting strictly after the word.
const B8 = [
  0, 32, 8, 40, 2, 34, 10, 42,
  48, 16, 56, 24, 50, 18, 58, 26,
  12, 44, 4, 36, 14, 46, 6, 38,
  60, 28, 52, 20, 62, 30, 54, 22,
  3, 35, 11, 43, 1, 33, 9, 41,
  51, 19, 59, 27, 49, 17, 57, 25,
  15, 47, 7, 39, 13, 45, 5, 37,
  63, 31, 55, 23, 61, 29, 53, 21,
].map((v) => (v + 0.5) / 64);

const tok = (cs, name, fb) => cs.getPropertyValue(name).trim() || fb;

export function bar(host, ctx) {
  const { w, h, u, night, active, places, tools } = ctx;
  const dpr = Math.min(2, devicePixelRatio || 1);
  let c = host.querySelector('canvas.p-bar-face');
  if (!c) {
    c = document.createElement('canvas');
    c.className = 'p-bar-face';
    c.setAttribute('aria-hidden', 'true');
    host.replaceChildren(c);
  }
  const cw = Math.round(w * dpr), ch = Math.round(h * dpr);
  if (c.width !== cw || c.height !== ch) {
    c.width = cw;
    c.height = ch;
    c.style.width = w + 'px';
    c.style.height = h + 'px';
  }
  const g = c.getContext('2d');
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, w, h);

  const cs = getComputedStyle(document.documentElement);
  const ink = tok(cs, '--ink', night ? '#D4D1C6' : '#22232A');
  const inkSoft = tok(cs, '--ink-soft', night ? '#9698A4' : '#545560');
  const rule = tok(cs, '--rule', night ? '#2E303A' : '#C2C2B9');
  const blue = tok(cs, '--p-you', night ? '#8C9AFF' : '#2B3BD9');
  const claude = tok(cs, '--s-claude', night ? '#FF643D' : '#E03516');
  const codex = tok(cs, '--s-codex', night ? '#3AD4B5' : '#0E8772');
  const ag = tok(cs, '--s-antigravity', night ? '#D470FF' : '#A828A8');

  // Gripper margin fits inside Proof's existing padding-right (10 * u) -> 0px text shift
  const stripW = Math.max(10, Math.round(10 * u));
  const stripX = w - stripW;

  // 1. Vertical gripper margin rule
  g.fillStyle = rule;
  g.fillRect(stripX, 0, 1, h);

  // 2. Active place: continuous-tone pen-blue slug at left + Bayer 8x8 dithered wash STRICTLY AFTER the word!
  if (active) {
    g.fillStyle = blue;
    g.fillRect(0, active.top + 4, 3, Math.max(8, active.height - 8));

    const x0 = Math.ceil(active.textRight + Math.max(10, 10 * u));
    const x1 = Math.min(stripX - 4, active.resumeLeft != null ? active.resumeLeft - 8 : stripX - 4);
    if (x1 > x0 + 8) {
      const cell = Math.max(2, Math.round(2 * Math.min(1.25, u)));
      g.fillStyle = blue;
      g.globalAlpha = night ? 0.42 : 0.28;
      for (let y = active.top + 2; y < active.bottom - 2; y += cell) {
        const cy = Math.floor(y / cell) & 7;
        for (let x = x0; x < x1; x += cell) {
          const t = (x - x0) / (x1 - x0);
          // Smooth bell-fade starting cleanly after the word and dissolving toward the gripper seam
          const lead = Math.min(1, (x - x0) / 14);
          const tone = lead * 0.42 * Math.pow(1 - t, 1.15);
          if (tone > B8[cy * 8 + (Math.floor(x / cell) & 7)]) {
            g.fillRect(x, y, cell, cell);
          }
        }
      }
      g.globalAlpha = 1;
    }
  }

  // 3. Quiet 5-ink stepped halftone ramp at top of gripper strip (quieter than the shelf covers)
  const inks = [ink, blue, claude, codex, ag];
  const patchW = Math.max(5, stripW - 4);
  const patchH = Math.max(4, Math.round(5 * u));
  const px = stripX + Math.floor((stripW - patchW) / 2) + 0.5;
  let py = Math.round(16 * u);
  const maxRampY = Math.min(places.bottom - 14, h - 120);
  for (const col of inks) {
    if (py + patchH * 3 > maxRampY) break;
    g.fillStyle = col;
    // 100% solid (kept softer than covers)
    g.globalAlpha = night ? 0.62 : 0.56;
    g.fillRect(px, py, patchW, patchH);
    py += patchH + 2;
    // 55% halftone screen
    g.globalAlpha = night ? 0.48 : 0.44;
    for (let dy = 0; dy < patchH; dy += 2) {
      for (let dx = 0; dx < patchW; dx += 2) {
        if (((dx + dy) & 2) === 0) g.fillRect(px + dx, py + dy, 1.4, 1.4);
      }
    }
    py += patchH + 2;
    // 25% fine screen
    g.globalAlpha = night ? 0.34 : 0.30;
    for (let dy = 0; dy < patchH; dy += 3) {
      for (let dx = 0; dx < patchW; dx += 3) {
        g.fillRect(px + dx, py + dy, 1.2, 1.2);
      }
    }
    py += patchH + 4;
  }
  g.globalAlpha = 1;

  // 4. Four-plate misregistered registration target locked to the active place row
  if (active) {
    const rx = stripX + stripW / 2;
    const ry = active.mid;
    // Clear small pocket behind the target if ramp reached it
    g.save();
    g.globalCompositeOperation = night ? 'screen' : 'multiply';
    const plates = [
      [claude, -1.0, -0.6],
      [codex, 0.9, 0.7],
      [blue, -0.3, 0.7],
      [ink, 0, 0],
    ];
    for (const [col, dx, dy] of plates) {
      g.strokeStyle = col;
      g.globalAlpha = night ? 0.78 : 0.68;
      g.lineWidth = 0.85;
      g.beginPath();
      g.arc(rx + dx, ry + dy, 3.2, 0, Math.PI * 2);
      g.moveTo(rx + dx - 4.8, ry + dy);
      g.lineTo(rx + dx + 4.8, ry + dy);
      g.moveTo(rx + dx, ry + dy - 4.8);
      g.lineTo(rx + dx, ry + dy + 4.8);
      g.stroke();
    }
    g.restore();
  }

  // 5. Fine pica crop ticks along the mid-column gripper margin
  g.fillStyle = inkSoft;
  g.globalAlpha = night ? 0.3 : 0.28;
  const tickStart = Math.max(py + 14, places.bottom + 14);
  const tickEnd = tools.top - 16;
  for (let ty = tickStart; ty < tickEnd; ty += 16) {
    const major = ((ty - tickStart) % 64) < 16;
    g.fillRect(stripX + 1, ty, major ? Math.min(5, stripW - 2) : 2.5, 1);
  }
  g.globalAlpha = 1;

  // 6. Centred registration mark at the bottom of the gripper strip (clean, no stray swatches near Settings)
  const cx = stripX + stripW / 2;
  const cy = h - Math.round(18 * u);
  g.strokeStyle = inkSoft;
  g.globalAlpha = 0.72;
  g.lineWidth = 0.95;
  g.beginPath();
  g.arc(cx, cy, 2.6, 0, Math.PI * 2);
  g.moveTo(cx - 4.2, cy);
  g.lineTo(cx + 4.2, cy);
  g.moveTo(cx, cy - 4.2);
  g.lineTo(cx, cy + 4.2);
  g.stroke();
  g.globalAlpha = 1;
}
