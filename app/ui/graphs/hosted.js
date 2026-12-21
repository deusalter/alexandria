/* How a graph behaves inside the app: the same in all five. docs/design/mind.md says why.
   The page draws; the app holds everything written around it (Find, the card, the join). They speak by postMessage.

   From the app, answered with { type: 'graph.controlled', op, ok }:
     { type: 'graph.control', op: 'light', ids }     these stand out and the rest recedes; ids null: as it was
     { type: 'graph.control', op: 'go', id }         chooses it and brings it into view
     { type: 'graph.control', op: 'link', id }       chooses a link and brings both of its ends into view
     { type: 'graph.control', op: 'clear', back }    nothing is chosen; back: and the view is the one you had before
     { type: 'graph.control', op: 'whole' | 'nearer' | 'further' }
   To the app:
     { type: 'graph.select', node }                  what you pressed, with what it is tied to; null: nothing
     { type: 'graph.link', link }                    a link you pressed, with both ends and why it is there
     { type: 'graph.open', id }                      Enter, or a double press

   A page gives hosted() what it can do. Everything counts nodes and links by their place in its own lists:
     sched                      from rest.js
     node(i)                    { id, ref, label, kind, provenance, year, cluster }
     link(e)                    { id, source, target, kind, why, discovery, weight }: source and target are places
     indexOf(id)                the node with this id or ref, or -1
     linkOf(id)                 the link with this id, or -1
     linksOf(i)                 the links that touch node i
     choose(i)                  draws node i as chosen, with its links; -1: none
     chooseLink(e)              draws link e whole with both ends named, the rest receding; -1: none
     light(set)                 a Set of nodes that stand out while the rest recedes; null: as it was
     bring(places)              eases the camera until these nodes are in view and can be read
     view(), giveBack(view)     where the camera is; and easing back to exactly there
     move(dx, dy)               by a part of the window, 1 being all of it
     zoom(times)                about the middle of the window
     whole()                    all of it
     pickLink(x, y)             the link under the pointer, or -1 */
const Q = new URLSearchParams(location.search);
export const HOSTED = Q.get('hosted') === '1';
const TIES = 200; // more than anyone reads; the card says how many there are

/* Inside the app the page's own keys are silent. The app's come first (it listens while the key goes down
   through the page); the few that belong to a graph are answered below. A key the app sends on is let through. */
let answer = null;
if (HOSTED) {
  addEventListener('keydown', e => {
    if (!e.isTrusted) return;
    e.stopImmediatePropagation();
    if (answer && !e.ctrlKey && !e.metaKey && !e.altKey && answer(e)) e.preventDefault();
  });
  addEventListener('keyup', e => e.isTrusted && e.stopImmediatePropagation());
}

export function hosted(g) {
  let chosen = -1,
    chosenLink = -1,
    before = null; // the view you had when you began to follow something
  const say = message => window.parent.postMessage(message, location.origin);
  const about = i => {
    const n = g.node(i);
    return { id: n.ref || n.id, title: n.label || n.title || '', kind: n.kind, by: n.provenance, year: n.year ?? null, cluster: n.cluster ?? null };
  };
  const aboutLink = e => {
    const l = g.link(e);
    return { id: l.id ?? String(e), kind: l.kind, why: l.why || null, discovery: l.discovery || null, source: about(l.source), target: about(l.target) };
  };
  const remember = () => (before ??= g.view());

  /** Chooses a node. seek: also goes there. Tells the app. */
  function choose(i, { seek = false } = {}) {
    if (chosenLink >= 0) g.chooseLink((chosenLink = -1));
    chosen = i;
    g.choose(i);
    if (i < 0) return say({ type: 'graph.select', node: null });
    if (seek) {
      remember();
      g.bring([i]);
    }
    const links = [...g.linksOf(i)].sort((a, b) => (g.link(b).weight ?? 0) - (g.link(a).weight ?? 0));
    const ties = links.slice(0, TIES).map(e => {
      const l = g.link(e);
      return { link: l.id ?? String(e), kind: l.kind, why: l.why || null, discovery: l.discovery || null, to: about(l.source === i ? l.target : l.source) };
    });
    say({ type: 'graph.select', node: { ...about(i), ties, tied: links.length } });
  }
  function chooseLink(e) {
    remember();
    chosenLink = e;
    g.chooseLink(e);
    const { source, target } = g.link(e);
    g.bring([source, target]);
    say({ type: 'graph.link', link: aboutLink(e) });
  }
  /** Lets go of what is chosen. True if something was. */
  function clear({ back = false, quiet = false } = {}) {
    const had = chosen >= 0 || chosenLink >= 0;
    if (chosenLink >= 0) g.chooseLink((chosenLink = -1));
    if (chosen >= 0) g.choose((chosen = -1));
    if (back && before) g.giveBack(before);
    before = null;
    if (had && !quiet) say({ type: 'graph.select', node: null });
    return had;
  }
  const open = i => i >= 0 && say({ type: 'graph.open', id: about(i).id });

  const does = {
    light: m => (g.light(m.ids ? new Set(m.ids.map(g.indexOf).filter(i => i >= 0)) : null), true),
    go(m) {
      const i = g.indexOf(m.id);
      if (i >= 0) choose(i, { seek: true });
      return i >= 0;
    },
    link(m) {
      const e = g.linkOf(m.id);
      if (e >= 0) chooseLink(e);
      return e >= 0;
    },
    clear: m => (clear({ back: !!m.back, quiet: true }), true),
    whole: () => (g.whole(), true),
    nearer: () => (g.zoom(1.5), true),
    further: () => (g.zoom(1 / 1.5), true),
  };
  // Before the page's own listener, which answers for the operations that are not here.
  addEventListener(
    'message',
    e => {
      const m = e.data;
      if (e.source !== window.parent || !m || m.type !== 'graph.control' || !Object.hasOwn(does, m.op)) return;
      e.stopImmediatePropagation();
      let ok = false;
      try {
        ok = does[m.op](m);
      } catch (error) {
        console.error(error);
      }
      g.sched.wake();
      say({ type: 'graph.controlled', op: m.op, ok });
    },
    { capture: true },
  );

  answer = e => {
    const step = { ArrowLeft: [-0.12, 0], ArrowRight: [0.12, 0], ArrowUp: [0, -0.12], ArrowDown: [0, 0.12] }[e.key];
    if (step) g.move(...step);
    else if (e.key === '+' || e.key === '=') g.zoom(1.35);
    else if (e.key === '-') g.zoom(1 / 1.35);
    else if (e.key === '0') g.whole();
    else if (e.key === 'Enter' && chosen >= 0) open(chosen);
    else if (e.key === 'Escape') return clear({ back: true });
    else return false;
    g.sched.wake();
    return true;
  };

  /* What the pointer did, once the page has found that it was a press and not a drag.
     i: the node under it, or -1. A press on nothing lets go and leaves the view where it is. */
  return {
    pressed(i, x, y) {
      if (i >= 0) return choose(i);
      const e = g.pickLink(x, y);
      if (e >= 0) chooseLink(e);
      else clear();
    },
    opened: open,
  };
}
