// A whole work as one row of strokes, every row of a page to the same scale: All projects. The chapters stand as wide as
// they are long, so a novel is visibly long and an essay short. The sentences are the front page's (GET …/gait) and are
// asked for only as a row comes into view.
import { drawMarks, drawPlanned, drawStrokes, penOf, refWordsOf, scaleOf, strokeWeight } from './strokes.js';

const LETTER_MODULE = './letter-card.js'; // fetched only when a row is drawn, as the front page does
const BESIDE = 12; // room at the left for a remark's mark beside the first chapter
const PLANNED = 1200; // how many words a chapter not yet written takes up
const FILLS = 6000; // from this many words on, the longest work fills the width; shorter ones do not spread over the page
const AT_ONCE = 4;

const kept = new Map(); // work id -> { stamp, sentences: Map<n, [[at, words]]>, marks }
const gapOf = (count) => (count > 24 ? 5 : count > 12 ? 8 : 12);
const unitsOf = (chapters) => chapters.reduce((sum, c) => sum + (c.words || PLANNED), 0);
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
      k = Math.min(k, Math.max(0, width - gapOf(chs.length) * (chs.length - 1)) / unitsOf(chs));
    }
    return k;
  }

  function layout(work, k) {
    const chs = work.gatherings || [], gap = gapOf(chs.length);
    let x = 0;
    return chs.map((c) => {
      const cw = c.words ? Math.max(2, c.words * k) : Math.max(5, Math.min(48, PLANNED * k));
      const box = { chapter: c, x, cw, gap };
      x += cw + gap;
      return box;
    });
  }

  function drawRow(row, k) {
    const { canvas, work } = row;
    const stage = canvas.parentElement, W = Math.floor(stage.clientWidth), H = Math.floor(stage.clientHeight);
    if (W <= 0 || H <= 0) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.round((W + BESIDE) * dpr);
    canvas.height = Math.round(H * dpr);
    canvas.style.width = `${W + BESIDE}px`;
    canvas.style.height = `${H}px`;
    canvas.style.marginLeft = `${-BESIDE}px`;
    const g = canvas.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, BESIDE * dpr, 0);

    const pen = penOf(stage), data = dataOf(work), baselineY = H - 11;
    const refWords = data ? refWordsOf([...data.sentences.values()]) : 28;
    const strokeH = strokeWeight(pen.theme, H < 100);
    row.boxes = layout(work, k);
    row.strokes = [];
    const scale = scaleOf(baselineY - 2, Math.max(0, ...[...(data?.sentences.values() || [])].map((s) => s.length)), H < 100 ? 2.8 : 3.5, strokeH);
    for (const [i, box] of row.boxes.entries()) {
      const { chapter, x, cw, gap } = box, n = Number(chapter.n);
      const isNow = n === Number(work.stoppedN), chosen = row.chosen === i;
      if (!chapter.words) drawPlanned(g, { x, cw, baselineY, height: H - 14, colour: chosen ? pen.accent : pen.soft });
      const sents = data?.sentences.get(n) || [];
      if (sents.length) {
        const rects = drawStrokes(g, pen, sents, { x, cw, baselineY, ...scale, refWords, strokeH, isNow, isFocused: chosen });
        row.strokes[i] = rects;
        drawMarks(g, pen, data.marks, { n, sents, rects, x, back: Math.min(9, gap), wide: Math.min(5, gap - 1) });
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

  let scaleNow = 0;
  function draw() {
    if (dead) return;
    const width = Math.max(0, ...rows.map((r) => Math.floor(r.canvas.parentElement.clientWidth)));
    if (!width) return;
    scaleNow = scale(width);
    for (const row of rows) drawRow(row, scaleNow);
  }

  function next() {
    while (!dead && running < AT_ONCE && waiting.length) {
      const row = waiting.shift(), { work } = row, at = `/api/manuscripts/${encodeURIComponent(work.id)}`;
      const stamp = stampOf(work);
      running++;
      Promise.all([api(`${at}/gait`), api(`${at}/letters`).catch(() => null), import(LETTER_MODULE)]).then(([gait, letters, { marksOf }]) => {
        const sentences = new Map((gait?.chapters || []).map((c) => [Number(c.n), c.sentences || []]));
        kept.set(work.id, { stamp, sentences, marks: marksOf(letters?.letters || []) });
        if (!dead) drawRow(row, scaleNow);
      }).catch(() => {}).finally(() => { running--; next(); });
    }
  }

  function come(row) {
    if (seen.has(row)) return;
    seen.add(row);
    if (dataOf(row.work)) return;
    waiting.push(row);
    next();
  }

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
    choose(row, i) { if (row.chosen === i) return; row.chosen = i; drawRow(row, scaleNow); },
    destroy() { dead = true; io.disconnect(); },
  };
}
