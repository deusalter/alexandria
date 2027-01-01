// Where a chapter begins in the Reader, Glossa sets two quiet, readable marginal glosses outside the Talmudic rules when the
// page has ample outer margin. The words are the chapter's own, never crossing the title or the frame lines.
import { scale } from '../../js/theme-kit.js';
import { sheet } from '../../js/opening.js';

export function opening(el, ctx) {
  if (ctx.surface !== 'reader' || ctx.turned) return;
  const { lines } = ctx.title, all = (ctx.words?.() || '').slice(0, 14000).split(/\s+/).filter(Boolean);
  if (!lines.length || all.length < 140) return;
  const u = scale, night = ctx.light === 'night';
  const ruleClear = 62 * u; // stays cleanly outside Glossa's double Talmudic column hairlines
  const leftAvail = ctx.room.left - ruleClear - 18 * u;
  const rightAvail = ctx.room.right - ctx.head.w - ruleClear - 18 * u;
  const colW = Math.min(156 * u, leftAvail, rightAvail);
  if (colW < 110 * u) return;

  const titleTop = Math.min(lines[0].y, ctx.label ? ctx.label.y : Infinity);
  const titleBot = Math.max(lines.at(-1).y + lines.at(-1).h, ctx.rest ? ctx.rest.y + ctx.rest.h : 0);
  const top = Math.max(12 * u, titleTop - 4 * u);
  const foot = Math.min(titleBot + 4 * u, (ctx.text?.y ?? ctx.head.h) - 24 * u);
  const size = 11.5 * u, gap = 15.5 * u;
  if (foot - top < size * 2.2) return;

  const L = -(ruleClear + colW), R = ctx.head.w + ruleClear + colW, H = Math.max(ctx.head.h, foot + 8 * u);
  const g = sheet(el, 'gl-opening', L - 8 * u, 0, R - L + 16 * u, H);
  const ink = night ? '207,200,184' : '27,26,23', red = night ? '232,115,90' : '158,40,19';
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

  drawColumn(L, -ruleClear);
  drawColumn(ctx.head.w + ruleClear, R);
}
