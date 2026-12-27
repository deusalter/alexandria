// Adaptive, deterministic folder-tree partitioning into 7–12 balanced regions.
// Handles uneven real-world trees (e.g. one giant folder with 12 subfolders, one folder
// whose notes almost all live in a single nested subfolder, plus small folders):
//   - passes through single-child wrappers (including wrappers where >= 90% of notes sit in one child)
//   - splits the largest disproportionate folder down until 7–12 comparable regions emerge
//   - gathers small leftovers into one quiet region with no invented name (`quiet: true, unnamed: true`)
//   - stays deterministic for the same tree and resists layout churn when one note is added.

function cleanPath(raw) {
  return typeof raw === 'string'
    ? raw.trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, '').replace(/\/+/g, '/')
    : '';
}

function makeNode(pathStr, name) {
  return { path: pathStr, name, direct: [], children: new Map(), total: 0 };
}

function computeTotals(node) {
  let sum = node.direct.length;
  for (const child of node.children.values()) sum += computeTotals(child);
  node.total = sum;
  return sum;
}

/**
 * Pass through single-child wrapper folders (or folders where >= 90% of notes live inside one child).
 * Returns `{ node, notes, path, name }` where `notes` includes any tiny (<10%) stray direct notes of passed-through parents.
 */
function passThrough(node, carry = []) {
  let cur = node;
  const extra = carry.slice();
  while (cur.children.size === 1) {
    const [only] = cur.children.values();
    if (cur.direct.length === 0) {
      cur = only;
      continue;
    }
    if (only.total >= cur.total * 0.9) {
      extra.push(...cur.direct);
      cur = only;
      continue;
    }
    break;
  }
  return { node: cur, extra, path: cur.path, name: cur.name, total: cur.total + extra.length };
}

function collectAllNotes(node, out) {
  for (let i = 0; i < node.direct.length; i++) out.push(node.direct[i]);
  for (const child of node.children.values()) collectAllNotes(child, out);
}

/** Expand a bucket into its passed-through direct child buckets (plus a direct-notes bucket if non-empty). */
function childrenOf(bucket) {
  const { node, extra } = bucket;
  if (node.children.size === 0) return null;
  const out = [];
  const sortedKids = [...node.children.values()].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  for (const ch of sortedKids) {
    if (ch.total <= 0) continue;
    out.push(passThrough(ch));
  }
  const loose = extra.length ? [...node.direct, ...extra] : node.direct;
  if (loose.length > 0) {
    // Only keep loose parent notes separate if they are meaningful; otherwise fold into the largest child.
    if (loose.length >= Math.max(8, Math.floor(bucket.total * 0.04)) || out.length === 0) {
      const leaf = makeNode(node.path, node.name);
      leaf.direct = loose.slice();
      leaf.total = loose.length;
      out.push({ node: leaf, extra: [], path: node.path, name: node.name, total: loose.length, isLoose: true });
    } else {
      out.sort((a, b) => b.total - a.total || (a.path < b.path ? -1 : 1));
      out[0].extra.push(...loose);
      out[0].total += loose.length;
    }
  }
  return out.length >= 2 ? out : null;
}

function canSplit(bucket) {
  if (bucket.isLoose || bucket.node.children.size === 0) return false;
  return childrenOf(bucket) !== null;
}

/**
 * Partition `linkedNotes` into deterministic, balanced regions.
 * Returns `{ regions, foldedCount }` where each region is:
 *   `{ path, name, folders, notes, quiet, unnamed }`
 */
