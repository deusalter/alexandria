export const formatPage = n => Math.max(1, Math.round(Number(n) || 1)).toLocaleString('en-US');

const cleanLabel = (raw, id) => {
  const s = String(raw || '').trim();
  return s && s !== id ? s : '';
};

/** Walk a possibly nested toc tree (entry.children), returning deduplicated entries in reading order and a textId -> label map. */
function walkToc(list, labels, flatToc, seenToc, parentLabel = '') {
  for (const t of list || []) {
    if (!t) continue;
    const lbl = cleanLabel(t.label, t.textId);
    if (t.textId) {
      if (lbl) {
        const prev = labels.get(t.textId);
        // Prefer a child label that refines its parent on the same textId (e.g. "Inferno: Canto I" under "INFERNO"),
        // while keeping a parent heading over a parenthetical subtitle like "(Supplied by ...)".
        const refines = prev && parentLabel && prev.toLowerCase() === parentLabel.toLowerCase() &&
          !/^\(/.test(lbl) && lbl.toLowerCase().startsWith(parentLabel.toLowerCase());
        if (!prev || refines) labels.set(t.textId, lbl);
      }
      if (!seenToc.has(t.textId)) {
        seenToc.add(t.textId);
        flatToc.push(t);
      }
    }
    if (Array.isArray(t.children) && t.children.length) {
      walkToc(t.children, labels, flatToc, seenToc, lbl || parentLabel);
    }
  }
}

/** Deduplicated chapter list in reading order from a work's pageChapters / nested toc (or anchorTexts). Never falls back to raw ids. */
export function chaptersOf(w) {
  const labels = new Map();
  const flatToc = [];
  const seenToc = new Set();
  walkToc(w.toc, labels, flatToc, seenToc);
  const extra = w._chapterHeadings || null;
  if (w.pageChapters?.length) {
    const out = [];
    for (const entry of w.pageChapters) {
      if (typeof entry === 'number') {
        const t = flatToc[entry];
        if (!t) continue;
        out.push({
          id: t.textId,
          chars: Math.max(0, Number(t.chars) || 0),
          label: cleanLabel(labels.get(t.textId) || t.label || extra?.[t.textId], t.textId),
        });
      } else if (Array.isArray(entry)) {
        const [id, chars, heading] = entry;
        if (!id) continue;
        out.push({
          id,
          chars: Math.max(0, Number(chars) || 0),
          label: cleanLabel(labels.get(id) || heading || extra?.[id], id),
        });
      }
    }
    return out;
  }
  const out = flatToc.map(t => ({
    id: t.textId,
    label: cleanLabel(labels.get(t.textId) || t.label || extra?.[t.textId], t.textId),
    chars: Math.max(0, Number(t.chars) || 0),
  }));
  if (!out.length && Array.isArray(w.anchorTexts)) {
    const seen = new Set();
    for (const id of w.anchorTexts) {
      if (!id || seen.has(id)) continue;
      seen.add(id);
      out.push({ id, label: cleanLabel(extra?.[id], id), chars: 0 });
    }
  }
  return out;
}

// A port is per launch. The startup script supplies the archive's last measured layouts.
let settings = () => [1280, 800, 1, 20, 1.56, 66], save;
let metricsOf = () => ({ avgRatio: 0.455, macLights: false, works: null });
const QUIET_BOOK_SAMPLES = new Map();   // countKey(w) -> { byIdx: Map<number, number>, scale: number }
const QUIET_SETTING_CAL = new Map();    // settingKey -> { proseScale: number, verseScale: number, proseW: number, verseW: number }

export function configureCounts(current, persist, metrics) {
  settings = current;
  save = persist;
  if (typeof metrics === 'function') metricsOf = metrics;
}

export function settingKeyOf(w) {
  return JSON.stringify(settings(w?.id || ''));
}

function settingTailFromKey(key) {
  if (typeof key !== 'string') return '';
  try {
    const arr = JSON.parse(key);
    return Array.isArray(arr) && arr.length > 2 ? JSON.stringify(arr.slice(2)) : '';
  } catch {
    return '';
  }
}

export function countKey(w) {
  let hash = 2166136261;
  for (const t of chaptersOf(w)) {
    const part = [t.id, t.chars].join('|');
    for (let i = 0; i < part.length; i++) hash = Math.imul(hash ^ part.charCodeAt(i), 16777619);
  }
  return JSON.stringify([hash, w.fingerprint, ...settings(w.id)]);
}

/** Canonical set-page geometry matching reader/flow.js turnedBox() for the current window, type, and reading face. */
export function pageBoxOf(w) {
  const s = settings(w?.id || '');
  const [width, height, scale, size, leading, chars, edge = 'even', , , ownChars, ownSize] = s;
  const m = metricsOf(w?.id || '') || {};
  const avgRatio = Number.isFinite(m.avgRatio) && m.avgRatio > 0.25 && m.avgRatio < 0.85 ? m.avgRatio : 0.455;
  const close = Number.isFinite(m.close) ? Math.max(-0.06, Math.min(0, m.close)) : 0;
  const macLights = Boolean(m.macLights);
  const manualSize = Boolean(ownSize) || size !== 20;
  const manualWidth = Boolean(ownChars) || chars !== 66;
  const baseRead = Math.round(size * scale * 2) / 2;
  let read = baseRead;
  let line = Math.round(read * leading);
  let avg = avgRatio * read;
  const bW = width / Math.max(1, height) > 2.2 ? Math.round(height * 2.2) : width;
  const leafW = bW / 2;
  const minInner = Math.round(Math.max(36 * scale, Math.min(72 * scale, leafW * 0.075)));
  const minOuter = Math.round(Math.max(58 * scale, Math.min(130 * scale, leafW * 0.135)));
  const availCol = leafW - minInner - minOuter;
  let measure, spread = false, fold, padOut = 0;
  if (availCol >= avg * 50) {
    spread = true;
    if (!manualSize) {
      const targetChars = manualWidth ? Math.max(56, Math.min(72, chars)) : Math.max(60, Math.min(62, chars));
      const grown = Math.max(read, Math.min(Math.round(28 * scale), Math.round(((leafW * 0.64) / (60 * avgRatio)) * 2) / 2));
      if (grown > read + 0.25 && targetChars <= 72) {
        read = grown;
        line = Math.round(read * leading);
        avg = avgRatio * read;
      }
    }
    const cap = width >= 1500 && !manualWidth ? Math.round(leafW * 0.69) : availCol;
    const wantChars = manualWidth ? Math.max(56, Math.min(72, chars)) : Math.max(56, Math.min(60, chars));
    measure = Math.round(Math.min(avg * wantChars, cap, availCol));
    const slack = Math.max(0, leafW - measure);
    const inner = Math.round(Math.max(minInner, Math.min(84 * scale, slack * 0.24)));
    fold = inner * 2;
    padOut = Math.round(leafW - measure - inner);
  } else {
    const minSide = Math.round(Math.max(28 * scale, Math.min(120 * scale, bW * 0.09)));
    measure = Math.max(120, Math.round(Math.min(avg * chars, bW - 2 * minSide)));
    padOut = Math.round(Math.max(minSide, (bW - measure) / 2));
    fold = Math.round(48 * scale);
  }
  const open = spread ? measure * 2 + fold : measure;
  const outerEdge = Math.round(26 * scale);
  const textGap = Math.round(16 * scale);
  const roomSide = padOut - outerEdge - textGap;
  const narrow = roomSide < Math.round(120 * scale);
  const overlayMargin = narrow ? 0 : Math.min(roomSide, Math.round(260 * scale));
  const margin = overlayMargin;
  const gutter = Math.round(14 * scale);
  const laptop = Math.max(0, Math.min(1, (1040 - height) / 110));
  const minTop = Math.max(Math.round((54 - 12 * laptop) * scale), macLights ? 52 : 0);
  const baseTop = Math.round(Math.max(minTop, Math.min(92 * scale, height * (0.082 - 0.033 * laptop))));
  const baseBot = Math.round(Math.max(90 * scale, Math.min(132 * scale, height * (0.118 - 0.029 * laptop))));
  const pageH = Math.max(line * 8, Math.floor((height - baseTop - baseBot) / line) * line);
  const extra = Math.max(0, height - baseTop - baseBot - pageH);
  const top = Math.round(baseTop + extra * 0.36);
  const linesPerPage = Math.max(6, Math.floor(pageH / Math.max(1, line)));
  const cpl = Math.max(20, measure / Math.max(1, avg));
  return {
    W: width, H: height, scale, chars, bookW: bW, open, narrow, margin, gutter, top, overlayMargin, fullBook: true,
    read, line, avg, avgRatio, close, measure, fold, pageH, linesPerPage, cpl, spread, edge,
    face: m.face || '',
    letters: [m.face || '', read, avg, close].join(),
    settingKey: JSON.stringify(s),
  };
}

export function charsPerPage(w) {
  const box = pageBoxOf(w);
  return Math.max(200, box.linesPerPage * box.cpl * (box.edge === 'ragged' ? 0.90 : 0.99));
}

export function estimatePages(chars, i, cpp) {
  return Math.max(1, Math.ceil(Math.max(1, chars) / cpp + (i === 0 ? .55 : .35)));
}

/** Decompose one chapter's expected visual lines into chapter head, prose, verse, and headings/pictures/breaks/tables. */
export function chapterLineParts(shape, fallbackChars, i, box, titleLen = 12) {
  const { line, pageH, linesPerPage, cpl, edge, avgRatio = 0.455, close = 0 } = box;
  const padTop = Math.min(line * 3, pageH * 0.16);
  const titleLines = titleLen ? Math.max(1, Math.ceil(titleLen / 24)) : 1;
  const headLines = Math.ceil((padTop + line * (i === 0 ? 7.5 + titleLines : 3.2 + titleLines * 1.25) + line * 2) / Math.max(1, line));
  if (!Array.isArray(shape)) {
    const proseCpl = Math.max(20, cpl * (edge === 'ragged' ? 0.90 : 1.00));
    return { headLines, proseLines: Math.max(1, fallbackChars) / proseCpl, verseLines: 0, extraLines: 0 };
  }
  const [bodyChars = 0, paras = 0, stanzas = 0, vLines = 0, w50 = 0, w64 = 0, headings = 0, pictures = 0, breaks = 0, tableRows = 0, picPct = 0, fixedLines = 0] = shape;
  const closeFactor = edge === 'ragged' ? 1 : 1 / (1 + 0.18 * (close / Math.max(0.25, avgRatio)));
  const proseCpl = Math.max(20, cpl * (edge === 'ragged' ? 0.90 : 0.995) * closeFactor);
  const effChars = bodyChars + Math.max(0, paras - 1) * 3;
  const proseLines = paras > 0
    ? Math.max(paras, effChars / proseCpl + paras * 0.58)
    : (bodyChars > 0 ? bodyChars / proseCpl : 0);
  let verseLines = 0;
  if (vLines > 0) {
    const verseCpl = Math.max(20, cpl * 0.97);
    let wrap = 0;
    if (w50 > 0) {
      const t = (verseCpl - 50) / 14;
      const r = Math.max(0.08, Math.min(1, w64 / w50));
      wrap = w50 * Math.pow(r, t);
    }
    const rawVerse = vLines + wrap + stanzas;
    const avgStanza = stanzas > 0 ? rawVerse / stanzas : 0;
    if (stanzas >= 3 && avgStanza > 1 && avgStanza <= 8 && rawVerse > proseLines) {
      // Short stanzas collapse their trailing blank line at column breaks, slightly offsetting break-inside push.
      verseLines = rawVerse * (1 - 0.55 / Math.max(8, linesPerPage));
    } else {
      verseLines = rawVerse;
    }
  }
  const picFullLines = picPct > 0
    ? (picPct / 100) * linesPerPage
    : pictures * Math.max(4, Math.round(linesPerPage * 0.72));
  // flow.js pictures() shrinks tall plates to tuck under prose on the same page; small/wide pictures stay full height.
  const avgPicPct = pictures > 0 && picPct > 0 ? picPct / pictures : 0;
  const shrinkable = avgPicPct >= 75 ? Math.min(proseLines * 0.35, picFullLines * 0.12) : 0;
  const picLines = picFullLines - shrinkable;
  const extraLines = headings * 3.1
    + picLines
    + breaks * 2
    + (tableRows ? tableRows * 1.05 : 0)
    + fixedLines;
  return { headLines, proseLines, verseLines, extraLines };
}

function estimateChapterFromParts(parts, linesPerPage, { proseScale = 1, verseScale = 1 } = {}) {
  const totalLines = parts.headLines + parts.proseLines * proseScale + parts.verseLines * verseScale + parts.extraLines;
  return Math.max(1, Math.ceil(totalLines / linesPerPage));
}

function allWorksList() {
  const m = metricsOf('') || {};
  if (Array.isArray(m.works)) return m.works;
  if (typeof m.works === 'function') {
    const list = m.works();
    if (Array.isArray(list)) return list;
  }
  return Array.isArray(globalThis.ALEXANDRIA?.works) ? globalThis.ALEXANDRIA.works : [];
}

/** Empirical calibration from other books already counted at the exact same setting, or from quiet background sampling. */
export function settingCalibration(w, box = pageBoxOf(w)) {
  const rows = globalThis.ALEXANDRIA_PAGE_COUNTS;
  const works = allWorksList();
  let proseNum = 0, proseDen = 0, verseNum = 0, verseDen = 0;
  if (Array.isArray(rows) && rows.length && works.length) {
    const workById = new Map(works.map(x => [x.id, x]));
    const seen = new Set();
    for (const r of rows) {
      if (!r || !r.id || r.id === w?.id || seen.has(r.id)) continue;
      if (!Array.isArray(r.exact) || !r.exact.length || !r.exact.every(n => Number.isInteger(n) && n >= 1)) continue;
      if (settingTailFromKey(r.key) !== box.settingKey) continue;
      const peer = workById.get(r.id);
      if (!peer || peer.scanned && !peer.machineReading) continue;
      const peerChs = chaptersOf(peer);
      if (peerChs.length !== r.exact.length) continue;
      seen.add(r.id);
      const shapes = Array.isArray(peer.pageShape) && peer.pageShape.length === peerChs.length ? peer.pageShape : null;
      let sumProse = 0, sumVerse = 0, predPages = 0, measPages = 0;
      for (let i = 0; i < peerChs.length; i++) {
        const parts = chapterLineParts(shapes ? shapes[i] : null, peerChs[i].chars, i, box, (peerChs[i].label || '').length);
        sumProse += parts.proseLines;
        sumVerse += parts.verseLines;
        predPages += estimateChapterFromParts(parts, box.linesPerPage);
        measPages += r.exact[i];
      }
      const content = sumProse + sumVerse;
      if (content <= 0 || predPages < 3) continue;
      const proseShare = sumProse / content;
      const deltaLines = (measPages - predPages) * box.linesPerPage;
      if (proseShare >= 0.7 && sumProse >= box.linesPerPage * 3) {
        const obsProse = Math.max(0.5 * sumProse, sumProse + deltaLines);
        proseNum += obsProse;
        proseDen += sumProse;
      } else if (proseShare <= 0.3 && sumVerse >= box.linesPerPage * 3) {
        const obsVerse = Math.max(0.5 * sumVerse, sumVerse + deltaLines);
        verseNum += obsVerse;
        verseDen += sumVerse;
      }
    }
  }
  const quiet = QUIET_SETTING_CAL.get(box.settingKey);
  const clampScale = v => Math.max(0.75, Math.min(1.30, v));
  const proseScale = proseDen > 0
    ? clampScale(proseNum / proseDen)
    : (quiet?.proseW > 0 ? clampScale(quiet.proseScale) : 1);
  const verseScale = verseDen > 0
    ? clampScale(verseNum / verseDen)
    : (quiet?.verseW > 0 ? clampScale(quiet.verseScale) : 1);
  return { proseScale, verseScale, fromPeers: proseDen > 0 || verseDen > 0, fromQuiet: Boolean(quiet) };
}

export function hasSettingCalibration(w) {
  const box = pageBoxOf(w);
  const cal = settingCalibration(w, box);
  return cal.fromPeers || cal.fromQuiet;
}

export function hasQuietSample(w) {
  return Boolean(w?.id && QUIET_BOOK_SAMPLES.has(countKey(w)));
}

/** Record quiet offscreen sample counts for a few chapters of an unopened book without mutating persisted exact caches. */
export function recordQuietSample(w, measuredByIdx) {
  if (!w?.id || !measuredByIdx || !measuredByIdx.size) return;
  const key = countKey(w);
  const box = pageBoxOf(w);
  const chs = chaptersOf(w);
  const shapes = Array.isArray(w.pageShape) && w.pageShape.length === chs.length ? w.pageShape : null;
  let measSum = 0, predSum = 0, proseLines = 0, verseLines = 0, sampledCount = 0;
  for (const [i, n] of measuredByIdx) {
    if (!Number.isInteger(n) || n < 1 || i < 0 || i >= chs.length) continue;
    const parts = chapterLineParts(shapes ? shapes[i] : null, chs[i].chars, i, box, (chs[i].label || '').length);
    measSum += n;
    predSum += estimateChapterFromParts(parts, box.linesPerPage);
    proseLines += parts.proseLines;
    verseLines += parts.verseLines;
    sampledCount++;
  }
  if (!sampledCount || predSum <= 0) return;
  const rawScale = Math.max(0.72, Math.min(1.38, measSum / predSum));
  const weight = Math.min(1, measSum / 14);
  QUIET_BOOK_SAMPLES.set(key, { byIdx: new Map(measuredByIdx), scale: 1 * (1 - weight) + rawScale * weight });
  if (QUIET_BOOK_SAMPLES.size > 64) QUIET_BOOK_SAMPLES.delete(QUIET_BOOK_SAMPLES.keys().next().value);

  const content = proseLines + verseLines;
  if (content > 0 && measSum >= 4) {
    const deltaLines = (measSum - predSum) * box.linesPerPage;
    const prev = QUIET_SETTING_CAL.get(box.settingKey) || { proseScale: 1, verseScale: 1, proseW: 0, verseW: 0 };
    if (proseLines / content >= 0.7 && proseLines >= box.linesPerPage * 2) {
      const obs = Math.max(0.75, Math.min(1.30, Math.max(0.5 * proseLines, proseLines + deltaLines) / proseLines));
      const nextW = prev.proseW + measSum;
      prev.proseScale = (prev.proseScale * prev.proseW + obs * measSum) / nextW;
      prev.proseW = nextW;
    } else if (proseLines / content <= 0.3 && verseLines >= box.linesPerPage * 2) {
      const obs = Math.max(0.75, Math.min(1.30, Math.max(0.5 * verseLines, verseLines + deltaLines) / verseLines));
      const nextW = prev.verseW + measSum;
      prev.verseScale = (prev.verseScale * prev.verseW + obs * measSum) / nextW;
      prev.verseW = nextW;
    }
    QUIET_SETTING_CAL.set(box.settingKey, prev);
    if (QUIET_SETTING_CAL.size > 24) QUIET_SETTING_CAL.delete(QUIET_SETTING_CAL.keys().next().value);
  }
}

/** Per-chapter structural estimate for a work at the current setting, calibrated by counted peer books or quiet samples. */
export function estimateWorkChapters(w, { exact = null } = {}) {
  const chs = chaptersOf(w);
  const box = pageBoxOf(w);
  const shapes = Array.isArray(w?.pageShape) && w.pageShape.length === chs.length ? w.pageShape : null;
  const cal = settingCalibration(w, box);
  const sample = QUIET_BOOK_SAMPLES.get(countKey(w)) || null;
  const partsList = chs.map((c, i) => chapterLineParts(shapes ? shapes[i] : null, c.chars, i, box, (c.label || '').length));

  // If this book itself already has some measured exact chapters (e.g. while reading in Reader), refine from them.
  let ownScale = 1;
  if (Array.isArray(exact) && exact.length === chs.length) {
    let obsSum = 0, predSum = 0;
    for (let i = 0; i < chs.length; i++) {
      const n = exact[i];
      if (Number.isInteger(n) && n >= 2) {
        obsSum += n;
        predSum += estimateChapterFromParts(partsList[i], box.linesPerPage, cal);
      }
    }
    if (obsSum >= 3 && predSum > 0) {
      const obs = Math.max(0.72, Math.min(1.38, obsSum / predSum));
      const weight = Math.min(1, obsSum / 14);
      ownScale = 1 * (1 - weight) + obs * weight;
    }
  } else if (sample) {
    ownScale = sample.scale;
  }

  return chs.map((_, i) => {
    if (Array.isArray(exact) && Number.isInteger(exact[i]) && exact[i] >= 1) return exact[i];
    if (sample?.byIdx.has(i)) return sample.byIdx.get(i);
    return estimateChapterFromParts(partsList[i], box.linesPerPage, {
      proseScale: cal.proseScale * ownScale,
      verseScale: cal.verseScale * ownScale,
    });
  });
}

export function calibratedCpp(chars, exact, baseCpp) {
  let sumChars = 0, sumBody = 0;
  for (let i = 0; i < chars.length; i++) {
    const n = exact[i];
    if (Number.isInteger(n) && n >= 2) {
      sumChars += Math.max(1, Number(chars[i]) || 1);
      sumBody += Math.max(0.5, n - (i === 0 ? 0.55 : 0.30));
    }
  }
  if (sumBody < 2) return baseCpp;
  const obs = Math.max(baseCpp * 0.5, Math.min(baseCpp * 1.8, sumChars / sumBody));
  const w = Math.min(1, sumBody / 12);
  return baseCpp * (1 - w) + obs * w;
}

export function lastCount(w, length) {
  const rows = globalThis.ALEXANDRIA_PAGE_COUNTS;
  if (!Array.isArray(rows) || !w?.id) return null;
  const key = countKey(w);
  const exact = rows.find(r => r.id === w.id && r.key === key && r.pages.length === length);
  if (exact) return exact;
  return rows.find(r => r.id === w.id && r.pages.length === length) || null;
}

export function cachedCount(w, length, layout) {
  const key = countKey(w);
  const rows = globalThis.ALEXANDRIA_PAGE_COUNTS;
  if (!Array.isArray(rows) || !w?.id) return null;
  const exact = rows.find(r => r.id === w.id && r.key === key &&
    (!layout || layout === r.layout) && r.pages.length === length);
  if (exact || layout) return exact || null;
  return rows.find(r => r.id === w.id && r.pages.length === length) || null;
}

function cachedChunkHeadingPage(textId, blockId, expectedTotal) {
  if (!textId || !blockId) return 0;
  const cuts = globalThis.ALEXANDRIA_CHUNK_CUTS;
  if (!Array.isArray(cuts)) return 0;
  const prefix = `${textId}|`;
  let fallback = 0;
  for (const row of cuts) {
    if (!row || typeof row.key !== 'string' || !row.key.startsWith(prefix) || !Array.isArray(row.headingPages)) continue;
    const hit = row.headingPages.find(pair => Array.isArray(pair) && pair[0] === blockId && Number.isInteger(pair[1]) && pair[1] >= 1);
    if (!hit) continue;
    const last = Array.isArray(row.chunks) && row.chunks.at(-1);
    const rowTotal = last ? (last[5] + last[7]) : 0;
    if (expectedTotal && rowTotal === expectedTotal) return hit[1];
    if (!fallback) fallback = hit[1];
  }
  return fallback;
}

export function keepCount(row) {
  if (!save) return;
  const rows = globalThis.ALEXANDRIA_PAGE_COUNTS || [];
  globalThis.ALEXANDRIA_PAGE_COUNTS = [row, ...rows.filter(r => r.id !== row.id || r.key !== row.key)].slice(0, 256);
  save(row).catch(() => {}); // A missing cache is rebuilt on the next visit.
}

/** Compute block positions, indices, and weighted character spans for a chapter. */
export function buildBlockPositions(blocks, { chapterIndex = 0 } = {}) {
  if (!Array.isArray(blocks) || !blocks.length) return null;
  // Account for chapter opening heading space and non-prose blocks (verse, headings, pictures).
  const headWeight = chapterIndex === 0 ? 700 : 420;
  let total = headWeight;
  const rawLens = [];
  const weights = blocks.map(b => {
    if (!b || b.duplicateTitle) { rawLens.push(0); return 0; }
    const txt = Array.isArray(b.lines)
      ? b.lines.map(l => (typeof l === 'string' ? l : l?.text || '')).join('\n')
      : String(b.text || '');
    rawLens.push(txt.length);
    let w;
    if (b.kind === 'h') w = Math.max(180, txt.length);
    else if (b.picture || b.kind === 'fig' || b.kind === 'pdf-page') w = 650;
    else if (Array.isArray(b.lines)) w = Math.max(80, b.lines.length * 55);
    else w = Math.max(1, txt.length);
    total += w;
    return w;
  });
  const byId = new Map();
  const indexById = new Map();
  const spanById = new Map();
  let acc = headWeight;
  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i];
    if (b?.id) {
      indexById.set(b.id, i);
      byId.set(b.id, (acc + weights[i] * 0.5) / Math.max(1, total));
      spanById.set(b.id, { start: acc, weight: weights[i], chars: rawLens[i] });
    }
    acc += weights[i];
  }
  return { total, byId, indexById, spanById };
}

