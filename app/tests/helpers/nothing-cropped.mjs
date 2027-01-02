// Automated layout audit for Alexandria: checks every page across Proof, Mordant, and Legenda
// at 1024x768, 1280x800, and 1920x1080 (day and night), failing on cut or overlapping words.
//   clipped-text  visible text cut off without a working ellipsis or intentional fade mask
//   text-overlap  visible text runs overlapping other text runs, or Reader margin items colliding
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as filled from '../../scripts/look-full.mjs';
import { readings } from '../looks/reading-year.mjs';
import {
  REPO_ROOT,
  authenticateContext,
  createRunner,
  createSampleEpub,
  importEpubApi,
  launchBrowser,
  seedStarterArchive,
  startRealServer,
} from '../ui-harness.mjs';

const APP_DIR = path.join(REPO_ROOT, 'app');

export const MULTILINGUAL = {
  short: 'Ice',
  longEn: 'An Account of the Soundings Undertaken Across the Northern Estuary During the Winter Solstice',
  german: 'Donaudampfschifffahrtsgesellschaftskapitänswitwe',
  arabic: 'رحلة طويلة عبر المصب الشتوي وما وراءه إلى البحر البعيد',
  chinese: '冬日河口漫长航程与远方海岸线上的灯塔守望者',
  devanagari: 'शीतकालीन मुहाने के पार दूर समुद्र तट की लंबी यात्रा',
};

// Three sizes across narrow laptop, standard laptop, and desktop.
export const VIEWPORTS = [
  { id: '1024', width: 1024, height: 768 },
  { id: '1280', width: 1280, height: 800 },
  { id: '1920', width: 1920, height: 1080 },
];

// Short list of allowed exceptions, each with a concise reason.
export const ALLOWED = [
  {
    kind: 'text-overlap',
    place: '*',
    match: /p\.blk\.first\.drop/,
    reason: 'Chromium Range.getClientRects()[0] on initial-letter drop caps offsets above line 1 while the visual initial aligns.',
  },
  {
    kind: 'clipped-text',
    place: 'onboarding-pharos',
    match: /\.pharos/,
    reason: 'Full-bleed Pharos arrival scene intentionally crops decorative horizon layers at the window edge.',
  },
  {
    kind: 'text-overlap',
    place: '*',
    match: /div\.chap\.label\.book-by/,
    reason: 'Legenda Bodoni Moda display font metric box overhangs visually clear space above .book-title.',
  },
];

export function isAllowed(fault, place) {
  for (const ex of ALLOWED) {
    if (ex.kind !== '*' && ex.kind !== fault.kind) continue;
    if (ex.place !== '*' && ex.place !== place) continue;
    const hay = `${fault.selector || ''} ${fault.text || ''} ${fault.detail || ''}`;
    if (ex.match.test(hay)) return true;
  }
  return false;
}

/** Build a temporary archive with seeded classics, full fixtures, reading sessions, and long/multilingual titles. */
export async function buildAuditArchive({ extraBooks = 0, env } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-crop-'));
  seedStarterArchive(dir);
  await filled.files(dir, APP_DIR);
  readings(dir, 7);

  const msDir = path.join(dir, 'manuscripts', 'ms-the-pond-in-winter');
  const msMetaPath = path.join(msDir, 'manuscript.json');
  const msMeta = JSON.parse(fs.readFileSync(msMetaPath, 'utf8'));
  const extraChapters = [
    { title: MULTILINGUAL.longEn, text: 'The sounding lead came up coated in grey clay from the outer channel.\n\nInes entered the depth in pencil beside the high-water mark.' },
    { title: MULTILINGUAL.german, text: 'Ein langer Satz über das Wintereis im Hafenbecken und die Markierungen am Kai.' },
    { title: MULTILINGUAL.arabic, text: 'وقفت السفينة عند المصب الشتوي بينما كان الضباب يغطي الأفق البعيد.' },
    { title: MULTILINGUAL.chinese, text: '冬日的河口笼罩在薄雾之中，灯塔的微光穿过冰冷的海面。' },
    { title: MULTILINGUAL.devanagari, text: 'शीतकालीन मुहाने पर कोहरा घना था और नाविक ने धीमे से पतवार चलाई।' },
  ];
  const baseN = msMeta.chapters.length;
  for (let i = 0; i < extraChapters.length; i++) {
    const n = baseN + i + 1;
    const nn = String(n).padStart(2, '0');
    const file = `${nn}-extra-${i + 1}.md`;
    fs.writeFileSync(path.join(msDir, file), extraChapters[i].text + '\n');
    msMeta.chapters.push({ id: `${msMeta.id}/${nn}`, n, title: extraChapters[i].title, part: 2, file });
  }
  msMeta.chapters[0].title = MULTILINGUAL.longEn;
  fs.writeFileSync(msMetaPath, JSON.stringify(msMeta, null, 2) + '\n');

  const notesDir = path.join(dir, 'memory', 'notes', 'Reading');
  fs.mkdirSync(notesDir, { recursive: true });
  for (const [name, body] of [
    [`${MULTILINGUAL.longEn.slice(0, 72)}.md`, `# ${MULTILINGUAL.longEn}\n\nNotes on [[Classical Dialogues]] and tidal benchmarks.\n`],
    [`${MULTILINGUAL.german}.md`, `# ${MULTILINGUAL.german}\n\nCompound word stress test.\n`],
    ['Arabic Note.md', `# ${MULTILINGUAL.arabic}\n\n${MULTILINGUAL.arabic}\n`],
    ['Chinese Note.md', `# ${MULTILINGUAL.chinese}\n\n${MULTILINGUAL.chinese}\n`],
    ['Devanagari Note.md', `# ${MULTILINGUAL.devanagari}\n\n${MULTILINGUAL.devanagari}\n`],
  ]) {
    fs.writeFileSync(path.join(notesDir, name), body, 'utf8');
  }

  // PDF-sourced chapter with printed page number, highlight, margin note, footnote, and agent answer on one line
  // Written before server startup so no restart is needed.
  const pdfBookDir = path.join(dir, 'books', 'w-coastal-survey');
  fs.mkdirSync(path.join(pdfBookDir, 'text'), { recursive: true });
  fs.writeFileSync(path.join(pdfBookDir, 'meta.json'), JSON.stringify({
    id: 'w-coastal-survey', title: 'Coastal Survey Notes', author: 'Elena Vance', year: 1894,
    language: 'en', spineColor: '#5c4b3c', heightMm: 210, spineMm: 18, state: 'reading',
    sourceFormat: 'pdf', pageCount: 220,
  }, null, 2));
  const surveyPara = 'Every coast begins with a mark cut into stone above the highest tide, where salt cannot blur the line across the winter shelf and the soundings hold steady in grey water. ';
  fs.writeFileSync(path.join(pdfBookDir, 'text', '001.json'), JSON.stringify({
    id: 't-coastal-survey-1', workId: 'w-coastal-survey', n: 1, title: 'On Benchmarks',
    blocks: Array.from({ length: 12 }, (_, i) => ({
      id: `t-coastal-survey-1:${i}`, kind: 'p', text: surveyPara.repeat(3).trim(),
      page: i === 1 ? 151 : 150 + i, pageLabel: String(i === 1 ? 151 : 150 + i),
      ...(i === 1 ? { refs: [{ id: 'fn1', mark: '1', at: 42 }] } : {}),
    })),
    footnotes: [
      { id: 'fn1', mark: '1', block: 't-coastal-survey-1:1', text: 'Recorded at spring tide in the winter register of 1893.' },
    ],
  }, null, 2));
  fs.mkdirSync(path.join(dir, 'notes'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'notes', 'w-coastal-survey.jsonl'), [
    JSON.stringify({ id: 'a-cs-mark', workId: 'w-coastal-survey', textId: 't-coastal-survey-1', block: 't-coastal-survey-1:1', start: 45, end: 72, quote: 'above the highest tide, whe', kind: 'highlight', note: '', date: '2026-12-28T00:00:00Z' }),
    JSON.stringify({ id: 'a-cs-note', workId: 'w-coastal-survey', textId: 't-coastal-survey-1', block: 't-coastal-survey-1:1', start: 0, end: 36, quote: 'Every coast begins with a mark cut i', kind: 'note', note: 'Interesting Structure', date: '2026-12-28T00:00:00Z' }),
  ].join('\n') + '\n');
  fs.mkdirSync(path.join(dir, 'summons'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'summons', 's-cs-1.json'), JSON.stringify({
    id: 's-cs-1', agent: 'claude', date: '2026-12-28T00:00:00Z', prompt: 'Why measure twice?',
    anchor: { textId: 't-coastal-survey-1', block: 't-coastal-survey-1:1', quote: 'mark cut into stone' },
    response: ['Because tidal drift shifts the lead line between soundings.'],
    turns: [
      { id: 't1', by: 'you', text: 'Why measure twice?', date: '2026-12-28T00:00:00Z', status: 'done' },
      { id: 't2', by: 'claude', text: 'Because tidal drift shifts the lead line between soundings.', date: '2026-12-28T00:00:00Z', status: 'done' },
    ],
  }));
  if (extraBooks > 0) seedExtraBooks(dir, extraBooks);

  const srv = await startRealServer({ archiveDir: dir, keepArchive: true, ...(env ? { env } : {}) });
  const missing = await filled.sent(dir, { base: srv.baseUrl, headers: srv.headers });
  if (missing.length) throw new Error(`fixture send errors: ${missing.join('; ')}`);

  const epubLong = createSampleEpub({
    title: MULTILINGUAL.longEn,
    author: `Clara Fenwick & ${MULTILINGUAL.german}`,
    year: '1894',
    chapters: [
      { title: MULTILINGUAL.longEn, body: ['Every coast begins with a mark cut into stone above the highest tide.', MULTILINGUAL.german + ' stood in the harbour ledger.'] },
      { title: MULTILINGUAL.arabic, body: [MULTILINGUAL.arabic, MULTILINGUAL.chinese, MULTILINGUAL.devanagari] },
    ],
  });
  const imported = await importEpubApi(srv.baseUrl, epubLong, 'long-soundings.epub');

  return {
    dir,
    srv,
    longWorkId: imported.work.id,
    longTextId: imported.texts[0],
    surveyTextId: 't-coastal-survey-1',
    waldenTextId: 't-walden-and-on-the-duty-of-civil-disobedience-3',
    msId: 'ms-the-pond-in-winter',
  };
}

