/* The key to a graph: its signs, and beside each what it is, in one to four words. It is made alike in all five.
   A graph draws its own signs and dresses the key as it is dressed itself; only what is in yours is named. */
const THINGS = {
  work: 'book',
  author: 'author',
  passage: 'chapter or passage',
  note: 'note in a margin',
  memory: 'day of yours',
  scene: 'chapter of yours',
  character: 'character',
  motif: 'motif',
  hypothesis: 'hypothesis',
  discovery: 'discovery',
};
const TIES = {
  contains: 'holds',
  wrote: 'wrote',
  annotates: 'annotates',
  cites: 'cites',
  links: 'links to',
  echoes: 'echoes',
  recalls: 'recalls',
  drafts: 'drafts',
  inferred: 'supposed by an agent',
  bridges: 'discovery',
};
const HANDS = { book: 'from a book', human: 'yours', claude: 'Claude’s', codex: 'Codex’s', antigravity: 'Antigravity’s' };

/** A thread from a note of yours to what it is tied to, as yours.js draws it. */
export const thread = (colour, halo) =>
  `<svg width="54" height="18" viewBox="0 0 54 18" fill="none" stroke-linecap="round"><path d="M3 14Q27 0 51 5" stroke="${halo}" stroke-opacity=".6" stroke-width="3.4"/><path d="M3 14Q27 0 51 5" stroke="${colour}" stroke-width="1.3"/></svg>`;

/** The signs of those that are there; those that share a sign share a line. */
function rows(names, there, sign) {
  const said = new Map();
  for (const [id, name] of Object.entries(names)) {
    const drawn = there.has(id) && sign?.(id);
    if (drawn) said.set(drawn, [...(said.get(drawn) || []), name]);
  }
  return [...said].map(([drawn, all]) => [drawn, all.join(', ')]);
}
const list = (what, all) =>
  all.length
    ? `<ul aria-label="${what}">${all.map(([sign, name]) => `<li><span class="sign" aria-hidden="true">${sign}</span>${name}</li>`).join('')}</ul>`
    : '';

/** It grows with the window, as the app does (--ax-scale). */
function grow() {
  const key = document.querySelector('#legend .key');
  if (key) key.style.zoom = Math.min(1.5, Math.max(1, 1 + (innerWidth - 1600) / 1920));
}
addEventListener('resize', grow);

/** graph: all of it, with your notes. name: the drawing's. thing, hand, tie: the sign (HTML) of a kind of thing, of whoever made it,
    of a kind of tie. things, ties: signs of its own, each with its name, before those. notes: how your notes are drawn, and
    strand: their ties, where they are drawn apart from the books. */
export function writeKey(graph, { name, thing, hand, tie, things = [], ties = [], notes, strand }) {
  const own = graph.clusters.map(c => c.kind === 'folder'),
    yours = n => own[n.cluster],
    nodes = graph.nodes.filter(n => !yours(n)),
    edges = strand ? graph.edges.filter(e => ![e.source, e.target].some(i => yours(graph.nodes[i]))) : graph.edges;
  const types = new Set(nodes.map(n => n.type)),
    makers = new Set([...(strand ? nodes : graph.nodes), ...edges].map(x => x.provenance)),
    kinds = new Set(edges.map(e => e.kind));
  const key = document.createElement('div');
  key.className = 'key';
  key.innerHTML =
    `<h2>${name}</h2><div class="signs">` +
    list('What a thing is', [
      ...(nodes.length ? things : []),
      ...rows(THINGS, types, thing),
      ...(nodes.length < graph.nodes.length ? [[notes, 'your notes']] : []),
    ]) +
    `<div>${list('How things are joined', [...(edges.length ? ties : []), ...rows(TIES, kinds, tie), ...(edges.length < graph.edges.length ? [[strand, 'ties of your notes']] : [])])}${list('Who made it', rows(HANDS, makers, hand))}</div></div>`;
  document.getElementById('legend').innerHTML = '<button type="button" class="shut" aria-label="Close">×</button>';
  document.getElementById('legend').append(key);
  grow();
}
