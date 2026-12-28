// Automated layout and visual fault-finding engine for Alexandria.
// Checks every place of the app across long/short and multilingual titles (German compounds, Arabic, Chinese, Devanagari),
// day and night, 1024/1280/1920/2560 wide and 125%/150% scaling, reporting:
//   clipped-text    text cut off without a working ellipsis or intentional fade mask
//   text-overlap    visible text boxes overlapping other visible text boxes
//   control-outside interactive controls extending outside the viewport
//   control-under   interactive controls occluded by another element
//   small-button    visible buttons/actions smaller than 24px in width or height
//   word-split      non-CJK unbroken words split mid-word across lines
//   low-contrast    enabled visible text with WCAG 2.1 contrast ratio under 4.5:1
//   dead-scrollbar  visible or forced scrollbar where there is nothing to scroll
import { spawnSync } from 'node:child_process';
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

// Viewport and scaling matrix: 1024, 1280, 1920, 2560 wide + 125% and 150% scaling.
export const VIEWPORTS = [
  { id: '1024', width: 1024, height: 768, fontSize: '' },
  { id: '1280', width: 1280, height: 800, fontSize: '' },
  { id: '1920', width: 1920, height: 1080, fontSize: '' },
  { id: '2560', width: 2560, height: 1440, fontSize: '' },
  { id: '1280@125%', width: 1280, height: 800, fontSize: '20px' },
  { id: '1280@150%', width: 1280, height: 800, fontSize: '24px' },
];

// Deliberate exceptions, each with a concise reason. Kept short on purpose.
export const EXCEPTIONS = [
  {
    kind: 'low-contrast',
    place: '*',
    match: /\.sh-chapter\.is-dim|\.yr-dim|\.st-book\.dim|\.offered/,
    reason: 'Intentionally dimmed inactive/unowned items (hover/selection restores full contrast).',
  },
  {
    kind: 'low-contrast',
    place: '*',
    match: /\.m-spine|\.m-title|\.m-author/,
    reason: 'Mordant book spines and faces are painted onto a sibling pointer-events:none watercolour <canvas>.',
  },
  {
    kind: 'text-overlap',
    place: '*',
    match: /p\.blk\.first\.drop/,
    reason: 'Chromium Range.getClientRects()[0] on initial-letter:5 drop caps reports an offset box above line 1 while the visual initial aligns to line 1.',
  },
  {
    kind: 'word-split',
    place: '*',
    match: /Donaudampfschifffahrtsgesellschaftskapitänswitwe|Donaudampfschifffahrt/,
    reason: 'Very long unhyphenated German compound necessarily breaks inside columns narrower than the single word.',
  },
  {
    kind: 'clipped-text',
    place: 'onboarding-pharos',
    match: /\.pharos/,
    reason: 'Full-bleed Pharos arrival scene intentionally crops decorative horizon layers at the window edge.',
  },
];

export function isExcepted(fault, place) {
  for (const ex of EXCEPTIONS) {
    if (ex.kind !== '*' && ex.kind !== fault.kind) continue;
    if (ex.place !== '*' && ex.place !== place) continue;
    const hay = `${fault.selector || ''} ${fault.text || ''} ${fault.detail || ''}`;
    if (ex.match.test(hay)) return true;
  }
  return false;
}

/** Build a temporary archive with seeded classics, full fixtures, reading sessions, and long/multilingual titles. */
export async function buildAuditArchive() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-crop-'));
  const seed = spawnSync(process.execPath, ['scripts/seed.mjs', '--archive', dir], { cwd: APP_DIR, encoding: 'utf8' });
  if (seed.status !== 0) throw new Error(`seed failed: ${seed.stderr || seed.stdout}`);
  await filled.files(dir, APP_DIR);
  readings(dir, 7);

  // Add multilingual & long-titled chapters to the Pond in Winter manuscript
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
  // Make chapter 1 carry the long title so Studio Home's Continue button & chapter desk exercise it directly
  msMeta.chapters[0].title = MULTILINGUAL.longEn;
  fs.writeFileSync(msMetaPath, JSON.stringify(msMeta, null, 2) + '\n');

  // Add multilingual and long-titled notes under Reading/
  const notesDir = path.join(dir, 'memory', 'notes', 'Reading');
  fs.mkdirSync(notesDir, { recursive: true });
  const extraNotes = [
    [`${MULTILINGUAL.longEn.slice(0, 72)}.md`, `# ${MULTILINGUAL.longEn}\n\nNotes on [[Classical Dialogues]] and tidal benchmarks.\n`],
    [`${MULTILINGUAL.german}.md`, `# ${MULTILINGUAL.german}\n\nCompound word stress test.\n`],
    [`Arabic Note.md`, `# ${MULTILINGUAL.arabic}\n\n${MULTILINGUAL.arabic}\n`],
    [`Chinese Note.md`, `# ${MULTILINGUAL.chinese}\n\n${MULTILINGUAL.chinese}\n`],
    [`Devanagari Note.md`, `# ${MULTILINGUAL.devanagari}\n\n${MULTILINGUAL.devanagari}\n`],
  ];
  for (const [name, body] of extraNotes) {
    fs.writeFileSync(path.join(notesDir, name), body, 'utf8');
  }

  const srv = await startRealServer({ archiveDir: dir, keepArchive: true });
  const missing = await filled.sent(dir, { base: srv.baseUrl, headers: srv.headers });
  if (missing.length) throw new Error(`fixture send errors: ${missing.join('; ')}`);

  // Import two multilingual EPUBs so Library, Book details, Reader, and Search carry all scripts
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

  // Add a PDF-sourced book with printed page numbers, mark, note, footnote, and agent answer all on one line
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
  const srv2 = await srv.restart();

  return {
    dir,
    srv: srv2,
    longWorkId: imported.work.id,
    longTextId: imported.texts[0],
    surveyTextId: 't-coastal-survey-1',
    waldenWorkId: 'w-walden-and-on-the-duty-of-civil-disobedience',
    waldenTextId: 't-walden-and-on-the-duty-of-civil-disobedience-3',
    msId: 'ms-the-pond-in-winter',
  };
}

