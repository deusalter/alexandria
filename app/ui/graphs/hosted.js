/* How a graph behaves inside the app: the same in all five. docs/design/mind.md says why.
   The page draws; the app holds everything written around it (Find, the card, the join). They speak by postMessage.
   A node goes by its id in the archive, a link by its place in the graph's list of edges.

   From the app, answered with { type: 'graph.controlled', op, ok }:
     { type: 'graph.control', op: 'light', ids }     these stand out and the rest recedes; ids null: as it was
     { type: 'graph.control', op: 'find', text }     lights everything called so, and answers graph.found; '': as it was
     { type: 'graph.control', op: 'go', id }         chooses it and brings it into view
     { type: 'graph.control', op: 'link', id }       chooses a link and brings both of its ends into view
     { type: 'graph.control', op: 'clear', back }    nothing is chosen; back: and the view is the one you had before
     { type: 'graph.control', op: 'room', left, top, right, bottom, night }   how much of each side the app is covering, and whether it is dark
     { type: 'graph.control', op: 'whole' | 'nearer' | 'further' }
     { type: 'graph.control', op: 'rest', id }       shows what a link stands on, without choosing it; id null: no more
     { type: 'graph.control', op: 'says', id, says } the answer to graph.rest: one or two of { words, of }, the first of them the source's
     { type: 'graph.control', op: 'legend', on }     the page opens or closes it; here the keyboard goes to it
   To the app:
     { type: 'graph.ready' }                         from here on it answers
     { type: 'graph.select', node }                  what you pressed, with what it is tied to; null: nothing
     { type: 'graph.found', text, total, nodes }     what is called so, the best of it first
     { type: 'graph.link', link }                    a link you pressed, with both ends and why it is there
     { type: 'graph.rest', link }                    the pointer rests on a link, or the keys have come to it: what does it stand on?
     { type: 'graph.open', id }                      Enter, or a double press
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
     between(x, y)              the links a line between two books stands for, when that is what is under the pointer; or nothing
     ink()                      [ink, halo] that can be read on what an agent composed, or nothing when it wears nothing */
