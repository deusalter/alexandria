// Studio Home: the work as a whole before you step into a page.
// Above: physical gatherings (thick drafts, single-sheet plans, loose thought slips, dashed empty chapters)
// with sewn bookbinding threads beneath, or a centered slip on waiting cords for a single thought alone.
// Below: the chosen chapter's plan/scenes/dialogue/open questions on the left,
// and chapter-scoped notes + inline book folders + one-line new note on the right.
import { mentionsName } from './mentions.js';
import { dec, enc } from '../js/address.js';
import { h, md, shape } from '../js/dom.js';
import { drawStrands, selectStrands } from './home-strands.js';
import { folderTier, isOldPaper } from './living.js';
import { makeQuickThoughtBar } from './thought.js';
import { nn, UNTITLED } from './text.js';

const STATUSES = [
  ['thought', 'Thought'],
  ['planned', 'Planned'],
  ['drafted', 'Drafted'],
  ['revised', 'Revised'],
];
const STATUS_LABEL = Object.fromEntries(STATUSES);
const AUTO_FOLD_THRESHOLD = 16;

const num = (n) => Number(n || 0).toLocaleString('en');
const plural = (n, one, many) => `${num(n)} ${n === 1 ? one : many}`;

/** Hairline SVG drag grip (no Unicode symbols). */
function gripIcon() {
  const s = shape('svg', { class: 'sh-grip', viewBox: '0 0 10 14', width: '10', height: '14', 'aria-hidden': 'true' });
  s.append(
    shape('path', {
      d: 'M2 3h6M2 7h6M2 11h6',
      stroke: 'currentColor',
      'stroke-width': '1.2',
      'stroke-linecap': 'square',
      fill: 'none',
    })
  );
  return s;
}

/** Hairline SVG chevron for folding/opening acts and folders. */
function foldIcon(folded) {
  const s = shape('svg', { class: 'sh-fold-ic', viewBox: '0 0 12 12', width: '12', height: '12', 'aria-hidden': 'true' });
  s.append(
    shape('path', {
      d: folded ? 'M4 2.5L8 6L4 9.5' : 'M2.5 4L6 8L9.5 4',
      stroke: 'currentColor',
      'stroke-width': '1.3',
      fill: 'none',
    })
  );
  return s;
}