export function partitionFolderRegions(linkedNotes, opts = {}) {
  const notes = Array.isArray(linkedNotes) ? linkedNotes.filter((n) => n && n.id) : [];
  if (notes.length === 0) return { regions: [], foldedCount: 0 };

  const minRegions = opts.minRegions != null ? Math.max(2, opts.minRegions) : 7;
  const maxRegions = opts.maxRegions != null ? Math.max(minRegions, opts.maxRegions) : 12;
  const prevRegions = Array.isArray(opts.prevRegions) && opts.prevRegions.length > 0 ? opts.prevRegions : null;
  const totalNotes = notes.length;

  // 1. Build trie from full folder paths
  const root = makeNode('', 'Notes');
  for (let i = 0; i < notes.length; i++) {
    const n = notes[i];
    const fp = cleanPath(n.folder);
    if (!fp) {
      root.direct.push(n);
      continue;
    }
    const segs = fp.split('/').filter(Boolean);
    let cur = root;
    let acc = '';
    for (let s = 0; s < segs.length; s++) {
      acc = acc ? `${acc}/${segs[s]}` : segs[s];
      let ch = cur.children.get(segs[s]);
      if (!ch) {
        ch = makeNode(acc, segs[s]);
        cur.children.set(segs[s], ch);
      }
      cur = ch;
    }
    cur.direct.push(n);
  }
  computeTotals(root);

  // 2. Stability fast-path: if `prevRegions` is given (e.g. one more note was added),
  // keep the exact same region split as long as every previous region still exists and stays balanced.
  if (prevRegions) {
    const majorSpecs = prevRegions.filter((r) => r && !r.quiet && typeof r.path === 'string');
    const quietSpec = prevRegions.find((r) => r && r.quiet);
    if (majorSpecs.length > 0 && majorSpecs.length <= maxRegions) {
      // Match longest prefix first so nested regions capture their notes before ancestors
      const sortedSpecs = majorSpecs.slice().sort((a, b) => b.path.length - a.path.length || (a.path < b.path ? -1 : 1));
      const bySpec = new Map(majorSpecs.map((s) => [s.path, []]));
      const unmatched = [];
      for (let i = 0; i < notes.length; i++) {
        const n = notes[i];
        const fp = cleanPath(n.folder);
        let hit = null;
        for (let k = 0; k < sortedSpecs.length; k++) {
          const sp = sortedSpecs[k].path;
          if (sp === '' ? fp === '' : fp === sp || fp.startsWith(sp + '/')) {
            hit = sp;
            break;
          }
        }
        if (hit !== null) bySpec.get(hit).push(n);
        else unmatched.push(n);
      }
      const allNonEmpty = majorSpecs.every((s) => (bySpec.get(s.path)?.length || 0) > 0);
      const maxCount = Math.max(0, ...majorSpecs.map((s) => bySpec.get(s.path)?.length || 0));
      const avgCount = totalNotes / Math.max(1, majorSpecs.length);
      const smallEnoughUnmatched = unmatched.length <= Math.max(60, totalNotes * 0.25);
      // Allow generous hysteresis (up to 3.2x average) before re-splitting an already-established map
      if (allNonEmpty && smallEnoughUnmatched && maxCount <= Math.max(avgCount * 3.2, 40)) {
        const out = majorSpecs.map((s) => {
          const list = bySpec.get(s.path);
          return {
            path: s.path,
            name: s.name || s.path.split('/').pop() || 'Notes',
            folders: [s.path],
            notes: list,
            quiet: false,
            unnamed: false,
          };
        });
        let foldedCount = 0;
        if (unmatched.length > 0) {
          const subFolders = [...new Set(unmatched.map((n) => cleanPath(n.folder)))].sort();
          foldedCount = subFolders.length;
          const leadName = (quietSpec && quietSpec.name) || (subFolders[0] ? subFolders[0].split('/').pop() : 'Notes');
          out.push({
            path: (quietSpec && quietSpec.path) || subFolders[0] || '',
            name: leadName || 'Notes',
            folders: subFolders,
            notes: unmatched,
            quiet: true,
            unnamed: true,
          });
        }
        return { regions: out, foldedCount };
      }
    }
  }

  // 3. Initial top-level buckets (each passed through single-child wrappers)
  let buckets = [];
  const topKids = [...root.children.values()].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  for (const ch of topKids) {
    if (ch.total > 0) buckets.push(passThrough(ch));
  }
  if (root.direct.length > 0) {
    const leaf = makeNode('', 'Notes');
    leaf.direct = root.direct.slice();
    leaf.total = root.direct.length;
    buckets.push({ node: leaf, extra: [], path: '', name: 'Notes', total: root.direct.length, isLoose: true });
  }

  // Floor below which a folder counts as "small" when total archive has many notes
  const smallFloor = totalNotes >= 120 ? Math.max(8, Math.floor(totalNotes * 0.018)) : 0;

  // 4. Split largest disproportionate bucket until 7–12 comparable regions emerge
  const splitTargetMax = maxRegions - 1; // leave 1 slot for quiet small-folders region if needed
  let guard = 0;
  while (guard++ < 64) {
    const major = buckets.filter((b) => b.total >= smallFloor);
    const splittable = buckets
      .filter((b) => b.total >= Math.max(smallFloor, 12) && canSplit(b))
      .sort((a, b) => b.total - a.total || (a.path < b.path ? -1 : 1));
    if (splittable.length === 0) break;

    const top = splittable[0];
    const avg = totalNotes / Math.max(1, major.length);
    const needMore = major.length < minRegions;
    const skewed = top.total > avg * 1.85 && major.length < splitTargetMax;
    if (!needMore && !skewed) break;

    const expanded = childrenOf(top);
    if (!expanded) break;
    const idx = buckets.indexOf(top);
    buckets.splice(idx, 1, ...expanded);

    // Stop once we have reached at least `minRegions` major buckets and no giant > 2.2x average remains
    const nextMajor = buckets.filter((b) => b.total >= smallFloor);
    if (nextMajor.length >= splitTargetMax) {
      // Allow one more split ONLY if a remaining splittable bucket is still a huge giant (> 2.4x average)
      const nextAvg = totalNotes / Math.max(1, nextMajor.length);
      const giant = buckets
        .filter((b) => b.total > nextAvg * 2.4 && canSplit(b))
        .sort((a, b) => b.total - a.total || (a.path < b.path ? -1 : 1))[0];
      if (!giant) break;
    }
  }

  // 5. Materialize notes for each bucket and sort deterministically (largest first, path tiebreak)
  const materialized = buckets.map((b) => {
    const all = b.extra.slice();
    collectAllNotes(b.node, all);
    return {
      path: b.path,
      name: b.name || 'Notes',
      notes: all,
      total: all.length,
    };
  });
  materialized.sort((a, b) => b.total - a.total || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));

  // Separate major regions from small tail buckets; enforce <= maxRegions total
  let majors = [];
  let smalls = [];
  if (materialized.length <= maxRegions && smallFloor > 0) {
    for (const m of materialized) {
      if (m.total < smallFloor && materialized.length > 1) smalls.push(m);
      else majors.push(m);
    }
    if (majors.length === 0) {
      majors = materialized.slice(0, 1);
      smalls = materialized.slice(1);
    }
  } else if (materialized.length > maxRegions) {
    // Keep top (maxRegions - 1) major regions, gather the rest into the quiet region
    majors = materialized.slice(0, maxRegions - 1);
    smalls = materialized.slice(maxRegions - 1);
  } else {
    majors = materialized;
  }

  // If there is only 1 small bucket and it fits inside maxRegions, keep it quiet (or direct if tiny archive)
  const regions = majors.map((m) => ({
    path: m.path,
    name: m.name,
    folders: [m.path],
    notes: m.notes,
    quiet: false,
    unnamed: false,
  }));

  let foldedCount = 0;
  if (smalls.length > 0) {
    const quietNotes = [];
    const quietFolders = [];
    for (const s of smalls) {
      quietNotes.push(...s.notes);
      quietFolders.push(s.path);
    }
    foldedCount = smalls.length;
    regions.push({
      path: smalls[0].path,
      name: smalls[0].name, // real folder name for internal contracts; `unnamed: true` tells renderers to draw no invented label
      folders: quietFolders,
      notes: quietNotes,
      quiet: true,
      unnamed: true,
    });
  }

  return { regions, foldedCount };
}

/**
 * Given a note's full folder path and the region path it belongs to,
 * return the immediate real subfolder name under that region (or the note's own folder if inside the quiet region).
 */
export function subFolderNameFor(noteFolder, regionPath, isQuiet = false) {
  const fp = cleanPath(noteFolder);
  if (!fp) return '';
  if (isQuiet) {
    const segs = fp.split('/').filter(Boolean);
    return segs[segs.length - 1] || '';
  }
  const rp = cleanPath(regionPath);
  if (!rp) return fp.split('/')[0] || '';
  if (fp === rp) return '';
  if (fp.startsWith(rp + '/')) {
    const rest = fp.slice(rp.length + 1);
    return rest.split('/')[0] || '';
  }
  const segs = fp.split('/').filter(Boolean);
  return segs[segs.length - 1] || '';
}