async function settle(page, waitMs = 40) {
  await page.evaluate(async (ms) => {
    await document.fonts.ready;
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    if (ms > 0) {
      await new Promise((done) => {
        let last = performance.now();
        const start = last;
        const limit = Math.max(300, ms * 4);
        const obs = new MutationObserver(() => { last = performance.now(); });
        obs.observe(document.body, { subtree: true, childList: true, attributes: true });
        (function check() {
          const now = performance.now();
          if (now - last >= ms || now - start >= limit) { obs.disconnect(); done(); }
          else setTimeout(check, 20);
        })();
      });
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    }
  }, waitMs);
}

/** In-page DOM auditor for cut words (clipped-text), overlapping words (text-overlap + Reader margins),
    and (when opts.wholeScreen is set) covered/offscreen clickables and sideways scrolling. */
export async function auditPage(page, opts = {}) {
  return page.evaluate((opts) => {
    const faults = [];
    const seen = new Set();
    const describe = (el) => {
      if (!el || el.nodeType !== 1) return '?';
      const id = el.id ? '#' + el.id : '';
      const cls = typeof el.className === 'string'
        ? el.className.trim().split(/\s+/).filter(Boolean).slice(0, 3).map((c) => '.' + c).join('')
        : '';
      return `${el.tagName.toLowerCase()}${id}${cls}`;
    };
    const add = (kind, el, detail, text = '') => {
      const sel = describe(el);
      const key = `${kind}|${sel}|${detail.slice(0, 40)}`;
      if (seen.has(key)) return;
      seen.add(key);
      faults.push({ kind, selector: sel, detail, text: String(text || '').trim().slice(0, 60) });
    };

    const isSkipped = (el) => {
      if (!el || el.nodeType !== 1) return true;
      if (el.closest('[aria-hidden="true"], [inert], .sr-only, .sr, #skip, #say, #graph-host, #ornament, svg, template, script, style, noscript')) return true;
      if (!el.checkVisibility || !el.checkVisibility({ visibilityProperty: true, opacityProperty: true })) return true;
      for (let cur = el; cur && cur.nodeType === 1 && cur !== document.body; cur = cur.parentElement) {
        const cs = getComputedStyle(cur);
        if (cs.clipPath === 'inset(50%)') return true;
        const r = cur.getBoundingClientRect();
        if (r.width <= 1.5 && r.height <= 1.5 && /hidden|clip/.test(cs.overflow)) return true;
      }
      return false;
    };

    const activeModal = (() => {
      const openDialog = document.querySelector('dialog[open]');
      if (openDialog && openDialog.checkVisibility()) return openDialog;
      const finder = document.querySelector('#finder:not([hidden])');
      if (finder && finder.checkVisibility()) return finder;
      return null;
    })();
    const activePopup = [...document.querySelectorAll('.menu:not([hidden]), .sh-works-menu:not([hidden]), .tb-switcher-menu:not([hidden]), [popover]:popover-open, #toast:not([hidden]), .dl-dock, section.dlg, #hand:not([hidden]), .desk-panel:not([hidden]), .desk-beside:not([hidden]), .type-line:not([hidden])')]
      .filter((el) => el.checkVisibility());
    const textLayers = [...activePopup];
    const overHead = document.documentElement.getAttribute('data-rail') === 'over' && document.getElementById('head');
    if (overHead && overHead.checkVisibility({ visibilityProperty: true, opacityProperty: true }) && overHead.getBoundingClientRect().right > 2) {
      textLayers.push(overHead);
    }
    const inScope = (el) => !activeModal || activeModal.contains(el);
    const vw = window.innerWidth;
    const vh = window.innerHeight;

    const clipBoxOf = (el, includeSelf = false) => {
      let left = 0, top = 0, right = vw, bottom = vh;
      for (let cur = includeSelf ? el : el.parentElement; cur && cur.nodeType === 1; cur = cur.parentElement) {
        const cs = getComputedStyle(cur);
        if (/hidden|clip|auto|scroll/.test(cs.overflowX)) {
          const r = cur.getBoundingClientRect();
          left = Math.max(left, r.left);
          right = Math.min(right, r.right);
        }
        if (/hidden|clip|auto|scroll/.test(cs.overflowY)) {
          const r = cur.getBoundingClientRect();
          top = Math.max(top, r.top);
          bottom = Math.min(bottom, r.bottom);
        }
      }
      return { left, top, right, bottom };
    };

    const hasValidEllipsisOrFade = (el) => {
      for (let cur = el, d = 0; cur && cur.nodeType === 1 && d < 4; cur = cur.parentElement, d++) {
        const cs = getComputedStyle(cur);
        if ((cs.maskImage && cs.maskImage !== 'none') || (cs.webkitMaskImage && cs.webkitMaskImage !== 'none')) return true;
        if (cs.textOverflow === 'ellipsis' && /hidden|clip/.test(cs.overflowX) && !/flex|grid/.test(cs.display)) return true;
      }
      return false;
    };
    const isLineClamped = (cs) => cs.webkitLineClamp && cs.webkitLineClamp !== 'none' && Number(cs.webkitLineClamp) > 0;

    // 1. Element-level clipped text check
    for (const el of document.querySelectorAll('body *')) {
      if (isSkipped(el) || !inScope(el)) continue;
      if (el.matches('input, textarea, select, [contenteditable="true"], .cm-content, .cm-editor, .cm-scroller')) continue;
      const hasDirectText = [...el.childNodes].some((n) => n.nodeType === 3 && n.data.trim().length > 0);
      if (!hasDirectText) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 1 || r.height < 1 || r.bottom <= 0 || r.top >= vh) continue;
      const cs = getComputedStyle(el);
      if (cs.writingMode !== 'horizontal-tb') continue;
      const clipsX = /hidden|clip/.test(cs.overflowX);
      const clipsY = /hidden|clip/.test(cs.overflowY);
      const brokenFlexEllipsis = cs.textOverflow === 'ellipsis' && /flex|grid/.test(cs.display);
      if (clipsX && el.scrollWidth > el.clientWidth + 2) {
        if (brokenFlexEllipsis) {
          add('clipped-text', el, `text-overflow:ellipsis on ${cs.display} does not ellipsize (${el.scrollWidth} > ${el.clientWidth})`, el.textContent);
        } else if (!hasValidEllipsisOrFade(el)) {
          add('clipped-text', el, `horizontal clip without ellipsis (${el.scrollWidth} > ${el.clientWidth})`, el.textContent);
        }
      }
      if (clipsY && el.scrollHeight > el.clientHeight + 4 && !isLineClamped(cs) && !hasValidEllipsisOrFade(el)) {
        add('clipped-text', el, `vertical clip (${el.scrollHeight} > ${el.clientHeight})`, el.textContent);
      }
    }

    // 2. Text-node range clipping and overlap check
    const textRuns = [];
    const range = document.createRange();
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let node; (node = walker.nextNode());) {
      const txt = node.data;
      if (!txt || !txt.trim()) continue;
      const el = node.parentElement;
      if (!el || isSkipped(el) || !inScope(el)) continue;
      if (el.closest('input, textarea, select, .cm-content, code, pre')) continue;
      if (getComputedStyle(el).writingMode !== 'horizontal-tb') continue;
      const clip = clipBoxOf(el);
      range.selectNodeContents(node);
      const rect = range.getBoundingClientRect();
      if (rect.width < 1 || rect.height < 1 || rect.bottom < 0 || rect.top > vh || rect.right < 0 || rect.left > vw) continue;

      if ((rect.left < clip.left - 2 || rect.right > clip.right + 2) && !hasValidEllipsisOrFade(el) && !el.closest('.book.turned .column') && !el.closest('.shelf')) {
        let scrollsX = false;
        for (let cur = el.parentElement; cur && cur.nodeType === 1; cur = cur.parentElement) {
          const pcs = getComputedStyle(cur);
          if (/auto|scroll/.test(pcs.overflowX) && cur.scrollWidth > cur.clientWidth + 1) { scrollsX = true; break; }
        }
        if (!scrollsX) {
          add('clipped-text', el, `text extends outside bounds (${Math.round(rect.left)}..${Math.round(rect.right)} vs ${Math.round(clip.left)}..${Math.round(clip.right)})`, txt);
        }
      }
      if (opts.wholeScreen && !hasValidEllipsisOrFade(el) && !isLineClamped(getComputedStyle(el)) && !el.closest('.book.turned .column, .shelf')) {
        let hardClipY = null;
        for (let cur = el.parentElement; cur && cur.nodeType === 1; cur = cur.parentElement) {
          const pcs = getComputedStyle(cur);
          if (/auto|scroll/.test(pcs.overflowY)) break;
          if (/hidden|clip/.test(pcs.overflowY)) {
            if (isLineClamped(pcs)) { hardClipY = null; break; }
            const cr = cur.getBoundingClientRect();
            hardClipY = hardClipY
              ? { top: Math.max(hardClipY.top, cr.top), bottom: Math.min(hardClipY.bottom, cr.bottom) }
              : { top: cr.top, bottom: cr.bottom };
          }
        }
        if (hardClipY && (rect.bottom > hardClipY.bottom + 3 || rect.top < hardClipY.top - 3)) {
          add('clipped-text', el, `text vertically clipped by ancestor (${Math.round(rect.top)}..${Math.round(rect.bottom)} vs ${Math.round(hardClipY.top)}..${Math.round(hardClipY.bottom)})`, txt);
        }
      }

      const selfClip = clipBoxOf(el, true);
      const layer = textLayers.findIndex((p) => p.contains(el));
      for (const cr of range.getClientRects()) {
        if (cr.width < 2 || cr.height < 2) continue;
        const l = Math.max(cr.left, selfClip.left);
        const t = Math.max(cr.top, selfClip.top);
        const ri = Math.min(cr.right, selfClip.right);
        const b = Math.min(cr.bottom, selfClip.bottom);
        if (ri - l < 2 || b - t < 2) continue;
        textRuns.push({ el, l, t, r: ri, b, h: b - t, layer, txt: txt.trim().slice(0, 30) });
      }
    }

    textRuns.sort((a, b) => a.t - b.t || a.l - b.l);
    for (let i = 0; i < textRuns.length; i++) {
      const a = textRuns[i];
      for (let j = i + 1; j < textRuns.length; j++) {
        const b = textRuns[j];
        if (b.t >= a.b - 2) break;
        if (a.layer !== b.layer) continue;
        if (a.el === b.el || a.el.contains(b.el) || b.el.contains(a.el)) continue;
        const interW = Math.min(a.r, b.r) - Math.max(a.l, b.l);
        const interH = Math.min(a.b, b.b) - Math.max(a.t, b.t);
        if (interW > 3 && interH > Math.min(a.h, b.h) * 0.38) {
          add('text-overlap', a.el, `"${a.txt}" overlaps ${describe(b.el)} "${b.txt}" (${Math.round(interW)}x${Math.round(interH)}px)`, a.txt);
          break;
        }
      }
    }

    // 3. Reader margin collision check (notes, footnotes, answers, printed page numbers, paragraph numbers, tethers)
    const book = document.querySelector('.book');
    if (book && inScope(book)) {
      const body = book.querySelector('.reading-body');
      const col = book.querySelector('.column');
      if (body && col) {
        const br = body.getBoundingClientRect();
        const cr = col.getBoundingClientRect();
        const turned = book.classList.contains('turned');
        const mBoxes = [];
        const takeM = (kind, el) => {
          if (!el || !el.checkVisibility?.({ visibilityProperty: true, opacityProperty: true })) return;
          const r = el.getBoundingClientRect();
          if (r.width < 1 || r.height < 1) return;
          if (turned && (r.bottom < cr.top - 40 || r.top > cr.bottom + 40)) return;
          mBoxes.push({ kind, el, text: (el.textContent || '').trim().slice(0, 28), l: r.left, r: r.right, t: r.top, b: r.bottom });
        };
        for (const el of book.querySelectorAll('.margin.left > *:not([hidden]), .margin.right > *:not([hidden])')) {
          takeM(el.closest('.margin.left') ? 'left-margin' : 'right-margin', el);
        }
        const leafBoxes = [];
        if (!turned) {
          for (const el of book.querySelectorAll('.leaf-no')) {
            if (getComputedStyle(el).position !== 'absolute') continue;
            const r = el.getBoundingClientRect();
            if (r.width < 1 || r.height < 1) continue;
            leafBoxes.push({ el, text: el.textContent.trim(), l: r.left, r: r.right, t: r.top, b: r.bottom });
            takeM('leaf-no', el);
          }
        }
        if (book.classList.contains('numbered')) {
          const pns = turned && book.querySelector('.beyond') ? book.querySelectorAll('.beyond .pn') : book.querySelectorAll('.pn');
          for (const el of pns) takeM('pn', el);
        }
        for (const el of book.querySelectorAll('.tethers text')) takeM('tether-no', el);
        for (let i = 0; i < mBoxes.length; i++) {
          for (let j = i + 1; j < mBoxes.length; j++) {
            const a = mBoxes[i], b = mBoxes[j];
            const iw = Math.min(a.r, b.r) - Math.max(a.l, b.l);
            const ih = Math.min(a.b, b.b) - Math.max(a.t, b.t);
            if (iw > 1 && ih > 1) {
              add('text-overlap', a.el, `margin ${a.kind} "${a.text}" overlaps ${b.kind} "${b.text}" (${Math.round(iw)}x${Math.round(ih)}px)`, a.text);
            }
          }
        }
        if (leafBoxes.length) {
          for (const pathEl of book.querySelectorAll('.tethers path.tether')) {
            const len = pathEl.getTotalLength();
            for (let s = 0; s <= 12; s++) {
              const pt = pathEl.getPointAtLength((len * s) / 12);
              const x = br.left + pt.x, y = br.top + pt.y;
              for (const lb of leafBoxes) {
                if (x > lb.l + 1 && x < lb.r - 1 && y > lb.t + 1 && y < lb.b - 1) {
                  add('text-overlap', lb.el, `tether crosses ${lb.text} at (${Math.round(x)},${Math.round(y)})`, lb.text);
                  s = 13;
                  break;
                }
              }
            }
          }
        }
      }
    }

    // 4. Clickable elements covered or extending outside the window (opt-in via opts.wholeScreen)
    if (opts.wholeScreen) {
      const CLICKABLE_SEL = 'a[href], button, input:not([type="hidden"]), select, textarea, summary, [role="button"], [role="link"], [role="tab"], [tabindex="0"]';
      const FIXED_ANCESTOR = 'dialog[open], #head, #finder, .read-foot, .at-leaf, .dl-dock, section.dlg, .desk-panel, .page-panel, .selbar, .type-line, .goto-line';
      const modalLayers = [...activePopup, ...(activeModal ? [activeModal] : [])];
      const inTopLayer = (el) => {
        if (!modalLayers.length) return true;
        return modalLayers.some((m) => m.contains(el));
      };
      for (const el of document.querySelectorAll(CLICKABLE_SEL)) {
        if (isSkipped(el) || !inScope(el)) continue;
        if (el.disabled || el.getAttribute('aria-disabled') === 'true') continue;
        if (el.id === 'rail-edge' || el.id === 'rail-resize') continue; // intentional edge hit strips
        const cs = getComputedStyle(el);
        if (cs.pointerEvents === 'none') continue;
        const r = el.getBoundingClientRect();
        if (r.width < 2 || r.height < 2) continue;
        // Skip items scrolled completely off-screen inside a vertical scroll container or clipped out by a scroll ancestor.
        if (r.bottom <= 0 || r.top >= vh) continue;
        const clip = clipBoxOf(el);
        if (r.top >= clip.bottom - 1 || r.bottom <= clip.top + 1 || r.left >= clip.right - 1 || r.right <= clip.left + 1) continue;
        // Check if inside a vertical scroll container (overflow-y: auto|scroll) so partially scrolled rows at its clip edge aren't flagged as window-cut.
        let inVScroll = false;
        for (let cur = el.parentElement; cur && cur.nodeType === 1; cur = cur.parentElement) {
          const pcs = getComputedStyle(cur);
          if (/auto|scroll/.test(pcs.overflowY) && cur.scrollHeight > cur.clientHeight + 2) { inVScroll = true; break; }
        }
        // Check horizontal outside-window cut (never allowed for visible interactive elements, except horizontal shelf/column strips).
        if (!el.closest('.book.turned .column')) {
          if (r.left < -2 || r.right > vw + 2) {
            add('clickable-outside', el, `clickable extends horizontally outside window (${Math.round(r.left)}..${Math.round(r.right)} vs 0..${vw})`, el.textContent || el.getAttribute('aria-label') || '');
          }
          // For fixed chrome/dialogs/sheets/turned pages (outside vertical scroll lists), also never clipped vertically outside window.
          const isFixedOrTurned = !inVScroll && Boolean(el.closest(FIXED_ANCESTOR) || (book?.classList.contains('turned') && book.contains(el)));
          if (isFixedOrTurned && (r.top < -2 || r.bottom > vh + 2)) {
            add('clickable-outside', el, `clickable extends vertically outside window (${Math.round(r.top)}..${Math.round(r.bottom)} vs 0..${vh})`, el.textContent || el.getAttribute('aria-label') || '');
          }
        }
        // Check if clickable center (inside its visible clipped rect) is covered by an unrelated element.
        if (!inTopLayer(el)) continue;
        const vl = Math.max(r.left, clip.left, 0);
        const vt = Math.max(r.top, clip.top, 0);
        const vr = Math.min(r.right, clip.right, vw);
        const vb = Math.min(r.bottom, clip.bottom, vh);
        if (vr - vl < 6 || vb - vt < 6) continue;
        const cx = (vl + vr) / 2;
        const cy = (vt + vb) / 2;
        if (cx < 1 || cx > vw - 1 || cy < 1 || cy > vh - 1) continue;
        const hit = document.elementFromPoint(cx, cy);
        if (hit && hit !== el && !el.contains(hit) && !hit.contains(el)) {
          // Ignore if covered by an open popup/modal that intentionally overlays background.
          if (modalLayers.some((m) => m.contains(hit)) && !modalLayers.some((m) => m.contains(el))) continue;
          // Ignore if hit is a sibling label associated with this input.
          if (hit.tagName === 'LABEL' && hit.control === el) continue;
          // While the left bar floats over the page (overlay mode or temporary hover peek), it intentionally overlays
          // the left edge (including .read-foot, which stays still at 0px shift during a peek); docked bars still cannot cover clickables.
          const isOverlayBar = Boolean(hit.closest('#head') && (
            document.documentElement.getAttribute('data-rail') === 'over'
            || document.documentElement.getAttribute('data-rail-peek') === 'true'
          ));
          if (isOverlayBar) continue;
          add('clickable-covered', el, `covered at (${Math.round(cx)},${Math.round(cy)}) by ${describe(hit)}`, el.textContent || el.getAttribute('aria-label') || '');
        }
      }

      // 5. Horizontal scroll check (page should not scroll sideways)
      const docOverflow = Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - vw;
      if (docOverflow > 2) {
        add('horizontal-scroll', document.documentElement, `document scrolls sideways (${Math.max(document.documentElement.scrollWidth, document.body.scrollWidth)} > ${vw})`, '');
      }
      for (const container of document.querySelectorAll('body *')) {
        if (isSkipped(container) || !inScope(container)) continue;
        if (container.matches('.book.turned .column, pre, code, table, .cm-scroller, .cm-editor, input, textarea, select')) continue;
        const cs = getComputedStyle(container);
        if (!/auto|scroll/.test(cs.overflowX)) continue;
        if (container.scrollWidth > container.clientWidth + 3) {
          add('horizontal-scroll', container, `scrolls sideways (${container.scrollWidth} > ${container.clientWidth})`, '');
        }
      }
    }

    return faults;
  }, opts);
}

