// Studio Table: the manuscript on the table.
// One click opens a chapter for writing where you stopped. No empty planning forms:
// each chapter may have a plain Plan card pinned beside it (preserving all stored fields).
// Beside the manuscript lie the book's notes by folder, readable in place without leaving.
import { dec, enc } from '../js/address.js';
import { h, md, shape } from '../js/dom.js';
import { folderTier, isOldPaper } from './living.js';
import { planKeeper } from './plan-keeper.js';
import { makeQuickThoughtBar } from './thought.js';
import {
  cardTextToPlanPatch,
  cleanExcerpt,
  hasPlanCardContent,
  openingParagraphs,
  planToCardText,
  tailParagraphs,
} from './table-plan.js';
import { nn, UNTITLED } from './text.js';

const num = (n) => Number(n || 0).toLocaleString('en');
const plural = (n, one, many) => `${num(n)} ${n === 1 ? one : many}`;

function chevIcon(collapsed = false) {
  const s = shape('svg', { class: 'tb-chev-svg', viewBox: '0 0 10 10', width: '10', height: '10', 'aria-hidden': 'true' });
  s.append(
    shape('path', {
      d: collapsed ? 'M3.5 2L7 5L3.5 8' : 'M2 3.5L5 7L8 3.5',
      stroke: 'currentColor',
      'stroke-width': '1.25',
      'stroke-linecap': 'square',
      fill: 'none',
    })
  );
  return s;
}

function pinIcon() {
  const s = shape('svg', { class: 'tb-pin-svg', viewBox: '0 0 14 14', width: '12', height: '12', 'aria-hidden': 'true' });
  s.append(
    shape('path', {
      d: 'M4.5 2.5h5M7 2.5v5.5M4.5 8h5L7 12.5 4.5 8z',
      stroke: 'currentColor',
      'stroke-width': '1.1',
      'stroke-linejoin': 'miter',
      fill: 'none',
    })
  );
  return s;
}

function draftLayersOf(ch) {
  const w = Number(ch?.words || 0);
  if (w <= 0) return 0;
  return Math.max(1, Math.min(8, Math.round(w / 750)));
}

function cardFormOf(ch, plan) {
  if (Number(ch?.words || 0) > 0) return 'draft';
  if (hasPlanCardContent(plan) || ch?.summary?.trim()) return 'plan';
  return 'empty';
}

function chapterLabel(ch, idx, isEssay) {
  if (ch?.title?.trim()) return ch.title.trim();
  return isEssay ? `Section ${idx + 1}` : `Chapter ${idx + 1}`;
}

function buildOrderPayload(parts, chapters) {
  const partByN = new Map((parts || []).map((p) => [Number(p.n), p]));
  const out = [];
  let curPart = null;
  for (const ch of chapters) {
    const pn = ch.part != null ? Number(ch.part) : null;
    if (pn !== null && pn !== curPart) {
      const partObj = partByN.get(pn);
      if (partObj) {
        out.push({ part: pn, title: partObj.title || `Part ${pn}` });
        curPart = pn;
      }
    }
    out.push({ n: Number(ch.n), title: ch.title || '' });
  }
  return out;
}

function groupByParts(parts, chapters) {
  const partList = Array.isArray(parts) ? parts : [];
  if (!partList.length) return [{ part: null, title: '', chapters }];
  const partByN = new Map(partList.map((p) => [Number(p.n), p]));
  const groups = [];
  const seen = new Set();
  for (const ch of chapters) {
    const pn = ch.part != null && partByN.has(Number(ch.part)) ? Number(ch.part) : null;
    let g = groups.find((x) => x.part === pn);
    if (!g) {
      const pObj = pn !== null ? partByN.get(pn) : null;
      g = { part: pn, title: pObj?.title || (pn !== null ? `Part ${pn}` : 'Opening'), chapters: [] };
      groups.push(g);
      if (pn !== null) seen.add(pn);
    }
    g.chapters.push(ch);
  }
  for (const p of partList) {
    if (!seen.has(Number(p.n))) groups.push({ part: Number(p.n), title: p.title || `Part ${p.n}`, chapters: [] });
  }
  return groups;
}

function stripFrontmatter(raw) {
  return String(raw || '').replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, '');
}

