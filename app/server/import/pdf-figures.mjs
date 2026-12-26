// The drawings and photographs of a PDF. Under a caption ("Figure 2: ...") there is a picture: what is drawn, and the words
// drawn into it, which name its parts and are no text to be read. It is shown as it was printed, and its words stay with it.
// Where text stands in it, as in a frame round a letter, or nothing says where it ends, everything stays as it was.

const CAPTION_RE = /^(?:figure|fig\.|figura|abbildung|abb\.|figuur|plate|chart|diagram|рис(?:унок|\.)|شكل|الشكل|图|圖|図)\s*(?:\p{Nd}|[ivxlc]+[.:]|[a-z][.\d])/iu;
export const isFigureCaption = (text) => CAPTION_RE.test(text);

const boxOf = (list) => ({ x0: Math.min(...list.map((b) => b.x0)), y0: Math.min(...list.map((b) => b.y0)), x1: Math.max(...list.map((b) => b.x1)), y1: Math.max(...list.map((b) => b.y1)) });
const lettersIn = (items) => items.reduce((n, it) => n + it.str.trim().length, 0);

/**
 * items: what is written on the page. o: { drawn, width, height, bandsOf, gutters, runsOf(items) -> lines of runs { x0, x1, y, height, items } }.
 * size: that of the text. rulesToo: also what is only ruled lines and grounds, once no table was found in it.
 * Each: { x0, y0, x1, y1, items, words }
 */
export function findFigures(items, o, { size, rulesToo = false, not = [] }) {
  const { drawn, width, height } = o, flat = items.filter((it) => !it.turned), found = [];
  const edge = (l) => l.at < height * 0.08 || l.at > height * 0.92;   // over and under every page
  const ruled = [...drawn.across.filter((l) => !edge(l)).map((l) => ({ x0: l.from, x1: l.to, y0: l.at, y1: l.at })), ...drawn.down.map((l) => ({ x0: l.at, x1: l.at, y0: l.from, y1: l.to })), ...drawn.grounds];
  const real = [...drawn.shapes, ...drawn.images], page = (b) => (b.x1 - b.x0) * (b.y1 - b.y0) > width * height * 0.85;
  const taken = (b) => not.some((t) => b.y1 >= t.y0 - size && b.y0 <= t.y1 + size && b.x1 > t.x0 && b.x0 < t.x1);
  const parts = [...real, ...ruled].filter((b) => !page(b) && !taken(b));
  if (!parts.length) return [];
  const bands = o.bandsOf(flat), gutters = o.gutters(bands), lines = o.runsOf(flat);
  const text = (r) => r.items.map((it) => it.str).join('').trim(), captions = lines.flatMap((l) => l.runs).filter((r) => isFigureCaption(text(r)));
  const prose = lines.flatMap((l) => l.runs).filter((r) => r.height > size * 0.85 && lettersIn(r.items) > 38);
  for (const c of captions) {
    const columns = [0, ...gutters, width], k = columns.findLastIndex((x) => x <= c.x0 + 2), alone = gutters.length && c.x1 <= (columns[k + 1] ?? width) + 2;
    const from = alone ? columns[k] : 0, to = alone ? columns[k + 1] : width, inside = (b) => (b.x0 + b.x1) / 2 > from && (b.x0 + b.x1) / 2 < to && b.x0 > from - 12 && b.x1 < to + 12;
    const walls = [...prose, ...captions].filter((r) => r.x1 > from && r.x0 < to);
    const between = (a, b) => walls.some((r) => r.y - r.height / 2 > a && r.y - r.height / 2 < b);
    const own = parts.filter(inside), top = c.y - c.height;
    // From the caption away: what is drawn close by, and what is close to that
    const grown = (up) => {
      let box = null;
      for (let more = true; more;) {
        more = false;
        for (const b of own) {
          if (box && b.x0 >= box.x0 && b.x1 <= box.x1 && b.y0 >= box.y0 && b.y1 <= box.y1) continue;
          const [near, far] = up ? [b.y1, box ? box.y0 : top] : [box ? box.y1 : c.y, b.y0];
          if (up ? b.y1 > top + 3 : b.y0 < c.y - 1) continue;
          if (far - near > (box ? 34 : 62) || between(near, far) || between(b.y0, b.y1)) continue;
          box = box ? boxOf([box, b]) : { ...b };
          more = true;
        }
      }
      return box;
    };
    const box = grown(true) || grown(false);
    if (!box || found.some((f) => f.x0 < box.x1 && f.x1 > box.x0 && f.y0 < box.y1 && f.y1 > box.y0)) continue;
    const held = (b) => b.x0 >= box.x0 - 1 && b.x1 <= box.x1 + 1 && b.y0 >= box.y0 - 1 && b.y1 <= box.y1 + 1;
    if (!(real.some(held) || (rulesToo && ruled.filter(held).length > 3)) || box.y1 - box.y0 < size || box.x1 - box.x0 < size * 2) continue;
    const labels = labelled(box, items, lines, { top, size, from, to, c, prose, captions });
    if (!labels) continue;
    const whole = labels.length ? boxOf([box, ...labels.map(placeOf)]) : box, room = 4;
    if (captions.some((r) => r.y > whole.y0 && r.y - r.height * 0.6 < whole.y1 && r.x1 > whole.x0 && r.x0 < whole.x1)) continue;
    found.push({ x0: Math.max(0, whole.x0 - room), y0: Math.max(0, whole.y0 - room), x1: Math.min(width, whole.x1 + room), y1: Math.min(height, whole.y1 + room), items: labels, words: inTurn(labels, o), figure: true, height: size });
  }
  return found;
}