/** Run the layout audit for one theme across all pages, day and night, at 1024, 1280, and 1920. */
export async function runThemeAudit(theme, lightsOverride = null) {
  const runner = createRunner();
  const [fixture, browser] = await Promise.all([buildAuditArchive(), launchBrowser()]);
  const { dir, srv, longWorkId, longTextId, surveyTextId, waldenTextId, msId } = fixture;
  const pageErrors = [];

  try {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
    await authenticateContext(ctx, srv);
    const page = await ctx.newPage();
    page.setDefaultTimeout(20000);
    page.on('pageerror', (e) => pageErrors.push(e.message));

    const lights = Array.isArray(lightsOverride) && lightsOverride.length
      ? lightsOverride
      : (['proof', 'legenda'].includes(theme) ? ['night', 'day'] : ['day', 'night']);
    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=${theme}&light=${lights[0]}#library`, { timeout: 45000 });
    await page.waitForSelector('.page.library');
    await settle(page);

    const setLight = async (light) => {
      await page.evaluate(async ([th, li]) => {
        const { setTheme, setLight: applyLight } = await import('/ui/js/themes.js');
        if (document.documentElement.dataset.theme !== th) setTheme(th, { transient: true });
        applyLight(li, { transient: true });
      }, [theme, light]);
      await page.waitForFunction(([th, li]) => document.documentElement.dataset.theme === th && document.documentElement.dataset.light === li, [theme, light]);
    };

    const go = async (hash, readySel) => {
      await page.evaluate(async (to) => { (await import('/ui/js/router.js')).go(to); }, hash);
      if (readySel) await page.waitForSelector(readySel, { timeout: 12000 });
      await settle(page);
    };

    const sweepPlace = async (placeName) => {
      const localFaults = [];
      for (const light of lights) {
        await setLight(light);
        for (const vp of VIEWPORTS) {
          await page.setViewportSize({ width: vp.width, height: vp.height });
          await settle(page);
          for (const f of await auditPage(page)) {
            if (isAllowed(f, placeName)) continue;
            localFaults.push({ theme, light, viewport: vp.id, place: placeName, ...f });
          }
        }
      }
      await page.setViewportSize({ width: 1280, height: 800 });
      return localFaults;
    };

    const fmt = (faults) => faults.slice(0, 20).map((f) =>
      `[${f.theme}/${f.light}/${f.viewport}] ${f.place} | ${f.kind} | ${f.selector} | ${f.detail}`
    ).join('\n');

    const runGroup = (name, fn) => runner.check(`${theme}: ${name}`, async () => {
      const found = await fn();
      if (found.length) throw new Error(`${found.length} layout fault(s):\n${fmt(found)}`);
    });

    await runGroup('Library and Book details', async () => {
      const found = [];
      found.push(...await sweepPlace('library'));
      await go(`#library/${longWorkId}/details`, '.page.book-sheet, .page.library');
      found.push(...await sweepPlace('book-details'));
      return found;
    });

    await runGroup('Reader (scrolled, turned, multilingual, dense margins)', async () => {
      const found = [];
      await fetch(`${srv.baseUrl}/api/state`, {
        method: 'PUT',
        headers: { ...srv.headers, 'content-type': 'application/json' },
        body: JSON.stringify({ key: 'type', value: { size: 20, leading: 1.56, chars: 66, turned: false } }),
      });
      await go(`#reader/${waldenTextId}`, '.page.reader .blk');
      found.push(...await sweepPlace('reader-scrolled'));

      const pagesBtn = page.locator('.read-foot button', { hasText: /^Pages$/ });
      if (await pagesBtn.count()) {
        await pagesBtn.first().click();
        await settle(page, 140);
        found.push(...await sweepPlace('reader-turned'));
        await page.evaluate(() => { window.AX?.state?.page?.flow?.setType?.({ turned: false }); });
        await fetch(`${srv.baseUrl}/api/state`, {
          method: 'PUT',
          headers: { ...srv.headers, 'content-type': 'application/json' },
          body: JSON.stringify({ key: 'type', value: { size: 20, leading: 1.56, chars: 66, turned: false } }),
        });
        await page.evaluate(() => { window.AX?.store?.set?.('type', { size: 20, leading: 1.56, chars: 66, turned: false }); });
        await settle(page, 80);
      }

      await go(`#reader/${longTextId}`, '.page.reader .blk');
      found.push(...await sweepPlace('reader-multilingual'));

      await go(`#reader/${surveyTextId}`, '.book .blk');
      await page.locator('.book .note .nt').first().focus().catch(() => {});
      found.push(...await sweepPlace('reader-margins'));
      return found;
    });

    await runGroup('Studio Home, editor, and drawers', async () => {
      const found = [];
      await fetch(`${srv.baseUrl}/api/state`, {
        method: 'PUT',
        headers: { ...srv.headers, 'content-type': 'application/json' },
        body: JSON.stringify({ key: `place.${msId}`, value: { n: 1 } }),
      });
      await go(`#studio/${msId}/home`, '.page.studio.studio-home .sh-chapter, .page.studio-front .sf-sheet');
      found.push(...await sweepPlace('studio-home'));

      await go(`#studio/${msId}/01`, '.writing-page .cm-content');
      found.push(...await sweepPlace('studio-editor'));

      for (const [placeKey, btnText, sel] of [
        ['studio-contents', 'Contents', '.desk-panel:not([hidden])'],
        ['studio-notes', 'Notes', '.beside-book'],
      ]) {
        const btn = page.locator('.read-foot button', { hasText: new RegExp(`^${btnText}$`) });
        if (await btn.count()) {
          await btn.first().click();
          await page.waitForSelector(sel, { timeout: 5000 }).catch(() => {});
          await settle(page, 100);
          found.push(...await sweepPlace(placeKey));
          await page.keyboard.press('Escape');
          const shutBtn = page.locator('.beside-shut:visible');
          if (await shutBtn.count()) await shutBtn.first().click().catch(() => {});
          await settle(page, 60);
        }
      }
      return found;
    });

    await runGroup('Notes, Graph, Export, Your reading, Settings, Search, Ask, Onboarding', async () => {
      const found = [];
      await go('#human-memory', '.page.days, .nts');
      found.push(...await sweepPlace('notes-daybook'));

      await go('#human-memory/f/Reading', '.nts');
      found.push(...await sweepPlace('notes-folder'));

      await go('#human-memory/n/Reading%2FClassical%20Dialogues.md', '.nt-leaf');
      found.push(...await sweepPlace('notes-note'));

      await go('#graph', '.page.graph');
      await settle(page, 180);
      found.push(...await sweepPlace('graph'));

      await go(`#export/${msId}`, '.page');
      found.push(...await sweepPlace('export'));

      await go('#your-reading', '.yr-page');
      found.push(...await sweepPlace('your-reading'));

      for (const part of ['look', 'agents', 'archive', 'about', 'keys']) {
        await go(`#settings/${part}`, '.set-part');
        found.push(...await sweepPlace(`settings-${part}`));
      }

      await go('#library', '.page.library');
      await page.click('#to-search');
      await page.waitForSelector('#finder:not([hidden]) input');
      await page.fill('#finder input', 'Soundings');
      await page.waitForSelector('#finder:not([hidden]) .fi-hit, #finder:not([hidden]) .fi-empty', { timeout: 5000 });
      await settle(page);
      found.push(...await sweepPlace('search'));
      await page.keyboard.press('Escape');

      await page.click('#ask');
      await page.waitForSelector('.dl-dock:not([hidden]), section.dlg:not([hidden]), .summon.composer:not([hidden])', { timeout: 5000 });
      await settle(page);
      found.push(...await sweepPlace('ask'));
      await page.keyboard.press('Escape');

      await go('#library/classics', '.page.library');
      await settle(page);
      found.push(...await sweepPlace('onboarding-library'));

      await go('#pharos?from=settings', '.page');
      await settle(page);
      found.push(...await sweepPlace('onboarding-pharos'));
      return found;
    });

    await runner.check(`${theme}: no uncaught page errors`, () => {
      if (pageErrors.length) throw new Error([...new Set(pageErrors)].slice(0, 5).join(' | '));
    });

    await ctx.close();
  } finally {
    await browser.close();
    await srv.stop(false);
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  }
  return runner.finish() || pageErrors.length ? 1 : 0;
}

