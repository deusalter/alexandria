// What is said of the graph to an agent: nothing of a group in which something is kept from agents.
import { getCachedGraph } from './graph-cache.mjs';
import { filesOf } from './notes/moved-outside.mjs';
import { saidByPage } from './memory/as-given.mjs';
import { exclusionsForAgents, loadArchiveExclusionMap, matchExclusion } from './memory/index.mjs';

/** The groups of the graph that nothing is said of, by their place: one of their things is kept from agents. */
export async function privateGroups(archiveDir, graph) {
  const exclusions = await exclusionsForAgents(archiveDir),
    out = new Set();
  if (!exclusions.items.length) return out;
  const map = await loadArchiveExclusionMap(archiveDir),
    notes = await filesOf(archiveDir).catch(() => null),
    there = new Set(notes?.names),
    // A note that is not there any more: what was private under that name may be so under another one by now.
    gone = ref => (!notes && ref.startsWith('note-folder:')) || ref.startsWith('note:') && !there.has(ref.slice('note:'.length)),
    shut = ref => Boolean(ref && (gone(ref) || matchExclusion(exclusions, ref, {}, map)));
  graph.clusters.forEach((c, i) => {
    if ((c.workIds || []).some(shut) || (c.folders || []).some(f => shut(`note-folder:${f || '.'}`))) out.add(i);
  });
  for (const [i, n] of graph.nodes.entries()) {
    if (i % 200 === 199) await new Promise(setImmediate); // others get their turn: a graph has thousands of notes
    if (!out.has(n.cluster || 0) && shut(n.ref || n.id)) out.add(n.cluster || 0);
  }
  return out;
}

/** What the page tells an agent of itself, as far as it speaks of the graph. As soon as anything is private: only the
    names of groups that are open now, not what the graph says of itself (it names every group and whatever is selected
    in it, as they were when it was drawn), and the place without what is open there. → { state, excluded }, the groups
    left out for your own record. */
export async function stateForAgents(archiveDir, its) {
  const { state, excluded } = await openState(archiveDir, its);
  return { state: saidByPage(state), excluded };
}
async function openState(archiveDir, state) {
  if (!state || typeof state !== 'object' || !(await exclusionsForAgents(archiveDir)).items.length) return { state, excluded: [] };
  const { motifs, graphDescription: _, handDescription, ...out } = state;
  if (typeof handDescription === 'string') out.handDescription = handDescription.replace(/^(place: \S+) \(.*\)$/m, '$1');
  if (!Array.isArray(motifs)) return { state: out, excluded: [] };
  const graph = await getCachedGraph(archiveDir),
    withheld = await privateGroups(archiveDir, graph),
    nameOf = i => String(graph.clusters[i].name || '').trim(),
    shut = new Set([...withheld].map(nameOf)),
    open = new Set(graph.clusters.map((_c, i) => nameOf(i)).filter(name => !shut.has(name)));
  out.motifs = motifs.filter(m => typeof m === 'string' && open.has(m.trim()));
  return { state: out, excluded: [...withheld].slice(0, 30).map(i => ({ ref: graph.clusters[i].id, title: nameOf(i) })) };
}