/** Strip light Markdown syntax for sheet excerpts without inventing words. */
function cleanExcerpt(text, maxChars = 220) {
  const s = String(text || '')
    .replace(/<!--[\s\S]*?(?:-->|$)/g, '')
    .replace(/\[\^[^\]]*\]/g, '')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, '$2')
    .replace(/\[\[([^\]]+)\]\]/g, '$1')
    .replace(/^#{1,6}[ \t]+/gm, '')
    .replace(/^>[ \t]?/gm, '')
    .replace(/[*_`~]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (s.length <= maxChars) return s;
  const cut = s.slice(0, maxChars).replace(/\s+\S*$/, '').trim();
  return cut || s.slice(0, maxChars).trim();
}

function hasAnyPlanContent(ch, plan) {
  return Boolean(
    plan?.plan?.trim() ||
    plan?.scenes?.length ||
    plan?.lines?.length ||
    plan?.questions?.length ||
    ch?.summary?.trim()
  );
}

/** Stage for the lower-left selector ('thought'|'planned'|'drafted'|'revised'|''). Empty chapters choose none. */
function chapterStatus(ch, plan) {
  if (plan?.status && STATUS_LABEL[plan.status]) return plan.status;
  if ((ch.words || 0) > 0) return 'drafted';
  if (plan && (plan.plan?.trim() || plan.scenes?.length || plan.lines?.length)) return 'planned';
  if (hasAnyPlanContent(ch, plan)) return 'thought';
  return '';
}

/** Physical card form in the panorama: 'draft' | 'plan' | 'thought' | 'empty'. */
function cardFormOf(ch, plan) {
  if ((ch.words || 0) > 0 || plan?.status === 'drafted' || plan?.status === 'revised') {
    return (ch.words || 0) > 0 ? 'draft' : hasAnyPlanContent(ch, plan) ? 'plan' : 'empty';
  }
  if (!hasAnyPlanContent(ch, plan)) return 'empty';
  if (plan?.status === 'thought' && !plan.plan?.trim() && !plan.scenes?.length && !plan.lines?.length) {
    return 'thought';
  }
  if (!plan?.plan?.trim() && !plan?.scenes?.length && !plan?.lines?.length && plan?.questions?.length) {
    return 'thought';
  }
  return 'plan';
}

/** Pile height (2..6 -> up to ~14px) for drafted gatherings, following real word count. */
function draftThicknessOf(ch) {
  const w = Number(ch.words || 0);
  if (w < 250) return 2;
  if (w < 700) return 3;
  if (w < 1600) return 4;
  if (w < 3200) return 5;
  return 6;
}

/** Opening words displayed inside a gathering sheet (real words only, never invented). */
function sheetPreview(ch, proseText, plan) {
  const prose = cleanExcerpt(proseText, 240);
  if (prose) return { text: prose, kind: 'prose' };
  const planText = cleanExcerpt(plan?.plan, 220);
  if (planText) return { text: planText, kind: 'plan' };
  if (plan?.scenes?.length) return { text: cleanExcerpt(plan.scenes.slice(0, 3).join(' · '), 200), kind: 'plan' };
  if (plan?.questions?.length) return { text: cleanExcerpt(plan.questions[0], 200), kind: 'thought' };
  if (plan?.lines?.length) return { text: cleanExcerpt(plan.lines[0], 200), kind: 'plan' };
  if (ch.summary?.trim()) return { text: cleanExcerpt(ch.summary, 200), kind: 'plan' };
  return { text: '', kind: 'empty' };
}

function chapterLabel(ch, index, essay) {
  const t = String(ch.title || '').trim();
  if (t) return t;
  return essay ? `Section ${index + 1}` : `Chapter ${index + 1}`;
}

function buildOrderPayload(parts, chapters) {
  const partMap = new Map((parts || []).map((p) => [Number(p.n), p]));
  const out = [];
  const emittedParts = new Set();

  if (!parts || !parts.length) {
    for (const c of chapters) {
      const entry = { n: Number(c.n), title: c.title || '' };
      if (c.summary) entry.summary = c.summary;
      if (c.target != null) entry.target = c.target;
      out.push(entry);
    }
    return out;
  }

  let curPart = null;
  for (const c of chapters) {
    const p = c.part != null ? Number(c.part) : null;
    if (p !== curPart && p !== null && !emittedParts.has(p)) {
      const partObj = partMap.get(p);
      out.push({ part: p, title: partObj?.title || `Part ${p}` });
      emittedParts.add(p);
      curPart = p;
    }
    const entry = { n: Number(c.n), title: c.title || '' };
    if (c.summary) entry.summary = c.summary;
    if (c.target != null) entry.target = c.target;
    out.push(entry);
  }
  for (const p of parts) {
    const pn = Number(p.n);
    if (!emittedParts.has(pn)) {
      out.push({ part: pn, title: p.title || `Part ${pn}` });
    }
  }
  return out;
}

function groupByActs(parts, chapters) {
  if (!parts || !parts.length) {
    return [{ part: null, title: '', chapters }];
  }
  const byPart = new Map();
  const groups = [];
  const leading = chapters.filter((c) => c.part == null);
  if (leading.length) groups.push({ part: null, title: '', chapters: leading });

  for (const p of parts) {
    const g = { part: Number(p.n), title: p.title || `Part ${p.n}`, chapters: [] };
    byPart.set(Number(p.n), g);
    groups.push(g);
  }
  for (const c of chapters) {
    if (c.part == null) continue;
    const g = byPart.get(Number(c.part));
    if (g) g.chapters.push(c);
    else {
      const created = { part: Number(c.part), title: `Part ${c.part}`, chapters: [c] };
      byPart.set(Number(c.part), created);
      groups.push(created);
    }
  }
  return groups;
}

/** Render light Markdown note body with clickable [[wikilinks]] and zero raw file paths. */
function renderNoteMarkdown(raw, onWikiLink) {
  const cleaned = String(raw || '')
    .replace(/\r\n?/g, '\n')
    .replace(/^---[ \t]*\n[\s\S]*?\n---[ \t]*(?:\n|$)/, '')
    .trim();
  if (!cleaned) return h('p', { class: 'sh-note-empty-body' }, '');
  const blocks = cleaned.split(/\n{2,}/).slice(0, 12);
  const frag = document.createDocumentFragment();
  for (const block of blocks) {
    const trimmed = block.trim();
    if (!trimmed) continue;
    if (/^#{1,4}[ \t]+/.test(trimmed)) {
      frag.append(h('h4', { class: 'sh-note-h' }, trimmed.replace(/^#{1,4}[ \t]+/, '')));
      continue;
    }
    const p = h('p', { class: 'sh-note-p' });
    const re = /\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g;
    let last = 0;
    let m;
    while ((m = re.exec(trimmed))) {
      if (m.index > last) {
        const span = h('span', { html: md(trimmed.slice(last, m.index)) });
        p.append(...span.childNodes);
      }
      const target = m[1].trim();
      const label = (m[2] || target.split('/').pop()).trim();
      p.append(
        h(
          'button',
          {
            type: 'button',
            class: 'sh-wikilink',
            onclick: () => onWikiLink(target),
          },
          label
        )
      );
      last = m.index + m[0].length;
    }
    if (last < trimmed.length) {
      const span = h('span', { html: md(trimmed.slice(last)) });
      p.append(...span.childNodes);
    }
    frag.append(p);
  }
  return frag;
}

function drawWaitingCords() {
  const svg = shape('svg', {
    class: 'sh-waiting-cords',
    viewBox: '0 0 1200 180',
    preserveAspectRatio: 'none',
    'aria-hidden': 'true',
  });
  for (const y of [34, 62, 90, 118, 146]) {
    svg.append(
      shape('path', { class: 'sh-waiting-cord', d: `M24,${y} Q600,${y + 4} 1176,${y}` }),
      shape('circle', { class: 'sh-waiting-peg', cx: '24', cy: String(y), r: '2.2' }),
      shape('circle', { class: 'sh-waiting-peg', cx: '1176', cy: String(y), r: '2.2' })
    );
  }
  return svg;
}

function splitSpineTitle(raw) {
  const s = String(raw || '').trim();
  const m = /^(.+?)\s*[·:—–-]\s+(.+)$/.exec(s);
  return m ? { head: m[1].trim(), sub: m[2].trim() } : { head: s, sub: '' };
}

function spineTitleEl(raw) {
  const { head, sub } = splitSpineTitle(raw);
  return h(
    'span',
    { class: 'sh-spine-title' },
    h('span', { class: 'sh-spine-part' }, head),
    sub ? h('span', { class: 'sh-spine-sub' }, sub) : null
  );
}

function projectHref(p) {
  return p.notesOnly ? `#studio/folder/${enc(p.folder)}` : `#studio/${p.chosenWorkId || p.id}/home`;
}

const unsavedPlansByMs = new Map();
const planConflictsByMs = new Map();
let planEditSeq = 0; // monotonic across visits and departures so older saves never overwrite newer edits
const nextEditSeq = () => ++planEditSeq;

function stampPatchSeqs(patch, seq) {
  const seqs = {};
  for (const k of Object.keys(patch || {})) seqs[k] = seq;
  return seqs;
}

function mergeOrderedPatch(targetPatch, targetSeqs, incomingPatch, incomingSeqs) {
  const patch = { ...(targetPatch || {}) };
  const fieldSeqs = { ...(targetSeqs || {}) };
  for (const [k, v] of Object.entries(incomingPatch || {})) {
    const inSeq = Number(incomingSeqs?.[k] || 0);
    const curSeq = Number(fieldSeqs[k] || 0);
    if (inSeq >= curSeq) {
      patch[k] = v;
      fieldSeqs[k] = inSeq;
    }
  }
  return { patch, fieldSeqs };
}

function mapForMs(store, msId) {
  if (!store.has(msId)) store.set(msId, new Map());
  return store.get(msId);
}
export const hasUnsavedPlans = () =>
  [...unsavedPlansByMs.values()].some((m) => m.size > 0) ||
  [...planConflictsByMs.values()].some((m) => m.size > 0);

export function mountHome(host, route, ctx) {
  const allMs = ctx.A.manuscripts || [];
  const wantedId = String(route.arg || '').split('/')[0] || String(ctx.store.get('last.studio', '') || '').split('/')[0];
  const msMeta = allMs.find((m) => m.id === wantedId) || allMs[0];
  if (!msMeta) {
    return {
      home: true,
      id: null,
      ready: Promise.resolve(),
      again() {},
      follow() {},
      focus() {},
      destroy() {},
    };
  }

  const msId = msMeta.id;
  const essay = /^essays?$/.test(msMeta.kind || '');
  let dead = false;
  const reads = new AbortController();
  const read = (url) => ctx.api('GET', url, null, { signal: reads.signal });

  // Live state
  let draft = null;
  let plansByN = new Map();
  let emptyPlanRev = null;
  let people = null;
  let peopleNotes = {};
  let belongs = { folders: [], showFirst: false, guessed: true };
  const requestNotes = body => ctx.api('POST', '/api/studio/notes', { id: msId, ...body }, { signal: reads.signal });
  let summary = { notes: [], folders: [], total: 0, used: [] }, requested = 0;
  let forFind = null;
  const contents = new Map();
  let studioProjects = [], notesLoaded = false;
  let askedList = [];
  let selectedN = null;
  let stoppedN = null;
  let activeStrand = null;
  let noteQuery = '';
  let quickThoughtOpen = false;
  let quickBar = null;
  let switcherOpen = false;
  let outlineInfo = null; // live outline.json metadata from GET /plans
  let outlineMenuOpen = false;
  let outlineCandidates = null;
  let outlinePreview = null; // active preview before laying out
  let previewSelectedIdx = null;
  let outlineBusy = false;
  const openFolders = new Set();
  const folderShown = new Map();
  let findShown = 24;
  let forChapterShown = 8;
  let expandedNotePath = null;
  const noteBodyCache = new Map();
  let newNoteDraft = { title: '', body: '', expanded: false };
  const planConflictByN = mapForMs(planConflictsByMs, msId);
  let plansEpoch = 0;
  let peopleRefreshInFlight = false;
  let foldedParts = new Set();
  let foldInitialized = false;
  let undoStack = [];
  let statusMsg = '';
  let statusTimer = 0;
  let dragChapterN = null;
  let dragScene = null;
  let savePlanTimer = 0;
  let pendingPlanSave = null;
  let visibleColumns = [];
  let currentStrands = [];
  let redrawStrandsRaf = 0;

  // Root DOM (.page.studio ensures theme rules and shell walks recognize Studio)
  const root = h('div', { class: 'page studio studio-home even', 'data-ms': msId });
  const headerEl = h('header', { class: 'sh-head' });
  const quickThoughtHost = h('div', { class: 'sh-quick-host', hidden: true });
  const undoBar = h('div', { class: 'sh-undo', role: 'status', 'aria-live': 'polite', hidden: true });
  const outlineBarHost = h('div', { class: 'sh-outline-host', hidden: true });

  // Panorama: transparent left rail for thread names (exact page paper!) + scrollable gatherings & sewn SVG
  const panoramaEl = h('section', { class: 'sh-panorama', 'aria-label': 'Chapters' });
  const strandNamesEl = h('div', { class: 'sh-strand-names', 'aria-label': 'Threads', hidden: true });
  const trackEl = h('div', { class: 'sh-track' });
  const stripEl = h('div', { class: 'sh-strip', role: 'listbox', 'aria-label': 'Chapters' });
  const strandsSvgWrap = h('div', { class: 'sh-strands-wrap', hidden: true });
  const strandSvg = shape('svg', { class: 'sh-strands-svg', 'aria-hidden': 'true' });
  strandsSvgWrap.append(strandSvg);
  trackEl.append(stripEl, strandsSvgWrap);
  panoramaEl.append(strandNamesEl, trackEl);

  const deskEl = h('section', { class: 'sh-desk', 'aria-label': 'Selected chapter and notes' });
  const leftPane = h('div', { class: 'sh-pane sh-pane-plan' });
  const rightPane = h('div', { class: 'sh-pane sh-pane-notes' });
  deskEl.append(leftPane, rightPane);

  root.append(headerEl, quickThoughtHost, undoBar, outlineBarHost, panoramaEl, deskEl);
  host.append(root);

  const chapters = () => draft?.manuscript?.chapters || [];
  const parts = () => draft?.manuscript?.parts || [];
  const chapterByN = (n) => chapters().find((c) => Number(c.n) === Number(n)) || null;
  const proseOf = (n) => draft?.texts?.[nn(n)]?.text || '';
  const planOf = (n) =>
    plansByN.get(Number(n)) || {
      n: Number(n),
      status: '',
      plan: '',
      scenes: [],
      lines: [],
      questions: [],
      words: 0,
      file: null,
      rev: emptyPlanRev,
    };

  function setStatus(text, undoAction = null) {
    clearTimeout(statusTimer);
    statusMsg = text || '';
    if (!statusMsg && !undoAction) {
      undoBar.hidden = true;
      undoBar.replaceChildren();
      return;
    }
    undoBar.hidden = false;
    undoBar.replaceChildren(
      ...[
        h('span', { class: 'sh-undo-msg' }, statusMsg),
        undoAction
          ? h('button', { type: 'button', class: 'sh-undo-btn', onclick: () => runUndo() }, 'Step back')
          : null,
      ].filter(Boolean)
    );
    ctx.announce?.(statusMsg);
    if (!undoAction) {
      statusTimer = setTimeout(() => {
        if (!dead && !undoStack.length) {
          undoBar.hidden = true;
          undoBar.replaceChildren();
        }
      }, 4000);
    }
  }

  function pushUndo(entry) {
    undoStack.push(entry);
    if (undoStack.length > 30) undoStack.shift();
    setStatus(entry.label, entry);
  }

  async function runUndo() {
    const top = undoStack.pop();
    if (!top) return;
    try {
      await top.undo();
      if (undoStack.length) setStatus('Stepped back.', undoStack.at(-1));
      else setStatus('Stepped back.');
    } catch (err) {
      setStatus(err?.message || 'Could not step back.');
    }
  }

  function resolveStoppedChapter() {
    const chs = chapters();
    if (!chs.length) return null;
    const savedPlace = ctx.store.get('place.' + msId, null);
    if (savedPlace?.n && chs.some((c) => Number(c.n) === Number(savedPlace.n))) {
      return Number(savedPlace.n);
    }
    const lastStudio = String(ctx.store.get('last.studio', '') || '');
    if (lastStudio.startsWith(msId + '/')) {
      const n = Number(lastStudio.split('/')[1]);
      if (chs.some((c) => Number(c.n) === n)) return n;
    }
    const lastDrafted = [...chs].reverse().find((c) => (c.words || 0) > 0);
    return Number((lastDrafted || chs[0]).n);
  }

  function forChapter(ch) {
    if (!ch) return {};
    const n = Number(ch.n);
    const key = nn(n);
    const plan = planOf(n);
    const haystack = [
      ch.title || '',
      ch.summary || '',
      proseOf(n),
      plan.plan || '',
      ...(plan.scenes || []),
      ...(plan.lines || []),
      ...(plan.questions || []),
    ].join('\n');

    const matchedPaths = new Set();
    for (const line of people?.lines || []) {
      const hitsHere = line.at?.[key]?.length > 0 || line.at?.[String(n)]?.length > 0;
      const inPlan = !hitsHere && [line.name, ...(line.also || [])].some((nm) => mentionsName(haystack, nm));
      if (!hitsHere && !inPlan) continue;
      const linked = peopleNotes?.[line.name];
      if (linked?.path) matchedPaths.add(linked.path.toLowerCase());
    }

    return { title: ch.title || '', haystack, paths: [...matchedPaths] };
  }

  async function chapterNotes() {
    if (reads.signal.aborted) return false;
    const mine = ++requested;
    const others = allMs.map(m => m.id).filter(id => id !== msId).slice(0, 12);
    const next = await requestNotes({ ...forChapter(chapterByN(selectedN)), others });
    if (dead || mine !== requested || reads.signal.aborted) return false;
    if (JSON.stringify(belongs.folders) !== JSON.stringify(next.belongs.folders)) {
      contents.clear();
      forFind = null;
      openFolders.clear();
      noteQuery = '';
    }
    belongs = next.belongs;
    summary = next;
    notesLoaded = true;
    return true;
  }

  function refreshChapterNotes() {
    chapterNotes().then(current => {
      if (current) renderNotesPane();
    }).catch(() => { if (!reads.signal.aborted) setStatus('Could not read your notes.'); });
  }

  function bookSubfolders() {
    return summary.folders.map(({ folder, count }) => {
      const oldPaper = folder === '__old_paper__';
      let label = oldPaper ? 'Old paper' : folder;
      for (const root of belongs.folders) {
        if (folder.toLowerCase() === root.toLowerCase()) { label = root.split('/').pop(); break; }
        if (folder.toLowerCase().startsWith(root.toLowerCase() + '/')) { label = folder.slice(root.length + 1); break; }
      }
      return { key: folder, label, count, oldPaper, tier: oldPaper ? 2 : folderTier(folder, belongs.folders), notes: contents.get(folder) || [] };
    }).sort((a, b) => a.tier - b.tier || b.count - a.count || a.label.localeCompare(b.label));
  }

  function chooseableFolders() {
    return summary.folders.map(({ folder, count }) => ({
      path: folder, label: folder, count, usedElsewhere: summary.used.includes(folder.toLowerCase()),
    })).sort((a, b) => Number(a.usedElsewhere) - Number(b.usedElsewhere) || b.count - a.count || a.label.localeCompare(b.label));
  }

  function chapterAgentRemark(n) {
    const chRemarks = (ctx.remarks?.(msId) || []).filter((r) => Number(r.n) === Number(n));
    if (chRemarks.length) {
      const r = chRemarks[0];
      return { agent: r.agent, el: r.el.cloneNode(true), raw: null };
    }
    for (const item of askedList || []) {
      if (item.state !== 'done' || !item.say) continue;
      const touches =
        Number(item.about?.n) === Number(n) ||
        (item.changes || []).some((c) => Number(c.n) === Number(n)) ||
        (item.found || []).some((f) => Number(f.first?.n) === Number(n));
      if (touches) {
        return {
          agent: item.agent || 'claude',
          kind: 'note',
          title: item.ask || '',
          text: item.say,
        };
      }
    }
    return null;
  }

  function updateTrackFade() {
    const overR = trackEl.scrollWidth - trackEl.clientWidth - trackEl.scrollLeft > 4;
    const overL = trackEl.scrollLeft > 4;
    trackEl.classList.toggle('is-overflow-r', overR);
    trackEl.classList.toggle('is-overflow-l', overL);
  }
  trackEl.addEventListener('scroll', updateTrackFade, { passive: true });

  function scheduleStrandsRedraw() {
    cancelAnimationFrame(redrawStrandsRaf);
    redrawStrandsRaf = requestAnimationFrame(() => {
      if (dead) return;
      updateTrackFade();
      drawStrands({
        namesEl: strandNamesEl,
        svgWrapEl: strandsSvgWrap,
        svgEl: strandSvg,
        trackEl,
        columns: visibleColumns,
        strands: currentStrands,
        selectedN,
        activeStrand,
        onSelectStrand: (name) => {
          activeStrand = name;
          renderPanorama();
        },
      });
    });
  }

  function knownProjects() {
    if (studioProjects.length) return studioProjects;
    return (ctx.A.manuscripts || []).map((m) => ({
      id: m.id, chosenWorkId: m.id, notesOnly: false, key: `work:${m.id}`,
      title: m.title || UNTITLED, folder: null, works: [{ id: m.id, title: m.title || UNTITLED }],
      leadWork: { id: m.id, stoppedN: 1 },
    }));
  }

  function closeSwitcher() {
    switcherOpen = false;
    const menu = headerEl.querySelector('.sh-works-menu');
    const btn = headerEl.querySelector('.sh-works-toggle');
    if (menu) menu.hidden = true;
    btn?.setAttribute('aria-expanded', 'false');
  }

  function openSwitcher({ focusFirst = false } = {}) {
    const menu = headerEl.querySelector('.sh-works-menu');
    const btn = headerEl.querySelector('.sh-works-toggle');
    if (!menu) return false;
    switcherOpen = true;
    menu.hidden = false;
    btn?.setAttribute('aria-expanded', 'true');
    if (focusFirst) menu.querySelector('.sh-works-item')?.focus();
    return true;
  }

  function toggleQuickThought(open = !quickThoughtOpen) {
    quickThoughtOpen = open;
    if (!open) {
      quickBar = null;
      quickThoughtHost.hidden = true;
      quickThoughtHost.replaceChildren();
      return;
    }
    closeSwitcher();
    const list = knownProjects();
    const other = list.find((p) => !p.works?.some((w) => w.id === msId));
    quickBar = makeQuickThoughtBar({
      api: ctx.api,
      projects: list,
      defaultKey: other?.key || list[0]?.key || '',
      onClose: () => toggleQuickThought(false),
      onKept: (res, target) => {
        if (res?.error) { setStatus(res.error); return; }
        toggleQuickThought(false);
        setStatus(`Kept for ${target.title || UNTITLED}.`);
        if (target.works?.some((w) => w.id === msId)) {
          contents.clear();
          forFind = null;
          refreshChapterNotes();
        }
      },
    });
    quickThoughtHost.replaceChildren(quickBar.form);
    quickThoughtHost.hidden = false;
    quickBar.input.focus();
  }

  function renderHeader() {
    const m = draft?.manuscript || msMeta;
    const chs = chapters();
    const totalWords = Number(m.words || 0);
    const stoppedCh = chapterByN(stoppedN) || chs[0];
    const stoppedIdx = chs.findIndex((c) => Number(c.n) === Number(stoppedCh?.n));
    const stoppedTitle = stoppedCh ? chapterLabel(stoppedCh, Math.max(0, stoppedIdx), essay) : '';
    const writeHref = stoppedCh ? `#studio/${msId}/${nn(stoppedCh.n)}` : `#studio/${msId}`;

    const allProj = knownProjects();
    const curProj = allProj.find((p) => p.works?.some((w) => w.id === msId)) || null;
    const otherProj = allProj.filter((p) => p !== curProj);
    const siblingWorks = (curProj?.works || []).filter((w) => w.id !== msId);

    const titleInput = h('input', {
      type: 'text',
      class: 'sh-work-title',
      value: m.title === UNTITLED ? '' : m.title || '',
      placeholder: UNTITLED,
      'aria-label': 'Work title',
      onchange: async () => {
        const next = titleInput.value.trim();
        if (!next || next === m.title) {
          titleInput.value = m.title === UNTITLED ? '' : m.title || '';
          return;
        }
        try {
          const res = await ctx.api('PATCH', `/api/manuscripts/${encodeURIComponent(msId)}`, { title: next });
          if (draft?.manuscript) draft.manuscript.title = res.manuscript?.title || next;
          ctx.kept?.(draft.manuscript);
          setStatus('Title saved.');
        } catch (err) {
          titleInput.value = m.title || '';
          setStatus(err.message || 'The title could not be saved.');
        }
      },
      onkeydown: (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          titleInput.blur();
        }
      },
    });

    let worksEl = null;
    if (otherProj.length || siblingWorks.length) {
      const inlineTargets = [
        ...siblingWorks.map((w) => ({ label: w.title || UNTITLED, href: `#studio/${w.id}/home` })),
        ...otherProj.map((p) => ({ label: p.title || UNTITLED, href: projectHref(p) })),
      ];
      const shownInline = inlineTargets.slice(0, 1);
      const list = h(
        'div',
        { class: 'sh-works-menu', hidden: !switcherOpen, role: 'menu' },
        ...inlineTargets.map((t) =>
          h('a', { class: 'sh-works-item', role: 'menuitem', href: t.href, onclick: () => closeSwitcher() }, t.label)
        ),
        otherProj.length
          ? h('a', { class: 'sh-works-item sh-works-all', role: 'menuitem', href: '#studio/projects', onclick: () => closeSwitcher() }, 'All projects')
          : null,
        h(
          'button',
          {
            type: 'button',
            class: 'sh-works-item sh-works-thought',
            role: 'menuitem',
            onclick: () => toggleQuickThought(true),
          },
          'Note a thought'
        ),
        h('a', { class: 'sh-works-item sh-works-new', role: 'menuitem', href: '#studio/new', onclick: () => closeSwitcher() }, 'New project')
      );
      const toggleBtn = h(
        'button',
        {
          type: 'button',
          class: 'sh-works-btn sh-works-toggle',
          'aria-expanded': String(switcherOpen),
          'aria-haspopup': 'menu',
          title: 'Switch project (Alt+P)',
          onclick: (e) => {
            e.stopPropagation();
            if (switcherOpen) closeSwitcher();
            else openSwitcher();
          },
        },
        otherProj.length > 2 ? 'All projects' : 'More'
      );
      worksEl = h(
        'div',
        { class: 'sh-works' },
        ...shownInline.map((t) => h('a', { class: 'sh-works-btn sh-proj-direct', href: t.href }, t.label)),
        toggleBtn,
        list
      );
    } else {
      worksEl = h('a', { class: 'sh-works-btn', href: '#studio/new' }, 'New');
    }

    const statsBits = [plural(chs.length, essay ? 'section' : 'chapter', essay ? 'sections' : 'chapters')];
    if (totalWords > 0) {
      statsBits.push(
        m.targetWords ? `${num(totalWords)} of ${num(m.targetWords)} words` : plural(totalWords, 'word', 'words')
      );
    }
    const chForTools = nn(selectedN || stoppedCh?.n || 1);
    const tools = h(
      'nav',
      { class: 'sh-tools', 'aria-label': 'Work tools' },
      h('a', { href: `#studio/${msId}/${chForTools}?panel=people` }, 'People'),
      h('a', { href: `#studio/${msId}/${chForTools}?panel=days` }, 'Days'),
      h('a', { href: `#studio/${msId}/${chForTools}?panel=versions` }, 'Versions'),
      h('a', { href: `#questions/${msId}` }, 'Questions'),
      h('a', { href: '#sources' }, 'Sources'),
      h('a', { href: `#export/${msId}` }, 'Export')
    );

    const isSolo = chs.length === 1 && totalWords === 0;
    const continueLabel = isSolo ? 'Write' : stoppedTitle ? `Continue · ${stoppedTitle}` : 'Continue';
    const continueBtn = h('a', { class: 'sh-write-btn sh-continue-btn', href: writeHref }, continueLabel);

    headerEl.replaceChildren(
      h('div', { class: 'sh-head-left' }, titleInput, worksEl, h('span', { class: 'sh-stats' }, statsBits.join(' · '))),
      h('div', { class: 'sh-head-right' }, tools, continueBtn)
    );
  }

  function renderPanorama() {
    const chs = chapters();
    const groups = groupByActs(parts(), chs);
    const chIndexByN = new Map(chs.map((c, i) => [Number(c.n), i]));
    const isSoloThought = !outlinePreview && chs.length === 1 && Number(chs[0].words || 0) === 0;
    const prevFocusCh = stripEl.contains(document.activeElement)
      ? document.activeElement?.closest?.('.sh-chapter')?.dataset?.n || null
      : null;
    const prevFocusPart = stripEl.contains(document.activeElement)
      ? document.activeElement?.closest?.('.sh-act-spine')?.dataset?.part || null
      : null;
    root.classList.toggle('is-solo', isSoloThought);

    currentStrands = isSoloThought
      ? []
      : selectStrands({
          people,
          plansByN,
          selectedN,
          chapterNs: chs.map((c) => Number(c.n)),
        });
    panoramaEl.classList.toggle('has-strands', currentStrands.length > 0);

    // Solo thought stage: large centered slip resting over waiting sewing cords
    if (isSoloThought) {
      const ch = chs[0];
      const n = Number(ch.n);
      const plan = planOf(n);
      const st = chapterStatus(ch, plan);
      const form = cardFormOf(ch, plan);
      const title = chapterLabel(ch, 0, essay);
      const preview = sheetPreview(ch, proseOf(n), plan);

      const slip = h(
        'div',
        {
          class: `sh-col sh-chapter sh-solo-col is-selected form-${form}`,
          role: 'option',
          tabindex: '0',
          'data-kind': 'chapter',
          'data-n': String(n),
          'aria-selected': 'true',
          'aria-label': `1. ${title}${st ? ', ' + STATUS_LABEL[st] : ''}`,
          onclick: () => selectChapter(n),
          ondblclick: () => ctx.go(`#studio/${msId}/${nn(n)}`),
          onkeydown: (e) => onChapterKey(e, n),
        },
        h(
          'div',
          { class: `sh-sheet form-${form} sh-solo-sheet` },
          h('span', { class: 'sh-solo-pin', 'aria-hidden': 'true' }),
          h('div', { class: 'sh-sheet-top' }, h('span', { class: 'sh-sheet-no' }, '1')),
          preview.text ? h('div', { class: `sh-sheet-body is-${preview.kind}` }, preview.text) : null
        ),
        ch.title?.trim() ? h('div', { class: 'sh-sheet-cap' }, ch.title.trim()) : null
      );

      renderOutlineBar();
      const addBtn = h(
        'button',
        { type: 'button', class: 'sh-solo-add', onclick: () => addNewChapter() },
        essay ? '+ Section' : '+ Chapter'
      );
      const fromSolo = h(
        'button',
        {
          type: 'button',
          class: 'sh-from-btn sh-solo-from',
          onclick: async (e) => {
            e.stopPropagation();
            const res = await read(`/api/manuscripts/${encodeURIComponent(msId)}/outline/notes`).catch(() => ({ notes: [] }));
            if (dead) return;
            outlineCandidates = res?.notes || [];
            if (outlineCandidates.length) openOutlinePreview(outlineCandidates[0].path, outlineCandidates[0].defaultLevel);
            else setStatus('No outline notes found in this book’s folders.');
          },
        },
        'From a note'
      );

      visibleColumns = [{ kind: 'chapter', n, chapterNs: [n], el: slip }];
      stripEl.replaceChildren(h('div', { class: 'sh-solo-stage' }, drawWaitingCords(), slip, h('div', { class: 'sh-solo-acts' }, addBtn, fromSolo)));
      scheduleStrandsRedraw();
      return;
    }

    const highlightedNs = new Set();
    if (activeStrand) {
      const s = currentStrands.find((x) => x.name === activeStrand);
      if (s) {
        for (const n of s.proseByN.keys()) highlightedNs.add(n);
        for (const n of s.planByN) highlightedNs.add(n);
      }
    }

    visibleColumns = [];
    const actEls = [];
    // Place "+ Chapter" in the head of the last open act (or first group if no acts) so it is always reachable without scrolling
    let addHostIdx = -1;
    for (let gi = groups.length - 1; gi >= 0; gi--) {
      const g = groups[gi];
      if (!(g.part !== null && foldedParts.has(g.part))) {
        addHostIdx = gi;
        break;
      }
    }
    const makeAddBtn = () =>
      h(
        'button',
        { type: 'button', class: 'sh-add-chapter-head', onclick: () => addNewChapter() },
        essay ? '+ Section' : '+ Chapter'
      );

    const makeFromNoteCtrl = () => {
      const btn = h(
        'button',
        {
          type: 'button',
          class: 'sh-from-btn',
          'aria-expanded': String(outlineMenuOpen),
          'aria-haspopup': 'menu',
          onclick: async (e) => {
            e.stopPropagation();
            if (outlineMenuOpen) { outlineMenuOpen = false; renderPanorama(); return; }
            outlineMenuOpen = true;
            renderPanorama();
            const res = await read(`/api/manuscripts/${encodeURIComponent(msId)}/outline/notes`).catch(() => ({ notes: [] }));
            if (dead) return;
            outlineCandidates = res?.notes || [];
            if (outlineMenuOpen) renderPanorama();
          },
        },
        'From a note'
      );
      let menu = null;
      if (outlineMenuOpen) {
        const items =
          outlineCandidates === null
            ? [h('div', { class: 'sh-from-empty' }, 'Looking…')]
            : outlineCandidates.length
              ? outlineCandidates.map((cand) => {
                  const meta = [
                    cand.partsCount ? plural(cand.partsCount, 'part', 'parts') : '',
                    plural(cand.chapterCount, 'chapter', 'chapters'),
                  ].filter(Boolean).join(' · ');
                  return h(
                    'button',
                    {
                      type: 'button',
                      class: 'sh-from-item',
                      role: 'menuitem',
                      onclick: () => openOutlinePreview(cand.path, cand.defaultLevel),
                    },
                    h('span', { class: 'sh-from-name' }, cand.title),
                    h('span', { class: 'sh-from-meta' }, meta)
                  );
                })
              : [h('div', { class: 'sh-from-empty' }, 'No outline notes found in this book’s folders.')];
        if (outlineInfo?.canStepBack) {
          items.push(
            h(
              'button',
              {
                type: 'button',
                class: 'sh-from-item sh-from-undo',
                role: 'menuitem',
                onclick: () => stepBackOutlineLayout(),
              },
              h('span', { class: 'sh-from-name' }, 'Step back layout'),
              h('span', { class: 'sh-from-meta' }, outlineInfo.noteTitle || '')
            )
          );
        }
        menu = h('div', { class: 'sh-from-menu', role: 'menu' }, ...items);
      }
      return h('div', { class: 'sh-act-actions' }, makeAddBtn(), h('div', { class: 'sh-from-wrap' }, btn, menu));
    };

    renderOutlineBar();

    // Preview mode: show existing chapters alongside dashed preview sheets and folded preview parts before laying out
    if (outlinePreview) {
      const existingByN = new Map(chs.map((c) => [Number(c.n), c]));
      const previewParts = outlinePreview.parts || [];
      const previewChs = outlinePreview.chapters || [];
      const firstPartIdx = previewParts.length ? previewParts[0].partIndex : null;
      const openPreviewChs = previewParts.length
        ? previewChs.filter((c) => c.partIndex === null || c.partIndex === firstPartIdx)
        : previewChs;
      const previewActRow = [];
      const shownExistingNs = new Set();

      const makePreviewCol = (oc, displayIdx) => {
        if (!oc.isNew && oc.matchedN != null && existingByN.has(oc.matchedN)) {
          const ex = existingByN.get(oc.matchedN);
          shownExistingNs.add(Number(ex.n));
          const n = Number(ex.n);
          const plan = planOf(n);
          const form = cardFormOf(ex, plan);
          const thick = form === 'draft' ? `thick-${draftThicknessOf(ex)}` : '';
          const pv = sheetPreview(ex, proseOf(n), plan);
          const footText = (ex.words || 0) > 0 ? plural(ex.words, 'word', 'words') : '';
          return h(
            'div',
            { class: `sh-col sh-chapter form-${form}`, 'data-n': String(n) },
            h(
              'div',
              { class: 'sh-sheet-slot' },
              h(
                'div',
                { class: `sh-sheet form-${form} ${thick}`.trim() },
                h('div', { class: 'sh-sheet-top' }, h('span', { class: 'sh-sheet-no' }, String(displayIdx))),
                pv.text ? h('div', { class: `sh-sheet-body is-${pv.kind}` }, pv.text) : null,
                footText ? h('div', { class: 'sh-sheet-foot' }, h('span', null, footText), n === stoppedN ? h('span', { class: 'sh-stopped-dot' }, 'Here') : null) : null
              )
            ),
            h('div', { class: 'sh-sheet-cap' }, chapterLabel(ex, displayIdx - 1, essay))
          );
        }
        const isSel = previewSelectedIdx === oc.index;
        const bodyEx = cleanExcerpt(oc.body || '', 220);
        return h(
          'div',
          {
            class: 'sh-col sh-chapter form-plan is-preview' + (isSel ? ' is-selected' : ''),
            role: 'option',
            tabindex: isSel ? '0' : '-1',
            'data-preview-idx': String(oc.index),
            'aria-selected': String(isSel),
            onclick: () => {
              previewSelectedIdx = oc.index;
              renderPanorama();
              renderPlanPane();
            },
          },
          h(
            'div',
            { class: 'sh-sheet-slot' },
            h(
              'div',
              { class: 'sh-sheet form-plan' },
              h('div', { class: 'sh-sheet-top' }, h('span', { class: 'sh-sheet-no' }, String(displayIdx))),
              bodyEx ? h('div', { class: 'sh-sheet-body is-plan' }, bodyEx) : null
            )
          ),
          h('div', { class: 'sh-sheet-cap' }, oc.title)
        );
      };

      openPreviewChs.forEach((oc, i) => previewActRow.push(makePreviewCol(oc, i + 1)));
      // Keep any unmatched existing drafted chapters visible at the front untouched
      const unmatchedDrafts = chs.filter((c) => !shownExistingNs.has(Number(c.n)) && !previewChs.some((oc) => oc.matchedN === Number(c.n)));
      const frontDraftCols = unmatchedDrafts.map((ex, i) => {
        const n = Number(ex.n), plan = planOf(n), form = cardFormOf(ex, plan), pv = sheetPreview(ex, proseOf(n), plan);
        const footText = (ex.words || 0) > 0 ? plural(ex.words, 'word', 'words') : '';
        return h('div', { class: `sh-col sh-chapter form-${form}` },
          h('div', { class: 'sh-sheet-slot' }, h('div', { class: `sh-sheet form-${form} ${form === 'draft' ? `thick-${draftThicknessOf(ex)}` : ''}`.trim() },
            h('div', { class: 'sh-sheet-top' }, h('span', { class: 'sh-sheet-no' }, String(i + 1))),
            pv.text ? h('div', { class: `sh-sheet-body is-${pv.kind}` }, pv.text) : null,
            footText ? h('div', { class: 'sh-sheet-foot' }, h('span', null, footText)) : null)),
          h('div', { class: 'sh-sheet-cap' }, chapterLabel(ex, i, essay)));
      });

      const firstPartTitle = previewParts[0]?.title || '';
      const firstActEl = h(
        'div',
        { class: 'sh-act' + (firstPartTitle ? ' has-head' : '') },
        firstPartTitle
          ? h('div', { class: 'sh-act-head' }, h('span', { class: 'sh-act-toggle' }, h('span', { class: 'sh-act-name' }, firstPartTitle), h('span', { class: 'sh-act-count' }, plural(openPreviewChs.length, 'chapter', 'chapters'))))
          : null,
        h('div', { class: 'sh-act-row' }, ...frontDraftCols, ...previewActRow)
      );
      const foldedPreviewSpines = previewParts.slice(1).map((p) => {
        const pChs = previewChs.filter((c) => c.partIndex === p.partIndex);
        const range = pChs.length ? (pChs.length === 1 ? String(pChs[0].index) : `${pChs[0].index}–${pChs.at(-1).index}`) : '';
        return h(
          'div',
          { class: 'sh-col sh-act-spine is-preview thick-2' },
          h('span', { class: 'sh-spine-top' }, range ? h('span', { class: 'sh-spine-range' }, range) : null),
          spineTitleEl(p.title),
          h('span', { class: 'sh-spine-count' }, num(pChs.length))
        );
      });
      stripEl.replaceChildren(firstActEl, ...foldedPreviewSpines);
      strandsSvgWrap.hidden = true;
      strandNamesEl.hidden = true;
      return;
    }

    const anyHasHead = groups.some((g, idx) => g.part !== null || idx === addHostIdx);

    for (let gi = 0; gi < groups.length; gi++) {
      const group = groups[gi];
      const hasAct = group.part !== null;
      const isFolded = hasAct && foldedParts.has(group.part);

      if (isFolded) {
        const firstIdx = group.chapters.length ? chIndexByN.get(Number(group.chapters[0].n)) + 1 : 0;
        const lastIdx = group.chapters.length ? chIndexByN.get(Number(group.chapters.at(-1).n)) + 1 : 0;
        const range = firstIdx && lastIdx ? (firstIdx === lastIdx ? String(firstIdx) : `${firstIdx}–${lastIdx}`) : '';
        const spineWords = group.chapters.reduce((sum, c) => sum + (c.words || 0), 0);
        const spineThick = Math.min(6, Math.max(2, Math.round(Math.log2(spineWords + 100) / 2)));

        const spine = h(
          'button',
          {
            type: 'button',
            class: `sh-col sh-act-spine thick-${spineThick}`,
            'data-kind': 'act',
            'data-part': String(group.part),
            'aria-expanded': 'false',
            'aria-label': `${group.title}, ${plural(group.chapters.length, 'chapter', 'chapters')}, open`,
            onclick: () => {
              foldedParts.delete(group.part);
              renderPanorama();
            },
            ondragover: (e) => {
              if (dragChapterN == null) return;
              e.preventDefault();
              spine.classList.add('is-drop');
            },
            ondragleave: () => spine.classList.remove('is-drop'),
            ondrop: (e) => {
              e.preventDefault();
              spine.classList.remove('is-drop');
              if (dragChapterN != null) {
                const moving = dragChapterN;
                dragChapterN = null;
                moveChapterToPart(moving, group.part);
              }
            },
          },
          h('span', { class: 'sh-spine-top' }, foldIcon(true), range ? h('span', { class: 'sh-spine-range' }, range) : null),
          spineTitleEl(group.title),
          h('span', { class: 'sh-spine-count' }, num(group.chapters.length))
        );

        visibleColumns.push({
          kind: 'act',
          part: group.part,
          chapterNs: group.chapters.map((c) => Number(c.n)),
          el: spine,
        });
        actEls.push(spine);
        continue;
      }

      const sheetEls = group.chapters.map((ch) => {
        const n = Number(ch.n);
        const idx = chIndexByN.get(n) ?? 0;
        const plan = planOf(n);
        const st = chapterStatus(ch, plan);
        const form = cardFormOf(ch, plan);
        const title = chapterLabel(ch, idx, essay);
        const thickClass = form === 'draft' ? `thick-${draftThicknessOf(ch)}` : '';
        const preview = sheetPreview(ch, proseOf(n), plan);
        const isSelected = n === selectedN;
        const isStopped = n === stoppedN;
        const isDimmed = activeStrand && !highlightedNs.has(n);

        // Real prose word count or scene count only — never "10 plan words"
        const footText =
          (ch.words || 0) > 0
            ? plural(ch.words, 'word', 'words')
            : plan.scenes?.length
              ? plural(plan.scenes.length, 'scene', 'scenes')
              : '';

        const sheetBox = h(
          'div',
          { class: `sh-sheet form-${form} ${thickClass}`.trim() },
          h('div', { class: 'sh-sheet-top' }, h('span', { class: 'sh-sheet-no' }, String(idx + 1))),
          preview.text ? h('div', { class: `sh-sheet-body is-${preview.kind}` }, preview.text) : null,
          footText || isStopped
            ? h(
                'div',
                { class: 'sh-sheet-foot' },
                footText ? h('span', null, footText) : h('span', null, ''),
                isStopped ? h('span', { class: 'sh-stopped-dot', title: 'Where you stopped' }, 'Here') : null
              )
            : null
        );

        const capEl = h('div', { class: 'sh-sheet-cap' }, title);

        const col = h(
          'div',
          {
            class:
              `sh-col sh-chapter form-${form}` +
              (isSelected ? ' is-selected' : '') +
              (isDimmed ? ' is-dim' : ''),
            role: 'option',
            tabindex: isSelected ? '0' : '-1',
            draggable: 'true',
            'data-kind': 'chapter',
            'data-n': String(n),
            'aria-selected': String(isSelected),
            'aria-label': `${idx + 1}. ${title}${st ? ', ' + STATUS_LABEL[st] : ''}${footText ? ', ' + footText : ''}`,
            onclick: () => selectChapter(n),
            ondblclick: () => ctx.go(`#studio/${msId}/${nn(n)}`),
            onkeydown: (e) => onChapterKey(e, n),
            ondragstart: (e) => {
              dragChapterN = n;
              dragScene = null;
              col.classList.add('is-dragging');
              e.dataTransfer?.setData('text/plain', `chapter:${n}`);
              if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move';
            },
            ondragend: () => {
              dragChapterN = null;
              col.classList.remove('is-dragging');
              for (const x of stripEl.querySelectorAll('.is-drop, .is-drop-scene')) {
                x.classList.remove('is-drop', 'is-drop-scene');
              }
            },
            ondragover: (e) => {
              if (dragChapterN != null && dragChapterN !== n) {
                e.preventDefault();
                col.classList.add('is-drop');
              } else if (dragScene != null && dragScene.fromN !== n) {
                e.preventDefault();
                col.classList.add('is-drop-scene');
              }
            },
            ondragleave: () => col.classList.remove('is-drop', 'is-drop-scene'),
            ondrop: async (e) => {
              e.preventDefault();
              col.classList.remove('is-drop', 'is-drop-scene');
              if (dragChapterN != null && dragChapterN !== n) {
                const moving = dragChapterN;
                dragChapterN = null;
                reorderChapterBefore(moving, n);
              } else if (dragScene != null && dragScene.fromN !== n) {
                const sc = dragScene;
                dragScene = null;
                if (!sc.saveDirty || (await sc.saveDirty())) {
                  await moveSceneAcross(sc.fromN, sc.index, n, undefined, { text: sc.text() });
                }
              }
            },
          },
          h('div', { class: 'sh-sheet-slot' }, sheetBox),
          capEl
        );

        visibleColumns.push({
          kind: 'chapter',
          n,
          chapterNs: [n],
          el: col,
        });
        return col;
      });

      const showAddHere = gi === addHostIdx;
      const actHeadEl = hasAct
        ? h(
            'div',
            { class: 'sh-act-head' },
            h(
              'button',
              {
                type: 'button',
                class: 'sh-act-toggle',
                'aria-expanded': 'true',
                onclick: () => {
                  foldedParts.add(group.part);
                  renderPanorama();
                },
              },
              foldIcon(false),
              h('span', { class: 'sh-act-name' }, group.title),
              h('span', { class: 'sh-act-count' }, plural(group.chapters.length, 'chapter', 'chapters'))
            ),
            showAddHere ? makeFromNoteCtrl() : null
          )
        : showAddHere
          ? h('div', { class: 'sh-act-head sh-act-head-solo' }, makeFromNoteCtrl())
          : anyHasHead
            ? h('div', { class: 'sh-act-head sh-act-head-spacer', 'aria-hidden': 'true' })
            : null;

      const actWrap = h(
        'div',
        { class: 'sh-act' + (actHeadEl ? ' has-head' : '') },
        actHeadEl,
        h('div', { class: 'sh-act-row' }, ...sheetEls)
      );

      actEls.push(actWrap);
    }

    stripEl.replaceChildren(...[...actEls, addHostIdx < 0 ? makeFromNoteCtrl() : null].filter(Boolean));
    if (prevFocusCh) {
      stripEl.querySelector(`.sh-chapter[data-n="${prevFocusCh}"]`)?.focus({ preventScroll: true });
    } else if (prevFocusPart) {
      stripEl.querySelector(`.sh-act-spine[data-part="${prevFocusPart}"]`)?.focus({ preventScroll: true });
    }
    scheduleStrandsRedraw();
  }

  function renderOutlineBar() {
    if (outlinePreview) {
      const partsCnt = (outlinePreview.parts || []).length;
      const newCnt = Number(outlinePreview.newCount || 0);
      const summary = [
        partsCnt ? plural(partsCnt, 'part', 'parts') : '',
        newCnt ? `${num(newCnt)} new ${newCnt === 1 ? 'chapter' : 'chapters'}` : plural((outlinePreview.chapters || []).length, 'chapter', 'chapters'),
      ].filter(Boolean).join(', ');
      const levels = outlinePreview.levels || [];
      const levelEls = [];
      levels.forEach((lv, i) => {
        if (i > 0) levelEls.push(h('span', { class: 'sh-level-sep', 'aria-hidden': 'true' }, '·'));
        const on = Number(lv.level) === Number(outlinePreview.level);
        levelEls.push(
          h(
            'button',
            {
              type: 'button',
              class: 'sh-level-btn' + (on ? ' is-on' : ''),
              'aria-pressed': String(on),
              disabled: outlineBusy,
              onclick: () => openOutlinePreview(outlinePreview.note.path, lv.level),
            },
            num(lv.count)
          )
        );
      });
      const applyLabel = newCnt ? `Lay out ${num(newCnt)} ${newCnt === 1 ? 'chapter' : 'chapters'}` : 'Link chapters';
      outlineBarHost.replaceChildren(
        h(
          'div',
          { class: 'sh-outline-bar' },
          h('div', { class: 'sh-outline-id' }, h('span', { class: 'sh-outline-title' }, outlinePreview.note.title), h('span', { class: 'sh-outline-meta' }, summary)),
          levels.length > 1 ? h('div', { class: 'sh-outline-levels', role: 'group', 'aria-label': 'Chapters' }, h('span', null, 'Chapters'), ...levelEls) : null,
          h(
            'div',
            { class: 'sh-outline-acts' },
            h('button', { type: 'button', class: 'sh-outline-cancel', disabled: outlineBusy, onclick: () => { outlinePreview = null; previewSelectedIdx = null; renderPanorama(); renderPlanPane(); } }, 'Cancel'),
            h('button', { type: 'button', class: 'sh-outline-apply', disabled: outlineBusy, onclick: () => applyOutlineLayout({ notePath: outlinePreview.note.path, level: outlinePreview.level }) }, applyLabel)
          )
        )
      );
      outlineBarHost.hidden = false;
      return;
    }
    if (outlineInfo?.drift?.changed) {
      const d = outlineInfo.drift;
      const bits = [
        d.added ? `${num(d.added)} new` : '',
        d.removed ? `${num(d.removed)} gone` : '',
        d.moved ? `${num(d.moved)} moved` : '',
      ].filter(Boolean).join(', ');
      outlineBarHost.replaceChildren(
        h(
          'div',
          { class: 'sh-outline-bar sh-outline-drift' },
          h('div', { class: 'sh-outline-id' }, h('span', { class: 'sh-outline-title' }, `${outlineInfo.noteTitle} changed`), h('span', { class: 'sh-outline-meta' }, bits)),
          h('div', { class: 'sh-outline-acts' }, h('button', { type: 'button', class: 'sh-outline-apply', disabled: outlineBusy, onclick: () => applyOutlineLayout({ applyDrift: true }) }, 'Update layout'))
        )
      );
      outlineBarHost.hidden = false;
      return;
    }
    outlineBarHost.hidden = true;
    outlineBarHost.replaceChildren();
  }

  async function openOutlinePreview(notePath, level = null) {
    outlineMenuOpen = false;
    outlineBusy = true;
    try {
      const q = new URLSearchParams({ path: notePath, ...(level ? { level: String(level) } : {}) });
      const res = await read(`/api/manuscripts/${encodeURIComponent(msId)}/outline/preview?${q}`);
      if (dead) return;
      outlinePreview = res;
      const firstNew = (res.chapters || []).find((c) => c.isNew) || (res.chapters || [])[0];
      previewSelectedIdx = firstNew ? firstNew.index : null;
      renderPanorama();
      renderPlanPane();
    } catch (err) {
      if (!dead) setStatus(err?.message || 'Could not preview outline note.');
    } finally {
      outlineBusy = false;
      if (!dead && outlinePreview) renderOutlineBar();
    }
  }

  async function applyOutlineLayout({ notePath = null, level = null, applyDrift = false } = {}) {
    if (outlineBusy) return;
    outlineBusy = true;
    renderOutlineBar();
    try {
      const res = await ctx.api('POST', `/api/manuscripts/${encodeURIComponent(msId)}/outline/apply`, {
        ...(notePath ? { notePath } : {}),
        ...(level != null ? { level } : {}),
        applyDrift,
      });
      if (dead) return;
      const noteTitle = outlinePreview?.note?.title || outlineInfo?.noteTitle || 'the note';
      const added = Number(res?.addedCount || 0);
      outlinePreview = null;
      previewSelectedIdx = null;
      foldInitialized = false;
      await reloadDraft();
      await reloadPlans();
      renderHeader();
      renderPanorama();
      renderDesk();
      if (res?.manuscript) ctx.kept?.(res.manuscript);
      const label = applyDrift
        ? `Updated layout from ${noteTitle}.`
        : added
          ? `Laid out ${plural(added, 'chapter', 'chapters')} from ${noteTitle}.`
          : `Linked chapters to ${noteTitle}.`;
      pushUndo({ label, undo: () => stepBackOutlineLayout() });
    } catch (err) {
      if (!dead) setStatus(err?.message || 'Could not lay out chapters from note.');
    } finally {
      outlineBusy = false;
      if (!dead) renderOutlineBar();
    }
  }

  async function stepBackOutlineLayout() {
    if (outlineBusy) return;
    outlineBusy = true;
    outlineMenuOpen = false;
    try {
      const res = await ctx.api('POST', `/api/manuscripts/${encodeURIComponent(msId)}/outline/undo`);
      if (dead) return;
      outlinePreview = null;
      previewSelectedIdx = null;
      foldInitialized = false;
      await reloadDraft();
      await reloadPlans();
      renderHeader();
      renderPanorama();
      renderDesk();
      if (res?.manuscript) ctx.kept?.(res.manuscript);
      const kept = Number(res?.keptWrittenCount || 0);
      setStatus(kept ? `Stepped back layout (${plural(kept, 'written chapter', 'written chapters')} kept).` : 'Stepped back layout.');
    } catch (err) {
      if (!dead) setStatus(err?.message || 'Could not step back layout.');
    } finally {
      outlineBusy = false;
      if (!dead) renderOutlineBar();
    }
  }

  function selectChapter(n, { focusSheet = false } = {}) {
    if (selectedN === n) {
      if (focusSheet) stripEl.querySelector(`.sh-chapter[data-n="${n}"]`)?.focus({ preventScroll: true });
      return;
    }
    flushPendingPlanSave();
    selectedN = Number(n);
    forChapterShown = 8;
    const ch = chapterByN(selectedN);
    if (ch?.part != null && foldedParts.has(Number(ch.part))) {
      foldedParts.delete(Number(ch.part));
    }
    renderHeader();
    renderPanorama();
    renderDesk();
    reconcileUnsavedPlans(Boolean(emptyPlanRev));

    if (!people || people.fresh === false) {
      refreshPeopleNow();
    }
    if (focusSheet) {
      stripEl.querySelector(`.sh-chapter[data-n="${selectedN}"]`)?.focus({ preventScroll: true });
    }
  }

  function onChapterKey(e, n) {
    const chs = chapters();
    const idx = chs.findIndex((c) => Number(c.n) === Number(n));
    if (idx < 0) return;

    if (e.altKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
      e.preventDefault();
      e.stopPropagation();
      const targetIdx = idx + (e.key === 'ArrowLeft' ? -1 : 1);
      if (targetIdx >= 0 && targetIdx < chs.length) {
        shiftChapterByIndex(idx, targetIdx);
      }
      return;
    }
    if (!e.altKey && !e.ctrlKey && !e.metaKey) {
      if (e.key === 'ArrowRight' && idx + 1 < chs.length) {
        e.preventDefault();
        selectChapter(Number(chs[idx + 1].n), { focusSheet: true });
      } else if (e.key === 'ArrowLeft' && idx - 1 >= 0) {
        e.preventDefault();
        selectChapter(Number(chs[idx - 1].n), { focusSheet: true });
      } else if (e.key === 'Enter') {
        e.preventDefault();
        ctx.go(`#studio/${msId}/${nn(n)}`);
      }
    }
  }

  /** Merge a saved previous order with the live chapter list so Step back never deletes a newly added chapter. */
  function reconcileOrderForUndo(prevOrder) {
    const liveChs = chapters();
    const liveParts = parts();
    const liveByN = new Map(liveChs.map((c) => [Number(c.n), c]));
    const livePartByN = new Map(liveParts.map((p) => [Number(p.n), p]));
    const restoredChs = [];
    const seen = new Set();
    let curPart = null;

    for (const item of prevOrder || []) {
      if (item && item.part !== undefined && item.n === undefined) {
        curPart = Number(item.part);
      } else if (item && item.n !== undefined) {
        const n = Number(item.n);
        const live = liveByN.get(n);
        if (!live || seen.has(n)) continue;
        seen.add(n);
        restoredChs.push({
          ...live,
          title: item.title !== undefined ? item.title : live.title,
          part: curPart,
        });
      }
    }
    // Keep any chapter added after prevOrder was recorded — Step back must never delete new chapters.
    for (const live of liveChs) {
      const n = Number(live.n);
      if (!seen.has(n)) {
        seen.add(n);
        restoredChs.push({ ...live });
      }
    }
    const mergedParts = liveParts.map((p) => ({ ...livePartByN.get(Number(p.n)) }));
    return buildOrderPayload(mergedParts, restoredChs);
  }

  async function saveOrder(nextOrder, prevOrder, label, focusN = selectedN) {
    const baseRevs = Object.fromEntries(Object.entries(draft.texts || {}).map(([k, v]) => [k, v.rev]));
    try {
      const res = await ctx.api('PUT', `/api/manuscripts/${encodeURIComponent(msId)}/draft`, {
        base: baseRevs,
        orderRev: draft.orderRev,
        order: nextOrder,
        texts: {},
      });
      draft.manuscript = res.manuscript;
      draft.orderRev = res.orderRev;
      for (const [k, rev] of Object.entries(res.revs || {})) {
        if (draft.texts[k]) draft.texts[k].rev = rev;
      }
      ctx.kept?.(draft.manuscript);
      if (prevOrder) {
        pushUndo({ label, undo: () => saveOrder(reconcileOrderForUndo(prevOrder), null, '', focusN) });
      }
      renderHeader();
      renderPanorama();
      renderDesk();
      if (focusN != null) {
        stripEl.querySelector(`.sh-chapter[data-n="${focusN}"]`)?.focus({ preventScroll: true });
      }
    } catch (err) {
      if (err.status === 409) {
        await reloadDraft();
        setStatus('The chapter order changed elsewhere. Refreshed.');
      } else {
        setStatus(err.message || 'Could not save chapter order.');
      }
    }
  }

  function shiftChapterByIndex(fromIdx, toIdx) {
    const chs = [...chapters()];
    const prevOrder = buildOrderPayload(parts(), chs);
    const [moved] = chs.splice(fromIdx, 1);
    const neighbor = chs[Math.min(toIdx, chs.length - 1)];
    if (neighbor && neighbor.part !== undefined) moved.part = neighbor.part;
    chs.splice(toIdx, 0, moved);
    saveOrder(buildOrderPayload(parts(), chs), prevOrder, 'Moved chapter.', Number(moved.n));
  }

  function reorderChapterBefore(movingN, targetN) {
    const chs = [...chapters()];
    const fromIdx = chs.findIndex((c) => Number(c.n) === Number(movingN));
    const toIdx = chs.findIndex((c) => Number(c.n) === Number(targetN));
    if (fromIdx < 0 || toIdx < 0 || fromIdx === toIdx) return;
    const prevOrder = buildOrderPayload(parts(), chs);
    const [moved] = chs.splice(fromIdx, 1);
    const destIdx = chs.findIndex((c) => Number(c.n) === Number(targetN));
    moved.part = chs[destIdx]?.part ?? moved.part;
    chs.splice(destIdx, 0, moved);
    saveOrder(buildOrderPayload(parts(), chs), prevOrder, 'Moved chapter.', Number(movingN));
  }

  function moveChapterToPart(movingN, targetPart) {
    const chs = [...chapters()];
    const fromIdx = chs.findIndex((c) => Number(c.n) === Number(movingN));
    if (fromIdx < 0) return;
    const prevOrder = buildOrderPayload(parts(), chs);
    const [moved] = chs.splice(fromIdx, 1);
    moved.part = Number(targetPart);
    let insertAt = chs.length;
    for (let i = chs.length - 1; i >= 0; i--) {
      if (Number(chs[i].part) === Number(targetPart)) {
        insertAt = i + 1;
        break;
      }
    }
    chs.splice(insertAt, 0, moved);
    saveOrder(buildOrderPayload(parts(), chs), prevOrder, 'Moved chapter to another act.', Number(movingN));
  }

  async function addNewChapter() {
    const chs = [...chapters()];
    const newN = Number(draft.nextN || Math.max(0, ...chs.map((c) => Number(c.n))) + 1);
    const selCh = chapterByN(selectedN);
    const part = selCh?.part ?? (parts().length ? Number(parts().at(-1).n) : null);
    const nextChs = [...chs, { n: newN, title: '', part, words: 0, summary: '' }];
    const baseRevs = Object.fromEntries(Object.entries(draft.texts || {}).map(([k, v]) => [k, v.rev]));
    try {
      const res = await ctx.api('PUT', `/api/manuscripts/${encodeURIComponent(msId)}/draft`, {
        base: baseRevs,
        orderRev: draft.orderRev,
        order: buildOrderPayload(parts(), nextChs),
        texts: { [nn(newN)]: '' },
      });
      draft.manuscript = res.manuscript;
      draft.orderRev = res.orderRev;
      draft.nextN = newN + 1;
      draft.texts[nn(newN)] = { text: '', rev: res.revs?.[nn(newN)] || '' };
      ctx.kept?.(draft.manuscript);
      selectedN = newN;
      renderHeader();
      renderPanorama();
      renderDesk();
      leftPane.querySelector('.sh-ch-title')?.focus();
    } catch (err) {
      setStatus(err.message || 'Could not add chapter.');
    }
  }

  // One change of a plan after the other, each worked out from what the one before it left: two quick ones never undo each other.
  let planLine = Promise.resolve();
  const inTurn = (fn) => {
    const p = planLine.then(fn);
    planLine = p.catch(() => {});
    return p;
  };
  // What could not be saved yet is kept per manuscript across departure with its original baseRev so retries never overwrite newer edits.
  const unsavedByN = mapForMs(unsavedPlansByMs, msId);
  const planNow = (n) => ({
    ...planOf(Number(n)),
    ...(unsavedByN.get(Number(n))?.patch || {}),
    ...(planConflictByN.get(Number(n))?.localPatch || {}),
  });
  const spot = (list, i, text) => (list[i] === text ? i : list.indexOf(text));

  /** patch: what changes, or (plan) => what changes, null for nothing. */
  const saveChapterPlan = (n, patch, more = {}) => {
    const editSeq = more.editSeq ?? (patch != null ? nextEditSeq() : 0);
    return inTurn(() => savePlanNow(n, patch, { ...more, editSeq }));
  };

  async function savePlanNow(n, given, { undoLabel = null, prevSnapshot = null, undoFn = null, expectedRevOverride = null, conflictRef = null, editSeq = 0 } = {}) {
    const numN = Number(n);
    if (conflictRef && planConflictByN.get(numN) !== conflictRef) {
      conflictRef.resolving = false;
      conflictRef.resolvingPromise = null;
      return null;
    }
    const cur = planOf(numN);
    const prevEntry = unsavedByN.get(numN) || null;
    const wanted = typeof given === 'function' ? given(planNow(numN)) : given;
    const startedConflict = conflictRef || null;
    if (!wanted && !prevEntry && !startedConflict) return cur;
    const wantedSeq = editSeq || (wanted ? nextEditSeq() : 0);
    let merged = mergeOrderedPatch(prevEntry?.patch, prevEntry?.fieldSeqs, wanted, stampPatchSeqs(wanted, wantedSeq));
    if (startedConflict) {
      merged = mergeOrderedPatch(merged.patch, merged.fieldSeqs, startedConflict.localPatch, startedConflict.fieldSeqs);
    }
    const { patch, fieldSeqs } = merged;
    if (!startedConflict && expectedRevOverride === null && planConflictByN.has(numN)) {
      const activeConflict = planConflictByN.get(numN);
      const nextC = mergeOrderedPatch(activeConflict.localPatch, activeConflict.fieldSeqs, patch, fieldSeqs);
      activeConflict.localPatch = nextC.patch;
      activeConflict.fieldSeqs = nextC.fieldSeqs;
      unsavedByN.delete(numN);
      if (!dead && numN === Number(selectedN)) renderPlanPane();
      return null;
    }
    const useRev = expectedRevOverride !== null ? expectedRevOverride : (prevEntry ? prevEntry.baseRev : cur.rev);
    if (!useRev) {
      if (startedConflict) {
        startedConflict.resolving = false;
        startedConflict.resolvingPromise = null;
        if (planConflictByN.get(numN) === startedConflict) {
          const nextC = mergeOrderedPatch(startedConflict.localPatch, startedConflict.fieldSeqs, patch, fieldSeqs);
          startedConflict.localPatch = nextC.patch;
          startedConflict.fieldSeqs = nextC.fieldSeqs;
          unsavedByN.delete(numN);
        }
      } else if (planConflictByN.has(numN)) {
        const activeConflict = planConflictByN.get(numN);
        const nextC = mergeOrderedPatch(activeConflict.localPatch, activeConflict.fieldSeqs, patch, fieldSeqs);
        activeConflict.localPatch = nextC.patch;
        activeConflict.fieldSeqs = nextC.fieldSeqs;
        unsavedByN.delete(numN);
      } else {
        const curU = unsavedByN.get(numN);
        const nextU = mergeOrderedPatch(curU?.patch, curU?.fieldSeqs, patch, fieldSeqs);
        unsavedByN.set(numN, { patch: nextU.patch, fieldSeqs: nextU.fieldSeqs, baseRev: curU?.baseRev || '' });
      }
      if (!dead) setStatus('Could not verify the current chapter plan.');
      return null;
    }
    const sentFieldSeqs = { ...fieldSeqs };
    plansEpoch++;
    const payload = { ...patch, expectedRev: useRev };
    try {
      const res = await ctx.api('PUT', `/api/manuscripts/${encodeURIComponent(msId)}/plans/${numN}`, payload);
      plansEpoch++;
      if (startedConflict) {
        startedConflict.resolving = false;
        startedConflict.resolvingPromise = null;
      }
      let newerPatch = null;
      let newerSeqs = null;
      if (startedConflict && planConflictByN.get(numN) === startedConflict) {
        for (const [k, v] of Object.entries(startedConflict.localPatch || {})) {
          const s = Number(startedConflict.fieldSeqs?.[k] || 0);
          if (s > Number(sentFieldSeqs[k] || 0)) {
            if (!newerPatch) { newerPatch = {}; newerSeqs = {}; }
            newerPatch[k] = v;
            newerSeqs[k] = s;
          }
        }
        planConflictByN.delete(numN);
      }
      const curU = unsavedByN.get(numN);
      if (curU) {
        for (const [k, v] of Object.entries(curU.patch || {})) {
          const s = Number(curU.fieldSeqs?.[k] || 0);
          if (s > Number(sentFieldSeqs[k] || 0)) {
            if (!newerPatch) { newerPatch = {}; newerSeqs = {}; }
            if (s >= Number(newerSeqs[k] || 0)) {
              newerPatch[k] = v;
              newerSeqs[k] = s;
            }
          }
        }
        unsavedByN.delete(numN);
      }
      if (res.plan?.file || res.plan?.source) plansByN.set(numN, res.plan);
      else plansByN.delete(numN);
      if (newerPatch) {
        unsavedByN.set(numN, { patch: newerPatch, fieldSeqs: newerSeqs, baseRev: res.plan?.rev || emptyPlanRev || '' });
        saveChapterPlan(numN, null);
      }
      if (dead) return res.plan || null;
      if (undoLabel && undoFn) {
        pushUndo({ label: undoLabel, undo: undoFn });
      } else if (undoLabel && prevSnapshot) {
        pushUndo({ label: undoLabel, undo: () => saveChapterPlan(numN, prevSnapshot) });
      }
      renderPanorama();
      if (numN === Number(selectedN)) {
        if (!leftPane.contains(document.activeElement)) renderDesk();
        else showPlanConflictBanner(numN);
      }
      return res.plan;
    } catch (err) {
      if (startedConflict) {
        startedConflict.resolving = false;
        startedConflict.resolvingPromise = null;
      }
      if (err.status === 409 && err.data?.plan) {
        if (startedConflict && planConflictByN.get(numN) !== startedConflict) return null;
        const prevC = planConflictByN.get(numN);
        const nextC = mergeOrderedPatch(prevC?.localPatch, prevC?.fieldSeqs, patch, fieldSeqs);
        planConflictByN.set(numN, { serverPlan: err.data.plan, localPatch: nextC.patch, fieldSeqs: nextC.fieldSeqs });
        unsavedByN.delete(numN);
        if (!dead) {
          if (numN === Number(selectedN)) showPlanConflictBanner(numN);
          setStatus('This plan changed elsewhere. Both versions are kept here.');
        }
      } else {
        if (startedConflict) {
          if (planConflictByN.get(numN) === startedConflict) {
            const nextC = mergeOrderedPatch(startedConflict.localPatch, startedConflict.fieldSeqs, patch, fieldSeqs);
            startedConflict.localPatch = nextC.patch;
            startedConflict.fieldSeqs = nextC.fieldSeqs;
            unsavedByN.delete(numN);
            if (!dead && numN === Number(selectedN)) showPlanConflictBanner(numN);
          }
        } else if (planConflictByN.has(numN)) {
          const activeConflict = planConflictByN.get(numN);
          const nextC = mergeOrderedPatch(activeConflict.localPatch, activeConflict.fieldSeqs, patch, fieldSeqs);
          activeConflict.localPatch = nextC.patch;
          activeConflict.fieldSeqs = nextC.fieldSeqs;
          unsavedByN.delete(numN);
        } else {
          const curU = unsavedByN.get(numN);
          const nextU = mergeOrderedPatch(curU?.patch, curU?.fieldSeqs, patch, fieldSeqs);
          unsavedByN.set(numN, { patch: nextU.patch, fieldSeqs: nextU.fieldSeqs, baseRev: curU?.baseRev || useRev });
        }
        if (!dead) setStatus(err.message || 'Could not save plan.');
      }
      return null;
    }
  }

  /** Re-insert a removed list item into the live list so later edits are never overwritten by Step back. */
  async function restoreRemovedListItem(n, fieldKey, removedText, removedIdx) {
    const saved = await saveChapterPlan(n, (plan) => {
      const cur = [...(plan[fieldKey] || [])];
      cur.splice(Math.max(0, Math.min(Number(removedIdx) || 0, cur.length)), 0, removedText);
      return { [fieldKey]: cur };
    });
    if (saved) renderDesk();
  }

  function showPlanConflictBanner(n) {
    const conflict = planConflictByN.get(Number(n));
    const existing = leftPane.querySelector('.sh-plan-conflict');
    if (!conflict) {
      existing?.remove();
      return;
    }
    const sp = conflict.serverPlan;
    const otherSummary = [sp.plan, ...(sp.scenes || []), ...(sp.lines || []), ...(sp.questions || [])]
      .filter(Boolean)
      .join(' · ');
    const isBusy = Boolean(conflict.resolving);
    const banner = h(
      'div',
      { class: 'sh-plan-conflict', role: 'alert' },
      h('p', { class: 'sh-plan-conflict-msg' }, 'This plan changed elsewhere. Your text is still here.'),
      otherSummary ? h('p', { class: 'sh-plan-conflict-other' }, `Other version: ${otherSummary}`) : null,
      h(
        'div',
        { class: 'sh-plan-conflict-acts' },
        h(
          'button',
          {
            type: 'button',
            class: 'sh-plan-conflict-btn',
            disabled: isBusy,
            onclick: async (e) => {
              const btn = e.currentTarget;
              if (btn.disabled) return;
              clearTimeout(savePlanTimer);
              pendingPlanSave = null;
              const c = planConflictByN.get(Number(n));
              if (!c || c.resolving) return;
              const liveText = leftPane.querySelector('.sh-plan-text')?.value?.trim();
              if (c.localPatch.plan !== undefined && liveText !== undefined && liveText !== c.localPatch.plan) {
                const nextC = mergeOrderedPatch(c.localPatch, c.fieldSeqs, { plan: liveText }, { plan: nextEditSeq() });
                c.localPatch = nextC.patch;
                c.fieldSeqs = nextC.fieldSeqs;
              }
              c.resolving = true;
              const p = saveChapterPlan(n, null, {
                expectedRevOverride: c.serverPlan.rev || emptyPlanRev || '',
                conflictRef: c,
              });
              c.resolvingPromise = p;
              showPlanConflictBanner(n);
              const saved = await p;
              if (!dead && Number(selectedN) === Number(n)) {
                if (saved && !leftPane.contains(document.activeElement)) renderDesk();
                else showPlanConflictBanner(n);
              }
            },
          },
          'Keep mine'
        ),
        h(
          'button',
          {
            type: 'button',
            class: 'sh-plan-conflict-btn',
            disabled: isBusy,
            onclick: () => {
              const c = planConflictByN.get(Number(n));
              if (!c || c.resolving) return;
              planConflictByN.delete(Number(n));
              unsavedByN.delete(Number(n));
              if (c.serverPlan?.file || c.serverPlan?.source) plansByN.set(Number(n), c.serverPlan);
              else plansByN.delete(Number(n));
              delete leftPane.dataset.n; // what stands in the fields goes, as you asked
              renderPanorama();
              renderDesk();
              setStatus('Loaded the other version.');
            },
          },
          'Use other version'
        )
      )
    );
    if (existing) existing.replaceWith(banner);
    else leftPane.prepend(banner);
    if (conflict.resolving && conflict.resolvingPromise) {
      const myBanner = banner;
      conflict.resolvingPromise.finally(() => {
        if (!dead && myBanner.isConnected && Number(selectedN) === Number(n)) {
          showPlanConflictBanner(n);
          if (!planConflictByN.has(Number(n))) reloadPlans({ forceRev: true });
        }
      });
    }
  }

  function flushPendingPlanSave() {
    clearTimeout(savePlanTimer);
    if (pendingPlanSave) {
      const fn = pendingPlanSave;
      pendingPlanSave = null;
      fn();
    }
  }

  const moveSceneAcross = (...args) => inTurn(() => moveSceneNow(...args));

  async function moveSceneNow(fromN, wasAt, toN, wasTo = undefined, { recordUndo = true, text = undefined } = {}) {
    const fromCur = planOf(fromN);
    // Where it stands now: another change may have gone before.
    const index = text === undefined ? Number(wasAt) : spot(fromCur.scenes || [], Number(wasAt), text);
    if (index < 0) return;
    const toIndex = wasTo === undefined ? undefined : Math.max(0, Number(wasTo) + index - Number(wasAt));
    const toCur = planOf(toN);
    const body = {
      fromN: Number(fromN),
      index: Number(index),
      toN: Number(toN),
      ...(toIndex !== undefined ? { toIndex: Number(toIndex) } : {}),
      ...(fromCur.rev ? { expectedFromRev: fromCur.rev } : {}),
      ...(Number(fromN) !== Number(toN) && toCur.rev ? { expectedToRev: toCur.rev } : {}),
    };
    try {
      plansEpoch++;
      const res = await ctx.api('POST', `/api/manuscripts/${encodeURIComponent(msId)}/plans/move-scene`, body);
      plansEpoch++;
      for (const [k, p] of Object.entries(res.plans || {})) {
        const numK = Number(k);
        if (p.file || p.source) plansByN.set(numK, p);
        else plansByN.delete(numK);
      }
      if (recordUndo && res.moved) {
        const m = res.moved;
        pushUndo({
          label: m.fromN === m.toN ? 'Reordered scene.' : 'Moved scene to another chapter.',
          undo: () => moveSceneAcross(m.toN, m.toIndex, m.fromN, m.fromIndex, { recordUndo: false }),
        });
      }
      renderPanorama();
      renderDesk();
    } catch (err) {
      if (err.status === 409) {
        await reloadPlans();
        setStatus('This plan changed elsewhere. Refreshed.');
      } else {
        setStatus(err.message || 'Could not move scene.');
      }
    }
  }

  // The pane is drawn again when something was saved. What you are typing meanwhile, and the caret, stay where they are.
  let redrawing = false;
  let composing = false;
  let drawLater = false;
  const drawnAs = new WeakMap();
  leftPane.addEventListener('compositionstart', () => { composing = true; });
  leftPane.addEventListener('compositionend', () => {
    composing = false;
    if (drawLater) {
      drawLater = false;
      setTimeout(() => { if (!dead) renderPlanPane(); });
    }
  });
  const fieldsIn = () => [...leftPane.querySelectorAll('input, textarea')];
  const nameOfField = (f) => [f.className, f.placeholder, f.classList.contains('sh-scene-input') ? drawnAs.get(f) : ''].join('|');

  function putInPane(n, ...children) {
    const same = Number(leftPane.dataset.n) === n;
    const held = !same ? [] : fieldsIn()
      .filter((f) => f === document.activeElement || f.value !== drawnAs.get(f))
      .map((f) => ({ name: nameOfField(f), value: f.value, dirty: f.value !== drawnAs.get(f), at: f === document.activeElement ? [f.selectionStart, f.selectionEnd] : null }));
    redrawing = same;
    leftPane.replaceChildren(...children);
    redrawing = false;
    leftPane.dataset.n = String(n);
    const fields = fieldsIn();
    for (const f of fields) drawnAs.set(f, f.value);
    for (const x of held) {
      const f = fields.find((y) => nameOfField(y) === x.name);
      if (!f) continue;
      if (x.dirty && f.value !== x.value) {
        f.value = x.value;
        // The browser tells of a change only when you typed in this very field.
        let told = false;
        f.addEventListener('change', () => { told = true; }, { once: true });
        f.addEventListener('blur', () => { if (!told && !redrawing) f.dispatchEvent(new Event('change')); }, { once: true });
        if (f.tagName === 'TEXTAREA') f.dispatchEvent(new Event('input'));
      }
      if (x.at) {
        f.focus({ preventScroll: true });
        f.setSelectionRange(...x.at);
      }
    }
  }

  function renderPlanPane() {
    if (outlinePreview && previewSelectedIdx != null) {
      const oc = (outlinePreview.chapters || []).find((c) => c.index === previewSelectedIdx);
      if (oc) {
        const previewHead = h('div', { class: 'sh-ch-head' }, h('div', { class: 'sh-ch-head-main' }, h('span', { class: 'sh-ch-no' }, String(oc.index)), h('span', { class: 'sh-ch-title sh-ch-title-static' }, oc.title)));
        const src = h('div', { class: 'sh-plan-source' }, h('span', null, 'From'), h('a', { href: '#human-memory/n/' + enc(outlinePreview.note.path) }, outlinePreview.note.title));
        const body = h('div', { class: 'sh-plan-preview-body' }, oc.body || '');
        delete leftPane.dataset.n;
        leftPane.replaceChildren(previewHead, src, body);
        return;
      }
    }
    const ch = chapterByN(selectedN);
    if (!ch) {
      leftPane.replaceChildren();
      delete leftPane.dataset.n;
      return;
    }
    const n = Number(ch.n);
    const chs = chapters();
    const idx = chs.findIndex((c) => Number(c.n) === n);
    if (composing && Number(leftPane.dataset.n) === n) {
      drawLater = true;
      return;
    }
    const plan = planNow(n);
    const conflict = planConflictByN.get(n);
    const st = conflict?.localPatch?.status !== undefined ? conflict.localPatch.status : chapterStatus(ch, plan);
    const showLowerWrite = Number(n) !== Number(stoppedN);

    const isSoloThought = !outlinePreview && chs.length === 1 && Number(chs[0].words || 0) === 0;
    const chTitleInput = h('input', {
      type: 'text',
      class: 'sh-ch-title' + (!ch.title?.trim() ? ' is-untitled' : ''),
      value: ch.title || '',
      placeholder: isSoloThought ? '' : essay ? `Section ${idx + 1}` : `Chapter ${idx + 1}`,
      'aria-label': 'Chapter title',
      onchange: () => {
        if (redrawing) return;
        const nextTitle = chTitleInput.value.trim();
        if (nextTitle === (ch.title || '')) return;
        const prevOrder = buildOrderPayload(parts(), chs);
        const nextChs = chs.map((c) => (Number(c.n) === n ? { ...c, title: nextTitle } : c));
        saveOrder(buildOrderPayload(parts(), nextChs), prevOrder, 'Renamed chapter.', null);
      },
      onkeydown: (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          chTitleInput.blur();
        }
      },
    });

    const statusBar = h(
      'div',
      { class: 'sh-status-row', role: 'radiogroup', 'aria-label': 'Chapter stage' },
      ...STATUSES.map(([id, label]) =>
        h(
          'button',
          {
            type: 'button',
            role: 'radio',
            class: 'sh-status-btn' + (st === id ? ' is-on' : ''),
            'aria-checked': String(st === id),
            onclick: async () => {
              const activeConflict = planConflictByN.get(n);
              if (activeConflict) {
                activeConflict.localPatch = { ...activeConflict.localPatch, status: id };
                renderPlanPane();
                return;
              }
              const prev = { status: planOf(n).status || '' };
              await saveChapterPlan(n, { status: id }, { undoLabel: `Marked ${label.toLowerCase()}.`, prevSnapshot: prev });
              renderDesk();
            },
          },
          label
        )
      )
    );

    const headRow = h(
      'div',
      { class: 'sh-ch-head' },
      h('div', { class: 'sh-ch-head-main' }, h('span', { class: 'sh-ch-no' }, String(idx + 1)), chTitleInput),
      showLowerWrite ? h('a', { class: 'sh-write-btn sh-write-btn-sub', href: `#studio/${msId}/${nn(n)}` }, 'Write') : null
    );

    const planArea = h('textarea', {
      class: 'sh-plan-text',
      rows: '2',
      placeholder: 'What happens in this chapter',
      'aria-label': 'Chapter plan',
    });
    planArea.value = conflict?.localPatch?.plan !== undefined ? conflict.localPatch.plan : (plan.plan || '');
    const autoGrow = () => {
      planArea.style.height = 'auto';
      planArea.style.height = Math.max(44, planArea.scrollHeight) + 'px';
    };
    const commitPlanText = () => {
      const next = planArea.value.trim();
      const activeConflict = planConflictByN.get(n);
      if (activeConflict) {
        const nextC = mergeOrderedPatch(activeConflict.localPatch, activeConflict.fieldSeqs, { plan: next }, { plan: nextEditSeq() });
        activeConflict.localPatch = nextC.patch;
        activeConflict.fieldSeqs = nextC.fieldSeqs;
        return;
      }
      const typed = planArea.value;
      saveChapterPlan(n, (now) => (next === (now.plan || '') ? null : { plan: next })).then((saved) => { if (saved) drawnAs.set(planArea, typed); });
    };
    planArea.addEventListener('input', () => {
      autoGrow();
      const activeConflict = planConflictByN.get(n);
      if (activeConflict) {
        const nextC = mergeOrderedPatch(activeConflict.localPatch, activeConflict.fieldSeqs, { plan: planArea.value.trim() }, { plan: nextEditSeq() });
        activeConflict.localPatch = nextC.patch;
        activeConflict.fieldSeqs = nextC.fieldSeqs;
        return;
      }
      clearTimeout(savePlanTimer);
      pendingPlanSave = commitPlanText;
      savePlanTimer = setTimeout(() => {
        pendingPlanSave = null;
        commitPlanText();
      }, 650);
    });
    planArea.addEventListener('blur', () => flushPendingPlanSave());
    requestAnimationFrame(autoGrow);

    const scenes = plan.scenes || [];
    const sceneRows = scenes.map((scText, si) => {
      let was = scText;
      const saveSceneEditIfDirty = async () => {
        const v = input.value.trim();
        if (!v || v === was) return true;
        const before = was;
        was = v;
        const saved = await saveChapterPlan(n, (now) => {
          const list = [...(now.scenes || [])], at = spot(list, si, before);
          if (at < 0) list.push(v); // taken away meanwhile: your words stay
          else list[at] = v;
          return { scenes: list };
        });
        if (saved) drawnAs.set(input, v);
        return Boolean(saved);
      };
      const removeScene = async () => {
        const removed = was;
        await saveChapterPlan(n, (now) => {
          const list = [...(now.scenes || [])], at = spot(list, si, removed);
          if (at < 0) return null;
          list.splice(at, 1);
          return { scenes: list };
        }, {
          undoLabel: 'Removed scene.',
          undoFn: () => restoreRemovedListItem(n, 'scenes', removed, si),
        });
        renderDesk();
      };

      const input = h('input', {
        type: 'text',
        class: 'sh-scene-input',
        value: scText,
        'aria-label': `Scene ${si + 1}`,
        onchange: () => {
          if (redrawing) return;
          if (input.value.trim()) saveSceneEditIfDirty();
          else removeScene();
        },
        onkeydown: async (e) => {
          if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
            e.preventDefault();
            const to = si + (e.key === 'ArrowUp' ? -1 : 1);
            if (to >= 0 && to < scenes.length) {
              if (await saveSceneEditIfDirty()) await moveSceneAcross(n, si, n, to, { text: was });
            }
          } else if (e.altKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
            e.preventDefault();
            const targetCh = chs[idx + (e.key === 'ArrowLeft' ? -1 : 1)];
            if (targetCh) {
              if (await saveSceneEditIfDirty()) await moveSceneAcross(n, si, Number(targetCh.n), undefined, { text: was });
            }
          } else if (e.key === 'Enter') {
            e.preventDefault();
            input.blur();
          }
        },
      });

      const row = h(
        'li',
        {
          class: 'sh-scene-row',
          draggable: 'true',
          'data-scene-index': String(si),
          ondragstart: (e) => {
            dragScene = { fromN: n, index: si, text: () => was, saveDirty: saveSceneEditIfDirty };
            dragChapterN = null;
            row.classList.add('is-dragging');
            e.dataTransfer?.setData('text/plain', `scene:${n}:${si}`);
            if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move';
          },
          ondragend: () => {
            dragScene = null;
            row.classList.remove('is-dragging');
            for (const x of leftPane.querySelectorAll('.is-drop')) x.classList.remove('is-drop');
            for (const x of stripEl.querySelectorAll('.is-drop-scene')) x.classList.remove('is-drop-scene');
          },
          ondragover: (e) => {
            if (!dragScene || dragScene.fromN !== n || dragScene.index === si) return;
            e.preventDefault();
            row.classList.add('is-drop');
          },
          ondragleave: () => row.classList.remove('is-drop'),
          ondrop: async (e) => {
            e.preventDefault();
            row.classList.remove('is-drop');
            if (dragScene && dragScene.fromN === n && dragScene.index !== si) {
              const sc = dragScene;
              dragScene = null;
              if (!sc.saveDirty || (await sc.saveDirty())) {
                await moveSceneAcross(n, sc.index, n, si, { text: sc.text() });
              }
            }
          },
        },
        h('span', { class: 'sh-scene-handle', title: 'Drag to reorder or drop on another chapter' }, gripIcon()),
        input,
        h(
          'button',
          {
            type: 'button',
            class: 'sh-row-del',
            'aria-label': `Remove scene ${si + 1}`,
            onclick: removeScene,
          },
          'Remove'
        )
      );
      return row;
    });

    const addSceneInput = h('input', {
      type: 'text',
      class: 'sh-add-inline',
      placeholder: 'Add a scene',
      'aria-label': 'Add a scene',
      onkeydown: async (e) => {
        if (e.key !== 'Enter') return;
        const v = addSceneInput.value.trim();
        if (!v) return;
        e.preventDefault();
        addSceneInput.value = '';
        await saveChapterPlan(n, (now) => ({ scenes: [...(now.scenes || []), v] }));
        renderDesk();
      },
    });

    const scenesBlock = h(
      'div',
      { class: 'sh-block' },
      h('h2', { class: 'sh-subhead' }, 'Scenes'),
      sceneRows.length ? h('ol', { class: 'sh-scenes' }, ...sceneRows) : null,
      addSceneInput
    );

    const makeSimpleList = (heading, fieldKey, placeholder, itemClass) => {
      const items = plan[fieldKey] || [];
      const rows = items.map((txt, ii) =>
        h(
          'li',
          { class: 'sh-simple-row ' + itemClass },
          h('span', { class: 'sh-simple-text' }, txt),
          h(
            'button',
            {
              type: 'button',
              class: 'sh-row-del',
              'aria-label': `Remove ${heading.toLowerCase()} item`,
              onclick: async () => {
                await saveChapterPlan(n, (now) => {
                  const cur = [...(now[fieldKey] || [])], at = spot(cur, ii, txt);
                  if (at < 0) return null;
                  cur.splice(at, 1);
                  return { [fieldKey]: cur };
                }, {
                  undoLabel: 'Removed line.',
                  undoFn: () => restoreRemovedListItem(n, fieldKey, txt, ii),
                });
                renderDesk();
              },
            },
            'Remove'
          )
        )
      );
      const addInput = h('input', {
        type: 'text',
        class: 'sh-add-inline',
        placeholder,
        'aria-label': placeholder,
        onkeydown: async (e) => {
          if (e.key !== 'Enter') return;
          const v = addInput.value.trim();
          if (!v) return;
          e.preventDefault();
          addInput.value = '';
          await saveChapterPlan(n, (now) => ({ [fieldKey]: [...(now[fieldKey] || []), v] }));
          renderDesk();
        },
      });
      return h(
        'div',
        { class: 'sh-block sh-block-compact' },
        h('h2', { class: 'sh-subhead' }, heading),
        rows.length ? h('ul', { class: 'sh-simple-list' }, ...rows) : null,
        addInput
      );
    };

    const linesBlock = makeSimpleList('Lines', 'lines', 'A line of dialogue or phrase', 'is-line');
    const openBlock = makeSimpleList('Open', 'questions', 'An open question', 'is-open');

    let agentEl = null;
    const remark = chapterAgentRemark(n);
    if (remark) {
      if (remark.el) {
        agentEl = h('div', { class: 'sh-agent-spot' }, remark.el);
      } else if (ctx.agentGloss) {
        agentEl = h(
          'div',
          { class: 'sh-agent-spot' },
          ctx.agentGloss(remark.agent, { kind: remark.kind, title: remark.title, text: remark.text })
        );
      }
    }

    const sourceLine = plan.source?.notePath
      ? h('div', { class: 'sh-plan-source' }, h('span', null, 'From'), h('a', { href: '#human-memory/n/' + enc(plan.source.notePath) }, plan.source.noteTitle || plan.source.notePath.split('/').pop()))
      : null;

    putInPane(
      n,
      ...[
        headRow,
        statusBar,
        sourceLine,
        planArea,
        scenesBlock,
        h('div', { class: 'sh-two-lists' }, linesBlock, openBlock),
        agentEl,
      ].filter(Boolean)
    );
    if (planConflictByN.has(n)) showPlanConflictBanner(n);
  }

  async function openNoteInline(notePath) {
    if (expandedNotePath === notePath) {
      expandedNotePath = null;
      renderNotesPane();
      return;
    }
    expandedNotePath = notePath;
    renderNotesPane();
    if (!noteBodyCache.has(notePath)) {
      try {
        const res = await read('/api/notes/file?' + new URLSearchParams({ path: notePath }));
        if (!dead && res?.note) {
          noteBodyCache.set(notePath, res.note.content || '');
          if (expandedNotePath === notePath) renderNotesPane();
        }
      } catch {
        // leave opening excerpt visible
      }
    }
  }

  async function followWikiLink(target) {
    try {
      const r = await read('/api/notes/resolve?' + new URLSearchParams({ target }));
      if (r?.resolvedPath) {
        const inBook = belongs.folders.some(f => r.resolvedPath.toLowerCase().startsWith(f.toLowerCase() + '/'));
        if (inBook) {
          expandedNotePath = null;
          await openNoteInline(r.resolvedPath);
        } else {
          ctx.go('#human-memory/n/' + enc(r.resolvedPath));
        }
        return;
      }
    } catch {
      // fall through
    }
    setStatus(`No note is called ${target}.`);
  }

  async function attachFolder(folderPath) {
    const nextFolders = [...new Set([...(belongs.folders || []), folderPath])];
    try {
      belongs = await ctx.api('PUT', `/api/manuscripts/${encodeURIComponent(msId)}/belongs`, {
        folders: nextFolders,
        showFirst: Boolean(belongs.showFirst),
      });
      renderPanorama();
      refreshChapterNotes();
    } catch (err) {
      setStatus(err.message || 'Could not attach folder.');
    }
  }

  /** One quiet line that unfolds into a body + Save button only when you start typing; preserves draft across re-renders. */
  function makeOneLineNewNote(defaultFolder) {
    const showMore = Boolean(newNoteDraft.expanded || newNoteDraft.title || newNoteDraft.body);
    const bodyWrap = h('div', { class: 'sh-newnote-more', hidden: !showMore });
    const titleField = h('input', {
      type: 'text',
      class: 'sh-newnote-line',
      value: newNoteDraft.title,
      placeholder: 'New note',
      'aria-label': 'New note',
      oninput: () => {
        newNoteDraft.title = titleField.value;
        if (titleField.value.trim()) {
          newNoteDraft.expanded = true;
          bodyWrap.hidden = false;
        }
      },
      onkeydown: (e) => {
        if (e.key === 'Enter' && titleField.value.trim()) {
          e.preventDefault();
          newNoteDraft.expanded = true;
          bodyWrap.hidden = false;
          bodyField.focus();
        } else if (e.key === 'Escape' && !titleField.value.trim() && !bodyField.value.trim()) {
          newNoteDraft.expanded = false;
          bodyWrap.hidden = true;
        }
      },
    });
    const bodyField = h('textarea', {
      class: 'sh-newnote-body',
      rows: '3',
      placeholder: 'Write what you know',
      'aria-label': 'Note text',
      oninput: () => {
        newNoteDraft.body = bodyField.value;
      },
    });
    bodyField.value = newNoteDraft.body;
    const saveBtn = h(
      'button',
      {
        type: 'button',
        class: 'sh-newnote-save',
        onclick: async () => {
          const title = titleField.value.trim();
          const content = bodyField.value.trim();
          if (!title && !content) {
            titleField.focus();
            return;
          }
          const folder = defaultFolder || (draft?.manuscript?.title || msMeta.title || 'Notes').trim();
          saveBtn.disabled = true;
          try {
            const created = await ctx.api('POST', '/api/notes/file', {
              folder,
              title: title || 'Untitled',
              content: content ? content + '\n' : '',
            });
            const note = created?.note;
            newNoteDraft = { title: '', body: '', expanded: false };
            if (!belongs.folders.some((f) => f.toLowerCase() === folder.toLowerCase())) {
              belongs = await ctx.api('PUT', `/api/manuscripts/${encodeURIComponent(msId)}/belongs`, {
                folders: [...belongs.folders, folder],
                showFirst: Boolean(belongs.showFirst),
              });
            }
            contents.clear();
            forFind = null;
            openFolders.clear();
            noteQuery = '';
            if (note?.path) {
              noteBodyCache.set(note.path, note.content || content);
              expandedNotePath = note.path;
            }
            renderPanorama();
            refreshChapterNotes();
            setStatus('Note created.');
          } catch (err) {
            saveBtn.disabled = false;
            setStatus(err.message || 'Could not create note.');
          }
        },
      },
      'Save note'
    );
    bodyWrap.append(bodyField, saveBtn);
    return h('div', { class: 'sh-newnote-one' }, titleField, bodyWrap);
  }

  let finding = false;
  async function fetchForFind() {
    if (finding) return;
    finding = true;
    try {
      const { notes } = await requestNotes({ find: true });
      if (reads.signal.aborted) return;
      forFind = notes;
      if (noteQuery.trim()) renderNotesPane();
    } catch {
      if (!reads.signal.aborted) setStatus('Could not read your notes.');
    } finally { finding = false; }
  }

  async function toggleFolder(folder) {
    if (openFolders.has(folder)) openFolders.delete(folder);
    else {
      openFolders.add(folder);
      if (!contents.has(folder)) {
        try {
          const { notes } = await requestNotes({ folder });
          if (reads.signal.aborted || !openFolders.has(folder)) return;
          contents.set(folder, notes);
        } catch {
          openFolders.delete(folder);
          if (!reads.signal.aborted) setStatus('Could not read that folder.');
          return;
        }
      }
    }
    renderNotesPane();
  }

  function renderNotesPane({ keepFindFocus = false } = {}) {
    const { total, notes: matched } = summary;
    const active = document.activeElement;
    const writingNote = active?.closest('.sh-newnote-one');
    const paint = (...items) => {
      // A chapter or folder can arrive while you are typing a new note.
      // Leave the editor itself, its selection and its composition in place.
      if (writingNote && rightPane.contains(writingNote)) {
        for (const el of [...rightPane.children]) if (el !== writingNote) el.remove();
        writingNote.before(...items.filter(Boolean));
      } else rightPane.replaceChildren(...items.filter(Boolean), makeOneLineNewNote(primaryFolder));
    };
    const primaryFolder = belongs.folders?.[0] || '';
    const curProj = studioProjects.find((p) => !p.notesOnly && p.works?.some((w) => w.id === msId));
    const sharedFolder = curProj && curProj.works.length > 1 ? (curProj.folder || primaryFolder) : '';
    const mountRules = (el) => window.renderProjectRules?.(el, msId, sharedFolder ? { folder: sharedFolder } : undefined);

    const rulesMount = h('div', { class: 'sh-project-rules', 'data-project-rules': msId });

    const totalLabel = total ? `The notes of this book · ${num(total)}` : 'The notes of this book';
    const head = h(
      'div',
      { class: 'sh-notes-head' },
      h('h2', { class: 'sh-notes-head-title' }, totalLabel),
      primaryFolder
        ? h('a', { class: 'sh-notes-open', href: '#human-memory/f/' + enc(primaryFolder) }, 'In Notes')
        : null
    );

    if (!notesLoaded) {
      rightPane.replaceChildren(rulesMount, head);
      return;
    }

    // Case 1: No folder attached to this book yet -> plain folder lines (other books' folders last) + one-line New note
    if (!total) {
      const folders = chooseableFolders();
      const folderPicks = folders.length
        ? h(
            'div',
            { class: 'sh-folder-picks' },
            h('p', { class: 'sh-pick-lead' }, 'Choose a folder'),
            h(
              'ul',
              { class: 'sh-folder-lines' },
              ...folders.slice(0, 10).map((f) =>
                h(
                  'li',
                  { class: 'sh-folder-line-item' + (f.usedElsewhere ? ' is-other' : '') },
                  h(
                    'button',
                    {
                      type: 'button',
                      class: 'sh-folder-line',
                      onclick: () => attachFolder(f.path),
                    },
                    h('span', { class: 'sh-folder-name' }, f.label),
                    h('span', { class: 'sh-folder-count' }, plural(f.count, 'note', 'notes'))
                  )
                )
              )
            )
          )
        : null;

      paint(rulesMount, head, folderPicks);
      mountRules(rulesMount);
      return;
    }

    // Helper for a note row where the name itself opens the note inline (no "Open" button beside every row!)
    const renderNoteRow = (note) => {
      const isOpen = expandedNotePath === note.path;
      const body = isOpen ? noteBodyCache.get(note.path) : null;
      const excerpt = cleanExcerpt(note.opening || '', 150);
      return h(
        'article',
        { class: 'sh-note-card' + (isOpen ? ' is-open' : '') },
        h(
          'button',
          {
            type: 'button',
            class: 'sh-note-title',
            'aria-expanded': String(isOpen),
            onclick: () => openNoteInline(note.path),
          },
          note.title || 'Untitled'
        ),
        isOpen
          ? h(
              'div',
              { class: 'sh-note-full' },
              body != null ? renderNoteMarkdown(body, followWikiLink) : h('p', { class: 'sh-note-p' }, excerpt),
              h('a', { class: 'sh-note-edit-link', href: '#human-memory/n/' + enc(note.path) }, 'Open in Notes')
            )
          : excerpt
            ? h('p', { class: 'sh-note-excerpt' }, excerpt)
            : null
      );
    };

    const moreLine = (left, onMore) =>
      left > 0
        ? h('button', { type: 'button', class: 'sh-more-notes', onclick: onMore }, `${num(left)} more`)
        : null;

    // Quiet find field to search across 1,000+ notes of the book
    const findInput = h('input', {
      type: 'search',
      class: 'sh-note-find',
      value: noteQuery,
      placeholder: 'Find a note',
      'aria-label': 'Find a note',
      oninput: () => {
        noteQuery = findInput.value;
        findShown = 24;
        if (noteQuery.trim() && !forFind) { fetchForFind(); return; }
        renderNotesPane({ keepFindFocus: true });
      },
      onkeydown: (e) => {
        if (e.key === 'Escape' && noteQuery) {
          e.preventDefault();
          noteQuery = '';
          findShown = 24;
          renderNotesPane({ keepFindFocus: true });
        }
      },
    });

    const q = noteQuery.trim().toLowerCase();
    let bodyNodes = [];

    if (q) {
      const roots = belongs?.folders || [];
      const allFound = (forFind || [])
        .filter(
          (n) =>
            String(n.title || '').toLowerCase().includes(q) ||
            String(n.opening || '').toLowerCase().includes(q) ||
            String(n.folder || '').toLowerCase().includes(q)
        )
        .sort((a, b) => folderTier(a.path, roots) - folderTier(b.path, roots));
      const shown = allFound.slice(0, findShown);
      bodyNodes = [
        shown.length
          ? h(
              'div',
              { class: 'sh-notes-list' },
              ...shown.map(renderNoteRow),
              moreLine(allFound.length - shown.length, () => {
                findShown += 48;
                renderNotesPane();
              })
            )
          : h('p', { class: 'sh-notes-none' }, 'Nothing matches.'),
      ];
    } else {
      // 1. For this chapter (notes named in its plan or prose)
      const shownCh = matched.slice(0, forChapterShown);
      const forChapterEl = shownCh.length
        ? h(
            'div',
            { class: 'sh-notes-section' },
            h('h3', { class: 'sh-subhead' }, 'For this chapter'),
            h(
              'div',
              { class: 'sh-notes-list' },
              ...shownCh.map(renderNoteRow),
              moreLine(matched.length - shownCh.length, () => {
                forChapterShown += 16;
                renderNotesPane();
              })
            )
          )
        : null;

      // 2. The folders of the book as plain lines with counts, opening in place
      const subFolders = bookSubfolders();
      const foldersEl = subFolders.length
        ? h(
            'div',
            { class: 'sh-notes-section' },
            h(
              'ul',
              { class: 'sh-folder-lines' },
              ...subFolders.map((fg) => {
                const isOpen = openFolders.has(fg.key);
                const limit = folderShown.get(fg.key) || 30;
                const visible = isOpen ? fg.notes.slice(0, limit) : [];
                return h(
                  'li',
                  { class: 'sh-folder-line-item' + (isOpen ? ' is-open' : '') + (fg.oldPaper ? ' is-old' : '') },
                  h(
                    'button',
                    {
                      type: 'button',
                      class: 'sh-folder-line',
                      'aria-expanded': String(isOpen),
                      onclick: () => toggleFolder(fg.key),
                    },
                    h('span', { class: 'sh-folder-left' }, foldIcon(!isOpen), h('span', { class: 'sh-folder-name' }, fg.label)),
                    h('span', { class: 'sh-folder-count' }, num(fg.count))
                  ),
                  isOpen
                    ? h(
                        'div',
                        { class: 'sh-folder-contents' },
                        ...visible.map(renderNoteRow),
                        moreLine(fg.count - visible.length, () => {
                          folderShown.set(fg.key, limit + 60);
                          renderNotesPane();
                        })
                      )
                    : null
                );
              })
            )
          )
        : null;

      bodyNodes = [forChapterEl, foldersEl].filter(Boolean);
    }

    // Keep heading and Find in sight while the notes scroll; one-line "New note" stands at the bottom
    const stickyTop = h('div', { class: 'sh-notes-sticky' }, rulesMount, head, findInput);
    paint(stickyTop, ...bodyNodes);
    mountRules(rulesMount);

    if (keepFindFocus || active?.matches('.sh-note-find')) {
      const f = rightPane.querySelector('.sh-note-find');
      if (f) {
        f.focus();
        f.setSelectionRange(f.value.length, f.value.length);
      }
    }
  }

  function renderDesk() {
    renderPlanPane();
    refreshChapterNotes();
  }

  function reconcileUnsavedPlans(plansVerified) {
    if (!unsavedByN.size) return;
    let promoted = false;
    for (const [n, entry] of [...unsavedByN.entries()]) {
      if (!entry.baseRev) {
        if (plansVerified) {
          planConflictByN.set(n, { serverPlan: planOf(n), localPatch: { ...entry.patch }, fieldSeqs: { ...(entry.fieldSeqs || {}) } });
          unsavedByN.delete(n);
          promoted = true;
        }
      } else {
        saveChapterPlan(n, null);
      }
    }
    if (promoted) {
      if (planConflictByN.has(Number(selectedN))) showPlanConflictBanner(Number(selectedN));
      setStatus('This plan changed elsewhere. Both versions are kept here.');
    } else if (unsavedByN.size) {
      setStatus('An earlier plan change could not be saved yet. Your text is still here.');
    }
  }

  async function reloadDraft() {
    draft = await ctx.api('GET', `/api/manuscripts/${encodeURIComponent(msId)}/draft`);
    if (stoppedN == null || !chapterByN(stoppedN)) stoppedN = resolveStoppedChapter();
    if (selectedN == null || !chapterByN(selectedN)) {
      const qCh = Number(route.query?.get?.('ch'));
      selectedN = qCh && chapterByN(qCh) ? qCh : stoppedN;
    }
    if (!foldInitialized) {
      foldInitialized = true;
      const chs = chapters();
      const ps = parts();
      if (ps.length > 1 && chs.length > AUTO_FOLD_THRESHOLD) {
        const activePart = chapterByN(selectedN)?.part;
        foldedParts = new Set(ps.map((p) => Number(p.n)).filter((pn) => pn !== Number(activePart)));
      }
    }
    renderHeader();
    renderPanorama();
    renderDesk();
    reconcileUnsavedPlans(Boolean(emptyPlanRev));

    if (!people || people.fresh === false) {
      refreshPeopleNow();
    }
  }

  async function refreshPeopleNow() {
    if (peopleRefreshInFlight || dead) return;
    peopleRefreshInFlight = true;
    const encId = encodeURIComponent(msId);
    try {
      const [freshPeople, freshNotes] = await Promise.all([
        read(`/api/manuscripts/${encId}/people?now=1`).catch(() => null),
        read(`/api/manuscripts/${encId}/people/notes`).catch(() => null),
      ]);
      if (reads.signal.aborted) return;
      if (freshPeople) people = freshPeople;
      if (freshNotes?.notes) peopleNotes = freshNotes.notes;
      const chs = chapters();
      const isSolo = chs.length === 1 && Number(chs[0].words || 0) === 0;
      currentStrands = isSolo
        ? []
        : selectStrands({
            people,
            plansByN,
            selectedN,
            chapterNs: chs.map((c) => Number(c.n)),
          });
      panoramaEl.classList.toggle('has-strands', currentStrands.length > 0);
      scheduleStrandsRedraw();
      if (!rightPane.contains(document.activeElement)) {
        refreshChapterNotes();
      }
    } finally {
      peopleRefreshInFlight = false;
    }
  }

  async function reloadPlans({ forceRev = false } = {}) {
    const epoch = ++plansEpoch;
    const res = await read(`/api/manuscripts/${encodeURIComponent(msId)}/plans`).catch(() => ({ plans: {} }));
    if (dead || reads.signal.aborted || epoch !== plansEpoch) return;
    if (res?.emptyRev) emptyPlanRev = res.emptyRev;
    outlineInfo = res?.outline || null;
    renderOutlineBar();
    const active = document.activeElement;
    const editingSelected = Boolean(
      selectedN != null && leftPane.contains(active) && (active?.tagName === 'INPUT' || active?.tagName === 'TEXTAREA')
    );
    const heldSelected = editingSelected && !forceRev ? plansByN.get(Number(selectedN)) : null;

    const nextMap = new Map();
    for (const [k, p] of Object.entries(res?.plans || {})) nextMap.set(Number(k), p);

    if (editingSelected && !forceRev) {
      // Preserve the displayed chapter's revision while the user is actively editing it,
      // so the next save checks against what they saw instead of silently overwriting the other edit.
      if (heldSelected) nextMap.set(Number(selectedN), heldSelected);
      else nextMap.delete(Number(selectedN));
    }

    const selKey = selectedN != null ? Number(selectedN) : null;
    const prevSel = selKey != null ? plansByN.get(selKey) : null;
    const nextSel = selKey != null ? nextMap.get(selKey) : null;
    const selectedChanged = (prevSel?.rev || '') !== (nextSel?.rev || '') || (prevSel?.file || '') !== (nextSel?.file || '');
    const anyChanged =
      nextMap.size !== plansByN.size ||
      [...nextMap.entries()].some(([k, p]) => plansByN.get(k)?.rev !== p.rev || plansByN.get(k)?.file !== p.file);

    plansByN = nextMap;
    if (!anyChanged) return;
    renderPanorama();
    if (!editingSelected && selectedChanged) {
      renderDesk();
    }
    refreshPeopleNow();
  }

  async function loadAll() {
    const encId = encodeURIComponent(msId);
    // Stage 1: render chapters and plan pane as soon as draft + plans arrive (do not wait on people/notes/projects)
    const [draftRes, plansRes] = await Promise.all([
      read(`/api/manuscripts/${encId}/draft`),
      read(`/api/manuscripts/${encId}/plans`).catch(() => null),
    ]);
    if (dead) return;

    draft = draftRes;
    const plansVerified = Boolean(plansRes);
    if (plansRes?.emptyRev) emptyPlanRev = plansRes.emptyRev;
    outlineInfo = plansRes?.outline || null;
    plansByN = new Map();
    for (const [k, p] of Object.entries(plansRes?.plans || {})) plansByN.set(Number(k), p);

    stoppedN = resolveStoppedChapter();
    const qCh = Number(route.query?.get?.('ch'));
    selectedN = qCh && chapterByN(qCh) ? qCh : stoppedN;
    const chs = chapters();
    const ps = parts();
    if (ps.length > 1 && chs.length > AUTO_FOLD_THRESHOLD) {
      const activePart = chapterByN(selectedN)?.part;
      foldedParts = new Set(ps.map((p) => Number(p.n)).filter((pn) => pn !== Number(activePart)));
    }
    foldInitialized = true;

    renderHeader();
    renderPanorama();
    renderPlanPane();
    renderNotesPane();
    reconcileUnsavedPlans(plansVerified);

    requestAnimationFrame(() => {
      if (dead) return;
      const selEl = stripEl.querySelector(`.sh-chapter[data-n="${selectedN}"]`);
      if (selEl) {
        const trackRect = trackEl.getBoundingClientRect();
        const selRect = selEl.getBoundingClientRect();
        if (selRect.right > trackRect.right - 20 || selRect.left < trackRect.left) {
          selEl.scrollIntoView({ inline: 'center', block: 'nearest' });
        }
      }
      scheduleStrandsRedraw();
    });

    // Stage 2: stream threads, notes/projects, and agent remarks without blocking or disturbing typing
    Promise.all([
      read(`/api/manuscripts/${encId}/people`).catch(() => null),
      read(`/api/manuscripts/${encId}/people/notes`).catch(() => ({ notes: {} })),
    ]).then(([peopleRes, peopleNotesRes]) => {
      if (dead) return;
      people = peopleRes;
      peopleNotes = peopleNotesRes?.notes || {};
      const liveChs = chapters();
      const isSolo = liveChs.length === 1 && Number(liveChs[0].words || 0) === 0;
      currentStrands = isSolo
        ? []
        : selectStrands({ people, plansByN, selectedN, chapterNs: liveChs.map((c) => Number(c.n)) });
      panoramaEl.classList.toggle('has-strands', currentStrands.length > 0);
      scheduleStrandsRedraw();
      refreshChapterNotes();
      if (!people || people.fresh === false) refreshPeopleNow();
    });

    read('/api/studio/projects').catch(() => ({ projects: [] })).then(projRes => {
      if (dead) return;
      studioProjects = projRes?.projects || [];
      quickBar?.setProjects(studioProjects);
      if (!headerEl.contains(document.activeElement)) renderHeader();
      if (!rightPane.contains(document.activeElement)) renderNotesPane();
    });

    read(`/api/manuscripts/${encId}/asked`).catch(() => ({ asked: [] })).then((askedRes) => {
      if (dead) return;
      const next = askedRes?.asked || [];
      if (!next.length) return;
      askedList = next;
      if (chapterAgentRemark(selectedN)) renderPlanPane();
    });
  }

  const onDocClick = (e) => {
    if (switcherOpen && !e.target?.closest?.('.sh-works')) closeSwitcher();
    if (outlineMenuOpen && !e.target?.closest?.('.sh-from-wrap')) { outlineMenuOpen = false; renderPanorama(); }
  };
  document.addEventListener('click', onDocClick);

  const onKey = (e) => {
    if (dead || ctx.over?.(e)) return;
    if (e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && e.key.toLowerCase() === 'p') {
      e.preventDefault();
      if (switcherOpen) closeSwitcher();
      else if (!openSwitcher({ focusFirst: true })) ctx.go?.('#studio/projects');
      return;
    }
    if (e.key === 'Escape' && switcherOpen) {
      e.preventDefault();
      closeSwitcher();
      headerEl.querySelector('.sh-works-toggle')?.focus();
      return;
    }
    const isMod = e.ctrlKey || e.metaKey;
    if (isMod && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'z') {
      const tag = document.activeElement?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || document.activeElement?.isContentEditable) return;
      if (undoStack.length) {
        e.preventDefault();
        runUndo();
      }
    }
  };
  document.addEventListener('keydown', onKey);

  const ro = new ResizeObserver(() => {
    if (!dead) scheduleStrandsRedraw();
  });
  ro.observe(trackEl);
  ro.observe(stripEl);

  const ready = loadAll().catch((err) => {
    if (reads.signal.aborted) return;
    root.replaceChildren(
      h(
        'p',
        { class: 'desk-gone' },
        err?.status === 404 ? 'This work is not in the archive.' : 'The Studio could not be opened.'
      )
    );
  });

  const settleSaved = () => {
    flushPendingPlanSave();
    return planLine.then(() => unsavedByN.size === 0 && planConflictByN.size === 0);
  };

  return {
    home: true,
    id: msId,
    ready,
    again() {
      if (dead) return;
      scheduleStrandsRedraw();
    },
    follow() {
      if (!draft || reads.signal.aborted) return;
      reloadPlans();
    },
    focus() {
      const el = stripEl.querySelector(`.sh-chapter[data-n="${selectedN}"]`) || headerEl.querySelector('.sh-write-btn');
      el?.focus({ preventScroll: true });
    },
    save() {
      return settleSaved();
    },
    leave() { reads.abort(); },
    destroy() {
      reads.abort();
      const done = settleSaved();
      dead = true;
      clearTimeout(statusTimer);
      cancelAnimationFrame(redrawStrandsRaf);
      document.removeEventListener('click', onDocClick);
      document.removeEventListener('keydown', onKey);
      ro.disconnect();
      root.remove();
      return done;
    },
  };
}

