// yours.js — your notes are a written page in the middle of this field. The books are clouds of blue around it; what you
// write is set in ink, line by line, a paragraph for each folder and a dash for each note, as long as its title. Come
// nearer, and the dashes are the titles.
const HEADING = '"Tiny5", "Departure Mono", monospace';
const HAND = '"La Belle Aurore", "Redaction", cursive';

/* eye(): { x, y, z, w, h, home } what the window shows: the middle, pixels to a unit, its size, and z with all in view;
   clouds(): the books' places [{ x, y, r }], or null while they are still moving; sea(): what the window shows of the map with all in
   view { x, y, w, h }, x and y its middle; ink(): the palette; bring(points, free);
   lies(where, onMap): given once, where() is the page in the window now [x0, y0, x1, y1], or null: no other name is written over it; onMap() is
   where it lies among the books, and no way crosses it */
export const page = ({ eye, clouds, sea, ink, bring, lies, plot = () => null, foot = () => null }) => (notes) => {
  const { count, folders, x, y, r, seen, begun } = notes;
  const measure = document.createElement('canvas').getContext('2d'), long = new Float32Array(count);
  const X = new Float32Array(count), Y = new Float32Array(count), L = new Float32Array(count);
  let sheet = null, heads = [], drawnHeads = [], headBoxes = [], unit = 0, last = '', view = null, laid = 1, mid = null; // laid: pixels to a unit when the page was laid out; mid: where it stands when it is alone
  // The largest page that fits between the clouds, as near the middle as there is room for one. Without a cloud it is all there is.
  function room(all, z) {
    const reserved = plot?.();
    if (reserved) return { x: reserved.x, y: reserved.y, w: reserved.w, h: reserved.h };
    if (!all.length) { const v = eye(), h = Math.min(v.h * 0.74, 330 + Math.sqrt(count) * 16) / z; mid ||= { x: v.x, y: v.y }; return { ...mid, w: Math.min(h * 1.35, v.w * 0.86 / z), h }; }
    const { x: mx, y: my, w: across, h: down } = sea();
    let best = null; const want = Math.min(560, 290 + Math.sqrt(count) * 7) / z;
    for (let i = -10; i <= 10; i++) for (let j = -7; j <= 7; j++) for (const wide of [0.8, 1.05, 1.35, 1.7]) {
      const cx = mx + i / 20 * across, cy = my + j / 14 * down; let h = Math.min(want / Math.sqrt(wide), (across - 2 * Math.abs(cx - mx)) / wide, down - 2 * Math.abs(cy - my));
      for (const c of all) { const dx = Math.abs(c.x - cx), dy = Math.abs(c.y - cy), R = c.r + 22 / z; h = Math.min(h, Math.max((dx - R) * 2 / wide, (dy - R) * 2)); }
      const far = Math.hypot(i / 10, j / 7), good = h * h * wide * (1 - 0.35 * far); if (h > 0 && (!best || good > best.good)) best = { good, x: cx, y: cy, w: h * wide, h };
    }
    const least = 210 / z; if (!best) best = { x: mx, y: my, w: least, h: least };
    if (best.w * best.h < least * least) { const k = Math.sqrt(least * least / (best.w * best.h)); best.w *= k; best.h *= k; }
    return best;
  }
  // The name of a folder over its column, in at most two lines: disambiguated names put the parent smaller on the first line.
  // What does not fit in them ends in an ellipsis: no name runs into the next one, or out of the page.
  const wideAt = (text, px) => { measure.font = `${Math.round(px / 1.5)}px ${HEADING}`; return Math.ceil(measure.measureText(text).width) * 1.5 + 6; };
  function cut(text, px, room, more = false) {
    if (!more && wideAt(text, px) <= room) return text;
    const signs = [...new Intl.Segmenter().segment(text)].map((g) => g.segment);
    while (signs.length > 1 && wideAt(`${signs.join('').trimEnd()}…`, px) > room) signs.pop();
    return `${signs.join('').trimEnd()}…`;
  }
  function inLines(name, px, room, unnamed = false) {
    if (unnamed || !name) return [];
    const atSep = name.indexOf(' · ');
    if (atSep > 0) {
      const pre = `${name.slice(0, atSep).trim()} ·`, main = name.slice(atSep + 3).trim();
      return [{ text: cut(pre, px * 0.78, room), small: true }, { text: cut(main, px, room), small: false }];
    }
    // Keep single words whole: shrink slightly before truncating, and never split a word into orphan characters across lines.
    const words = name.split(/(?<=[\s/_–-])/).filter(Boolean);
    let fitPx = px;
    const minPx = Math.max(12, Math.floor(px * 0.72));
    while (fitPx > minPx && words.some((w) => wideAt(w.trim(), fitPx) > room)) fitPx -= 1;
    const fit = fitPx / px;
    if (words.length <= 1) {
      return [{ text: cut(name.trim(), fitPx, room), small: false, fit }];
    }
    const lines = ['']; let more = false;
    for (const w of words) {
      if (!lines.at(-1) || wideAt((lines.at(-1) + w).trim(), fitPx) <= room) lines[lines.length - 1] += w;
      else if (lines.length < 2) lines.push(w);
      else { more = true; break; }
    }
    return lines.map((l, i) => ({ text: cut(l.trim(), fitPx, room, more && i === lines.length - 1), small: false, fit }));
  }
  function lay(all, z) {
    laid = z; measure.font = `100px ${HAND}`; for (let k = 0; k < count; k++) long[k] = measure.measureText(notes.title(k)).width / 100 * 1.5;
    sheet = room(all, z); const gap = 20 / z, names = folders.map((f) => (f.unnamed ? '' : f.name)), across = (c) => (sheet.w - gap * (c - 1)) / c;
    let cols, px, head, wide, lines;
    const heading = (size) => { px = size; head = px * 1.08 / z; wide = across(cols); lines = folders.map((f) => inLines(f.name, px, wide * z, Boolean(f.unnamed))); };
    const set = (u, put) => {
      const tall = new Array(cols).fill(0);
      const lineStep = count <= 20 ? 2.15 : 1.9;
      for (const f of [...folders.keys()].sort((a, b) => folders[b].notes.length - folders[a].notes.length)) {
        const c = tall.indexOf(Math.min(...tall)), left = sheet.x - sheet.w / 2 + c * (wide + gap); let at = tall[c] + (tall[c] ? head * 0.55 : 0), run = 0;
        const block = put && { f, x: left, y: sheet.y - sheet.h / 2 + at + head / 2, px, lines: lines[f], top: at, w: wide }; if (put) heads.push(block);
        if (lines[f].length > 0) at += head * (1.12 + 0.88 * (lines[f].length - 1));
        for (const k of folders[f].notes) {
          const w = Math.min(wide, long[k] * u); if (run && run + w > wide) { run = 0; at += u * lineStep; }
          if (put) { X[k] = left + run + w / 2; Y[k] = sheet.y - sheet.h / 2 + at + u; L[k] = w; } run += w + u * (count <= 20 ? 1.55 : 1.25);
        }
        tall[c] = at + u * lineStep; if (put) block.h = tall[c] - block.top;
      }
      return Math.max(...tall);
    };
    // As many columns as let your notes be largest, but no more than the names have room for; and smaller names rather than a page that
    // is all names. Then the page is as tall as what is written on it, in the middle of its place.
    const most = Math.max(1, Math.min(count <= 4 ? 1 : count <= 20 ? 3 : 4, folders.length)); let best = null;
    const minColPx = eye().w >= 1600 ? 21 : 15;
    for (cols = 1; cols <= most; cols++) {
      if (cols > 1 && (across(cols) * z < 68 || names.filter((n) => n && wideAt(n, minColPx) > across(cols) * z).length > names.length / 4)) break;
      const large = eye().w >= 1600 ? 3 : 0;
      const preferred = (count <= 20 ? 27 : 25) + large;
      let startPx = names.every((n) => !n || wideAt(n, preferred) <= across(cols) * z) ? preferred : 22 + large;
      while (startPx > minColPx && names.filter((n) => n && wideAt(n, startPx) > across(cols) * z).length > names.length / 4) startPx -= 2;
      heading(startPx); while (px > 14 && set(1.2 / z) > sheet.h) heading(px - 2);
      let lo = 0.2 / z, hi = (count <= 20 ? 22 : all.length ? 11 : 15) / z; for (let t = 0; t < 22; t++) { const m = (lo + hi) / 2; if (set(m) <= sheet.h) lo = m; else hi = m; }
      const tall = set(lo); if (!best || lo > best.u * 1.02 || (lo > best.u * 0.98 && tall < best.tall)) best = { u: lo, cols, px, tall };
    }
    cols = best.cols; heading(best.px); unit = best.u; heads = []; sheet.h = best.tall; set(unit, true);
    if (all.length) return;
    // Alone, what is written stands in the middle, however short its lines are.
    const left = sheet.x - sheet.w / 2; let right = left; for (let k = 0; k < count; k++) right = Math.max(right, X[k] + L[k] / 2);
    for (const h of heads) for (const line of h.lines) right = Math.max(right, h.x + (line.pre ? wideAt(line.pre, line.prePx) + wideAt(line.main, h.px) : wideAt(line.text, line.fit ? h.px * line.fit : (line.small ? h.px * 0.78 : h.px))) / z);
    const dx = sheet.x - (left + right) / 2; sheet.w = right - left; for (let k = 0; k < count; k++) X[k] += dx; for (const h of heads) h.x += dx;
  }
  const at = (wx, wy) => [view.w / 2 + (wx - view.x) * view.z, view.h / 2 + (wy - view.y) * view.z];
  // the names of folders in your hand, on the same coarse grain as everything here
  const PAD = 15, paper = (v) => { const a = v.w / 2 + (sheet.x - sheet.w / 2 - v.x) * v.z - PAD, b = v.h / 2 + (sheet.y - sheet.h / 2 - v.y) * v.z - PAD; return [a, b, a + sheet.w * v.z + 2 * PAD, b + sheet.h * v.z + 2 * PAD]; };
  lies?.(() => sheet && paper(eye()), () => sheet && [sheet.x - sheet.w / 2 - PAD / laid, sheet.y - sheet.h / 2 - PAD / laid, sheet.x + sheet.w / 2 + PAD / laid, sheet.y + sheet.h / 2 + PAD / laid]);
  const plates = new Map(); Promise.all([HAND, HEADING].map(font => document.fonts?.load(`20px ${font}`))).then(() => { if (sheet) { plates.clear(); sheet = null; } });
  function plate(text, px, colour) {
    const key = text + px + colour; let c = plates.get(key); if (c) return c;
    const small = Math.round(px / 1.5); measure.font = `${small}px ${HEADING}`; c = document.createElement('canvas'); c.width = Math.ceil(measure.measureText(text).width) + 6; c.height = Math.ceil(small * 1.7);
    const p = c.getContext('2d', { willReadFrequently: true }); p.font = measure.font; p.fillStyle = colour; p.textBaseline = 'middle'; p.fillText(text, 2, c.height / 2);
    const d = p.getImageData(0, 0, c.width, c.height); for (let q = 3; q < d.data.length; q += 4) d.data[q] = d.data[q] > 105 ? 255 : 0; p.putImageData(d, 0, 0);
    if (plates.size > 60) plates.clear(); plates.set(key, c); return c;
  }
  return {
    get ink() { return ink().ink; }, get halo() { return ink().paper; }, get thread() { return ink().ink; }, titleSize: 21, world: true,
    font: (px) => `400 ${px}px ${HAND}`,
    near: (k, px, py) => Math.max(0, Math.abs(px - x[k]) - L[k] * view.z / 2) + Math.max(0, Math.abs(py - y[k]) - unit * view.z / 2),
    sizeOf: () => (view ? unit * view.z * 1.5 : 0),
    step(dt, wind, win) {
      const v = eye(), anew = !sheet || Math.abs(v.home / laid - 1) > 0.15, all = anew ? clouds() : null; // a page for this window
      if (all) { heads = []; lay(all, v.home); last = ''; } else if (!sheet) return false;
      const now = [v.x, v.y, v.z, v.w, v.h, ink().id].join(); if (now === last) return false; last = now; view = v;
      for (let k = 0; k < count; k++) { x[k] = v.w / 2 + (X[k] - v.x) * v.z; y[k] = v.h / 2 + (Y[k] - v.y) * v.z; r[k] = L[k] * v.z / 2; seen[k] = x[k] + r[k] > 0 && x[k] - r[k] < v.w && y[k] > -20 && y[k] < v.h + 20 ? 1 : 0; }
      return true;
    },
    under(pen) {
      if (!view) return; const [a, b] = at(sheet.x - sheet.w / 2, sheet.y - sheet.h / 2), pad = 15; pen.fillStyle = ink().paper;
      // looking back, the page is only as large as what is written on it
      if (begun.every((b) => b >= 1)) return void pen.fillRect(Math.round(a - pad), Math.round(b - pad), Math.round(sheet.w * view.z + 2 * pad), Math.round(sheet.h * view.z + 2 * pad));
      for (const h of heads) if (begun[h.f] > 0) pen.fillRect(Math.round(a + (h.x - sheet.x + sheet.w / 2) * view.z - pad), Math.round(b + h.top * view.z - pad), Math.round(h.w * view.z + 2 * pad), Math.round(h.h * view.z + 2 * pad));
    },
    dots(pen, shade) {
      if (!view) return; const u = unit * view.z, tall = Math.max(1, u * 0.62), read = u >= 7.5; pen.fillStyle = ink().ink; if (read) { pen.font = this.font(u * 1.5); pen.textBaseline = 'middle'; }
      const g = devicePixelRatio || 1, snap = (v) => Math.round(v * g) / g;
      for (let k = 0; k < count; k++) {
        if (!seen[k]) continue; pen.globalAlpha = shade(k);
        if (read) pen.fillText(notes.title(k), x[k] - r[k], y[k], 2 * r[k] + 1); else pen.fillRect(snap(x[k] - r[k]), snap(y[k] - tall / 2), Math.max(1.5, snap(2 * r[k])), Math.max(1 / g, snap(tall)));
      }
      pen.globalAlpha = 1;
    },
    others: () => headBoxes.slice(),
    drawn: () => drawnHeads.slice(),
    names(pen, shade) {
      drawnHeads = []; headBoxes = [];
      if (!view) return; pen.imageSmoothingEnabled = false;
      const fb = foot?.();
      const hitsFoot = (x0, y0, x1, y1) => fb && x0 < fb[2] && x1 > fb[0] && y0 < fb[3] && y1 > fb[1];
      for (const h of heads) {
        if (!h.lines.length) continue;
        // nearer, a name grows less than its column; in a window that has become smaller it shrinks with it
        const [a, b] = at(h.x, h.y), near = view.z / laid, px = Math.min(46, h.px * (near > 1 ? Math.pow(near, 0.7) : near)), k = 1.5;
        const keptLines = [];
        h.lines.forEach((line, i) => {
          const yLine = b + i * px * 1.06;
          if (line.pre) {
            const pPx = Math.max(6, Math.floor(px * 0.78)), mPx = Math.max(6, Math.floor(px));
            const c1 = plate(line.pre, pPx, ink().ink), c2 = plate(line.main, mPx, ink().ink);
            const x0 = Math.round(a - 3), y0 = Math.round(yLine - Math.max(c1.height, c2.height) * k / 2), x1 = x0 + (c1.width - 3 + c2.width) * k, y1 = y0 + Math.max(c1.height, c2.height) * k;
            if (hitsFoot(x0, y0, x1, y1)) return;
            pen.globalAlpha = shade(h.f) * 0.86; pen.drawImage(c1, x0, Math.round(yLine - c1.height * k / 2 + px * 0.04), c1.width * k, c1.height * k);
            pen.globalAlpha = shade(h.f); pen.drawImage(c2, Math.round(a - 3 + (c1.width - 3) * k), Math.round(yLine - c2.height * k / 2), c2.width * k, c2.height * k);
            headBoxes.push([x0, y0, x1, y1]); keptLines.push(`${line.pre} ${line.main}`);
          } else {
            const lPx = Math.max(6, Math.floor(line.fit ? px * line.fit : (line.small ? px * 0.78 : px)));
            const c = plate(line.text, lPx, ink().ink);
            const x0 = Math.round(a - 3), y0 = Math.round(yLine - c.height * k / 2);
            if (hitsFoot(x0, y0, x0 + c.width * k, y0 + c.height * k)) return;
            pen.globalAlpha = shade(h.f) * (line.small ? 0.86 : 1);
            pen.drawImage(c, x0, y0, c.width * k, c.height * k);
            headBoxes.push([x0, y0, x0 + c.width * k, y0 + c.height * k]); keptLines.push(line.text);
          }
        });
        if (keptLines.length) drawnHeads.push(keptLines.join('\n'));
      }
      pen.imageSmoothingEnabled = true; pen.globalAlpha = 1;
    },
    written: (k) => !!view && unit * view.z * 1.5 >= 11 && seen[k] > 0,
    bring(list, free, books) { bring(list.map((k) => [X[k], Y[k]]), free, books, unit); },
    view: () => null, giveBack() {}, moving: () => !!view && !sheet,
  };
};