function renderNoteMarkdown(raw, onWikiLink, skipTitle = '') {
  const body = stripFrontmatter(raw).trim();
  if (!body) return h('p', { class: 'tb-note-empty' }, 'This note is empty.');
  const lines = body.split(/\r?\n/);
  const frag = document.createDocumentFragment();
  const skipNorm = String(skipTitle || '').trim().toLowerCase();
  let i = 0;
  let skippedLead = false;

  while (i < lines.length) {
    const trimmed = lines[i].trim();
    if (!trimmed) { i++; continue; }
    const hm = /^(#{1,4})\s+(.+)$/.exec(trimmed);
    if (hm) {
      const text = hm[2].trim();
      if (!skippedLead && skipNorm && text.toLowerCase() === skipNorm) {
        skippedLead = true;
        i++;
        continue;
      }
      skippedLead = true;
      frag.append(h('h4', { class: 'tb-note-h' }, md(text, { link: onWikiLink })));
      i++;
      continue;
    }
    if (/^[-*•]\s+/.test(trimmed)) {
      const items = [];
      while (i < lines.length && /^\s*[-*•]\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*[-*•]\s+/, '').trim());
        i++;
      }
      skippedLead = true;
      frag.append(h('ul', { class: 'tb-note-ul' }, ...items.map((it) => h('li', null, md(it, { link: onWikiLink })))));
      continue;
    }
    const para = [];
    while (i < lines.length) {
      const t = lines[i].trim();
      if (!t || /^(#{1,4})\s+/.test(t) || /^[-*•]\s+/.test(t)) break;
      para.push(t);
      i++;
    }
    skippedLead = true;
    frag.append(h('p', { class: 'tb-note-p' }, md(para.join(' '), { link: onWikiLink })));
  }
  return frag;
}

const projectHref = (p) => (p.notesOnly ? `#studio/folder/${enc(p.folder)}` : `#studio/${p.chosenWorkId || p.id}/home`);

export function hasUnsavedPlans(id) {
  return planKeeper.hasUnsaved(id);
}

/**
 * Mount The Manuscript on the Table (#studio or #studio/<id>/home).
 */
export function mountHome(host, route, ctx) {
  const arg = String(route.arg || '');
  const argId = arg.endsWith('/home') ? arg.slice(0, -5) : arg.split('/')[0];
  const lastRaw = String(ctx.store.get('last.studio', '') || '');
  const lastId = lastRaw.split('/')[0];
  const lastCh = Number(lastRaw.split('/')[1]) || null;
  const knownIds = (ctx.A.manuscripts || []).map((m) => m.id);
  const msId =
    (argId && knownIds.includes(argId) && argId) ||
    (lastId && knownIds.includes(lastId) && lastId) ||
    knownIds[0] ||
    argId;

  let dead = false;
  let draft = null;
  let plansByN = new Map();
  let people = null;
  let belongs = { folders: [], showFirst: false, guessed: true };
  let studioProjects = [];
  let folderSummary = [];
  let otherBookFolders = new Set();
  let bookNoteTotal = 0;
  let findNotesCache = null;
  let folderNotesCache = new Map();
  let notesLoaded = false;

  let stoppedN = 1;
  let cardN = null; // which chapter's Plan card is pinned in the focal card slot
  let planCardExpanded = false; // true when the user pressed the sheet edge to start a blank plan
  let activePart = null; // active part tab when book has parts
  let switcherOpen = false;
  let moreOpen = false;
  let renaming = false;
  let quickThoughtOpen = false;
  let quickBar = null;

  let noteQuery = '';
  let findShown = 24;
  let readingNote = null; // { path, title, folder } when reading a note right beside the table
  const noteBodyCache = new Map();
  const openFolders = new Set();
  const folderShown = new Map();
  let newNoteDraft = { title: '', body: '', expanded: false };
  let notesReqId = 0;
  let plansEpoch = 0;
  let dragChapterN = null;

  let undoStack = [];
  let statusMsg = '';
  let statusTimer = 0;
  let composing = false;
  let drawCardLater = false;
  let planLine = Promise.resolve();

  const reads = new AbortController();
  const read = (url) => ctx.api('GET', url, null, { signal: reads.signal });
  const postRead = (url, body) => ctx.api('POST', url, body, { signal: reads.signal });

  const root = h('div', { class: 'page studio studio-table even' });
  const headerEl = h('header', { class: 'tb-head' });
  const quickHost = h('div', { class: 'tb-quick-host', hidden: true });
  const statusBar = h('div', { class: 'tb-status', role: 'status', 'aria-live': 'polite', hidden: true });
  const tableEl = h('div', { class: 'tb-table' });
  const manuscriptCol = h('main', { class: 'tb-manuscript', 'aria-label': 'Manuscript on the table' });
  const notesRail = h('aside', { class: 'tb-notes-rail', 'aria-label': 'Notes of this book' });
  tableEl.append(manuscriptCol, notesRail);
  root.append(headerEl, quickHost, statusBar, tableEl);
  host.append(root);

  const chapters = () => draft?.manuscript?.chapters || [];
  const parts = () => draft?.manuscript?.parts || [];
  const chapterByN = (n) => chapters().find((c) => Number(c.n) === Number(n)) || null;
  const isEssayKind = () => {
    const k = String(draft?.manuscript?.kind || '').toLowerCase();
    return k === 'essay' || k === 'essays' || k === 'paper';
  };
  const proseOf = (n) => draft?.texts?.[nn(n)]?.text || '';
  const planNow = (n) => planKeeper.planOf(msId, n, plansByN.get(Number(n)) || null);
  const syncPlanInMap = (n) => {
    const v = planKeeper.planOf(msId, n, plansByN.get(Number(n)) || null);
    plansByN.set(Number(n), v);
    return v;
  };

  function resolveStoppedChapter() {
    const chs = chapters();
    if (!chs.length) return 1;
    const qCh = Number(route.query?.get?.('ch'));
    if (qCh && chs.some((c) => Number(c.n) === qCh)) return qCh;
    if (lastId === msId && lastCh && chs.some((c) => Number(c.n) === lastCh)) return lastCh;
    let best = null;
    for (const c of chs) {
      if ((c.words || 0) > 0) {
        if (!best || String(c.lastEdited || '') >= String(best.lastEdited || '')) best = c;
      }
    }
    return Number((best || chs[0]).n);
  }

  function setStatus(msg, { sticky = false } = {}) {
    statusMsg = msg || '';
    clearTimeout(statusTimer);
    renderStatus();
    if (msg) ctx.announce?.(msg);
    if (msg && !sticky) {
      statusTimer = setTimeout(() => {
        statusMsg = '';
        renderStatus();
      }, 4500);
    }
  }

  function pushUndo(action) {
    undoStack.push(action);
    if (undoStack.length > 25) undoStack.shift();
    setStatus(action.label, { sticky: true });
  }

  async function runUndo() {
    const last = undoStack.pop();
    if (!last) return;
    try {
      await last.undo();
      setStatus('Stepped back.');
    } catch {
      setStatus('Could not step back.');
    }
  }

  function renderStatus() {
    const topUndo = undoStack.at(-1);
    if (!statusMsg && !topUndo) {
      statusBar.hidden = true;
      statusBar.replaceChildren();
      return;
    }
    statusBar.hidden = false;
    statusBar.replaceChildren(
      h('span', { class: 'tb-status-msg' }, statusMsg || topUndo.label),
      topUndo
        ? h('button', { type: 'button', class: 'tb-undo-btn', onclick: () => runUndo() }, 'Step back')
        : null
    );
  }

  function sendPlan(id, n, payload) {
    return ctx.api('PUT', `/api/manuscripts/${encodeURIComponent(id)}/plans/${Number(n)}`, payload);
  }

  const unsubscribeKeeper = planKeeper.subscribe((ev) => {
    if (dead || ev.msId !== msId) return;
    const n = Number(ev.n);
    syncPlanInMap(n);
    if (ev.kind === 'conflict') {
      setStatus('This plan changed elsewhere. Both versions are kept here.', { sticky: true });
      if (n === Number(cardN)) renderCardSlot();
      return;
    }
    if (ev.kind === 'error') {
      setStatus(ev.error?.message || 'Could not save plan.');
      return;
    }
    if (ev.kind === 'saved') {
      if (n === Number(cardN) && !composing) {
        // Update card conflict banner / sheet indicators without disturbing active typing
        const conflictEl = manuscriptCol.querySelector('.tb-card-conflict');
        if (conflictEl && !planKeeper.conflictOf(msId, n)) conflictEl.remove();
      }
      updateSheetPlanSlip(n);
    }
  });

  function updateSheetPlanSlip(n) {
    const slot = manuscriptCol.querySelector(`.tb-slot[data-n="${n}"]`);
    if (!slot) return;
    const plan = planNow(n);
    const has = hasPlanCardContent(plan);
    slot.classList.toggle('has-slip', has);
    const slip = slot.querySelector('.tb-sheet-slip');
    if (slip) {
      slip.classList.toggle('is-blank', !has);
      const words = slip.querySelector('.tb-slip-words');
      if (words) words.textContent = has ? cleanExcerpt(planToCardText(plan), 68) : '';
    }
  }

  function applyPlansRead(plansRes, { verified = false, readEpochs = null } = {}) {
    const map = plansRes?.plans || {};
    const allNs = new Set([...chapters().map((c) => Number(c.n)), ...plansByN.keys(), ...Object.keys(map).map(Number)]);
    let anyChanged = false;
    let cardChanged = false;
    let promoted = false;
    const cardInput = manuscriptCol.querySelector('.tb-card-text');
    const cardFocused = Boolean(cardInput && document.activeElement === cardInput);

    for (const numN of allNs) {
      const prev = plansByN.get(numN);
      const serverPlan = map[nn(numN)] || map[String(numN)] || null;
      const obs = planKeeper.observeRead(msId, numN, serverPlan, {
        emptyRev: plansRes?.emptyRev || null,
        fieldFocused: cardFocused && Number(cardN) === numN,
        verified,
        send: sendPlan,
        readEpoch: readEpochs ? (readEpochs.get(numN) || 0) : undefined,
      });
      if (obs.promotedConflict) promoted = true;
      const next = syncPlanInMap(numN);
      if (
        (prev?.rev || '') !== (next?.rev || '') ||
        planToCardText(prev) !== planToCardText(next)
      ) {
        anyChanged = true;
        if (numN === Number(cardN)) cardChanged = true;
      }
    }
    return { anyChanged, cardChanged, promoted };
  }

  function knownProjects() {
    if (studioProjects.length) return studioProjects;
    return (ctx.A.manuscripts || []).map((m) => ({
      id: m.id,
      chosenWorkId: m.id,
      notesOnly: false,
      key: `work:${m.id}`,
      title: m.title || UNTITLED,
      folder: null,
      works: [{ id: m.id, title: m.title || UNTITLED }],
      leadWork: { id: m.id, stoppedN: 1 },
    }));
  }

  function openQuickThought(open) {
    quickThoughtOpen = open;
    switcherOpen = false;
    moreOpen = false;
    if (!open) {
      quickBar = null;
      quickHost.hidden = true;
      quickHost.replaceChildren();
      return;
    }
    const projs = knownProjects();
    const cur = projs.find((p) => p.works?.some((w) => w.id === msId) || p.id === msId);
    const other = projs.find((p) => p !== cur) || cur;
    const bar = makeQuickThoughtBar({
      api: ctx.api,
      projects: projs,
      defaultKey: other?.key || '',
      onClose: () => { if (quickBar === bar) openQuickThought(false); },
      onKept: (res, target) => {
        if (res?.error) { if (quickBar === bar) setStatus(res.error); return; }
        if (quickBar === bar) openQuickThought(false);
        setStatus(`Kept for ${target.title || UNTITLED}.`);
        if (target.id === msId || target.works?.some((w) => w.id === msId)) {
          refreshNotesSummary();
        }
      },
    });
    quickBar = bar;
    quickHost.replaceChildren(bar.form);
    quickHost.hidden = false;
    bar.input.focus();
  }

  async function saveTitle(nextTitle) {
    const trimmed = String(nextTitle || '').trim();
    renaming = false;
    if (!trimmed || trimmed === (draft?.manuscript?.title || '')) {
      renderHeader();
      return;
    }
    try {
      const res = await ctx.api('PATCH', `/api/manuscripts/${encodeURIComponent(msId)}`, { title: trimmed });
      if (dead) return;
      if (res?.manuscript) {
        draft.manuscript = { ...draft.manuscript, ...res.manuscript };
        ctx.kept?.(draft.manuscript);
      }
      renderHeader();
    } catch {
      if (!dead) {
        setStatus('Could not rename this work.');
        renderHeader();
      }
    }
  }

  function renderHeader() {
    if (!draft?.manuscript) return;
    const m = draft.manuscript;
    const chs = chapters();
    const essay = isEssayKind();
    const totalWords = chs.reduce((sum, c) => sum + (Number(c.words) || 0), 0);
    const isBlankTable = chs.length === 1 && totalWords === 0;

    const projs = knownProjects();
    const curProj = projs.find((p) => p.works?.some((w) => w.id === msId) || p.id === msId);
    const siblings = (curProj?.works || []).filter((w) => w.id !== msId);
    const others = projs.filter((p) => p !== curProj);

    let titleArea;
    if (renaming) {
      const inp = h('input', {
        type: 'text',
        class: 'tb-title-input',
        value: m.title || '',
        placeholder: UNTITLED,
        'aria-label': 'Work title',
        onblur: () => saveTitle(inp.value),
        onkeydown: (e) => {
          if (e.key === 'Enter') { e.preventDefault(); inp.blur(); }
          else if (e.key === 'Escape') { e.preventDefault(); renaming = false; renderHeader(); }
        },
      });
      titleArea = h('div', { class: 'tb-switcher' }, inp);
      requestAnimationFrame(() => { inp.focus(); inp.select(); });
    } else {
      const menuItems = [];
      if (siblings.length) {
        for (const w of siblings) {
          menuItems.push(h('a', { class: 'tb-menu-item', role: 'menuitem', href: `#studio/${w.id}/home` }, w.title || UNTITLED));
        }
        menuItems.push(h('div', { class: 'tb-menu-sep', role: 'separator' }));
      }
      for (const p of others) {
        menuItems.push(h('a', { class: 'tb-menu-item', role: 'menuitem', href: projectHref(p) }, p.title || UNTITLED));
      }
      if (others.length) menuItems.push(h('div', { class: 'tb-menu-sep', role: 'separator' }));
      menuItems.push(
        h('a', { class: 'tb-menu-item', role: 'menuitem', href: '#studio/projects' }, 'All projects'),
        h('button', { type: 'button', class: 'tb-menu-item', role: 'menuitem', onclick: () => openQuickThought(true) }, 'Note a thought'),
        h('a', { class: 'tb-menu-item', role: 'menuitem', href: '#studio/new' }, 'New project'),
        h('div', { class: 'tb-menu-sep', role: 'separator' }),
        h('button', {
          type: 'button',
          class: 'tb-menu-item',
          role: 'menuitem',
          onclick: () => { switcherOpen = false; renaming = true; renderHeader(); },
        }, 'Rename')
      );

      const titleBtn = h(
        'button',
        {
          type: 'button',
          class: 'tb-title-btn',
          'aria-expanded': String(switcherOpen),
          'aria-haspopup': 'menu',
          title: 'Switch project or rename (Alt+P)',
          onclick: (e) => {
            e.stopPropagation();
            moreOpen = false;
            switcherOpen = !switcherOpen;
            renderHeader();
            if (switcherOpen) headerEl.querySelector('.tb-menu .tb-menu-item')?.focus();
          },
        },
        h('span', { class: 'tb-title-text' }, m.title || UNTITLED),
        chevIcon(false)
      );
      const menuEl = switcherOpen ? h('div', { class: 'tb-menu', role: 'menu' }, ...menuItems) : null;
      titleArea = h('div', { class: 'tb-switcher' }, titleBtn, menuEl);
    }

    const statsBits = [];
    if (!isBlankTable) {
      statsBits.push(plural(chs.length, essay ? 'section' : 'chapter', essay ? 'sections' : 'chapters'));
      if (totalWords > 0) statsBits.push(plural(totalWords, 'word', 'words'));
    }

    // At most two non-empty tools directly in sight; the rest behind one quiet word ("More").
    const chForTools = nn(stoppedN || 1);
    const hasQuestions = [...plansByN.values()].some((p) => p?.questions?.length > 0);
    const hasPeople = Boolean(people?.lines?.length > 0 || totalWords > 0);
    const nonEmptyTools = [];
    if (hasPeople) nonEmptyTools.push(['People', `#studio/${msId}/${chForTools}?panel=people`]);
    if (totalWords > 0) nonEmptyTools.push(['Days', `#studio/${msId}/${chForTools}?panel=days`]);
    if (hasQuestions) nonEmptyTools.push(['Questions', `#questions/${msId}`]);
    if (totalWords > 0) nonEmptyTools.push(['Versions', `#studio/${msId}/${chForTools}?panel=versions`]);
    if (totalWords > 0) nonEmptyTools.push(['Export', `#export/${msId}`]);

    const visibleTools = nonEmptyTools.slice(0, 2);
    const hiddenTools = nonEmptyTools.slice(2);

    const moreItems = [
      ...hiddenTools.map(([label, href]) => h('a', { class: 'tb-menu-item', role: 'menuitem', href }, label)),
      ...(hiddenTools.length ? [h('div', { class: 'tb-menu-sep', role: 'separator' })] : []),
      h('a', { class: 'tb-menu-item', role: 'menuitem', href: '#sources' }, 'Sources'),
      h('a', { class: 'tb-menu-item', role: 'menuitem', href: '#bring-in' }, 'Bring in'),
      h('a', { class: 'tb-menu-item', role: 'menuitem', href: '#studio/projects' }, 'All projects'),
    ];
    const moreBtn = h(
      'button',
      {
        type: 'button',
        class: 'tb-tool-link tb-more-btn',
        'aria-expanded': String(moreOpen),
        'aria-haspopup': 'menu',
        onclick: (e) => {
          e.stopPropagation();
          switcherOpen = false;
          moreOpen = !moreOpen;
          renderHeader();
          if (moreOpen) headerEl.querySelector('.tb-more-menu .tb-menu-item')?.focus();
        },
      },
      'More'
    );
    const moreMenu = moreOpen ? h('div', { class: 'tb-menu tb-more-menu', role: 'menu' }, ...moreItems) : null;

    headerEl.replaceChildren(
      h(
        'div',
        { class: 'tb-head-left' },
        titleArea,
        statsBits.length ? h('span', { class: 'tb-stats' }, statsBits.join(' · ')) : null
      ),
      h(
        'nav',
        { class: 'tb-head-right', 'aria-label': 'Work tools' },
        ...visibleTools.map(([label, href]) => h('a', { class: 'tb-tool-link', href }, label)),
        h('div', { class: 'tb-more-wrap' }, moreBtn, moreMenu)
      )
    );
  }

  function buildPlanCardEl(n) {
    const ch = chapterByN(n);
    if (!ch) return null;
    const chs = chapters();
    const idx = chs.findIndex((c) => Number(c.n) === Number(n));
    const essay = isEssayKind();
    const plan = planNow(n);
    const cardText = planToCardText(plan);
    const conflict = planKeeper.conflictOf(msId, n);
    const isOther = Number(n) !== Number(stoppedN);

    const textarea = h('textarea', {
      class: 'tb-card-text',
      value: cardText,
      placeholder: 'Notes for this chapter',
      'aria-label': `Plan card for ${chapterLabel(ch, idx, essay)}`,
      oncompositionstart: () => { composing = true; },
      oncompositionend: () => {
        composing = false;
        if (drawCardLater) { drawCardLater = false; renderCardSlot(); }
      },
      oninput: () => {
        const patch = cardTextToPlanPatch(textarea.value);
        planKeeper.type(msId, n, patch, {
          send: sendPlan,
          fallbackShown: plansByN.get(Number(n)) || null,
        });
        syncPlanInMap(n);
        updateSheetPlanSlip(n);
      },
      onblur: () => {
        planKeeper.flush(msId, n, sendPlan);
        if (!textarea.value.trim() && !planKeeper.conflictOf(msId, n) && Number(n) === Number(stoppedN)) {
          planCardExpanded = false;
          renderManuscript();
        }
      },
    });
    textarea.value = cardText;

    let conflictEl = null;
    if (conflict) {
      const otherText = planToCardText(conflict.serverPlan);
      conflictEl = h(
        'div',
        { class: 'tb-card-conflict', role: 'alert' },
        h('p', { class: 'tb-conflict-msg' }, 'Changed elsewhere.'),
        otherText ? h('p', { class: 'tb-conflict-other' }, cleanExcerpt(otherText, 180)) : null,
        h(
          'div',
          { class: 'tb-conflict-acts' },
          h(
            'button',
            {
              type: 'button',
              class: 'tb-conflict-btn',
              onclick: async () => {
                const res = await planKeeper.keepMine(msId, n, sendPlan);
                syncPlanInMap(n);
                if (!dead && res?.ok) {
                  setStatus('Kept your version.');
                  renderCardSlot();
                }
              },
            },
            'Keep mine'
          ),
          h(
            'button',
            {
              type: 'button',
              class: 'tb-conflict-btn is-quiet',
              onclick: () => {
                planKeeper.useOther(msId, n);
                syncPlanInMap(n);
                setStatus('Loaded the other version.');
                renderCardSlot();
              },
            },
            'Use other'
          )
        )
      );
    }

    return h(
      'aside',
      { class: 'tb-plan-card' + (isOther ? ' is-pinned-other' : ''), 'data-card-n': String(n), 'aria-label': 'Chapter plan card' },
      h(
        'div',
        { class: 'tb-card-top' },
        h('span', { class: 'tb-card-label' }, pinIcon(), h('span', null, 'Plan')),
        isOther
          ? h(
              'span',
              { class: 'tb-card-which' },
              h('span', { class: 'tb-card-which-name' }, `${idx + 1}. ${chapterLabel(ch, idx, essay)}`),
              h(
                'button',
                {
                  type: 'button',
                  class: 'tb-card-reset',
                  title: 'Return to open chapter’s plan',
                  onclick: () => {
                    planKeeper.flush(msId, cardN, sendPlan);
                    cardN = stoppedN;
                    planCardExpanded = false;
                    renderManuscript();
                  },
                },
                '×'
              )
            )
          : null
      ),
      conflictEl,
      textarea
    );
  }

  function renderCardSlot() {
    if (composing) { drawCardLater = true; return; }
    const curSlot = manuscriptCol.querySelector('.tb-plan-card');
    const nextEl = buildPlanCardEl(cardN ?? stoppedN);
    if (curSlot && nextEl) {
      const active = document.activeElement;
      const keepFocus = curSlot.contains(active) && active?.classList?.contains('tb-card-text');
      const sel = keepFocus ? [active.selectionStart, active.selectionEnd] : null;
      curSlot.replaceWith(nextEl);
      if (keepFocus) {
        const ta = nextEl.querySelector('.tb-card-text');
        if (ta) {
          ta.focus({ preventScroll: true });
          if (sel) try { ta.setSelectionRange(sel[0], sel[1]); } catch {}
        }
      }
    } else {
      renderManuscript();
    }
  }

  function openChapterForWriting(n) {
    planKeeper.flush(msId, cardN, sendPlan);
    ctx.store.set('last.studio', `${msId}/${nn(n)}`);
    ctx.go(`#studio/${msId}/${nn(n)}`);
  }

  async function saveOrder(nextOrder, prevOrder, label) {
    const baseRevs = Object.fromEntries(Object.entries(draft.texts || {}).map(([k, v]) => [k, v.rev]));
    try {
      const res = await ctx.api('PUT', `/api/manuscripts/${encodeURIComponent(msId)}/draft`, {
        base: baseRevs,
        orderRev: draft.orderRev,
        order: nextOrder,
        texts: {},
      });
      if (dead) return;
      if (res?.manuscript) {
        draft = { ...draft, manuscript: res.manuscript, orderRev: res.orderRev || draft.orderRev };
        ctx.kept?.(res.manuscript);
      }
      renderHeader();
      renderManuscript();
      if (label && prevOrder) {
        pushUndo({
          label,
          undo: async () => {
            await saveOrder(prevOrder, null, null);
          },
        });
      }
    } catch (err) {
      if (!dead) setStatus(err?.message || 'Could not reorder chapters.');
    }
  }

  async function moveChapter(fromN, toN) {
    if (fromN === toN) return;
    const chs = chapters();
    const fromIdx = chs.findIndex((c) => Number(c.n) === Number(fromN));
    const toIdx = chs.findIndex((c) => Number(c.n) === Number(toN));
    if (fromIdx < 0 || toIdx < 0) return;
    const prevOrder = buildOrderPayload(parts(), chs);
    const nextChs = [...chs];
    const [item] = nextChs.splice(fromIdx, 1);
    const targetPart = nextChs[Math.min(toIdx, nextChs.length - 1)]?.part ?? item.part;
    nextChs.splice(toIdx, 0, { ...item, part: targetPart });
    await saveOrder(buildOrderPayload(parts(), nextChs), prevOrder, 'Moved chapter.');
  }

  async function addNewChapter() {
    const chs = chapters();
    const ps = parts();
    const prevOrder = buildOrderPayload(ps, chs);
    const nextN = Math.max(0, ...chs.map((c) => Number(c.n) || 0), (draft?.manuscript?.nextN || 1) - 1) + 1;
    const targetPart = activePart != null ? activePart : chs.at(-1)?.part ?? null;
    const nextChs = [...chs, { n: nextN, title: '', words: 0, ...(targetPart != null ? { part: targetPart } : {}) }];
    const baseRevs = Object.fromEntries(Object.entries(draft.texts || {}).map(([k, v]) => [k, v.rev]));
    try {
      const res = await ctx.api('PUT', `/api/manuscripts/${encodeURIComponent(msId)}/draft`, {
        base: baseRevs,
        orderRev: draft.orderRev,
        order: buildOrderPayload(ps, nextChs),
        texts: { [nn(nextN)]: '' },
      });
      if (dead) return;
      if (res?.manuscript) {
        draft = {
          ...draft,
          manuscript: res.manuscript,
          orderRev: res.orderRev || draft.orderRev,
          texts: { ...(draft.texts || {}), [nn(nextN)]: { text: '', rev: res.revs?.[nn(nextN)] || '' } },
        };
        ctx.kept?.(res.manuscript);
      }
      cardN = nextN;
      renderHeader();
      renderManuscript();
      pushUndo({
        label: isEssayKind() ? 'Added section.' : 'Added chapter.',
        undo: async () => { await saveOrder(prevOrder, null, null); },
      });
    } catch (err) {
      if (!dead) setStatus(err?.message || 'Could not add chapter.');
    }
  }

  function renderManuscript() {
    if (!draft?.manuscript) return;
    const chs = chapters();
    const ps = parts();
    const essay = isEssayKind();
    const totalWords = chs.reduce((sum, c) => sum + (Number(c.words) || 0), 0);
    const isBlankTable = chs.length === 1 && totalWords === 0;
    const isBlankEmpty = isBlankTable && bookNoteTotal === 0;
    root.classList.toggle('is-blank-table', isBlankTable);
    root.classList.toggle('is-blank-empty', isBlankEmpty);
    notesRail.hidden = isBlankEmpty;

    const openCh = chapterByN(stoppedN) || chs[0];
    if (!openCh) {
      manuscriptCol.replaceChildren();
      return;
    }
    const openN = Number(openCh.n);
    const openIdx = chs.findIndex((c) => Number(c.n) === openN);
    const openPlan = planNow(openN);
    const openProse = proseOf(openN);
    const openForm = cardFormOf(openCh, openPlan);
    const openPartObj = openCh.part != null ? ps.find((p) => Number(p.n) === Number(openCh.part)) : null;

    if (cardN == null || !chapterByN(cardN)) cardN = openN;

    // 1. Focal Stage: The Open Sheet (one click -> writing where you stopped) + Narrow Plan Slip when present
    const wideView = typeof window !== 'undefined' && window.innerWidth >= 1500 && window.innerHeight >= 900;
    const tail = openForm === 'draft'
      ? tailParagraphs(openProse, wideView ? { maxChars: 1350, maxParas: 4 } : { maxChars: 880, maxParas: 3 })
      : null;
    const openPlanPreview = openForm === 'plan' ? cleanExcerpt(planToCardText(openPlan), 520) : '';

    let openBodyEl;
    if (tail?.paragraphs?.length) {
      openBodyEl = h(
        'div',
        { class: 'tb-open-prose' },
        ...tail.paragraphs.map((para, i) => {
          const isLast = i === tail.paragraphs.length - 1;
          return h('p', { class: 'tb-open-p' }, para, isLast ? h('span', { class: 'tb-caret', 'aria-hidden': 'true' }) : null);
        })
      );
    } else if (openPlanPreview) {
      openBodyEl = h('div', { class: 'tb-open-prose is-plan-only' }, h('p', { class: 'tb-open-p' }, openPlanPreview));
    } else {
      openBodyEl = h('div', { class: 'tb-open-blank' }, h('span', { class: 'tb-caret is-blank', 'aria-hidden': 'true' }));
    }

    const openTitle = openCh.title?.trim() || (isBlankTable ? '' : chapterLabel(openCh, openIdx, essay));
    const openLayers = openForm === 'draft' ? `layers-${draftLayersOf(openCh)}` : '';
    const isFewChapters = chs.length <= 4 && ps.length <= 1;
    root.classList.toggle('is-few-chapters', isFewChapters && !isBlankTable);

    const openSheetBtn = h(
      'div',
      {
        class: `tb-open-sheet form-${openForm} ${openLayers}`.trim(),
        'data-n': String(openN),
      },
      h('span', { class: 'tb-reg is-tl', 'aria-hidden': 'true' }),
      h('span', { class: 'tb-reg is-br', 'aria-hidden': 'true' }),
      h(
        'button',
        {
          type: 'button',
          class: 'tb-open-hit',
          'aria-label': `Open ${chapterLabel(openCh, openIdx, essay)} to write`,
          onclick: () => openChapterForWriting(openN),
        },
        h(
          'div',
          { class: 'tb-open-top' },
          h(
            'span',
            { class: 'tb-open-folio' },
            h('span', { class: 'tb-folio-no' }, String(openIdx + 1)),
            openPartObj ? h('span', { class: 'tb-folio-part' }, openPartObj.title) : null
          ),
          (openCh.words || 0) > 0 ? h('span', { class: 'tb-open-words' }, plural(openCh.words, 'word', 'words')) : null
        ),
        openTitle ? h('h2', { class: 'tb-open-title' }, openTitle) : null,
        openBodyEl
      )
    );

    const activeCardPlan = planNow(cardN);
    const showPlanCard = Boolean(
      hasPlanCardContent(activeCardPlan) ||
      planKeeper.conflictOf(msId, cardN) ||
      planCardExpanded ||
      Number(cardN) !== openN
    );

    const openEdgeBtn = !showPlanCard
      ? h('button', {
          type: 'button',
          class: 'tb-open-edge',
          'aria-label': `Note a plan for ${chapterLabel(openCh, openIdx, essay)}`,
          title: 'Note a plan',
          onclick: () => {
            cardN = openN;
            planCardExpanded = true;
            renderManuscript();
            manuscriptCol.querySelector('.tb-plan-card .tb-card-text')?.focus();
          },
        })
      : null;

    const openWrap = h('div', { class: 'tb-open-wrap' }, openSheetBtn, openEdgeBtn);
    const cardEl = showPlanCard ? buildPlanCardEl(cardN) : null;
    const focalSection = h(
      'section',
      { class: 'tb-focal' + (showPlanCard ? '' : ' no-card'), 'aria-label': 'Open chapter' },
      openWrap,
      cardEl
    );

    // 2. For a brand-new blank project: one full-page sheet with the caret, and one quiet "Bring in" line beneath
    if (isBlankTable) {
      manuscriptCol.replaceChildren(
        focalSection,
        h('div', { class: 'tb-blank-foot' }, h('a', { class: 'tb-bring-inline', href: '#bring-in' }, 'Bring in'))
      );
      return;
    }

    // 3. Rest of the chapters on the table
    const groups = groupByParts(ps, chs);
    const hasParts = ps.length > 1;
    if (hasParts) {
      if (activePart == null || !groups.some((g) => g.part === activePart)) {
        activePart = openCh.part != null ? Number(openCh.part) : groups[0]?.part ?? null;
      }
    } else {
      activePart = null;
    }

    const activeGroup = hasParts ? groups.find((g) => g.part === activePart) || groups[0] : groups[0];
    const chIndexByN = new Map(chs.map((c, i) => [Number(c.n), i]));

    // With 2-4 chapters and no parts, show only the companion chapters below so the open sheet isn't repeated twice.
    // With 5+ chapters (or multi-part books), show the full sequence of the active part so position & order stay crystal clear.
    const spreadChapters =
      !hasParts && chs.length <= 4
        ? activeGroup.chapters.filter((c) => Number(c.n) !== openN)
        : activeGroup.chapters;

    const partsBar = hasParts
      ? h(
          'div',
          { class: 'tb-parts-bar', role: 'tablist', 'aria-label': 'Parts' },
          ...groups.map((g) => {
            const on = g.part === activeGroup.part;
            return h(
              'button',
              {
                type: 'button',
                role: 'tab',
                class: 'tb-part-tab' + (on ? ' is-on' : ''),
                'aria-selected': String(on),
                onclick: () => {
                  activePart = g.part;
                  renderManuscript();
                },
              },
              h('span', { class: 'tb-part-name' }, g.title),
              h('span', { class: 'tb-part-count' }, num(g.chapters.length))
            );
          }),
          h('button', { type: 'button', class: 'tb-add-btn tb-add-right', onclick: () => addNewChapter() }, essay ? '+ Section' : '+ Chapter')
        )
      : h(
          'div',
          { class: 'tb-spread-head' },
          h('button', { type: 'button', class: 'tb-add-btn tb-add-right', onclick: () => addNewChapter() }, essay ? '+ Section' : '+ Chapter')
        );

    const anySlipInRow = spreadChapters.some((c) => Number(c.words || 0) > 0 && hasPlanCardContent(planNow(Number(c.n))));

    const sheetNodes = spreadChapters.map((ch) => {
      const n = Number(ch.n);
      const idx = chIndexByN.get(n) ?? 0;
      const plan = planNow(n);
      const form = cardFormOf(ch, plan);
      const isHere = n === openN;
      const isCardOpen = showPlanCard && n === Number(cardN);
      const hasPlan = hasPlanCardContent(plan);
      const layers = form === 'draft' ? `layers-${draftLayersOf(ch)}` : '';
      const title = chapterLabel(ch, idx, essay);
      const paras = form === 'draft' ? openingParagraphs(proseOf(n), { maxChars: 170, maxParas: 2 }) : [];
      const planText = form === 'plan' ? cleanExcerpt(planToCardText(plan), 175) : '';
      const slipExcerpt = form === 'draft' && hasPlan ? cleanExcerpt(planToCardText(plan), 68) : '';

      const pinPlan = (e) => {
        e.stopPropagation();
        planKeeper.flush(msId, cardN, sendPlan);
        cardN = n;
        planCardExpanded = true;
        renderManuscript();
        manuscriptCol.querySelector('.tb-plan-card .tb-card-text')?.focus();
      };

      const slipBtn =
        form === 'draft'
          ? h(
              'button',
              {
                type: 'button',
                class: 'tb-sheet-slip' + (hasPlan ? '' : ' is-blank') + (isCardOpen ? ' is-on' : ''),
                'data-n': String(n),
                'aria-pressed': String(isCardOpen),
                'aria-label': hasPlan ? `Plan for ${idx + 1}. ${title}` : `Note a plan for ${idx + 1}. ${title}`,
                onclick: pinPlan,
              },
              h('span', { class: 'tb-slip-words' }, slipExcerpt)
            )
          : form === 'plan'
            ? h('button', {
                type: 'button',
                class: 'tb-sheet-slip is-corner-pin' + (isCardOpen ? ' is-on' : ''),
                'data-n': String(n),
                'aria-pressed': String(isCardOpen),
                'aria-label': `Edit plan for ${idx + 1}. ${title}`,
                title: 'Edit plan',
                onclick: pinPlan,
              })
            : null;

      const sheetArticle = h(
        'article',
        {
          class: `tb-sheet form-${form} ${layers}${isHere ? ' is-here' : ''}${isCardOpen ? ' is-card-open' : ''}`.trim(),
          draggable: 'true',
          'data-n': String(n),
          ondragstart: (e) => {
            dragChapterN = n;
            sheetArticle.classList.add('is-dragging');
            e.dataTransfer?.setData('text/plain', `chapter:${n}`);
          },
          ondragend: () => {
            dragChapterN = null;
            sheetArticle.classList.remove('is-dragging');
            for (const x of manuscriptCol.querySelectorAll('.tb-sheet.is-drop')) x.classList.remove('is-drop');
          },
          ondragover: (e) => {
            if (dragChapterN == null || dragChapterN === n) return;
            e.preventDefault();
            sheetArticle.classList.add('is-drop');
          },
          ondragleave: () => sheetArticle.classList.remove('is-drop'),
          ondrop: (e) => {
            e.preventDefault();
            sheetArticle.classList.remove('is-drop');
            if (dragChapterN != null && dragChapterN !== n) {
              const moving = dragChapterN;
              dragChapterN = null;
              moveChapter(moving, n);
            }
          },
        },
        h(
          'button',
          {
            type: 'button',
            class: 'tb-sheet-open',
            'aria-label': `Write ${idx + 1}. ${title}`,
            onclick: () => openChapterForWriting(n),
            onkeydown: (e) => {
              if (e.altKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
                e.preventDefault();
                const pos = chs.findIndex((c) => Number(c.n) === n);
                const target = chs[pos + (e.key === 'ArrowLeft' ? -1 : 1)];
                if (target) moveChapter(n, Number(target.n));
              }
            },
          },
          h(
            'div',
            { class: 'tb-sheet-top' },
            h('span', { class: 'tb-sheet-no' }, String(idx + 1)),
            (ch.words || 0) > 0 ? h('span', { class: 'tb-sheet-words' }, plural(ch.words, 'word', 'words')) : null,
            form === 'draft' ? h('span', { class: 'tb-reg is-sheet', 'aria-hidden': 'true' }) : null
          ),
          h('div', { class: 'tb-sheet-title' }, title),
          paras.length
            ? h('div', { class: 'tb-sheet-excerpt is-prose' }, paras.join(' '))
            : planText
              ? h('div', { class: 'tb-sheet-excerpt is-plan' }, planText)
              : null
        )
      );

      return h(
        'div',
        {
          class: `tb-slot form-${form}${hasPlan && form === 'draft' ? ' has-slip' : ''}${isHere ? ' is-here' : ''}`,
          'data-n': String(n),
        },
        slipBtn,
        sheetArticle
      );
    });

    const spreadSection = h(
      'section',
      {
        class:
          'tb-spread' +
          (chs.length <= 4 && !hasParts ? ' is-compact' : '') +
          (anySlipInRow ? ' has-slips' : ''),
        'aria-label': 'Chapters',
      },
      partsBar,
      h('div', { class: 'tb-sheets' }, ...sheetNodes)
    );

    manuscriptCol.replaceChildren(focalSection, spreadSection);
    // Guarantee the closing line and caret are never clipped below the open sheet in any theme or font:
    const fitProse = () => {
      if (dead) return;
      const proseEl = manuscriptCol.querySelector('.tb-open-prose:not(.is-plan-only)');
      if (!proseEl || proseEl.clientHeight <= 0) return;
      while (proseEl.children.length > 1 && proseEl.scrollHeight > proseEl.clientHeight + 2) {
        proseEl.firstElementChild.remove();
      }
    };
    fitProse();
    document.fonts?.ready?.then?.(fitProse);
  }

  // ---------- Right Rail: Notes of this book (folders, find, read beside without leaving) ----------
  function noteRequestPayload(extra = {}) {
    return {
      id: msId,
      others: (ctx.A.manuscripts || []).map((m) => m.id).filter((id) => id !== msId),
      title: '',
      haystack: '',
      paths: [],
      ...extra,
    };
  }

  async function refreshNotesSummary() {
    const req = ++notesReqId;
    const res = await postRead('/api/studio/notes', noteRequestPayload()).catch(() => null);
    if (dead || reads.signal.aborted || req !== notesReqId || !res) return;
    belongs = res.belongs || belongs;
    folderSummary = res.folders || [];
    otherBookFolders = new Set((res.used || []).map((f) => f.toLowerCase()));
    bookNoteTotal = Number(res.total || 0);
    findNotesCache = null;
    folderNotesCache = new Map();
    notesLoaded = true;
    renderNotesRail();
  }

  async function openFolder(key) {
    if (openFolders.has(key)) {
      openFolders.delete(key);
      renderNotesRail();
      return;
    }
    openFolders.add(key);
    renderNotesRail();
    if (!folderNotesCache.has(key)) {
      const res = await postRead('/api/studio/notes', noteRequestPayload({ folder: key })).catch(() => null);
      if (dead || reads.signal.aborted || !res) return;
      folderNotesCache.set(key, res.notes || []);
      if (openFolders.has(key)) renderNotesRail();
    }
  }

  async function openNoteBeside(note) {
    readingNote = { path: note.path, title: note.title || note.path.split('/').pop().replace(/\.md$/i, ''), folder: note.folder || '' };
    renderNotesRail();
    if (!noteBodyCache.has(note.path)) {
      const res = await read('/api/notes/file?' + new URLSearchParams({ path: note.path })).catch(() => null);
      if (dead || reads.signal.aborted) return;
      noteBodyCache.set(note.path, res?.note?.content ?? '');
      if (readingNote?.path === note.path) renderNotesRail();
    }
  }

  async function attachFolder(folder) {
    try {
      const next = [...new Set([...(belongs.folders || []), folder])];
      await ctx.api('PUT', `/api/manuscripts/${encodeURIComponent(msId)}/belongs`, {
        folders: next,
        showFirst: Boolean(belongs.showFirst),
      });
      if (dead) return;
      await refreshNotesSummary();
      setStatus(`Added ${folder} to this book.`);
    } catch {
      if (!dead) setStatus('Could not attach that folder.');
    }
  }

  async function createNewNote() {
    const title = newNoteDraft.title.trim();
    if (!title) return;
    const folder = belongs.folders?.[0] || draft?.manuscript?.title?.trim() || 'Notes';
    try {
      const res = await ctx.api('POST', '/api/notes/file', {
        folder,
        title,
        content: newNoteDraft.body.trim(),
      });
      if (dead) return;
      if (!belongs.folders?.length) {
        await ctx.api('PUT', `/api/manuscripts/${encodeURIComponent(msId)}/belongs`, {
          folders: [folder],
          showFirst: false,
        }).catch(() => {});
      }
      newNoteDraft = { title: '', body: '', expanded: false };
      await refreshNotesSummary();
      if (res?.note) openNoteBeside(res.note);
    } catch (err) {
      if (!dead) setStatus(err?.message || 'Could not create note.');
    }
  }

  function folderDisplayName(rawFolder) {
    if (rawFolder === '__old_paper__') return 'Old paper';
    const rootFolder = (belongs.folders || []).find((f) => rawFolder.toLowerCase().startsWith(f.toLowerCase() + '/'));
    if (rootFolder) return rawFolder.slice(rootFolder.length + 1);
    const exact = (belongs.folders || []).find((f) => rawFolder.toLowerCase() === f.toLowerCase());
    if (exact) return exact.split('/').pop();
    return rawFolder;
  }

  function renderNewNoteLine() {
    const titleInput = h('input', {
      type: 'text',
      class: 'tb-newnote-line',
      value: newNoteDraft.title,
      placeholder: 'New note',
      'aria-label': 'New note title',
      oninput: () => {
        newNoteDraft.title = titleInput.value;
        if (!newNoteDraft.expanded && titleInput.value.trim()) {
          newNoteDraft.expanded = true;
          moreBox.hidden = false;
        }
      },
      onkeydown: (e) => {
        if (e.key === 'Enter' && newNoteDraft.title.trim()) {
          e.preventDefault();
          bodyInput.focus();
        }
      },
    });
    const bodyInput = h('textarea', {
      class: 'tb-newnote-body',
      value: newNoteDraft.body,
      placeholder: 'Write here…',
      'aria-label': 'New note text',
      oninput: () => { newNoteDraft.body = bodyInput.value; },
    });
    bodyInput.value = newNoteDraft.body;
    const moreBox = h(
      'div',
      { class: 'tb-newnote-more', hidden: !newNoteDraft.expanded },
      bodyInput,
      h('button', { type: 'button', class: 'tb-newnote-save', onclick: () => createNewNote() }, 'Keep note')
    );
    return h('div', { class: 'tb-newnote' }, titleInput, moreBox);
  }

  function renderNotesRail({ keepFindFocus = false } = {}) {
    if (!notesLoaded) {
      notesRail.replaceChildren();
      return;
    }

    // Mode A: Reading a note right beside the manuscript without leaving
    if (readingNote) {
      const content = noteBodyCache.get(readingNote.path);
      const folderLabel = readingNote.folder ? folderDisplayName(readingNote.folder) : '';
      notesRail.classList.add('is-reading');
      notesRail.classList.remove('is-empty-notes');
      notesRail.replaceChildren(
        h(
          'div',
          { class: 'tb-reader-bar' },
          h(
            'button',
            {
              type: 'button',
              class: 'tb-reader-back',
              onclick: () => {
                readingNote = null;
                renderNotesRail();
              },
            },
            '← Notes'
          ),
          h('a', { class: 'tb-notes-open', href: '#human-memory/n/' + enc(readingNote.path) }, 'Edit')
        ),
        h(
          'div',
          { class: 'tb-reader-body' },
          h('h3', { class: 'tb-reader-title' }, readingNote.title),
          folderLabel ? h('div', { class: 'tb-reader-folder' }, folderLabel) : null,
          content != null
            ? h('div', { class: 'tb-reader-md' }, renderNoteMarkdown(content, (target) => {
                const match = (findNotesCache || []).find((n) => n.title?.toLowerCase() === String(target || '').toLowerCase());
                if (match) openNoteBeside(match);
              }, readingNote.title))
            : h('p', { class: 'tb-note-empty' }, 'Opening…')
        )
      );
      return;
    }

    notesRail.classList.remove('is-reading');
    const hasNotes = bookNoteTotal > 0;
    const chs = chapters();
    const totalWords = chs.reduce((sum, c) => sum + (Number(c.words) || 0), 0);
    const isBlankEmpty = chs.length === 1 && totalWords === 0 && !hasNotes;
    notesRail.hidden = isBlankEmpty;
    root.classList.toggle('is-blank-empty', isBlankEmpty);
    notesRail.classList.toggle('is-empty-notes', !hasNotes);
    root.classList.toggle('has-no-notes', !hasNotes);
    if (isBlankEmpty) {
      notesRail.replaceChildren();
      return;
    }

    // Mode B: 0 notes — calm margin with Bring in + existing archive folders + New note
    if (!hasNotes) {
      const avail = [...folderSummary]
        .sort((a, b) => Number(otherBookFolders.has(a.folder.toLowerCase())) - Number(otherBookFolders.has(b.folder.toLowerCase())) || b.count - a.count || a.folder.localeCompare(b.folder))
        .slice(0, 8);
      notesRail.replaceChildren(
        h('div', { class: 'tb-notes-head' }, h('h2', { class: 'tb-notes-title' }, 'Notes')),
        h(
          'div',
          { class: 'tb-empty-notes-body' },
          h('a', { class: 'tb-bring-link', href: '#bring-in' }, 'Bring in notes or drafts'),
          avail.length
            ? h(
                'div',
                { class: 'tb-attach-block' },
                h('div', { class: 'tb-attach-label' }, 'From your archive'),
                h(
                  'ul',
                  { class: 'tb-folder-list' },
                  ...avail.map((f) =>
                    h(
                      'li',
                      null,
                      h(
                        'button',
                        { type: 'button', class: 'tb-folder-row', onclick: () => attachFolder(f.folder) },
                        h('span', { class: 'tb-folder-name' }, f.folder),
                        h('span', { class: 'tb-folder-count' }, num(f.count))
                      )
                    )
                  )
                )
              )
            : null,
          renderNewNoteLine()
        )
      );
      return;
    }

    // Mode C: Book has notes — Folders by archive structure + one Find field + New note
    const head = h(
      'div',
      { class: 'tb-notes-head' },
      h('h2', { class: 'tb-notes-title' }, 'Notes')
    );

    const findInput = h('input', {
      type: 'search',
      class: 'tb-note-find',
      value: noteQuery,
      placeholder: 'Find a note',
      'aria-label': 'Find a note',
      oninput: async () => {
        noteQuery = findInput.value;
        findShown = 24;
        if (noteQuery.trim() && !findNotesCache) {
          const res = await postRead('/api/studio/notes', noteRequestPayload({ find: true })).catch(() => null);
          if (!dead && res) findNotesCache = res.notes || [];
        }
        renderNotesRail({ keepFindFocus: true });
      },
    });

    const q = noteQuery.trim().toLowerCase();
    let listEl;
    if (q) {
      const matches = (findNotesCache || [])
        .filter((n) => String(n.title || '').toLowerCase().includes(q) || String(n.opening || '').toLowerCase().includes(q))
        .sort((a, b) => folderTier(a.path, belongs.folders) - folderTier(b.path, belongs.folders) || a.title.localeCompare(b.title));
      listEl = matches.length
        ? h(
            'div',
            { class: 'tb-find-results' },
            ...matches.slice(0, findShown).map((note) =>
              h(
                'button',
                { type: 'button', class: 'tb-note-row', onclick: () => openNoteBeside(note) },
                h('span', { class: 'tb-note-row-name' }, note.title || UNTITLED),
                h('span', { class: 'tb-note-row-folder' }, folderDisplayName(note.folder || ''))
              )
            ),
            matches.length > findShown
              ? h('button', { type: 'button', class: 'tb-more-btn-inline', onclick: () => { findShown += 48; renderNotesRail(); } }, `${num(matches.length - findShown)} more`)
              : null
          )
        : h('p', { class: 'tb-note-empty' }, findNotesCache ? 'Nothing matches.' : 'Looking…');
    } else {
      const sortedFolders = [...folderSummary].sort((a, b) => {
        const ta = a.folder === '__old_paper__' ? 2 : folderTier(a.folder + '/x.md', belongs.folders);
        const tb = b.folder === '__old_paper__' ? 2 : folderTier(b.folder + '/x.md', belongs.folders);
        return ta - tb || b.count - a.count || a.folder.localeCompare(b.folder);
      });

      listEl = h(
        'ul',
        { class: 'tb-folder-list' },
        ...sortedFolders.map((fg) => {
          const isOpen = openFolders.has(fg.folder);
          const isOld = fg.folder === '__old_paper__';
          const items = isOpen ? folderNotesCache.get(fg.folder) || null : null;
          const lim = folderShown.get(fg.folder) || 30;
          return h(
            'li',
            { class: 'tb-folder-item' + (isOpen ? ' is-open' : '') + (isOld ? ' is-old' : '') },
            h(
              'button',
              {
                type: 'button',
                class: 'tb-folder-row',
                'aria-expanded': String(isOpen),
                onclick: () => openFolder(fg.folder),
              },
              h('span', { class: 'tb-folder-left' }, chevIcon(!isOpen), h('span', { class: 'tb-folder-name' }, folderDisplayName(fg.folder))),
              h('span', { class: 'tb-folder-count' }, num(fg.count))
            ),
            isOpen
              ? h(
                  'div',
                  { class: 'tb-folder-notes' },
                  items === null
                    ? h('p', { class: 'tb-note-empty' }, 'Opening…')
                    : [
                        ...items.slice(0, lim).map((note) =>
                          h(
                            'button',
                            { type: 'button', class: 'tb-note-row', onclick: () => openNoteBeside(note) },
                            h('span', { class: 'tb-note-row-name' }, note.title || UNTITLED)
                          )
                        ),
                        items.length > lim
                          ? h('button', { type: 'button', class: 'tb-more-btn-inline', onclick: () => { folderShown.set(fg.folder, lim + 60); renderNotesRail(); } }, `${num(items.length - lim)} more`)
                          : null,
                      ]
                )
              : null
          );
        })
      );
    }

    notesRail.replaceChildren(
      h('div', { class: 'tb-notes-top' }, head, findInput),
      h('div', { class: 'tb-notes-scroll' }, listEl),
      renderNewNoteLine()
    );

    if (keepFindFocus) {
      const inp = notesRail.querySelector('.tb-note-find');
      if (inp) {
        inp.focus();
        inp.setSelectionRange(inp.value.length, inp.value.length);
      }
    }
  }

  async function reloadPlans() {
    const epoch = ++plansEpoch;
    const readEpochs = planKeeper.snapshotEpochs(msId);
    const res = await read(`/api/manuscripts/${encodeURIComponent(msId)}/plans`).catch(() => null);
    if (dead || reads.signal.aborted || epoch !== plansEpoch || !res) return;
    const { anyChanged, cardChanged } = applyPlansRead(res, { verified: true, readEpochs });
    if (!anyChanged) return;
    if (cardChanged) renderCardSlot();
    renderManuscript();
    renderHeader();
  }

  async function loadAll() {
    const encId = encodeURIComponent(msId);
    const readEpochs = planKeeper.snapshotEpochs(msId);
    const [draftRes, plansRes] = await Promise.all([
      read(`/api/manuscripts/${encId}/draft`),
      read(`/api/manuscripts/${encId}/plans`).catch(() => null),
    ]);
    if (dead || reads.signal.aborted) return;

    draft = draftRes;
    stoppedN = resolveStoppedChapter();
    cardN = stoppedN;
    plansByN = new Map();
    const { promoted } = applyPlansRead(plansRes, { verified: Boolean(plansRes), readEpochs });

    renderHeader();
    renderManuscript();
    if (promoted) setStatus('This plan changed elsewhere. Both versions are kept here.', { sticky: true });

    // Stream notes summary, projects switcher list, and cast count without blocking the table
    refreshNotesSummary();
    read('/api/studio/projects').catch(() => ({ projects: [] })).then((projRes) => {
      if (dead) return;
      studioProjects = projRes?.projects || [];
      quickBar?.setProjects(studioProjects);
      if (!renaming && !switcherOpen && !moreOpen) renderHeader();
    });
    read(`/api/manuscripts/${encId}/people`).catch(() => null).then((pRes) => {
      if (dead || !pRes) return;
      people = pRes;
      if (!renaming && !switcherOpen && !moreOpen) renderHeader();
    });
  }

  const onDocClick = (e) => {
    if (switcherOpen && !e.target?.closest?.('.tb-switcher')) { switcherOpen = false; renderHeader(); }
    if (moreOpen && !e.target?.closest?.('.tb-more-wrap')) { moreOpen = false; renderHeader(); }
  };
  document.addEventListener('click', onDocClick);

  const onKey = (e) => {
    if (dead || ctx.over?.(e)) return;
    if (e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && e.key.toLowerCase() === 'p') {
      e.preventDefault();
      moreOpen = false;
      switcherOpen = !switcherOpen;
      renderHeader();
      if (switcherOpen) headerEl.querySelector('.tb-menu .tb-menu-item')?.focus();
      return;
    }
    if (e.key === 'Escape') {
      if (switcherOpen) { e.preventDefault(); switcherOpen = false; renderHeader(); headerEl.querySelector('.tb-title-btn')?.focus(); return; }
      if (moreOpen) { e.preventDefault(); moreOpen = false; renderHeader(); headerEl.querySelector('.tb-more-btn')?.focus(); return; }
      if (readingNote) { e.preventDefault(); readingNote = null; renderNotesRail(); return; }
    }
    const isMod = e.ctrlKey || e.metaKey;
    if (isMod && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'z') {
      const tag = document.activeElement?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || document.activeElement?.isContentEditable) return;
      if (undoStack.length) { e.preventDefault(); runUndo(); }
    }
  };
  document.addEventListener('keydown', onKey);

  const ready = loadAll().catch((err) => {
    if (reads.signal.aborted) return;
    root.replaceChildren(
      h('p', { class: 'desk-gone' }, err?.status === 404 ? 'This work is not in the archive.' : 'The Studio could not be opened.')
    );
  });

  return {
    home: true,
    id: msId,
    ready,
    again() {},
    follow() {
      if (!draft || reads.signal.aborted) return;
      reloadPlans();
    },
    focus() {
      manuscriptCol.querySelector('.tb-open-hit')?.focus({ preventScroll: true });
    },
    async save() {
      await planLine;
      return planKeeper.settle(msId, sendPlan);
    },
    leave() { reads.abort(); },
    destroy() {
      reads.abort();
      planKeeper.flush(msId, null, sendPlan);
      dead = true;
      unsubscribeKeeper();
      clearTimeout(statusTimer);
      document.removeEventListener('click', onDocClick);
      document.removeEventListener('keydown', onKey);
      root.remove();
      return planLine.then(() => planKeeper.settle(msId));
    },
  };
}