/** Notes-only project view (#studio/folder/<encoded>): thought slip on waiting cords, living-first notes, Write to start first work. */
export function mountFolderHome(host, route, ctx) {
  const folder = dec(String(route.arg || '').replace(/^folder\//, '')).replace(/^\/+|\/+$/g, '');
  let dead = false, allArchiveNotes = [], studioProjects = [], expandedNotePath = null, noteQuery = '', findShown = 24, switcherOpen = false, creating = false;
  const noteBodyCache = new Map(), openFolders = new Set(), folderShown = new Map(), reads = new AbortController();
  const read = (url) => ctx.api('GET', url, null, { signal: reads.signal });
  const root = h('div', { class: 'page studio studio-home is-solo is-notes-only even', 'data-folder': folder });
  const headerEl = h('header', { class: 'sh-head' }), quickThoughtHost = h('div', { class: 'sh-quick-host', hidden: true });
  const undoBar = h('div', { class: 'sh-undo', role: 'status', 'aria-live': 'polite', hidden: true });
  const panoramaEl = h('section', { class: 'sh-panorama', 'aria-label': 'Thought' }), deskEl = h('section', { class: 'sh-desk sh-desk-folder', 'aria-label': 'Project notes' });
  root.append(headerEl, quickThoughtHost, undoBar, panoramaEl, deskEl);
  host.append(root);

  const folderNotes = () => allArchiveNotes.filter((n) => String(n.path || '').toLowerCase().startsWith(folder.toLowerCase() + '/'));
  const setStatus = (msg) => { undoBar.hidden = !msg; undoBar.replaceChildren(msg ? h('span', { class: 'sh-undo-msg' }, msg) : ''); if (msg) ctx.announce?.(msg); };

  async function beginWriting() {
    if (creating || !folder) return;
    creating = true;
    try {
      const created = await ctx.api('POST', '/api/manuscripts', { title: folder.split('/').pop() || UNTITLED, kind: 'novel' });
      const id = created?.manuscript?.id;
      if (!id) throw new Error('Could not start a work.');
      await ctx.api('PUT', `/api/manuscripts/${encodeURIComponent(id)}/belongs`, { folders: [folder], showFirst: false });
      await ctx.made?.();
      ctx.go(`#studio/${id}/01`);
    } catch (err) { creating = false; setStatus(err?.message || 'Could not start writing.'); }
  }

  function renderAll({ keepFindFocus = false } = {}) {
    const pool = folderNotes(), living = pool.filter((n) => !isOldPaper(n.path, [folder]));
    const firstThought = cleanExcerpt(living[0]?.opening || living[0]?.title || pool[0]?.opening || '', 220);
    const otherProj = studioProjects.filter((p) => !(p.notesOnly && p.folder?.toLowerCase() === folder.toLowerCase()));
    const menu = h('div', { class: 'sh-works-menu', hidden: !switcherOpen, role: 'menu' },
      ...otherProj.map((p) => h('a', { class: 'sh-works-item', role: 'menuitem', href: projectHref(p) }, p.title || UNTITLED)),
      h('a', { class: 'sh-works-item sh-works-all', role: 'menuitem', href: '#studio/projects' }, 'All projects'),
      h('button', { type: 'button', class: 'sh-works-item sh-works-thought', role: 'menuitem', onclick: () => openQuick(true) }, 'Note a thought'),
      h('a', { class: 'sh-works-item sh-works-new', role: 'menuitem', href: '#studio/new' }, 'New project'));
    const toggleBtn = h('button', {
      type: 'button', class: 'sh-works-btn sh-works-toggle', 'aria-expanded': String(switcherOpen), 'aria-haspopup': 'menu',
      onclick: (e) => { e.stopPropagation(); switcherOpen = !switcherOpen; menu.hidden = !switcherOpen; toggleBtn.setAttribute('aria-expanded', String(switcherOpen)); },
    }, otherProj.length > 2 ? 'All projects' : 'More');
    const worksEl = h('div', { class: 'sh-works' }, ...otherProj.slice(0, 1).map((p) => h('a', { class: 'sh-works-btn sh-proj-direct', href: projectHref(p) }, p.title || UNTITLED)), toggleBtn, menu);
    headerEl.replaceChildren(
      h('div', { class: 'sh-head-left' }, h('h1', { class: 'sh-work-title sh-folder-heading' }, folder.split('/').pop() || folder), worksEl, h('span', { class: 'sh-stats' }, plural(pool.length, 'note', 'notes'))),
      h('div', { class: 'sh-head-right' }, h('button', { type: 'button', class: 'sh-write-btn sh-continue-btn', onclick: beginWriting }, 'Write'))
    );
    panoramaEl.replaceChildren(h('div', { class: 'sh-solo-stage' }, drawWaitingCords(),
      h('div', { class: 'sh-col sh-chapter sh-solo-col is-selected form-thought', tabindex: '0' },
        h('div', { class: 'sh-sheet form-thought sh-solo-sheet' }, h('span', { class: 'sh-solo-pin', 'aria-hidden': 'true' }), firstThought ? h('div', { class: 'sh-sheet-body is-thought' }, firstThought) : null))));

    const rulesMount = h('div', { class: 'sh-project-rules', 'data-project-rules': folder });
    const head = h('div', { class: 'sh-notes-head' }, h('h2', { class: 'sh-notes-head-title' }, `The notes of this project · ${num(pool.length)}`), h('a', { class: 'sh-notes-open', href: '#human-memory/f/' + enc(folder) }, 'In Notes'));
    const findInput = h('input', { type: 'search', class: 'sh-note-find', value: noteQuery, placeholder: 'Find a note', 'aria-label': 'Find a note', oninput: () => { noteQuery = findInput.value; findShown = 24; renderAll({ keepFindFocus: true }); } });
    const renderRow = (note) => {
      const isOpen = expandedNotePath === note.path, body = isOpen ? noteBodyCache.get(note.path) : null, ex = cleanExcerpt(note.opening || '', 150);
      return h('article', { class: 'sh-note-card' + (isOpen ? ' is-open' : '') },
        h('button', {
          type: 'button', class: 'sh-note-title', 'aria-expanded': String(isOpen),
          onclick: async () => {
            expandedNotePath = isOpen ? null : note.path; renderAll();
            if (!isOpen && !noteBodyCache.has(note.path)) {
              const r = await ctx.api('GET', '/api/notes/file?' + new URLSearchParams({ path: note.path })).catch(() => null);
              if (!dead && r?.note) { noteBodyCache.set(note.path, r.note.content || ''); if (expandedNotePath === note.path) renderAll(); }
            }
          },
        }, note.title || UNTITLED),
        isOpen
          ? h('div', { class: 'sh-note-full' }, body != null ? renderNoteMarkdown(body, () => {}) : h('p', { class: 'sh-note-p' }, ex), h('a', { class: 'sh-note-edit-link', href: '#human-memory/n/' + enc(note.path) }, 'Open in Notes'))
          : ex ? h('p', { class: 'sh-note-excerpt' }, ex) : null);
    };

    const q = noteQuery.trim().toLowerCase();
    let bodyNode = null;
    if (q) {
      const found = pool.filter((n) => String(n.title || '').toLowerCase().includes(q) || String(n.opening || '').toLowerCase().includes(q)).sort((a, b) => folderTier(a.path, [folder]) - folderTier(b.path, [folder]));
      bodyNode = found.length ? h('div', { class: 'sh-notes-list' }, ...found.slice(0, findShown).map(renderRow)) : h('p', { class: 'sh-notes-none' }, 'Nothing matches.');
    } else {
      const groups = new Map(), oldNotes = [];
      for (const note of pool) {
        if (isOldPaper(note.path, [folder])) { oldNotes.push(note); continue; }
        const rel = String(note.folder || '').slice(folder.length + 1) || folder.split('/').pop();
        if (!groups.has(rel)) groups.set(rel, { key: rel, label: rel, tier: folderTier(note.folder, [folder]), notes: [] });
        groups.get(rel).notes.push(note);
      }
      const list = [...groups.values()].sort((a, b) => a.tier - b.tier || b.notes.length - a.notes.length || a.label.localeCompare(b.label));
      if (oldNotes.length) list.push({ key: '__old_paper__', label: 'Old paper', tier: 2, oldPaper: true, notes: oldNotes });
      bodyNode = h('ul', { class: 'sh-folder-lines' }, ...list.map((fg) => {
        const isOpen = openFolders.has(fg.key), lim = folderShown.get(fg.key) || 30;
        return h('li', { class: 'sh-folder-line-item' + (isOpen ? ' is-open' : '') + (fg.oldPaper ? ' is-old' : '') },
          h('button', { type: 'button', class: 'sh-folder-line', 'aria-expanded': String(isOpen), onclick: () => { if (isOpen) openFolders.delete(fg.key); else openFolders.add(fg.key); renderAll(); } },
            h('span', { class: 'sh-folder-left' }, foldIcon(!isOpen), h('span', { class: 'sh-folder-name' }, fg.label)), h('span', { class: 'sh-folder-count' }, num(fg.notes.length))),
          isOpen ? h('div', { class: 'sh-folder-contents' }, ...fg.notes.slice(0, lim).map(renderRow), fg.notes.length > lim ? h('button', { type: 'button', class: 'sh-more-notes', onclick: () => { folderShown.set(fg.key, lim + 60); renderAll(); } }, `${num(fg.notes.length - lim)} more`) : null) : null);
      }));
    }
    deskEl.replaceChildren(h('div', { class: 'sh-pane sh-pane-notes sh-folder-pane' }, h('div', { class: 'sh-notes-sticky' }, rulesMount, head, findInput), bodyNode));
    window.renderProjectRules?.(rulesMount, null, { folder });
    if (keepFindFocus) deskEl.querySelector('.sh-note-find')?.focus();
  }

  function openQuick(open) {
    switcherOpen = false;
    const menu = headerEl.querySelector('.sh-works-menu');
    if (menu) menu.hidden = true;
    headerEl.querySelector('.sh-works-toggle')?.setAttribute('aria-expanded', 'false');
    if (!open) { quickThoughtHost.hidden = true; quickThoughtHost.replaceChildren(); return; }
    const { form, input } = makeQuickThoughtBar({
      api: ctx.api, projects: studioProjects, defaultKey: studioProjects.find((p) => !p.notesOnly)?.key || studioProjects[0]?.key || '',
      onClose: () => openQuick(false),
      onKept: (res, target) => { if (res?.error) { setStatus(res.error); return; } openQuick(false); setStatus(`Kept for ${target.title || UNTITLED}.`); load().catch(() => {}); },
    });
    quickThoughtHost.replaceChildren(form); quickThoughtHost.hidden = false; input.focus();
  }

  const onDocClick = (e) => { if (switcherOpen && !e.target?.closest?.('.sh-works')) { switcherOpen = false; renderAll(); } };
  const onKey = (e) => {
    if (dead || ctx.over?.(e)) return;
    if (e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && e.key.toLowerCase() === 'p') { e.preventDefault(); switcherOpen = !switcherOpen; renderAll(); if (switcherOpen) headerEl.querySelector('.sh-works-item')?.focus(); }
    else if (e.key === 'Escape' && switcherOpen) { e.preventDefault(); switcherOpen = false; renderAll(); headerEl.querySelector('.sh-works-toggle')?.focus(); }
  };
  document.addEventListener('click', onDocClick); document.addEventListener('keydown', onKey);

  async function load() {
    const [notesRes, projRes] = await Promise.all([read('/api/notes/list?limit=5000').catch(() => ({ notes: [] })), read('/api/studio/projects').catch(() => ({ projects: [] }))]);
    if (dead) return;
    allArchiveNotes = (notesRes?.notes || []).filter((n) => n.kind === 'markdown');
    studioProjects = projRes?.projects || [];
    renderAll();
  }

  const ready = load().catch(() => { if (!dead) root.replaceChildren(h('p', { class: 'desk-gone' }, 'This project folder could not be opened.')); });
  return {
    home: true, folder: true, id: null, ready,
    again() { if (!dead) renderAll(); },
    follow() { if (!dead) load().catch(() => {}); },
    focus() { headerEl.querySelector('.sh-write-btn')?.focus({ preventScroll: true }); },
    destroy() { dead = true; reads.abort(); document.removeEventListener('click', onDocClick); document.removeEventListener('keydown', onKey); root.remove(); },
  };
}
