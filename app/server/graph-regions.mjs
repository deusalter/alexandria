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

function disambiguateRegionNames(regions) {
  const named = regions.filter((r) => r && !r.unnamed);
  const byLeaf = new Map();
  for (const r of named) {
    const segs = cleanPath(r.path).split('/').filter(Boolean);
    const leaf = segs.length > 0 ? segs[segs.length - 1] : (r.leafName || r.name || 'Notes');
    r.leafName = leaf;
    r.parentName = '';
    r.name = leaf;
    const key = leaf.toLowerCase();
    let list = byLeaf.get(key);
    if (!list) {
      list = [];
      byLeaf.set(key, list);
    }
    list.push({ r, segs });
  }
  for (const group of byLeaf.values()) {
    if (group.length <= 1) continue;
    // Give each colliding region the folder name directly above it ("Essays · Drafts").
    // If two share that immediate parent, first try a single distinguishing ancestor ("Work · Notes"),
    // and if even single ancestors repeat across a grid (e.g. Essays/2025 vs Novel/2025 & Essays/2026 vs Novel/2026),
    // fall back to the shortest unique ancestor path suffix ("Essays/2025 · Drafts").
    const parentsOf = group.map(({ segs }) => segs.slice(0, Math.max(0, segs.length - 1)));
    const initial = parentsOf.map((ps) => (ps.length ? ps[ps.length - 1] : ''));
    const chosen = initial.slice();
    const initialCounts = new Map();
    for (const p of initial) initialCounts.set(p.toLowerCase(), (initialCounts.get(p.toLowerCase()) || 0) + 1);

    // Step A: for regions whose immediate parent collided, try a single higher ancestor that is unique across the whole group.
    const singleCand = new Array(group.length).fill(null);
    for (let i = 0; i < group.length; i++) {
      if ((initialCounts.get(initial[i].toLowerCase()) || 0) <= 1) continue;
      const ps = parentsOf[i];
      for (let up = ps.length - 2; up >= 0; up--) {
        const cand = ps[up];
        const low = cand.toLowerCase();
        const depthFromLeaf = ps.length - up;
        const collides = group.some((_, j) => {
          if (j === i) return false;
          const ops = parentsOf[j];
          const oSame = ops.length >= depthFromLeaf ? ops[ops.length - depthFromLeaf] : '';
          return low === oSame.toLowerCase() || low === initial[j].toLowerCase();
        });
        if (!collides) {
          singleCand[i] = cand;
          break;
        }
      }
    }
    for (let i = 0; i < group.length; i++) {
      if (singleCand[i]) chosen[i] = singleCand[i];
    }

    // Step B: if any labels still collide (e.g. 2x2 year/project matrix), expand colliding entries to the shortest unique parent suffix.
    const countChosen = () => {
      const m = new Map();
      for (const p of chosen) m.set(p.toLowerCase(), (m.get(p.toLowerCase()) || 0) + 1);
      return m;
    };
    let counts = countChosen();
    if ([...counts.values()].some((v) => v > 1)) {
      const stillDup = new Set();
      for (let i = 0; i < group.length; i++) {
        if ((counts.get(chosen[i].toLowerCase()) || 0) > 1) stillDup.add(i);
      }
      const maxLen = Math.max(0, ...parentsOf.map((ps) => ps.length));
      for (let len = 2; len <= maxLen && stillDup.size > 0; len++) {
        const nextTrial = new Map();
        for (const i of stillDup) {
          const ps = parentsOf[i];
          nextTrial.set(i, ps.slice(Math.max(0, ps.length - len)).join('/'));
        }
        for (const i of [...stillDup]) {
          const cand = nextTrial.get(i);
          const low = cand.toLowerCase();
          const dup = group.some((_, j) => {
            if (j === i) return false;
            const other = nextTrial.has(j) ? nextTrial.get(j) : chosen[j];
            return other.toLowerCase() === low;
          });
          if (!dup) {
            chosen[i] = cand;
            stillDup.delete(i);
          }
        }
      }
      // Final safety fallback: full parent path for any entry still colliding.
      for (const i of stillDup) {
        if (parentsOf[i].length) chosen[i] = parentsOf[i].join('/');
      }
    }

    for (let i = 0; i < group.length; i++) {
      const parent = chosen[i];
      const { r } = group[i];
      if (parent) {
        r.parentName = parent;
        r.name = `${parent} · ${r.leafName}`;
      }
    }
  }
  return regions;
}