/** Notes-only project view (#studio/folder/<encoded>) in the same Table grammar. */
export function mountFolderHome(host, route, ctx) {
  const folder = dec(String(route.arg || '').replace(/^folder\//, '')).replace(/^\/+|\/+$/g, '');
  let dead = false, allArchiveNotes = [], studioProjects = [], readingNote = null, noteQuery = '', findShown = 24, switcherOpen = false, creating = false;
  const noteBodyCache = new Map(), openFolders = new Set(), folderShown = new Map(), reads = new AbortController();
  const read = (url) => ctx.api('GET', url, null, { signal: reads.signal });

  const root = h('div', { class: 'page studio studio-table is-notes-only even', 'data-folder': folder });
  const headerEl = h('header', { class: 'tb-head' });
  const quickHost = h('div', { class: 'tb-quick-host', hidden: true });
  const statusBar = h('div', { class: 'tb-status', role: 'status', 'aria-live': 'polite', hidden: true });
  const tableEl = h('div', { class: 'tb-table' });
  const manuscriptCol = h('main', { class: 'tb-manuscript' });
  const notesRail = h('aside', { class: 'tb-notes-rail' });
  tableEl.append(manuscriptCol, notesRail);
  root.append(headerEl, quickHost, statusBar, tableEl);
  host.append(root);

  const folderNotes = () => allArchiveNotes.filter((n) => String(n.path || '').toLowerCase().startsWith(folder.toLowerCase() + '/'));
  const setStatus = (msg) => { statusBar.hidden = !msg; statusBar.replaceChildren(msg ? h('span', { class: 'tb-status-msg' }, msg) : ''); if (msg) ctx.announce?.(msg); };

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

  async function openNoteBeside(note) {
    readingNote = { path: note.path, title: note.title || UNTITLED, folder: note.folder || '' };
    renderAll();
    if (!noteBodyCache.has(note.path)) {
      const r = await read('/api/notes/file?' + new URLSearchParams({ path: note.path })).catch(() => null);
      if (!dead && r?.note) {
        noteBodyCache.set(note.path, r.note.content || '');
        if (readingNote?.path === note.path) renderAll();
      }
    }
  }

  function renderAll({ keepFindFocus = false } = {}) {
    const pool = folderNotes(), living = pool.filter((n) => !isOldPaper(n.path, [folder]));
    const firstThought = cleanExcerpt(living[0]?.opening || living[0]?.title || pool[0]?.opening || '', 260);
    const otherProj = studioProjects.filter((p) => !(p.notesOnly && p.folder?.toLowerCase() === folder.toLowerCase()));

    const menuEl = switcherOpen
      ? h(
          'div',
          { class: 'tb-menu', role: 'menu' },
          ...otherProj.map((p) => h('a', { class: 'tb-menu-item', role: 'menuitem', href: projectHref(p) }, p.title || UNTITLED)),
          otherProj.length ? h('div', { class: 'tb-menu-sep', role: 'separator' }) : null,
          h('a', { class: 'tb-menu-item', role: 'menuitem', href: '#studio/projects' }, 'All projects'),
          h('a', { class: 'tb-menu-item', role: 'menuitem', href: '#studio/new' }, 'New project')
        )
      : null;

    headerEl.replaceChildren(
      h(
        'div',
        { class: 'tb-head-left' },
        h(
          'div',
          { class: 'tb-switcher' },
          h(
            'button',
            {
              type: 'button',
              class: 'tb-title-btn',
              'aria-expanded': String(switcherOpen),
              'aria-haspopup': 'menu',
              onclick: (e) => { e.stopPropagation(); switcherOpen = !switcherOpen; renderAll(); },
            },
            h('span', { class: 'tb-title-text' }, folder.split('/').pop() || folder),
            chevIcon(false)
          ),
          menuEl
        ),
        h('span', { class: 'tb-stats' }, plural(pool.length, 'note', 'notes'))
      ),
      h('nav', { class: 'tb-head-right' }, h('a', { class: 'tb-tool-link', href: '#studio/projects' }, 'All projects'))
    );

    const blankSheet = h(
      'button',
      { type: 'button', class: 'tb-open-sheet form-empty', onclick: beginWriting },
      h('div', { class: 'tb-open-top' }, h('span', { class: 'tb-open-folio' }, h('span', { class: 'tb-folio-no' }, '1'))),
      h('div', { class: 'tb-open-blank' }, h('span', { class: 'tb-caret is-blank', 'aria-hidden': 'true' }))
    );
    const thoughtCard = h(
      'aside',
      { class: 'tb-plan-card' },
      h('div', { class: 'tb-card-top' }, h('span', { class: 'tb-card-label' }, pinIcon(), h('span', null, 'Notes'))),
      h('div', { class: 'tb-card-readonly' }, firstThought || '')
    );
    manuscriptCol.replaceChildren(h('section', { class: 'tb-focal' }, blankSheet, thoughtCard));

    if (readingNote) {
      const content = noteBodyCache.get(readingNote.path);
      notesRail.classList.add('is-reading');
      notesRail.replaceChildren(
        h(
          'div',
          { class: 'tb-reader-bar' },
          h('button', { type: 'button', class: 'tb-reader-back', onclick: () => { readingNote = null; renderAll(); } }, '← Notes'),
          h('a', { class: 'tb-notes-open', href: '#human-memory/n/' + enc(readingNote.path) }, 'Edit')
        ),
        h(
          'div',
          { class: 'tb-reader-body' },
          h('h3', { class: 'tb-reader-title' }, readingNote.title),
          content != null ? h('div', { class: 'tb-reader-md' }, renderNoteMarkdown(content, () => {}, readingNote.title)) : h('p', { class: 'tb-note-empty' }, 'Opening…')
        )
      );
      return;
    }

    notesRail.classList.remove('is-reading');
    const head = h(
      'div',
      { class: 'tb-notes-head' },
      h('h2', { class: 'tb-notes-title' }, 'Notes')
    );
    const findInput = h('input', {
      type: 'search',
      class: 'tb-note-find',
      value: noteQuery,
      placeholder: 'Find a note',
      'aria-label': 'Find a note',
      oninput: () => { noteQuery = findInput.value; findShown = 24; renderAll({ keepFindFocus: true }); },
    });
    const q = noteQuery.trim().toLowerCase();
    let bodyEl;
    if (q) {
      const found = pool.filter((n) => String(n.title || '').toLowerCase().includes(q) || String(n.opening || '').toLowerCase().includes(q));
      bodyEl = found.length
        ? h(
            'div',
            { class: 'tb-find-results' },
            ...found.slice(0, findShown).map((n) => h('button', { type: 'button', class: 'tb-note-row', onclick: () => openNoteBeside(n) }, h('span', { class: 'tb-note-row-name' }, n.title || UNTITLED))),
            found.length > findShown ? h('button', { type: 'button', class: 'tb-more-btn-inline', onclick: () => { findShown += 48; renderAll(); } }, `${num(found.length - findShown)} more`) : null
          )
        : h('p', { class: 'tb-note-empty' }, 'Nothing matches.');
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
      bodyEl = h(
        'ul',
        { class: 'tb-folder-list' },
        ...list.map((fg) => {
          const isOpen = openFolders.has(fg.key), lim = folderShown.get(fg.key) || 30;
          return h(
            'li',
            { class: 'tb-folder-item' + (isOpen ? ' is-open' : '') + (fg.oldPaper ? ' is-old' : '') },
            h(
              'button',
              { type: 'button', class: 'tb-folder-row', 'aria-expanded': String(isOpen), onclick: () => { if (isOpen) openFolders.delete(fg.key); else openFolders.add(fg.key); renderAll(); } },
              h('span', { class: 'tb-folder-left' }, chevIcon(!isOpen), h('span', { class: 'tb-folder-name' }, fg.label)),
              h('span', { class: 'tb-folder-count' }, num(fg.notes.length))
            ),
            isOpen
              ? h(
                  'div',
                  { class: 'tb-folder-notes' },
                  ...fg.notes.slice(0, lim).map((n) => h('button', { type: 'button', class: 'tb-note-row', onclick: () => openNoteBeside(n) }, h('span', { class: 'tb-note-row-name' }, n.title || UNTITLED))),
                  fg.notes.length > lim ? h('button', { type: 'button', class: 'tb-more-btn-inline', onclick: () => { folderShown.set(fg.key, lim + 60); renderAll(); } }, `${num(fg.notes.length - lim)} more`) : null
                )
              : null
          );
        })
      );
    }
    notesRail.replaceChildren(h('div', { class: 'tb-notes-top' }, head, findInput), h('div', { class: 'tb-notes-scroll' }, bodyEl));
    if (keepFindFocus) notesRail.querySelector('.tb-note-find')?.focus();
  }

  const onDocClick = (e) => { if (switcherOpen && !e.target?.closest?.('.tb-switcher')) { switcherOpen = false; renderAll(); } };
  const onKey = (e) => {
    if (dead || ctx.over?.(e)) return;
    if (e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && e.key.toLowerCase() === 'p') { e.preventDefault(); switcherOpen = !switcherOpen; renderAll(); }
    else if (e.key === 'Escape' && switcherOpen) { e.preventDefault(); switcherOpen = false; renderAll(); }
    else if (e.key === 'Escape' && readingNote) { e.preventDefault(); readingNote = null; renderAll(); }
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
    again() {},
    follow() { if (!dead) load().catch(() => {}); },
    focus() { manuscriptCol.querySelector('.tb-open-sheet')?.focus({ preventScroll: true }); },
    destroy() { dead = true; reads.abort(); document.removeEventListener('click', onDocClick); document.removeEventListener('keydown', onKey); root.remove(); },
  };
}
