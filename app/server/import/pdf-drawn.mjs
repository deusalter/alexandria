// What is drawn on a page of a PDF besides its letters: the lines that are ruled, the grounds that are filled, and shapes.
// All of it as it stands on the page, from its left and from its top.

const THIN = 2.6;

/** Lines of one direction that lie on each other or go on from one another, as one. at: where they lie, from, to: how far they go. */
function joined(lines, gap = 1.6) {
  if (lines.length > 4000) return [];   // a drawing, and no table
  const out = [];
  for (const l of lines.sort((a, b) => a.at - b.at || a.from - b.from)) {
    const own = out.findLast((o) => Math.abs(o.at - l.at) <= 1.6 && l.from <= o.to + gap && l.to >= o.from - gap);
    if (own) { own.from = Math.min(own.from, l.from); own.to = Math.max(own.to, l.to); } else out.push({ ...l });
  }
  return out;
}

/** { across, down: the ruled lines [{ at, from, to }], grounds, shapes, images: boxes { x0, y0, x1, y1 } } */
export async function drawnOn(page, { OPS, Util }) {
  const { fnArray, argsArray } = await page.getOperatorList().catch(() => ({ fnArray: [], argsArray: [] }));
  const view = page.getViewport({ scale: 1 }), across = [], down = [], grounds = [], shapes = [], images = [], stack = [];
  const pictures = new Set([OPS.paintImageXObject, OPS.paintImageMaskXObject, OPS.paintInlineImageXObject]);
  const filling = new Set([OPS.fill, OPS.eoFill]), both = new Set([OPS.fillStroke, OPS.eoFillStroke, OPS.closeFillStroke, OPS.closeEOFillStroke]), stroking = new Set([OPS.stroke, OPS.closeStroke]);
  let m = view.transform, white = false;
  const boxOf = (points) => {
    const xs = points.map((p) => p[0]), ys = points.map((p) => p[1]);
    return { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
  };
  const at = (x, y) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
  const line = (a, b) => {
    if (Math.abs(a[1] - b[1]) < 0.6 && Math.abs(a[0] - b[0]) > 2) across.push({ at: (a[1] + b[1]) / 2, from: Math.min(a[0], b[0]), to: Math.max(a[0], b[0]) });
    else if (Math.abs(a[0] - b[0]) < 0.6 && Math.abs(a[1] - b[1]) > 2) down.push({ at: (a[0] + b[0]) / 2, from: Math.min(a[1], b[1]), to: Math.max(a[1], b[1]) });
    else if (Math.hypot(a[0] - b[0], a[1] - b[1]) > 2) shapes.push(boxOf([a, b]));
  };
  const draw = (points, curved, closed, fills, strokes) => {
    if (points.length < 2) return;
    const box = boxOf(points), wide = box.x1 - box.x0, high = box.y1 - box.y0;
    const straight = !curved && points.every((p, i) => !i || Math.abs(p[0] - points[i - 1][0]) < 0.6 || Math.abs(p[1] - points[i - 1][1]) < 0.6);
    if (!straight) { if (wide > 2 || high > 2) shapes.push(box); return; }
    if (fills && !strokes) {
      if (high <= THIN && wide > THIN) across.push({ at: (box.y0 + box.y1) / 2, from: box.x0, to: box.x1 });
      else if (wide <= THIN && high > THIN) down.push({ at: (box.x0 + box.x1) / 2, from: box.y0, to: box.y1 });
      else if (!white && wide > THIN) grounds.push(box);
      return;
    }
    if (fills && !white) grounds.push(box);
    points.forEach((p, i) => { if (i) line(points[i - 1], p); });
    if (closed) line(points.at(-1), points[0]);
  };
  fnArray.forEach((fn, i) => {
    const args = argsArray[i];
    if (fn === OPS.save) stack.push([m, white]);
    else if (fn === OPS.restore) [m, white] = stack.pop() || [m, white];
    else if (fn === OPS.transform) m = Util.transform(m, args);
    else if (fn === OPS.paintFormXObjectBegin) { stack.push([m, white]); if (args?.[0]) m = Util.transform(m, args[0]); }
    else if (fn === OPS.paintFormXObjectEnd) [m, white] = stack.pop() || [m, white];
    else if (fn === OPS.setFillRGBColor) white = /^#f[c-f]f[c-f]f[c-f]$/i.test(String(args?.[0]));
    else if (pictures.has(fn)) images.push(boxOf([at(0, 0), at(1, 0), at(0, 1), at(1, 1)]));
    else if (fn === OPS.constructPath) {
      const paint = args?.[0], path = args?.[1]?.[0], fills = filling.has(paint) || both.has(paint), strokes = stroking.has(paint) || both.has(paint);
      if (!path?.length || !(fills || strokes)) return;
      let points = [], curved = false;
      for (let k = 0; k < path.length;) {
        const op = path[k++];
        if (op === 0) { draw(points, curved, false, fills, strokes); points = [at(path[k++], path[k++])]; curved = false; }
        else if (op === 1) points.push(at(path[k++], path[k++]));
        else if (op === 2) { curved = true; points.push(at(path[k++], path[k++]), at(path[k++], path[k++]), at(path[k++], path[k++])); }
        else if (op === 3) { curved = true; points.push(at(path[k++], path[k++]), at(path[k++], path[k++])); }
        else if (op === 4) { draw(points, curved, true, fills, strokes); points = []; curved = false; }
        else break;
      }
      draw(points, curved, false, fills, strokes);
    }
  });
  return { across: joined(across), down: joined(down), grounds, shapes, images };
}
