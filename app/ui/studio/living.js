// Shared living-core vs old-paper folder classification used by Studio Home, Projects,
// note suggestions, project rules, and agents' reading order.
// A person's own explicit folder choice (chosenRoots) always goes before this rule.

const LIVING_RE = /^(?:characters?|cast|peoples?|persons?|world|worldbuilding|places?|locations?|settings?|plot|outlines?|structure|story|scenes?|chapters?|themes?|history|timelines?|lore|factions?|arcs?|threads?)$/i;
const OLD_DIR_RE = /^(?:archive|archived|old|deprecated|obsolete|backups?|superseded(?:[-_\s].*)?)$/i;
const REPORT_DIR_RE = /^reports?$/i;
const DATE_RE = /(?:^|[^0-9])(?:19|20)\d{2}[-_.]\d{2}(?:[-_.]\d{2})?(?:[^0-9]|$)/;

const clean = (p) => String(p || '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');

function relativeSegments(relPath, chosenRoots = []) {
  const norm = clean(relPath);
  if (!norm) return { dirs: [], file: '' };
  const lower = norm.toLowerCase();
  let sub = norm;
  // Strip the deepest explicitly chosen root so a person's chosen folder overrides the rule
  const roots = (chosenRoots || []).map(clean).filter(Boolean).sort((a, b) => b.length - a.length);
  for (const r of roots) {
    const rl = r.toLowerCase();
    if (lower === rl) { sub = ''; break; }
    if (lower.startsWith(rl + '/')) { sub = norm.slice(r.length + 1); break; }
  }
  if (!sub) return { dirs: [], file: '' };
  const parts = sub.split('/').filter(Boolean);
  const last = parts[parts.length - 1] || '';
  const isFile = /\.[a-z0-9]{1,8}$/i.test(last);
  return { dirs: isFile ? parts.slice(0, -1) : parts, file: isFile ? last : '' };
}

/**
 * 0 = living core (characters, world, plot, themes, history, peoples, cast, places...)
 * 1 = ordinary working folder (research, sources, tools, or root notes)
 * 2 = old paper (archive/, superseded-..., old/, dated reports/)
 */
export function folderTier(relPath, chosenRoots = []) {
  const { dirs, file } = relativeSegments(relPath, chosenRoots);
  if (!dirs.length) return 1;
  for (const seg of dirs) {
    if (OLD_DIR_RE.test(seg) || DATE_RE.test(seg)) return 2;
  }
  const hasReports = dirs.some((seg) => REPORT_DIR_RE.test(seg));
  if (hasReports && (DATE_RE.test(file) || dirs.some((seg) => DATE_RE.test(seg)))) return 2;
  if (dirs.some((seg) => LIVING_RE.test(seg))) return 0;
  return 1;
}

export const isOldPaper = (relPath, chosenRoots = []) => folderTier(relPath, chosenRoots) === 2;
export const isLivingCore = (relPath, chosenRoots = []) => folderTier(relPath, chosenRoots) === 0;

export function compareNoteOrder(aPath, bPath, chosenRoots = []) {
  const ta = folderTier(aPath, chosenRoots);
  const tb = folderTier(bPath, chosenRoots);
  if (ta !== tb) return ta - tb;
  return String(aPath || '').localeCompare(String(bPath || ''), undefined, { numeric: true, sensitivity: 'base' });
}