/** Patch corpus.js to supply exactly N books (1, 2, 10, or 500) with short, long, and multilingual titles. */
function makeShelvedCorpus(baseCorpus, count) {
  const names = [
    MULTILINGUAL.longEn,
    MULTILINGUAL.short,
    MULTILINGUAL.german,
    MULTILINGUAL.arabic,
    MULTILINGUAL.chinese,
    MULTILINGUAL.devanagari,
    'The Tides',
    'A Short History of Fog and Other Weather Along the Northern Coastline',
    'On the Origin of Species by Means of Natural Selection',
    'Bilderatlas Mnemosyne',
  ];
  return baseCorpus + `;(() => {
    const A = window.ALEXANDRIA, names = ${JSON.stringify(names)};
    const sample = A.works[0];
    const authors = ['Clara Fenwick', 'Abraham Sebald', 'M. Al-Idrisi', 'Lin Qing', 'A. Deshmukh', 'K. Donaudampfschifffahrt'];
    const target = ${count};
    const next = [];
    for (let i = 0; i < target; i++) {
      const base = A.works[i] || sample;
      next.push({
        ...base,
        id: i < A.works.length ? base.id : 'w-synth-' + i,
        title: names[i % names.length] + (i >= names.length ? ' ' + (i + 1) : ''),
        short: '',
        author: authors[i % authors.length],
        authorSort: authors[i % authors.length],
        year: 1500 + (i % 520),
        spineMm: 10 + (i % 38),
        heightMm: 175 + (i % 80),
        annotationCount: (i * 7) % 45,
        timesRead: i % 4,
      });
    }
    A.works.length = 0;
    A.works.push(...next);
    const origGet = A.get;
    A.get = (id) => next.find((w) => w.id === id) || origGet(id);
  })();`;
}

/** Wait for layout, fonts, and short DOM mutations to settle. */
async function settle(page, waitMs = 120) {
  await page.evaluate(async (ms) => {
    await document.fonts.ready;
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    await new Promise((r) => setTimeout(r, ms));
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  }, waitMs);
}

/**
 * In-page DOM auditor for all 7 fault categories.
 * Returns an array of { kind, selector, detail, text }.
 */
