// What is said of the graph to an agent: nothing of a group in which something is kept from agents.
import { getCachedGraph } from './graph-cache.mjs';
import { getExclusions, loadArchiveExclusionMap, matchExclusion } from './memory/index.mjs';

/** The groups of the graph that nothing is said of, by their place: one of their things is kept from agents. */
export async function privateGroups(archiveDir, graph) {
  const exclusions = await getExclusions(archiveDir),
    out = new Set();
  if (!exclusions.items.length) return out;
  const map = await loadArchiveExclusionMap(archiveDir),
    shut = ref => Boolean(ref && matchExclusion(exclusions, ref, {}, map));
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
    in it), and the place without what is open there. → { state, excluded }, the groups left out for your own record. */
export async function stateForAgents(archiveDir, state) {
  if (!state || typeof state !== 'object' || !(await getExclusions(archiveDir)).items.length) return { state, excluded: [] };
  const { motifs, graphDescription, handDescription, ...rest } = state,
    out = rest,
    excluded = [];
  if (typeof handDescription === 'string') out.handDescription = handDescription.replace(/^(place: \S+) \(.*\)$/m, '$1');
  if (motifs === undefined && graphDescription === undefined) return { state: out, excluded };
  const graph = await getCachedGraph(archiveDir),
    withheld = await privateGroups(archiveDir, graph),
    names = i => String(graph.clusters[i].name || '').trim(),
    shut = new Set([...withheld].map(names)),
    open = new Set(graph.clusters.map((_, i) => names(i)).filter(name => !shut.has(name)));
  const said = (Array.isArray(motifs) ? motifs : []).map(m => (typeof m === 'string' ? m.trim() : '')).filter(Boolean),
    left = said.filter(name => open.has(name));
  if (motifs !== undefined) out.motifs = left;
  if (graphDescription !== undefined && !withheld.size && left.length === said.length) out.graphDescription = graphDescription;
  for (const i of [...withheld].slice(0, 30)) excluded.push({ ref: graph.clusters[i].id, label: names(i) });
  return { state: out, excluded };
}
