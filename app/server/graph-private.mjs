// What is said of the graph to an agent: nothing of a group in which something is kept from agents.
import { getCachedGraph } from './graph-cache.mjs';
import { loadAllDiscoveries } from './connections/store.mjs';
import { withArchiveIndex } from './index-db.mjs';
import { filesOf } from './notes/moved-outside.mjs';
import { saidByPage } from './memory/as-given.mjs';
import { exclusionsForAgents, loadArchiveExclusionMap, matchExclusion } from './memory/index.mjs';

function refsOfSummon(s) {
  if (!s || typeof s !== 'object') return [];
  const out = [];
  const a = s.anchor;
  if (a && typeof a === 'object') {
    for (const r of [a.ref, a.workId, a.textId, a.block]) if (typeof r === 'string' && r.trim()) out.push(r.trim());
    if (Array.isArray(a.refs)) for (const r of a.refs) if (typeof r === 'string' && r.trim()) out.push(r.trim());
    if (Array.isArray(a.blockRefs)) for (const r of a.blockRefs) if (typeof r === 'string' && r.trim()) out.push(r.trim());
  }
  if (Array.isArray(s.residue?.crossrefs)) {
    for (const cr of s.residue.crossrefs) {
      if (typeof cr?.from === 'string' && cr.from.trim()) out.push(cr.from.trim());
      if (typeof cr?.to === 'string' && cr.to.trim()) out.push(cr.to.trim());
    }
  }
  return out;
}

function refsOfDiscovery(d) {
  if (!d || typeof d !== 'object') return [];
  const out = [];
  if (Array.isArray(d.nodes)) for (const dn of d.nodes) if (typeof dn?.ref === 'string' && dn.ref.trim()) out.push(dn.ref.trim());
  if (Array.isArray(d.sourceWorks)) for (const r of d.sourceWorks) if (typeof r === 'string' && r.trim()) out.push(r.trim());
  if (Array.isArray(d.sourceRefs)) for (const r of d.sourceRefs) if (typeof r === 'string' && r.trim()) out.push(r.trim());
  return out;
}

async function buildShutPredicate(archiveDir) {
  const exclusions = await exclusionsForAgents(archiveDir);
  if (!exclusions.items.length) return null;
  const [map, notes, discoveries, indexed] = await Promise.all([
    loadArchiveExclusionMap(archiveDir),
    filesOf(archiveDir).catch(() => null),
    loadAllDiscoveries(archiveDir).catch(() => []),
    withArchiveIndex(archiveDir, async (idx) => {
      await idx.sync();
      const summons = [];
      for (const r of idx.db.prepare('SELECT id, data_json FROM summons').all()) {
        try { summons.push({ id: r.id, ...JSON.parse(r.data_json) }); } catch {}
      }
      return { summons };
    }).catch(() => ({ summons: [] })),
  ]);
  const there = new Set(notes?.names);
  // A note that is not there any more: what was private under that name may be so under another one by now.
  const gone = ref => (!notes && ref.startsWith('note-folder:')) || (ref.startsWith('note:') && !there.has(ref.slice('note:'.length)));
  const baseShut = ref => Boolean(ref && (gone(ref) || matchExclusion(exclusions, ref, {}, map)));

  const derivedShut = new Set();
  for (const s of indexed.summons || []) {
    if (s?.id && refsOfSummon(s).some(baseShut)) derivedShut.add(s.id);
  }
  for (const d of discoveries || []) {
    if (d?.id && refsOfDiscovery(d).some(baseShut)) derivedShut.add(d.id);
  }
  if (map?.annotationToWork) {
    for (const [aid, info] of map.annotationToWork) {
      if (info.target && gone(info.target)) derivedShut.add(aid);
    }
  }
  return ref => Boolean(ref && (derivedShut.has(ref) || baseShut(ref)));
}

async function computeWithheld(graph, shut) {
  const out = new Set();
  if (!shut) return out;
  graph.clusters.forEach((c, i) => {
    if ((c.workIds || []).some(shut) || (c.folders || []).some(f => shut(`note-folder:${f || '.'}`))) out.add(i);
  });
  for (const [i, n] of graph.nodes.entries()) {
    if (i % 200 === 199) await new Promise(setImmediate); // others get their turn: a graph has thousands of notes
    if (!out.has(n.cluster || 0) && shut(n.ref || n.id)) out.add(n.cluster || 0);
  }
  return out;
}

/** The groups of the graph that nothing is said of, by their place: one of their things is kept from agents. */
export async function privateGroups(archiveDir, graph) {
  const shut = await buildShutPredicate(archiveDir);
  return computeWithheld(graph, shut);
}

/** A graph projection for agents: drops every closed item and withheld group, scrubs private metadata from
    withheld and partially-open groups, and when a merged point's note is closed while its manuscript character
    is open, restores the open character node in its manuscript group with only its non-note ties — so agents
    see every open part of the graph as if closed items did not exist. */
