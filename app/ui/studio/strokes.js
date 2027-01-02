// A book drawn from its own sentences: one stroke for each, as long as the sentence is. The front page and All projects draw with this.

/** A CSS custom property or colour string, as the element has it. */
export function resolveColor(css, raw) {
  if (!raw) return css.getPropertyValue('--accent').trim() || '#8C9AFF';
  const m = /^var\((--[^,)]+)(?:,\s*(.+))?\)$/.exec(String(raw).trim()); // what stands after the comma may be a var() again
  if (!m) return raw;
  return css.getPropertyValue(m[1]).trim() || (m[2] ? resolveColor(css, m[2]) : '') || css.getPropertyValue('--accent').trim();
}

/** What the page draws with. */
export function penOf(el) {
  const css = getComputedStyle(el);
  const of = (...names) => names.map((n) => css.getPropertyValue(n).trim()).find(Boolean);
  return {
    css,
    theme: document.documentElement.dataset.theme || 'mordant',
    ink: of('--ground-ink', '--ink') || '#D4D1C6',
    soft: of('--ground-soft', '--ink-soft') || '#9698A4',
    rule: of('--rule') || '#2E303A',
    accent: of('--accent') || '#8C9AFF',
  };
}

/** How heavy a stroke is in a theme. small: where the lines stand close. */
export const strokeWeight = (theme, small = false) => ((theme === 'legenda' || theme === 'tacet' || theme === 'glossa')
  ? (small ? 1.15 : 1.35)
  : (theme === 'engine' ? (small ? 1.6 : 1.95) : (small ? 1.4 : 1.7)));

/** The length a full stroke stands for: nearly the longest sentences there are, between twenty and sixty-four words. */
export function refWordsOf(chapters) {
  const all = [];
  for (const s of chapters) for (const [, w] of s) all.push(w);
  all.sort((a, b) => a - b);
  const p95 = all.length ? all[Math.min(all.length - 1, Math.floor(all.length * 0.95))] : 28;
  return Math.max(20, Math.min(64, p95));
}

/** A chapter that is only planned: a dashed outline on the baseline. */
export function drawPlanned(g, { x, cw, baselineY, height, colour, width = 1 }) {
  const boxH = Math.min(46, Math.max(Math.min(24, height), height - 6));
  g.save();
  g.strokeStyle = colour;
  g.lineWidth = width;
  g.setLineDash([2, 4]);
  g.strokeRect(x + 0.5, baselineY - boxH + 0.5, Math.max(1, cw - 1), boxH - 1);
  g.restore();
}

/**
 * The sentences of one chapter, standing on the baseline. sents: [[at, words], ...]. With column { lh, every } it is one
 * column as wide as the chapter: lines lh apart, one for every so many sentences, the same for a whole row. Without it
 * there are as many columns as the width holds. sample: never past the baseline. Answers where each stroke lies.
 */
