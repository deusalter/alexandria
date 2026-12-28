// One clock for an archive. The foreground window takes it on focus. Only its pulses
// (at most ten seconds apart) and settled changes of view can advance it.
// A view names [from, to) in words from the start of a chapter, never the text.
// For a printed page give the fractions of pages in sight as pages.
import { randomUUID } from 'node:crypto';

const SECOND = 1000, GAP = 25 * SECOND, KEEP = 20 * SECOND;
const iso = ms => new Date(ms).toISOString();
const median = values => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];
const same = (a, b) => a && b && a.book === b.book && a.chapter === b.chapter && a.kind === b.kind;
const id = s => typeof s === 'string' && /^[a-zA-Z0-9_.:-]{1,200}$/.test(s);
const position = n => Number.isSafeInteger(n) && n >= 0;

function viewOf(v) {
  if (!v || !id(v.book) || !id(v.chapter) || !position(v.from) || !position(v.to) || v.to <= v.from) return null;
  const { book, chapter, from, to, kind = 'read', pages } = v;
  if (!['read', 'listen', 'aside'].includes(kind)) return null;
  const printed = Number.isFinite(pages) && pages > 0;
  return { book, chapter, from, to, kind, printed, pages: printed ? pages : (to - from) / 250 };
}

/** Day of the sitting, locally. Subtract calendar days, never four elapsed hours across a clock change. */
export function readingDay(time, boundary = 4) {
  const d = new Date(time);
  if (d.getHours() < boundary) d.setDate(d.getDate() - 1);
  return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map(x => String(x).padStart(2, '0')).join('-');
}

