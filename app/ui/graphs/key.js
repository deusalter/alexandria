/* The key to a graph: its signs, and beside each what it is, in one to four words. It is made alike in all five.
   A graph draws its own signs and dresses the key as it is dressed itself; only what is in yours is named. */
const THINGS = {
  work: 'book',
  author: 'author',
  passage: 'chapter or passage',
  note: 'note',
  memory: 'memory',
  scene: 'chapter of yours',
  character: 'character',
  motif: 'motif',
  hypothesis: 'hypothesis',
  discovery: 'discovery',
};
const TIES = {
  contains: 'holds',
  wrote: 'wrote',
  annotates: 'is a note on',
  cites: 'cites',
  links: 'links to',
  echoes: 'echoes',
  recalls: 'recalls',
  drafts: 'drafts',
  inferred: 'supposed by an agent',
  bridges: 'discovery',
};
const HANDS = { book: 'a book', human: 'you', claude: 'Claude', codex: 'Codex', antigravity: 'Antigravity' };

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

/** name: the graph's. thing, hand, tie: the sign (HTML) of a kind of thing, of whoever made it, of a kind of tie.
    things, hands, ties: signs of its own, each with its name, before those. */
export function writeKey(graph, { name, thing, hand, tie, things = [], hands = [], ties = [] }) {
  const types = new Set(graph.nodes.map(n => n.type)),
    makers = new Set([...graph.nodes, ...graph.edges].map(x => x.provenance)),
    kinds = new Set(graph.edges.map(e => e.kind));
  const key = document.createElement('div');
  key.className = 'key';
  key.innerHTML =
    `<h2>${name}</h2><div class="signs"><div>` +
    list('What a thing is', [...things, ...rows(THINGS, types, thing)]) +
    list('Who made it', [...hands, ...rows(HANDS, makers, hand)]) +
    `</div>${list('How things are joined', [...ties, ...rows(TIES, kinds, tie)])}</div>`;
  document.getElementById('legend').innerHTML = '<button type="button" class="shut" aria-label="Close">×</button>';
  document.getElementById('legend').append(key);
  grow();
}