export async function auditPage(page) {
  return page.evaluate(() => {
    const faults = [];
    const seenKeys = new Set();
    const add = (kind, el, detail, text = '') => {
      const sel = describe(el);
      const key = `${kind}|${sel}|${detail.slice(0, 40)}`;
      if (seenKeys.has(key)) return;
      seenKeys.add(key);
      faults.push({ kind, selector: sel, detail, text: String(text || '').trim().slice(0, 60) });
    };

    const describe = (el) => {
      if (!el || el.nodeType !== 1) return '?';
      const id = el.id ? '#' + el.id : '';
      const cls = typeof el.className === 'string'
        ? el.className.trim().split(/\s+/).filter(Boolean).slice(0, 3).map((c) => '.' + c).join('')
        : '';
      return `${el.tagName.toLowerCase()}${id}${cls}`;
    };

    const isSkipped = (el) => {
      if (!el || el.nodeType !== 1) return true;
      if (el.closest('[aria-hidden="true"], [inert], .sr-only, .sr, #skip, #say, #graph-host, #ornament, svg, template, script, style, noscript')) return true;
      if (!el.checkVisibility || !el.checkVisibility({ visibilityProperty: true, opacityProperty: true })) return true;
      const cs = getComputedStyle(el);
      if (cs.clipPath === 'inset(50%)') return true;
      const r = el.getBoundingClientRect();
      if (r.width <= 1.5 && r.height <= 1.5 && /hidden|clip/.test(cs.overflow)) return true;
      return false;
    };

    // Determine if an active modal/overlay is open so we don't flag background elements underneath it
    const activeModal = (() => {
      const openDialog = document.querySelector('dialog[open]');
      if (openDialog && openDialog.checkVisibility()) return openDialog;
      const finder = document.querySelector('#finder:not([hidden])');
      if (finder && finder.checkVisibility()) return finder;
      return null;
    })();
    const activePopup = [...document.querySelectorAll('.menu:not([hidden]), .sh-works-menu:not([hidden]), [popover]:popover-open, #toast:not([hidden]), .dl-dock, section.dlg, #hand:not([hidden]), .desk-panel:not([hidden]), .desk-beside:not([hidden]), .type-line:not([hidden])')]
      .filter((el) => el.checkVisibility());

    const inScope = (el) => {
      if (activeModal && !activeModal.contains(el)) return false;
      return true;
    };

    const vw = window.innerWidth;
    const vh = window.innerHeight;

    // Color & WCAG 2.1 contrast helpers
    const parseColor = (str) => {
      if (!str || str === 'transparent') return [0, 0, 0, 0];
      const m = /^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:[\s,/]+([\d.]+%?))?\s*\)$/.exec(str);
      if (m) {
        let a = m[4] == null ? 1 : m[4].endsWith('%') ? parseFloat(m[4]) / 100 : parseFloat(m[4]);
        return [parseFloat(m[1]), parseFloat(m[2]), parseFloat(m[3]), a];
      }
      // Canvas fallback for color(srgb ...) / oklch / lab
      if (!window.__cropColorCtx) {
        const c = document.createElement('canvas');
        c.width = c.height = 1;
        window.__cropColorCtx = c.getContext('2d', { willReadFrequently: true });
      }
      const ctx = window.__cropColorCtx;
      ctx.clearRect(0, 0, 1, 1);
      ctx.fillStyle = '#000000';
      ctx.fillStyle = str;
      ctx.fillRect(0, 0, 1, 1);
      const d = ctx.getImageData(0, 0, 1, 1).data;
      return [d[0], d[1], d[2], d[3] / 255];
    };
    const composite = (fg, bg) => {
      const a = fg[3];
      if (a >= 0.999) return [fg[0], fg[1], fg[2], 1];
      if (a <= 0.001) return bg;
      return [
        fg[0] * a + bg[0] * (1 - a),
        fg[1] * a + bg[1] * (1 - a),
        fg[2] * a + bg[2] * (1 - a),
        1,
      ];
    };
    const relLum = ([r, g, b]) => {
      const lin = (v) => {
        const s = v / 255;
        return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
      };
      return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
    };
    const contrastRatio = (c1, c2) => {
      const l1 = relLum(c1), l2 = relLum(c2);
      return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
    };
    const effectiveBg = (el, r) => {
      const anc = [];
      for (let cur = el; cur && cur.nodeType === 1; cur = cur.parentElement) anc.push(cur);
      const ancSet = new Set(anc);
      const clip = clipBoxOf(el, true);
      const cx = Math.min(vw - 2, Math.max(2, (Math.max(clip.left, r.left) + Math.min(clip.right, r.right)) / 2));
      const cy = Math.min(vh - 2, Math.max(2, (Math.max(clip.top, r.top) + Math.min(clip.bottom, r.bottom)) / 2));
      const hitStack = document.elementsFromPoint(cx, cy);
      const idx = hitStack.findIndex((n) => n === el || n.contains(el));
      const behind = idx >= 0 ? hitStack.slice(idx + 1).filter((n) => !ancSet.has(n)) : [];
      const chain = [...anc, ...behind];
      let bg = [255, 255, 255, 1];
      let painted = false;
      for (let i = chain.length - 1; i >= 0; i--) {
        const node = chain[i];
        if (node.tagName === 'CANVAS' || node.tagName === 'IMG') { painted = true; continue; }
        const cs = getComputedStyle(node);
        const op = parseFloat(cs.opacity);
        const effOp = Number.isFinite(op) ? op : 1;
        const c = parseColor(cs.backgroundColor);
        if (c[3] > 0) {
          bg = composite([c[0], c[1], c[2], c[3] * effOp], bg);
          if (c[3] * effOp >= 0.95) painted = false;
        }
        if (c[3] < 0.5 && cs.backgroundImage && cs.backgroundImage !== 'none' && node !== document.body && node !== document.documentElement) {
          painted = true;
        }
        const before = getComputedStyle(node, '::before');
        if (before && before.content !== 'none' && before.position === 'absolute') {
          const bc = parseColor(before.backgroundColor);
          const nr = node.getBoundingClientRect();
          const bw = parseFloat(before.width) || 0, bh = parseFloat(before.height) || 0;
          if (bc[3] > 0 && bw >= nr.width * 0.75 && bh >= nr.height * 0.75) {
            const bop = parseFloat(before.opacity);
            bg = composite([bc[0], bc[1], bc[2], bc[3] * effOp * (Number.isFinite(bop) ? bop : 1)], bg);
            if (bc[3] * effOp * (Number.isFinite(bop) ? bop : 1) >= 0.95) painted = false;
          }
        }
      }
      return painted ? null : bg;
    };
    const effectiveOpacity = (el) => {
      let op = 1;
      for (let cur = el; cur && cur.nodeType === 1; cur = cur.parentElement) {
        const v = parseFloat(getComputedStyle(cur).opacity);
        if (Number.isFinite(v)) op *= v;
      }
      return op;
    };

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
        if (cs.maskImage && cs.maskImage !== 'none') return true;
        if (cs.webkitMaskImage && cs.webkitMaskImage !== 'none') return true;
        if (cs.textOverflow === 'ellipsis' && /hidden|clip/.test(cs.overflowX) && !/flex|grid/.test(cs.display)) {
          return true;
        }
      }
      return false;
    };

    const isLineClamped = (cs) => {
      const lc = cs.webkitLineClamp;
      return lc && lc !== 'none' && Number(lc) > 0;
    };

    // 1. Element-level checks: clipped-text, small-button, controls, contrast, dead-scrollbar
    const allEls = document.querySelectorAll('body *');
    for (const el of allEls) {
      if (isSkipped(el) || !inScope(el)) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 1 || r.height < 1) continue;
      const cs = getComputedStyle(el);

      // 1a. Dead scrollbar check
      const bL = parseFloat(cs.borderLeftWidth) || 0;
      const bR = parseFloat(cs.borderRightWidth) || 0;
      const bT = parseFloat(cs.borderTopWidth) || 0;
      const bB = parseFloat(cs.borderBottomWidth) || 0;
      const vBarW = el.offsetWidth - el.clientWidth - bL - bR;
      const hBarH = el.offsetHeight - el.clientHeight - bT - bB;
      if (cs.overflowY === 'scroll' && el.scrollHeight <= el.clientHeight + 1) {
        add('dead-scrollbar', el, `overflow-y:scroll with nothing to scroll (${el.scrollHeight} <= ${el.clientHeight})`);
      } else if (/auto|scroll/.test(cs.overflowY) && vBarW > 1 && el.scrollHeight <= el.clientHeight + 1 && !String(cs.scrollbarGutter || '').includes('stable')) {
        add('dead-scrollbar', el, `vertical scrollbar (${Math.round(vBarW)}px) with nothing to scroll`);
      }
      if (cs.overflowX === 'scroll' && el.scrollWidth <= el.clientWidth + 1) {
        add('dead-scrollbar', el, `overflow-x:scroll with nothing to scroll (${el.scrollWidth} <= ${el.clientWidth})`);
      } else if (/auto|scroll/.test(cs.overflowX) && hBarH > 1 && el.scrollWidth <= el.clientWidth + 1) {
        add('dead-scrollbar', el, `horizontal scrollbar (${Math.round(hBarH)}px) with nothing to scroll`);
      }

      // 1b. Clipped-text on elements with own text
      const isField = el.matches('input, textarea, select, [contenteditable="true"], .cm-content, .cm-editor, .cm-scroller');
      const hasDirectText = !isField && [...el.childNodes].some((n) => n.nodeType === 3 && n.data.trim().length > 0);
      if (hasDirectText && cs.writingMode === 'horizontal-tb' && r.bottom > 0 && r.top < vh) {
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

      // 1c. Button minimum size (24px)
      const isBtn = el.matches('button, [role="button"], .sh-write-btn, .sh-works-btn, .primary, .word, a.tool, #places a, .lib-act, .sh-tools a');
      if (isBtn && !el.disabled && el.getAttribute('aria-disabled') !== 'true') {
        if (r.width < 23.5 || r.height < 23.5) {
          add('small-button', el, `${Math.round(r.width)}x${Math.round(r.height)}px (< 24px)`, el.getAttribute('aria-label') || el.textContent);
        }
      }

      // 1d. Interactive control outside window or under another element
      const isControl = el.matches('button, a[href], input, select, textarea, [role="button"], [role="tab"], [role="radio"], [role="menuitem"]');
      if (isControl && !el.closest('.shelf')) {
        let inHorizScroller = false;
        for (let cur = el.parentElement; cur && cur.nodeType === 1; cur = cur.parentElement) {
          const pcs = getComputedStyle(cur);
          if (/auto|scroll/.test(pcs.overflowX) && cur.scrollWidth > cur.clientWidth + 1) { inHorizScroller = true; break; }
        }
        const clip = clipBoxOf(el);
        const visibleInContainer = r.bottom > clip.top + 2 && r.top < clip.bottom - 2;
        if (visibleInContainer && !inHorizScroller && (r.left < -2 || r.right > vw + 2)) {
          add('control-outside', el, `outside viewport horizontally (${Math.round(r.left)}..${Math.round(r.right)} vs ${vw})`, el.getAttribute('aria-label') || el.textContent);
        } else if (r.top >= 2 && r.bottom <= vh - 2 && r.left >= 2 && r.right <= vw - 2 && r.width >= 6 && r.height >= 6) {
          const cx = Math.min(vw - 2, Math.max(2, (r.left + r.right) / 2));
          const cy = Math.min(vh - 2, Math.max(2, (r.top + r.bottom) / 2));
          // Skip controls scrolled outside their own scrollable clipping container
          if (cx < clip.left + 2 || cx > clip.right - 2 || cy < clip.top + 2 || cy > clip.bottom - 2) continue;
          // Only check occlusion if not intentionally behind an active popup/toast/menu
          const coveredByPopup = activePopup.some((p) => {
            if (p.contains(el)) return false;
            const pr = p.getBoundingClientRect();
            return cx >= pr.left && cx <= pr.right && cy >= pr.top && cy <= pr.bottom;
          });
          if (!coveredByPopup) {
            const hit = document.elementFromPoint(cx, cy);
            const okHit = hit && (hit === el || el.contains(hit) || hit.contains(el) || (hit.tagName === 'LABEL' && hit.control === el));
            const chromeCover = hit && (
              (el.closest('.page-run, .book') && hit.closest('.read-foot, #head')) ||
              (() => {
                for (let cur = hit; cur && cur.nodeType === 1; cur = cur.parentElement) {
                  if (getComputedStyle(cur).position === 'sticky' && cur.parentElement?.contains(el)) return true;
                }
                return false;
              })()
            );
            if (!okHit && !chromeCover) {
              add('control-under', el, `occluded by ${describe(hit)}`, el.getAttribute('aria-label') || el.textContent);
            }
          }
        }
      }

      // 1e. Contrast ratio >= 4.5 for enabled visible text
      if (hasDirectText && !el.disabled && el.getAttribute('aria-disabled') !== 'true' && !el.closest('[disabled], [aria-disabled="true"]')) {
        if (r.bottom > 0 && r.top < vh && r.right > 0 && r.left < vw) {
          const fgRaw = parseColor(cs.color);
          const op = effectiveOpacity(el);
          // Skip transparent-fill text (background-clip:text / SVG stitch overlays) and faded-out chrome
          if (fgRaw[3] >= 0.05 && op >= 0.05) {
            const bg = effectiveBg(el, r);
            if (bg) {
              const fg = composite([fgRaw[0], fgRaw[1], fgRaw[2], fgRaw[3] * op], bg);
              const ratio = contrastRatio(fg, bg);
              if (ratio < 4.45) {
                add('low-contrast', el, `contrast ${ratio.toFixed(2)}:1 (< 4.5, ${Math.round(parseFloat(cs.fontSize))}px)`, el.textContent);
              }
            }
          }
        }
      }
    }

    // 2. Text-node level checks: text-overlap, word-split, and range clipping
    const textRuns = [];
    const range = document.createRange();
    const wordRe = /[\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}\p{Script=Arabic}\p{Script=Devanagari}]{4,}/gu;
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let node; (node = walker.nextNode());) {
      const txt = node.data;
      if (!txt || !txt.trim()) continue;
      const el = node.parentElement;
      if (!el || isSkipped(el) || !inScope(el)) continue;
      if (el.closest('input, textarea, select, .cm-content, code, pre')) continue;
      const cs = getComputedStyle(el);
      if (cs.writingMode !== 'horizontal-tb') continue;
      const clip = clipBoxOf(el);

      range.selectNodeContents(node);
      const rect = range.getBoundingClientRect();
      if (rect.width < 1 || rect.height < 1) continue;
      if (rect.bottom < 0 || rect.top > vh || rect.right < 0 || rect.left > vw) continue;

      // Range clipping against viewport or clipping ancestor (skip turned book pagination columns & off-edge shelf items)
      if ((rect.left < clip.left - 2 || rect.right > clip.right + 2) && !hasValidEllipsisOrFade(el) && !el.closest('.book.turned .column') && !el.closest('.shelf')) {
        // Ignore if element is inside a horizontally scrollable container
        let scrollsX = false;
        for (let cur = el.parentElement; cur && cur.nodeType === 1; cur = cur.parentElement) {
          const pcs = getComputedStyle(cur);
          if (/auto|scroll/.test(pcs.overflowX) && cur.scrollWidth > cur.clientWidth + 1) { scrollsX = true; break; }
        }
        if (!scrollsX) {
          add('clipped-text', el, `text extends outside bounds (${Math.round(rect.left)}..${Math.round(rect.right)} vs ${Math.round(clip.left)}..${Math.round(clip.right)})`, txt);
        }
      }

      // Collect per-line rects for text-overlap detection (clipped to visible region including element's own overflow clip)
      const selfClip = clipBoxOf(el, true);
      const clientRects = [...range.getClientRects()];
      const layer = activePopup.findIndex((p) => p.contains(el));
      for (const cr of clientRects) {
        if (cr.width < 2 || cr.height < 2) continue;
        const l = Math.max(cr.left, selfClip.left);
        const t = Math.max(cr.top, selfClip.top);
        const ri = Math.min(cr.right, selfClip.right);
        const b = Math.min(cr.bottom, selfClip.bottom);
        if (ri - l < 2 || b - t < 2) continue;
        textRuns.push({ el, l, t, r: ri, b, h: b - t, layer, txt: txt.trim().slice(0, 30) });
      }

      // Word-split check: only inspect text nodes that actually wrapped across 2+ lines (skip CSS auto-hyphenation)
      if (clientRects.length >= 2 && cs.hyphens !== 'auto') {
        let m;
        wordRe.lastIndex = 0;
        while ((m = wordRe.exec(txt))) {
          const word = m[0];
          // Skip hyphenated or soft-hyphenated words
          const before = m.index > 0 ? txt[m.index - 1] : '';
          const after = txt[m.index + word.length] || '';
          if (before === '\u00ad' || after === '\u00ad') continue;
          range.setStart(node, m.index);
          range.setEnd(node, m.index + word.length);
          const wRects = [...range.getClientRects()].filter((wr) => wr.width > 0.5 && wr.height > 1);
          if (wRects.length >= 2) {
            const tops = [];
            for (const wr of wRects) {
              if (!tops.some((ty) => Math.abs(ty - wr.top) <= 4)) tops.push(wr.top);
            }
            if (tops.length >= 2) {
              add('word-split', el, `word split across ${tops.length} lines: "${word.slice(0, 24)}"`, word);
              break;
            }
          }
        }
      }
    }

    // Sweep-line overlap detection across visible text runs in the same stacking layer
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

    // 3. Reader margin overlap check (notes, footnotes, agent answers, printed page numbers, paragraph numbers, tethers)
    const book = document.querySelector('.book');
    if (book && inScope(book)) {
      const body = book.querySelector('.reading-body');
      const col = book.querySelector('.column');
      if (body && col) {
        const br = body.getBoundingClientRect();
        const cr = col.getBoundingClientRect();
        const turned = book.classList.contains('turned');
        const numbered = book.classList.contains('numbered');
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
        if (numbered) {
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

    return faults;
  });
}