/** Where a word stands; one that runs up the page, as beside an axis, stands over where it begins. */
const placeOf = (it) => (it.turned ? { x0: it.x - it.height, x1: it.x + it.height * 0.3, y0: it.y - it.width, y1: it.y } : { x0: it.x, x1: it.x1, y0: it.y - it.height * 0.8, y1: it.y + it.height * 0.2 });

/** The words drawn into a picture and close around it. null: what stands there is to be read. */
function labelled(start, items, lines, { top, size, from, to, c, prose, captions }) {
  // Text runs beside it: lines, however far apart and however wide their spaces, that begin under one another. Nobody knows what of it is a label
  const beside = (is) => {
    const own = lines.filter((l) => l.y > start.y0 - size && l.y < Math.max(top, start.y1)).map((l) => l.runs.filter((r) => r !== c && r.x1 > from && r.x0 < to && is(r))).filter((l) => l.length && l.reduce((n, r) => n + lettersIn(r.items), 0) > 11);
    return own.some(([a]) => own.filter(([b]) => Math.abs(a.x0 - b.x0) < 2).length > 1);
  };
  if (beside((r) => r.x0 > start.x1 - 2) || beside((r) => r.x1 < start.x0 + 2)) return null;
  const labels = new Set(), wide = (r) => prose.includes(r) || captions.includes(r);
  // The last line of a paragraph right over the picture is short, but no label
  const ends = new Set(lines.flatMap((l, i) => l.runs.filter((r) => i && lines.slice(Math.max(0, i - 3), i).some((a) => l.y - a.y < size * 1.6 && a.runs.some((x) => wide(x) && x.x0 < r.x1 && x.x1 > r.x0)))));
  const runs = [...lines.flatMap((l) => l.runs).filter((r) => r !== c), ...items.filter((it) => it.turned).map((it) => ({ items: [it], height: it.height }))].map((r) => ({ r, ...boxOf(r.items.map(placeOf)) }));
  let box = start;
  for (let more = true; more;) {
    more = false;
    for (const b of runs) {
      if (b.taken || (b.x0 + b.x1) / 2 < from || (b.x0 + b.x1) / 2 > to) continue;
      const mx = (b.x0 + b.x1) / 2, my = (b.y0 + b.y1) / 2, in_ = mx > start.x0 && mx < start.x1 && my > start.y0 && my < start.y1;
      if (!in_) {
        if (wide(b.r) || ends.has(b.r) || lettersIn(b.r.items) > 40) continue;
        const under = b.y0 >= start.y1 - size && b.y1 <= top + 2 && start.y1 < top, level = b.y1 > box.y0 && b.y0 < box.y1;
        const near = under ? b.x1 > box.x0 - 30 && b.x0 < box.x1 + 30 : level ? b.x0 < box.x1 + 14 && b.x1 > box.x0 - 14 : b.y1 > start.y0 - 9 && b.y1 <= box.y0 + size && b.x1 > box.x0 - 14 && b.x0 < box.x1 + 14;
        if (!near) continue;
      }
      b.taken = more = true;
      for (const it of b.r.items) labels.add(it);
      box = boxOf([box, b]);
    }
  }
  const all = [...labels], inside = runs.filter((b) => b.taken);
  // Sentences in a frame are to be read
  if (inside.some((b) => lettersIn(b.r.items) > 60) || inside.filter((b) => lettersIn(b.r.items) > 34).length > 2 || lettersIn(all) > 1500) return null;
  return all;
}

/** The words of a picture from its top, line by line; and those that run up the page after them. */
const inTurn = (labels, o) => [...o.runsOf(labels.filter((it) => !it.turned)).flatMap((l) => l.runs.map((r) => o.textOf(r.items).text)), ...labels.filter((it) => it.turned).map((it) => it.str.trim())].filter(Boolean).join(' · ');
