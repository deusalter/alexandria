// Where a chapter begins in the Reader, Glossa sets a quiet Swiss-Talmudic swelled hairline above the title, and on wide
// scrolled pages pairs it with two calm, readable marginal glosses strictly outside the Talmudic frame rules.
// On the writing page and in Settings it stays away so nothing flanks or frames the heading.
import { scale } from '../../js/theme-kit.js';
import { sheet } from '../../js/opening.js';

export function opening(el, ctx) {
  if (ctx.surface !== 'reader') return;
  const { lines } = ctx.title;
  if (!lines.length) return;
  const u = scale, night = ctx.light === 'night';
  const ink = night ? '207,200,184' : '27,26,23', red = night ? '232,115,90' : '158,40,19';

  const titleTop = Math.min(lines[0].y, ctx.label ? ctx.label.y : Infinity);
  const titleBot = Math.max(lines.at(-1).y + lines.at(-1).h, ctx.rest ? ctx.rest.y + ctx.rest.h : 0);
  const ruleClear = 62 * u; // stays cleanly outside Glossa's double Talmudic column hairlines
  const leftAvail = ctx.turned ? 0 : ctx.room.left - ruleClear - 18 * u;
  const rightAvail = ctx.turned ? 0 : ctx.room.right - ctx.head.w - ruleClear - 18 * u;
  const colW = Math.min(156 * u, leftAvail, rightAvail);
  const all = colW >= 110 * u ? (ctx.words?.() || '').slice(0, 14000).split(/\s+/).filter(Boolean) : [];
  const top = Math.max(12 * u, titleTop - 4 * u);
  const foot = Math.min(titleBot + 4 * u, (ctx.text?.y ?? ctx.head.h) - 24 * u);
  const size = 11.5 * u, gap = 15.5 * u;
  const hasCols = !ctx.turned && colW >= 110 * u && all.length >= 140 && (foot - top >= size * 2.2);

  const ruleY = Math.round(titleTop - 22 * u);
  const hasRule = ruleY >= 10 * u;
  if (!hasCols && !hasRule) return;

  const L = hasCols ? -(ruleClear + colW) - 8 * u : 0;
  const R = hasCols ? ctx.head.w + ruleClear + colW + 8 * u : ctx.head.w;
  const H = Math.max(ctx.head.h, hasCols ? foot + 8 * u : ruleY + 10 * u);
  const g = sheet(el, 'gl-opening', L, 0, R - L, H);

  if (hasRule) {
    // Printer's swelled hairline rule centered cleanly above the chapter label and title.
    const cx = ctx.head.w / 2;
    const span = Math.min(ctx.head.w * 0.42, 180 * u);
    const half = span / 2;
    const swell = 2.1 * u;
    g.save();
    g.fillStyle = `rgba(${ink},${night ? .42 : .38})`;
    g.beginPath();
    g.moveTo(cx - half, ruleY);
    g.quadraticCurveTo(cx - half * 0.35, ruleY - swell * 0.15, cx, ruleY - swell);
    g.quadraticCurveTo(cx + half * 0.35, ruleY - swell * 0.15, cx + half, ruleY);
    g.quadraticCurveTo(cx + half * 0.35, ruleY + swell * 0.15, cx, ruleY + swell);
    g.quadraticCurveTo(cx - half * 0.35, ruleY + swell * 0.15, cx - half, ruleY);
    g.closePath();
    g.fill();
    // Subtle vermilion diamond at the centre of the rule.
    const d = 3.2 * u;
    g.fillStyle = `rgba(${red},${night ? .78 : .72})`;
    g.beginPath();
    g.moveTo(cx, ruleY - d);
    g.lineTo(cx + d, ruleY);
    g.lineTo(cx, ruleY + d);
    g.lineTo(cx - d, ruleY);
    g.closePath();
    g.fill();
    g.restore();
  }

  if (hasCols) {
    const family = ctx.title.face.fontFamily;
    const plain = `400 ${size}px ${family}`, heavy = `600 ${size}px ${family}`, space = size * .26;
    const maxLines = Math.min(6, Math.max(2, Math.floor((foot - top) / gap)));
    let next = 0;

    const drawColumn = (p, q) => {
      g.letterSpacing = '0px';
      let y = top + size;
      for (let n = 0; n < maxLines && y <= foot && next < all.length; n++, y += gap) {
        const row = []; let w = 0;
        while (next < all.length) {
          const lead = !n && row.length < 2;
          g.font = lead ? heavy : plain;
          const word = all[next], wide = g.measureText(word).width;
          if (row.length && w + space + wide > q - p) break;
          w += (row.length ? space : 0) + wide;
          row.push([word, wide, lead]);
          next++;
        }
        if (!row.length) break;
        let x = p;
        for (const [word, wide, lead] of row) {
          g.font = lead ? heavy : plain;
          g.fillStyle = lead ? `rgba(${red},${night ? .66 : .62})` : `rgba(${ink},${night ? .38 : .42})`;
          g.fillText(word, x, y);
          x += wide + space;
        }
      }
    };

    drawColumn(-(ruleClear + colW), -ruleClear);
    drawColumn(ctx.head.w + ruleClear, ctx.head.w + ruleClear + colW);
  }
}