export function drawStrokes(g, pen, sents, { x, cw, rowTop, baselineY, baseLh, refWords, strokeH, isNow = false, isFocused = false, hit = -1, sample = false, column = null }) {
  const { theme, ink, accent, rule } = pen;
  const room = baselineY - rowTop;
  const perBase = Math.max(6, Math.floor(room / baseLh));
  const maxCols = column ? 1 : Math.max(1, Math.floor((cw + 4) / 14));
  const most = sample ? maxCols * Math.max(1, Math.floor(room / Math.max(1.4, strokeH + 0.5))) : Infinity;
  const count = column ? Math.ceil(sents.length / column.every - 1e-9) : Math.min(sents.length, most);
  const step = column ? column.every : sents.length / Math.max(1, count); // sentences to a stroke
  const cols = column ? 1 : Math.min(maxCols, Math.max(1, Math.ceil(count / perBase)));
  const per = column ? Math.max(1, count) : Math.max(perBase, Math.ceil(count / cols));
  const lh = column ? column.lh : count > perBase * maxCols ? Math.max(1.4, room / per) : baseLh;
  const colGap = cols > 1 ? 5 : 0;
  const subW = Math.max(sample ? 2 : 6, (cw - (cols - 1) * colGap) / cols);
  const topY = cols > 1 ? rowTop : baselineY - Math.min(per, Math.max(count, 4)) * lh;
  const rects = [];

  for (let i = 0; i < count; i++) {
    const j = Math.floor(i * step), after = Math.max(j + 1, Math.floor((i + 1) * step));
    const [at, words] = sents[j];
    const frac = Math.min(1, Math.max(0.06, Math.sqrt(words / refWords)));
    const cx = x + Math.floor(i / per) * (subW + colGap);
    const y = topY + (i % per) * lh;
    const sw = Math.max(2, frac * subW);
    const isHit = isFocused && hit >= j && hit < after;

    g.save();
    g.fillStyle = isHit || isNow ? accent : ink;
    g.globalAlpha = isHit ? 1 : isNow ? (isFocused ? 0.92 : 0.96) : (isFocused ? 0.84 : 0.62);

    if (theme === 'mordant' || theme === 'lucubration') {
      // Drypoint etched (Mordant) / lamplit warm pen (Lucubration): tapered rounded ends.
      const hDraw = isHit ? strokeH + 0.7 : strokeH;
      g.beginPath();
      g.roundRect(cx, y - (isHit ? 0.35 : 0), sw, hDraw, hDraw * 0.45);
      g.fill();
    } else if (theme === 'selvedge') {
      // Woven linen thread: fine weft thread with a crisp selvedge knot at the start edge.
      const hDraw = isHit ? strokeH + 0.6 : Math.max(1.2, strokeH - 0.2);
      g.fillRect(cx + 2, y, Math.max(1, sw - 2), hDraw);
      g.globalAlpha = Math.min(1, g.globalAlpha + 0.22);
      g.fillRect(cx, y - 0.25, 1.5, hDraw + 0.5);
    } else if (theme === 'tacet') {
      // Musical silence & sound: whisper-faint measure line across the full width, crisp sound bar on top.
      const hDraw = isHit ? strokeH + 0.7 : strokeH;
      const prevAlpha = g.globalAlpha;
      g.fillStyle = ink;
      g.globalAlpha = 0.09;
      g.fillRect(cx, y + hDraw * 0.35, subW, 0.75);
      g.fillStyle = isHit || isNow ? accent : ink;
      g.globalAlpha = prevAlpha;
      g.fillRect(cx, y - (isHit ? 0.35 : 0), sw, hDraw);
    } else if (theme === 'engine') {
      // Cut paper strips: crisp slightly thicker slip with a hairline underside cut shadow.
      const hDraw = isHit ? strokeH + 0.7 : strokeH;
      const prevAlpha = g.globalAlpha;
      g.fillRect(cx, y - (isHit ? 0.35 : 0), sw, hDraw);
      g.fillStyle = rule;
      g.globalAlpha = prevAlpha * 0.45;
      g.fillRect(cx + 0.5, y + hDraw, Math.max(1, sw - 0.5), 0.7);
    } else if (theme === 'glossa') {
      // Scholarly quill line: fine hairline tapering gently at the right end.
      const hDraw = isHit ? strokeH + 0.7 : strokeH;
      g.fillRect(cx, y - (isHit ? 0.35 : 0), Math.max(1.5, sw - 1.5), hDraw);
      if (sw > 4) {
        g.globalAlpha *= 0.65;
        g.fillRect(cx + sw - 1.5, y + 0.2, 1.5, Math.max(0.8, hDraw - 0.4));
      }
    } else if (theme === 'legenda' || theme === 'fairsheet') {
      // Codex pen (Legenda) / press proof hairline (Fair Sheet): crisp fine stroke with nib tick on focus.
      const hDraw = isHit ? strokeH + 0.8 : strokeH;
      g.fillRect(cx, y - (isHit ? 0.4 : 0), sw, hDraw);
      if (isHit) g.fillRect(cx - 4, y - 1, 2, hDraw + 2);
    } else {
      // Proof, Habitus, Zwischenraum: crisp pixel-sharp bar, exact match to draw-a.png.
      const hDraw = isHit ? strokeH + 0.8 : strokeH;
      g.fillRect(cx, y - (isHit ? 0.4 : 0), sw, hDraw);
      if (isHit) g.fillRect(cx - 5, y - 1, 2.5, hDraw + 2);
    }
    g.restore();

    rects.push({ j, at, x: cx, y, w: subW, h: lh });
  }
  return rects;
}

/** The mark of a remark, at the left of the sentence it stands by. marks: [{ n, at, colour }]. */
export function drawMarks(g, pen, marks, { n, sents, rects, x, back = 9, wide = 5 }) {
  for (const mk of marks) {
    if (Number(mk.n) !== Number(n)) continue;
    const sj = Math.max(0, sents.findLastIndex(([at]) => at <= mk.at));
    const sr = rects.findLast((r) => r.j <= sj) || rects[0];
    if (!sr) continue;
    g.save();
    g.fillStyle = resolveColor(pen.css, mk.colour);
    g.globalAlpha = 1;
    g.fillRect(x - back, sr.y - 2.5, wide, 7);
    g.restore();
  }
}
