// Facing pages: a chapter begins on the very next page, left or right, as in a printed book.
//
// Every chapter keeps its own page, margins and column. One that begins on a right page has an empty column before its
// first words (the lead). An opening of two chapters is then both of them laid on each other, each cut to its half.
// Which side a chapter begins on follows from the pages of all before it: they are counted as the pages really fall,
// those on the page as they are set and the others one at a time, out of sight, while nobody is doing anything.
const KEEP = 'ax.sides.';

export function makeFacing(c) {
  const { o, pages, order, scroller } = c;
  const book = `${KEEP}${o.book?.id || order[0]}.${order.length}`;
  let sig = '', cols = new Map(), mate = null, walking = false, later = 0, writing = 0, gone = false;

  // ---- which side ----
  const paired = () => c.type().turned && Boolean(c.geo()?.spread) && !o.scan && order.length > 1;
  function current() {
    const g = c.geo(), next = g ? [document.documentElement.dataset.theme, g.letters, g.measure, g.line, g.pageH, g.fold, c.type().edge].join('|') : '';
    if (next === sig) return cols;
    sig = next; cols = new Map();
    try { const row = JSON.parse(localStorage.getItem(book) || 'null'); if (row?.sig === sig) cols = new Map(row.cols); } catch { /* counted again */ }
    return cols;
  }
  function keep(id, n) {
    if (current().get(id) === n) return;
    cols.set(id, n); o.onMeasured?.(id, n);
    clearTimeout(writing); writing = setTimeout(() => { try { localStorage.setItem(book, JSON.stringify({ sig, cols: [...cols] })); } catch { /* only a cache */ } }, 400);
  }
  // Counted here, or kept with the page numbers from before: what was counted once is not counted a second time.
  const have = (id) => cols.get(id) ?? o.counted?.(id) ?? null;
  /** 0 for a left page, 1 for a right one; null while a chapter before it has not been counted. */
  function side(id) {
    current(); let sum = 0;
    for (const other of order) { if (other === id) return sum & 1; const n = have(other); if (n === null) return null; sum += n; }
    return null;
  }
  // The lead is the chapter's, whichever piece of a long one is on the page: every count and page number asks this.
  const leadOn = (P) => (P?.lead && paired() ? 1 : 0);
  const complete = (P) => !P._chunked || Boolean(P._chunksComplete);
  const words = (P) => Math.max(1, (P.sheets || 1) - (P.tail || 0));
  // Not yet known, because a chapter before it is not counted: it stays as it stands, so that no page moves under you.
  const begin = (P) => { P.lead = paired() ? side(P.id) ?? P.lead ?? 0 : 0; };
  // Before a chapter's pages are counted: the empty column is there or it is not.
  function lay(P) {
    let el = P.col.querySelector(':scope > .lead');
    P.laid = leadOn(P);
    const need = Boolean(P.laid) && !(P._chunked && P._domStart > 0);   // the column itself stands before the first piece only
    if (need && P.col.firstElementChild !== el) { el ||= Object.assign(document.createElement('div'), { className: 'lead' }); P.col.prepend(el); }
    else if (!need) el?.remove();
  }
  const counted = (P) => { if (paired() && complete(P) && P.wordPages) keep(P.id, P.wordPages); };

  // ---- the other chapter of an opening ----
  /** What shares the opening of sheet `s` of `P`: the chapter before it on the left, or the one after it on the right. */
  function want(P, s) {
    if (!P || !paired()) return null;
    const lead = leadOn(P), i = order.indexOf(P.id), left = c.rtl(P) ? 'right' : 'left', right = left === 'left' ? 'right' : 'left';
    if (lead && s === 0 && i > 0) return { id: order[i - 1], before: true, half: left };
    if (!complete(P)) return null;
    const n = lead + (P.wordPages || 0);
    return n % 2 === 1 && s === (n - 1) / 2 && i < order.length - 1 ? { id: order[i + 1], before: false, half: right } : null;
  }
  const ready = (id) => { const Q = pages.get(id); return Q?.page ? Q : null; };
  const sheetIn = (Q, w) => (w.before ? words(Q) - 1 : 0);
  const recount = (Q) => { Q.sheets = c.count(Q); };

  // Sets the neighbour on the page, out of sight until its opening is the one shown.
  function mount(w) {
    const Q = ready(w.id); if (!Q || Q === c.active()) return null;
    const fresh = !Q.page.isConnected;
    if (fresh) Q.lead = w.before ? side(Q.id) ?? 0 : 1;
    else if (!w.before && !Q.lead) Q.lead = 1;
    else if (!(w.before && (Q.lead + Q.wordPages) % 2 === 0) && Q.laid === Q.lead) return Q;
    if (fresh) {
      Q.page.classList.add('partner', 'off');
      const A = c.active();
      if (A?.page?.isConnected) A.page.after(Q.page); else scroller.append(Q.page);
      c.dress(Q);
    }
    const set = () => {
      c.relead(Q);
      // A long chapter seen from its far end has to be there whole: its last page is the one that shows.
      if (w.before && Q._chunked) { if (complete(Q)) c.loadChunk(Q, Q._chunks.length - 1, { atEnd: 'words' }); else c.whole(Q); }
      recount(Q);
    };
    set();
    if (w.before && (Q.lead + Q.wordPages) % 2 === 0) { Q.lead ^= 1; set(); }
    return Q;
  }
  function dressOff(Q) {
    Q.page.classList.add('partner', 'off'); Q.page.classList.remove('shares'); delete Q.page.dataset.half;
    const A = c.active();
    if (A?.page?.isConnected && Q !== A && Q.page.isConnected && (Q.page.compareDocumentPosition(A.page) & Node.DOCUMENT_POSITION_FOLLOWING)) {
      A.page.after(Q.page);
    }
  }
  function show(Q, w) {
    const s = sheetIn(Q, w), P = c.active(), other = w.half === 'left' ? 'right' : 'left';
    mate = { P: Q, before: w.before, half: w.half };
    Q.mateSheet = s; Q.mateLeft = c.to(Q, s); Q.col.scrollLeft = Q.mateLeft;
    Q.page.classList.add('partner'); Q.page.classList.remove('off'); Q.page.dataset.half = w.half;
    P.page.classList.add('shares'); P.page.dataset.half = other;
    c.settle(Q);
  }
  function hide() {
    if (!mate) return;
    if (mate.P !== c.active() && mate.P.page?.isConnected) dressOff(mate.P);
    mate = null; c.active()?.page?.classList.remove('shares'); delete c.active()?.page?.dataset.half;
  }
  // The two beside the chapter you read are set before they are turned to, so that the leaf has them.
  function near() {
    cancelLater();
    later = setTimeout(() => {
      later = 0; const P = c.active(); if (gone || c.dead() || !P || !paired()) return;
      if (c.busy()) { near(); return; }
      const s = c.sheet(), i = order.indexOf(P.id);
      for (const at of [s - 1, s + 1]) { const w = at >= 0 && at < words(P) && want(P, at); if (w && ready(w.id) && !ready(w.id).page.isConnected) { const Q = mount(w); if (Q) { dressOff(Q); Q.mateLeft = c.to(Q, sheetIn(Q, w)); Q.col.scrollLeft = Q.mateLeft; c.settle(Q); } } }
      for (const [id, Q] of pages) if (Q.page?.isConnected && Q !== P && Math.abs(order.indexOf(id) - i) > 1) { Q.page.remove(); }
    }, 420);
  }
  const cancelLater = () => { clearTimeout(later); later = 0; };
  function sync() {
    const P = c.active(); if (!P?.page?.isConnected) return;
    const w = want(P, c.sheet());
    if (mate && (!w || mate.P.id !== w.id)) hide();
    if (w) {
      if (!ready(w.id)) { c.open(w.id).then(() => { if (!gone && !c.dead() && c.active() === P) c.settle(P); }).catch(() => {}); return; }
      const Q = mount(w); if (Q) show(Q, w);
    } else { P.page.classList.remove('shares'); delete P.page.dataset.half; }
    if (paired()) near();
  }
  /** The chapter about to be read is the only one that keeps the page to itself. */
  function clear(P) {
    cancelLater(); mate = null;
    for (const Q of pages.values()) if (Q.page) { Q.page.classList.remove('partner', 'off', 'shares'); delete Q.page.dataset.half; }
    if (P?.page) P.page.classList.remove('partner', 'off');
  }

  // ---- turning and touching ----
  const wants = (d) => { const w = want(c.active(), c.sheet()); return Boolean(w) && (d > 0) !== w.before; };
  function take() {
    if (!mate) return;
    const Q = mate.P, P = c.active(), at = c.sheet();
    P.mateSheet = at; P.mateLeft = c.to(P, at);
    mate = { P, before: !mate.before, half: mate.half === 'left' ? 'right' : 'left' };
    P.page.classList.add('partner'); Q.page.classList.remove('partner', 'off');
    // Keep the active chapter first in DOM order so queries for the open spread never hit a partner or hidden .partner.off first.
    for (const R of pages.values()) {
      if (R !== Q && R.page?.isConnected && (R.page.compareDocumentPosition(Q.page) & Node.DOCUMENT_POSITION_FOLLOWING)) {
        Q.page.after(R.page);
        if (R === P) P.col.scrollLeft = P.mateLeft;
      }
    }
    c.become(Q, Q.mateSheet);
  }
  /** A turn that goes on into the other chapter of this opening: it becomes the one read, and nothing moves. */
  async function cross(d) {
    const P = c.active(), w = want(P, c.sheet()); if (!w || (d > 0) === w.before) return;
    if (!ready(w.id)) await c.open(w.id);
    if (c.active() !== P) return;
    const Q = mount(w); if (!Q) return; show(Q, w); take();
  }
  const owns = (el) => Boolean(mate?.P.page.contains(el));
  // A turn into a chapter that does not share: it begins as it does after this one.
  function beside(P, Q, d) {
    if (!paired() || Q.page.isConnected) return;
    current(); const n = have(Q.id);
    if (d > 0 && complete(P)) Q.lead = (leadOn(P) + P.wordPages) & 1;
    else if (d < 0 && n != null) Q.lead = (leadOn(P) - n) & 1;
    c.relead(Q);
  }
  const reading = (id) => c.active()?.id === id && c.active().page.isConnected;
  /** Before a chapter is brought: the side is the one that reading from the front would give, as far as it is known by now.
      Asked before it is opened, because an opened chapter is on the page already. Within the one you read, nothing is asked. */
  async function before(id) { if (paired() && !reading(id) && side(id) === null) await count(order.indexOf(id), performance.now() + 700); }
  async function arrive(P) {
    if (!paired()) { P.lead = 0; c.relead(P); return; }
    if (reading(P.id)) return;
    const s = side(P.id); if (s !== null && !P.page.isConnected) P.lead = s;
    c.relead(P);
    // From another chapter, the two beside this one are fetched first, so that an opening comes whole.
    const i = order.indexOf(P.id);
    if (c.active()) await Promise.all([order[i - 1], order[i + 1]].filter((id) => id && !pages.has(id)).map((id) => c.open(id).catch(() => {})));
  }

  // ---- counting out of sight ----
  async function measure(id) {
    if (c.measureChapter) {
      const n = await c.measureChapter(id);
      if (gone || c.dead() || !paired() || !Number.isInteger(n) || n < 1) return false;
      keep(id, n);
      return true;
    }
    const make = await c.measurePage(id); if (gone || c.dead() || !paired()) return false;
    const P = make(); P.page.inert = true; P.page.style.cssText += ';position:fixed;left:0;top:0;width:100%;height:100%;visibility:hidden';
    P.page.classList.add('measured'); delete P.page.dataset.text; scroller.append(P.page);   // not a chapter on the page, to anybody who looks for one
    try { P.page.remove(); c.dress(P); scroller.append(P.page); await c.setInSlices(P); c.dress(P); afresh(P); c.count(P); } finally { P.page.remove(); c.free(P); }
    return true;
  }
  // The browser keeps breaks it made while the lines were being set; laid out anew, as a chapter is when it is opened, they fall where they really fall.
  function afresh(P) { P.col.style.display = 'none'; void P.col.offsetHeight; P.col.style.display = ''; }
  async function count(end, until) {
    current(); const at = sig;
    for (const id of order.slice(0, Math.max(0, end))) {
      if (have(id) !== null) continue;
      if (performance.now() > until || at !== sig) return;
      try { if (!await measure(id)) return; } catch { return; }
    }
  }
  async function walk() {
    if (o.counted) return;
    if (walking || gone || !paired()) return;
    walking = true;
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    try {
      await wait(1200); await document.fonts.ready;
      current(); const at = sig;
      for (const [id, n] of cols) o.onMeasured?.(id, n);   // what was counted before is told again
      for (const id of order) {
        if (have(id) !== null) continue;
        while (!gone && !c.dead() && c.busy()) await wait(500);
        if (gone || c.dead() || !paired() || (current(), sig !== at)) break;
        if (!await measure(id)) break;
        await wait(40);
      }
    } catch { /* counted another time */ } finally { walking = false; }
  }

  // ---- what stands around the pages, and the leaf ----
  function mateFor(P, s) {
    const w = want(P, s), Q = w && ready(w.id);
    return Q && Q !== P && Q.page.isConnected ? { col: Q.col, left: c.to(Q, sheetIn(Q, w)), half: w.half } : null;
  }
  const other = (P, s) => { const w = want(P, s), Q = w && ready(w.id); return Q && Q !== P && Q.sheets ? { Q, s: sheetIn(Q, w), half: w.half } : null; };
  function pair(fn, P, s, spread, rtl) {
    const a = fn(P, s, spread, rtl), m = spread && other(P, s); if (!m) return a;
    const b = fn(m.Q, m.s, spread, rtl);
    return m.half === 'left' ? [b[0], a[1]] : [a[0], b[1]];
  }
  function folios(fn, P, s, spread, rtl) {
    const a = fn(P, s, spread, rtl), m = spread && other(P, s); if (!m) return a;
    const b = fn(m.Q, m.s, spread, rtl), h = m.half, all = { ...a, [h + 'Num']: b[h + 'Num'], [h + 'Of']: b[h + 'Of'], [h + 'Ch']: b[h + 'Ch'] };
    if (all.leftNum && all.rightNum) { const of = a.rightOf || a.leftOf || b.rightOf || b.leftOf; all.leftOf = ''; all.rightOf = of; }
    return all;
  }

  return {
    begin, lay, counted, leadOn, sync, clear, wants, cross, owns, take, beside, before, arrive, walk, mateFor, pair, folios,
    shows: (P) => mate?.P === P, get mate() { return mate?.P || null; },
    again() { cancelLater(); mate = null; for (const P of pages.values()) if (P.page) begin(P); },
    destroy() { gone = true; cancelLater(); clearTimeout(writing); },
  };
}