export const WHOLE_VIEWPORTS = [
  { id: '1280', width: 1280, height: 800 },
  { id: '1440', width: 1440, height: 900 },
  { id: '1920', width: 1920, height: 1080 },
];

const EXTRA_TITLES = [
  'The Tide Tables of North Berwick', 'Letters from an Orchard', 'A Short History of Salt Pans',
  'On the Sounding Lead', 'Winter Harbour Ledger', 'Notes on Coastal Lichens',
  'The Glassblower’s Notebook', 'Harbour Lights and Beacons', 'Chronicles of the Low Fen',
  'The Timber Yard Inventory', 'A Treatise on Sea Fog', 'Mooring Stones of the Firth',
  'Almanac of Quiet Rivers', 'The Cartographer’s Apprentice', 'Sketches of the Outer Mole',
  'On Dry-Stone Walls', 'The Ferryman’s Calendar', 'Reed Beds in November',
  'A Grammar of Tidal Streams', 'The Bell-Founder’s Register', 'Notes from the Boatyard',
  'On the Repair of Sails', 'Estuary Birds in Winter', 'The Limestone Quarry',
  'Journals of the Northern Shoal', 'A Primer of Barometers', 'The Chalk Cliffs Survey',
  'Letters to a Young Naturalist', 'The Harbourmaster’s Daybook', 'On Slate Roofs and Rain',
  'The Millstream Account', 'A Catalogue of Sea Shells', 'Bridges of the Upper Reach',
  'The Rope-Walk Manual', 'Notes on Peat and Heather', 'A Guide to Lighthouse Optics',
  'The Salt Marsh Flora', 'Observations on Driftwood', 'The Weaver’s Pattern Book',
  'Records of the Coastal Watch', 'A Field Book of Clouds', 'The Old Pier Foundations',
  'Songs of the Herring Fleet', 'On Ash and Oak Joinery', 'The Lighthouse Keeper’s Log',
  'Charts of the Western Sound', 'The Stone Stair Anthology', 'A Study of Harbour Currents',
  'The Anchor Smith’s Ledger', 'Winter Passages Through the Sound',
];
const EXTRA_COLORS = ['#6b3e2e', '#2f4858', '#4a5d4e', '#7c5c38', '#3c3b5c', '#5e3c4c', '#3e5c5a', '#6e583f'];