import { pictureOf } from './picture.js';
import { createSaid } from './said.js';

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
const OURS = ['light', 'find', 'go', 'link', 'rest', 'says', 'clear', 'room', 'whole', 'nearer', 'further', 'index', 'pan'];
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
  const { nodes, edges } = g.graph;
  wake = () => g.sched.wake();
  watchLegend();
  const where = new Map();
  nodes.forEach((n, i) => {
    if (n.ref) where.set(n.ref, i);
    where.set(n.id, i);
  });
  const touching = nodes.map(() => []);
  edges.forEach((e, k) => {
    touching[e.source].push(k);
    touching[e.target].push(k);
  });
  const room = { left: 0, top: 0, right: 0, bottom: 0 };
  const free = () => ({
    x: room.left,
    y: room.top,
    w: Math.max(80, innerWidth - room.left - room.right),
    h: Math.max(80, innerHeight - room.top - room.bottom),
  });
  const plain = text =>
    String(text || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, ' ')
      .trim();
  let names = null; // what each node is called, for finding
  let chosen = -1,
    chosenLink = -1,
    before = null; // the view you had when you began to follow something

  const about = i => {
    const n = nodes[i];
    return { id: n.ref || n.id, title: n.label, kind: n.type, by: n.provenance, year: n.year || null, cluster: n.cluster };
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
  const bring = list => {
    before ??= g.view();
    g.bring(list, free());
    freed();
  };
  // The card is open while something is chosen, however it was chosen and wherever the view goes then.
  const freed = () => g.freed && (chosen >= 0 || chosenLink >= 0) && g.freed(free());
  const whole = () => {
    g.whole();
    freed();
  };
  addEventListener('resize', freed);
  // The app's card is there while something is chosen: the legend stands beside it.
  const beside = () => document.documentElement.style.setProperty('--beside', `${chosen >= 0 || chosenLink >= 0 ? room.right : 0}px`);

  function choose(i, seek = false) {
    noMore();
    if (chosenLink >= 0) g.chooseLink((chosenLink = -1));
    g.choose((chosen = i));
    beside();
    if (seek) bring([i]);
    else freed();
    const ties = touching[i].toSorted((a, b) => edges[b].weight - edges[a].weight);
    const tie = k => ({ ...aboutLink(k), to: about(edges[k].source === i ? edges[k].target : edges[k].source) });
    say({ type: 'graph.select', node: { ...about(i), tied: ties.length, ties: ties.slice(0, TIES).map(tie) } });
  }
  function chooseLink(k) {
    noMore();
    if (chosen >= 0) g.choose((chosen = -1));
    g.chooseLink((chosenLink = k));
    beside();
    bring([edges[k].source, edges[k].target]);
    say({ type: 'graph.link', link: { ...aboutLink(k), source: about(edges[k].source), target: about(edges[k].target) } });
  }
  /** Lets go of what is chosen. True if something was. */
  function clear({ back = false, quiet = false } = {}) {
    noMore();
    const had = chosen >= 0 || chosenLink >= 0;
    if (chosenLink >= 0) g.chooseLink((chosenLink = -1));
    if (chosen >= 0) g.choose((chosen = -1));
    beside();
    if (back && before) g.giveBack(before);
    before = null;
    if (had && !quiet) say({ type: 'graph.select', node: null });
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
  const open = i => i >= 0 && say({ type: 'graph.open', id: about(i).id });

  /* What a line stands on. Between two books that is a discovery, or a reason; what stands one after the other in a book
     says nothing. A line that stands for many shows the strongest of them, a discovery before anything else. */
  const SAYS = ['bridges', 'echoes', 'inferred', 'cites'];
  const tells = k => !!edges[k] && (!!edges[k].discovery || (!!edges[k].why && SAYS.includes(edges[k].kind) && nodes[edges[k].source].cluster !== nodes[edges[k].target].cluster));
  const strongest = list => list.reduce((best, k) => (!tells(k) || (best >= 0 && (Number(!!edges[k].discovery) - Number(!!edges[best].discovery) || (edges[k].weight || 0) - (edges[best].weight || 0)) <= 0) ? best : k), -1);
  function lineAt(x, y) {
    const k = g.pickLink(x, y);
    return k >= 0 ? k : strongest(g.between?.(x, y) || []);
  }
  const said = createSaid();
  let resting = -1, // the link whose words are there or are asked for
    spot = null, // where on it
    still = 0;
  function rest(k, at) {
    clearTimeout(still);
    if (k === resting) return;
    if (resting >= 0) said.hide();
    resting = k;
    spot = at;
    if (k >= 0) say({ type: 'graph.rest', link: { ...aboutLink(k), source: about(edges[k].source), target: about(edges[k].target) } });
  }
  const noMore = () => rest(-1);
  addEventListener('pointermove', e => {
    clearTimeout(still);
    if (e.buttons || e.pointerType === 'touch' || chosenLink >= 0) return noMore();
    if (resting >= 0 && spot && Math.hypot(e.clientX - spot[0], e.clientY - spot[1]) < 5) return;
    const over = e.target.closest?.('#legend') ? null : [e.clientX, e.clientY];
    if (resting >= 0 && (!over || lineAt(...over) !== resting)) noMore();
    if (over)
      still = setTimeout(() => {
        const k = lineAt(...over);
        if (k < 0 || !tells(k)) return;
        const near = [edges[k].source, edges[k].target].map(i => g.at(i)).some(p => p && Math.hypot(p[0] - over[0], p[1] - over[1]) < 14);
        if (!near) rest(k, over); // at its end it is the thing that is meant
      }, 160);
  }, { passive: true });
  for (const what of ['pointerdown', 'wheel', 'resize', 'blur']) addEventListener(what, noMore, { passive: true });
  document.documentElement.addEventListener('pointerleave', noMore);
  /** In the middle of what can be seen of it. */
  function middleOf(k) {
    const f = free(),
      ends = [edges[k].source, edges[k].target].map(i => g.at(i)).filter(Boolean),
      at = ends.length ? [0, 1].map(q => ends.reduce((s, p) => s + p[q], 0) / ends.length) : [f.x + f.w / 2, f.y + f.h / 2];
    return [Math.max(f.x + 40, Math.min(f.x + f.w - 40, at[0])), Math.max(f.y + 40, Math.min(f.y + f.h - 40, at[1]))];
  }

  does = {
    light(m) {
      const lit = Array.isArray(m.ids) ? new Set(m.ids.map(id => where.get(id)).filter(i => i !== undefined)) : null;
      g.light(lit);
      return !m.ids || lit.size > 0;
    },
    find(m) {
      const words = plain(m.text).split(' ').filter(Boolean);
      names ??= nodes.map(n => plain(n.label));
      const hits = words.length ? nodes.map((_, i) => i).filter(i => words.every(w => names[i].includes(w))) : [];
      const starts = i => (names[i].startsWith(words[0]) ? 0 : 1);
      hits.sort((a, b) => starts(a) - starts(b) || (nodes[b].weight || 0) - (nodes[a].weight || 0));
      g.light(words.length ? new Set(hits) : null);
      say({ type: 'graph.found', text: m.text, total: hits.length, nodes: hits.slice(0, FOUND).map(about) });
    },
    go(m) {
      if (!where.has(m.id)) return false;
      choose(where.get(m.id), true);
    },
    link(m) {
      if (!edges[m.id]) return false;
      chooseLink(Number(m.id));
    },
    rest(m) {
      const k = m.id == null ? -1 : Number(m.id);
      if (k >= 0 && (!tells(k) || chosenLink >= 0)) return noMore(), false;
      rest(k, k >= 0 ? middleOf(k) : null);
    },
    says(m) {
      if (Number(m.id) !== resting || !m.says?.length) return false;
      said.show(spot, [edges[resting].source, edges[resting].target].map(i => g.at(i)), m.says, free(), g.ink?.());
    },
    clear: m => void clear({ back: !!m.back, quiet: true }),
    room(m) {
      Object.keys(room).forEach(side => (room[side] = Math.max(0, Number(m[side]) || 0)));
      // The page's own leaves, such as the legend, end above what the app shows at the foot.
      document.documentElement.style.setProperty('--foot', `${room.bottom}px`);
      document.documentElement.dataset.light = m.night ? 'night' : 'day';
      g.below?.(room.bottom);
      beside();
      freed();
    },
    whole,
    nearer: () => g.zoom(1.5),
    further: () => g.zoom(1 / 1.5),
    index: () => void say({ type: 'graph.index', nodes: indexNodes() }),
    pan: m => void g.move(Number(m.dx) || 0, Number(m.dy) || 0),
  };
  const STEPS = { ArrowLeft: [-0.12, 0], ArrowRight: [0.12, 0], ArrowUp: [0, -0.12], ArrowDown: [0, 0.12] };
  answer = e => {
    noMore();
    if (STEPS[e.key]) g.move(...STEPS[e.key]);
    else if (e.key === '+' || e.key === '=') g.zoom(1.35);
    else if (e.key === '-') g.zoom(1 / 1.35);
    else if (e.key === '0') whole();
    else if (e.key === 'Enter' && chosen >= 0) open(chosen);
    else if (e.key === 'Escape') return clear({ back: true });
    else return false;
    wake();
    return true;
  };

  Object.assign((window.graph ??= {}), {
    view: g.view,
    at: g.at,
    line: (x, y) => (k => (tells(k) ? k : -1))(lineAt(x, y)),
    resting: g.sched.isResting,
    legend: () => !!legend(),
    picture: how => pictureOf(g.sched, how),
    lit: () => (chosenLink >= 0 ? [about(edges[chosenLink].source), about(edges[chosenLink].target)] : chosen >= 0 ? [about(chosen)] : []),
  });
  say({ type: 'graph.ready', index: indexNodes() });
  return {
    /** The pointer went down and up on node i, or on none: then a link under it, or nothing, which lets go. */
    pressed(i, x, y) {
      if (i >= 0) return choose(i);
      const k = lineAt(x, y);
      if (k >= 0) chooseLink(k);
      else clear();
    },
    opened: open,
    /** There is a line here that a press chooses: a link, or a line that stands for the ties between two books. */
    over: (x, y) => lineAt(x, y) >= 0,
    /** With every picture: the ring goes where the thing goes. */
    ring,
  };
}
