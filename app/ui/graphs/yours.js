/* Your own notes in a graph. A drawing lays out the books by itself, as if the notes were not there, and gives your notes
   a place of their own: nothing of yours is ever drawn as one more book. What is the same in every drawing is here: which
   nodes are yours, the sheet they are drawn on, finding one under the pointer, what stands out and what recedes, the
   threads from a note to what it is tied to, and one behaviour with the books towards the app (hosted.js).

     const mine = yours(window.ALEXANDRIA);
     const A = mine.archive;              the archive without your notes: lay this out
     mine.place(painter, { after, sched })  once the books have their places; after: the canvas yours lies on
     Object.assign(window.graph, mine.through(came.door))   looking back (came.js), with your notes
     app = mine.join({ ... })             instead of hosted({ ... }), with the books' own numbers
     mine.pressed(x, y), mine.opened(x, y)  first thing in a click: true when it was on a note of yours
     mine.held                            something is chosen, a book or a note: pressing beside it lets it go
     mine.frame(dt, wind), mine.busy()    last thing in a frame; and whether something of yours still moves

   A painter is what makes the place this drawing's own. It is given { count, folders, weight, x, y, r, seen, begun } (begun: how
   much of each folder's place there is by now, 0–1, when somebody looks back) and has:
     step(dt, wind, size)   writes where each note is in the window (x, y), its size (r) and how much of it is seen (0–1);
                            true while something moves
     under(pen, dim)        the ground your notes stand on
     dots(pen, shade)       the notes; shade(k) is 1, or less when others stand out
     names(pen, shade)      the folders' names; shade(f) as above
     others()               optional: the boxes [left, top, right, bottom] of the names that stand there already, the folders'
                            among them: no title of a note is written over them
     bring(list, free, books, also)   turns or moves so that these notes, and these books of theirs, can be seen in the rectangle
                            free; also: all the notes that stand out with them; world: the notes lie in the books' own world (otherwise all of that is brought into view,
                            and the page has face(books, free): the same, turned or moved until these are in the rectangle)
     view(), giveBack(v)    where that is, and back to it
     near(k, x, y)          how far a point is from note k, where a note is not round
     written(k)             note k is its own name, large enough to be read: it is not written again
     font(px), ink, halo, thread   how you write here */
import { hosted } from './hosted.js';
import { createCame } from './came.js';

const THREADS = 48; // the strongest; the card says how many there are
const TITLES = 7;
const ease = (value, goal, dt, seconds) => {
  const next = value + (goal - value) * (1 - Math.exp(-dt / seconds));
  return Math.abs(next - goal) < 0.004 ? goal : next;
};

/** The graph without the folders and the notes in them, and where everything went. */
export function split(whole) {
  const own = whole.clusters.map(c => c.kind === 'folder');
  if (!own.includes(true)) return null;
  const cluster = [],
    clusters = [],
    folders = [];
  whole.clusters.forEach((c, i) => {
    if (own[i]) return folders.push({ name: c.name, id: c.id, notes: [], at: i, quiet: Boolean(c.quiet), unnamed: Boolean(c.unnamed) });
    cluster[i] = clusters.length;
    clusters.push({ ...c, index: clusters.length });
  });
  const folderAt = new Map(folders.map((f, k) => [f.at, k]));
  const nodes = [],
    bookOf = new Int32Array(whole.nodes.length).fill(-1),
    noteOf = new Int32Array(whole.nodes.length).fill(-1),
    wholeOfBook = [],
    wholeOfNote = [];
  whole.nodes.forEach((n, i) => {
    if (own[n.cluster]) {
      noteOf[i] = wholeOfNote.length;
      folders[folderAt.get(n.cluster)].notes.push(wholeOfNote.length);
      wholeOfNote.push(i);
    } else {
      bookOf[i] = nodes.length;
      wholeOfBook.push(i);
      nodes.push({ ...n, cluster: cluster[n.cluster] });
    }
  });
  const edges = [],
    edgeOf = new Int32Array(whole.edges.length).fill(-1),
    wholeOfEdge = [];
  whole.edges.forEach((e, k) => {
    if (bookOf[e.source] < 0 || bookOf[e.target] < 0) return;
    edgeOf[k] = edges.length;
    wholeOfEdge.push(k);
    edges.push({ ...e, source: bookOf[e.source], target: bookOf[e.target] });
  });
  return { whole, books: { ...whole, nodes, edges, clusters }, folders, bookOf, noteOf, wholeOfBook, wholeOfNote, edgeOf, wholeOfEdge };
}