/** Ensures at least `targetCount` real books exist in `dir/books` before server start. */
function seedExtraBooks(dir, targetCount = 60) {
  const booksDir = path.join(dir, 'books');
  fs.mkdirSync(booksDir, { recursive: true });
  const existing = fs.readdirSync(booksDir).filter((d) => fs.existsSync(path.join(booksDir, d, 'meta.json')));
  const need = Math.max(0, targetCount - existing.length);
  for (let i = 0; i < need; i++) {
    const id = `w-shelf-${String(i + 1).padStart(2, '0')}`;
    const bDir = path.join(booksDir, id);
    const tDir = path.join(bDir, 'text');
    fs.mkdirSync(tDir, { recursive: true });
    const title = EXTRA_TITLES[i % EXTRA_TITLES.length];
    const textId = `t-shelf-${String(i + 1).padStart(2, '0')}-1`;
    fs.writeFileSync(path.join(bDir, 'meta.json'), JSON.stringify({
      id,
      title,
      short: title,
      author: `Author ${i + 1}`,
      year: 1850 + (i * 3) % 150,
      language: 'en',
      spineColor: EXTRA_COLORS[i % EXTRA_COLORS.length],
      heightMm: 185 + (i * 11) % 60,
      spineMm: 14 + (i * 5) % 28,
      state: i % 5 === 0 ? 'reading' : i % 7 === 0 ? 'read' : 'unread',
      textIds: [textId],
      toc: [{ textId, label: 'Chapter 1', chars: 420 }],
    }));
    fs.writeFileSync(path.join(tDir, '001.json'), JSON.stringify({
      id: textId,
      workId: id,
      n: 1,
      title: 'Chapter 1',
      form: 'prose',
      footnotes: [],
      blocks: [{ id: `${textId}:1`, n: 1, kind: 'p', text: 'The harbour bell rang twice as the tide turned across the outer shoal.' }],
    }));
  }
}