export function readingClock({ now = Date.now, save, history = [] }) {
  const paces = new Map();
  let owner, view, start, last, line, kept, savedAt, recent, expiredPending;
  function learn(v, words, seconds) {
    if (v.kind === 'aside' || !(seconds >= 2 && words >= 20) || words > seconds * 15 || words < seconds * .75) return;
    const key = v.kind + '/' + v.book, speeds = paces.get(key) || [];
    speeds.push(words * 60 / seconds);
    paces.set(key, speeds.slice(-15));
  }
  for (const row of history) learn(row, row.paceWords, row.paceSeconds);

  function begin(v, time, from = v?.from) {
    view = v;
    start = last = time;
    if (!v) return;
    const speeds = paces.get(v.kind + '/' + v.book) || [];
    const rate = median(speeds) || (v.kind === 'listen' ? 160 : 220);
    const slow = speeds.length ? Math.min(...speeds) : 65;
    const words = v.to - from;
    const usual = v.kind === 'aside' ? 120 : words * 60 / rate;
    // Even an unusually slow turn must not make a long absence plausible.
    const limit = v.kind === 'aside' ? usual : Math.min(1200, Math.max(30, 2 * words * 60 / slow + 15));
    view = { ...v, at: from, usual, limit };
    if (!line) {
      kept = null;
      savedAt = time;
      line = { id: randomUUID(), book: v.book, chapter: v.chapter, kind: v.kind, start: iso(time),
        from, to: from, seconds: 0, words: 0, pages: 0, printed: v.printed, paceWords: 0, paceSeconds: 0 };
    }
  }

  // A turn tells how much was actually read. Until then never charge more than
  // the likely time for this view. The extra allowance for a hard page is private.
  function measure(time, to, tentative = false) {
    const v = view, confirmed = to != null && v.kind !== 'aside';
    const elapsed = (time - start) / SECOND;
    const seconds = confirmed ? elapsed : Math.min(elapsed, v.usual, v.limit);
    if (seconds <= 0 || (tentative && v.kind !== 'aside' && elapsed < 4)) return null;
    const words = v.kind === 'aside' ? 0 : confirmed ? to - v.at : Math.round((v.to - v.at) * seconds / v.usual);
    if (confirmed ? words <= 0 || words * 60 > seconds * 900 : seconds < Math.min(4, v.usual)) return null;
    return { ...line, end: iso(start + seconds * SECOND), to: v.at + words,
      seconds: line.seconds + seconds, words: line.words + words,
      pages: line.pages + words / (v.to - v.from) * v.pages,
      paceWords: line.paceWords + (confirmed ? words : 0), paceSeconds: line.paceSeconds + (confirmed ? seconds : 0) };
  }

  function write(row, time) {
    if (row?.end && (kept?.end !== row.end || kept.words !== row.words || kept.paceWords !== row.paceWords)) {
      save(row);
      kept = row;
      savedAt = time;
    }
  }

  function finish(time, to, next, jumping = false) {
    const row = measure(time, to, jumping);
    if (row && to != null) learn(view, row.words - line.words, row.seconds - line.seconds);
    if (row && same(view, next) && next.from === row.to && next.printed === view.printed) {
      line = row;
      expiredPending = null;
      if (time - savedAt >= KEEP) write(row, time);
    } else {
      // A later turn may disprove a checkpoint, even the very first one.
      // Roll back to the last confirmed turn, or withdraw just our own estimate.
      const prior = line;
      if (!row && !line.end && kept) save(kept, true);
      else write(row || line, time);
      if (view.kind !== 'aside') recent = row ? { ...view, resume: row.to } : null;
      expiredPending = to == null && !jumping ? { start, view, prior, row: row || null, kept } : null;
      line = null;
    }
    view = null;
  }

  function rewindIdle(time, idleSeconds) {
    const cutoff = Math.min(time, time - idleSeconds * SECOND);
    if (view) {
      finish(Math.max(start, cutoff));
      expiredPending = null;
      return;
    }
    if (!expiredPending) return;
    const snap = expiredPending;
    expiredPending = null;
    const at = Math.max(snap.start, cutoff);
    // Re-evaluate the just-expired unconfirmed view at the last sign of activity.
    view = snap.view; start = snap.start; line = snap.prior; kept = snap.kept;
    const row = measure(at);
    if (!row && !line.end && kept) save(kept, true);
    else if (!snap.row || !row || row.seconds < snap.row.seconds) write(row || line, at);
    if (view.kind !== 'aside') recent = row ? { ...view, resume: row.to } : null;
    view = null; line = null;
  }

  // focus or move supplies a view. A jump (contents, find, scrub) is explicit.
  // At a known chapter end send end, then focus on the new chapter.
  // blur includes hide, lock, suspend and leaving the book. An idle blur carries
  // seconds since the last sign of reading so unattended time is not counted.
  // A missing pulse cuts off at the last observation, even if the OS never sent a suspend.
  function observe(window, event, input, idle) {
    if (event !== 'focus' && window !== owner) return;
    const time = now(), next = ['focus', 'move', 'jump'].includes(event) ? viewOf(input) : null;
    const idleSeconds = event === 'blur' && Number.isFinite(idle) && idle > 0 ? idle : 0;
    if (idleSeconds > 0) {
      rewindIdle(time, idleSeconds);
      owner = null;
      return;
    }
    if (event !== 'pulse') expiredPending = null;
    if (view && (time - last > GAP || time < last)) {
      const old = view, left = old.usual - (last - start) / SECOND;
      finish(last);
      if (event === 'pulse') {
        const from = old.kind === 'aside' ? old.at : recent?.resume ?? old.at;
        if (from < old.to && (old.kind !== 'aside' || left > 0)) {
          begin(old, time, from);
          if (old.kind === 'aside') view.limit = view.usual = left;
        }
        return;
      }
    }
    if (view) {
      last = time;
      const unchanged = same(view, next) && view.from === next.from && next.to > view.at;
      if (unchanged && view.to !== next.to && event !== 'jump') {
        // Resizing with the same first word changes the budget, not the start.
        const since = start;
        if (view.kind !== 'aside') begin(next, time, view.at);
        start = since;
      }
      if (event === 'pulse' || (unchanged && event !== 'jump')) {
        owner = window;
        if ((time - start) / SECOND > view.limit) finish(time);
        else if (time - savedAt >= KEEP) write(measure(time), time);
        return;
      }
      const expired = (time - start) / SECOND > view.limit;
      const forward = !expired && event === 'move' && same(view, next) && next.from > view.at && next.from <= view.to;
      const end = event === 'end' && !expired;
      const jump = event === 'jump' || (event === 'move' && same(view, next) && !forward);
      finish(time, forward ? next.from : end ? view.to : undefined, forward ? next : null, jump);
    }
    if (event === 'pulse') return;
    owner = event === 'blur' || event === 'end' ? null : window;
    if (!next || !owner) return;
    const resume = event !== 'jump' && same(recent, next) && recent.from === next.from && recent.to === next.to;
    const at = resume ? recent.resume : next.from;
    if (at < next.to) { begin(next, time, at); if (next.kind !== 'aside') recent = null; }
  }
  observe.current = () => {
    if (!view || !owner || !line) return null;
    const time = now();
    if (time - last > GAP || time < last) return null;
    const extra = Math.max(0, Math.min((time - start) / SECOND, view.usual, view.limit));
    return { book: view.book, chapter: view.chapter, kind: view.kind, start: line.start, seconds: line.seconds + extra };
  };
  return observe;
}

/** The union is progress. Time and words (including rereading) belong to the sittings. */
export function wordsCovered(rows) {
  const ends = new Map();
  let total = 0;
  for (const r of [...rows].sort((a, b) => a.from - b.from)) {
    const key = r.book + '/' + r.chapter, start = Math.max(ends.get(key) || 0, r.from);
    if (r.to > start) { total += r.to - start; ends.set(key, r.to); }
  }
  return total;
}