/**
 * Partition `linkedNotes` into deterministic, balanced regions.
 * Returns `{ regions, foldedCount }` where each region is:
 *   `{ path, name, parentName, leafName, folders, notes, quiet, unnamed }`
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

  // 2. Compute fresh deterministic partition (< 2ms even for 5,000 notes)
  const freshPartition = () => {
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

    const smallFloor = totalNotes >= 120 ? Math.max(8, Math.floor(totalNotes * 0.018)) : 0;
    const splitTargetMax = maxRegions - 1;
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
      const giantDominates = top.total > Math.max(avg * 2.4, totalNotes * 0.42);
      if (!needMore && !skewed && !giantDominates) break;

      const expanded = childrenOf(top);
      if (!expanded) break;
      const idx = buckets.indexOf(top);
      buckets.splice(idx, 1, ...expanded);

      const nextMajor = buckets.filter((b) => b.total >= smallFloor);
      if (nextMajor.length >= splitTargetMax) {
        const nextAvg = totalNotes / Math.max(1, nextMajor.length);
        const giant = buckets
          .filter((b) => b.total > Math.max(nextAvg * 2.4, totalNotes * 0.42) && canSplit(b))
          .sort((a, b) => b.total - a.total || (a.path < b.path ? -1 : 1))[0];
        if (!giant) break;
      }
    }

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
      // A single small folder when room remains keeps its own real name; only multiple small folders fold into an unnamed quiet region.
      if (smalls.length === 1 && majors.length < maxRegions) {
        majors.push(smalls.pop());
      }
    } else if (materialized.length > maxRegions) {
      majors = materialized.slice(0, maxRegions - 1);
      smalls = materialized.slice(maxRegions - 1);
    } else {
      majors = materialized;
    }

    const regions = majors.map((m) => ({
      path: m.path,
      name: m.name,
      folders: [...new Set(m.notes.map((n) => cleanPath(n.folder)))].sort(),
      notes: m.notes,
      quiet: false,
      unnamed: false,
    }));

    let foldedCount = 0;
    if (smalls.length > 0) {
      const quietNotes = [];
      for (const s of smalls) {
        for (let i = 0; i < s.notes.length; i++) quietNotes.push(s.notes[i]);
      }
      foldedCount = smalls.length;
      regions.push({
        path: smalls[0].path,
        name: smalls[0].name, // real folder name for internal contracts; `unnamed: true` tells renderers to draw no invented label
        folders: [...new Set(quietNotes.map((n) => cleanPath(n.folder)))].sort(),
        notes: quietNotes,
        quiet: true,
        unnamed: true,
      });
    }

    return { regions, foldedCount };
  };

  const fresh = freshPartition();

  // 3. Stability hysteresis: if `prevRegions` is given (e.g. one more note was added),
  // keep the exact same region split as long as every previous region still exists, total count stays <= maxRegions,
  // and no previously-flat folder grew new sub-structure that fresh partitioning now splits.
  if (prevRegions) {
    const majorSpecs = prevRegions.filter((r) => r && !r.quiet && typeof r.path === 'string');
    const quietSpec = prevRegions.find((r) => r && r.quiet);
    const freshMajorCount = fresh.regions.filter((r) => !r.quiet).length;
    const grewNewStructure = majorSpecs.length < minRegions && freshMajorCount > majorSpecs.length;
    if (majorSpecs.length > 0 && majorSpecs.length <= maxRegions && !grewNewStructure) {
      const sortedSpecs = majorSpecs.slice().sort((a, b) => b.path.length - a.path.length || (a.path < b.path ? -1 : 1));
      const exactFolderToSpec = new Map();
      for (const s of majorSpecs) {
        const list = Array.isArray(s.folders) && s.folders.length ? s.folders : [s.path];
        for (const f of list) {
          const cf = cleanPath(f);
          if (!exactFolderToSpec.has(cf)) exactFolderToSpec.set(cf, s.path);
        }
      }
      const bySpec = new Map(majorSpecs.map((s) => [s.path, []]));
      const unmatched = [];
      for (let i = 0; i < notes.length; i++) {
        const n = notes[i];
        const fp = cleanPath(n.folder);
        let hit = exactFolderToSpec.has(fp) ? exactFolderToSpec.get(fp) : null;
        if (hit === null) {
          for (let k = 0; k < sortedSpecs.length; k++) {
            const sp = sortedSpecs[k].path;
            if (sp === '' ? fp === '' : fp === sp || fp.startsWith(sp + '/')) {
              hit = sp;
              break;
            }
          }
        }
        if (hit !== null) bySpec.get(hit).push(n);
        else unmatched.push(n);
      }
      const neededSlots = majorSpecs.length + (unmatched.length > 0 ? 1 : 0);
      const allNonEmpty = majorSpecs.every((s) => (bySpec.get(s.path)?.length || 0) > 0);
      const maxCount = Math.max(0, ...majorSpecs.map((s) => bySpec.get(s.path)?.length || 0));
      const avgCount = totalNotes / Math.max(1, majorSpecs.length);
      const smallEnoughUnmatched = unmatched.length <= Math.max(60, totalNotes * 0.25);
      if (neededSlots <= maxRegions && allNonEmpty && smallEnoughUnmatched && maxCount <= Math.max(avgCount * 3.2, 40)) {
        const out = majorSpecs.map((s) => {
          const list = bySpec.get(s.path);
          return {
            path: s.path,
            name: s.name || s.path.split('/').pop() || 'Notes',
            folders: [...new Set(list.map((n) => cleanPath(n.folder)))].sort(),
            notes: list,
            quiet: false,
            unnamed: false,
          };
        });
        let foldedCount = 0;
        if (unmatched.length > 0) {
          const byFolder = new Map();
          for (const n of unmatched) {
            const fp = cleanPath(n.folder);
            let arr = byFolder.get(fp);
            if (!arr) { arr = []; byFolder.set(fp, arr); }
            arr.push(n);
          }
          const groups = [...byFolder.entries()]
            .map(([fp, list]) => ({ path: fp, name: fp ? fp.split('/').pop() : 'Notes', notes: list }))
            .sort((a, b) => b.notes.length - a.notes.length || (a.path < b.path ? -1 : 1));
          const smallFloor = totalNotes >= 120 ? Math.max(8, Math.floor(totalNotes * 0.018)) : 0;
          const quietFolders = new Set(
            quietSpec && Array.isArray(quietSpec.folders) ? quietSpec.folders.map(cleanPath) : [],
          );
          const alreadyQuiet = [];
          const newcomers = [];
          for (const g of groups) {
            if (quietSpec && quietFolders.has(g.path)) alreadyQuiet.push(g);
            else newcomers.push(g);
          }
          const promoted = [];
          const leftover = alreadyQuiet.slice();
          for (let idx = 0; idx < newcomers.length; idx++) {
            const g = newcomers[idx];
            const remainingNew = newcomers.length - idx - 1;
            const free = maxRegions - out.length - promoted.length;
            // Reserve 1 slot whenever a quiet group already exists or remaining folders won't all fit individually.
            const needsQuietSlot = leftover.length > 0 || remainingNew + 1 > free;
            const reserveQuiet = needsQuietSlot ? 1 : 0;
            const substantial = g.notes.length >= Math.max(smallFloor, 8);
            const canPromote =
              free - reserveQuiet >= 1 &&
              (substantial || (!quietSpec && leftover.length === 0 && newcomers.length <= free));
            if (canPromote) promoted.push(g);
            else leftover.push(g);
          }
          if (!quietSpec && leftover.length === 1 && out.length + promoted.length < maxRegions) {
            promoted.push(leftover.pop());
          }
          for (const g of promoted) {
            out.push({
              path: g.path,
              name: g.name || 'Notes',
              folders: [g.path],
              notes: g.notes,
              quiet: false,
              unnamed: false,
            });
          }
          if (leftover.length > 0) {
            const quietNotes = [];
            const subFolders = [];
            for (const g of leftover) {
              subFolders.push(g.path);
              for (let i = 0; i < g.notes.length; i++) quietNotes.push(g.notes[i]);
            }
            subFolders.sort();
            foldedCount = subFolders.length;
            const leadName = (quietSpec && quietSpec.name) || (subFolders[0] ? subFolders[0].split('/').pop() : 'Notes');
            out.push({
              path: (quietSpec && quietSpec.path) || subFolders[0] || '',
              name: leadName || 'Notes',
              folders: subFolders,
              notes: quietNotes,
              quiet: true,
              unnamed: true,
            });
          }
        }
        if (out.length <= maxRegions) {
          return { regions: disambiguateRegionNames(out), foldedCount };
        }
      }
    }
  }

  disambiguateRegionNames(fresh.regions);
  return fresh;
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
