/* How a graph behaves inside the app: the same in all five. docs/design/mind.md says why.
   The page draws; the app holds everything written around it (Find, the card, the join). They speak by postMessage.
   A node goes by its id in the archive, a link by its place in the graph's list of edges.

   From the app, answered with { type: 'graph.controlled', op, ok }:
     { type: 'graph.control', op: 'light', ids }     these stand out and the rest recedes; ids null: as it was
     { type: 'graph.control', op: 'find', text }     lights everything called so, and answers graph.found; '': as it was
     { type: 'graph.control', op: 'go', id }         chooses it and brings it into view
     { type: 'graph.control', op: 'link', id }       chooses a link and brings both of its ends into view
     { type: 'graph.control', op: 'clear', back }    nothing is chosen; back: and the view is the one you had before
     { type: 'graph.control', op: 'room', left, top, right, bottom, line, night }   how much of each side the app is covering, how far
                                                     its line at the foot goes from the left, and whether it is dark
     { type: 'graph.control', op: 'whole' | 'nearer' | 'further' }
     { type: 'graph.control', op: 'legend', on }     the page opens or closes it; here the keyboard goes to it
   To the app:
     { type: 'graph.ready' }                         from here on it answers
     { type: 'graph.select', node }                  what you pressed, with what it is tied to; null: nothing
     { type: 'graph.found', text, total, nodes }     what is called so, the best of it first
     { type: 'graph.link', link }                    a link you pressed, with both ends and why it is there
     { type: 'graph.open', id }                      Enter, or a double press
     { type: 'graph.whole' }                         all of it is in view again: you are nowhere in it any more
     { type: 'graph.legend', on }                    the legend was opened or closed, however that was done

   A page gives hosted() what it can do. Nodes and links are places in graph.nodes and graph.edges:
     graph, sched               what makeGraph returned, and the scheduler from rest.js
     choose(i)                  draws node i as chosen, with its links; -1: none
     chooseLink(e)              draws link e whole with both ends named, the rest receding; -1: none
     light(set)                 a Set of nodes that stand out while the rest recedes; null: as it was
     bring(nodes, free)         eases the camera until these nodes lie inside the rectangle free { x, y, w, h } and can be read
     freed(free)                that rectangle has another size while something is chosen; only a drawing that keeps to it needs this
     below(px)                  so much at the foot belongs to the app; only a drawing with an edge of its own needs this
     at(i)                      [x, y] of node i in the window, or null when it is out of sight
     view(), giveBack(view)     where the camera is; and easing back to exactly there
     move(dx, dy)               by a part of the window, 1 being all of it
     zoom(times)                about the middle of the window
     whole()                    all of it
     pickLink(x, y)             the link under the pointer, or -1
     ink()                      [ink, halo] that can be read on what an agent composed, or nothing when it wears nothing */
import { pictureOf } from './picture.js';

export const HOSTED = new URLSearchParams(location.search).get('hosted') === '1';
const FOUND = 40;
const RING = 33; // across, with its halo
const TIES = 200; // more than anyone reads; the card says how many there are
const clean = kind => String(kind || '').replaceAll('_', ' ');

/* Inside the app the page's own keys are silent. The app's come first (it listens while the key goes down
   through the page); the few that belong to a graph are answered below. One the app sends on is let through. */
let answer = null,
  does = null,
  wake = () => {};
/** The legend, while it stands open. A page hides it when it is closed, or lets the pointer through. */
const legend = () => {
  const l = document.getElementById('legend');
  return l && !l.hidden && getComputedStyle(l).pointerEvents !== 'none' ? l : null;
};
const OURS = ['light', 'find', 'go', 'link', 'clear', 'room', 'whole', 'nearer', 'further', 'index', 'pan', 'restore', 'inspect', 'open', 'orphans', 'local'];
if (HOSTED) {
  addEventListener('keydown', e => {
    if (!e.isTrusted) return;
    e.stopImmediatePropagation();
    if (e.target.closest?.('#legend')) return; // you read it, and the keys that scroll it do so
    if (answer && !e.ctrlKey && !e.metaKey && !e.altKey && answer(e)) e.preventDefault();
  });
  addEventListener('keyup', e => e.isTrusted && e.stopImmediatePropagation());
  // This file is read before the page's own, so it hears each message first; the page answers for the other operations.
  addEventListener('message', e => {
    const m = e.data;
    if (e.source !== window.parent || m?.type !== 'graph.control') return;
    if (m.op === 'legend') setTimeout(toLegend);
    if (!OURS.includes(m.op)) return;
    e.stopImmediatePropagation();
    let ok = false;
    try {
      ok = !!does && does[m.op](m) !== false;
    } catch (error) {
      console.error(error);
    }
    wake();
    say({ type: 'graph.controlled', op: m.op, ok });
  });
}

function toLegend() {
  const l = legend();
  if (!l) return;
  l.tabIndex = -1;
  l.focus({ preventScroll: true });
}
/** Closed, however that was done, it lets go of the keyboard, and Tab does not come to it. Open, it is all of this page
    that a screen reader hears: the app says the rest. */
function watchLegend() {
  const l = document.getElementById('legend');
  let open = false;
  const see = () => {
    const now = !!legend();
    l.inert = !now;
    if (!now && l.contains(document.activeElement)) document.activeElement.blur();
    if (now !== open) say({ type: 'graph.legend', on: (open = now) });
  };
  if (!l) return;
  l.setAttribute('role', 'dialog');
  l.setAttribute('aria-label', 'What the marks mean');
  for (const el of document.body.children) if (el !== l) el.setAttribute('aria-hidden', 'true');
  new MutationObserver(see).observe(l, { attributes: true, attributeFilter: ['class', 'hidden', 'style'] });
  see();
}

const say = message => window.parent.postMessage(message, location.origin);