export function yours(archive) {
  if (!archive || typeof archive.makeGraph !== 'function') {
    return {
      archive: null,
      get count() { return 0; },
      get whole() { return null; },
      place() {},
      get held() { return false; },
      busy: () => false,
      frame() {},
      pick: () => -1,
      hit: () => null,
      pressed: () => false,
      inspect: () => false,
      opened: () => false,
      through: door => door,
      join: () => null,
      direct: (list, runInner, opts) => (typeof runInner === 'function' ? runInner(list, opts) : { ok: false, applied: 0, refused: [] }),
      stepBack: (inner) => (typeof inner === 'function' ? inner() : false),
      revert: (inner) => (typeof inner === 'function' ? inner() : undefined),
      untouched: (on, inner) => (typeof inner === 'function' ? inner(on) : undefined),
      state: () => ({ notes: null, stand: null, threads: 0, dim: 0, hover: -1 }),
    };
  }
  let part = null,
    painter = null,
    notes = null,
    sched = null,
    canvas = null,
    pen = null,
    base = null, // what the drawing can do with the books
    app = null,
    came = null, // when each of your notes came
    known = null, // the days, when they were there before the painter
    seen = null, // how much of each is seen, as the painter has it, before what is not there yet
    size = { w: 0, h: 0, dpr: 0 };
  let chosen = -1, // a node of the whole graph
    chosenLink = -1,
    lit = null,
    hover = -1,
    hoverLit = -1, // hovered note whose ties are softly previewed
    hoverTimer = null,
    lendBooks = null,
    pointer = null,
    dim = 0,
    dirty = true;
  let threads = [], // [{ a, b, e }] two nodes and a link of the whole graph, one of them a note at least
    ambientThreads = [], // visible at first sight when the person has few notes (<= 20)
    stand = null, // the notes that stand out, or null
    ties = null,
    lent = false, // books are lit for the sake of a note
    names = [], // written beside your notes now
    spots = new Map(), // which of its places the name of a note has: it keeps it while it can
    agentFocus = null, // Set of note indices highlighted/framed by an agent directive
    agentFolded = null, // Set of note indices folded/dimmed by an agent directive
    agentMask = false, // stronger dimming outside agentFocus (mask/isolate)
    agentUntouched = false, // hold-U preview: temporarily hide agent folder arrangement
    agentSavedView = null, // { books, yours } saved before the first agent folder move
    agentSteps = []; // [{ mine, inner, prev }] coordinated one-step-back stack

  const normKey = s => String(s || '').trim().toLowerCase().replace(/\s*·\s*/g, '/').replace(/\s+/g, ' ');
  const FOLDER_FOCUS_VERBS = new Set([
    'promote', 'frame', 'look', 'orient', 'mask', 'highlight', 'focus', 'isolate',
    'gather', 'horizon', 'develop', 'gild', 'show', 'stream', 'note', 'annotate',
  ]);
  const FOLDER_FRAME_VERBS = new Set([
    'promote', 'frame', 'look', 'orient', 'mask', 'focus', 'isolate', 'gather', 'horizon', 'show',
  ]);
  const FOLDER_FOLD_VERBS = new Set(['fold', 'dim', 'hide']);

  function extractTargetStrings(target) {
    if (target == null) return [];
    if (typeof target === 'string') return [target];
    if (Array.isArray(target)) return target.flatMap(extractTargetStrings);
    if (typeof target === 'object') {
      const vals = [];
      for (const k of ['folder', 'cluster', 'motif', 'massif', 'flock', 'constellation', 'name', 'id', 'target']) {
        if (target[k] != null) vals.push(...extractTargetStrings(target[k]));
      }
      return vals;
    }
    return [];
  }

  function matchOneFolder(raw) {
    if (!part) return null;
    const key = normKey(raw).replace(/^sub:/, '');
    if (!key) return null;
    const { whole, folders, wholeOfNote } = part;
    // 1. Exact top-level folder region match (name, id, or folder path)
    for (let fi = 0; fi < folders.length; fi++) {
      const f = folders[fi];
      const cl = whole.clusters[f.at];
      const candidates = [f.name, f.id, cl?.folder, ...(Array.isArray(cl?.folders) ? cl.folders : [])];
      if (candidates.some(c => c && normKey(c) === key)) {
        return { label: f.name, notes: f.notes.slice() };
      }
    }
    // 2. Nested subfolder match (full path, prefix, or folder segment)
    const matched = [];
    for (let k = 0; k < wholeOfNote.length; k++) {
      const nf = whole.nodes[wholeOfNote[k]]?.folder;
      if (!nf) continue;
      const nfk = normKey(nf);
      const segs = nfk.split('/').filter(Boolean);
      if (nfk === key || nfk.startsWith(key + '/') || segs.includes(key)) matched.push(k);
    }
    if (matched.length) return { label: String(raw).trim(), notes: matched };
    return null;
  }

  function matchFolderTarget(target) {
    const strs = extractTargetStrings(target);
    if (!strs.length) return null;
    const out = new Set();
    const labels = [];
    for (const s of strs) {
      const m = matchOneFolder(s);
      if (!m) return null;
      labels.push(m.label);
      for (const k of m.notes) out.add(k);
    }
    return out.size ? { label: labels.join(', '), notes: [...out] } : null;
  }

  function folderTies(noteSet) {
    const { whole, wholeOfNote, noteOf } = part;
    if (!ties) {
      ties = whole.nodes.map(() => []);
      whole.edges.forEach((e, k) => {
        ties[e.source].push([e.target, e.weight || 0, k]);
        ties[e.target].push([e.source, e.weight || 0, k]);
      });
    }
    const picked = [];
    const seenEdge = new Set();
    for (const k of noteSet) {
      const wi = wholeOfNote[k];
      for (const [b, w, e] of ties[wi] || []) {
        if (seenEdge.has(e)) continue;
        const bNote = noteOf[b];
        if (bNote >= 0 && noteSet.has(bNote)) continue; // prefer cross-folder and book ties
        seenEdge.add(e);
        picked.push({ a: wi, b, e, w: (bNote < 0 ? 1.5 : 1) * (w || 0.5) });
      }
    }
    picked.sort((x, y) => y.w - x.w);
    return picked.slice(0, THREADS).map(({ a, b, e }) => ({ a, b, e }));
  }

  function bringFolder(noteList, threadList) {
    if (!painter || !part || !noteList.length) return;
    const { bookOf } = part;
    const books = [];
    const seenB = new Set();
    for (const t of threadList) {
      const bi = bookOf[t.b];
      if (bi >= 0 && !seenB.has(bi)) { seenB.add(bi); books.push(bi); }
    }
    const free = app?.free?.() || { x: 0, y: 0, w: innerWidth, h: innerHeight, line: 0 };
    if (!painter.world && base) {
      if (books.length) base.face?.(books, free);
      else base.whole?.();
    }
    painter.bring?.(noteList, free, books, noteList);
  }

  function normalizeInnerRes(raw, count) {
    if (!raw) return { ok: true, applied: count, refused: [] };
    if (Array.isArray(raw) && !Array.isArray(raw.refused) && typeof raw.applied !== 'number') {
      const refused = [];
      let applied = 0;
      raw.forEach((r, idx) => {
        if (r && r.ok) applied++;
        else refused.push({ index: idx, verb: String(r?.verb || r?.d?.verb || ''), reason: String(r?.why || r?.reason || 'Directive refused.') });
      });
      return { ok: refused.length === 0, applied, refused };
    }
    const refused = Array.isArray(raw.refused)
      ? raw.refused.map(r => ({ index: r.index ?? 0, verb: String(r.verb || ''), reason: String(r.reason || r.why || 'Directive refused.') }))
      : [];
    const applied = typeof raw.applied === 'number' ? raw.applied : Math.max(0, count - refused.length);
    return { ok: refused.length === 0, applied, refused };
  }

  function syncAgentBooks() {
    if (!lendBooks || chosen >= 0 || chosenLink >= 0 || lit) return;
    if (!agentUntouched && agentFocus && agentFocus.size) {
      lendBooks(threads.map(t => t.b));
    } else {
      lendBooks(null);
    }
  }

  function clearAgentState(restoreView = true) {
    agentFocus = null;
    agentFolded = null;
    agentMask = false;
    agentUntouched = false;
    if (restoreView && agentSavedView) {
      const saved = agentSavedView;
      agentSavedView = null;
      if (saved.books != null) base?.giveBack?.(saved.books);
      if (saved.yours !== undefined) painter?.giveBack?.(saved.yours);
    } else if (!restoreView) {
      agentSavedView = null;
    }
    settle();
    syncAgentBooks();
    sched?.wake?.();
  }

  const mine = {
    archive: Object.create(archive, {
      makeGraph: {
        value(options) {
          const whole = archive.makeGraph(options);
          part ??= split(whole);
          return part ? part.books : whole;
        },
      },
    }),
    /** How many of your notes there are, and the graph with them in it. */
    get count() {
      return part ? part.wholeOfNote.length : 0;
    },
    get whole() {
      return part?.whole ?? null;
    },
    place(make, given) {
      if (!part) return;
      sched = given.sched;
      const { whole, wholeOfNote, folders } = part,
        count = wholeOfNote.length;
      const folderOfNote = new Int32Array(count).fill(-1);
      folders.forEach((f, fi) => { for (const k of f.notes) folderOfNote[k] = fi; });
      const most = Math.max(1, ...wholeOfNote.map(i => whole.nodes[i].weight || 0));
      notes = {
        count,
        folders,
        pointed: () => (hover >= 0 ? folderOfNote[hover] : -1),
        weight: Float32Array.from(wholeOfNote, i => (whole.nodes[i].weight || 0) / most),
        title: k => whole.nodes[wholeOfNote[k]].label,
        subName: k => whole.nodes[wholeOfNote[k]].subName || '',
        x: new Float32Array(count),
        y: new Float32Array(count),
        r: new Float32Array(count),
        seen: new Float32Array(count),
        begun: new Float32Array(folders.length).fill(1),
      };
      ambientThreads = [];
      if (count > 0 && count <= 20) {
        const { noteOf } = part;
        const cand = [];
        whole.edges.forEach((e, idx) => {
          if (noteOf[e.source] >= 0 || noteOf[e.target] >= 0) cand.push({ a: e.source, b: e.target, e: idx, w: e.weight || 0, human: e.provenance === 'human' ? 1 : 0 });
        });
        cand.sort((a, b) => b.human - a.human || b.w - a.w);
        ambientThreads = cand.slice(0, 32);
      }
      seen = new Float32Array(count);
      came = createCame({ nodes: wholeOfNote.map(i => whole.nodes[i]), edges: [] }, sched);
      came.onChange(() => (dirty = true));
      if (known) came.door.came(known);
      painter = make(notes);
      canvas = document.createElement('canvas');
      canvas.id = 'yours';
      canvas.setAttribute('aria-hidden', 'true');
      canvas.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;pointer-events:none';
      given.after.after(canvas);
      // over a note the pointer says that it can be pressed, whatever the drawing does with it elsewhere
      const hand = document.createElement('style');
      hand.textContent = ':root[data-on-yours] canvas { cursor: pointer !important; }';
      document.head.append(hand);
      pen = canvas.getContext('2d');
      addEventListener('pointermove', e => {
        pointer = [e.clientX, e.clientY];
        look();
      });
      document.addEventListener('pointerleave', () => {
        pointer = null;
        look();
      });
      document.fonts?.load(painter.font(18)).then(() => ((dirty = true), sched.nudge()));
    },
    get held() {
      return chosen >= 0 || chosenLink >= 0;
    },
    busy: () => !!painter && (dirty || dim !== goal() || !!painter.moving?.()),
    frame(dt, wind = 0) {
      app?.ring();
      if (!painter) return;
      const w = innerWidth,
        h = innerHeight,
        dpr = Math.min(devicePixelRatio || 1, 2);
      if (w !== size.w || h !== size.h || dpr !== size.dpr) {
        size = { w, h, dpr };
        canvas.width = Math.round(w * dpr);
        canvas.height = Math.round(h * dpr);
        dirty = true;
      }
      const moved = painter.step(dt, wind, size);
      if (moved) seen.set(notes.seen);
      if (moved || dirty) {
        for (let k = 0; k < notes.count; k++) notes.seen[k] = seen[k] * came.there(k);
        notes.folders.forEach((f, q) => (notes.begun[q] = came.on ? Math.max(0, ...f.notes.map(came.there)) : 1));
      }
      if (dim !== goal()) {
        dim = ease(dim, goal(), dt, 0.14);
        dirty = true;
      }
      if (moved && hover >= 0) look(true);
      if (moved || dirty) draw();
      dirty = false;
    },
    pick,
    hit(x, y) {
      if (!painter || !part) return null;
      let best = -1,
        near = Infinity,
        centerDist = Infinity;
      for (let k = 0; k < notes.count; k++) {
        if (notes.seen[k] < 0.3) continue;
        const d = painter.near ? painter.near(k, x, y) : Math.hypot(notes.x[k] - x, notes.y[k] - y) - Math.max(notes.r[k], 2.5);
        if (d < 5 && d < near) {
          near = d;
          centerDist = painter.near ? Math.max(0, d) : Math.hypot(notes.x[k] - x, notes.y[k] - y);
          best = k;
        }
      }
      if (best < 0) return null;
      const size = painter.sizeOf ? painter.sizeOf(best) : notes.r[best] * 2;
      return { k: best, node: part.wholeOfNote[best], dist: centerDist, size };
    },
    pressed(x, y) {
      const h = mine.hit(x, y);
      if (!h || !app) return false;
      app.pressed(h.node, x, y, { size: h.size });
      return true;
    },
    inspect(x, y) {
      const h = mine.hit(x, y);
      if (!h || !app) return false;
      app.inspect(h.node, x, y);
      return true;
    },
    opened(x, y) {
      const h = mine.hit(x, y);
      if (!h || !app) return false;
      app.doublePressed(h.node, x, y, { size: h.size });
      return true;
    },
    /** The door of a drawing to days and moments, with your notes: it is given the whole graph, and the books get theirs. */
    through: door =>
      part
        ? {
            came(days) {
              known = days;
              door.came(
                days && { ...days, edges: days.edges?.length === part.whole.edges.length ? part.wholeOfEdge.map(e => days.edges[e]) : [] },
              );
              came?.door.came(days);
            },
            moment(at) {
              door.moment(at);
              came?.door.moment(at);
            },
          }
        : door,
    join,
    async direct(list, runInner, opts = {}) {
      if (!part || !Array.isArray(list)) {
        const res = typeof runInner === 'function' ? await runInner(list, opts) : { ok: false, applied: 0, refused: [] };
        return normalizeInnerRes(res, Array.isArray(list) ? list.length : 0);
      }
      const prev = {
        focus: agentFocus ? new Set(agentFocus) : null,
        folded: agentFolded ? new Set(agentFolded) : null,
        mask: agentMask,
      };
      const innerList = [];
      const innerIdxMap = [];
      let mineApplied = 0;
      let sawRevert = false;
      let frameNotes = null;
      for (let i = 0; i < list.length; i++) {
        const d = list[i];
        const verb = String(d?.verb || '').toLowerCase();
        if (verb === 'revert') {
          sawRevert = true;
          innerList.push(d);
          innerIdxMap.push(i);
          continue;
        }
        const matched = matchFolderTarget(d?.target);
        if (matched && (FOLDER_FOCUS_VERBS.has(verb) || FOLDER_FOLD_VERBS.has(verb) || verb === 'home')) {
          if (!agentSavedView && painter && base) {
            agentSavedView = { books: base.view?.() ?? null, yours: painter.view?.() ?? null };
          }
          if (FOLDER_FOCUS_VERBS.has(verb)) {
            const next = d?.params?.add && agentFocus ? new Set(agentFocus) : new Set();
            for (const k of matched.notes) {
              next.add(k);
              agentFolded?.delete(k);
            }
            if (agentFolded && !agentFolded.size) agentFolded = null;
            agentFocus = next;
            agentMask = verb === 'mask' || verb === 'isolate';
            if (FOLDER_FRAME_VERBS.has(verb)) frameNotes = [...next];
            mineApplied++;
          } else if (FOLDER_FOLD_VERBS.has(verb)) {
            const next = agentFolded ? new Set(agentFolded) : new Set();
            for (const k of matched.notes) {
              next.add(k);
              agentFocus?.delete(k);
            }
            if (agentFocus && !agentFocus.size) agentFocus = null;
            agentFolded = next;
            mineApplied++;
          } else if (verb === 'home') {
            for (const k of matched.notes) {
              agentFocus?.delete(k);
              agentFolded?.delete(k);
            }
            if (agentFocus && !agentFocus.size) agentFocus = null;
            if (agentFolded && !agentFolded.size) agentFolded = null;
            mineApplied++;
          }
        } else {
          innerList.push(d);
          innerIdxMap.push(i);
        }
      }
      if (sawRevert) {
        agentSteps.length = 0;
        clearAgentState(true);
      } else if (mineApplied > 0) {
        agentUntouched = false;
        settle();
        syncAgentBooks();
        if (frameNotes && frameNotes.length && !opts?.instant) {
          bringFolder(frameNotes, threads);
        }
        sched?.wake?.();
      }
      let innerRes = { ok: true, applied: 0, refused: [] };
      if (innerList.length > 0 && typeof runInner === 'function') {
        innerRes = normalizeInnerRes(await runInner(innerList, opts), innerList.length);
      }
      const refused = innerRes.refused.map(r => ({
        index: innerIdxMap[r.index] ?? r.index,
        verb: r.verb || String(list[innerIdxMap[r.index] ?? r.index]?.verb || ''),
        reason: r.reason,
      }));
      const applied = mineApplied + innerRes.applied;
      if (!sawRevert && applied > 0) {
        agentSteps.push({ mine: mineApplied > 0, inner: innerRes.applied > 0, prev });
      }
      return { ok: refused.length === 0, applied, refused };
    },
    stepBack(innerStepBack) {
      if (!part || !agentSteps.length) {
        return typeof innerStepBack === 'function' ? Boolean(innerStepBack()) : false;
      }
      const step = agentSteps.pop();
      let ok = false;
      if (step.mine) {
        agentFocus = step.prev.focus ? new Set(step.prev.focus) : null;
        agentFolded = step.prev.folded ? new Set(step.prev.folded) : null;
        agentMask = Boolean(step.prev.mask);
        if (!agentFocus && !agentFolded) {
          if (agentSavedView) {
            const saved = agentSavedView;
            agentSavedView = null;
            if (saved.books != null) base?.giveBack?.(saved.books);
            if (saved.yours !== undefined) painter?.giveBack?.(saved.yours);
          }
        }
        settle();
        syncAgentBooks();
        sched?.wake?.();
        ok = true;
      }
      if (step.inner && typeof innerStepBack === 'function') {
        ok = Boolean(innerStepBack()) || ok;
      }
      return ok;
    },
    revert(innerRevert) {
      agentSteps.length = 0;
      if (part) clearAgentState(true);
      if (typeof innerRevert === 'function') return innerRevert();
    },
    untouched(on, innerUntouched) {
      if (part) {
        agentUntouched = Boolean(on);
        settle();
        syncAgentBooks();
        sched?.wake?.();
      }
      if (typeof innerUntouched === 'function') return innerUntouched(on);
    },
    /** For the checks: where the notes are and what stands out. */
    state: () => ({ notes, stand, threads: threads.length, dim, hover, hoverLit, agentFocus: agentFocus ? [...agentFocus] : null, agentFolded: agentFolded ? [...agentFolded] : null }),
  };
  return mine;

  function goal() {
    return stand || (!agentUntouched && agentFolded && agentFolded.size) ? 1 : 0;
  }
  function cancelHoverLit() {
    if (hoverTimer) {
      clearTimeout(hoverTimer);
      hoverTimer = null;
    }
    hoverLit = -1;
  }
  function pick(x, y) {
    if (!painter) return -1;
    let best = -1,
      near = Infinity;
    for (let k = 0; k < notes.count; k++) {
      if (notes.seen[k] < 0.3) continue;
      const d = painter.near ? painter.near(k, x, y) : Math.hypot(notes.x[k] - x, notes.y[k] - y) - Math.max(notes.r[k], 2.5);
      if (d < 5 && d < near) {
        near = d;
        best = k;
      }
    }
    return best;
  }
  function look(quiet = false) {
    const next = pointer ? pick(...pointer) : -1;
    if (next === hover) return;
    hover = next;
    document.documentElement.toggleAttribute('data-on-yours', hover >= 0);
    if (hoverTimer) {
      clearTimeout(hoverTimer);
      hoverTimer = null;
    }
    if (chosen < 0 && chosenLink < 0 && !lit) {
      if (hover < 0) {
        if (hoverLit >= 0) {
          hoverLit = -1;
          settle();
          lendBooks?.(null);
        }
      } else {
        const delay = hoverLit >= 0 ? 40 : 140;
        const target = hover;
        hoverTimer = setTimeout(() => {
          hoverTimer = null;
          if (hover !== target || chosen >= 0 || chosenLink >= 0 || lit) return;
          hoverLit = target;
          settle();
          lendBooks?.(threads.map(t => t.b));
        }, delay);
      }
    }
    dirty = true;
    if (!quiet) sched.nudge();
  }
  function at(i) {
    const k = part.noteOf[i];
    if (k < 0) return base?.at(part.bookOf[i]) ?? null;
    return notes.seen[k] > 0.05 ? [notes.x[k], notes.y[k]] : null;
  }
  function tiesOf(wholeIdx) {
    const { whole, noteOf } = part;
    if (!ties) {
      ties = whole.nodes.map(() => []);
      whole.edges.forEach((e, k) => {
        ties[e.source].push([e.target, e.weight || 0, k]);
        ties[e.target].push([e.source, e.weight || 0, k]);
      });
    }
    const near = ties[wholeIdx]
      .filter(([i]) => noteOf[i] >= 0 || noteOf[wholeIdx] >= 0)
      .sort((a, b) => b[1] - a[1])
      .slice(0, THREADS);
    return {
      threads: near.map(([b, , e]) => ({ a: wholeIdx, b, e })),
      stand: new Set([wholeIdx, ...near.map(([i]) => i)].filter(i => noteOf[i] >= 0).map(i => noteOf[i])),
    };
  }
  /** What stands out among your notes, and the threads that are drawn. */
  function settle() {
    const { whole, noteOf } = part;
    threads = [];
    stand = lit && new Set([...lit].filter(i => noteOf[i] >= 0).map(i => noteOf[i]));
    const link = chosenLink >= 0 ? whole.edges[chosenLink] : null;
    if (link) {
      stand = new Set([link.source, link.target].filter(i => noteOf[i] >= 0).map(i => noteOf[i]));
      if (stand.size) threads = [{ a: link.source, b: link.target, e: chosenLink }];
    } else if (chosen >= 0) {
      const out = tiesOf(chosen);
      threads = out.threads;
      stand = out.stand;
    } else if (!lit && hoverLit >= 0) {
      const out = tiesOf(part.wholeOfNote[hoverLit]);
      threads = out.threads;
      stand = out.stand;
    } else if (!lit && !agentUntouched && agentFocus && agentFocus.size) {
      stand = new Set(agentFocus);
      threads = folderTies(agentFocus);
    }
    dirty = true;
    sched.nudge();
  }

  /** A thread in the window: from, by way of, to. Whoever looks back sees none before its day. */
  function course(t) {
    if (came.on && known?.edges?.[t.e] + 0.5 > came.at) return [];
    const a = at(t.a),
      b = at(t.b),
      bend = 0.12;
    return a && b ? [a, [(a[0] + b[0]) / 2 + (b[1] - a[1]) * bend, (a[1] + b[1]) / 2 - (b[0] - a[0]) * bend], b] : [];
  }
  /** The link whose thread is under the pointer, or -1. */
  function pickThread(x, y) {
    let best = -1,
      near = 7;
    for (const t of threads) {
      const [a, by, b] = course(t);
      const on = (s, k) => (1 - s) ** 2 * a[k] + 2 * (1 - s) * s * by[k] + s * s * b[k];
      // From one place on it to the next, however far apart they are, and up to what it ties.
      const end = a ? Math.min(0.06, 16 / Math.hypot(b[0] - a[0], b[1] - a[1])) : 0,
        step = (1 - 2 * end) / 44;
      for (let k = 0; a && k < 44; k++) {
        const s = end + k * step;
        const [px, py] = [on(s, 0), on(s, 1)],
          [dx, dy] = [on(s + step, 0) - px, on(s + step, 1) - py],
          part = Math.max(0, Math.min(1, ((x - px) * dx + (y - py) * dy) / (dx * dx + dy * dy || 1))),
          d = Math.hypot(px + part * dx - x, py + part * dy - y);
        if (d < near) {
          near = d;
          best = t.e;
        }
      }
    }
    return best;
  }

  function draw() {
    const { w, h, dpr } = size,
      hoverOnly = hoverLit >= 0 && chosen < 0 && chosenLink < 0 && !lit,
      agentOnly = !hoverOnly && chosen < 0 && chosenLink < 0 && !lit && !agentUntouched && Boolean(agentFocus?.size),
      dotDim = hoverOnly ? 0.72 : (agentOnly && agentMask ? 0.90 : 0.84),
      folderDim = hoverOnly ? 0.58 : (agentOnly && agentMask ? 0.82 : 0.7),
      folded = !agentUntouched && agentFolded && agentFolded.size ? agentFolded : null,
      shade = k => {
        let a = stand && !stand.has(k) ? 1 - dotDim * dim : 1;
        if (folded && folded.has(k)) a *= 1 - 0.86 * dim;
        return a * came.there(k);
      };
    pen.setTransform(dpr, 0, 0, dpr, 0, 0);
    pen.clearRect(0, 0, w, h);
    painter.under(pen, hoverOnly ? dim * 0.75 : dim);
    const activeThreads = threads.length ? threads : (!stand && chosen < 0 && chosenLink < 0 && ambientThreads.length ? ambientThreads : []);
    const inlineText = !threads.length && painter.world && notes.count > 0 && painter.written?.(0);
    const threadAlpha = threads.length ? (hoverOnly ? dim * 0.88 : dim) : (inlineText ? 0.34 : 0.72);
    if (activeThreads.length) {
      pen.lineCap = 'round';
      for (const t of activeThreads) {
        const [a, by, b] = course(t);
        if (!a || !b) continue;
        const path = new Path2D();
        path.moveTo(...a);
        path.quadraticCurveTo(...by, ...b);
        pen.globalAlpha = threadAlpha * 0.55;
        pen.strokeStyle = painter.halo;
        pen.lineWidth = threads.length ? 3 : (inlineText ? 2.2 : 3.2);
        pen.stroke(path);
        pen.globalAlpha = threadAlpha * 0.95;
        pen.strokeStyle = painter.thread;
        pen.lineWidth = threads.length ? 1.1 : (inlineText ? 0.95 : 1.35);
        pen.stroke(path);
      }
      pen.globalAlpha = 1;
    }
    painter.dots(pen, shade);
    painter.names(pen, f => {
      const fNotes = part.folders[f].notes;
      let a = stand && !fNotes.some(k => stand.has(k)) ? 1 - folderDim * dim : 1;
      if (folded && fNotes.length && fNotes.every(k => folded.has(k))) a *= 1 - 0.82 * dim;
      return a * notes.begun[f];
    });
    titles();
  }

  /** The names of what stands out, the chosen one first, none over another, nor over a name that stood there before it. */
  function titles() {
    const mineChosen = chosen >= 0 ? part.noteOf[chosen] : -1,
      ambientSmall = !stand && chosen < 0 && chosenLink < 0 && notes.count > 0 && notes.count <= 20,
      list = [];
    if (hover >= 0) list.push(hover);
    if (mineChosen >= 0) list.push(mineChosen);
    if (stand) list.push(...[...stand].sort((a, b) => notes.weight[b] - notes.weight[a]));
    else if (ambientSmall) list.push(...Array.from({ length: notes.count }, (_, k) => k).sort((a, b) => notes.weight[b] - notes.weight[a]));
    names = [];
    if (!list.length) return spots.clear();
    const free = app?.free(),
      foot = free && free.line > 0 ? [0, free.y + free.h - 4, free.line + 8, size.h] : null,
      noteDots = ambientSmall
        ? Array.from({ length: notes.count }, (_, m) => notes.seen[m] >= 0.3 && [notes.x[m] - notes.r[m] - 5, notes.y[m] - notes.r[m] - 5, notes.x[m] + notes.r[m] + 5, notes.y[m] + notes.r[m] + 5]).filter(Boolean)
        : [],
      taken = [...(painter.others?.() ?? []), ...(foot ? [foot] : [])],
      px = painter.titleSize ?? 17,
      high = px * 1.28,
      padX = ambientSmall ? 10 : 6,
      padY = ambientSmall ? 5 : 0,
      maxTitles = ambientSmall ? Math.min(notes.count, 16) : TITLES + 1;
    pen.font = painter.font(px);
    pen.textBaseline = 'middle';
    pen.lineJoin = 'round';
    let written = 0;
    for (const k of new Set(list)) {
      if (written >= maxTitles || notes.seen[k] < 0.3 || painter.written?.(k)) continue;
      const first = k === hover || k === mineChosen,
        text = notes.title(k),
        wide = pen.measureText(text).width,
        gap = notes.r[k] + (ambientSmall ? 9 : 7),
        up = gap + px * 0.62,
        places = [
          [gap, 0],
          [-gap - wide, 0],
          [-wide / 2, -up],
          [-wide / 2, up],
          [gap, -px * 0.95],
          [gap, px * 0.95],
          [-gap - wide, -px * 0.95],
          [-gap - wide, px * 0.95],
          [-wide / 2, -up - high],
          [-wide / 2, up + high],
          ...(first ? [[gap, -2 * high], [gap, 2 * high], [-gap - wide, -2 * high], [-gap - wide, 2 * high]] : []),
          ...(ambientSmall ? [[gap + 14, -up], [gap + 14, up], [-gap - wide - 14, -up], [-gap - wide - 14, up]] : []),
        ];
      let box = null,
        least = first ? Infinity : 1; // only a pointed or selected name can cover dots
      const had = spots.get(k) ?? 0;
      const otherDots = ambientSmall ? noteDots.filter((_, m) => m !== k) : [];
      for (const p of [had, ...places.keys()]) {
        if (p >= places.length) continue;
        const [dx, dy] = places[p];
        const x = notes.x[k] + dx,
          y = notes.y[k] + dy,
          b = [x, y - high / 2, x + wide, y + high / 2];
        if (x < 8 || x + wide > size.w - 8 || y < px + 4 || y > size.h - px - 4) continue;
        // beside the card rather than under it, though it may end above
        const hitTaken = taken.filter(t => b[0] < t[2] + padX && t[0] < b[2] + padX && b[1] < t[3] + padY && t[1] < b[3] + padY).length;
        if (hitTaken) continue;
        const hitDots = otherDots.filter(t => b[0] < t[2] && t[0] < b[2] && b[1] < t[3] && t[1] < b[3]).length;
        const cost = hitDots + (free && b[2] > free.x + free.w ? 0.5 : 0);
        if (cost >= least) continue;
        least = cost;
        box = b;
        spots.set(k, p);
        if (!cost) break;
      }
      if (!box) continue;
      taken.push(box);
      written++;
      pen.globalAlpha = first ? 1 : ambientSmall ? 0.95 : dim;
      if (painter.shadow) {
        pen.save();
        pen.shadowColor = painter.shadow.color;
        pen.shadowBlur = painter.shadow.blur;
        pen.shadowOffsetY = 1;
        if (painter.haloWidth > 0) {
          pen.strokeStyle = painter.halo;
          pen.lineWidth = painter.haloWidth;
          pen.strokeText(text, box[0], (box[1] + box[3]) / 2);
        }
        pen.fillStyle = painter.ink;
        pen.fillText(text, box[0], (box[1] + box[3]) / 2);
        pen.restore();
      } else {
        pen.strokeStyle = painter.halo;
        pen.lineWidth = painter.haloWidth ?? 5;
        pen.strokeText(text, box[0], (box[1] + box[3]) / 2);
        pen.fillStyle = painter.ink;
        pen.fillText(text, box[0], (box[1] + box[3]) / 2);
      }
      names.push({ name: text, first, box });
    }
    pen.globalAlpha = 1;
  }

  function join(ops) {
    base = ops;
    if (!part) return (app = hosted(ops));
    const { whole, bookOf, noteOf, edgeOf, wholeOfBook, wholeOfEdge } = part;
    const only = (list, map) => [...list].filter(i => map[i] >= 0).map(i => map[i]);
    // The books tied to a chosen or hovered note are lit with it. When it is let go, what the app had lit is lit again.
    const lend = list => {
      if (!list && !lent) return;
      lent = !!list;
      const set = list || lit;
      ops.light(set && new Set(only(set, bookOf)));
    };
    lendBooks = lend;
    const inner = hosted({
      ...ops,
      graph: whole,
      choose(i) {
        cancelHoverLit();
        chosen = i;
        settle();
        const note = i >= 0 && noteOf[i] >= 0;
        lend(note ? threads.map(t => t.b) : null);
        ops.choose(note || i < 0 ? -1 : bookOf[i]);
      },
      chooseLink(e) {
        cancelHoverLit();
        chosenLink = e;
        settle();
        const note = e >= 0 && edgeOf[e] < 0;
        if (note || chosen < 0) lend(note ? [whole.edges[e].source, whole.edges[e].target] : null);
        ops.chooseLink(note || e < 0 ? -1 : edgeOf[e]);
      },
      light(set) {
        cancelHoverLit();
        lit = set;
        lent = false;
        settle();
        ops.light(set && new Set(only(set, bookOf)));
      },
      bring(list, free) {
        const some = only(list, noteOf),
          books = only(list, bookOf);
        if (!some.length) return ops.bring(books, free);
        if (!painter.world) books.length ? ops.face(books, free) : ops.whole();
        painter.bring(some, free, books, stand ?? some);
      },
      at,
      view: () => ({ books: ops.view(), yours: painter.view() }),
      giveBack(v, o) {
        if (!v) return;
        const bv = 'books' in v ? v.books : v;
        if (bv != null) ops.giveBack(bv, o);
        if ('yours' in v) painter.giveBack(v.yours);
      },
      restore(v, o) {
        if (!v) return;
        const bv = 'books' in v ? v.books : v;
        if (bv != null) {
          if (ops.restore) ops.restore(bv, o);
          else ops.giveBack(bv, o);
        }
        if ('yours' in v) painter.giveBack(v.yours);
      },
      hovered() {
        if (hover >= 0) return part.wholeOfNote[hover];
        const b = ops.hovered?.() ?? -1;
        return b >= 0 ? wholeOfBook[b] : -1;
      },
      whole() {
        ops.whole();
        painter.giveBack(null);
      },
      pickLink(x, y) {
        const e = ops.pickLink(x, y);
        return e < 0 ? pickThread(x, y) : wholeOfEdge[e];
      },
    });
    app = inner;
    window.graph.written = () => ({ names, others: painter?.others?.() ?? [], folders: painter?.drawn?.() ?? null });
    window.graph.yours = () => ({
      hover,
      hoverLit,
      threads: threads.length,
      dim,
      agentFocus: !agentUntouched && agentFocus ? [...agentFocus] : null,
      agentFolded: !agentUntouched && agentFolded ? [...agentFolded] : null,
      agentSteps: agentSteps.length,
    });
    return {
      pressed: (i, x, y, opts) => inner.pressed(i >= 0 ? wholeOfBook[i] : -1, x, y, opts),
      inspect: (i, x, y) => inner.inspect(i >= 0 ? wholeOfBook[i] : -1, x, y),
      doublePressed: (i, x, y, opts) => inner.doublePressed(i >= 0 ? wholeOfBook[i] : -1, x, y, opts),
      opened: (i, x, y) => inner.opened(i >= 0 ? wholeOfBook[i] : -1, x, y),
      went: inner.went,
      home: inner.home,
    };
  }
}