/** Run the complete layout audit for one theme (day and night, all places, all widths & scales). */
export async function runThemeAudit(theme, { reportOnly = process.env.ALEX_CROP_REPORT === '1' } = {}) {
  const runner = createRunner();
  const fixture = await buildAuditArchive();
  const { dir, srv, longWorkId, longTextId, surveyTextId, waldenTextId, msId } = fixture;
  const baseCorpus = await (await fetch(`${srv.baseUrl}/api/corpus.js?mode=lean`, { headers: srv.headers })).text();
  const browser = await launchBrowser();
  const pageErrors = [];
  const allFindings = [];
  let libraryCount = null;

  try {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
    await authenticateContext(ctx, srv);
    const page = await ctx.newPage();
    page.setDefaultTimeout(20000);
    page.on('pageerror', (e) => pageErrors.push(e.message));

    await page.route('**/api/corpus.js*', async (route) => {
      if (libraryCount == null) return route.continue();
      return route.fulfill({ contentType: 'text/javascript; charset=utf-8', body: makeShelvedCorpus(baseCorpus, libraryCount) });
    });

    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=${theme}&light=night#library`, { timeout: 45000 });
    await page.waitForSelector('.page.library');
    await settle(page);

    const lights = ['proof', 'legenda', 'lucubration'].includes(theme) ? ['night', 'day'] : ['day', 'night'];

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
      await settle(page, 100);
    };

    const sweepPlace = async (placeName, { viewports = VIEWPORTS, prepare = null, cleanup = null } = {}) => {
      if (reportOnly) console.log(`  sweeping ${placeName}...`);
      const localFaults = [];
      for (const light of lights) {
        await setLight(light);
        for (const vp of viewports) {
          await page.setViewportSize({ width: vp.width, height: vp.height });
          await page.evaluate((fsz) => {
            if (document.documentElement.style.fontSize !== fsz) {
              document.documentElement.style.fontSize = fsz;
              window.dispatchEvent(new Event('resize'));
            }
          }, vp.fontSize);
          if (prepare) await prepare(vp, light);
          await settle(page, 40);
          const raw = await auditPage(page);
          for (const f of raw) {
            if (isExcepted(f, placeName)) continue;
            const entry = { theme, light, viewport: vp.id, place: placeName, ...f };
            localFaults.push(entry);
            allFindings.push(entry);
          }
          if (cleanup) await cleanup(vp, light);
        }
      }
      await page.evaluate(() => {
        if (document.documentElement.style.fontSize) {
          document.documentElement.style.fontSize = '';
          window.dispatchEvent(new Event('resize'));
        }
      });
      await page.setViewportSize({ width: 1280, height: 800 });
      return localFaults;
    };

    const fmt = (faults) => faults.slice(0, 20).map((f) =>
      `[${f.theme}/${f.light}/${f.viewport}] ${f.place} | ${f.kind} | ${f.selector} | ${f.detail}`
    ).join('\n');

    const runGroup = (name, fn) => runner.check(`${theme}: ${name}`, async () => {
      const found = await fn();
      if (found.length && !reportOnly) throw new Error(`${found.length} layout fault(s):\n${fmt(found)}`);
    });

    // 1. Library at 1, 2, 10, and 500 books + book details page
    await runGroup('Library (1, 2, 10, 500 books) and Book details', async () => {
      const found = [];
      for (const n of [1, 2, 10, 500]) {
        libraryCount = n;
        await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&n=${n}&theme=${theme}&light=${lights[0]}#library`, { timeout: 45000 });
        await page.waitForSelector('.page.library .shelf');
        await settle(page);
        found.push(...await sweepPlace(`library-${n}`));
      }
      libraryCount = null;
      await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=${theme}&light=${lights[0]}#library/${longWorkId}/details`, { timeout: 45000 });
      await page.waitForSelector('.page.library');
      await settle(page);
      found.push(...await sweepPlace('book-details'));
      return found;
    });

    // 2. Reader: scrolled, turned (facing pages, size 20), and full
    await runGroup('Reader (scrolled, turned, full)', async () => {
      const found = [];
      await fetch(`${srv.baseUrl}/api/state`, {
        method: 'PUT',
        headers: { ...srv.headers, 'content-type': 'application/json' },
        body: JSON.stringify({ key: 'type', value: { size: 20, leading: 1.56, chars: 66, turned: false } }),
      });
      await page.goto(`${srv.baseUrl}/ui/index.html?nohint&theme=${theme}&light=${lights[0]}#reader/${waldenTextId}`, { timeout: 45000 });
      await page.waitForSelector('.page.reader .blk');
      await settle(page);
      found.push(...await sweepPlace('reader-scrolled'));

      // Switch to turned (facing pages at 1920/2560, type size 20)
      const pagesBtn = page.locator('.read-foot button', { hasText: 'Pages' });
      if (await pagesBtn.count()) {
        await pagesBtn.first().click();
        await settle(page, 180);
      }
      found.push(...await sweepPlace('reader-turned'));

      // Full / quiet reader state
      await page.evaluate(() => { document.body.classList.add('book-away', 'quiet'); });
      found.push(...await sweepPlace('reader-full'));
      await page.evaluate(() => { document.body.classList.remove('book-away', 'quiet'); });
      // Restore scrolled for clean state and check multilingual + dense-margin PDF chapter
      if (await pagesBtn.count()) {
        await pagesBtn.first().click();
        await settle(page, 100);
      }
      await go(`#reader/${longTextId}`, '.page.reader .blk');
      found.push(...await sweepPlace('reader-multilingual'));

      await go(`#reader/${surveyTextId}`, '.book .leaf-no');
      await page.locator('.book .note .nt').first().focus().catch(() => {});
      found.push(...await sweepPlace('reader-margins'));
      return found;
    });

    // 3. Studio Home, Studio editor, and drawers
    await runGroup('Studio Home, editor, and drawers', async () => {
      const found = [];
      await fetch(`${srv.baseUrl}/api/state`, {
        method: 'PUT',
        headers: { ...srv.headers, 'content-type': 'application/json' },
        body: JSON.stringify({ key: `place.${msId}`, value: { n: 1 } }),
      });
      await page.goto(`${srv.baseUrl}/ui/index.html?nohint&theme=${theme}&light=${lights[0]}#studio/${msId}/home`, { timeout: 45000 });
      await page.waitForSelector('.page.studio.studio-home .sh-chapter');
      await settle(page);
      found.push(...await sweepPlace('studio-home'));

      // Studio editor
      await go(`#studio/${msId}/01`, '.writing-page .cm-content');
      found.push(...await sweepPlace('studio-editor'));

      // Drawers: Contents, Notes, Type, Find, People, Days, Versions
      const drawerButtons = [
        ['studio-contents', 'Contents', '.desk-panel:not([hidden])'],
        ['studio-notes', 'Notes', '.beside-book'],
        ['studio-type', 'Type', '.type-line:not([hidden])'],
        ['studio-find', 'Find', '.find-bar:not([hidden]), .ed-find:not([hidden])'],
      ];
      for (const [placeKey, btnText, sel] of drawerButtons) {
        const btn = page.locator('.read-foot button', { hasText: new RegExp(`^${btnText}$`) });
        if (await btn.count()) {
          await btn.first().click();
          await page.waitForSelector(sel, { timeout: 5000 }).catch(() => {});
          await settle(page, 120);
          found.push(...await sweepPlace(placeKey));
          await page.keyboard.press('Escape');
          await page.keyboard.press('Escape');
          const shutBtn = page.locator('.beside-shut:visible');
          if (await shutBtn.count()) await shutBtn.first().click().catch(() => {});
          await settle(page, 80);
        }
      }
      for (const panel of ['people', 'days', 'versions']) {
        await go(`#studio/${msId}/01?panel=${panel}`, '.writing-page');
        await settle(page, 180);
        found.push(...await sweepPlace(`studio-${panel}`));
      }
      return found;
    });

    // 4. Notes, Graph, Export, Your reading
    await runGroup('Notes, Graph, Export, and Your reading', async () => {
      const found = [];
      await go('#human-memory', '.page.days, .nts');
      found.push(...await sweepPlace('notes-daybook'));

      await go('#human-memory/f/Reading', '.nts');
      found.push(...await sweepPlace('notes-folder'));

      await go('#human-memory/n/Reading%2FClassical%20Dialogues.md', '.nt-leaf');
      found.push(...await sweepPlace('notes-note'));

      await go('#graph', '.page.graph');
      await settle(page, 250);
      found.push(...await sweepPlace('graph'));

      await go(`#export/${msId}`, '.page');
      found.push(...await sweepPlace('export'));

      await go('#your-reading', '.yr-page');
      found.push(...await sweepPlace('your-reading'));
      return found;
    });

    // 5. Settings' four places (+ Keys)
    await runGroup('Settings (Look, Agents, Archive, About, Keys)', async () => {
      const found = [];
      for (const part of ['look', 'agents', 'archive', 'about', 'keys']) {
        await go(`#settings/${part}`, '.set-part');
        found.push(...await sweepPlace(`settings-${part}`));
      }
      return found;
    });

    // 6. Search, Ask, Onboarding, Dialogs, Toasts, Menus
    await runGroup('Search, Ask, Onboarding, Dialogs, Toasts, and Menus', async () => {
      const found = [];

      // Search overlay with live results
      await go('#library', '.page.library');
      await page.click('#to-search');
      await page.waitForSelector('#finder:not([hidden]) input');
      await page.fill('#finder input', 'Soundings');
      await settle(page, 200);
      found.push(...await sweepPlace('search'));
      await page.keyboard.press('Escape');
      await settle(page, 80);

      // Ask dialog
      await page.click('#ask');
      await settle(page, 200);
      found.push(...await sweepPlace('ask'));
      await page.keyboard.press('Escape');
      await settle(page, 80);

      // Dialog: modal askBox with long title, detail, and action buttons
      await page.evaluate(async () => {
        const { askBox } = await import('/ui/js/ask-box.js');
        askBox({
          id: 'audit-dialog',
          title: 'Archive check',
          message: 'Replace the chapter with the earlier version from the winter solstice archive?',
          detail: 'Donaudampfschifffahrtsgesellschaftskapitänswitwe — the current text will be kept in the archive trash.',
          buttons: ['Replace chapter', 'Keep both versions', 'Cancel'],
          defaultId: 0,
        }, { shown() {}, answer() {} });
      });
      await page.waitForSelector('dialog.qbox[open]');
      found.push(...await sweepPlace('dialog'));
      await page.evaluate(async () => {
        const { askBox } = await import('/ui/js/ask-box.js');
        askBox({ id: 'audit-dialog', withdraw: true }, { shown() {}, answer() {} });
      });

      // Toast with long message + action button (on clean Settings/About so toast findings stay isolated)
      await go('#settings/about', '.set-part');
      await page.evaluate(async () => {
        const { toast } = await import('/ui/js/pieces.js');
        toast('Saved changes across your long chapter title in the winter archive.', 60000, { label: 'Step back', run() {} });
      });
      await page.waitForSelector('#toast:not([hidden])');
      found.push(...await sweepPlace('toast'));
      await page.evaluate(() => { const t = document.getElementById('toast'); if (t) t.hidden = true; });

      // Menu: Studio Home project switcher menu
      await go(`#studio/${msId}/home`, '.page.studio.studio-home');
      const swBtn = page.locator('.sh-works-toggle');
      if (await swBtn.count()) {
        await swBtn.first().click();
        await page.waitForSelector('.sh-works-menu:not([hidden])');
        found.push(...await sweepPlace('menu'));
        await page.keyboard.press('Escape');
        await settle(page, 60);
      }

      // Onboarding: classics shelf + Pharos arrival scene
      await go('#library/classics', '.page.library');
      await settle(page, 200);
      found.push(...await sweepPlace('onboarding-library'));

      await go('#pharos?from=settings', '.page');
      await settle(page, 200);
      found.push(...await sweepPlace('onboarding-pharos'));
      return found;
    });

    await runner.check(`${theme}: no uncaught page errors`, () => {
      if (pageErrors.length) throw new Error([...new Set(pageErrors)].slice(0, 5).join(' | '));
    });

    if (allFindings.length) {
      const byArea = new Map();
      for (const f of allFindings) {
        const k = `${f.place} | ${f.kind} | ${f.selector}`;
        if (!byArea.has(k)) byArea.set(k, { ...f, seen: new Set() });
        byArea.get(k).seen.add(`${f.light}/${f.viewport}`);
      }
      console.log(`\n=== AUDIT REPORT (${theme}): ${byArea.size} unique faults (${allFindings.length} total hits) ===`);
      for (const item of byArea.values()) {
        console.log(`  [${item.place}] ${item.kind} | ${item.selector} | ${item.detail} | (${[...item.seen].join(', ')})`);
      }
    }

    await ctx.close();
  } finally {
    await browser.close();
    await srv.stop(false);
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  }
  return runner.finish() || pageErrors.length ? 1 : 0;
}