export function hosted(g) {
  let nodes = [], edges = [], clusters = [], workChapters = null;
  let touching = [];
  wake = () => g.sched.wake();
  watchLegend();
  const where = new Map();
  const collapsedChapterById = new Map();
  const folderById = new Map();
  const folderRegions = [];
  function rebuildGraph(nextGraph) {
    nodes = nextGraph.nodes || [];
    edges = nextGraph.edges || [];
    clusters = nextGraph.clusters || [];
    workChapters = nextGraph.workChapters || null;
    where.clear();
    nodes.forEach((n, i) => {
      if (n.ref) where.set(n.ref, i);
      where.set(n.id, i);
    });
    collapsedChapterById.clear();
    if (workChapters && typeof workChapters === 'object') {
      for (const [workId, chs] of Object.entries(workChapters)) {
        const workIdx = where.get(workId);
        if (workIdx == null || !Array.isArray(chs)) continue;
        for (const ch of chs) {
          if (!ch?.id || where.has(ch.id)) continue;
          collapsedChapterById.set(ch.id, { workIdx, ch });
        }
      }
    }
    touching = nodes.map(() => []);
    edges.forEach((e, k) => {
      touching[e.source].push(k);
      touching[e.target].push(k);
    });
    folderById.clear();
    folderRegions.length = 0;
    const seenFolderPaths = new Set();
    if (Array.isArray(clusters) && clusters.length) {
      const byCluster = new Map();
      nodes.forEach((n, i) => {
        if (n.cluster == null) return;
        let list = byCluster.get(n.cluster);
        if (!list) byCluster.set(n.cluster, (list = []));
        list.push(i);
      });
      clusters.forEach((c, ci) => {
        if (!c || c.kind !== 'folder' || c.unnamed || !c.name) return;
        const members = (byCluster.get(ci) || []).slice().sort((a, b) => (nodes[b].weight || 0) - (nodes[a].weight || 0) || touching[b].length - touching[a].length);
        if (!members.length) return;
        const id = c.id || `c-folder-${ci}`;
        const rec = { id, title: c.name, kind: 'folder', by: 'human', year: null, cluster: ci, members };
        folderRegions.push(rec);
        folderById.set(id, rec);
        if (typeof c.folder === 'string' && c.folder) seenFolderPaths.add(c.folder.toLowerCase());
        seenFolderPaths.add(c.name.toLowerCase());
      });
    }
    // Also index nested subfolders inside folded regions so typing a subfolder name finds and lights its notes.
    const bySubfolder = new Map();
    nodes.forEach((n, i) => {
      if (!n || !n.folder) return;
      const segs = String(n.folder).split('/').filter(Boolean);
      let acc = '';
      for (let s = 0; s < segs.length; s++) {
        acc = acc ? `${acc}/${segs[s]}` : segs[s];
        const key = acc.toLowerCase();
        if (seenFolderPaths.has(key)) continue;
        let list = bySubfolder.get(acc);
        if (!list) bySubfolder.set(acc, (list = []));
        list.push(i);
      }
    });
    for (const [fp, rawMembers] of bySubfolder) {
      const members = rawMembers.slice().sort((a, b) => (nodes[b].weight || 0) - (nodes[a].weight || 0) || touching[b].length - touching[a].length);
      if (!members.length) continue;
      const id = `sub:${fp}`;
      const rec = {
        id,
        title: fp.replaceAll('/', ' · '),
        kind: 'folder',
        by: 'human',
        year: null,
        cluster: nodes[members[0]].cluster,
        members,
      };
      folderRegions.push(rec);
      folderById.set(id, rec);
    }
  }
  rebuildGraph(g.graph);
  const room = { left: 0, top: 0, right: 0, bottom: 0, line: 0 };
  let keepBoxes = [];
  const free = () => ({
    x: room.left,
    y: room.top,
    w: Math.max(80, innerWidth - room.left - room.right),
    h: Math.max(80, innerHeight - room.top - room.bottom),
    line: room.line,
  });
  const plain = text =>
    String(text || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, ' ')
      .trim();
  let names = null; // what each node is called, for finding
  let folderNames = null; // what each named folder region is called, for finding
  let chosen = -1,
    chosenLink = -1,
    chosenStrait = null,
    chosenChapter = null,
    orphansShowing = false,
    localState = null,
    regionLit = false,
    before = null, // the view you had when you began to follow something
    away = false, // you went somewhere in it, by hand or by what you chose
    pushed = null, // where the pointer went down
    opening = null, // { id, timer } while easing slightly nearer before opening
    flashId = null, // briefly lit item after returning via Back
    flashTimer = null;
  const OPEN_KINDS = new Set(['work', 'manuscript', 'note', 'passage', 'scene', 'memory', 'character']);
  const isOpenable = i => i >= 0 && i < nodes.length && OPEN_KINDS.has(nodes[i].type) && Boolean(nodes[i].ref || nodes[i].id);
  const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
  const cancelOpening = () => {
    if (!opening) return;
    clearTimeout(opening.timer);
    opening = null;
  };
  const cancelFlash = (clearLight = false) => {
    if (flashTimer) {
      clearTimeout(flashTimer);
      flashTimer = null;
    }
    if (flashId) {
      flashId = null;
      if (clearLight && !regionLit && chosen < 0 && chosenLink < 0) {
        g.light(null);
        wake();
      }
    }
  };

  const about = i => {
    const n = nodes[i];
    return { id: n.ref || n.id, title: n.label, kind: n.type, by: n.provenance, year: n.year || null, cluster: n.cluster, ...(n.folder ? { folder: n.folder } : {}) };
  };
  const TOP_KINDS = new Set(['work', 'manuscript', 'folder', 'memory', 'discovery', 'note']);
  const indexNodes = () => {
    const picked = [];
    const seen = new Set();
    const seenCluster = new Set();
    const order = nodes
      .map((_, i) => i)
      .sort((a, b) => (TOP_KINDS.has(nodes[b].type) ? 1 : 0) - (TOP_KINDS.has(nodes[a].type) ? 1 : 0) || touching[b].length - touching[a].length || (nodes[b].weight || 0) - (nodes[a].weight || 0));
    // Include one representative from every cluster first, then top hubs/works up to 120.
    for (const i of order) {
      const c = nodes[i].cluster;
      if (c != null && !seenCluster.has(c)) {
        seenCluster.add(c);
        seen.add(i);
        picked.push({ ...about(i), tied: touching[i].length });
      }
    }
    for (const i of order) {
      if (picked.length >= 120) break;
      if (seen.has(i)) continue;
      if (!TOP_KINDS.has(nodes[i].type) && picked.length >= 24) continue;
      seen.add(i);
      picked.push({ ...about(i), tied: touching[i].length });
    }
    return picked;
  };
  const aboutLink = k => {
    const e = edges[k];
    return { id: String(k), kind: clean(e.kind), by: e.provenance, why: e.why || null, discovery: e.discovery || null };
  };
  const snapNow = () => ({ view: g.view(), away, size: [innerWidth, innerHeight] });
  const sameSize = sz => Array.isArray(sz) && sz[0] === innerWidth && sz[1] === innerHeight;
  const bring = list => {
    before ??= snapNow();
    away = true;
    g.bring(list, free());
    freed();
  };
  const orphanIndices = () =>
    nodes
      .map((n, i) => (n && n.type === 'note' && String(n.id || '').startsWith('note:') && touching[i].length === 0 ? i : -1))
      .filter(i => i >= 0)
      .sort((a, b) => String(nodes[a].folder || '').localeCompare(String(nodes[b].folder || '')) || String(nodes[a].label || '').localeCompare(String(nodes[b].label || '')));
  const orphanPayload = list => list.slice(0, TIES).map(about);
  // The card is open while something is chosen, however it was chosen and wherever the view goes then.
  const freed = () => g.freed && (chosen >= 0 || chosenLink >= 0 || chosenStrait || orphansShowing) && g.freed(free());
  const home = () => {
    away = false;
    say({ type: 'graph.whole' });
  };
  const whole = () => {
    g.whole();
    freed();
    home();
  };
  const went = () => {
    cancelFlash(true);
    away = true;
  };
  const move = (dx, dy) => (went(), g.move(dx, dy)),
    zoom = times => (went(), g.zoom(times));
  const zoomNear = (times, x, y) => {
    went();
    if (g.zoomAt && x != null && y != null) g.zoomAt(times, x, y);
    else g.zoom(times);
    wake();
  };
  document.documentElement.style.overscrollBehavior = 'none';
  if (document.body) document.body.style.overscrollBehavior = 'none';
  addEventListener('wheel', e => {
    if (e.ctrlKey || (e.deltaY !== 0 && Math.abs(e.deltaX) <= Math.abs(e.deltaY) * 1.15)) went();
  }, { capture: true, passive: true });
  addEventListener('wheel', e => {
    if (!e.ctrlKey || e.defaultPrevented) return;
    e.preventDefault();
    if (!e.deltaY) return;
    const step = Math.max(-0.12, Math.min(0.12, -e.deltaY * 0.009));
    zoomNear(Math.exp(step), e.clientX, e.clientY);
  }, { passive: false });
  addEventListener('wheel', e => {
    if (away && e.deltaY > 0 && (e.ctrlKey || Math.abs(e.deltaX) <= Math.abs(e.deltaY) * 1.15) && chosen < 0 && chosenLink < 0 && !chosenStrait && !orphansShowing && !localState && g.atWhole?.()) home();
  }, { passive: true });
  addEventListener(
    'pointerdown',
    e => {
      cancelFlash(true);
      pushed = e.button ? null : [e.clientX, e.clientY];
    },
    true,
  );
  addEventListener('pointermove', e => pushed && e.buttons & 1 && Math.hypot(e.clientX - pushed[0], e.clientY - pushed[1]) > 4 && went(), true);
  addEventListener('resize', freed);
  // The app's card is there while something is chosen: the legend stands beside it.
  const beside = () => document.documentElement.style.setProperty('--beside', `${chosen >= 0 || chosenLink >= 0 || chosenStrait || orphansShowing ? room.right : 0}px`);

  function nodeCardPayload(i) {
    // Put notes, marks, citations, discoveries and linked passages ABOVE plain `contains` chapters.
    // When a work is chosen, also surface notes and ties attached to its chapters.
    const seen = new Set();
    const list = [];
    const addTie = (k, otherIdx, viaChapter = false) => {
      if (otherIdx === i || seen.has(otherIdx)) return;
      seen.add(otherIdx);
      const e = edges[k],
        other = nodes[otherIdx];
      let rank = 1;
      if (e.kind === 'contains') rank = 0;
      else if (other.type === 'note' || e.kind === 'annotates' || e.kind === 'cites' || e.kind === 'links') rank = 4;
      else if (e.discovery || other.type === 'discovery' || e.provenance === 'human') rank = 3;
      else if (other.type === 'work' || other.type === 'scene' || other.type === 'memory') rank = 2;
      if (viaChapter) rank -= 0.25;
      list.push({ k, otherIdx, rank, weight: e.weight || 0 });
    };
    for (const k of touching[i]) {
      const otherIdx = edges[k].source === i ? edges[k].target : edges[k].source;
      addTie(k, otherIdx, false);
    }
    if (nodes[i].type === 'work') {
      for (const k of touching[i]) {
        if (edges[k].kind !== 'contains') continue;
        const chIdx = edges[k].source === i ? edges[k].target : edges[k].source;
        for (const ck of touching[chIdx]) {
          const otherIdx = edges[ck].source === chIdx ? edges[ck].target : edges[ck].source;
          if (otherIdx === i) continue;
          if (edges[ck].kind !== 'contains') {
            // Surface notes/annotations attached to chapters on the book card, without hijacking chapter/discovery links.
            if (edges[ck].kind === 'annotates' || nodes[otherIdx]?.type === 'note') addTie(ck, otherIdx, true);
            continue;
          }
          // Walk chapter -> marked passage -> notes so paragraph-level annotations and marks appear above chapters.
          if (nodes[otherIdx]?.type === 'passage') {
            let hasMark = nodes[otherIdx].provenance === 'human';
            for (const pk of touching[otherIdx]) {
              if (edges[pk].kind === 'contains') continue;
              const pOther = edges[pk].source === otherIdx ? edges[pk].target : edges[pk].source;
              if (pOther !== i && pOther !== chIdx && (edges[pk].kind === 'annotates' || nodes[pOther]?.type === 'note')) {
                addTie(pk, pOther, true);
                hasMark = true;
              }
            }
            if (hasMark && !seen.has(otherIdx)) {
              seen.add(otherIdx);
              list.push({ k: ck, otherIdx, rank: 2.5, weight: edges[ck].weight || 0, marked: true });
            }
          }
        }
      }
    }
    list.sort((a, b) => b.rank - a.rank || b.weight - a.weight || a.k - b.k);
    const seenIds = new Set();
    for (const item of list) {
      const n = nodes[item.otherIdx];
      if (n) seenIds.add(n.ref || n.id);
    }
    const extraTies = [];
    if (nodes[i].type === 'work' && workChapters && Array.isArray(workChapters[nodes[i].id])) {
      const wNode = nodes[i];
      for (const ch of workChapters[wNode.id]) {
        if (!ch?.id || seenIds.has(ch.id)) continue;
        seenIds.add(ch.id);
        extraTies.push({
          id: `ch:${ch.id}`,
          kind: 'contains',
          by: 'book',
          why: null,
          discovery: null,
          to: {
            id: ch.id,
            title: ch.label ? `${wNode.label} · ${ch.label}` : ch.id,
            kind: 'passage',
            by: 'book',
            year: wNode.year || null,
            cluster: wNode.cluster,
          },
        });
      }
    }
    const tie = ({ k, otherIdx, marked }) => ({ ...aboutLink(k), ...(marked ? { marked: true } : {}), ...(edges[k].kind === 'mentions' && edges[k].source !== i ? { named: true } : {}), to: about(otherIdx) });
    const allTies = [...list.map(tie), ...extraTies];
    return { ...about(i), tied: allTies.length, ties: allTies.slice(0, TIES) };
  }
  function linkCardPayload(k) {
    return { ...aboutLink(k), source: about(edges[k].source), target: about(edges[k].target) };
  }
  function chapterCardPayload(ch, workIdx) {
    const wNode = nodes[workIdx];
    return {
      id: ch.id,
      title: ch.label ? `${wNode.label} · ${ch.label}` : ch.id,
      kind: 'passage',
      by: 'book',
      year: wNode.year || null,
      cluster: wNode.cluster,
      tied: 1,
      ties: [{ id: `in:${ch.id}`, kind: 'contains', by: 'book', why: null, discovery: null, to: about(workIdx) }],
    };
  }
  function choose(i, seek = false, at = null) {
    cancelOpening();
    cancelFlash(false);
    chosenChapter = null;
    if (chosen < 0 && chosenLink < 0 && !chosenStrait && !orphansShowing) before ??= snapNow();
    if (orphansShowing) { orphansShowing = false; g.orphans?.(null); g.light(null); }
    if (localState && localState.idx !== i) { localState = null; g.local?.(-1, 0); say({ type: 'graph.local', id: null, depth: 0 }); }
    if (chosenStrait) { chosenStrait = null; g.chooseStrait?.(null); }
    if (chosenLink >= 0) g.chooseLink((chosenLink = -1));
    g.choose((chosen = i));
    beside();
    if (seek) bring([i]);
    else freed();
    say({
      type: 'graph.select',
      node: nodeCardPayload(i),
      localDepth: localState && localState.idx === i ? localState.depth : 0,
      ...(at && Number.isFinite(at.x) && Number.isFinite(at.y) ? { at: { x: at.x, y: at.y } } : {}),
    });
  }
  function chooseLink(k) {
    cancelOpening();
    cancelFlash(false);
    chosenChapter = null;
    if (chosen < 0 && chosenLink < 0 && !chosenStrait && !orphansShowing) before ??= snapNow();
    if (orphansShowing) { orphansShowing = false; g.orphans?.(null); g.light(null); }
    if (localState) { localState = null; g.local?.(-1, 0); say({ type: 'graph.local', id: null, depth: 0 }); }
    if (chosenStrait) { chosenStrait = null; g.chooseStrait?.(null); }
    if (chosen >= 0) g.choose((chosen = -1));
    g.chooseLink((chosenLink = k));
    beside();
    bring([edges[k].source, edges[k].target]);
    say({ type: 'graph.link', link: linkCardPayload(k) });
  }
  function chooseStrait(strait) {
    if (!strait || !g.chooseStrait || !g.straitPayload) return;
    cancelOpening();
    cancelFlash(false);
    chosenChapter = null;
    if (orphansShowing) { orphansShowing = false; g.orphans?.(null); g.light(null); }
    if (localState) { localState = null; g.local?.(-1, 0); say({ type: 'graph.local', id: null, depth: 0 }); }
    if (chosenLink >= 0) g.chooseLink((chosenLink = -1));
    if (chosen >= 0) g.choose((chosen = -1));
    before ??= snapNow();
    away = true;
    chosenStrait = strait;
    beside();
    g.chooseStrait(strait, free());
    freed();
    say({ type: 'graph.strait', strait: g.straitPayload(strait, { about, aboutLink }) });
  }
  /** Lets go of what is chosen. True if something was. */
  function clear({ back = false, quiet = false } = {}) {
    cancelOpening();
    const hadFlash = !!flashId;
    cancelFlash(false);
    const had = chosen >= 0 || chosenLink >= 0 || !!chosenStrait || orphansShowing || !!localState || regionLit || hadFlash;
    chosenChapter = null;
    if (orphansShowing) {
      orphansShowing = false;
      g.orphans?.(null);
      g.light(null);
    }
    if (localState) {
      localState = null;
      g.local?.(-1, 0);
      say({ type: 'graph.local', id: null, depth: 0 });
    }
    if (chosenStrait) { chosenStrait = null; g.chooseStrait?.(null); }
    if (chosenLink >= 0) g.chooseLink((chosenLink = -1));
    if (chosen >= 0) g.choose((chosen = -1));
    if (regionLit || hadFlash) {
      regionLit = false;
      g.light(null);
    }
    beside();
    if (back && before) {
      if (!before.away && !sameSize(before.size)) g.whole();
      else g.giveBack(before.view, { away: before.away });
      away = before.away;
    }
    const returned = back && before && !away;
    before = null;
    if (had && !quiet) say({ type: 'graph.select', node: null });
    if (returned) home();
    return had;
  }
  /* An agent may have given a thing any colour, the one it lies on too, and made it as small as it liked. On what it composed
     the thing you have chosen has a ring around it, in the ink that can be read there; and a link has one at both its ends. */
  const rings = [0, 1].map(() => {
    const el = document.createElement('i');
    el.className = 'here';
    el.setAttribute('aria-hidden', 'true');
    el.style.cssText = `position: fixed; left: 0; top: 0; width: ${RING}px; height: ${RING}px; border-radius: 50%; pointer-events: none; display: none`;
    return el;
  });
  // over the drawing and over your notes (yours.js, which may come before or after this), and under the names
  (document.getElementById('yours') || document.getElementById('gl') || document.body.lastChild)?.after(...rings);
  function ring() {
    const inks = g.ink?.(),
      on = !inks ? [] : chosenLink >= 0 ? [edges[chosenLink].source, edges[chosenLink].target] : chosen >= 0 ? [chosen] : [];
    rings.forEach((el, k) => {
      const at = k < on.length ? g.at(on[k]) : null,
        is = at ? `translate(${at.map(v => Math.round(v - RING / 2) + 'px').join()}) ${inks}` : '';
      if (el.is === is) return;
      el.is = is;
      el.style.display = at ? '' : 'none';
      if (!at) return;
      el.style.transform = is.slice(0, is.indexOf(')') + 1);
      el.style.boxShadow = `inset 0 0 0 1.5px ${inks[1]}, inset 0 0 0 3px ${inks[0]}, inset 0 0 0 4.5px ${inks[1]}`;
    });
  }
  function openWithMotion(i, x = null, y = null, { instant = false } = {}) {
    if (i < 0 || i >= nodes.length) return false;
    const id = about(i).id;
    if (opening && opening.id === id) return true;
    cancelOpening();
    cancelFlash(false);
    const snap = before ? { view: before.view, away: before.away, size: before.size } : snapNow();
    if (instant || reducedMotion()) {
      say({ type: 'graph.open', id, view: snap.view, away: snap.away, size: snap.size });
      return true;
    }
    g.light(new Set([i]));
    const pt = x != null && y != null ? [x, y] : g.at(i);
    if (g.nearerTo) g.nearerTo(i, pt?.[0], pt?.[1], 220);
    else if (g.zoomAt && pt) g.zoomAt(1.24, pt[0], pt[1]);
    else g.zoom(1.24);
    wake();
    const timer = setTimeout(() => {
      opening = null;
      say({ type: 'graph.open', id, view: snap.view, away: snap.away, size: snap.size });
    }, 220);
    opening = { id, timer };
    return true;
  }
  const open = (i, x = null, y = null) => openWithMotion(i, x, y);

  does = {
    light(m) {
      cancelFlash(false);
      const lit = Array.isArray(m.ids) ? new Set(m.ids.map(id => where.get(id)).filter(i => i !== undefined)) : null;
      g.light(lit);
      return !m.ids || lit.size > 0;
    },
    restore(m) {
      cancelOpening();
      cancelFlash(false);
      chosenChapter = null;
      if (orphansShowing) { orphansShowing = false; g.orphans?.(null); }
      if (localState) { localState = null; g.local?.(-1, 0); say({ type: 'graph.local', id: null, depth: 0 }); }
      if (chosenStrait) { chosenStrait = null; g.chooseStrait?.(null); }
      if (chosenLink >= 0) g.chooseLink((chosenLink = -1));
      if (chosen >= 0) g.choose((chosen = -1));
      regionLit = false;
      before = null;
      beside();
      const resized = m.size != null && !sameSize(m.size);
      const wantsWhole = !m.away && !m.selected && (m.view == null || resized);
      if (wantsWhole) {
        g.whole();
      } else if (m.view != null) {
        const cur = g.view?.();
        const view = cur && !('books' in cur) && typeof m.view === 'object' && 'books' in m.view ? m.view.books : m.view;
        if (g.restore) g.restore(view, { away: Boolean(m.away) });
        else g.giveBack(view, { away: Boolean(m.away) });
      }
      away = Boolean(m.away);
      if (m.selected && where.has(m.selected)) {
        choose(where.get(m.selected), false);
      } else if (m.selected && folderById.has(m.selected)) {
        const f = folderById.get(m.selected);
        if (f && f.members.length) {
          regionLit = true;
          g.light(new Set(f.members));
        }
      } else if (m.flashId && (where.has(m.flashId) || collapsedChapterById.has(m.flashId))) {
        const index = where.get(m.flashId) ?? collapsedChapterById.get(m.flashId).workIdx;
        flashId = nodes[index].ref || nodes[index].id;
        g.light(new Set([index]));
        flashTimer = setTimeout(() => cancelFlash(true), 2200);
      } else {
        g.light(null);
      }
      if (!away) home();
      return true;
    },
    inspect() {
      if (chosen >= 0 || chosenLink >= 0) {
        clear({ back: true });
        return true;
      }
      const h = g.hovered?.() ?? -1;
      if (h >= 0) {
        choose(h, false);
        return true;
      }
      if (flashId && where.has(flashId)) {
        choose(where.get(flashId), false);
        return true;
      }
      const top = indexNodes()[0];
      if (top && where.has(top.id)) {
        choose(where.get(top.id), true);
        return true;
      }
      return false;
    },
    find(m) {
      const words = plain(m.text).split(' ').filter(Boolean);
      const phrase = words.join(' ');
      const ALONE_RE = /^(?:alone|standing alone|stand alone|unlinked|orphans?|isolated|no links?|no ties?)$/;
      names ??= nodes.map(n => plain(n.label));
      folderNames ??= folderRegions.map(f => plain(f.title));
      const fHits = words.length
        ? folderRegions.map((f, idx) => ({ f, p: folderNames[idx] })).filter(({ p }) => words.every(w => p.includes(w)))
        : [];
      fHits.sort((a, b) => (a.p.startsWith(words[0]) ? 0 : 1) - (b.p.startsWith(words[0]) ? 0 : 1) || b.f.members.length - a.f.members.length);
      const hits = words.length ? nodes.map((_, i) => i).filter(i => words.every(w => names[i].includes(w))) : [];
      const starts = i => (names[i].startsWith(words[0]) ? 0 : 1);
      hits.sort((a, b) => starts(a) - starts(b) || (nodes[b].weight || 0) - (nodes[a].weight || 0));
      const seenHit = new Set(hits);
      if (words.length && ALONE_RE.test(phrase)) {
        const orphans = nodes
          .map((n, i) => (n && n.type === 'note' && String(n.id || '').startsWith('note:') && touching[i].length === 0 ? i : -1))
          .filter(i => i >= 0 && !seenHit.has(i))
          .sort((a, b) => String(nodes[a].folder || '').localeCompare(String(nodes[b].folder || '')) || String(nodes[a].label || '').localeCompare(String(nodes[b].label || '')));
        for (const i of orphans) {
          seenHit.add(i);
          hits.push(i);
        }
      }
      if (words.length && Array.isArray(m.extraIds) && m.extraIds.length) {
        for (const id of m.extraIds) {
          const i = where.get(id);
          if (i !== undefined && !seenHit.has(i)) {
            seenHit.add(i);
            hits.push(i);
          }
        }
      }
      const litSet = new Set(hits);
      for (const { f } of fHits) for (const mi of f.members) litSet.add(mi);
      regionLit = false;
      g.light(words.length ? litSet : null);
      const foundFolders = fHits.map(({ f }) => ({ id: f.id, title: f.title, kind: f.kind, by: f.by, year: f.year, cluster: f.cluster }));
      const total = foundFolders.length + hits.length;
      const cap = Math.max(FOUND, Math.min(2000, Number(m.limit) || FOUND));
      const merged = [...foundFolders, ...hits.slice(0, Math.max(0, cap - foundFolders.length)).map(about)].slice(0, cap);
      say({ type: 'graph.found', text: m.text, total, nodes: merged });
    },
    go(m) {
      if (where.has(m.id)) {
        regionLit = false;
        choose(where.get(m.id), true);
        return;
      }
      const collapsed = collapsedChapterById.get(m.id);
      if (collapsed) {
        regionLit = false;
        const { workIdx, ch } = collapsed;
        if (chosenStrait) { chosenStrait = null; g.chooseStrait?.(null); }
        if (chosenLink >= 0) g.chooseLink((chosenLink = -1));
        chosenChapter = ch.id;
        g.choose((chosen = workIdx));
        beside();
        bring([workIdx]);
        say({ type: 'graph.select', node: chapterCardPayload(ch, workIdx) });
        return;
      }
      const f = folderById.get(m.id);
      if (!f || !f.members.length) return false;
      const had = chosen >= 0 || chosenLink >= 0;
      if (chosenLink >= 0) g.chooseLink((chosenLink = -1));
      if (chosen >= 0) g.choose((chosen = -1));
      beside();
      if (had) say({ type: 'graph.select', node: null });
      regionLit = true;
      g.light(new Set(f.members));
      bring(f.members);
    },
    link(m) {
      if (!edges[m.id]) return false;
      chooseLink(Number(m.id));
    },
    clear: m => void clear({ back: !!m.back, quiet: true }),
    room(m) {
      Object.keys(room).forEach(side => (room[side] = Math.max(0, Number(m[side]) || 0)));
      if (Array.isArray(m.keep)) keepBoxes = m.keep.filter(b => Array.isArray(b) && b.length === 4);
      // The page's own leaves, such as the legend, end above what the app shows at the foot.
      document.documentElement.style.setProperty('--foot', `${room.bottom}px`);
      document.documentElement.dataset.light = m.night ? 'night' : 'day';
      g.below?.(room.bottom, room.line);
      beside();
      freed();
    },
    whole,
    nearer: () => zoom(1.5),
    further: () => zoom(1 / 1.5),
    index: () => void say({ type: 'graph.index', nodes: indexNodes() }),
    pan: m => void move(Number(m.dx) || 0, Number(m.dy) || 0),
    open: m => {
      if (!m.id || !where.has(m.id)) return false;
      open(where.get(m.id));
    },
    orphans(m) {
      cancelOpening();
      cancelFlash(false);
      const want = m.on !== false;
      if (!want) {
        if (orphansShowing) clear({ back: true, quiet: true });
        say({ type: 'graph.orphans', nodes: null, total: 0 });
        return true;
      }
      chosenChapter = null;
      if (localState) { localState = null; g.local?.(-1, 0); say({ type: 'graph.local', id: null, depth: 0 }); }
      if (chosenStrait) { chosenStrait = null; g.chooseStrait?.(null); }
      if (chosenLink >= 0) g.chooseLink((chosenLink = -1));
      if (chosen >= 0) g.choose((chosen = -1));
      regionLit = false;
      before ??= snapNow();
      const list = orphanIndices();
      orphansShowing = true;
      beside();
      g.light(list.length ? new Set(list) : new Set());
      g.orphans?.(list);
      if (list.length) bring(list);
      else { g.whole(); freed(); }
      say({ type: 'graph.orphans', nodes: orphanPayload(list), total: list.length });
      return true;
    },
    local(m) {
      cancelOpening();
      cancelFlash(false);
      const depth = Math.max(0, Math.min(2, Number(m.depth) || 0));
      if (!depth || !g.local) {
        if (localState) {
          localState = null;
          g.local?.(-1, 0);
          say({ type: 'graph.local', id: null, depth: 0 });
        }
        return true;
      }
      const idx = m.id && where.has(m.id) ? where.get(m.id) : chosen;
      if (idx == null || idx < 0 || idx >= nodes.length) return false;
      if (orphansShowing) { orphansShowing = false; g.orphans?.(null); g.light(null); }
      if (chosenStrait) { chosenStrait = null; g.chooseStrait?.(null); }
      if (chosenLink >= 0) g.chooseLink((chosenLink = -1));
      before ??= snapNow();
      away = true;
      if (chosen !== idx) {
        chosenChapter = null;
        g.choose((chosen = idx));
        beside();
        say({ type: 'graph.select', node: nodeCardPayload(idx), localDepth: depth });
      }
      localState = { idx, id: nodes[idx].id, depth };
      g.local(idx, depth, free());
      freed();
      say({ type: 'graph.local', id: about(idx).id, depth });
      return true;
    },
  };
  const STEPS = { ArrowLeft: [-0.12, 0], ArrowRight: [0.12, 0], ArrowUp: [0, -0.12], ArrowDown: [0, 0.12] };
  answer = e => {
    if (STEPS[e.key]) move(...STEPS[e.key]);
    else if (e.key === '+' || e.key === '=') zoom(1.35);
    else if (e.key === '-') zoom(1 / 1.35);
    else if (e.key === '0') whole();
    else if (e.key === 'i' || e.key === 'I') does.inspect();
    else if (e.key === 'Enter' && (chosenChapter || chosen >= 0)) {
      if (chosenChapter) {
        const snap = before ? { view: before.view, away: before.away, size: before.size } : snapNow();
        say({ type: 'graph.open', id: chosenChapter, view: snap.view, away: snap.away, size: snap.size });
      }
      else openWithMotion(chosen);
    }
    else if (e.key === 'Escape') {
      if (clear({ back: true })) return true;
      if (away) {
        whole();
        return true;
      }
      return false;
    }
    else return false;
    wake();
    return true;
  };

  Object.assign((window.graph ??= {}), {
    view: g.view,
    size: () => [innerWidth, innerHeight],
    beforeView: () => (before ? { view: before.view, away: before.away, size: before.size } : null),
    at: g.at,
    resting: g.sched.isResting,
    legend: () => !!legend(),
    away: () => away,
    flashing: () => flashId,
    openThreshold: 6,
    picture: how => pictureOf(g.sched, how),
    lit: () => (chosenLink >= 0 ? [about(edges[chosenLink].source), about(edges[chosenLink].target)] : chosen >= 0 ? [about(chosen)] : flashId && where.has(flashId) ? [about(where.get(flashId))] : []),
  });
  say({ type: 'graph.ready', index: indexNodes() });
  return {
    /** Single press: opens openable targets >= 6 px directly; zooms nearer for < 6 px dots; inspects links or clears on empty space. */
    pressed(i, x, y, opts = {}) {
      cancelFlash(true);
      if (i >= 0) {
        if (opts.size != null && opts.size < 6 && !g.atMaxZoom?.()) {
          zoomNear(1.85, x, y);
          return;
        }
        if (opts.openable !== false && isOpenable(i)) {
          openWithMotion(i, x, y);
          return;
        }
        return choose(i, false, Number.isFinite(x) && Number.isFinite(y) ? { x, y } : null);
      }
      const k = g.pickLink(x, y);
      if (k >= 0) chooseLink(k);
      else clear();
    },
    /** Right press: opens the inspect card for a thing or link without navigating away. */
    inspect(i, x, y) {
      cancelOpening();
      cancelFlash(false);
      if (i >= 0) {
        choose(i, false, Number.isFinite(x) && Number.isFinite(y) ? { x, y } : null);
        wake();
        return;
      }
      const k = g.pickLink(x, y);
      if (k >= 0) chooseLink(k);
      else clear();
      wake();
    },
    /** Double press: opens an openable target (no duplicate open), or zooms nearer on clusters/empty space (resets at max zoom). */
    doublePressed(i, x, y, opts = {}) {
      if (opening) return;
      if (i >= 0 && opts.openable !== false && isOpenable(i) && !(opts.size != null && opts.size < 6)) {
        openWithMotion(i, x, y, { instant: true });
        return;
      }
      if (g.atMaxZoom?.()) {
        whole();
        wake();
        return;
      }
      zoomNear(1.85, x, y);
    },
    opened: (i, x, y) => openWithMotion(i, x, y, { instant: true }),
    chooseStrait,
    /** A press that chooses nothing took you somewhere. */
    went,
    /** Another one took you back to where you see all of it. */
    home,
    free,
    keep: () => keepBoxes,
    /** With every picture: the ring goes where the thing goes. */
    ring,
    /** Updates the live graph in place without remounting the frame. */
    update(nextGraph, { renamedTo } = {}) {
      const oldChosenChapter = chosenChapter;
      const oldChapterEntry = oldChosenChapter ? collapsedChapterById.get(oldChosenChapter) : null;
      const oldChapterJson = oldChapterEntry ? JSON.stringify(chapterCardPayload(oldChapterEntry.ch, oldChapterEntry.workIdx)) : null;
      const oldChosenId = !oldChosenChapter && chosen >= 0 ? nodes[chosen]?.id || null : null;
      const oldNodeJson = !oldChosenChapter && chosen >= 0 && nodes[chosen] ? JSON.stringify(nodeCardPayload(chosen)) : null;
      const oldLink = chosenLink >= 0 && edges[chosenLink]
        ? {
            srcId: nodes[edges[chosenLink].source]?.id || null,
            tgtId: nodes[edges[chosenLink].target]?.id || null,
            kind: edges[chosenLink].kind,
            json: JSON.stringify(linkCardPayload(chosenLink)),
          }
        : null;
      const oldStrait = chosenStrait && g.straitPayload
        ? { strait: chosenStrait, json: JSON.stringify(g.straitPayload(chosenStrait, { about, aboutLink })) }
        : null;
      const mapId = id => (id && renamedTo?.get(id) ? renamedTo.get(id) : id);
      const mappedId = mapId(oldChosenId);
      g.graph = nextGraph;
      rebuildGraph(nextGraph);
      names = null;
      folderNames = null;
      if (oldChosenChapter) {
        if (where.has(oldChosenChapter)) {
          chosenChapter = null;
          chosen = where.get(oldChosenChapter);
          say({ type: 'graph.select', node: nodeCardPayload(chosen), refresh: true });
        } else if (collapsedChapterById.has(oldChosenChapter)) {
          const nextEntry = collapsedChapterById.get(oldChosenChapter);
          chosen = nextEntry.workIdx;
          chosenChapter = oldChosenChapter;
          const nextPayload = chapterCardPayload(nextEntry.ch, nextEntry.workIdx);
          if (JSON.stringify(nextPayload) !== oldChapterJson) {
            say({ type: 'graph.select', node: nextPayload, refresh: true });
          }
        } else {
          chosenChapter = null;
          chosen = -1;
          say({ type: 'graph.select', node: null });
        }
      } else if (mappedId && where.has(mappedId)) {
        chosen = where.get(mappedId);
        const nextPayload = nodeCardPayload(chosen);
        if (JSON.stringify(nextPayload) !== oldNodeJson) {
          say({ type: 'graph.select', node: nextPayload, refresh: true });
        }
      } else {
        chosen = -1;
        if (oldChosenId) say({ type: 'graph.select', node: null });
      }
      if (oldLink) {
        const ms = mapId(oldLink.srcId), mt = mapId(oldLink.tgtId);
        const si = ms && where.has(ms) ? where.get(ms) : -1;
        const ti = mt && where.has(mt) ? where.get(mt) : -1;
        let nextLinkIdx = -1;
        if (si >= 0 && ti >= 0) {
          for (let k = 0; k < edges.length; k++) {
            const e = edges[k];
            const samePair = (e.source === si && e.target === ti) || (e.source === ti && e.target === si);
            if (!samePair) continue;
            if (e.kind === oldLink.kind) { nextLinkIdx = k; break; }
            if (nextLinkIdx < 0) nextLinkIdx = k;
          }
        }
        chosenLink = nextLinkIdx;
        g.chooseLink(chosenLink);
        if (chosenLink >= 0) {
          const nextLinkPayload = linkCardPayload(chosenLink);
          if (JSON.stringify(nextLinkPayload) !== oldLink.json) {
            say({ type: 'graph.link', link: nextLinkPayload, refresh: true });
          }
        } else {
          say({ type: 'graph.select', node: null });
        }
      } else if (chosenLink >= edges.length) {
        chosenLink = -1;
      }
      if (oldStrait) {
        const nextStrait = g.remapStrait?.(oldStrait.strait) || null;
        chosenStrait = nextStrait;
        if (chosenStrait) {
          const nextStraitPayload = g.straitPayload(chosenStrait, { about, aboutLink });
          if (JSON.stringify(nextStraitPayload) !== oldStrait.json) {
            say({ type: 'graph.strait', strait: nextStraitPayload, refresh: true });
          }
        } else {
          g.chooseStrait?.(null);
          beside();
          say({ type: 'graph.select', node: null });
        }
      }
      if (orphansShowing) {
        const list = orphanIndices();
        g.light(list.length ? new Set(list) : new Set());
        g.orphans?.(list);
        say({ type: 'graph.orphans', nodes: orphanPayload(list), total: list.length, refresh: true });
      }
      if (localState) {
        const mappedLocal = mapId(localState.id);
        if (mappedLocal && where.has(mappedLocal)) {
          localState = { idx: where.get(mappedLocal), id: mappedLocal, depth: localState.depth };
          g.local?.(localState.idx, localState.depth, free());
          say({ type: 'graph.local', id: about(localState.idx).id, depth: localState.depth });
        } else {
          localState = null;
          g.local?.(-1, 0);
          say({ type: 'graph.local', id: null, depth: 0 });
        }
      }
      say({ type: 'graph.index', nodes: indexNodes() });
    },
  };
}