async function setLeftBar(page, wantOpen) {
  const state = () => page.evaluate(() => {
    const h = document.documentElement;
    return {
      folded: h.getAttribute('data-rail-folded') === 'true',
      peek: h.getAttribute('data-rail-peek') === 'true',
      over: h.getAttribute('data-rail') === 'over',
    };
  });
  let st = await state();
  const isShown = !st.folded || st.peek;
  if (isShown === wantOpen) return;
  if (wantOpen) {
    const edge = page.locator('#rail-edge');
    if (await edge.isVisible().catch(() => false)) {
      await edge.click({ force: true });
    } else {
      await page.keyboard.press('Control+Backslash');
    }
  } else {
    const fold = page.locator('#rail-fold');
    if (await fold.isVisible().catch(() => false)) {
      await fold.click({ force: true });
    } else {
      await page.keyboard.press('Control+Backslash');
    }
  }
  await page.waitForFunction((open) => {
    const h = document.documentElement;
    const shown = h.getAttribute('data-rail-folded') !== 'true' || h.getAttribute('data-rail-peek') === 'true';
    return shown === open;
  }, wantOpen, { timeout: 2500 }).catch(() => {});
  await settle(page);
}

/**
 * Whole-screen audit for one theme+light across 1280x800, 1440x900, 1920x1080 with left bar open & folded.
 *   part: 'a' (Library 1/12/60, Reader scrolled & facing, Studio dashboard & chapter)
 *       | 'b' (Notes page & folder, Your reading, Graph, Settings, Search sheet, Ask open)
 *       | 'all'
 */
