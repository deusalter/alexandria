// A whole work as one row of strokes, every row of a page to the same scale: All projects. The chapters stand as wide as
// they are long, so a novel is visibly long and an essay short. The sentences are the front page's (GET …/gait) and are
// asked for only as a row comes into view.
import { on } from '../js/bus.js';
import { drawMarks, drawPlanned, drawStrokes, penOf, refWordsOf, scaleOf, strokeWeight } from './strokes.js';

const LETTER_MODULE = './letter-card.js'; // fetched only when a row is drawn, as the front page does
const BESIDE = 12; // room at the left for a remark's mark beside the first chapter
const PLANNED = 1200; // how many words a chapter not yet written takes up
const FILLS = 6000; // from this many words on, the longest work fills the width; shorter ones do not spread over the page
const AT_ONCE = 4;
const SEEN = 24; // a whole work is never drawn narrower than this: a single sentence is a stroke, not a dot

const kept = new Map(); // work id -> { stamp, sentences: Map<n, [[at, words]]>, marks }
const WORDS_A_LINE = 14; // how long a sentence is taken to be before the sentences have come
// Between chapters. A work of very many gives up its gaps first: together they never take more than three tenths of the width.
const gapOf = (count, width) => Math.min(count > 24 ? 5 : count > 12 ? 8 : 12, count > 1 ? (0.3 * width) / (count - 1) : 12);
// The narrowest a chapter is drawn: less than two pixels only where there are more chapters than room.
const leastOf = (count, width) => Math.min(2, (width - gapOf(count, width) * (count - 1)) / (2 * count));
const unitsOf = (chapters) => chapters.reduce((sum, c) => sum + (c.words || PLANNED), 0);
const floorOf = (c, least) => (c.words ? least : least < 2 ? 1.5 * least : 5); // a planned chapter's is wider

/** Pixels to a word at which these chapters, none narrower than it may be, take up no more than `room`. */
function fitOf(chapters, room, least) {
  let k = room / unitsOf(chapters);
  for (;;) {
    let held = 0, free = 0;
    for (const c of chapters) {
      const units = c.words || PLANNED;
      if (units * k < floorOf(c, least)) held += floorOf(c, least);
      else free += units;
    }
    const next = free ? (room - held) / free : k;
    if (next >= k - 1e-9) return k;
    k = next;
  }
}
export const chapterName = (c, i) => `${i + 1} · ${c.title?.trim() || `Chapter ${i + 1}`}`;

/**
 * api: GET of the server. rows: [{ el, canvas, work }] (work as /api/studio/projects gives it). scroller: what scrolls.
 * Answers { draw, point, chapterAt, boxes, destroy }.
 */