/** Build a pure whole-book page model matching Reader's book-pages.js. */
export function createBookPageModel(w) {
  const chapters = chaptersOf(w);
  const scanOnly = !!(w.scanned && !w.machineReading);
  const cached = !scanOnly ? cachedCount(w, chapters.length) : null;
  const rawPages = Number(w.pages);
  const hasExplicitPages = Number.isFinite(rawPages) && rawPages > 0;
  const hasChapterChars = chapters.some(c => c.chars > 0);
  const hasPages = Boolean(cached || hasChapterChars || hasExplicitPages);

  let counts;
  let exactCounts = [];
  let complete = false;
  if (!hasPages) {
    counts = [];
  } else if (cached) {
    const exact = Array.isArray(cached.exact) && cached.exact.length === chapters.length ? cached.exact : [];
    const savedPages = Array.isArray(cached.pages) && cached.pages.length === chapters.length ? cached.pages : [];
    exactCounts = exact;
    complete = exact.length === chapters.length && exact.every(n => Number.isInteger(n) && n >= 1);
    const est = complete ? null : estimateWorkChapters(w, { exact });
    counts = chapters.map((_, i) => {
      if (complete) return exact[i];
      // While counting is incomplete, prefer the Reader's displayed per-chapter counts so Library and Reader agree.
      const p = savedPages[i];
      if (Number.isInteger(p) && p >= 1) return p;
      const n = exact[i];
      if (Number.isInteger(n) && n >= 1) return n;
      return est ? est[i] : 1;
    });
  } else if (scanOnly || !chapters.length || !hasChapterChars) {
    // Picture-only scan or metadata-only work: respect the work's own page count.
    const totalFallback = Math.max(1, Math.round(rawPages || 1));
    if (!chapters.length) {
      counts = [];
    } else {
      const per = totalFallback / chapters.length;
      counts = chapters.map((_, i) => Math.max(1, Math.round((i + 1) * per) - Math.round(i * per)));
    }
    complete = scanOnly && hasExplicitPages;
    if (complete) exactCounts = counts.slice();
  } else {
    // Structural length+verse+heading+picture estimate, calibrated by counted peer books or quiet samples.
    counts = estimateWorkChapters(w);
  }

  let acc = 0;
  const starts = [];
  for (let i = 0; i < counts.length; i++) {
    starts.push(acc + 1);
    acc += counts[i];
  }
  const total = hasPages ? Math.max(1, acc || Math.round(rawPages || 1)) : 0;

  const byId = new Map();
  const entries = chapters.map((c, i) => {
    const pages = counts[i] || 1;
    const startPage = starts[i] || 1;
    const f0 = total ? (startPage - 1) / total : 0;
    const f1 = total ? (startPage - 1 + pages) / total : 0;
    const item = { ...c, index: i, pages, startPage, f0, f1 };
    byId.set(c.id, item);
    return item;
  });

  const clamp01 = v => Math.max(0, Math.min(1, Number(v) || 0));

  function chapterStart(idOrIdx) {
    const c = typeof idOrIdx === 'number' ? entries[idOrIdx] : byId.get(idOrIdx);
    return c ? c.startPage : 1;
  }

  function chapterPages(idOrIdx) {
    const c = typeof idOrIdx === 'number' ? entries[idOrIdx] : byId.get(idOrIdx);
    return c ? c.pages : 1;
  }

  function isChapterStartExact(idOrIdx) {
    if (complete) return true;
    const c = typeof idOrIdx === 'number' ? entries[idOrIdx] : byId.get(idOrIdx);
    if (!c) return false;
    if (c.index === 0) return true;
    for (let i = 0; i < c.index; i++) {
      if (!(Number.isInteger(exactCounts[i]) && exactCounts[i] >= 1)) return false;
    }
    return true;
  }

  function isHeadingPageExact(hd) {
    if (!hd) return false;
    const ch = (hd.textId || hd.id) ? byId.get(hd.textId || hd.id) : null;
    if (!ch || !isChapterStartExact(ch.index)) return false;
    if (hd.opening || ch.pages <= 1) return true;
    if (hd.blockId) {
      if (cachedChunkHeadingPage(ch.id, hd.blockId, ch.pages) >= 1) return true;
      if (breakPageFor(ch.id, hd.blockId, 0) >= 1) return true;
    }
    return false;
  }

  function pageForFraction(frac) {
    if (!hasPages) return 0;
    const f = clamp01(frac);
    return Math.max(1, Math.min(total, Math.floor(f * (total - 0.0001)) + 1));
  }

  function chapterAtFraction(frac) {
    if (!entries.length) return null;
    const f = clamp01(frac);
    const page = pageForFraction(f);
    let lo = 0, hi = entries.length - 1, found = entries[0];
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const c = entries[mid];
      if (page >= c.startPage && page < c.startPage + c.pages) { found = c; break; }
      if (page < c.startPage) hi = mid - 1;
      else { found = c; lo = mid + 1; }
    }
    const span = Math.max(1e-6, found.f1 - found.f0);
    const within = clamp01((f - found.f0) / span);
    return { chapter: found, page, within };
  }

  function locateAnnotation(a, idx, allLen, { blockPositions = null, maxBlockByChapter = null, breaksByChapter = null } = {}) {
    const ch = a.textId ? byId.get(a.textId) : null;
    if (!ch) {
      const f = allLen > 1 ? idx / (allLen - 1) : 0.15;
      return { f, page: pageForFraction(f), chapter: null };
    }
    const bp = blockPositions?.get(ch.id);
    const blkRaw = String(a.target || '').split(':')[1] || '';
    const blkNum = parseInt(blkRaw.replace(/^b/i, ''), 10);
    let blockIdx = bp?.indexById?.has(a.target) ? bp.indexById.get(a.target) : null;
    if (blockIdx == null && Number.isFinite(blkNum) && blkNum > 0) blockIdx = blkNum - 1;
    const off = Math.max(0, Number(a.start) || 0);

    // Prefer exact page-break boundaries recorded by the Reader (or measured offscreen at the same layout).
    const chBreaks = breaksByChapter?.get(ch.id) || cached?.breaks?.[ch.id];
    if (Array.isArray(chBreaks) && Number.isInteger(blockIdx) && blockIdx >= 0) {
      let localCol = 0;
      for (let i = 0; i < chBreaks.length; i++) {
        const [bi, bo] = chBreaks[i];
        if (blockIdx > bi || (blockIdx === bi && off >= bo)) localCol = i + 1;
        else break;
      }
      const chPages = Math.max(1, chBreaks.length + 1);
      const localIdx = Math.min(chPages - 1, localCol);
      const page = ch.startPage + localIdx;
      // Place f inside this page's slice ordered by (blockIdx, off) so multiple notes on the same page stay in reading order.
      const prevBreak = localCol > 0 ? chBreaks[localCol - 1] : [0, 0];
      const nextBreak = localCol < chBreaks.length ? chBreaks[localCol] : null;
      let intra = 0.5;
      if (nextBreak) {
        const spanBlocks = Math.max(1, (nextBreak[0] - prevBreak[0]) * 1000 + (nextBreak[1] - prevBreak[1]));
        const curPos = Math.max(0, (blockIdx - prevBreak[0]) * 1000 + (off - prevBreak[1]));
        intra = Math.max(0.05, Math.min(0.95, curPos / spanBlocks));
      } else {
        const tailBlocks = Math.max(1, (bp?.indexById?.size || (blockIdx + 2)) - prevBreak[0]);
        intra = Math.max(0.05, Math.min(0.95, ((blockIdx - prevBreak[0]) + Math.min(0.9, off / 1000)) / tailBlocks));
      }
      const within = (localIdx + intra) / chPages;
      const f = ch.f0 + (ch.f1 - ch.f0) * within;
      return { f, page, chapter: ch, exact: isChapterStartExact(ch.index) };
    }

    const span = bp?.spanById?.get(a.target);
    let within;
    if (span) {
      const charFrac = span.chars > 0 ? Math.max(0, Math.min(1, off / span.chars)) : 0.5;
      within = Math.max(0, Math.min(0.9999, (span.start + span.weight * charFrac) / Math.max(1, bp.total)));
    } else if (typeof bp?.byId?.get(a.target) === 'number') {
      within = Math.max(0, Math.min(0.9999, bp.byId.get(a.target)));
    } else {
      const seenMax = maxBlockByChapter?.get(ch.id) || 0;
      const estBlocks = Math.max(6, seenMax, Math.round((ch.chars || 1200) / 360));
      within = Number.isFinite(blkNum) && blkNum > 0
        ? Math.max(0.005, Math.min(0.995, (blkNum - 0.5) / estBlocks))
        : 0.25;
    }
    const f = ch.f0 + (ch.f1 - ch.f0) * within;
    const page = ch.startPage + Math.min(ch.pages - 1, Math.floor(within * ch.pages));
    return { f, page, chapter: ch, exact: ch.pages <= 1 && isChapterStartExact(ch.index) };
  }

  function breakPageFor(textId, blockId, offset = 0) {
    const ch = textId ? byId.get(textId) : null;
    if (!ch || !blockId) return 0;
    const chBreaks = cached?.breaks?.[ch.id];
    if (!Array.isArray(chBreaks)) return 0;
    const blkRaw = String(blockId).split(':')[1] || '';
    const blkNum = parseInt(blkRaw.replace(/^b/i, ''), 10);
    if (!Number.isFinite(blkNum) || blkNum <= 0) return 0;
    const blockIdx = blkNum - 1;
    const off = Math.max(0, Number(offset) || 0);
    let localCol = 0;
    for (let i = 0; i < chBreaks.length; i++) {
      const [bi, bo] = chBreaks[i];
      if (blockIdx > bi || (blockIdx === bi && off >= bo)) localCol = i + 1;
      else break;
    }
    return ch.startPage + Math.min(ch.pages - 1, localCol);
  }

  function headingPage(hd) {
    if (!hasPages || !hd) return 1;
    const ch = hd.textId ? byId.get(hd.textId) : null;
    if (ch && hd.blockId) {
      const fromChunk = cachedChunkHeadingPage(ch.id, hd.blockId, ch.pages);
      if (fromChunk >= 1) return Math.min(total, ch.startPage + Math.min(ch.pages - 1, fromChunk - 1));
      const fromBreak = breakPageFor(ch.id, hd.blockId, 0);
      if (fromBreak >= 1) return Math.min(total, fromBreak);
    }
    if (ch) {
      const frac = Number.isFinite(hd.frac) ? clamp01(hd.frac) : 0;
      return ch.startPage + Math.min(ch.pages - 1, Math.floor(Math.min(0.9999, frac) * ch.pages));
    }
    return pageForFraction(Number.isFinite(hd.bookFrac) ? hd.bookFrac : 0);
  }

  function pageForPlace(place, fallbackProgress = 0) {
    if (!hasPages) return { page: 0, frac: clamp01(fallbackProgress), exact: false };
    if (place?.end) return { page: total, frac: 1, exact: complete };
    const ch = place?.textId ? byId.get(place.textId) : null;
    if (ch) {
      if (!place.block && !(place.at > 0)) {
        const page = Math.min(total, ch.startPage);
        return { page, frac: total > 1 ? (page - 1) / (total - 1) : 0, exact: isChapterStartExact(ch.index) };
      }
      if (place.block) {
        const fromBreak = breakPageFor(ch.id, place.block, place.at || 0);
        if (fromBreak >= 1) {
          const page = Math.min(total, fromBreak);
          return { page, frac: total > 1 ? (page - 1) / (total - 1) : 0, exact: isChapterStartExact(ch.index) };
        }
      }
      if (place.certain && Number.isInteger(place.page) && place.page >= ch.startPage && place.page < ch.startPage + ch.pages &&
        (!cached?.layout || !place.layout || place.layout === cached.layout)) {
        const page = Math.min(total, place.page);
        return { page, frac: total > 1 ? (page - 1) / (total - 1) : 0, exact: true };
      }
      let within = 0;
      if (typeof place.book === 'number' && Number.isFinite(place.book)) {
        let totalChars = 0, beforeChars = 0;
        for (const c of entries) {
          const len = Math.max(1, c.chars || 1);
          if (c.index < ch.index) beforeChars += len;
          totalChars += len;
        }
        const chShare = Math.max(1, ch.chars || 1) / Math.max(1, totalChars);
        within = clamp01((place.book - beforeChars / Math.max(1, totalChars)) / chShare);
      }
      const local = ch.pages > 1 ? Math.min(ch.pages - 1, Math.round(within * (ch.pages - 1))) : 0;
      const page = Math.min(total, ch.startPage + local);
      const frac = total > 1 ? (page - 1) / (total - 1) : clamp01(ch.f0 + (ch.f1 - ch.f0) * within);
      return { page, frac, exact: ch.pages <= 1 && isChapterStartExact(ch.index) };
    }
    const f = clamp01(fallbackProgress);
    return { page: pageForFraction(f), frac: f, exact: complete };
  }

  return {
    workId: w?.id || '',
    key: countKey(w),
    chapters: entries,
    total,
    hasPages,
    complete,
    scanOnly,
    cachedLayout: cached?.layout || '',
    cachedBreaks: cached?.breaks || null,
    byId,
    formatPage,
    chapterStart,
    chapterPages,
    isChapterStartExact,
    isHeadingPageExact,
    breakPageFor,
    headingPage,
    pageForFraction,
    pageForPlace,
    chapterAtFraction,
    locateAnnotation,
  };
}

createBookPageModel.keyOf = (w) => {
  if (!w || typeof w !== 'object') return '';
  const key = countKey(w);
  const rows = globalThis.ALEXANDRIA_PAGE_COUNTS;
  const c = Array.isArray(rows) ? (rows.find(r => r.id === w.id && r.key === key) || rows.find(r => r.id === w.id)) : null;
  const sum = c?.pages ? c.pages.reduce((s, n) => s + (n || 0), 0) : 0;
  const br = c?.breaks ? Object.keys(c.breaks).length : 0;
  return `${key}|${c ? `${c.layout}:${c.pages.length}:${sum}:${c.exact?.filter(Boolean).length || 0}:${br}` : ''}`;
};
createBookPageModel.globalKey = () => JSON.stringify([settings(''), globalThis.ALEXANDRIA_PAGE_COUNTS?.length || 0]);