export async function graphForAgents(archiveDir, graph) {
  const shut = await buildShutPredicate(archiveDir);
  if (!shut) return { graph, withheld: new Set() };
  const isAtlas = Array.isArray(graph.lands);
  const graphNodes = Array.isArray(graph.nodes) ? graph.nodes : [];
  const graphEdges = Array.isArray(graph.edges) ? graph.edges : [];
  const graphClusters = Array.isArray(graph.clusters) ? graph.clusters : [];
  const withheld = isAtlas ? new Set() : await computeWithheld(graph, shut);

  // Propagate closed books/manuscripts along `contains` edges to unmerged characters or non-standard child refs
  // whose ids do not encode their owning work/manuscript id.
  const shutChildIdx = new Set();
  const shutParentQueue = [];
  for (let i = 0; i < graphNodes.length; i++) {
    const n = graphNodes[i];
    if (n && n.type === 'work' && shut(n.ref || n.id)) shutParentQueue.push(i);
  }
  if (shutParentQueue.length) {
    const childrenByParent = new Map();
    for (let i = 0; i < graphEdges.length; i++) {
      const e = graphEdges[i];
      if (!e || e.kind !== 'contains') continue;
      let list = childrenByParent.get(e.source);
      if (!list) {
        list = [];
        childrenByParent.set(e.source, list);
      }
      list.push(e.target);
    }
    const visitedParents = new Set(shutParentQueue);
    for (let qi = 0; qi < shutParentQueue.length; qi++) {
      const parentIdx = shutParentQueue[qi];
      for (const childIdx of childrenByParent.get(parentIdx) || []) {
        const cn = graphNodes[childIdx];
        if (!cn || cn.type === 'note') continue;
        const cref = String(cn.ref || cn.id || '');
        const needsParentShut =
          cn.type === 'character' ||
          (cn.type === 'passage' && !cref.startsWith('t-')) ||
          (cn.type === 'scene' && !cref.startsWith('ms-'));
        if (needsParentShut) shutChildIdx.add(childIdx);
        if (!visitedParents.has(childIdx) && (needsParentShut || shut(cref))) {
          visitedParents.add(childIdx);
          shutParentQueue.push(childIdx);
        }
      }
    }
  }

  // Also drop any graph node representing a question, discovery, or annotation linked directly to a shut node.
  for (let i = 0; i < graphEdges.length; i++) {
    const e = graphEdges[i];
    if (!e || (e.kind !== 'inferred' && e.kind !== 'annotates')) continue;
    const src = graphNodes[e.source];
    const tgt = graphNodes[e.target];
    if (!src || !tgt) continue;
    const sRef = String(src.ref || src.id || '');
    const tRef = String(tgt.ref || tgt.id || '');
    const isDerivedNode = src.type === 'discovery' || /^(?:s-|d-)/.test(sRef);
    const isShutNoteAnn = sRef.startsWith('a-') && tRef.startsWith('note:');
    if ((isDerivedNode || isShutNoteAnn) && (shut(tRef) || shutChildIdx.has(e.target))) {
      shutChildIdx.add(e.source);
    }
  }

  const newIdx = new Int32Array(graphNodes.length).fill(-1);
  const origSizeByCluster = new Uint32Array(graphClusters.length);
  const droppedInCluster = new Uint32Array(graphClusters.length);
  const droppedWorkIds = new Set();
  const noteLandIds = new Set();
  const unmerged = new Set();
  const nodes = [];
  for (let i = 0; i < graphNodes.length; i++) {
    const n = graphNodes[i];
    const ci = n.cluster || 0;
    if (ci < origSizeByCluster.length) origSizeByCluster[ci]++;
    const ref = n.ref || n.id;
    const isNoteRef = typeof ref === 'string' && ref.startsWith('note:');
    if (isAtlas && (isNoteRef || typeof n.folder === 'string') && n.land) noteLandIds.add(n.land);
    const isShut =
      shut(ref) ||
      shutChildIdx.has(i) ||
      (isAtlas && !isNoteRef && n.type === 'note' && typeof n.folder === 'string' && shut(`note-folder:${n.folder || '.'}`));
    if (isShut || withheld.has(ci)) {
      if (ci < droppedInCluster.length) droppedInCluster[ci]++;
      if (n.type === 'work' && ref) droppedWorkIds.add(ref);
      const ch = n.character;
      if (ch && !shut(ch.id) && !shut(ch.msId) && !withheld.has(ch.cluster || 0)) {
        newIdx[i] = nodes.length;
        unmerged.add(i);
        nodes.push({
          id: ch.id,
          index: nodes.length,
          label: ch.name,
          type: 'character',
          cluster: ch.cluster,
          ...(ch.land !== undefined ? { land: ch.land } : {}),
          weight: n.weight,
          year: ch.year,
          provenance: 'human',
          ref: ch.id,
          degree: 0,
          x: n.x,
          y: n.y,
        });
      }
      continue;
    }
    const { character: _ch, ...cleanNode } = n;
    newIdx[i] = nodes.length;
    nodes.push({ ...cleanNode, index: nodes.length, degree: 0 });
  }
  const edges = [];
  for (let i = 0; i < graphEdges.length; i++) {
    const e = graphEdges[i];
    if (e.discovery && shut(e.discovery)) continue;
    const s = newIdx[e.source];
    const t = newIdx[e.target];
    if (s < 0 || t < 0) continue;
    if ((unmerged.has(e.source) || unmerged.has(e.target)) && e.noteEdge) continue;
    const { noteEdge: _ne, ...cleanEdge } = e;
    edges.push({ ...cleanEdge, source: s, target: t });
    nodes[s].degree++;
    nodes[t].degree++;
  }

  const sizes = new Int32Array(graphClusters.length);
  const openFoldersByCluster = new Map();
  const openSubfoldersByCluster = new Map();
  for (const n of nodes) {
    const ci = n.cluster || 0;
    if (ci < sizes.length) sizes[ci]++;
    const ref = n.ref || n.id;
    if (n.type === 'note' && (typeof n.folder === 'string' || (typeof ref === 'string' && ref.startsWith('note:')))) {
      const fp = typeof n.folder === 'string' ? n.folder : '';
      let fset = openFoldersByCluster.get(ci);
      if (!fset) {
        fset = new Set();
        openFoldersByCluster.set(ci, fset);
      }
      fset.add(fp);
      if (n.subName) {
        let sm = openSubfoldersByCluster.get(ci);
        if (!sm) {
          sm = new Map();
          openSubfoldersByCluster.set(ci, sm);
        }
        let rec = sm.get(n.subName);
        if (!rec) {
          rec = { name: n.subName, path: fp, count: 0 };
          sm.set(n.subName, rec);
        }
        rec.count += 1;
      }
    }
  }
  for (let ci = 0; ci < graphClusters.length; ci++) {
    const c = graphClusters[ci];
    if (sizes[ci] === 0 && (origSizeByCluster[ci] > 0 || (c?.size || 0) > 0 || droppedInCluster[ci] > 0)) {
      withheld.add(ci);
    }
  }

  const clusters = graphClusters.map((c, ci) => {
    if (withheld.has(ci)) {
      return {
        id: `c-withheld-${ci}`,
        index: c.index ?? ci,
        name: '',
        motif: null,
        size: 0,
        keywords: [],
        x: c.x,
        y: c.y,
        r: 0,
      };
    }
    const next = { ...c, size: sizes[ci] };
    if (Array.isArray(c.workIds)) {
      const kept = c.workIds.filter(wid => !shut(wid) && !droppedWorkIds.has(wid));
      if (kept.length) next.workIds = kept;
      else delete next.workIds;
    }
    if (Array.isArray(c.folders)) {
      const seen = openFoldersByCluster.get(ci);
      const kept = c.folders.filter(f => !shut(`note-folder:${f || '.'}`) && (!seen || seen.has(f)));
      if (kept.length) next.folders = kept;
      else delete next.folders;
    }
    if (typeof c.folder === 'string' && c.folder && shut(`note-folder:${c.folder}`)) {
      delete next.folder;
    }
    if (Array.isArray(c.subfolders)) {
      const sm = openSubfoldersByCluster.get(ci);
      const kept = sm ? [...sm.values()].sort((a, b) => b.count - a.count || (a.name < b.name ? -1 : 1)) : [];
      if (kept.length) next.subfolders = kept;
      else delete next.subfolders;
    }
    if (droppedInCluster[ci] > 0 && Array.isArray(c.keywords)) {
      next.keywords = [];
    }
    return next;
  });

  let workChapters = graph.workChapters;
  if (workChapters && typeof workChapters === 'object') {
    const filtered = Object.create(null);
    for (const [wid, list] of Object.entries(workChapters)) {
      if (shut(wid) || droppedWorkIds.has(wid)) continue;
      if (!Array.isArray(list)) continue;
      const kept = list.filter(ch => ch && !shut(ch.id));
      if (kept.length) filtered[wid] = kept;
    }
    workChapters = filtered;
  }

  let ground = graph.ground;
  if (ground && Array.isArray(ground.books)) {
    const books = ground.books.filter(b => b && !shut(b.id));
    const unopenedChapters = books.reduce((acc, b) => acc + (Number(b.chapters) || 0), 0);
    ground = { ...ground, unopenedBooks: books.length, unopenedChapters, books };
  }

  let lands;
  if (isAtlas) {
    const byId = new Map(graph.lands.map(l => [l.id, l]));
    // Mark ancestor lands of any note land as note-folder lands too.
    for (const lid of [...noteLandIds]) {
      let cur = byId.get(lid)?.parent;
      while (cur !== null && cur !== undefined && byId.has(cur)) {
        noteLandIds.add(cur);
        cur = byId.get(cur).parent;
      }
    }
    const counts = new Map();
    for (const n of nodes) {
      let cur = n.land;
      while (cur !== null && cur !== undefined && byId.has(cur)) {
        counts.set(cur, (counts.get(cur) || 0) + 1);
        cur = byId.get(cur).parent;
      }
    }
    const keptLandIds = new Set();
    for (const l of graph.lands) {
      if ((counts.get(l.id) || 0) <= 0) continue;
      if (noteLandIds.has(l.id) && shut(`note-folder:${l.id}`)) continue;
      keptLandIds.add(l.id);
    }
    lands = graph.lands
      .filter(l => keptLandIds.has(l.id))
      .map(l => ({
        ...l,
        parent: l.parent && keptLandIds.has(l.parent) ? l.parent : null,
        notes: counts.get(l.id),
      }));
  }

  const stats =
    graph.stats && typeof graph.stats === 'object'
      ? {
          ...graph.stats,
          nodes: nodes.length,
          edges: edges.length,
          real: nodes.length,
          clusters: clusters.filter(c => c.size > 0).length,
        }
      : graph.stats;
  const left =
    graph.left && typeof graph.left === 'object' && ground
      ? { ...graph.left, unopenedBooks: ground.unopenedBooks }
      : graph.left;

  return {
    graph: {
      ...graph,
      nodes,
      edges,
      clusters,
      ...(workChapters !== undefined ? { workChapters } : {}),
      ...(ground !== undefined ? { ground } : {}),
      ...(stats !== undefined ? { stats } : {}),
      ...(left !== undefined ? { left } : {}),
      ...(lands ? { lands } : {}),
    },
    withheld,
  };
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
  const { motifs, lands: rawLands, notes: rawNotes, graphDescription: _, handDescription, ...out } = state;
  if (typeof handDescription === 'string') out.handDescription = handDescription.replace(/^(place: \S+) \(.*\)$/m, '$1');
  const excluded = [];

  // Atlas state carries unfolded `lands` and targeted `notes`: rebuild both strictly from `graphForAgents`
  // so closed folders and closed notes vanish with zero gap in parent counts.
  if (Array.isArray(rawLands) || Array.isArray(rawNotes) || state.graphName === 'Atlas') {
    const fullAtlas = await getCachedGraph(archiveDir, { shape: 'atlas' });
    const { graph: safeAtlas } = await graphForAgents(archiveDir, fullAtlas);
    const openLandIds = new Set(safeAtlas.lands.map(l => l.id));
    const openLandNames = new Set(safeAtlas.lands.map(l => l.name));
    const openNodeIds = new Set(safeAtlas.nodes.map(n => n.id));
    const sortedOpenLands = safeAtlas.lands
      .filter(l => l.name && l.notes > 0)
      .sort((a, b) => b.notes - a.notes || a.name.localeCompare(b.name))
      .slice(0, 150)
      .map(l => ({ id: l.id, name: l.name, notes: l.notes, parent: l.parent ?? null }));
    if (Array.isArray(rawLands)) {
      for (const l of rawLands) {
        if (l && l.id && !openLandIds.has(l.id)) excluded.push({ ref: `note-folder:${l.id}`, title: l.name || l.id });
      }
      out.lands = sortedOpenLands;
    }
    if (Array.isArray(rawNotes)) {
      const safeNotes = [];
      for (const n of rawNotes) {
        if (n && n.id && openNodeIds.has(n.id)) safeNotes.push(n);
        else if (n && n.id) excluded.push({ ref: n.id, title: n.title || n.id });
      }
      if (safeNotes.length) out.notes = safeNotes;
    }
    if (Array.isArray(motifs)) {
      out.motifs = motifs.filter(m => typeof m === 'string' && openLandNames.has(m.trim()));
    }
    return { state: out, excluded: excluded.slice(0, 30) };
  }

  if (!Array.isArray(motifs)) return { state: out, excluded: [] };
  const graph = await getCachedGraph(archiveDir),
    withheld = await privateGroups(archiveDir, graph),
    nameOf = i => String(graph.clusters[i].name || '').trim(),
    shut = new Set([...withheld].map(nameOf)),
    open = new Set(graph.clusters.map((_c, i) => nameOf(i)).filter(name => !shut.has(name)));
  out.motifs = motifs.filter(m => typeof m === 'string' && open.has(m.trim()));
  return { state: out, excluded: [...withheld].slice(0, 30).map(i => ({ ref: graph.clusters[i].id, title: nameOf(i) })) };
}