export function bookRows({ api, rows, scroller }) {
  let dead = false, running = 0;
  const waiting = [], seen = new Set();
  const stampOf = (w) => `${w.lastEditedAt}:${w.words}:${w.chapterCount}`;
  const dataOf = (w) => { const had = kept.get(w.id); return had?.stamp === stampOf(w) ? had : null; };

  /** Pixels to a word: the longest work fills the width, and every other one is measured against it. */
  function scale(width) {
    let k = width / FILLS;
    for (const { work } of rows) {
      const chs = work.gatherings || [];
      if (!chs.length) continue;
      k = Math.min(k, fitOf(chs, width - gapOf(chs.length, width) * (chs.length - 1), leastOf(chs.length, width)));
    }
    return k;
  }

  function layout(work, k, width) {
    const chs = work.gatherings || [], gap = gapOf(chs.length, width);
    const least = Math.max(leastOf(chs.length, width), unitsOf(chs) * k < SEEN ? SEEN / chs.length : 0);
    let x = 0;
    return chs.map((c) => {
      const cw = Math.max(floorOf(c, least), c.words ? c.words * k : Math.min(48, PLANNED * k));
      const box = { chapter: c, x, cw, gap };
      x += cw + gap;
      return box;
    });
  }

  // A strip is as tall as what stands in it, up to what the page gives: a short work stays under its own title.
  function drawRow(row, k, width) {
    const { canvas, work } = row;
    const stage = canvas.parentElement;
    stage.style.height = '';
    const W = Math.floor(stage.clientWidth), most = Math.floor(stage.clientHeight);
    if (W <= 0 || most <= 0) return;
    const pen = penOf(stage), data = dataOf(work), chs = work.gatherings || [];
    const refWords = data ? refWordsOf([...data.sentences.values()]) : 28;
    const strokeH = strokeWeight(pen.theme, most < 100);
    const linesOf = (c) => (data ? data.sentences.get(Number(c.n))?.length || 0 : Math.ceil((c.words || 0) / WORDS_A_LINE));
    const scale = scaleOf(most - 13, Math.max(0, ...chs.map(linesOf)), most < 100 ? 2.8 : 3.5, strokeH);
    const tallest = Math.max(0, ...chs.map((c) => (c.words ? Math.max(4, Math.ceil(linesOf(c) / scale.every - 1e-9)) * scale.lh : 40)));
    const H = Math.min(most, Math.ceil(tallest) + 17); // 11 below the baseline, 6 above for a mark
    stage.style.height = `${H}px`;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.round((W + BESIDE) * dpr);
    canvas.height = Math.round(H * dpr);
    canvas.style.width = `${W + BESIDE}px`;
    canvas.style.height = `${H}px`;
    canvas.style.marginLeft = `${-BESIDE}px`;
    const g = canvas.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, BESIDE * dpr, 0);

    const baselineY = H - 11;
    row.boxes = layout(work, k, width);
    row.strokes = [];
    for (const [i, box] of row.boxes.entries()) {
      const { chapter, x, cw, gap } = box, n = Number(chapter.n);
      const isNow = n === Number(work.stoppedN), chosen = row.chosen === i;
      if (!chapter.words) drawPlanned(g, { x, cw, baselineY, height: Math.max(1, H - 14), colour: chosen ? pen.accent : pen.soft });
      const sents = data?.sentences.get(n) || [];
      if (sents.length) {
        const rects = drawStrokes(g, pen, sents, { x, cw, baselineY, ...scale, refWords, strokeH, isNow, isFocused: chosen });
        row.strokes[i] = rects;
        // Where the gaps are gone, the mark stands on the chapter's own first pixels.
        drawMarks(g, pen, data.marks, { n, sents, rects, x, back: gap < 3 ? 0 : Math.min(9, gap), wide: Math.max(2, Math.min(5, gap - 1)) });
      } else if (chapter.words) {
        // Still being counted: the chapter's length, on the baseline.
        g.fillStyle = isNow ? pen.accent : pen.rule;
        g.fillRect(x, baselineY - 1, cw, 1);
      }
      if (isNow || chosen) {
        g.fillStyle = pen.accent;
        g.fillRect(x, baselineY + 3, chosen ? cw : Math.min(cw, 14), 2);
      }
    }
    row.el.dataset.drawn = data ? 'strokes' : 'lengths';
  }

  let scaleNow = 0, widthNow = 0;
  const redraw = (row) => drawRow(row, scaleNow, widthNow);
  function draw() {
    if (dead) return;
    const width = Math.max(0, ...rows.map((r) => Math.floor(r.canvas.parentElement.clientWidth)));
    if (!width) return;
    widthNow = width;
    scaleNow = scale(width);
    for (const row of rows) redraw(row);
  }

  // The sentences are kept while the text is the same. A letter's remarks are asked for each time: they change without it.
  function next() {
    while (!dead && running < AT_ONCE && waiting.length) {
      const row = waiting.shift(), { work } = row, at = `/api/manuscripts/${encodeURIComponent(work.id)}`;
      const stamp = stampOf(work), had = dataOf(work), asked = (row.asked = (row.asked || 0) + 1);
      running++;
      Promise.all([had ? null : api(`${at}/gait`), api(`${at}/letters`).catch(() => null), import(LETTER_MODULE)]).then(([gait, letters, { marksOf }]) => {
        if (asked !== row.asked) return; // asked again meanwhile: the later answer counts
        const sentences = had?.sentences || new Map((gait?.chapters || []).map((c) => [Number(c.n), c.sentences || []]));
        kept.set(work.id, { stamp, sentences, marks: letters ? marksOf(letters.letters || []) : had?.marks || [] });
        if (!dead) redraw(row);
      }).catch(() => {}).finally(() => { running--; next(); });
    }
  }

  function come(row) {
    if (seen.has(row)) return;
    seen.add(row);
    waiting.push(row);
    next();
  }

  const off = on('elsewhere', ({ changes }) => {
    for (const row of seen) if (!changes || changes.some((c) => c.kind === 'letters' && c.id === row.work.id)) waiting.push(row);
    next();
  });

  const io = new IntersectionObserver((entries) => {
    for (const e of entries) {
      const row = e.isIntersecting && rows.find((r) => r.el === e.target);
      if (row) { come(row); io.unobserve(e.target); }
    }
  }, { root: scroller, rootMargin: '240px' });
  for (const row of rows) if (row.work.gatherings?.length) io.observe(row.el);

  /** The chapter under the pointer: { i, at } (at: where the sentence under it begins), or null. */
  function point(row, clientX, clientY) {
    const r = row.canvas.getBoundingClientRect(), px = clientX - r.left - BESIDE, py = clientY - r.top;
    const i = (row.boxes || []).findIndex((b) => px >= b.x - b.gap / 2 && px <= b.x + b.cw + b.gap / 2);
    if (i < 0) return null;
    const { chapter } = row.boxes[i];
    const sents = dataOf(row.work)?.sentences.get(Number(chapter.n)) || [];
    // The stroke at that height; above the chapter its first sentence, below it its last.
    const under = (row.strokes?.[i] || []).findLast((s) => s.y <= py) || row.strokes?.[i]?.[0];
    return { i, at: under ? under.at : sents[0]?.[0] || 0 };
  }

  return {
    draw,
    point,
    choose(row, i) { if (row.chosen === i) return; row.chosen = i; redraw(row); },
    destroy() { dead = true; off(); io.disconnect(); },
  };
}
