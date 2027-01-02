/* Settings: #settings/<part>. Each part is one entry of PARTS and draws itself into the host it is given. */
import { backup, sizeOf } from '../../desk/backup.js';
import { fit, makeDial, readingType } from '../../reader/type.js';
import { goOnAdding } from '../adding.js';
import { openGuide } from '../guide.js';
import { A, AGENTS, agentName, api, date, hasWords, isChapter, nameless, openChapter } from '../archive.js';
import { on } from '../bus.js';
import { every, isMac, keyLabel, run, whileTyping } from '../commands.js';
import { h } from '../dom.js';
import { chosenFace, family, resolveFace, titleOf, voices } from '../typefaces.js';
import { faceList } from '../face-list.js';
import { HELD, PLACE_KEYS } from '../everywhere.js';
import { dayOf } from '../morning.js';
import { below, choice, markChoice, roam, toast } from '../pieces.js';
import { comingBack, getIt } from '../no-agent.js';
import { SIGN_IN_CMD, fetchAgents, lastKnownAgents, markInstalledSeen, newlyInstalled, setAgentTaken, takenIds, usableAgents } from '../yours.js';
import { chosenModel, chosenModelLabel, closeModelPicker, openModelPicker } from '../models.js';
import { PLACES, go, lastText, parse, redraw, trail } from '../router.js';
import { navMode, setNavMode } from '../rail.js';
import { paragraphs } from './notice.js';
import { state } from '../state.js';
import { store } from '../store.js';
import { handLine } from '../whole.js';
import { GRAPHS, chooseGraph, currentGraph, dressed, recentGraphs, showTrialGraph } from './graph.js';
import { hand } from '../hand.js';
import { graphThumb } from '../mind/graph-thumbs.js';
import { drawGraphPlate } from '../mind/graph-plate.js';
import { chooseLight, currentTheme, followsComputer, recentThemes, themeOrder, themes, turn, userSetTheme } from '../themes.js';
import { startGraphTrial, startThemeTrial } from '../try-look.js';
import { ownReads, ownWindows, readsAgain } from './agents-own.js';
import { mayRead, sent, writing } from './agents-see.js';
import { checkList } from './check-list.js';
import { clearOpening, drawOpeningAt } from '../page.js';
import { createBookPageModel } from './book-pages-count.js';
import { putBack } from './details.js';

const lines = (...kids) => h('div', { class: 'set-lines' }, kids);
const together = (...kids) => h('div', { class: 'set-together' }, kids);
const line = (name, ...what) => h('div', { class: 'set-line' }, h('span', { class: 'set-name' }, name), h('div', { class: 'set-what' }, what));
const word = (label, onclick) => h('button', { type: 'button', class: 'word', onclick }, label);
const quietMore = (label, ...kids) => h('details', { class: 'set-more' }, h('summary', null, label), h('div', { class: 'set-more-body' }, kids));
const handRule = (seed, cls = '') => h('i', { class: 'set-rule' + (cls ? ' ' + cls : ''), 'data-seed': seed, 'aria-hidden': 'true' });
const folioHead = (title, seed) => h('header', { class: 'set-folio' }, h('h2', { class: 'set-folio-title' }, title), handRule(seed));
const pathSpan = (cls = 'set-path') => {
  const inner = h('bdi', { dir: 'ltr' });
  const el = h('span', { class: cls + ' set-path-trim' }, inner);
  el.setPath = p => { inner.textContent = p || ''; el.title = p || ''; };
  return el;
};

// ---------- look ----------
const skinCache = new Map();
/** A theme's own inks and faces, read from its own style sheet, so that nothing is written twice. */
function skin(id, light) {
  const key = id + ':' + light;
  const cached = skinCache.get(key);
  if (cached) return cached;
  const own = {};
  const day = `html[data-theme="${id}"]`, night = `${day}[data-light="night"]`;
  const read = rules => { for (const r of rules) {
    if (!r.selectorText) continue;
    const said = r.selectorText.split(',').map(s => s.trim().replace(/=([\w-]+)\]/g, '="$1"]'));
    if (said.includes(day) || (light !== 'day' && said.includes(night)) || said.includes(`${day}[data-light="${light}"]`)) for (const p of r.style) if (p.startsWith('--')) own[p] = r.style.getPropertyValue(p).trim();
  } };
  for (const s of document.styleSheets) if (s.href && s.href.includes('/themes/' + id + '/')) read(s.cssRules);
  if (Object.keys(own).length) skinCache.set(key, own);
  return own;
}
const SKIN = { '--ground': '#fff', '--ground-ink': '#000', '--accent': '#000', '--f-display': 'serif', '--title-style': 'normal', '--title-weight': '400' };
// Before you have a book open: the opening terzinas of the Divine Comedy that comes with Alexandria.
const FIRST = {
  verse: true,
  book: 'The Divine Comedy',
  chapter: 'Inferno: Canto I',
  pageLabel: 'p.\u00a01',
  seed: 'look-divine-comedy-1',
  part: { n: 1, of: 34 },
  mark: 'For the straightforward pathway had been lost.',
  paragraphs: [
    'Midway upon the journey of our life\nI found myself within a forest dark,\nFor the straightforward pathway had been lost.',
    'Ah me! how hard a thing it is to say\nWhat was this forest savage, rough, and stern,\nWhich in the very thought renews the fear.',
    'So bitter is it, death is little more;\nBut of the good to treat, which there I found,\nSpeak will I of the other things I saw there.',
    'I cannot well repeat how there I entered,\nSo full was I of slumber at the moment\nIn which I had abandoned the true way.',
    'But after I had reached a mountain’s foot,\nAt that point where the valley terminated,\nWhich had with consternation pierced my heart,',
    'Upward I looked, and I beheld its shoulders,\nVested already with that planet’s rays\nWhich leadeth others right by every road.',
    'Then was the fear a little quieted\nThat in my heart’s lake had endured throughout\nThe night, which I had passed so piteously.',
  ],
  words: 'Midway upon the journey of our life\nI found myself within a forest dark,\nFor the straightforward pathway had been lost.\nAh me! how hard a thing it is to say\nWhat was this forest savage, rough, and stern,\nWhich in the very thought renews the fear.',
};

const SKIP_BLOCK_RE = /^(h|heading|image|img|figure|break|hr|table|chapter-marker|pdf-page)$/;
const APP_NOTICE_RE = /appears to be scanned pages with no text layer/i;

function pickUserMark(paragraphs, chapterId) {
  if (!chapterId || !Array.isArray(A.annotations)) return '';
  const joined = paragraphs.join('\n\n');
  for (const a of A.annotations) {
    if (a.textId !== chapterId || a.waits) continue;
    const q = String(a.quote || '').trim();
    const idx = q.length >= 2 && q.length <= 160 ? joined.indexOf(q) : -1;
    if (idx >= 0 && idx < 240) return q;
  }
  return '';
}

function renderWithMark(text, markText) {
  if (!markText) return [text];
  const at = text.indexOf(markText);
  if (at < 0) return [text];
  const out = [];
  if (at > 0) out.push(text.slice(0, at));
  out.push(h('mark', { class: 'hl' }, markText));
  if (at + markText.length < text.length) out.push(text.slice(at + markText.length));
  return out;
}

/** Words from the book you were reading, so that you judge a theme by it: consecutive real paragraphs
    or verse lines from where you are (including short lines, never dropping text in the middle, never
    showing app notices or invented highlights). Falls back to the welcome Divine Comedy lines when no
    readable text is available. */