export async function runWholeScreenAudit(theme, light, { part = 'all', reportOnly = process.env.CROP_WHOLE_REPORT === '1' } = {}) {
  const runner = createRunner();
  const [fixture, browser] = await Promise.all([
    buildAuditArchive({ extraBooks: 60, env: { ...process.env, ALEXANDRIA_AGENTS: 'none' } }),
    launchBrowser(),
  ]);
  const { dir, srv, longWorkId, surveyTextId, waldenTextId, msId } = fixture;
  const pageErrors = [];
  const allFaults = [];

  try {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
    await authenticateContext(ctx, srv);
    const page = await ctx.newPage();
    page.setDefaultTimeout(15000);
    page.on('pageerror', (e) => pageErrors.push(e.message));
    // Supply a stand-in agent list so Ask opens its full composer rather than the unconfigured notice.
    await page.route('**/api/agents', (route) => route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        agents: [{
          id: 'claude',
          installed: true,
          signedIn: true,
          version: '2.1.4',
          today: { questions: 4, large: 1, label: '4 questions, 1 of them large' },
          models: [{ id: 'sonnet', label: 'Sonnet' }, { id: 'opus', label: 'Opus' }],
        }],
        default: 'claude',
      }),
    }));

    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&nav=left&theme=${theme}&light=${light}#library`, { timeout: 45000 });
    await page.waitForSelector('.page.library');
    await settle(page, 80);

    // Snapshot the full 60+ works array so Library can switch cleanly between 1, 12, and 60 real books.
    await page.evaluate(() => {
      window.__ALL_WORKS__ = [...window.ALEXANDRIA.works];
      window.__ALL_BY_ID__ = new Map(window.ALEXANDRIA.works.map((w) => [w.id, w]));
    });

    const setBookCount = async (count) => {
      await page.evaluate(async (n) => {
        const all = window.__ALL_WORKS__;
        const books = all.filter((w) => !w.id.startsWith('ms-')).slice(0, n);
        const mss = n >= 12 ? all.filter((w) => w.id.startsWith('ms-')) : [];
        window.ALEXANDRIA.works.splice(0, window.ALEXANDRIA.works.length, ...books, ...mss);
        const { go } = await import('/ui/js/router.js');
        go('#library');
      }, count);
      await page.waitForSelector('.page.library');
      await settle(page, 80);
    };

    const restoreBooks = async () => {
      await page.evaluate(() => {
        if (window.__ALL_WORKS__) {
          window.ALEXANDRIA.works.splice(0, window.ALEXANDRIA.works.length, ...window.__ALL_WORKS__);
        }
      });
    };

    const go = async (hash, readySel) => {
      await page.evaluate(async (to) => { (await import('/ui/js/router.js')).go(to); }, hash);
      if (readySel) await page.waitForSelector(readySel, { timeout: 12000 });
      await settle(page);
    };

    const sweep = async (placeName, { barStates = [false, true] } = {}) => {
      const local = [];
      for (const vp of WHOLE_VIEWPORTS) {
        await page.setViewportSize({ width: vp.width, height: vp.height });
        await settle(page);
        for (const barOpen of barStates) {
          await setLeftBar(page, barOpen);
          const barLabel = barOpen ? 'bar-open' : 'bar-folded';
          for (const f of await auditPage(page, { wholeScreen: true })) {
            if (isAllowed(f, placeName)) continue;
            const entry = { theme, light, viewport: vp.id, bar: barLabel, place: placeName, ...f };
            local.push(entry);
            allFaults.push(entry);
          }
        }
      }
      await setLeftBar(page, false);
      return local;
    };

    const fmt = (faults) => faults.slice(0, 25).map((f) =>
      `[${f.theme}/${f.light}/${f.viewport}/${f.bar}] ${f.place} | ${f.kind} | ${f.selector} | ${f.detail}`
    ).join('\n');

    const runGroup = (name, fn) => runner.check(`${theme}/${light}: ${name}`, async () => {
      const found = await fn();
      if (!reportOnly && found.length) throw new Error(`${found.length} layout fault(s):\n${fmt(found)}`);
    });

    if (part === 'a' || part === 'lib' || part === 'all') {
      await runGroup('Library (1, 12, and 60 books)', async () => {
        const found = [];
        for (const n of [1, 12, 60]) {
          await setBookCount(n);
          found.push(...await sweep(`library-${n}`));
        }
        await restoreBooks();
        return found;
      });
    }

    if (part === 'a' || part === 'rs' || part === 'all') {
      await runGroup('Reader (scrolling and facing)', async () => {
        const found = [];
        await fetch(`${srv.baseUrl}/api/state`, {
          method: 'PUT',
          headers: { ...srv.headers, 'content-type': 'application/json' },
          body: JSON.stringify({ key: 'type', value: { size: 20, leading: 1.56, chars: 66, turned: false } }),
        });
        await go(`#reader/${surveyTextId}`, '.page.reader .blk');
        found.push(...await sweep('reader-scrolled'));

        await page.evaluate(() => { window.AX?.state?.page?.flow?.setType?.({ turned: true }); });
        await page.waitForSelector('.book.turned .blk', { timeout: 6000 });
        await settle(page, 100);
        found.push(...await sweep('reader-facing'));
        await page.evaluate(() => { window.AX?.state?.page?.flow?.setType?.({ turned: false }); });
        await settle(page, 60);
        return found;
      });

      await runGroup('Studio (dashboard and chapter)', async () => {
        const found = [];
        await fetch(`${srv.baseUrl}/api/state`, {
          method: 'PUT',
          headers: { ...srv.headers, 'content-type': 'application/json' },
          body: JSON.stringify({ key: `place.${msId}`, value: { n: 1 } }),
        });
        await go(`#studio/${msId}/home`, '.page.studio.studio-home .sh-chapter, .page.studio-front .sf-sheet');
        found.push(...await sweep('studio-dashboard'));

        await go(`#studio/${msId}/01`, '.writing-page .cm-content');
        found.push(...await sweep('studio-chapter'));
        return found;
      });
    }

    if (part === 'b' || part === 'all') {
      await runGroup('Notes (page and folder)', async () => {
        const found = [];
        await go('#human-memory/f/Reading', '.nts');
        found.push(...await sweep('notes-folder'));

        await go('#human-memory/n/Reading%2FClassical%20Dialogues.md', '.nt-leaf');
        found.push(...await sweep('notes-page'));
        return found;
      });

      await runGroup('Your reading, Graph, and Settings', async () => {
        const found = [];
        await go('#your-reading', '.yr-page, .cd-page');
        found.push(...await sweep('your-reading'));

        await go('#graph', '.page.graph');
        await settle(page, 160);
        found.push(...await sweep('graph'));

        for (const sPart of ['look', 'agents', 'archive', 'keys', 'about']) {
          await go(`#settings/${sPart}`, '.set-part');
          found.push(...await sweep(`settings-${sPart}`));
        }
        return found;
      });

      await runGroup('Search sheet and Ask open', async () => {
        const found = [];
        await go('#library', '.page.library');
        for (const vp of WHOLE_VIEWPORTS) {
          await page.setViewportSize({ width: vp.width, height: vp.height });
          await settle(page, 100);
          for (const barOpen of [false, true]) {
            const barLabel = barOpen ? 'bar-open' : 'bar-folded';
            await setLeftBar(page, barOpen);
            // Open Search sheet via keyboard shortcut (works whether bar is open or folded).
            await page.keyboard.press('Control+k');
            await page.waitForSelector('#finder:not([hidden]) input', { timeout: 5000 });
            await page.fill('#finder input', 'Soundings');
            await settle(page, 120);
            for (const f of await auditPage(page, { wholeScreen: true })) {
              if (isAllowed(f, 'search-sheet')) continue;
              const entry = { theme, light, viewport: vp.id, bar: barLabel, place: 'search-sheet', ...f };
              found.push(entry);
              allFaults.push(entry);
            }
            await page.keyboard.press('Escape');
            await page.waitForFunction(() => !document.querySelector('#finder:not([hidden])'), { timeout: 3000 });
            await settle(page, 40);

            // Open Ask directly so it opens reliably in both bar-folded and bar-open states across OSes.
            await setLeftBar(page, barOpen);
            await page.evaluate(async () => { (await import('/ui/js/ask.js')).openAsk({ direct: true }); });
            await page.waitForSelector('.dl-dock, section.dlg, .summon.composer', { timeout: 6000 });
            await settle(page, 120);
            for (const f of await auditPage(page, { wholeScreen: true })) {
              if (isAllowed(f, 'ask-open')) continue;
              const entry = { theme, light, viewport: vp.id, bar: barLabel, place: 'ask-open', ...f };
              found.push(entry);
              allFaults.push(entry);
            }
            await page.keyboard.press('Escape');
            await page.waitForFunction(() => !document.querySelector('.dl-dock, section.dlg, .summon.composer'), { timeout: 3000 }).catch(() => {});
            await settle(page, 40);
          }
        }
        await setLeftBar(page, false);
        return found;
      });
    }

    await runner.check(`${theme}/${light}: no uncaught page errors`, () => {
      if (pageErrors.length) throw new Error([...new Set(pageErrors)].slice(0, 5).join(' | '));
    });

    await ctx.close();
  } finally {
    await browser.close();
    await srv.stop(false);
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  }
  if (reportOnly) {
    console.log(JSON.stringify({ theme, light, part, total: allFaults.length, pageErrors, faults: allFaults }, null, 2));
  }
  return runner.finish() || pageErrors.length ? 1 : 0;
}
