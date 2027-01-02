// Where a chapter begins, Paper Engine opens the instrument: a graduated half circle stands over the title, ruled as far up as this
// chapter lies in the book, with a red ray at it. The first letter is constructed with ruler and compasses.
import { scale } from '../../js/theme-kit.js';
import { face, sheet } from '../../js/opening.js';

export function opening(el, ctx) {
  const { lines } = ctx.title; if (!lines.length) return;
  const u = scale, night = ctx.light === 'night', ink = night ? '216,209,192' : '26,25,22', red = night ? '#E36A52' : '#B32A1C', blue = night ? '134,173,226' : '39,82,143', I = ctx.initial;
  const L = -ctx.room.left, R = ctx.room.right;
  const titleTop = Math.min(lines[0].y, ctx.label ? ctx.label.y : Infinity);
  const titleBot = Math.max(lines.at(-1).y + lines.at(-1).h, ctx.rest ? ctx.rest.y + ctx.rest.h : 0);
  const floor = Math.round((ctx.text?.y ?? ctx.head.h) - 18 * u);
  const inSettings = ctx.surface === 'settings';
  const headR = inSettings && el.parentElement ? el.parentElement.getBoundingClientRect() : null;
  const tryBtn = inSettings ? el.closest('.look-lectern')?.querySelector('.look-try') : null;
  const tryR = tryBtn ? tryBtn.getBoundingClientRect() : null;
  const topMargin = inSettings ? Math.round(10 * u) : 0;
  const rulerBase = inSettings ? Math.round(titleTop - 10 * u) : Math.round(titleTop - 21 * u);
  const tryOnRulerBand = Boolean(inSettings && headR && tryR && tryR.width > 0 && (tryR.top - headR.top) < rulerBase + 4 * u && (tryR.bottom - headR.top) > topMargin - 4 * u);
  const rightMax = inSettings
    ? (tryOnRulerBand ? Math.min(R, Math.floor(tryR.left - headR.left - 12 * u)) : Math.min(R, ctx.head.w))
    : R;
  const topSafe = Math.round(titleTop - 16 * u);
  const belowGap = floor - titleBot;
  const cx = inSettings ? Math.min(ctx.head.w / 2, rightMax / 2) : ctx.head.w / 2;
  const maxArcR = Math.min(topSafe - 22 * u, cx - L - 26 * u, rightMax - cx - 26 * u, 210 * u);
  const drawArc = topSafe >= 92 * u && maxArcR >= 68 * u;
  const scaleRight = inSettings ? Math.min(ctx.head.w, rightMax) : ctx.head.w;
  const drawLinearAbove = !drawArc && (inSettings ? (rulerBase - topMargin >= 18 * u && scaleRight >= 64 * u) : (topSafe >= 34 * u && scaleRight >= 100 * u));
  const drawLinearBelow = !drawArc && !drawLinearAbove && belowGap >= 42 * u && scaleRight >= (inSettings ? 64 * u : 100 * u);
  if (!drawArc && !drawLinearAbove && !drawLinearBelow && !I) return;

  const H = Math.max(floor + 14 * u, ctx.head.h, I ? I.y + I.h + 18 * u : 0);
  const g = sheet(el, 'en-arc', L, 0, R - L, H);
  const arc = (x, y, r, a, b) => { g.beginPath(); g.arc(x, y, r, a, b); g.stroke(); };
  const P = Math.PI;
  const drawScale = (y, topLimit) => {
    const w = scaleRight, at = w * (ctx.part?.of > 1 ? ctx.part.n / (ctx.part.of - 1) : 1), k = w / 180;
    const tickH = Math.min(inSettings ? 13 * u : 16 * u, Math.max(8 * u, y - topLimit - 9 * u));
    g.save(); g.beginPath(); g.rect(0, y - tickH, at, tickH); g.clip();
    g.strokeStyle = `rgba(${blue},.72)`; g.lineWidth = .9 * u; g.beginPath();
    for (let b = 2; b < tickH / u; b += 3) { g.moveTo(0, y - b * u); g.lineTo(w, y - b * u); }
    g.stroke(); g.restore();
    g.strokeStyle = `rgba(${ink},.82)`;
    for (const [step, len, wide] of [[1, 6, .6], [5, 10, .8], [10, tickH / u, 1.1]]) {
      const tLen = Math.min(tickH, len * u);
      g.lineWidth = wide * u; g.beginPath();
      for (let d = 0; d <= 180; d += step) {
        if ((step === 1 && d % 5 === 0) || (step === 5 && d % 10 === 0)) continue;
        g.moveTo(d * k, y); g.lineTo(d * k, y - tLen);
      }
      g.stroke();
    }
    g.lineWidth = 1.4 * u; g.beginPath(); g.moveTo(0, y); g.lineTo(w, y); g.stroke();
    const x = Math.min(w - 1 * u, Math.max(1 * u, at));
    const tipY = Math.max(topLimit + 2 * u, y - tickH - 8 * u);
    const stemTop = Math.min(y - tickH, tipY + 8 * u);
    g.strokeStyle = g.fillStyle = red; g.lineWidth = 1.4 * u;
    g.beginPath(); g.moveTo(x, y + 4 * u); g.lineTo(x, stemTop); g.stroke();
    g.beginPath(); g.moveTo(x, stemTop + 3 * u); g.lineTo(x - 4.2 * u, tipY); g.lineTo(x + 4.2 * u, tipY); g.fill();
  };

  if (drawArc) {
    // Full graduated half-circle standing cleanly above the title and label, never crossing any letters.
    const q = maxArcR, baseY = topSafe;
    const on = (r, a) => [cx + Math.cos(a) * r, baseY + Math.sin(a) * r];
    const line = (a, r1, r2) => { g.moveTo(...on(r1, a)); g.lineTo(...on(r2, a)); };
    const part = ctx.part?.of > 1 ? Math.max(.004, ctx.part.n / (ctx.part.of - 1)) : 1, there = P + P * part;
    const inner = q - Math.min(30 * u, q * .26), soft = q - Math.min(74 * u, q * .54);
    g.save(); g.beginPath(); g.moveTo(...on(inner, P)); g.arc(cx, baseY, q - 14 * u, P, there); g.arc(cx, baseY, inner, there, P, true); g.closePath(); g.clip();
    g.strokeStyle = `rgba(${blue},.72)`; g.lineWidth = .9 * u; g.beginPath();
    for (let y = baseY - 2 * u; y > baseY - q; y -= 3 * u) { g.moveTo(cx - q, y); g.lineTo(cx + q, y); }
    g.stroke(); g.restore();
    g.strokeStyle = `rgba(${ink},.82)`; g.lineWidth = 1.5 * u; arc(cx, baseY, q, P, 2 * P);
    g.lineWidth = .8 * u; arc(cx, baseY, q - 14 * u, P, 2 * P); arc(cx, baseY, inner, P, 2 * P);
    for (const [step, len, w] of [[1, 6, .6], [5, 10, .8], [10, 14, 1.1]]) {
      g.lineWidth = w * u; g.beginPath();
      for (let d = 0; d <= 180; d += step) {
        if ((step === 1 && d % 5 === 0) || (step === 5 && d % 10 === 0)) continue;
        line(P + d * P / 180, q, q - len * u);
      }
      g.stroke();
    }
    g.strokeStyle = `rgba(${ink},${night ? .3 : .26})`; g.lineWidth = .7 * u; g.beginPath();
    const hub = Math.min(24 * u, inner * .35);
    for (let d = 0; d <= 180; d += 15) line(P + d * P / 180, hub, inner);
    g.stroke();
    if (soft > hub + 12 * u) {
      arc(cx, baseY, soft, P, 2 * P);
      g.setLineDash([5 * u, 4 * u]);
      arc(cx, baseY, soft * .62, P, 2 * P);
      g.setLineDash([]);
    }
    const baseExt = Math.min(16 * u, Math.max(0, cx - L - q - 6 * u), Math.max(0, rightMax - cx - q - 6 * u));
    g.strokeStyle = `rgba(${ink},.82)`; g.lineWidth = 1.2 * u; g.beginPath(); g.moveTo(cx - q - baseExt, baseY); g.lineTo(cx + q + baseExt, baseY); g.stroke();
    const [px, py] = on(q + 9 * u, there), ax = Math.cos(there), ay = Math.sin(there);
    g.strokeStyle = g.fillStyle = red; g.lineWidth = 1.4 * u;
    g.beginPath(); g.moveTo(...on(inner - 4 * u, there)); g.lineTo(px, py); g.stroke();
    g.beginPath(); g.moveTo(px + ax * 9 * u, py + ay * 9 * u); g.lineTo(px - ay * 4.4 * u, py + ax * 4.4 * u); g.lineTo(px + ay * 4.4 * u, py - ax * 4.4 * u); g.fill();
  } else if (drawLinearAbove) {
    drawScale(rulerBase, topMargin);
  } else if (drawLinearBelow) {
    drawScale(Math.round(Math.min(floor - 6 * u, titleBot + 30 * u)), Math.round(titleBot + 6 * u));
  }
  if (!I) return;
  const w = I.w - 9 * u, s = Math.min(w, I.h - 8 * u), x = I.x + w / 2, y = I.y + I.h / 2 + 1 * u, a = w / 2, b = I.h / 2 - 3 * u; g.save(); g.beginPath(); g.rect(I.x - 40 * u, I.y - 8 * u, I.w + 34 * u, I.h + 16 * u); g.clip(); g.strokeStyle = `rgba(${ink},${night ? .42 : .38})`; g.lineWidth = .7 * u;
  g.strokeRect(x - a, y - b, 2 * a, 2 * b); g.beginPath(); g.moveTo(x - a, y - b); g.lineTo(x + a, y + b); g.moveTo(x + a, y - b); g.lineTo(x - a, y + b); for (const [dx, dy] of [[1, 0], [0, 1]]) { g.moveTo(x - dx * (a + 9 * u), y - dy * (b + 7 * u)); g.lineTo(x + dx * (a + 9 * u), y + dy * (b + 7 * u)); } g.stroke(); arc(x, y, s / 2, 0, 7); arc(x, y, Math.hypot(a, b), 0, 7); for (const [i, j] of [[-1, -1], [1, 1], [1, -1], [-1, 1]]) arc(x + i * a, y + j * b, s * .36, 0, 7); g.restore();
}