async function sample() {
  const here = lastText('reader'); if (!isChapter(here)) return FIRST;
  let open = A.get(here);
  let work = open ? A.get(open.workId) : null;
  const unusableWork = w => !w
    || ((w.scanned || w.hasTextLayer === false) && !w.machineReading)
    || (w.filled != null && w.filled < 1);
  if (work && unusableWork(work)) return FIRST;
  if (!open || !hasWords(here) || (A.isWorkTextsLoaded && !A.isWorkTextsLoaded(open.workId))) {
    await openChapter(here);
    open = A.get(here);
    work = open ? A.get(open.workId) : null;
  }
  if (!open || unusableWork(work)) return FIRST;
  const book = A.texts.filter(t => t.workId === open.workId), at = book.indexOf(open);
  const savedPlace = store.get('place.' + work.id);
  const pageModel = createBookPageModel(work);
  const isReadableBlock = b => {
    if (!b || b.duplicateTitle || b.synthetic || b.placeholder || b.notice) return false;
    if (SKIP_BLOCK_RE.test(b.kind || '') || SKIP_BLOCK_RE.test(b.type || '')) return false;
    const txt = String(b.text || '').trim();
    return txt.length > 0 && !APP_NOTICE_RE.test(txt);
  };
  for (const { id } of [...book.slice(at), ...book.slice(0, at)].slice(0, 12)) {
    if (!hasWords(id)) await openChapter(id);
    const t = A.get(id);
    const rawBlocks = t?.blocks || [];
    const readable = rawBlocks.filter(isReadableBlock);
    if (!readable.length) continue;
    let startIdx = 0;
    if (savedPlace?.textId === id && savedPlace.block) {
      const exact = readable.findIndex(b => b.id === savedPlace.block);
      if (exact >= 0) {
        startIdx = exact;
      } else {
        const rawPos = rawBlocks.findIndex(b => b.id === savedPlace.block);
        if (rawPos >= 0) {
          const after = rawBlocks.slice(rawPos).find(isReadableBlock);
          const idx = after ? readable.indexOf(after) : -1;
          if (idx >= 0) startIdx = idx;
        }
      }
    }
    const slice = readable.slice(startIdx);
    const verseCount = slice.slice(0, 8).filter(b => b.kind === 'verse').length;
    const isVerse = verseCount > Math.min(slice.length, 8) / 2;
    const paragraphs = [];
    let chars = 0, lineCount = 0;
    for (const b of slice) {
      const txt = String(b.text || '').trim();
      paragraphs.push(txt);
      if (isVerse) {
        lineCount += txt.split('\n').filter(l => l.trim()).length;
        chars += txt.length;
        if (lineCount >= 22 || chars >= 1200) break;
      } else {
        chars += txt.length;
        if (chars >= 1500 && paragraphs.length >= 4) break;
      }
    }
    if (!paragraphs.length) continue;
    const pInfo = pageModel?.pageForPlace(savedPlace?.textId === id ? savedPlace : { textId: id }, work?.progress || 0);
    const pageLabel = pageModel?.hasPages && pInfo?.page > 0 ? `p.\u00a0${pageModel.formatPage(pInfo.page)}` : '';
    const chIdx = Math.max(0, book.findIndex(x => x.id === id));
    const mark = pickUserMark(paragraphs, id);
    return {
      verse: isVerse,
      paragraphs,
      words: paragraphs.join('\n'),
      mark,
      book: work.short || work.title || '',
      chapter: t.short || t.title || '',
      pageLabel,
      work,
      seed: id,
      part: { n: chIdx + 1, of: Math.max(1, book.length) },
    };
  }
  return FIRST;
}
function look(host) {
  let list;
  const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
  const orderedIds = (all, recent) => {
    const seen = new Set();
    const rec = [];
    for (const id of recent) {
      if (all.includes(id) && !seen.has(id)) { seen.add(id); rec.push(id); }
    }
    const rest = all.filter(id => !seen.has(id));
    return { ordered: [...rec, ...rest], recentCount: rec.length < all.length ? rec.length : 0 };
  };

  // Undo stack for choices made on this visit so one step back undoes a theme or graph change.
  const undoStack = [];
  let undoing = false;

  // --- Themes: fixed open lectern (left) + adaptive 1-or-2 shelves of spines (right) ---
  const { ordered: themeIds, recentCount: recentThemeCount } = orderedIds(themeOrder, recentThemes());
  const tiers = themeIds.length > 15 ? 2 : 1;
  const topCount = tiers === 2 ? Math.ceil(themeIds.length / 2) : themeIds.length;
  const selectTheme = id => {
    if (!themes[id] || id === state.theme) return;
    if (!undoing) undoStack.push({ kind: 'theme', prev: state.theme });
    userSetTheme(id, { quiet: true, show: turn });
  };
  const tryTheme = (id = state.theme, returnFocus = null) => startThemeTrial(id, { returnFocus });
  const spineButtons = themeIds.map(id => h('button', {
    type: 'button',
    class: 'look',
    role: 'radio',
    'data-id': id,
    'aria-label': themes[id].name,
    onclick: () => selectTheme(id),
  }, h('span', { class: 'look-name', 'aria-hidden': 'true' }, themes[id].name)));

  const buildShelf = (btns, gapAt) => {
    const shelf = h('div', { class: 'look-shelf' });
    btns.forEach((b, i) => {
      if (gapAt > 0 && i === gapAt) shelf.append(h('span', { class: 'look-gap', 'aria-hidden': 'true' }));
      shelf.append(b);
    });
    return shelf;
  };
  const lookCase = h('div', { class: 'look-case', role: 'radiogroup', 'aria-label': 'Theme', 'data-tiers': String(tiers) },
    buildShelf(spineButtons.slice(0, topCount), recentThemeCount > 0 && recentThemeCount < topCount ? recentThemeCount : 0),
    tiers === 2 ? buildShelf(spineButtons.slice(topCount), 0) : null,
  );
  // 2D arrow walking across spines, and Space tries the focused theme on your own page.
  lookCase.addEventListener('keydown', e => {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    if (e.key === ' ' && !e.shiftKey) {
      const radio = e.target.closest?.('.look[role=radio]');
      if (!radio) return;
      e.preventDefault();
      e.stopPropagation();
      tryTheme(radio.dataset.id, `.look-case .look[data-id="${CSS.escape(radio.dataset.id)}"]`);
      return;
    }
    const all = [...lookCase.querySelectorAll('[role=radio]')];
    const at = all.indexOf(document.activeElement);
    if (at < 0) return;
    let next = -1;
    if (e.key === 'ArrowRight') next = (at + 1) % all.length;
    else if (e.key === 'ArrowLeft') next = (at - 1 + all.length) % all.length;
    else if (e.key === 'ArrowDown') {
      if (tiers === 2) next = at < topCount ? Math.min(all.length - 1, topCount + at) : at - topCount;
      else next = (at + 1) % all.length;
    } else if (e.key === 'ArrowUp') {
      if (tiers === 2) next = at >= topCount ? Math.min(topCount - 1, at - topCount) : Math.min(all.length - 1, topCount + at);
      else next = (at - 1 + all.length) % all.length;
    } else return;
    e.preventDefault();
    const target = all[next];
    if (!target) return;
    target.focus({ preventScroll: true });
    selectTheme(target.dataset.id);
  });

  const lecternOpens = h('div', { class: 'opens', 'aria-hidden': 'true' });
  const lecternTitle = h('b', null, themes[state.theme]?.name || '');
  const lecternLine = h('i', { 'aria-hidden': 'true' });
  const lecternHead = h('div', { class: 'look-head' }, lecternOpens, lecternTitle, lecternLine);
  const lecternBody = h('div', { class: 'look-body' });
  const lecternFootBook = h('span', { class: 'look-foot-book', dir: 'auto' });
  const lecternFootPg = h('span', { class: 'look-foot-pg' });
  const lecternFoot = h('div', { class: 'look-foot', hidden: true }, lecternFootBook, lecternFootPg);
  const lecternIn = h('div', { class: 'look-in' }, lecternHead, lecternBody, lecternFoot);
  const themeTryLabel = id => `Try ${themes[id]?.name || 'this theme'} on your page`;
  const tryThemeBtn = h('button', { type: 'button', class: 'word look-try', 'aria-label': themeTryLabel(state.theme), onclick: () => tryTheme(state.theme, '.look-lectern .look-try') }, 'On your page');
  const lectern = h('div', { class: 'look-lectern' }, lecternIn, tryThemeBtn);
  const row = h('div', { class: 'looks' }, lectern, lookCase);

  let curSample = null, fitRaf = 0;
  const fitLecternLines = () => {
    const wordsEl = lecternBody.querySelector('.look-words');
    if (!wordsEl || !lecternBody.isConnected) return;
    wordsEl.style.maxHeight = '';
    wordsEl.style.fontSize = '';
    wordsEl.style.maskImage = '';
    wordsEl.style.webkitMaskImage = '';
    const avail = lecternBody.clientHeight;
    if (avail < 12) return;
    const measureBands = () => {
      const baseTop = wordsEl.getBoundingClientRect().top;
      const lh = parseFloat(getComputedStyle(wordsEl).lineHeight) || 24;
      const range = document.createRange();
      const walk = document.createTreeWalker(wordsEl, NodeFilter.SHOW_TEXT);
      const out = [];
      for (let node; (node = walk.nextNode());) {
        if (!node.nodeValue || !node.nodeValue.trim()) continue;
        range.selectNodeContents(node);
        for (const r of range.getClientRects()) {
          if (r.width < 0.5 || r.height < 0.5) continue;
          const top = r.top - baseTop, bottom = r.bottom - baseTop, mid = (top + bottom) / 2;
          const hit = out.find(b => Math.abs(mid - (b.top + b.bottom) / 2) < lh * 0.45);
          if (hit) { hit.top = Math.min(hit.top, top); hit.bottom = Math.max(hit.bottom, bottom); }
          else out.push({ top, bottom });
        }
      }
      out.sort((a, b) => a.top - b.top);
      return out;
    };
    let bands = measureBands();
    if (!bands.length) return;
    // In a very low window or at large type sizes, scale the sample just enough that at least one line stands whole.
    if (bands[0].bottom > avail + 0.5) {
      const curSize = parseFloat(getComputedStyle(wordsEl).fontSize) || 16;
      const ratio = Math.max(0.5, (avail - 1) / bands[0].bottom);
      wordsEl.style.fontSize = Math.max(10, Math.floor(curSize * ratio * 10) / 10) + 'px';
      bands = measureBands();
      if (!bands.length) return;
    }
    let lastFit = -1;
    for (let i = 0; i < bands.length; i++) {
      if (bands[i].bottom <= avail + 0.5) lastFit = i;
      else break;
    }
    if (lastFit < 0) lastFit = 0;
    const overflows = lastFit < bands.length - 1;
    if (!overflows) return;
    const last = bands[lastFit];
    const next = bands[lastFit + 1];
    const safeBottom = Math.ceil(last.bottom);
    const nextTop = Math.floor(next.top);
    const cut = Math.max(0, Math.min(avail, nextTop >= safeBottom ? safeBottom + Math.min(2, Math.floor((nextTop - safeBottom) / 2)) : nextTop));
    wordsEl.style.maxHeight = cut + 'px';
    if (lastFit >= 1) {
      const fadeStart = Math.max(0, Math.floor(last.top - 1));
      const fadeEnd = Math.max(fadeStart + 4, cut);
      const mask = `linear-gradient(to bottom, #000 0px, #000 ${fadeStart}px, rgba(0, 0, 0, 0.14) ${fadeEnd}px)`;
      wordsEl.style.webkitMaskImage = mask;
      wordsEl.style.maskImage = mask;
    }
  };
  const drawLecternOpening = () => {
    if (!lecternOpens.isConnected || !lecternHead.clientWidth || !lecternTitle.textContent) return;
    const at = lecternHead.getBoundingClientRect();
    const textRect = lecternBody.getBoundingClientRect();
    const s = curSample || FIRST;
    drawOpeningAt({ page: lectern }, {
      el: lecternOpens,
      title: lecternTitle,
      at,
      seed: s.seed || ('look-' + state.theme),
      part: s.part || { n: 1, of: 12 },
      text: textRect,
      label: null,
      words: () => s.words || '',
      work: s.work || null,
      turned: true,
    });
  };
  const scheduleLectern = () => {
    if (fitRaf) cancelAnimationFrame(fitRaf);
    fitRaf = requestAnimationFrame(() => {
      fitRaf = 0;
      if (!lectern.isConnected) return;
      fitLecternLines();
      drawLecternOpening();
    });
  };
  const lecternSized = new ResizeObserver(scheduleLectern);
  lecternSized.observe(lectern);

  const paintSample = data => {
    curSample = data;
    if (!lecternBody.isConnected) return;
    const paras = data.paragraphs?.length ? data.paragraphs : String(data.words || '').split('\n');
    let marked = false;
    const children = [];
    if (data.verse) {
      const hasStanzas = paras.some(s => s.includes('\n'));
      let open = false; // a stanza has begun, and nothing parts it yet from what comes
      for (const rawLine of paras.join(hasStanzas ? '\n\n' : '\n').split('\n')) {
        const lineText = rawLine.trim();
        if (!lineText) { if (open) children.push(h('span', { class: 'look-stanza-gap', 'aria-hidden': 'true' })); open = false; continue; }
        const useMark = !marked && data.mark && lineText.includes(data.mark);
        if (useMark) marked = true;
        children.push(h('span', { dir: 'auto' }, ...(useMark ? renderWithMark(lineText, data.mark) : [lineText])));
        open = true;
      }
      if (!open) children.pop();
    } else {
      for (const p of paras.flatMap(p => p.split('\n'))) {
        const text = p.trim();
        if (!text) continue;
        const useMark = !marked && data.mark && text.includes(data.mark);
        if (useMark) marked = true;
        children.push(h('span', { class: 'look-p', dir: 'auto' }, ...(useMark ? renderWithMark(text, data.mark) : [text])));
      }
    }
    lecternBody.replaceChildren(h('span', { class: 'look-words' + (data.verse ? ' verse' : '') }, children));
    lecternFootBook.textContent = data.book || '';
    lecternFootPg.textContent = data.pageLabel || '';
    lecternFoot.hidden = !(data.book || data.pageLabel);
    scheduleLectern();
    document.fonts?.ready?.then(() => { if (lectern.isConnected) scheduleLectern(); });
  };
  sample().catch(e => { if (e.message !== 'Chapter not found.') console.error(e); return FIRST; }) // the book you read last may have been removed
    .then(paintSample);

  // --- Graph: standing engraving plate (left) + adaptive 1-or-2-column typographic ledger (right) ---
  const { ordered: graphIds, recentCount: recentGraphCount } = orderedIds(Object.keys(GRAPHS), recentGraphs());
  const graphCols = graphIds.length > 7 ? 2 : 1;
  const colRows = graphCols === 2 ? Math.ceil(graphIds.length / 2) : graphIds.length;
  const shownGraph = () => (GRAPHS[hand.layout.graph] ? hand.layout.graph : currentGraph());

  const tryGraph = (id = shownGraph(), returnFocus = null) => startGraphTrial(id, { graphs: GRAPHS, chooseGraph, showTrialGraph, returnFocus });
  const graphTryLabel = id => `Try ${GRAPHS[id]?.name || 'this graph'} on your graph`;
  const tryGraphBtn = h('button', { type: 'button', class: 'word look-try', 'aria-label': graphTryLabel(shownGraph()), onclick: () => tryGraph(shownGraph(), '.set-graph-plate .look-try') }, 'On your graph');
  const plateArt = h('div', { class: 'sgp-art', 'aria-hidden': 'true' });
  const plateName = h('span', { class: 'sgp-name' });
  const plateLine = h('i', { 'aria-hidden': 'true' });
  const plate = h('div', { class: 'set-graph-plate' }, plateArt, h('div', { class: 'sgp-foot' }, h('div', { class: 'sgp-meta' }, plateName, plateLine), tryGraphBtn));
  let lastGraphDrawn = null, plateRaf = 0;
  const paintPlate = id => {
    if (!plateArt.isConnected) return;
    drawGraphPlate(plateArt, id);
  };
  const drawPlate = (id, { animate = false } = {}) => {
    const spec = GRAPHS[id];
    if (!spec) return;
    plateName.textContent = spec.name;
    tryGraphBtn.setAttribute('aria-label', graphTryLabel(id));
    handLine(plateLine, 'graph-look');
    if (plateRaf) cancelAnimationFrame(plateRaf);
    plateRaf = requestAnimationFrame(() => { plateRaf = 0; paintPlate(id); });
    if (animate && lastGraphDrawn && lastGraphDrawn !== id && !reduced()) {
      plateArt.classList.remove('turning');
      void plateArt.offsetWidth;
      plateArt.classList.add('turning');
    }
    lastGraphDrawn = id;
  };
  const plateSized = new ResizeObserver(() => {
    if (plateArt.isConnected && lastGraphDrawn) paintPlate(lastGraphDrawn);
  });
  plateSized.observe(plateArt);
  const pickGraph = id => {
    const cur = shownGraph();
    if (!GRAPHS[id]) return;
    if (id === cur && !dressed() && !hand.layout.graph) return;
    if (!undoing && id !== cur) undoStack.push({ kind: 'graph', prev: cur });
    chooseGraph(id);
    markChoice(graphRow, id);
    drawPlate(id, { animate: true });
  };
  const graphButtons = graphIds.map((id, idx) => h(
    'button',
    {
      type: 'button',
      class: 'set-graph' + (recentGraphCount > 0 && idx === recentGraphCount - 1 ? ' recent-end' : ''),
      role: 'radio',
      'data-id': id,
      'aria-label': GRAPHS[id].name,
      onclick: () => pickGraph(id),
    },
    h('span', { class: 'sg-emb', 'aria-hidden': 'true' }, graphThumb(id)),
    h('span', { class: 'sg-name', 'aria-hidden': 'true' }, GRAPHS[id].name),
  ));
  const graphRow = h(
    'div',
    { class: 'set-graphs', role: 'radiogroup', 'aria-label': 'Graph', 'data-cols': String(graphCols) },
    h('div', { class: 'sg-col' }, graphButtons.slice(0, colRows)),
    graphCols === 2 ? h('div', { class: 'sg-col' }, graphButtons.slice(colRows)) : null,
  );
  graphRow.addEventListener('keydown', e => {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    if (e.key === ' ' && !e.shiftKey) {
      const radio = e.target.closest?.('.set-graph[role=radio]');
      if (!radio) return;
      e.preventDefault();
      e.stopPropagation();
      tryGraph(radio.dataset.id, `.set-graphs .set-graph[data-id="${CSS.escape(radio.dataset.id)}"]`);
      return;
    }
    const all = [...graphRow.querySelectorAll('[role=radio]')];
    const at = all.indexOf(document.activeElement);
    if (at < 0) return;
    let next = -1;
    if (e.key === 'ArrowDown') next = (at + 1) % all.length;
    else if (e.key === 'ArrowUp') next = (at - 1 + all.length) % all.length;
    else if (e.key === 'ArrowRight') {
      if (graphCols === 2) next = at < colRows ? Math.min(all.length - 1, colRows + at) : at - colRows;
      else next = (at + 1) % all.length;
    } else if (e.key === 'ArrowLeft') {
      if (graphCols === 2) next = at >= colRows ? Math.min(colRows - 1, at - colRows) : Math.min(all.length - 1, colRows + at);
      else next = (at - 1 + all.length) % all.length;
    } else return;
    e.preventDefault();
    const target = all[next];
    if (!target) return;
    target.focus({ preventScroll: true });
    pickGraph(target.dataset.id);
  });
  const graphBand = h('div', { class: 'set-graph-band' }, plate, graphRow);
  const graphBlock = h('div', { class: 'set-graph-block' }, h('span', { class: 'set-name' }, 'Graph'), graphBand);
  const light = choice('Light', [['day', 'Day'], ['night', 'Night'], ['computer', 'System']], '', light => chooseLight(light, turn));
  const type = readingType(store, A);
  row.style.setProperty('--sample-leading', type.leading);
  const sizeSlot = h('span', { class: 'set-size' });
  const drawSize = () => {
    const focused = sizeSlot.contains(document.activeElement);
    const cur = readingType(store, A);
    row.style.setProperty('--sample-size', cur.size);
    sizeSlot.replaceChildren(makeDial({
      name: 'Type size',
      key: 'size',
      labeled: false,
      get: () => readingType(store, A),
      change: (patch) => {
        const prev = store.get('type', {});
        const next = fit({ ...readingType(store, A), ...patch });
        if (typeof prev?.turned !== 'boolean') delete next.turned;
        store.set('type', next);
        drawSize();
        scheduleLectern();
      },
    }));
    if (focused) sizeSlot.querySelector('.dial')?.focus({ preventScroll: true });
  };
  drawSize();
  const mode = choice('Read', [['turn', 'Pages'], ['scroll', 'Scroll']], type.turned ? 'turn' : 'scroll', id => {
    store.set('type', { ...store.get('type', {}), turned: id === 'turn' });
    markChoice(mode, id);
  });
  const opens = choice('Opens at', [['morning', 'The morning page'], ['left', 'Where you stopped']], store.get('opens', 'morning'), id => { store.set('opens', id); markChoice(opens, id); });
  const nav = choice('Navigation', [['left', 'Left'], ['top', 'Top']], navMode(), id => { setNavMode(id); markChoice(nav, id); });
  const faces = [];
  let current, lineRaf = 0, lastThemeDrawn = null;
  const draw = () => {
    lookCase.querySelectorAll('.look').forEach(b => { const s = skin(b.dataset.id, state.light); if (b.dataset.id === state.theme) current = s; for (const k in SKIN) b.style.setProperty(k, s[k] || SKIN[k]); });
    markChoice(lookCase, state.theme);
    markChoice(graphRow, shownGraph());
    markChoice(light, followsComputer() ? 'computer' : state.light);
    lecternTitle.textContent = themes[state.theme]?.name || '';
    tryThemeBtn.setAttribute('aria-label', themeTryLabel(state.theme));
    if (lastThemeDrawn && lastThemeDrawn !== state.theme && !reduced()) {
      lecternIn.classList.remove('turning');
      void lecternIn.offsetWidth;
      lecternIn.classList.add('turning');
    }
    lastThemeDrawn = state.theme;
    drawPlate(shownGraph());
    if (lineRaf) cancelAnimationFrame(lineRaf);
    lineRaf = requestAnimationFrame(() => {
      lineRaf = 0;
      if (lecternLine.isConnected) handLine(lecternLine, 'look');
      if (plateLine.isConnected) handLine(plateLine, 'graph-look');
      fitLecternLines();
      drawLecternOpening();
    });
    faces.forEach(say => say());
    light.querySelectorAll('[data-id=day], [data-id=night]').forEach(b => { b.disabled = !currentTheme().conditions.includes(b.dataset.id); });
  };
  const onStepBack = e => {
    if (e.defaultPrevented || e.isComposing || !undoStack.length) return;
    const t = e.target;
    if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
    const isUndo = ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'z')
      || (!e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey && e.key === 'Backspace' && !hand.anyActive());
    if (!isUndo) return;
    e.preventDefault();
    e.stopPropagation();
    const step = undoStack.pop();
    undoing = true;
    try {
      if (step.kind === 'theme') {
        userSetTheme(step.prev, { quiet: true, show: turn });
        lookCase.querySelector(`.look[data-id="${CSS.escape(step.prev)}"]`)?.focus({ preventScroll: true });
      } else {
        chooseGraph(step.prev);
        markChoice(graphRow, step.prev);
        drawPlate(step.prev, { animate: true });
        graphRow.querySelector(`.set-graph[data-id="${CSS.escape(step.prev)}"]`)?.focus({ preventScroll: true });
      }
    } finally {
      undoing = false;
    }
  };
  window.addEventListener('keydown', onStepBack, true);
  const slot = h('div');
  const choices = Object.entries(voices).map(([voice, label]) => {
    const say = () => {
      const id = chosenFace(store, voice), cut = family(id);
      const key = { reading: '--f-text', writing: '--f-you', interface: '--f-label' }[voice];
      // Legenda supplies signs separately from the letters of its labels.
      const name = cut ? titleOf(id) : (current[key] || 'serif').split(',').map(s => s.trim().replace(/["']/g, '')).find(s => !s.endsWith(' signs'));
      button.textContent = name;
      button.setAttribute('aria-label', label + ' · ' + name);
      button.style.setProperty('--cut', cut || 'var(' + key + ')');
      if (voice === 'reading') {
        row.style.setProperty('--sample-face', cut ? cut + ',' : '');
        scheduleLectern();
      }
      resolveFace(id, say);
    };
    const button = word('', () => {
      list?.destroy();
      row.hidden = true;
      graphBlock.hidden = true;
      const words = [...lecternIn.querySelector('.look-words')?.children || []].map(l => l.textContent).join(' ') || FIRST.words;
      list = faceList({ store, voice, host: slot, words, done() {
        list = null; row.hidden = false; graphBlock.hidden = false; say(); button.focus();
      } });
      host.parentNode.scrollTop = 0;
    });
    button.classList.add('set-face'); faces.push(say);
    return line(label, button);
  });
  const bar = choice('Bar beside chosen words', [['on', 'On'], ['off', 'Off']], store.get('studio.selectionBar', true) ? 'on' : 'off', id => {
    store.set('studio.selectionBar', id === 'on');
    markChoice(bar, id);
  });
  // Two columns of one index: on the left how the page looks, on the right how the app stands round it.
  const index = (...kids) => h('div', { class: 'set-together set-index' }, kids);
  const [reading, writing_, names] = choices;
  host.append(slot, row, graphBlock, lines(index(line('Light', light), line('Read', mode), line('Type size', sizeSlot), reading, writing_), index(names, line('Navigation', nav), line('Bar beside chosen words', bar), line('Opens at', opens))));
  draw();
  const stop = on('theme', draw);
  const stopState = on('state:changed', () => {
    markChoice(mode, readingType(store, A).turned ? 'turn' : 'scroll');
    drawSize();
  });
  const leave = () => { if (lineRaf) cancelAnimationFrame(lineRaf); if (plateRaf) cancelAnimationFrame(plateRaf); if (fitRaf) cancelAnimationFrame(fitRaf); clearOpening(lecternOpens); lecternSized.disconnect(); plateSized.disconnect(); window.removeEventListener('keydown', onStepBack, true); list?.destroy(); stop(); stopState(); };
  leave.closeOne = () => { if (!list) return false; list.close(); return true; };
  return leave;
}

// ---------- agents ----------
function agents(host) {
  host.append(folioHead('Agents', 'set-agents'));
  const list = h('div', { class: 'set-lines', 'data-here': 'none' }); host.append(list);
  const wide = (name, draw) => { const at = line(name); at.classList.add('set-wide'); list.append(at); at.stop = draw(at.lastChild); return at; };
  const own = wide('Your archive', ownReads); own.classList.add('own-line'); // the choices stand on the agents' own rows
  const rows = AGENTS.map(id => {
    const ctrl = h('span', { class: 'ag-ctrl' }), said = h('span', { class: 'set-soft' }), at = h('div', { class: 'set-line set-agent', 'data-agent': id, hidden: true }, h('span', { class: 'set-name voice', 'data-agent': id }, agentName(id)), h('div', { class: 'set-what' }, h('div', { class: 'own-row' }, ctrl, said)));
    list.append(at); return { id, ctrl, said, at };
  });
  let found = lastKnownAgents(), probed = false, probeFailed = false, fresh = [], external = [], showAll = false, ownRefresh = null;
  if (!found || !found.some(a => a.installed)) own.hidden = true;
  const touched = new Set(); // rows changed on this visit stay in sight so you can press back
  const moreBtn = word('Add another', async () => {
    showAll = true;
    drawRows();
    try { found = await fetchAgents({ force: true }); probed = true; probeFailed = false; } catch { probeFailed = true; probed = true; }
    if (list.isConnected) drawRows();
  });
  const addRow = h('div', { class: 'set-line set-agent-add', hidden: true }, h('span', { class: 'set-name' }), h('div', { class: 'set-what' }, moreBtn));
  list.append(addRow);
  list.append(handRule('set-agents-mid', 'set-rule-mid'));
  wide('While you write', writing).classList.add('set-asks');
  let away = null;
  const closed = wide('Private', at => mayRead(at, () => readsAgain(own)));
  const went = wide('Sent', sent);
  host.append(quietMore('More', lines(line('Changes', word('Open the list', () => run('hand'))))));

  function drawRows() {
    if (!found) return;
    const taken = new Set(takenIds(found)), usable = usableAgents(found);
    const visible = showAll || !usable.length
      ? AGENTS
      : AGENTS.filter(id => taken.has(id) || fresh.includes(id) || external.includes(id) || touched.has(id));
    rows.forEach(({ id, ctrl, said, at }) => {
      at.hidden = !visible.includes(id);
      const a = found.find(x => x.id === id) || { id, installed: false, signedIn: false };
      const onNow = taken.has(id), isNew = fresh.includes(id) && !onNow;
      if (a.installed === true) {
        const ver = (String(a.version || '').match(/\d+(\.\d+)+/) || [probed && !probeFailed ? 'Installed' : ''])[0];
        const todayText = onNow && a.today?.label ? a.today.label.replace(/\bquestions?\b/, '$& today') : '';
        const signInNote = a.signedIn === false && (SIGN_IN_CMD[id] ? `Not signed in — run "${SIGN_IN_CMD[id]}" in a terminal to sign in` : 'Not signed in');
        const notes = [todayText, isNew && 'New', signInNote, a.keepsCopy && 'It keeps its own copy of what it is asked.', a.warning, probeFailed && 'Could not check'].filter(Boolean).join('. ');
        said.classList.toggle('has-usage', Boolean(todayText));
        said.textContent = todayText ? (ver ? `${notes} · ${ver}` : notes) : notes ? (ver ? `${ver}. ${notes}` : notes) : ver;
        const label = onNow ? 'Using' : isNew ? 'Add' : 'Use';
        let toggle = ctrl.querySelector('.ag-use');
        if (toggle) {
          toggle.setAttribute('aria-pressed', String(onNow));
          if (toggle.lastChild?.nodeType === 3) {
            if (toggle.lastChild.data !== label) toggle.lastChild.data = label;
          } else {
            toggle.replaceChildren(h('span', { class: 'ag-mark', 'aria-hidden': 'true' }), label);
          }
          let modelBtn = ctrl.querySelector('.ag-model');
          if (onNow) {
            const mLabel = chosenModelLabel(id, chosenModel(id, null), found);
            if (modelBtn) {
              if (modelBtn.textContent !== mLabel) modelBtn.textContent = mLabel;
            } else {
              modelBtn = h('button', {
                type: 'button',
                class: 'word ag-model',
                'data-agent': id,
                'aria-haspopup': 'menu',
                'aria-expanded': 'false',
                onclick: e => {
                  openModelPicker({
                    anchor: e.currentTarget,
                    agentId: id,
                    place: null,
                    agentList: found,
                    onPick: () => {
                      drawRows();
                      ctrl.querySelector('.ag-model')?.focus({ preventScroll: true });
                    },
                  });
                },
              }, mLabel);
              ctrl.append(modelBtn);
            }
          } else if (modelBtn) {
            modelBtn.remove();
          }
          if (ctrl.nextSibling !== said) ctrl.after(said);
        } else {
          toggle = h('button', {
            type: 'button',
            class: 'ag-use',
            'data-agent': id,
            'aria-pressed': String(onNow),
            onclick: () => {
              const now = takenIds(found).includes(id);
              if (!now && !usableAgents(found).length) showAll = true;
              touched.add(id);
              setAgentTaken(id, !now, found);
              drawRows();
              ctrl.querySelector('.ag-use')?.focus({ preventScroll: true });
            },
          }, h('span', { class: 'ag-mark', 'aria-hidden': 'true' }), label);
          const modelBtn = onNow ? h('button', {
            type: 'button',
            class: 'word ag-model',
            'data-agent': id,
            'aria-haspopup': 'menu',
            'aria-expanded': 'false',
            onclick: e => {
              openModelPicker({
                anchor: e.currentTarget,
                agentId: id,
                place: null,
                agentList: found,
                onPick: () => {
                  drawRows();
                  ctrl.querySelector('.ag-model')?.focus({ preventScroll: true });
                },
              });
            },
          }, chosenModelLabel(id, chosenModel(id, null), found)) : null;
          ctrl.after(said);
          ctrl.replaceChildren(...[toggle, modelBtn].filter(Boolean));
        }
      } else if (a.installed === null) {
        said.classList.remove('has-usage');
        said.textContent = probeFailed ? 'Could not check' : '';
        if (ctrl.nextSibling !== said) ctrl.after(said);
        ctrl.replaceChildren();
      } else {
        said.classList.remove('has-usage');
        said.textContent = probeFailed ? 'Not installed. Could not check' : 'Not installed';
        if (ctrl.contains(said) && Boolean(ctrl.querySelector('.ag-remove')) === onNow) return;
        const remove = onNow ? h('button', {
          type: 'button',
          class: 'word ag-remove',
          onclick: () => {
            touched.add(id);
            setAgentTaken(id, false, found);
            drawRows();
          },
        }, 'Remove') : null;
        ctrl.replaceChildren(...[said, remove, getIt(id)].filter(Boolean));
      }
    });
    addRow.hidden = showAll || visible.length >= AGENTS.length;
    // Nobody is asked about who is not taken and here, and what you allowed before can still be taken back.
    list.dataset.here = usable.join(' ') || 'none';
    list.dataset.probed = String(probed);
    if (!ownRefresh) {
      ownRefresh = () => {};
      ownRefresh = ownWindows(own, rows, active => {
        if (!active.length || !list.isConnected) return;
        external = active;
        drawRows();
      });
    }
  }

  if (found) drawRows();

  away = comingBack(async () => {
    if (found && found.filter(x => x.installed).length >= AGENTS.length) return;
    try {
      const now = await fetchAgents({ force: true });
      if (!list.isConnected) return;
      const prev = (found || []).filter(x => x.installed).map(x => x.id).join();
      const next = now.filter(x => x.installed).map(x => x.id).join();
      if (prev !== next) redraw();
    } catch {}
  });
  fetchAgents({ force: true }).then(got => {
    if (!list.isConnected) return;
    const prevInstalled = (found || []).filter(x => x.installed).map(x => x.id).join();
    const nextInstalled = got.filter(x => x.installed).map(x => x.id).join();
    found = got;
    probed = true;
    probeFailed = false;
    fresh = newlyInstalled(got);
    if (fresh.length) markInstalledSeen(got); // offered here once, never in the way
    drawRows();
    if (prevInstalled !== nextInstalled) ownRefresh?.();
  }).catch(e => {
    if (!list.isConnected) return;
    if (!found) {
      own.hidden = true;
      rows.forEach(r => { r.at.hidden = false; r.ctrl.replaceChildren(); r.said.textContent = e.message; });
    } else {
      probeFailed = true;
      probed = true;
      drawRows();
    }
  });
  return () => { closeModelPicker(false); closed.stop(); went.stop(); away?.(); };
}

// ---------- archive ----------
// Looking for a Zotero library is separate from bringing one in.
function zotero() {
  const list = h('div', { class: 'set-found', hidden: true, role: 'status' });
  const show = word('Zotero', async () => {
    list.hidden = !list.hidden;
    show.setAttribute('aria-expanded', String(!list.hidden));
    if (list.hidden || list.querySelector('button')) return;
    list.textContent = 'Looking…';
    try {
      const found = await api('GET', '/api/import/found?only=zotero');
      list.replaceChildren(...found.zotero.map(({ path }) => {
        const take = word('Bring in', async () => {
          take.disabled = true; take.textContent = 'Bringing in…';
          try {
            const { items } = await api('POST', '/api/import/found/bring', { kind: 'zotero', path });
            if (items.length) goOnAdding();
            if (take.isConnected) go(items.length ? '#library' : '#sources');
          } catch (e) {
            take.disabled = false; take.textContent = 'Bring in'; toast(e.message);
          }
        });
        return h('div', null, h('span', { class: 'set-path' }, path), take);
      }));
      if (!list.childElementCount) list.textContent = 'No Zotero library found.';
    } catch (e) { list.textContent = e.message; }
  });
  show.setAttribute('aria-expanded', 'false');
  return [show, list];
}

function archive(host, part) {
  const isBackup = part === 'backup';
  const where = pathSpan(), holds = h('span', { class: 'set-holds' }), desktop = window.alexandriaDesktop;
  const inFolder = desktop?.revealArchive ? [h('span', { class: 'set-acts' }, word('Open', () => desktop.revealArchive()), word('Choose another', () => desktop.switchArchive()))] : [];
  const words = choice('Words you look up', [['yes', 'Keep'], ['no', 'Do not keep']], store.get('words.keep', true) ? 'yes' : 'no', id => { store.set('words.keep', id === 'yes'); markChoice(words, id); });
  const time = h('span');
  api('GET', '/api/reading/keep').then(({ keep }) => {
    const row = choice('Reading time', [['yes', 'Keep'], ['no', 'Do not keep']], keep ? 'yes' : 'no', async id => {
      try { await api('PUT', '/api/reading/keep', { keep: id === 'yes' }); markChoice(row, id); }
      catch (e) { toast(e.message); }
    });
    time.replaceChildren(row);
  }).catch(e => { time.textContent = e.message; });
  const archiveLine = line('Archive', where, ...inFolder);
  archiveLine.classList.add('set-path-line');
  const info = lines(
    archiveLine,
    together(
      line('Holds', holds),
      line('Earlier days', h('a', { class: 'word', href: '#days' }, 'Go back')),
    ),
    together(
      line('Words you look up', words),
      line('Reading time', time),
    ),
    line('Bring in', word('Books', () => run('add-books')), h('a', { class: 'word', href: '#human-memory/movein' }, 'Obsidian'), zotero()),
  );
  const stop = checkList(host);
  const last = h('div');
  host.prepend(folioHead(isBackup ? 'Backup' : 'Archive', isBackup ? 'set-backup' : 'set-archive'), last);
  host.append(handRule('set-archive-mid', 'set-rule-mid'), info);
  const stopBackup = backup(last, { api, summary: !isBackup, again: () => location.reload() });
  const n = (count, one, many = one + 's') => count ? count.toLocaleString() + ' ' + (count === 1 ? one : many) : null;
  const count = () => api('GET', '/api/health').then(x => {
    where.setPath(x.archive);
    holds.textContent = [n(x.counts.works, 'book'), n(x.counts.manuscripts, 'manuscript'), n(x.counts.annotations, 'mark'), n((x.counts.memory || 0) + (x.counts.notes || 0), 'note'), n(x.counts.summons, 'answer')].filter(Boolean).join(', ') || 'Nothing yet';
  }).catch(e => { where.setPath(e.message); });
  count();
  // What you removed can be put back.
  const removed = h('div', { class: 'set-removed' }), kept = line('Removed', removed); kept.hidden = true; info.append(kept);
  api('GET', '/api/trash').then(({ items }) => {
    kept.hidden = !items.length;
    removed.append(...items.map(x => { const at = h('div', null, h('span', null, x.title, h('span', { class: 'set-soft' }, [nameless(x).author, date(dayOf(x.trashedAt))].filter(Boolean).map(s => '  ' + s))),
      h('button', { type: 'button', class: 'word', onclick: async e => { e.target.disabled = true; if (await putBack(x.id)) { const by = at.nextElementSibling || at.previousElementSibling; at.remove(); if (document.activeElement === document.body) (by?.querySelector('button') || activeNavItem())?.focus({ preventScroll: true }); count(); kept.hidden = !removed.children.length; toast(`“${x.title}” is back in your Library.`); } else e.target.disabled = false; } }, 'Put back')); return at; }));
  }).catch(() => {});
  return () => { stop(); stopBackup(); };
}

// ---------- keys ----------
function acceleratorFromEvent(e) {
  if (e.getModifierState && e.getModifierState('AltGraph')) return null;
  const k = e.key;
  if (!k || k === 'Control' || k === 'Shift' || k === 'Alt' || k === 'Meta') return null;
  const mods = [];
  if (isMac) {
    if (e.ctrlKey) mods.push('Control');
    if (e.metaKey) mods.push('Command');
  } else if (e.metaKey || e.ctrlKey) {
    mods.push('CommandOrControl');
  }
  if (e.altKey) mods.push('Alt');
  if (e.shiftKey) mods.push('Shift');
  if (!mods.length || (mods.length === 1 && mods[0] === 'Shift')) return null;

  let keyPart = null;
  const code = e.code || '';
  if (/^Key([A-Z])$/.test(code)) keyPart = code.slice(3);
  else if (/^Digit([0-9])$/.test(code)) keyPart = code.slice(5);
  else if (/^F([1-9]|1[0-2])$/.test(k)) keyPart = k.toUpperCase();
  else if (k === ' ') keyPart = 'Space';
  else if (k === 'ArrowUp') keyPart = 'Up';
  else if (k === 'ArrowDown') keyPart = 'Down';
  else if (k === 'ArrowLeft') keyPart = 'Left';
  else if (k === 'ArrowRight') keyPart = 'Right';
  else if (/^[a-zA-Z0-9,.;/'[\]\\`=-]$/.test(k)) keyPart = k.length === 1 ? k.toUpperCase() : k;
  if (!keyPart) return null;
  return [...mods, keyPart].join('+');
}

function keys(host) {
  const desktop = window.alexandriaDesktop;
  let stopCapture = null;
  if (desktop && typeof desktop.getQuickNoteShortcut === 'function') {
    let listening = false;
    let current = { enabled: false, label: 'Off', taken: false, error: null };
    const setSuspended = (on) => {
      if (typeof desktop.suspendQuickNoteShortcut === 'function') {
        desktop.suspendQuickNoteShortcut(on).catch(() => {});
      }
    };
    const valueBtn = word('…', () => {
      if (listening) return;
      listening = true;
      setSuspended(true);
      valueBtn.textContent = 'Press keys…';
      valueBtn.setAttribute('aria-pressed', 'true');
      note.textContent = '';
    });
    const note = h('span', { class: 'set-soft', role: 'status', 'aria-live': 'polite' });

    const renderState = (st, { resume = false } = {}) => {
      const wasListening = listening;
      current = st || current;
      listening = false;
      if (resume && wasListening) setSuspended(false);
      valueBtn.setAttribute('aria-pressed', 'false');
      valueBtn.textContent = current.enabled && current.label ? current.label : 'Off';
      note.textContent = current.taken ? (current.error || 'Taken by another program.') : '';
    };

    const onKeyDown = async (e) => {
      if (!listening) return;
      e.preventDefault();
      e.stopPropagation();
      if (e.key === 'Escape') {
        renderState(current, { resume: true });
        return;
      }
      if (e.key === 'Backspace' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        const res = await desktop.setQuickNoteShortcut({ enabled: false, accelerator: '' });
        renderState(res);
        return;
      }
      const acc = acceleratorFromEvent(e);
      if (!acc) return;
      const res = await desktop.setQuickNoteShortcut({ enabled: true, accelerator: acc });
      renderState(res);
    };

    const onBlur = () => {
      if (listening) renderState(current, { resume: true });
    };

    window.addEventListener('keydown', onKeyDown, true);
    valueBtn.addEventListener('blur', onBlur);
    stopCapture = () => {
      if (listening) setSuspended(false);
      window.removeEventListener('keydown', onKeyDown, true);
      valueBtn.removeEventListener('blur', onBlur);
    };

    desktop
      .getQuickNoteShortcut()
      .then((st) => {
        current = st || current;
        if (!listening) renderState(current);
      })
      .catch(() => {});
    valueBtn.classList.add('set-key-btn');
    host.append(lines(line('Note from anywhere', valueBtn, note)));
  }

  host.prepend(shortcuts());
  return stopCapture;
}

function shortcuts() {
  const typing = whileTyping();
  const said = g => every().filter(c => c.group === g && c.keys).map(c => [c.keys.join('   '), c.name]);
  const places = [...PLACES, { id: 'errands', name: 'Reading reports' }, { id: 'proposed', name: 'Proposed notes' }, { id: 'two', name: 'Agents together' }];
  const groups = [
    { id: 'go', name: 'Go', rows: said('Go') },
    { id: 'everywhere', name: 'Everywhere', rows: [...said('Everywhere'), ['Hold ' + HELD.key, HELD.name], ['Esc', 'Close'],
      [typing[0], h('span', null, typing[1], h('span', { class: 'sr-only' }, ', or read with a screen reader'))]] },
    ...places.filter(p => PLACE_KEYS[p.id]).map(p => ({ ...p, rows: PLACE_KEYS[p.id] })),
  ];
  const from = trail.entries.slice(0, trail.at).findLast(e => !e.hash.startsWith('#settings'));
  const surface = from && parse(from.hash).surface;
  let here = groups.find(g => g.id === surface) || groups[0];
  const title = h('h2'), find = h('input', { 'aria-label': 'Find a shortcut', placeholder: 'Find a shortcut', autocomplete: 'off', spellcheck: 'false' });
  const chapters = h('nav', { class: 'set-places', 'aria-label': 'Keys' });
  const page = h('div', { class: 'set-shortcuts' });
  for (const g of groups) {
    g.pick = h('button', { type: 'button', onclick: () => { here = g; find.value = ''; show(0); } }, g.name);
    chapters.append(g.pick);
    g.heading = h('h3', null, g.name);
    g.rows = g.rows.map(([key, what]) => {
      const label = keyLabel(key), one = /^.$/u.test(label) && !/^[ -~]$/.test(label);
      const keys = label.split(/ {2,}/).flatMap((k, i) => [i ? h('span', { class: 'sr-only' }, ' ') : null, h('i', null, k.split(/([←→↑↓]+)/).map((s, j) => j % 2 ? h('span', { class: 'set-arrow' }, s) : s))]);
      const row = h('div', null, h('dt', null, what), h('dd', { class: one ? 'one' : null }, keys));
      const aliases = [
        label.includes('⌘') && 'cmd command',
        label.includes('⌥') && 'opt option',
        label.includes('⌃') && 'ctrl control',
        label.includes('⇧') && 'shift',
      ].filter(Boolean).join(' ');
      return { row, words: (row.firstChild.textContent + ' ' + label + ' ' + aliases).toLowerCase() };
    });
    g.section = h('section', { 'aria-label': g.name }, g.heading, h('dl', null, g.rows.map(r => r.row)));
    page.append(g.section);
  }
  const limit = 12, count = h('span', { role: 'status' });
  let start = 0;
  const prev = word('Previous', () => show(start - limit)), next = word('Next', () => show(start + limit));
  const footer = h('div', { class: 'set-turn' }, prev, count, next);
  function show(at) {
    const terms = find.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
    start = at;
    title.textContent = terms.length ? 'Keys' : here.name;
    let n = 0;
    for (const g of groups) {
      g.pick.setAttribute('aria-pressed', String(!terms.length && g === here));
      g.heading.hidden = !terms.length;
      g.section.hidden = true;
      for (const { row, words } of g.rows) {
        const match = terms.length ? terms.every(t => words.includes(t)) : g === here;
        row.hidden = !match || n < start || n >= start + limit;
        if (match) n++;
        if (!row.hidden) g.section.hidden = false;
      }
    }
    // The page announces itself on arrival. Only speak the range after a choice or a search.
    if (count.isConnected) count.textContent = !n ? 'No shortcuts found' : title.textContent + ', ' + (start + 1) + '–' + Math.min(n, start + limit) + ' of ' + n;
    count.className = n ? 'sr-only' : '';
    prev.hidden = !start;
    next.hidden = start + limit >= n;
    if (!next.hidden) next.textContent = 'Next ' + Math.min(limit, n - start - limit);
    if (document.activeElement === next && next.hidden) prev.focus();
    if (document.activeElement === prev && prev.hidden) next.focus();
  }
  find.addEventListener('input', () => show(0));
  show(0);
  return h('div', { class: 'set-sheet' }, h('div', { class: 'set-find' }, title, find, handRule('set-keys', 'set-rule-keys')), chapters, page, footer);
}

// ---------- about ----------
/** Every part the app ships that somebody else made, run in as on the last page of a book, a typeface in itself. Each opens to its notice, one at a time, and Esc closes it. */
function builtWith() {
  const faces = new Set([...document.fonts].map(f => f.family.replace(/["']/g, '')));
  const list = h('section', { class: 'set-built', 'aria-labelledby': 'built-with' }, h('h2', { id: 'built-with' }, 'Built with'));
  fetch('/ui/THIRD-PARTY-LICENSES.json').then(res => (res.ok ? res.json() : Promise.reject(new Error(String(res.status))))).then(({ parts, terms }) => {
    for (const part of parts) {
      const name = h('summary', faces.has(part.name) ? { class: 'face', style: { fontFamily: `"${part.name}", var(--f-text)` } } : null, [part.name, part.version].filter(Boolean).join(' '), h('span', { class: 'set-by' }, `, ${part.licence}`)), row = h('details', { name: 'built-with' }, name);
      row.addEventListener('toggle', () => {
        if (!row.open) return;
        name.scrollIntoView({ block: 'nearest' }); // a long one that closed above it takes it along
        if (row.childElementCount > 1) return;
        // A list the app wrote itself (`asIs`) keeps its lines; licence texts are set as prose.
        const own = part.asIs ? part.notice.split('\n\n') : paragraphs(part.notice);
        const shared = part.terms ? paragraphs(terms[part.terms]) : [];
        row.append(h('div', { class: 'set-notice' }, [...own, ...shared].map(p => h('p', null, p))));
      });
      list.append(row, ' ');
    }
  }).catch(() => list.remove()); // only a built app has the list
  return list;
}

/** Closes the notice you read, wherever the keyboard is meanwhile, and goes back to its name. False when none is open. */
function closeNotice(host) {
  const row = host.querySelector('.set-built details[open]'); if (!row) return false;
  row.open = false; row.firstChild.focus(); row.firstChild.scrollIntoView({ block: 'nearest' }); return true;
}

/** New versions. The row shows what the window knows, so a download goes on when you leave and is here when you come back. */
function newVersions(desktop) {
  const said = h('span', { class: 'set-soft', role: 'status' });
  let now = { phase: 'checking' };
  const go = word('', async () => {
    if (now.phase === 'checking' || now.phase === 'downloading') return;
    if (now.phase === 'available' && !now.canTake) return void window.open(now.releaseUrl, '_blank', 'noopener');
    show(await { idle: desktop.checkForUpdates, available: desktop.downloadUpdate, ready: desktop.openDownloadedUpdate }[now.phase]());
  });
  const enough = word('Stop', async () => { go.focus(); show(await desktop.stopUpdate()); });
  function show(next) {
    if (!next) return;
    const { phase, version, percent, size, canTake, isPortable, message } = now = next, coming = phase === 'downloading';
    go.textContent = { idle: 'Check for a new version', checking: 'Checking…', available: canTake ? `Update to ${version}` : `See ${version} on GitHub`, downloading: `Downloading ${version}…`, ready: isPortable ? 'Show in folder' : 'Open installer' }[phase];
    go.setAttribute('aria-disabled', String(coming || phase === 'checking')); // not `disabled`, which would take the focus away
    said.setAttribute('aria-live', coming ? 'off' : 'polite');
    said.textContent = message || (coming && percent !== null ? `${percent}%` : phase === 'available' && canTake && size ? sizeOf(size) : phase === 'ready' ? version : '');
    if (phase === 'ready' && !message) said.append(h('span', { class: 'sr-only' }, ' downloaded')); // the button that changed is not read out
    if (coming && !enough.isConnected) said.after(enough); // once: put there again it would lose the keyboard, and a press half done
    else if (!coming) {
      if (enough === document.activeElement) go.focus();
      enough.remove();
    }
  }
  const stop = desktop.onUpdateState(show); desktop.getUpdateState().then((s) => show(s && s.phase === 'idle' ? { ...s, message: '' } : s)); // "Up to date" was true when you asked
  return { row: line('Updates', go, said), stop };
}

function about(host) {
  const desktop = window.alexandriaDesktop, news = desktop?.getUpdateState ? newVersions(desktop) : null, version = A.meta && A.meta.version;
  const guide = line('The guide', word('Read', () => openGuide()));
  api('GET', '/api/starters').then(got => { if (got.guide.newer) guide.lastElementChild.append(word('Add the new one', () => openGuide({ beside: true }))); }).catch(() => {});
  const colophon = lines(
    together(
      guide,
      line('Keys', h('a', { class: 'word', href: '#settings/keys' }, 'Open')),
      line('The Pharos', h('a', { class: 'word', href: '#pharos?from=settings' }, 'Open')),
    ),
    news && news.row,
  );
  const built = builtWith();
  const more = desktop?.revealLogs ? quietMore('More', lines(line('Logs', word('Open', () => desktop.revealLogs())))) : null;
  host.append(
    h('header', { class: 'set-about-head' },
      h('p', { class: 'set-title' }, 'Alexandria'),
      version ? h('span', { class: 'set-ver', 'aria-label': `Version ${version}` }, version) : null,
    ),
    handRule('set-about', 'set-rule-about'),
    colophon,
    ...(more ? [more] : []),
    built,
  );
  return news && news.stop;
}

let inNav = false; // the focus was in the list of parts, and stays there
const PARTS = [['look', 'Look', look], ['agents', 'Agents', agents], ['archive', 'Archive', archive], ['about', 'About', about]];
function activeNavItem() {
  const local = document.querySelector('.set-nav .on');
  if (local && local.offsetParent !== null) return local;
  const rail = document.querySelector('#rail-here a.rh-item[aria-current="page"], #rail-here a.rh-item.on');
  if (rail && rail.offsetParent !== null) return rail;
  return local || document.querySelector('.page.settings .set-part :is(button, a, input, [tabindex="0"])');
}

export function mount(main, route, ctx) {
  const to = p => { inNav = nav.contains(document.activeElement); ctx.go('#settings/' + p, { replace: true }); };
  const part = route.arg === 'backup' ? 'archive' : route.arg === 'keys' ? 'about' : route.arg;
  const [id, , draw] = PARTS.find(p => p[0] === part) || PARTS[0];
  const showKeys = route.arg === 'keys';
  if (!showKeys && route.arg !== 'backup' && route.arg !== id) ctx.replace('#settings/' + id);
  const host = h('div', { class: 'set-part set-' + (showKeys ? 'keys' : id) });
  if (id === 'archive') host.classList.add('set-backup');
  const nav = h('nav', { class: 'set-nav', 'aria-label': 'Settings' }, PARTS.map(([p, name]) => h('a', { href: '#settings/' + p, class: p === id ? 'on' : null, 'aria-current': p === id ? 'true' : null,
    onclick: e => { e.preventDefault(); to(p); } }, name)));
  main.append(h('div', { class: 'page settings even' }, h('h1', { class: 'sr-only' }, 'Settings'), nav, h('div', { class: 'scroller' }, host)));
  let underRaf = 0;
  const under = () => {
    if (underRaf) cancelAnimationFrame(underRaf);
    underRaf = requestAnimationFrame(() => {
      underRaf = 0;
      const target = nav.querySelector('.on');
      if (target?.isConnected) handLine(target, id);
      for (const rule of host.querySelectorAll('.set-rule')) {
        if (rule.isConnected) handLine(rule, rule.dataset.seed || id, { size: 1.8 });
      }
    });
  }, unlined = on('theme', under);
  const stop = showKeys ? keys(host) : draw(host, route.arg);
  under();
  if (!showKeys && ['agents', 'archive', 'about'].includes(id)) below(host, id);
  if (inNav) { inNav = false; activeNavItem()?.focus(); }
  const step = by => to(PARTS[(PARTS.findIndex(p => p[0] === id) + by + PARTS.length) % PARTS.length][0]);
  nav.addEventListener('keydown', e => { if (e.altKey || e.ctrlKey || e.metaKey) return; const by = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[e.key]; if (by) { e.preventDefault(); step(by); } });
  ctx.onKey([']'], () => step(1));
  ctx.onKey(['['], () => step(-1));
  return { destroy: () => { if (underRaf) cancelAnimationFrame(underRaf); unlined(); if (stop) stop(); }, focus: () => activeNavItem(), closeOne: () => stop?.closeOne?.() || closeNotice(host) };
}
