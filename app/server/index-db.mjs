import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { DatabaseSync } from 'node:sqlite';
import { ensureDir, slugify, todayIso, wordCount } from './fs-atomic.mjs';

export const SCHEMA_VERSION = 2;
export const INDEX_DIR_NAME = '.alexandria';
export const INDEX_FILE_NAME = 'index.db';

const AGENT_IDS = ['claude', 'codex', 'antigravity'];
const MEMORY_SUBDIRS = ['yours', 'her'];
const LINKED_NOTE_EXTS = new Set(['.md', '.txt']);

const SPINE_PALETTE = [
  '#3d4c53', '#6b443a', '#4a5a49', '#5c4f63',
  '#7a5b3e', '#3b4958', '#6e3e3e', '#4f5d52',
  '#594c3f', '#484e5e', '#715044', '#3e544f',
  '#634852', '#52503e', '#44535c', '#6b563c',
];

const HEIGHT_BY_FORMAT = {
  'trade paperback': 229,
  paperback: 198,
  'small hardback': 178,
  hardback: 234,
  'slim hardback': 190,
  folio: 330,
  boxed: 250,
  'slim paperback': 190,
  pamphlet: 210,
  scans: 297,
  epub: 216,
};

const STAT_CONCURRENCY = 64;
const BOOK_BATCH_SIZE = 16;
const WATCH_DEBOUNCE_MS = 50;

// ---------- Pure normalization helpers (shared with archive.mjs) ----------

export function fnv1a(str) {
  let h = 2166136261;
  const s = String(str || '');
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function naturalSort(a, b) {
  return String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: 'base' });
}

export function computeAuthorSort(author) {
  const s = String(author || '').trim();
  if (!s) return 'Unknown';
  if (s.includes(',')) return s;
  const parts = s.split(/\s+/);
  if (parts.length <= 1) return s;
  return `${parts[parts.length - 1]}, ${parts.slice(0, -1).join(' ')}`;
}

export function computeShortTitle(title) {
  const s = String(title || '').trim();
  if (!s) return 'Untitled';
  const short = s.split(/[;:(]/)[0].replace(/,\s*$/, '').trim();
  return short || s;
}

export function splitParagraphs(text) {
  const trimmed = String(text || '').trim();
  return trimmed ? trimmed.split(/\r?\n\s*\r?\n/).map((p) => p.trim()).filter(Boolean) : [];
}

function parseYamlScalar(raw) {
  const v = raw.trim();
  if (!v || v === 'null' || v === '~') return null;
  if (v === 'true') return true;
  if (v === 'false') return false;
  if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
    const inner = v.slice(1, -1);
    return v.startsWith('"') ? inner.replace(/\\"/g, '"').replace(/\\\\/g, '\\') : inner.replace(/''/g, "'");
  }
  if (v.startsWith('[') && v.endsWith(']')) {
    const inner = v.slice(1, -1).trim();
    if (!inner) return [];
    return inner.split(',').map((item) => parseYamlScalar(item)).filter((item) => item !== null && item !== '');
  }
  return v;
}

export function parseFrontMatter(raw) {
  const text = String(raw || '');
  const match = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(text);
  if (!match) return { fm: {}, body: text };

  const fm = {};
  const lines = match[1].split(/\r?\n/);
  let currentListKey = null;

  for (const line of lines) {
    if (!line.trim() || line.trim().startsWith('#')) continue;
    const listMatch = /^\s*-\s+(.*)$/.exec(line);
    if (listMatch && currentListKey) {
      if (!Array.isArray(fm[currentListKey])) fm[currentListKey] = [];
      const val = parseYamlScalar(listMatch[1]);
      if (val !== null && val !== '') fm[currentListKey].push(val);
      continue;
    }
    const kvMatch = /^([A-Za-z0-9_-]+)\s*:\s*(.*)$/.exec(line);
    if (kvMatch) {
      const key = kvMatch[1];
      const rest = kvMatch[2].trim();
      if (rest === '') {
        fm[key] = [];
        currentListKey = key;
      } else {
        fm[key] = parseYamlScalar(rest);
        currentListKey = null;
      }
    }
  }

  return { fm, body: text.slice(match[0].length) };
}

export function normalizeBlocksAndFootnotes(textId, rawBlocks, rawFootnotes) {
  const footnotes = (Array.isArray(rawFootnotes) ? rawFootnotes : []).map((f, idx) => {
    const paragraphs = Array.isArray(f.paragraphs)
      ? f.paragraphs.map((p) => String(p))
      : (f.text != null ? splitParagraphs(String(f.text)) : []);
    const {
      id: _fId, mark: _fMark, block: _fBlock, paragraphs: _fParas, text: _fText,
      ...extraFn
    } = f;
    return {
      ...extraFn,
      id: f.id || `${textId}:fn${idx + 1}`,
      mark: f.mark != null ? String(f.mark) : String(idx + 1),
      block: f.block || null,
      paragraphs,
      ...(f.em ? { em: f.em } : {}),
    };
  });

  const fnByBlock = new Map();
  for (const fn of footnotes) {
    if (fn.block) {
      if (!fnByBlock.has(fn.block)) fnByBlock.set(fn.block, []);
      fnByBlock.get(fn.block).push(fn.id);
    }
  }

  const blocks = (Array.isArray(rawBlocks) ? rawBlocks : []).map((b, idx) => {
    const n = b.n != null ? b.n : idx + 1;
    const id = b.id || `${textId}:${n}`;
    const linkedFns = fnByBlock.get(id) || (Array.isArray(b.fn) ? b.fn : []);
    const {
      id: _bId, n: _bN, type: _bType, kind: _bKind, text: _bText, lines: _bLines,
      speaker: _bSpeaker, em: _bEm, fn: _bFn,
      ...extraBlock
    } = b;

    if (b.kind === 'verse' || b.type === 'stanza') {
      const lines = Array.isArray(b.lines)
        ? b.lines.map((l, li) => (typeof l === 'string' ? { n: li + 1, text: l } : { n: l.n != null ? l.n : li + 1, text: String(l.text || '') }))
        : String(b.text || '').split('\n').map((t, li) => ({ n: li + 1, text: t }));
      const text = b.text != null ? String(b.text) : lines.map((l) => l.text).join('\n');
      return {
        ...extraBlock,
        id,
        n,
        type: 'stanza',
        kind: 'verse',
        text,
        lines,
        ...(b.em ? { em: b.em } : {}),
        ...(linkedFns.length ? { fn: linkedFns } : {}),
      };
    }

    if (b.type === 'speech') {
      return {
        ...extraBlock,
        id,
        n,
        type: 'speech',
        kind: b.kind || 'p',
        speaker: b.speaker || '',
        text: String(b.text || ''),
        ...(b.em ? { em: b.em } : {}),
        ...(linkedFns.length ? { fn: linkedFns } : {}),
      };
    }

    return {
      ...extraBlock,
      id,
      n,
      type: b.type || 'para',
      kind: b.kind || 'p',
      text: String(b.text || ''),
      ...(b.em ? { em: b.em } : {}),
      ...(linkedFns.length ? { fn: linkedFns } : {}),
    };
  });

  return { blocks, footnotes };
}

function normalizeAgentEntry(agentId, category, entry, idx) {
  const kindMap = {
    understanding: 'understanding',
    interpretations: 'interpretation',
    interpretation: 'interpretation',
    hypotheses: 'hypothesis',
    hypothesis: 'hypothesis',
    research: 'research',
  };
  const singularKind = kindMap[category] || 'understanding';
  const prefix = { claude: 'cl', codex: 'cx', antigravity: 'ag' }[agentId] || agentId.slice(0, 2);
  const kindChar = { understanding: 'u', interpretation: 'i', hypothesis: 'h', research: 'r' }[singularKind] || 'u';
  const id = entry.id || `${prefix}-${kindChar}-${String(idx + 1).padStart(2, '0')}`;

  if (singularKind === 'understanding') {
    return {
      ...entry,
      id,
      agent: agentId,
      kind: 'understanding',
      title: entry.title || 'Observation',
      text: entry.text || '',
      updated: entry.updated || entry.date || todayIso(),
      revisions: Array.isArray(entry.revisions) ? entry.revisions : [],
    };
  }
  if (singularKind === 'interpretation') {
    return {
      ...entry,
      id,
      agent: agentId,
      kind: 'interpretation',
      target: entry.target || null,
      title: entry.title || 'Reading',
      text: entry.text || '',
      date: entry.date || todayIso(),
      confidence: typeof entry.confidence === 'number' ? entry.confidence : 0.5,
    };
  }
  if (singularKind === 'hypothesis') {
    return {
      ...entry,
      id,
      agent: agentId,
      kind: 'hypothesis',
      claim: entry.claim || entry.title || '',
      confidence: typeof entry.confidence === 'number' ? entry.confidence : 0.5,
      status: entry.status || 'open',
      created: entry.created || entry.date || todayIso(),
      evidence: Array.isArray(entry.evidence) ? entry.evidence : [],
      history: Array.isArray(entry.history) ? entry.history : [],
      ...(entry.human ? { human: entry.human } : {}),
    };
  }
  return {
    ...entry,
    id,
    agent: agentId,
    kind: 'research',
    question: entry.question || entry.title || '',
    date: entry.date || todayIso(),
    summary: entry.summary || entry.text || '',
    findings: Array.isArray(entry.findings) ? entry.findings : [],
    sources: Array.isArray(entry.sources) ? entry.sources : [],
  };
}

function bucketForEntry(entry, filename) {
  const raw = String(entry?.kind || '').toLowerCase();
  if (raw === 'understanding') return 'understanding';
  if (raw === 'interpretation' || raw === 'interpretations') return 'interpretations';
  if (raw === 'hypothesis' || raw === 'hypotheses') return 'hypotheses';
  if (raw === 'research') return 'research';

  const base = path.basename(filename, '.jsonl').toLowerCase();
  if (base.includes('interpret')) return 'interpretations';
  if (base.includes('hypothes')) return 'hypotheses';
  if (base.includes('research')) return 'research';
  return 'understanding';
}

function extractPlainBlocksText(blocks, footnotes) {
  const parts = [];
  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i];
    if (b.lines) {
      parts.push(b.lines.map((l) => l.text).join('\n'));
    } else if (b.text) {
      parts.push(b.text);
    }
    if (b.caption) parts.push(String(b.caption));
    if (b.alt) parts.push(String(b.alt));
    if (b.attribution) parts.push(String(b.attribution));
    if (Array.isArray(b.headers) && b.headers.length) parts.push(b.headers.join(' '));
    if (Array.isArray(b.rows)) {
      for (const row of b.rows) {
        if (Array.isArray(row)) parts.push(row.join(' '));
      }
    }
  }
  for (let i = 0; i < footnotes.length; i++) {
    const fn = footnotes[i];
    if (fn.paragraphs && fn.paragraphs.length) {
      parts.push(fn.paragraphs.join('\n'));
    }
  }
  return parts.join('\n\n');
}

function normalizeWorkRecord(dirName, meta, totalWorkWords) {
  const workId = meta.id || dirName;
  const h = fnv1a(workId);
  const title = meta.title || dirName;
  const author = meta.author || 'Unknown';
  const format = meta.format || 'paperback';
  const pages = typeof meta.pages === 'number'
    ? meta.pages
    : (totalWorkWords > 0 ? Math.max(16, Math.round(totalWorkWords / 280)) : 200);
  const baseHeight = HEIGHT_BY_FORMAT[String(format).toLowerCase()] || 216;
  const heightMm = typeof meta.heightMm === 'number' ? meta.heightMm : baseHeight + (h % 9) - 4;
  const spineMm = typeof meta.spineMm === 'number'
    ? meta.spineMm
    : (format === 'scans' ? 0 : Math.max(8, Math.min(64, Math.round(pages * 0.055 + 4))));
  const spineColor = meta.spineColor || SPINE_PALETTE[h % SPINE_PALETTE.length];
  const yearNum = typeof meta.year === 'number' && Number.isFinite(meta.year)
    ? meta.year
    : (meta.year != null && meta.year !== '' && !Number.isNaN(Number(meta.year)) ? Number(meta.year) : null);
  const yearLabel = typeof meta.yearLabel === 'string' && meta.yearLabel.trim()
    ? meta.yearLabel.trim()
    : (yearNum != null ? (yearNum < 0 ? `${-yearNum} BC` : String(yearNum)) : '');
  const passages = Array.isArray(meta.passages) ? meta.passages : [];

  const extraMeta = {};
  for (const key of [
    'cover', 'collections', 'tags', 'sourceFormat', 'sourceFilename', 'sourceHash',
    'fingerprint', 'dir', 'toc', 'startTextId', 'pageCount', 'scanned',
    'hasTextLayer', 'pageSizes',
  ]) {
    if (meta[key] !== undefined) extraMeta[key] = meta[key];
  }

  return {
    id: workId,
    title,
    short: meta.short || computeShortTitle(title),
    ...(meta.subtitle ? { subtitle: meta.subtitle } : {}),
    ...(meta.originalTitle ? { originalTitle: meta.originalTitle } : {}),
    author,
    authorSort: meta.authorSort || computeAuthorSort(author),
    year: yearNum,
    yearLabel,
    translator: meta.translator ?? null,
    translationYear: meta.translationYear ?? null,
    language: meta.language || 'English',
    originalLanguage: meta.originalLanguage || meta.language || 'English',
    kind: meta.kind || 'book',
    subjects: Array.isArray(meta.subjects) ? meta.subjects : [],
    motifs: Array.isArray(meta.motifs) ? meta.motifs : [],
    acquired: meta.acquired || todayIso(),
    lastOpened: meta.lastOpened ?? null,
    status: meta.status || 'reading',
    progress: typeof meta.progress === 'number' ? meta.progress : 0,
    timesRead: typeof meta.timesRead === 'number' ? meta.timesRead : 0,
    annotationCount: 0,
    annotationsInCorpus: 0,
    note: meta.note || '',
    edition: meta.edition || 'EPUB',
    pages,
    format,
    heightMm,
    spineMm,
    spineColor,
    rights: meta.rights || 'personal copy',
    quotable: meta.quotable !== undefined ? Boolean(meta.quotable) : true,
    textSource: meta.textSource ?? null,
    anchorTexts: [],
    passages,
    ...extraMeta,
    _hasExplicitPages: typeof meta.pages === 'number',
    _hasExplicitSpineMm: typeof meta.spineMm === 'number',
  };
}

function normalizeTextRecord(workMeta, dirName, fileName, seq, ch) {
  const workId = workMeta.id || dirName;
  const title = workMeta.title || dirName;
  const author = workMeta.author || 'Unknown';
  const chNum = ch.n != null ? ch.n : seq + 1;
  const slugPart = workId.replace(/^w-/, '');
  const textId = ch.id || `t-${slugPart}-${chNum}`;
  const { blocks, footnotes } = normalizeBlocksAndFootnotes(textId, ch.blocks, ch.footnotes);

  const paragraphs = blocks.filter((b) => b.type === 'para').length;
  const speeches = blocks.filter((b) => b.type === 'speech').length;
  const stanzas = blocks.filter((b) => b.type === 'stanza').length;
  const lines = blocks.reduce((acc, b) => acc + (b.lines ? b.lines.length : 0), 0);
  const words = typeof ch.words === 'number'
    ? ch.words
    : blocks.reduce((acc, b) => acc + wordCount(b.lines ? b.lines.map((l) => l.text) : b.text), 0);
  const chars = typeof ch.chars === 'number'
    ? ch.chars
    : blocks.reduce((acc, b) => acc + (b.lines ? b.lines.map((l) => l.text).join('\n').length : String(b.text || '').length), 0);

  const form = ch.form || (stanzas > 0 && paragraphs === 0 ? 'verse' : speeches > 0 && paragraphs === 0 ? 'dialogue' : 'prose');
  const workShort = workMeta.short || computeShortTitle(title);
  const textTitle = ch.title || `Chapter ${chNum}`;
  const textLabel = ch.label || textTitle;
  let textShort = ch.short || `ch. ${chNum}`;
  if (workShort && textShort.startsWith(`${workShort} · `)) {
    textShort = textShort.slice(workShort.length + 3);
  } else if (ch.label && textShort.endsWith(` · ${ch.label}`)) {
    textShort = ch.label;
  } else if (workMeta.originalTitle) {
    const origShort = computeShortTitle(workMeta.originalTitle);
    if (origShort && textShort.startsWith(`${origShort} · `)) {
      textShort = textShort.slice(origShort.length + 3);
    }
  }

  const extraText = {};
  for (const key of [
    'matter', 'depth', 'tocPath', 'dir', 'lang',
    'pageStart', 'pageEnd', 'pageLabelStart', 'pageLabelEnd',
  ]) {
    if (ch[key] !== undefined) extraText[key] = ch[key];
  }

  return {
    id: textId,
    workId,
    dirName,
    fileName,
    seq,
    n: chNum,
    title: textTitle,
    label: textLabel,
    short: textShort,
    form,
    author: ch.author || author,
    translator: ch.translator ?? workMeta.translator ?? null,
    source: ch.source || workMeta.textSource || { name: workMeta.edition || 'EPUB', ebook: null, url: null },
    words,
    chars,
    blockCount: blocks.length,
    paragraphs,
    speeches,
    stanzas,
    lines,
    blocks,
    footnotes,
    extra: extraText,
  };
}

// ---------- File system helpers ----------

async function safeReadDir(dirPath) {
  try {
    return await fsp.readdir(dirPath, { withFileTypes: true });
  } catch (err) {
    if (err && (err.code === 'ENOENT' || err.code === 'ENOTDIR')) return [];
    throw err;
  }
}

async function safeStat(filePath) {
  try {
    return await fsp.stat(filePath);
  } catch (err) {
    if (err && (err.code === 'ENOENT' || err.code === 'ENOTDIR')) return null;
    throw err;
  }
}

async function safeReadText(filePath) {
  try {
    return await fsp.readFile(filePath, 'utf8');
  } catch (err) {
    if (err && err.code === 'ENOENT') return null;
    throw err;
  }
}

async function safeReadJson(filePath) {
  const raw = await safeReadText(filePath);
  if (raw == null) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function parseJsonl(raw) {
  if (raw == null) return [];
  const items = [];
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      items.push(JSON.parse(trimmed));
    } catch {
      // Skip malformed JSONL line so one corrupted line does not break indexing.
    }
  }
  return items;
}

async function mapConcurrent(items, limit, fn) {
  if (!items.length) return [];
  const results = new Array(items.length);
  let nextIdx = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (nextIdx < items.length) {
      const idx = nextIdx++;
      results[idx] = await fn(items[idx], idx);
    }
  });
  await Promise.all(workers);
  return results;
}

function parseLinkedNoteContent(relPath, ext, raw, mtimeMs) {
  const fileName = path.posix.basename(relPath);
  const folder = path.posix.dirname(relPath) === '.' ? '' : path.posix.dirname(relPath);
  const stem = ext ? fileName.slice(0, -ext.length) : fileName;

  let fm = {};
  let body = String(raw || '');
  if (ext === '.md') {
    const parsed = parseFrontMatter(body);
    fm = parsed.fm;
    body = parsed.body;
  }

  const headings = [];
  const blocks = [];
  const tasks = [];
  const rawLinks = [];
  const inlineTags = new Set();

  let inFence = false;
  let codeBlocks = 0;
  let tables = 0;
  let callouts = 0;
  let footnotes = 0;
  let highlights = 0;

  const lines = body.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const lineNo = i + 1;
    const trimmed = line.trim();

    if (/^(`{3,}|~{3,})/.test(trimmed)) {
      if (!inFence) codeBlocks++;
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;

    if (ext === '.md') {
      const hMatch = /^(#{1,6})\s+(.+?)\s*#*$/.exec(trimmed);
      if (hMatch) {
        headings.push({ level: hMatch[1].length, text: hMatch[2].trim(), line: lineNo });
      }

      const taskMatch = /^[-*+]\s+\[([ xX])\]\s+(.*)$/.exec(trimmed);
      if (taskMatch) {
        tasks.push({ done: taskMatch[1].toLowerCase() === 'x', text: taskMatch[2].trim(), line: lineNo });
      }

      const blockMatch = /\s\^([a-zA-Z0-9-]+)\s*$/.exec(line);
      if (blockMatch) {
        blocks.push({ id: blockMatch[1], line: lineNo });
      }

      if (/^>\s*\[![a-zA-Z0-9_-]+\]/.test(trimmed)) callouts++;
      if (/^\|.+\|$/.test(trimmed) && i + 1 < lines.length && /^\|[\s:|-]+\|$/.test(lines[i + 1].trim())) tables++;
      if (/^\[\^[^\]]+\]:/.test(trimmed)) footnotes++;
      if (/==[^=\n]+==/.test(line)) highlights++;

      // Wikilinks & embeds: [[target#heading|^block|alias]] or ![[...]]
      const wikiRe = /(!)?\[\[([^\]\n]+)\]\]/g;
      let wm;
      while ((wm = wikiRe.exec(line)) !== null) {
        const isEmbed = Boolean(wm[1]);
        const inner = wm[2];
        const pipeIdx = inner.indexOf('|');
        const targetPart = (pipeIdx >= 0 ? inner.slice(0, pipeIdx) : inner).trim();
        const alias = pipeIdx >= 0 ? inner.slice(pipeIdx + 1).trim() : null;
        if (!targetPart) continue;
        let targetRaw = targetPart;
        let heading = null;
        let blockId = null;
        const hashIdx = targetPart.indexOf('#');
        if (hashIdx >= 0) {
          targetRaw = targetPart.slice(0, hashIdx).trim();
          const frag = targetPart.slice(hashIdx + 1).trim();
          if (frag.startsWith('^')) blockId = frag.slice(1);
          else if (frag) heading = frag;
        }
        rawLinks.push({
          targetRaw,
          heading,
          blockId,
          alias,
          kind: isEmbed ? 'embed' : 'wikilink',
          line: lineNo,
        });
      }

      // Standard Markdown links: [text](url) (skip images/wikilinks already matched)
      const mdRe = /(?<!!)\[([^\]\n]*)\]\(([^)\n]+)\)/g;
      let mm;
      while ((mm = mdRe.exec(line)) !== null) {
        const alias = mm[1].trim() || null;
        const href = mm[2].trim().replace(/^<|>$/g, '');
        if (!href) continue;
        if (/^(https?:|mailto:|tel:)/i.test(href)) {
          rawLinks.push({ targetRaw: href, heading: null, blockId: null, alias, kind: 'markdown', line: lineNo, external: true });
        } else {
          const [pathPart, frag] = href.split('#');
          let decoded = pathPart;
          try { decoded = decodeURIComponent(pathPart); } catch {}
          rawLinks.push({
            targetRaw: decoded,
            heading: frag && !frag.startsWith('^') ? frag : null,
            blockId: frag && frag.startsWith('^') ? frag.slice(1) : null,
            alias,
            kind: 'markdown',
            line: lineNo,
            external: false,
          });
        }
      }

      // Inline #tags (avoid headings and URL fragments)
      const tagRe = /(?:^|[\s(])#([a-zA-Z][a-zA-Z0-9_/-]*)/g;
      let tm;
      while ((tm = tagRe.exec(line)) !== null) {
        inlineTags.add(tm[1]);
      }
    }
  }

  const fmTags = Array.isArray(fm.tags)
    ? fm.tags.map(String)
    : (typeof fm.tags === 'string' ? fm.tags.split(/[,\s]+/).filter(Boolean) : []);
  const tags = [...new Set([...fmTags, ...inlineTags])];

  const aliases = Array.isArray(fm.aliases)
    ? fm.aliases.map(String)
    : (typeof fm.aliases === 'string' ? [fm.aliases] : (typeof fm.alias === 'string' ? [fm.alias] : []));

  const title = (typeof fm.title === 'string' && fm.title.trim())
    || (headings.length > 0 && headings[0].level === 1 ? headings[0].text : stem);

  const isoFromMtime = new Date(mtimeMs || Date.now()).toISOString().slice(0, 10);
  const created = (typeof fm.created === 'string' && fm.created) || (typeof fm.date === 'string' && fm.date) || isoFromMtime;
  const updated = (typeof fm.updated === 'string' && fm.updated) || isoFromMtime;
  const words = wordCount(body);

  return {
    id: `note:${relPath}`,
    relPath,
    folder,
    fileName,
    ext,
    title,
    created,
    updated,
    words,
    tags,
    aliases,
    headings,
    blocks,
    tasks,
    features: {
      tables,
      callouts,
      footnotes,
      highlights,
      code: codeBlocks,
      canvas: ext === '.canvas' ? 1 : 0,
    },
    meta: fm,
    rawLinks,
    plainText: body,
  };
}

async function walkLinkedNoteFiles(notesRoot) {
  const results = [];
  async function walk(absDir, relPrefix) {
    const entries = await safeReadDir(absDir);
    for (const ent of entries) {
      if (ent.name.startsWith('.') || ent.name.endsWith('.tmp')) continue;
      const abs = path.join(absDir, ent.name);
      const rel = relPrefix ? `${relPrefix}/${ent.name}` : ent.name;
      if (ent.isDirectory()) {
        await walk(abs, rel);
      } else if (ent.isFile()) {
        const ext = path.extname(ent.name).toLowerCase();
        if (LINKED_NOTE_EXTS.has(ext)) {
          results.push({ rel, abs, ext });
        }
      }
    }
  }
  await walk(notesRoot, '');
  results.sort((a, b) => naturalSort(a.rel, b.rel));
  return results;
}

function isSameStat(stat, row) {
  return Boolean(row && stat && row.mtime_ms === stat.mtimeMs && row.size === stat.size);
}

function toPosixRel(relPath) {
  return String(relPath || '').replace(/\\/g, '/').replace(/^\/+/, '');
}

function isIgnoredWatchPath(relPosix) {
  if (!relPosix) return true;
  if (relPosix === INDEX_DIR_NAME || relPosix.startsWith(`${INDEX_DIR_NAME}/`)) return true;
  if (relPosix === 'inbox' || relPosix.startsWith('inbox/')) return true;
  if (relPosix === 'trash' || relPosix.startsWith('trash/')) return true;
  if (relPosix === 'arrangements' || relPosix.startsWith('arrangements/')) return true;
  const base = path.posix.basename(relPosix);
  if (base.startsWith('.') || base.endsWith('.tmp')) return true;
  return false;
}

function isCorruptDbError(err) {
  const msg = String(err?.message || err || '').toLowerCase();
  const code = String(err?.errcode || err?.code || '').toLowerCase();
  return (
    msg.includes('not a database') ||
    msg.includes('malformed') ||
    msg.includes('corrupt') ||
    msg.includes('file is encrypted') ||
    code.includes('corrupt') ||
    code.includes('notadb')
  );
}

function isReadOnlyFsError(err) {
  const code = String(err?.code || '').toUpperCase();
  const msg = String(err?.message || '').toLowerCase();
  return (
    code === 'EACCES' ||
    code === 'EPERM' ||
    code === 'EROFS' ||
    msg.includes('readonly') ||
    msg.includes('read-only') ||
    msg.includes('unable to open database file')
  );
}

// ---------- SQLite Schema ----------

const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS files (
  rel_path TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  entity_id TEXT,
  mtime_ms REAL NOT NULL,
  size INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_files_kind ON files(kind);
CREATE INDEX IF NOT EXISTS idx_files_entity ON files(entity_id);

CREATE TABLE IF NOT EXISTS works (
  id TEXT PRIMARY KEY,
  dir_name TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  short TEXT NOT NULL,
  author TEXT NOT NULL,
  author_sort TEXT NOT NULL,
  year INTEGER,
  year_label TEXT NOT NULL,
  acquired TEXT NOT NULL,
  status TEXT NOT NULL,
  total_words INTEGER NOT NULL DEFAULT 0,
  meta_json TEXT NOT NULL,
  raw_meta_json TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS texts (
  id TEXT PRIMARY KEY,
  work_id TEXT NOT NULL,
  dir_name TEXT NOT NULL,
  file_name TEXT NOT NULL,
  seq INTEGER NOT NULL,
  n INTEGER NOT NULL,
  title TEXT NOT NULL,
  label TEXT NOT NULL,
  short TEXT NOT NULL,
  form TEXT NOT NULL,
  author TEXT NOT NULL,
  translator TEXT,
  source_json TEXT NOT NULL,
  words INTEGER NOT NULL,
  chars INTEGER NOT NULL DEFAULT 0,
  block_count INTEGER NOT NULL,
  paragraphs INTEGER NOT NULL,
  speeches INTEGER NOT NULL,
  stanzas INTEGER NOT NULL,
  lines INTEGER NOT NULL,
  extra_json TEXT NOT NULL DEFAULT '{}',
  UNIQUE(dir_name, file_name)
);
CREATE INDEX IF NOT EXISTS idx_texts_work ON texts(work_id, seq);
CREATE INDEX IF NOT EXISTS idx_texts_dir ON texts(dir_name);

CREATE TABLE IF NOT EXISTS annotations (
  id TEXT PRIMARY KEY,
  file_name TEXT NOT NULL,
  seq INTEGER NOT NULL,
  work_id TEXT NOT NULL,
  text_id TEXT,
  target TEXT NOT NULL,
  target_type TEXT NOT NULL,
  date TEXT NOT NULL,
  kind TEXT NOT NULL,
  quote TEXT NOT NULL,
  note TEXT NOT NULL,
  data_json TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_annotations_file ON annotations(file_name);
CREATE INDEX IF NOT EXISTS idx_annotations_work ON annotations(work_id);
CREATE INDEX IF NOT EXISTS idx_annotations_text ON annotations(text_id);

CREATE TABLE IF NOT EXISTS manuscripts (
  id TEXT PRIMARY KEY,
  dir_name TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  kind TEXT NOT NULL,
  started TEXT NOT NULL,
  words INTEGER NOT NULL DEFAULT 0,
  data_json TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS manuscript_chapters (
  id TEXT PRIMARY KEY,
  manuscript_id TEXT NOT NULL,
  dir_name TEXT NOT NULL,
  n INTEGER NOT NULL,
  file_name TEXT,
  title TEXT NOT NULL,
  words INTEGER NOT NULL,
  last_edited TEXT NOT NULL,
  data_json TEXT NOT NULL,
  raw_text TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_ms_chapters_ms ON manuscript_chapters(manuscript_id, n);
CREATE INDEX IF NOT EXISTS idx_ms_chapters_dir ON manuscript_chapters(dir_name);

CREATE TABLE IF NOT EXISTS memories (
  id TEXT PRIMARY KEY,
  rel_path TEXT NOT NULL UNIQUE,
  file_name TEXT NOT NULL,
  date TEXT NOT NULL,
  kind TEXT NOT NULL,
  title TEXT NOT NULL,
  voice TEXT NOT NULL,
  words INTEGER NOT NULL,
  data_json TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_memories_date ON memories(date, id);

CREATE TABLE IF NOT EXISTS agent_memory (
  id TEXT NOT NULL,
  agent_id TEXT NOT NULL,
  bucket TEXT NOT NULL,
  file_name TEXT NOT NULL,
  seq INTEGER NOT NULL,
  date TEXT NOT NULL,
  title TEXT NOT NULL,
  data_json TEXT NOT NULL,
  PRIMARY KEY (agent_id, id)
);
CREATE INDEX IF NOT EXISTS idx_agent_memory_agent ON agent_memory(agent_id, bucket, seq);

CREATE TABLE IF NOT EXISTS summons (
  id TEXT PRIMARY KEY,
  file_name TEXT NOT NULL UNIQUE,
  date TEXT NOT NULL,
  agent TEXT NOT NULL,
  surface TEXT NOT NULL,
  anchor_ref TEXT,
  anchor_quote TEXT NOT NULL,
  prompt TEXT NOT NULL,
  data_json TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_summons_date ON summons(date, id);

CREATE TABLE IF NOT EXISTS state_cache (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  data_json TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS search_docs (
  doc_id INTEGER PRIMARY KEY AUTOINCREMENT,
  ref_key TEXT NOT NULL UNIQUE,
  kind TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  work_id TEXT,
  text_id TEXT,
  block_id TEXT,
  author TEXT NOT NULL DEFAULT '',
  title TEXT NOT NULL DEFAULT '',
  subtitle TEXT NOT NULL DEFAULT '',
  date TEXT NOT NULL DEFAULT '',
  content TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_search_docs_kind ON search_docs(kind);
CREATE INDEX IF NOT EXISTS idx_search_docs_work ON search_docs(work_id);
CREATE INDEX IF NOT EXISTS idx_search_docs_text ON search_docs(text_id);

CREATE VIRTUAL TABLE IF NOT EXISTS search_fts USING fts5(
  title,
  author,
  content,
  content='search_docs',
  content_rowid='doc_id',
  tokenize='unicode61 remove_diacritics 2'
);

CREATE TRIGGER IF NOT EXISTS search_docs_ai AFTER INSERT ON search_docs BEGIN
  INSERT INTO search_fts(rowid, title, author, content)
  VALUES (new.doc_id, new.title, new.author, new.content);
END;

CREATE TRIGGER IF NOT EXISTS search_docs_ad AFTER DELETE ON search_docs BEGIN
  INSERT INTO search_fts(search_fts, rowid, title, author, content)
  VALUES ('delete', old.doc_id, old.title, old.author, old.content);
END;

CREATE TRIGGER IF NOT EXISTS search_docs_au AFTER UPDATE ON search_docs BEGIN
  INSERT INTO search_fts(search_fts, rowid, title, author, content)
  VALUES ('delete', old.doc_id, old.title, old.author, old.content);
  INSERT INTO search_fts(rowid, title, author, content)
  VALUES (new.doc_id, new.title, new.author, new.content);
END;

CREATE TABLE IF NOT EXISTS graph_cache (
  cache_key TEXT PRIMARY KEY,
  revision INTEGER NOT NULL,
  value_json TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS linked_notes (
  id TEXT PRIMARY KEY,
  rel_path TEXT NOT NULL UNIQUE,
  folder TEXT NOT NULL,
  file_name TEXT NOT NULL,
  ext TEXT NOT NULL,
  title TEXT NOT NULL,
  created TEXT NOT NULL DEFAULT '',
  updated TEXT NOT NULL DEFAULT '',
  mtime_ms REAL NOT NULL,
  size INTEGER NOT NULL,
  words INTEGER NOT NULL DEFAULT 0,
  tags_json TEXT NOT NULL DEFAULT '[]',
  aliases_json TEXT NOT NULL DEFAULT '[]',
  headings_json TEXT NOT NULL DEFAULT '[]',
  blocks_json TEXT NOT NULL DEFAULT '[]',
  tasks_json TEXT NOT NULL DEFAULT '[]',
  features_json TEXT NOT NULL DEFAULT '{}',
  meta_json TEXT NOT NULL DEFAULT '{}'
);
CREATE INDEX IF NOT EXISTS idx_linked_notes_folder ON linked_notes(folder);
CREATE INDEX IF NOT EXISTS idx_linked_notes_updated ON linked_notes(updated);

CREATE TABLE IF NOT EXISTS note_links (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  src_id TEXT NOT NULL,
  target_raw TEXT NOT NULL,
  target_id TEXT,
  heading TEXT,
  block_id TEXT,
  alias TEXT,
  kind TEXT NOT NULL DEFAULT 'wikilink',
  line INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'unresolved'
);
CREATE INDEX IF NOT EXISTS idx_note_links_src ON note_links(src_id);
CREATE INDEX IF NOT EXISTS idx_note_links_target ON note_links(target_id);
`;

// ---------- ArchiveIndex ----------

export class ArchiveIndex extends EventEmitter {
  constructor(archiveDir) {
    super();
    this.archiveDir = path.resolve(archiveDir);
    this.indexDir = path.join(this.archiveDir, INDEX_DIR_NAME);
    this.dbPath = path.join(this.indexDir, INDEX_FILE_NAME);
    this.db = null;
    this.inMemory = false;
    this.closed = false;
    this.watching = false;
    this._watchers = [];
    this._watchDirtyPaths = new Set();
    this._watchNeedsFullScan = false;
    this._watchTimer = null;
    this._syncQueue = Promise.resolve();
    this._hasSyncedOnce = false;
    this._stmts = null;
  }

  open() {
    if (this.db && !this.closed) return this;
    this.closed = false;

    const initDb = (dbPath) => {
      const db = new DatabaseSync(dbPath);
      try {
        if (dbPath !== ':memory:') {
          db.exec('PRAGMA journal_mode = WAL;');
          db.exec('PRAGMA synchronous = NORMAL;');
          db.exec('PRAGMA busy_timeout = 5000;');
        }
        db.exec('PRAGMA temp_store = MEMORY;');
        db.exec('PRAGMA foreign_keys = ON;');
        db.exec('PRAGMA cache_size = -16000;'); // ~16 MB page cache

        // Check schema version if meta table already exists
        const hasMeta = db
          .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='meta'")
          .get();
        if (hasMeta) {
          const row = db.prepare("SELECT value FROM meta WHERE key = 'schema_version'").get();
          const currentVer = row ? Number(row.value) : 0;
          if (currentVer !== SCHEMA_VERSION) {
            db.close();
            return { rebuild: true };
          }
          // Fast sanity check (avoids full-DB B-tree scan of PRAGMA quick_check on 500-book caches)
          const hasFiles = db
            .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='files'")
            .get();
          if (!hasFiles) {
            db.close();
            return { rebuild: true };
          }
          db.prepare('SELECT 1 FROM files LIMIT 1').get();
        }

        db.exec(SCHEMA_SQL);
        db.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('schema_version', ?)").run(
          String(SCHEMA_VERSION)
        );
        db.prepare("INSERT OR IGNORE INTO meta (key, value) VALUES ('revision', '0')").run();
        return { db };
      } catch (err) {
        try { db.close(); } catch {}
        throw err;
      }
    };

    const removeDbFiles = () => {
      for (const suffix of ['', '-wal', '-shm']) {
        try { fs.rmSync(this.dbPath + suffix, { force: true }); } catch {}
      }
    };

    try {
      fs.mkdirSync(this.indexDir, { recursive: true });
      let res = initDb(this.dbPath);
      if (res.rebuild) {
        removeDbFiles();
        res = initDb(this.dbPath);
      }
      this.db = res.db;
      this.inMemory = false;
    } catch (err) {
      if (isCorruptDbError(err)) {
        removeDbFiles();
        try {
          fs.mkdirSync(this.indexDir, { recursive: true });
          const res = initDb(this.dbPath);
          this.db = res.db;
          this.inMemory = false;
        } catch {
          const res = initDb(':memory:');
          this.db = res.db;
          this.inMemory = true;
        }
      } else if (isReadOnlyFsError(err)) {
        const res = initDb(':memory:');
        this.db = res.db;
        this.inMemory = true;
      } else {
        throw err;
      }
    }

    this._prepareStatements();
    return this;
  }

  _prepareStatements() {
    const db = this.db;
    this._stmts = {
      getMeta: db.prepare('SELECT value FROM meta WHERE key = ?'),
      setMeta: db.prepare('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)'),
      allFiles: db.prepare('SELECT rel_path, kind, entity_id, mtime_ms, size FROM files'),
      upsertFile: db.prepare(
        'INSERT OR REPLACE INTO files (rel_path, kind, entity_id, mtime_ms, size) VALUES (?, ?, ?, ?, ?)'
      ),
      deleteFile: db.prepare('DELETE FROM files WHERE rel_path = ?'),
      deleteFilesByPrefix: db.prepare('DELETE FROM files WHERE rel_path LIKE ?'),
      upsertSearch: db.prepare(`
        INSERT INTO search_docs (ref_key, kind, entity_id, work_id, text_id, block_id, author, title, subtitle, date, content)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(ref_key) DO UPDATE SET
          kind = excluded.kind,
          entity_id = excluded.entity_id,
          work_id = excluded.work_id,
          text_id = excluded.text_id,
          block_id = excluded.block_id,
          author = excluded.author,
          title = excluded.title,
          subtitle = excluded.subtitle,
          date = excluded.date,
          content = excluded.content
      `),
      deleteSearchByKey: db.prepare('DELETE FROM search_docs WHERE ref_key = ?'),
      deleteSearchByWork: db.prepare("DELETE FROM search_docs WHERE work_id = ? AND kind IN ('book', 'manuscript')"),
      deleteSearchByKind: db.prepare('DELETE FROM search_docs WHERE kind = ?'),
      deleteSearchByPrefix: db.prepare('DELETE FROM search_docs WHERE ref_key LIKE ?'),

      getWorkByDir: db.prepare('SELECT * FROM works WHERE dir_name = ?'),
      getWorkById: db.prepare('SELECT * FROM works WHERE id = ?'),
      upsertWork: db.prepare(`
        INSERT OR REPLACE INTO works
          (id, dir_name, title, short, author, author_sort, year, year_label, acquired, status, total_words, meta_json, raw_meta_json)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `),
      updateWorkWords: db.prepare('UPDATE works SET total_words = ?, meta_json = ? WHERE id = ?'),
      deleteWorkByDir: db.prepare('DELETE FROM works WHERE dir_name = ?'),

      upsertText: db.prepare(`
        INSERT OR REPLACE INTO texts
          (id, work_id, dir_name, file_name, seq, n, title, label, short, form, author, translator, source_json, words, chars, block_count, paragraphs, speeches, stanzas, lines, extra_json)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `),
      getTextByDirFile: db.prepare('SELECT id, work_id FROM texts WHERE dir_name = ? AND file_name = ?'),
      getTextWorkById: db.prepare('SELECT work_id FROM texts WHERE id = ?'),
      deleteTextByDirFile: db.prepare('DELETE FROM texts WHERE dir_name = ? AND file_name = ?'),
      deleteTextsByDir: db.prepare('DELETE FROM texts WHERE dir_name = ?'),
      sumWorkWords: db.prepare('SELECT COALESCE(SUM(words), 0) AS total FROM texts WHERE work_id = ?'),
      listTextsForDir: db.prepare('SELECT id, file_name, seq FROM texts WHERE dir_name = ?'),
      updateTextSeq: db.prepare('UPDATE texts SET seq = ? WHERE id = ?'),

      deleteAnnotationsByFile: db.prepare('DELETE FROM annotations WHERE file_name = ?'),
      selectAnnotationIdsByFile: db.prepare('SELECT id FROM annotations WHERE file_name = ?'),
      upsertAnnotation: db.prepare(`
        INSERT OR REPLACE INTO annotations
          (id, file_name, seq, work_id, text_id, target, target_type, date, kind, quote, note, data_json)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `),

      getManuscriptByDir: db.prepare('SELECT id FROM manuscripts WHERE dir_name = ?'),
      deleteManuscriptByDir: db.prepare('DELETE FROM manuscripts WHERE dir_name = ?'),
      deleteMsChaptersByDir: db.prepare('DELETE FROM manuscript_chapters WHERE dir_name = ?'),
      selectMsChapterIdsByDir: db.prepare('SELECT id FROM manuscript_chapters WHERE dir_name = ?'),
      upsertManuscript: db.prepare(`
        INSERT OR REPLACE INTO manuscripts (id, dir_name, title, kind, started, words, data_json)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `),
      upsertMsChapter: db.prepare(`
        INSERT OR REPLACE INTO manuscript_chapters
          (id, manuscript_id, dir_name, n, file_name, title, words, last_edited, data_json, raw_text)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `),

      getMemoryByRel: db.prepare('SELECT id FROM memories WHERE rel_path = ?'),
      allMemoryIds: db.prepare('SELECT id, rel_path FROM memories'),
      deleteMemoryByRel: db.prepare('DELETE FROM memories WHERE rel_path = ?'),
      upsertMemory: db.prepare(`
        INSERT OR REPLACE INTO memories (id, rel_path, file_name, date, kind, title, voice, words, data_json)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `),

      deleteAgentMemoryByAgent: db.prepare('DELETE FROM agent_memory WHERE agent_id = ?'),
      upsertAgentMemory: db.prepare(`
        INSERT OR REPLACE INTO agent_memory (id, agent_id, bucket, file_name, seq, date, title, data_json)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `),

      getSummonByFile: db.prepare('SELECT id FROM summons WHERE file_name = ?'),
      deleteSummonByFile: db.prepare('DELETE FROM summons WHERE file_name = ?'),
      upsertSummon: db.prepare(`
        INSERT OR REPLACE INTO summons (id, file_name, date, agent, surface, anchor_ref, anchor_quote, prompt, data_json)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `),

      upsertState: db.prepare('INSERT OR REPLACE INTO state_cache (id, data_json) VALUES (1, ?)'),
      getState: db.prepare('SELECT data_json FROM state_cache WHERE id = 1'),

      getLinkedNoteByRel: db.prepare('SELECT id FROM linked_notes WHERE rel_path = ?'),
      allLinkedNoteTargets: db.prepare('SELECT id, rel_path, file_name, ext, title, aliases_json FROM linked_notes'),
      deleteLinkedNoteByRel: db.prepare('DELETE FROM linked_notes WHERE rel_path = ?'),
      upsertLinkedNote: db.prepare(`
        INSERT OR REPLACE INTO linked_notes
          (id, rel_path, folder, file_name, ext, title, created, updated, mtime_ms, size, words, tags_json, aliases_json, headings_json, blocks_json, tasks_json, features_json, meta_json)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `),
      deleteNoteLinksBySrc: db.prepare('DELETE FROM note_links WHERE src_id = ?'),
      insertNoteLink: db.prepare(`
        INSERT INTO note_links (src_id, target_raw, target_id, heading, block_id, alias, kind, line, status)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `),
      allNonExternalNoteLinks: db.prepare("SELECT id, src_id, target_raw, kind, target_id, status FROM note_links WHERE status != 'external'"),
      updateNoteLinkResolution: db.prepare('UPDATE note_links SET target_id = ?, status = ? WHERE id = ?'),
    };
  }

  _ensureOpen() {
    if (this.closed) {
      throw new Error('ArchiveIndex is closed.');
    }
    if (!this.db) {
      this.open();
    } else if (!this.inMemory && !fs.existsSync(this.dbPath)) {
      // Index DB was deleted externally while open: cleanly recreate it!
      try { this.db.close(); } catch {}
      this.db = null;
      this._stmts = null;
      this._hasSyncedOnce = false;
      this.open();
    }
  }

  hasCachedData() {
    this._ensureOpen();
    const row = this.db.prepare('SELECT 1 AS ok FROM files LIMIT 1').get();
    return Boolean(row && row.ok === 1);
  }

  /**
   * Warm start for a live server: if the SQLite cache already exists on disk, start watching
   * and reconcile offline edits in the background so the Library is usable immediately.
   * On a cold archive (no cached files yet), awaits the initial full sync.
   */
  async warmStart({ watch = true } = {}) {
    this._ensureOpen();
    if (watch) this.startWatching();
    if (this.hasCachedData()) {
      this._hasSyncedOnce = true;
      this.sync({ force: true }).catch((err) => {
        if (!this.closed) this.emit('error', err);
      });
      return { warm: true, revision: this.getRevision() };
    }
    const res = await this.sync({ force: true });
    return { warm: false, ...res };
  }

  getRevision() {
    this._ensureOpen();
    const row = this._stmts.getMeta.get('revision');
    return row ? Number(row.value) || 0 : 0;
  }

  _bumpRevision() {
    const next = this.getRevision() + 1;
    this._stmts.setMeta.run('revision', String(next));
    return next;
  }

  getMeta(key) {
    this._ensureOpen();
    const row = this._stmts.getMeta.get(key);
    return row ? row.value : null;
  }

  setMeta(key, value) {
    this._ensureOpen();
    this._stmts.setMeta.run(key, String(value));
  }

  /**
   * Synchronize the SQLite cache with the plain files on disk.
   * Only reads and updates files whose mtime or size changed (or that were added/removed).
   */
  sync(opts = {}) {
    const task = this._syncQueue.then(() => this._doSync(opts));
    this._syncQueue = task.catch(() => {});
    return task;
  }

  async _doSync(opts = {}) {
    if (this.closed) {
      return { changed: false, revision: 0, changes: [], filesScanned: 0, filesUpdated: 0, filesRemoved: 0, ms: 0 };
    }
    const t0 = performance.now();
    this._ensureOpen();

    // Fast path: if watcher is running, we already synced once, no dirty paths, and not forced
    if (
      this.watching &&
      this._hasSyncedOnce &&
      !opts.force &&
      !opts.dirtyPaths &&
      !this._watchNeedsFullScan &&
      this._watchDirtyPaths.size === 0
    ) {
      return {
        changed: false,
        revision: this.getRevision(),
        changes: [],
        filesScanned: 0,
        filesUpdated: 0,
        filesRemoved: 0,
        ms: Math.round((performance.now() - t0) * 100) / 100,
      };
    }

    // Consume pending watcher dirty paths if any
    let dirtySet = null;
    if (opts.dirtyPaths && opts.dirtyPaths.size > 0 && !opts.force && this._hasSyncedOnce) {
      dirtySet = new Set(opts.dirtyPaths);
    } else if (
      this._hasSyncedOnce &&
      !opts.force &&
      !this._watchNeedsFullScan &&
      this._watchDirtyPaths.size > 0
    ) {
      dirtySet = new Set(this._watchDirtyPaths);
      this._watchDirtyPaths.clear();
    } else {
      this._watchDirtyPaths.clear();
      this._watchNeedsFullScan = false;
    }

    if (dirtySet && dirtySet.size > 0) {
      return this._doTargetedSync(dirtySet, t0);
    }
    return this._doFullStatSync(t0);
  }

  async _doTargetedSync(dirtySet, t0) {
    const existingFiles = new Map();
    for (const row of this._stmts.allFiles.all()) {
      existingFiles.set(row.rel_path, row);
    }

    const touchedBookDirs = new Set();
    const touchedBookMetaDirs = new Set();
    const touchedBookTextFiles = new Map(); // dirName -> Set(fileName)
    const touchedNoteFiles = new Set();
    const touchedMsDirs = new Set();
    const touchedMemPaths = new Set();
    const touchedLinkedNoteRels = new Set();
    const touchedAgents = new Set();
    const touchedSummonFiles = new Set();
    let touchedState = false;
    let needsFallbackFull = false;

    for (const rawRel of dirtySet) {
      const rel = toPosixRel(rawRel);
      if (isIgnoredWatchPath(rel)) continue;
      const parts = rel.split('/');
      if (parts[0] === 'books') {
        if (parts.length === 1) { needsFallbackFull = true; break; }
        const dirName = parts[1];
        if (parts.length === 2) {
          touchedBookDirs.add(dirName);
          touchedBookMetaDirs.add(dirName);
        } else if (parts[2] === 'meta.json' && parts.length === 3) {
          touchedBookMetaDirs.add(dirName);
        } else if (parts[2] === 'text') {
          if (parts.length === 3) {
            touchedBookDirs.add(dirName);
          } else if (parts.length === 4 && parts[3].toLowerCase().endsWith('.json')) {
            if (!touchedBookTextFiles.has(dirName)) touchedBookTextFiles.set(dirName, new Set());
            touchedBookTextFiles.get(dirName).add(parts[3]);
          }
        }
      } else if (parts[0] === 'notes') {
        if (parts.length === 1) { needsFallbackFull = true; break; }
        if (parts.length === 2 && parts[1].toLowerCase().endsWith('.jsonl')) {
          touchedNoteFiles.add(parts[1]);
        }
      } else if (parts[0] === 'manuscripts') {
        if (parts.length === 1) { needsFallbackFull = true; break; }
        touchedMsDirs.add(parts[1]);
      } else if (parts[0] === 'memory') {
        if (parts.length === 1) { needsFallbackFull = true; break; }
        if (MEMORY_SUBDIRS.includes(parts[1])) {
          if (parts.length === 2) { needsFallbackFull = true; break; }
          if (parts.length === 3 && parts[2].toLowerCase().endsWith('.md')) {
            touchedMemPaths.add(rel);
          }
        } else if (parts[1] === 'notes') {
          if (parts.length === 2) { needsFallbackFull = true; break; }
          const ext = path.posix.extname(rel).toLowerCase();
          if (LINKED_NOTE_EXTS.has(ext)) {
            touchedLinkedNoteRels.add(rel.slice('memory/notes/'.length));
          } else {
            // Directory added/removed/renamed under memory/notes
            needsFallbackFull = true;
            break;
          }
        } else if (parts[1] === 'agents') {
          if (parts.length === 2) { needsFallbackFull = true; break; }
          if (AGENT_IDS.includes(parts[2])) touchedAgents.add(parts[2]);
        }
      } else if (parts[0] === 'summons') {
        if (parts.length === 1) { needsFallbackFull = true; break; }
        if (parts.length === 2 && parts[1].toLowerCase().endsWith('.json')) {
          touchedSummonFiles.add(parts[1]);
        }
      } else if (rel === 'state.json') {
        touchedState = true;
      }
    }

    if (needsFallbackFull) {
      return this._doFullStatSync(t0);
    }

    const changes = [];
    let filesScanned = 0;
    let filesUpdated = 0;
    let filesRemoved = 0;

    // 1. Touched books (full dir scan for touchedBookDirs, or individual files for meta/text)
    const allBookDirs = new Set([...touchedBookDirs, ...touchedBookMetaDirs, ...touchedBookTextFiles.keys()]);
    for (const dirName of allBookDirs) {
      const onlyFiles = !touchedBookDirs.has(dirName) && !touchedBookMetaDirs.has(dirName)
        ? touchedBookTextFiles.get(dirName)
        : null;
      const stats = await this._syncSingleBook(dirName, existingFiles, {
        onlyTextFiles: onlyFiles,
        forceMeta: touchedBookMetaDirs.has(dirName),
      });
      filesScanned += stats.scanned;
      filesUpdated += stats.updated;
      filesRemoved += stats.removed;
      changes.push(...stats.changes);
    }

    // 2. Touched notes
    for (const fileName of touchedNoteFiles) {
      const stats = await this._syncSingleNoteFile(fileName, existingFiles);
      filesScanned += stats.scanned;
      filesUpdated += stats.updated;
      filesRemoved += stats.removed;
      changes.push(...stats.changes);
    }

    // 3. Touched manuscripts
    for (const dirName of touchedMsDirs) {
      const stats = await this._syncSingleManuscript(dirName, existingFiles);
      filesScanned += stats.scanned;
      filesUpdated += stats.updated;
      filesRemoved += stats.removed;
      changes.push(...stats.changes);
    }

    // 4. Touched human memories
    for (const relPath of touchedMemPaths) {
      const stats = await this._syncSingleMemoryFile(relPath, existingFiles);
      filesScanned += stats.scanned;
      filesUpdated += stats.updated;
      filesRemoved += stats.removed;
      changes.push(...stats.changes);
    }

    // 4b. Touched linked notes (memory/notes/**)
    if (touchedLinkedNoteRels.size > 0) {
      const stats = await this._syncLinkedNotes(existingFiles, [...touchedLinkedNoteRels]);
      filesScanned += stats.scanned;
      filesUpdated += stats.updated;
      filesRemoved += stats.removed;
      changes.push(...stats.changes);
    }

    // 5. Touched agent memories
    for (const agentId of touchedAgents) {
      const stats = await this._syncSingleAgent(agentId, existingFiles);
      filesScanned += stats.scanned;
      filesUpdated += stats.updated;
      filesRemoved += stats.removed;
      changes.push(...stats.changes);
    }

    // 6. Touched summons
    for (const fileName of touchedSummonFiles) {
      const stats = await this._syncSingleSummonFile(fileName, existingFiles);
      filesScanned += stats.scanned;
      filesUpdated += stats.updated;
      filesRemoved += stats.removed;
      changes.push(...stats.changes);
    }

    // 7. State
    if (touchedState) {
      const stats = await this._syncStateFile(existingFiles);
      filesScanned += stats.scanned;
      filesUpdated += stats.updated;
      filesRemoved += stats.removed;
      changes.push(...stats.changes);
    }

    const changed = changes.length > 0 || filesUpdated > 0 || filesRemoved > 0;
    const revision = changed ? this._bumpRevision() : this.getRevision();
    this._hasSyncedOnce = true;

    const result = {
      changed,
      revision,
      changes,
      filesScanned,
      filesUpdated,
      filesRemoved,
      ms: Math.round((performance.now() - t0) * 100) / 100,
    };
    if (changed) {
      this.emit('change', result);
    }
    return result;
  }

  async _doFullStatSync(t0) {
    const existingFiles = new Map();
    for (const row of this._stmts.allFiles.all()) {
      existingFiles.set(row.rel_path, row);
    }

    const changes = [];
    let filesScanned = 0;
    let filesUpdated = 0;
    let filesRemoved = 0;

    // 1. Books (process in bounded batches so peak RAM stays low even at 500 books)
    const booksBase = path.join(this.archiveDir, 'books');
    const diskBookDirs = (await safeReadDir(booksBase))
      .filter((d) => d.isDirectory())
      .map((d) => d.name)
      .sort(naturalSort);
    const diskBookSet = new Set(diskBookDirs);

    // Find deleted book directories
    const indexedBookDirs = new Set();
    for (const [rel, row] of existingFiles) {
      if (row.kind === 'book_meta' || row.kind === 'book_text') {
        const parts = rel.split('/');
        if (parts.length >= 2) indexedBookDirs.add(parts[1]);
      }
    }
    const removedBookDirs = [...indexedBookDirs].filter((d) => !diskBookSet.has(d));
    if (removedBookDirs.length > 0) {
      this._runTx(() => {
        for (const dirName of removedBookDirs) {
          const r = this._deleteBookFromDb(dirName);
          filesRemoved += r.removed;
          changes.push(...r.changes);
        }
      });
    }

    // Scan books with bounded I/O concurrency to avoid thrashing the libuv threadpool on NTFS.
    for (let i = 0; i < diskBookDirs.length; i += BOOK_BATCH_SIZE) {
      const batch = diskBookDirs.slice(i, i + BOOK_BATCH_SIZE);
      const batchPrepared = await mapConcurrent(batch, 4, (dirName) =>
        this._prepareBookChanges(dirName, existingFiles)
      );
      let anyWork = false;
      for (const p of batchPrepared) {
        filesScanned += p.scanned;
        if (p.hasChanges) anyWork = true;
      }
      if (anyWork) {
        this._runTx(() => {
          for (const p of batchPrepared) {
            if (!p.hasChanges) continue;
            const applied = this._applyPreparedBook(p);
            filesUpdated += applied.updated;
            filesRemoved += applied.removed;
            changes.push(...applied.changes);
          }
        });
      }
    }

    // 2. Notes (notes/*.jsonl)
    const notesBase = path.join(this.archiveDir, 'notes');
    const diskNoteFiles = (await safeReadDir(notesBase))
      .filter((d) => d.isFile() && d.name.toLowerCase().endsWith('.jsonl'))
      .map((d) => d.name)
      .sort(naturalSort);
    const diskNoteSet = new Set(diskNoteFiles);
    const indexedNoteFiles = new Set();
    for (const [rel, row] of existingFiles) {
      if (row.kind === 'notes') indexedNoteFiles.add(rel.slice('notes/'.length));
    }
    const allNoteFiles = new Set([...diskNoteFiles, ...indexedNoteFiles]);
    for (const fileName of allNoteFiles) {
      if (!diskNoteSet.has(fileName) || !isSameStat(await safeStat(path.join(notesBase, fileName)), existingFiles.get(`notes/${fileName}`))) {
        const st = await this._syncSingleNoteFile(fileName, existingFiles);
        filesScanned += st.scanned;
        filesUpdated += st.updated;
        filesRemoved += st.removed;
        changes.push(...st.changes);
      } else {
        filesScanned += 1;
      }
    }

    // 3. Manuscripts (manuscripts/<dir>/)
    const msBase = path.join(this.archiveDir, 'manuscripts');
    const diskMsDirs = (await safeReadDir(msBase))
      .filter((d) => d.isDirectory())
      .map((d) => d.name)
      .sort(naturalSort);
    const indexedMsDirs = new Set();
    for (const [rel, row] of existingFiles) {
      if (row.kind === 'ms_meta' || row.kind === 'ms_md') {
        const parts = rel.split('/');
        if (parts.length >= 2) indexedMsDirs.add(parts[1]);
      }
    }
    for (const dirName of new Set([...diskMsDirs, ...indexedMsDirs])) {
      const st = await this._syncSingleManuscript(dirName, existingFiles);
      filesScanned += st.scanned;
      filesUpdated += st.updated;
      filesRemoved += st.removed;
      changes.push(...st.changes);
    }

    // 4. Human memories (memory/yours/*.md and memory/her/*.md)
    const diskMemRels = [];
    for (const sub of MEMORY_SUBDIRS) {
      const memDir = path.join(this.archiveDir, 'memory', sub);
      const entries = (await safeReadDir(memDir))
        .filter((d) => d.isFile() && d.name.toLowerCase().endsWith('.md'))
        .map((d) => `memory/${sub}/${d.name}`)
        .sort(naturalSort);
      diskMemRels.push(...entries);
    }
    const indexedMemRels = new Set();
    for (const [rel, row] of existingFiles) {
      if (row.kind === 'memory') indexedMemRels.add(rel);
    }
    for (const relPath of new Set([...diskMemRels, ...indexedMemRels])) {
      const st = await this._syncSingleMemoryFile(relPath, existingFiles);
      filesScanned += st.scanned;
      filesUpdated += st.updated;
      filesRemoved += st.removed;
      changes.push(...st.changes);
    }

    // 4b. Linked notes (memory/notes/**)
    const lnSt = await this._syncLinkedNotes(existingFiles, null);
    filesScanned += lnSt.scanned;
    filesUpdated += lnSt.updated;
    filesRemoved += lnSt.removed;
    changes.push(...lnSt.changes);

    // 5. Agent memory (memory/agents/<agent>/*.jsonl)
    for (const agentId of AGENT_IDS) {
      const st = await this._syncSingleAgent(agentId, existingFiles);
      filesScanned += st.scanned;
      filesUpdated += st.updated;
      filesRemoved += st.removed;
      changes.push(...st.changes);
    }

    // 6. Summons (summons/*.json)
    const summonsBase = path.join(this.archiveDir, 'summons');
    const diskSummonFiles = (await safeReadDir(summonsBase))
      .filter((d) => d.isFile() && d.name.toLowerCase().endsWith('.json'))
      .map((d) => d.name)
      .sort(naturalSort);
    const indexedSummonFiles = new Set();
    for (const [rel, row] of existingFiles) {
      if (row.kind === 'summons') indexedSummonFiles.add(rel.slice('summons/'.length));
    }
    for (const fileName of new Set([...diskSummonFiles, ...indexedSummonFiles])) {
      const st = await this._syncSingleSummonFile(fileName, existingFiles);
      filesScanned += st.scanned;
      filesUpdated += st.updated;
      filesRemoved += st.removed;
      changes.push(...st.changes);
    }

    // 7. State (state.json)
    const stateSt = await this._syncStateFile(existingFiles);
    filesScanned += stateSt.scanned;
    filesUpdated += stateSt.updated;
    filesRemoved += stateSt.removed;
    changes.push(...stateSt.changes);

    const changed = changes.length > 0 || filesUpdated > 0 || filesRemoved > 0;
    const revision = changed ? this._bumpRevision() : this.getRevision();
    this._hasSyncedOnce = true;

    const result = {
      changed,
      revision,
      changes,
      filesScanned,
      filesUpdated,
      filesRemoved,
      ms: Math.round((performance.now() - t0) * 100) / 100,
    };
    if (changed) {
      this.emit('change', result);
    }
    return result;
  }

  _runTx(fn) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const res = fn();
      this.db.exec('COMMIT');
      return res;
    } catch (err) {
      try { this.db.exec('ROLLBACK'); } catch {}
      throw err;
    }
  }

  _deleteBookFromDb(dirName) {
    const changes = [];
    let removed = 0;
    const existingWork = this._stmts.getWorkByDir.get(dirName);
    const existingTexts = this._stmts.listTextsForDir.all(dirName);

    for (const t of existingTexts) {
      this._stmts.deleteSearchByKey.run(`text:${t.id}`);
      changes.push({ kind: 'text', action: 'removed', id: t.id, workId: existingWork?.id || dirName });
      removed++;
    }
    this._stmts.deleteTextsByDir.run(dirName);

    if (existingWork) {
      this._stmts.deleteSearchByKey.run(`work:${existingWork.id}`);
      this._stmts.deleteWorkByDir.run(dirName);
      changes.push({ kind: 'work', action: 'removed', id: existingWork.id, workId: existingWork.id });
      removed++;
    }

    this._stmts.deleteFilesByPrefix.run(`books/${dirName}/%`);
    return { removed, changes };
  }

  async _prepareBookChanges(dirName, existingFiles, opts = {}) {
    const bookDir = path.join(this.archiveDir, 'books', dirName);
    const metaRel = `books/${dirName}/meta.json`;
    const metaPath = path.join(bookDir, 'meta.json');
    const metaStat = await safeStat(metaPath);
    let scanned = 1;

    if (!metaStat || !metaStat.isFile()) {
      const hadWork = existingFiles.has(metaRel) || Boolean(this._stmts.getWorkByDir.get(dirName));
      return { dirName, deleted: hadWork, hasChanges: hadWork, scanned };
    }

    const metaRow = existingFiles.get(metaRel);
    const metaChanged = opts.forceMeta || !isSameStat(metaStat, metaRow);

    const textDir = path.join(bookDir, 'text');
    let textFilesToCheck;
    let allDiskTextFiles = null;

    if (opts.onlyTextFiles && !metaChanged) {
      textFilesToCheck = [...opts.onlyTextFiles].sort(naturalSort);
    } else {
      allDiskTextFiles = (await safeReadDir(textDir))
        .filter((d) => d.isFile() && d.name.toLowerCase().endsWith('.json'))
        .map((d) => d.name)
        .sort(naturalSort);
      textFilesToCheck = allDiskTextFiles;
    }

    const textStats = await mapConcurrent(textFilesToCheck, STAT_CONCURRENCY, async (fileName) => {
      const rel = `books/${dirName}/text/${fileName}`;
      const st = await safeStat(path.join(textDir, fileName));
      return { fileName, rel, st };
    });
    scanned += textStats.length;

    const changedTexts = [];
    const removedTextFiles = [];

    for (const { fileName, rel, st } of textStats) {
      if (!st || !st.isFile()) {
        if (existingFiles.has(rel)) removedTextFiles.push({ fileName, rel });
        continue;
      }
      const prevRow = existingFiles.get(rel);
      if (metaChanged || !isSameStat(st, prevRow)) {
        changedTexts.push({ fileName, rel, st });
      }
    }

    // Detect deleted chapter files during full dir scan
    if (allDiskTextFiles !== null) {
      const diskSet = new Set(allDiskTextFiles);
      const prefix = `books/${dirName}/text/`;
      for (const rel of existingFiles.keys()) {
        if (rel.startsWith(prefix)) {
          const fn = rel.slice(prefix.length);
          if (!fn.includes('/') && !diskSet.has(fn)) {
            removedTextFiles.push({ fileName: fn, rel });
          }
        }
      }
    }

    const hasChanges = metaChanged || changedTexts.length > 0 || removedTextFiles.length > 0;
    if (!hasChanges) {
      return { dirName, deleted: false, hasChanges: false, scanned };
    }

    let rawMeta = null;
    if (metaChanged) {
      rawMeta = await safeReadJson(metaPath);
      if (!rawMeta || typeof rawMeta !== 'object') {
        const hadWork = Boolean(this._stmts.getWorkByDir.get(dirName));
        return { dirName, deleted: hadWork, hasChanges: hadWork, scanned };
      }
    } else {
      const wRow = this._stmts.getWorkByDir.get(dirName);
      if (!wRow) {
        rawMeta = await safeReadJson(metaPath);
        if (!rawMeta || typeof rawMeta !== 'object') {
          return { dirName, deleted: false, hasChanges: false, scanned };
        }
      } else {
        rawMeta = JSON.parse(wRow.raw_meta_json);
      }
    }

    // Read only the changed text files from disk
    const parsedTexts = await mapConcurrent(changedTexts, 32, async ({ fileName, rel, st }) => {
      const ch = await safeReadJson(path.join(textDir, fileName));
      return { fileName, rel, st, ch };
    });

    return {
      dirName,
      deleted: false,
      hasChanges: true,
      scanned,
      metaRel,
      metaStat,
      metaChanged,
      rawMeta,
      allDiskTextFiles,
      parsedTexts,
      removedTextFiles,
    };
  }

  _applyPreparedBook(prep) {
    if (prep.deleted) {
      const r = this._deleteBookFromDb(prep.dirName);
      return { updated: 0, removed: r.removed, changes: r.changes };
    }

    const { dirName, metaRel, metaStat, metaChanged, rawMeta, allDiskTextFiles, parsedTexts, removedTextFiles } = prep;
    const existingWork = this._stmts.getWorkByDir.get(dirName);
    const workId = rawMeta.id || dirName;
    const changes = [];
    let updated = 0;
    let removed = 0;

    // If workId changed inside meta.json for same dir, clean old workId
    if (existingWork && existingWork.id !== workId) {
      const r = this._deleteBookFromDb(dirName);
      removed += r.removed;
      changes.push(...r.changes);
    }

    // Remove deleted chapter files
    for (const { fileName, rel } of removedTextFiles) {
      const prevText = this._stmts.getTextByDirFile.get(dirName, fileName);
      if (prevText) {
        this._stmts.deleteSearchByKey.run(`text:${prevText.id}`);
        this._stmts.deleteTextByDirFile.run(dirName, fileName);
        changes.push({ kind: 'text', action: 'removed', id: prevText.id, workId });
      }
      this._stmts.deleteFile.run(rel);
      removed++;
    }

    // Determine sequence map for chapters
    const seqByFile = new Map();
    if (allDiskTextFiles) {
      for (let i = 0; i < allDiskTextFiles.length; i++) seqByFile.set(allDiskTextFiles[i], i);
    } else {
      const existing = this._stmts.listTextsForDir.all(dirName).map((r) => r.file_name);
      const merged = [...new Set([...existing, ...parsedTexts.map((p) => p.fileName)])].sort(naturalSort);
      for (let i = 0; i < merged.length; i++) seqByFile.set(merged[i], i);
    }

    // Upsert changed chapter files
    const workShort = rawMeta.short || computeShortTitle(rawMeta.title || dirName);
    const workYearLabel = typeof rawMeta.yearLabel === 'string' && rawMeta.yearLabel.trim()
      ? rawMeta.yearLabel.trim()
      : (typeof rawMeta.year === 'number' && Number.isFinite(rawMeta.year)
        ? (rawMeta.year < 0 ? `${-rawMeta.year} BC` : String(rawMeta.year))
        : '');

    for (const { fileName, rel, st, ch } of parsedTexts) {
      if (!ch || typeof ch !== 'object') {
        const prevText = this._stmts.getTextByDirFile.get(dirName, fileName);
        if (prevText) {
          this._stmts.deleteSearchByKey.run(`text:${prevText.id}`);
          this._stmts.deleteTextByDirFile.run(dirName, fileName);
          changes.push({ kind: 'text', action: 'removed', id: prevText.id, workId });
        }
        this._stmts.upsertFile.run(rel, 'book_text', workId, st.mtimeMs, st.size);
        continue;
      }

      const prevText = this._stmts.getTextByDirFile.get(dirName, fileName);
      const seq = seqByFile.has(fileName) ? seqByFile.get(fileName) : 0;
      const rec = normalizeTextRecord(rawMeta, dirName, fileName, seq, ch);

      if (prevText && prevText.id !== rec.id) {
        this._stmts.deleteSearchByKey.run(`text:${prevText.id}`);
        this._stmts.deleteTextByDirFile.run(dirName, fileName);
      }

      this._stmts.upsertText.run(
        rec.id,
        rec.workId,
        rec.dirName,
        rec.fileName,
        rec.seq,
        rec.n,
        rec.title,
        rec.label,
        rec.short,
        rec.form,
        rec.author,
        rec.translator,
        JSON.stringify(rec.source),
        rec.words,
        rec.chars,
        rec.blockCount,
        rec.paragraphs,
        rec.speeches,
        rec.stanzas,
        rec.lines,
        JSON.stringify(rec.extra || {})
      );

      const plainText = extractPlainBlocksText(rec.blocks, rec.footnotes);
      this._stmts.upsertSearch.run(
        `text:${rec.id}`,
        'book',
        rec.id,
        rec.workId,
        rec.id,
        null,
        rec.author,
        `${workShort} · ${rec.short}`,
        rec.title,
        workYearLabel,
        plainText
      );

      this._stmts.upsertFile.run(rel, 'book_text', workId, st.mtimeMs, st.size);
      changes.push({
        kind: 'text',
        action: prevText ? 'updated' : 'added',
        id: rec.id,
        workId,
        textId: rec.id,
      });
      updated++;
    }

    // Re-sync seq numbers if chapters were added/removed so order matches naturalSort(fileName)
    if (parsedTexts.length > 0 || removedTextFiles.length > 0) {
      const currentTexts = this._stmts.listTextsForDir.all(dirName);
      currentTexts.sort((a, b) => naturalSort(a.file_name, b.file_name));
      for (let i = 0; i < currentTexts.length; i++) {
        if (currentTexts[i].seq !== i) {
          this._stmts.updateTextSeq.run(i, currentTexts[i].id);
        }
      }
    }

    // Recompute work total words & upsert work record
    const sumRow = this._stmts.sumWorkWords.get(workId);
    const totalWords = sumRow ? Number(sumRow.total) || 0 : 0;
    const workObj = normalizeWorkRecord(dirName, rawMeta, totalWords);
    const { _hasExplicitPages, _hasExplicitSpineMm, ...cleanWorkObj } = workObj;

    this._stmts.upsertWork.run(
      cleanWorkObj.id,
      dirName,
      cleanWorkObj.title,
      cleanWorkObj.short,
      cleanWorkObj.author,
      cleanWorkObj.authorSort,
      cleanWorkObj.year,
      cleanWorkObj.yearLabel,
      cleanWorkObj.acquired,
      cleanWorkObj.status,
      totalWords,
      JSON.stringify(cleanWorkObj),
      JSON.stringify(rawMeta)
    );

    const workContentParts = [];
    if (cleanWorkObj.note) workContentParts.push(cleanWorkObj.note);
    if (cleanWorkObj.subjects?.length) workContentParts.push(cleanWorkObj.subjects.join(' '));
    for (const p of cleanWorkObj.passages || []) {
      if (p && p.text) workContentParts.push(p.text);
    }
    this._stmts.upsertSearch.run(
      `work:${cleanWorkObj.id}`,
      'book',
      cleanWorkObj.id,
      cleanWorkObj.id,
      null,
      null,
      cleanWorkObj.author,
      cleanWorkObj.title,
      cleanWorkObj.short,
      cleanWorkObj.yearLabel,
      workContentParts.join('\n\n')
    );

    if (metaChanged) {
      this._stmts.upsertFile.run(metaRel, 'book_meta', workId, metaStat.mtimeMs, metaStat.size);
      changes.push({
        kind: 'work',
        action: existingWork ? 'updated' : 'added',
        id: cleanWorkObj.id,
        workId: cleanWorkObj.id,
      });
      updated++;
    }

    return { updated, removed, changes };
  }

  async _syncSingleBook(dirName, existingFiles, opts = {}) {
    const prep = await this._prepareBookChanges(dirName, existingFiles, opts);
    if (!prep.hasChanges) {
      return { scanned: prep.scanned, updated: 0, removed: 0, changes: [] };
    }
    const applied = this._runTx(() => this._applyPreparedBook(prep));
    return { scanned: prep.scanned, ...applied };
  }

  _resolveAnnotationTarget(a, fileWorkId) {
    const target = a.target || a.block || a.textId || fileWorkId;
    let textId = a.textId ?? null;
    let targetType = a.targetType || null;
    let workId = a.workId || null;

    if (!textId || !targetType || !workId) {
      if (typeof target === 'string' && target.includes(':')) {
        const colonIdx = target.lastIndexOf(':');
        const prefix = target.slice(0, colonIdx);
        const suffix = target.slice(colonIdx + 1);
        const tRow = this._stmts.getTextWorkById.get(prefix);
        if (tRow) {
          if (!textId) textId = prefix;
          if (!workId) workId = tRow.work_id;
          if (!targetType) targetType = suffix.startsWith('fn') ? 'footnote' : 'block';
        }
      } else if (typeof target === 'string') {
        const tRow = this._stmts.getTextWorkById.get(target);
        if (tRow) {
          if (!textId) textId = target;
          if (!workId) workId = tRow.work_id;
          if (!targetType) targetType = 'text';
        }
      }
    }

    if (!workId && textId) {
      const tRow = this._stmts.getTextWorkById.get(textId);
      if (tRow) workId = tRow.work_id;
    }
    if (!workId) workId = fileWorkId;
    if (!targetType) targetType = target.includes(':') ? 'block' : 'block';

    return { target, textId, workId, targetType };
  }

  async _syncSingleNoteFile(fileName, existingFiles) {
    const rel = `notes/${fileName}`;
    const filePath = path.join(this.archiveDir, 'notes', fileName);
    const st = await safeStat(filePath);
    const prevRow = existingFiles.get(rel);

    if (!st || !st.isFile()) {
      if (!prevRow) return { scanned: 1, updated: 0, removed: 0, changes: [] };
      const changes = [];
      this._runTx(() => {
        const oldIds = this._stmts.selectAnnotationIdsByFile.all(fileName);
        for (const r of oldIds) {
          this._stmts.deleteSearchByKey.run(`note:${r.id}`);
          changes.push({ kind: 'annotation', action: 'removed', id: r.id, workId: path.basename(fileName, '.jsonl') });
        }
        this._stmts.deleteAnnotationsByFile.run(fileName);
        this._stmts.deleteFile.run(rel);
      });
      return { scanned: 1, updated: 0, removed: 1, changes };
    }

    if (isSameStat(st, prevRow)) {
      return { scanned: 1, updated: 0, removed: 0, changes: [] };
    }

    const raw = await safeReadText(filePath);
    const rows = parseJsonl(raw);
    const fileWorkId = path.basename(fileName, '.jsonl');
    const changes = [];

    this._runTx(() => {
      const oldIds = new Set(this._stmts.selectAnnotationIdsByFile.all(fileName).map((r) => r.id));
      for (const oldId of oldIds) {
        this._stmts.deleteSearchByKey.run(`note:${oldId}`);
      }
      this._stmts.deleteAnnotationsByFile.run(fileName);

      const newIds = new Set();
      let seq = 0;
      for (const a of rows) {
        if (!a || typeof a !== 'object') continue;
        seq++;
        const { target, textId, workId, targetType } = this._resolveAnnotationTarget(a, fileWorkId);
        const quote = a.quote || '';
        const start = typeof a.start === 'number' ? a.start : 0;
        const end = typeof a.end === 'number' ? a.end : start + quote.length;
        const id = a.id || `a-${fileWorkId}-${String(seq).padStart(3, '0')}`;
        const norm = {
          id,
          date: a.date || todayIso(),
          kind: a.kind || 'note',
          workId,
          textId,
          target,
          targetType,
          quote,
          start,
          end,
          note: a.note || '',
          motifs: Array.isArray(a.motifs) ? a.motifs : [],
          links: Array.isArray(a.links) ? a.links : [],
        };

        this._stmts.upsertAnnotation.run(
          norm.id,
          fileName,
          seq,
          norm.workId,
          norm.textId,
          norm.target,
          norm.targetType,
          norm.date,
          norm.kind,
          norm.quote,
          norm.note,
          JSON.stringify(norm)
        );

        const wRow = this._stmts.getWorkById.get(norm.workId);
        const content = [norm.note, norm.quote].filter(Boolean).join('\n\n');
        this._stmts.upsertSearch.run(
          `note:${norm.id}`,
          'note',
          norm.id,
          norm.workId,
          norm.textId,
          norm.target,
          wRow ? wRow.author : '',
          wRow ? wRow.short : norm.workId,
          norm.kind,
          norm.date,
          content
        );

        newIds.add(norm.id);
        changes.push({
          kind: 'annotation',
          action: oldIds.has(norm.id) ? 'updated' : 'added',
          id: norm.id,
          workId: norm.workId,
          textId: norm.textId,
        });
      }

      for (const oldId of oldIds) {
        if (!newIds.has(oldId)) {
          changes.push({ kind: 'annotation', action: 'removed', id: oldId, workId: fileWorkId });
        }
      }

      this._stmts.upsertFile.run(rel, 'notes', fileWorkId, st.mtimeMs, st.size);
    });

    return { scanned: 1, updated: 1, removed: 0, changes };
  }

  async _syncSingleManuscript(dirName, existingFiles) {
    const msDir = path.join(this.archiveDir, 'manuscripts', dirName);
    const metaRel = `manuscripts/${dirName}/manuscript.json`;
    const metaStat = await safeStat(path.join(msDir, 'manuscript.json'));
    const mdEntries = (await safeReadDir(msDir))
      .filter((d) => d.isFile() && d.name.toLowerCase().endsWith('.md'))
      .map((d) => d.name)
      .sort(naturalSort);

    let scanned = 1;
    const mdStats = [];
    for (const fn of mdEntries) {
      const st = await safeStat(path.join(msDir, fn));
      scanned++;
      if (st && st.isFile()) mdStats.push({ fileName: fn, rel: `manuscripts/${dirName}/${fn}`, st });
    }

    const prefix = `manuscripts/${dirName}/`;
    const prevRels = [];
    for (const rel of existingFiles.keys()) {
      if (rel.startsWith(prefix)) prevRels.push(rel);
    }

    if ((!metaStat || !metaStat.isFile()) && mdStats.length === 0) {
      if (prevRels.length === 0 && !this._stmts.getManuscriptByDir.get(dirName)) {
        return { scanned, updated: 0, removed: 0, changes: [] };
      }
      const changes = [];
      this._runTx(() => {
        const oldMs = this._stmts.getManuscriptByDir.get(dirName);
        const oldChs = this._stmts.selectMsChapterIdsByDir.all(dirName);
        for (const ch of oldChs) this._stmts.deleteSearchByKey.run(`ms:${ch.id}`);
        if (oldMs) {
          this._stmts.deleteSearchByKey.run(`ms-root:${oldMs.id}`);
          changes.push({ kind: 'manuscript', action: 'removed', id: oldMs.id });
        }
        this._stmts.deleteMsChaptersByDir.run(dirName);
        this._stmts.deleteManuscriptByDir.run(dirName);
        this._stmts.deleteFilesByPrefix.run(`manuscripts/${dirName}/%`);
      });
      return { scanned, updated: 0, removed: prevRels.length || 1, changes };
    }

    // Check if anything changed in this manuscript directory
    const currentRelSet = new Set(mdStats.map((m) => m.rel));
    if (metaStat && metaStat.isFile()) currentRelSet.add(metaRel);

    let anyChanged = prevRels.length !== currentRelSet.size;
    if (!anyChanged && metaStat && metaStat.isFile()) {
      if (!isSameStat(metaStat, existingFiles.get(metaRel))) anyChanged = true;
    }
    if (!anyChanged) {
      for (const m of mdStats) {
        if (!isSameStat(m.st, existingFiles.get(m.rel))) {
          anyChanged = true;
          break;
        }
      }
    }
    if (!anyChanged) {
      return { scanned, updated: 0, removed: 0, changes: [] };
    }

    // Parse manuscript.json + all .md files for this manuscript
    const msRaw = metaStat && metaStat.isFile() ? await safeReadJson(path.join(msDir, 'manuscript.json')) : null;
    const ms = msRaw && typeof msRaw === 'object' ? msRaw : {};
    const msId = ms.id || dirName;

    const mdByName = new Map();
    const mdByNum = new Map();
    for (const m of mdStats) {
      const content = (await safeReadText(path.join(msDir, m.fileName))) || '';
      mdByName.set(m.fileName, content);
      const numMatch = /^(\d+)(?:-(.*))?\.md$/i.exec(m.fileName);
      if (numMatch) {
        const num = parseInt(numMatch[1], 10);
        if (!mdByNum.has(num)) mdByNum.set(num, { fileName: m.fileName, slug: numMatch[2] || '', content });
      }
    }

    const usedMdFiles = new Set();
    const declaredChapters = Array.isArray(ms.chapters) ? ms.chapters : [];
    const chapters = [];

    for (let i = 0; i < declaredChapters.length; i++) {
      const ch = declaredChapters[i];
      if (!ch || typeof ch !== 'object') continue;
      const n = ch.n != null ? Number(ch.n) : i + 1;
      const padded = String(n).padStart(2, '0');
      const chId = ch.id || `${msId}/${padded}`;

      let rawMarkdown = '';
      let matchedFile = null;
      if (ch.file && mdByName.has(ch.file)) {
        matchedFile = ch.file;
        rawMarkdown = mdByName.get(ch.file);
      } else if (mdByNum.has(n)) {
        const hit = mdByNum.get(n);
        matchedFile = hit.fileName;
        rawMarkdown = hit.content;
      } else if (typeof ch.rawText === 'string') {
        rawMarkdown = ch.rawText;
      } else if (Array.isArray(ch.text)) {
        rawMarkdown = ch.text.join('\n\n');
      }

      if (matchedFile) usedMdFiles.add(matchedFile);
      const paragraphs = splitParagraphs(rawMarkdown);
      const words = wordCount(paragraphs);

      chapters.push({
        id: chId,
        manuscriptId: msId,
        n,
        title: ch.title || `Chapter ${n}`,
        part: ch.part ?? 1,
        words,
        status: ch.status || 'drafting',
        lastEdited: ch.lastEdited || ms.started || todayIso(),
        summary: ch.summary || '',
        motifs: Array.isArray(ch.motifs) ? ch.motifs : [],
        hasFullText: true,
        text: paragraphs,
        rawText: rawMarkdown,
        ...(matchedFile ? { file: matchedFile } : {}),
        ...(ch.formerTitle ? { formerTitle: ch.formerTitle } : {}),
        ...(ch.published ? { published: ch.published } : {}),
      });
    }

    const usedNums = new Set(chapters.map((c) => c.n));
    for (const m of mdStats) {
      if (usedMdFiles.has(m.fileName)) continue;
      const rawMarkdown = mdByName.get(m.fileName) || '';
      const numMatch = /^(\d+)(?:-(.*))?\.md$/i.exec(m.fileName);
      let n = numMatch ? parseInt(numMatch[1], 10) : chapters.length + 1;
      while (usedNums.has(n)) n++;
      usedNums.add(n);

      const padded = String(n).padStart(2, '0');
      const rawSlug = numMatch && numMatch[2] ? numMatch[2] : path.basename(m.fileName, '.md');
      const titleFromFile = rawSlug.replace(/[-_]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()).trim() || `Chapter ${n}`;
      const paragraphs = splitParagraphs(rawMarkdown);
      const words = wordCount(paragraphs);

      chapters.push({
        id: `${msId}/${padded}`,
        manuscriptId: msId,
        n,
        title: titleFromFile,
        part: 1,
        words,
        status: 'drafting',
        lastEdited: ms.started || todayIso(),
        summary: '',
        motifs: [],
        hasFullText: true,
        text: paragraphs,
        rawText: rawMarkdown,
        file: m.fileName,
      });
    }

    chapters.sort((a, b) => a.n - b.n || naturalSort(a.id, b.id));
    const totalWords = chapters.reduce((acc, c) => acc + c.words, 0);
    const kind = ms.kind || 'novel';

    const msMetaObj = {
      id: msId,
      title: ms.title || dirName,
      subtitle: ms.subtitle || '',
      kind,
      status: ms.status || 'drafting',
      started: ms.started || todayIso(),
      words: totalWords,
      targetWords: ms.targetWords || (kind === 'essay' || kind === 'essays' ? 30000 : 80000),
      epigraph: ms.epigraph ?? null,
      premise: ms.premise || '',
      synopsis: Array.isArray(ms.synopsis) ? ms.synopsis : [],
      repo: ms.repo || {
        name: msId,
        path: '',
        remote: null,
        branch: 'main',
        branches: ['main'],
        commits: 0,
        firstCommit: null,
        lastCommit: null,
        ingested: null,
        lastSync: null,
        head: null,
        recentCommits: [],
        tree: [],
      },
      parts: Array.isArray(ms.parts) ? ms.parts : [],
      characters: Array.isArray(ms.characters) ? ms.characters : [],
      motifs: Array.isArray(ms.motifs) ? ms.motifs : [],
    };

    const changes = [];
    this._runTx(() => {
      const oldMs = this._stmts.getManuscriptByDir.get(dirName);
      const oldChs = this._stmts.selectMsChapterIdsByDir.all(dirName);
      for (const c of oldChs) this._stmts.deleteSearchByKey.run(`ms:${c.id}`);
      if (oldMs) this._stmts.deleteSearchByKey.run(`ms-root:${oldMs.id}`);
      this._stmts.deleteMsChaptersByDir.run(dirName);
      this._stmts.deleteManuscriptByDir.run(dirName);
      this._stmts.deleteFilesByPrefix.run(`manuscripts/${dirName}/%`);

      this._stmts.upsertManuscript.run(
        msMetaObj.id,
        dirName,
        msMetaObj.title,
        msMetaObj.kind,
        msMetaObj.started,
        msMetaObj.words,
        JSON.stringify(msMetaObj)
      );

      this._stmts.upsertSearch.run(
        `ms-root:${msMetaObj.id}`,
        'manuscript',
        msMetaObj.id,
        msMetaObj.id,
        null,
        null,
        '',
        msMetaObj.title,
        msMetaObj.subtitle || msMetaObj.kind,
        msMetaObj.started,
        [msMetaObj.premise, ...(msMetaObj.synopsis || [])].filter(Boolean).join('\n\n')
      );

      for (const ch of chapters) {
        this._stmts.upsertMsChapter.run(
          ch.id,
          msMetaObj.id,
          dirName,
          ch.n,
          ch.file || null,
          ch.title,
          ch.words,
          ch.lastEdited,
          JSON.stringify(ch),
          ch.rawText
        );
        this._stmts.upsertSearch.run(
          `ms:${ch.id}`,
          'manuscript',
          ch.id,
          msMetaObj.id,
          ch.id,
          null,
          '',
          `${msMetaObj.title} · ${ch.title}`,
          ch.title,
          ch.lastEdited,
          ch.rawText || ch.summary || ''
        );
      }

      if (metaStat && metaStat.isFile()) {
        this._stmts.upsertFile.run(metaRel, 'ms_meta', msMetaObj.id, metaStat.mtimeMs, metaStat.size);
      }
      for (const m of mdStats) {
        this._stmts.upsertFile.run(m.rel, 'ms_md', msMetaObj.id, m.st.mtimeMs, m.st.size);
      }

      changes.push({
        kind: 'manuscript',
        action: oldMs ? 'updated' : 'added',
        id: msMetaObj.id,
      });
    });

    return { scanned, updated: mdStats.length + (metaStat ? 1 : 0), removed: 0, changes };
  }

  async _syncSingleMemoryFile(relPath, existingFiles) {
    const absPath = path.join(this.archiveDir, ...relPath.split('/'));
    const st = await safeStat(absPath);
    const prevRow = existingFiles.get(relPath);

    if (!st || !st.isFile()) {
      if (!prevRow) return { scanned: 1, updated: 0, removed: 0, changes: [] };
      const changes = [];
      this._runTx(() => {
        const oldMem = this._stmts.getMemoryByRel.get(relPath);
        if (oldMem) {
          this._stmts.deleteSearchByKey.run(`mem:${oldMem.id}`);
          this._stmts.deleteMemoryByRel.run(relPath);
          changes.push({ kind: 'memory', action: 'removed', id: oldMem.id });
        }
        this._stmts.deleteFile.run(relPath);
      });
      return { scanned: 1, updated: 0, removed: 1, changes };
    }

    if (isSameStat(st, prevRow)) {
      return { scanned: 1, updated: 0, removed: 0, changes: [] };
    }

    const raw = (await safeReadText(absPath)) || '';
    const fileName = path.posix.basename(relPath);
    const { fm, body } = parseFrontMatter(raw);
    const baseName = path.basename(fileName, '.md');
    const dateMatch = /^(\d{4}-\d{2}-\d{2})(?:-(.+))?$/.exec(baseName);
    const date = (typeof fm.date === 'string' && fm.date) || (dateMatch ? dateMatch[1] : todayIso());
    const slug = (dateMatch && dateMatch[2]) ? dateMatch[2] : slugify(fm.title || baseName, 'entry');

    const paragraphs = splitParagraphs(body);
    const title = (typeof fm.title === 'string' && fm.title)
      || (slug ? slug.replace(/-/g, ' ').replace(/^\w/, (c) => c.toUpperCase()) : `h-${date}`);
    const links = Array.isArray(fm.links) ? fm.links : (typeof fm.links === 'string' ? [fm.links] : []);
    const motifs = Array.isArray(fm.motifs) ? fm.motifs : (typeof fm.motifs === 'string' ? [fm.motifs] : []);
    const turns = Array.isArray(fm.turns) ? fm.turns : null;
    const words = wordCount(paragraphs) + (turns ? wordCount(turns.map((t) => t.text || '')) : 0);

    const changes = [];
    this._runTx(() => {
      const oldMem = this._stmts.getMemoryByRel.get(relPath);
      const otherIds = new Set(
        this._stmts.allMemoryIds.all()
          .filter((r) => r.rel_path !== relPath)
          .map((r) => r.id)
      );

      let id = typeof fm.id === 'string' && fm.id ? fm.id : (baseName.startsWith('h-') ? baseName : `h-${date}`);
      if (otherIds.has(id)) {
        id = `h-${date}-${slug}`;
        let suffix = 2;
        while (otherIds.has(id)) {
          id = `h-${date}-${slug}-${suffix++}`;
        }
      }

      if (oldMem && oldMem.id !== id) {
        this._stmts.deleteSearchByKey.run(`mem:${oldMem.id}`);
        this._stmts.deleteMemoryByRel.run(relPath);
      }

      const memObj = {
        id,
        date,
        kind: (typeof fm.kind === 'string' && fm.kind) || 'journal',
        title,
        text: paragraphs,
        place: fm.place || null,
        source: fm.source || fileName,
        with: fm.with || null,
        voice: (typeof fm.voice === 'string' && fm.voice) || 'human',
        links,
        motifs,
        words,
        ...(turns ? { turns } : {}),
      };

      this._stmts.upsertMemory.run(
        memObj.id,
        relPath,
        fileName,
        memObj.date,
        memObj.kind,
        memObj.title,
        memObj.voice,
        memObj.words,
        JSON.stringify(memObj)
      );

      const contentParts = [...paragraphs];
      if (turns) {
        for (const t of turns) {
          if (t && t.text) contentParts.push(t.text);
        }
      }
      this._stmts.upsertSearch.run(
        `mem:${memObj.id}`,
        'memory',
        memObj.id,
        null,
        null,
        null,
        '',
        memObj.title,
        memObj.kind,
        memObj.date,
        contentParts.join('\n\n')
      );

      this._stmts.upsertFile.run(relPath, 'memory', memObj.id, st.mtimeMs, st.size);
      changes.push({
        kind: 'memory',
        action: oldMem ? 'updated' : 'added',
        id: memObj.id,
      });
    });

    return { scanned: 1, updated: 1, removed: 0, changes };
  }

  async _syncSingleAgent(agentId, existingFiles) {
    const agentDir = path.join(this.archiveDir, 'memory', 'agents', agentId);
    const files = (await safeReadDir(agentDir))
      .filter((d) => d.isFile() && d.name.toLowerCase().endsWith('.jsonl'))
      .map((d) => d.name)
      .sort(naturalSort);

    const fileStats = [];
    for (const fn of files) {
      const st = await safeStat(path.join(agentDir, fn));
      if (st && st.isFile()) {
        fileStats.push({ fileName: fn, rel: `memory/agents/${agentId}/${fn}`, st });
      }
    }

    const prefix = `memory/agents/${agentId}/`;
    const prevRels = [];
    for (const rel of existingFiles.keys()) {
      if (rel.startsWith(prefix)) prevRels.push(rel);
    }

    let anyChanged = prevRels.length !== fileStats.length;
    if (!anyChanged) {
      for (const f of fileStats) {
        if (!isSameStat(f.st, existingFiles.get(f.rel))) {
          anyChanged = true;
          break;
        }
      }
    }
    if (!anyChanged) {
      return { scanned: fileStats.length, updated: 0, removed: 0, changes: [] };
    }

    const buckets = { understanding: [], interpretations: [], hypotheses: [], research: [] };
    const entries = [];
    for (const f of fileStats) {
      const raw = await safeReadText(path.join(agentDir, f.fileName));
      const rows = parseJsonl(raw);
      for (const entry of rows) {
        if (!entry || typeof entry !== 'object') continue;
        const bucket = bucketForEntry(entry, f.fileName);
        const norm = normalizeAgentEntry(agentId, bucket, entry, buckets[bucket].length);
        buckets[bucket].push(norm);
        entries.push({ bucket, fileName: f.fileName, seq: buckets[bucket].length - 1, norm });
      }
    }

    const changes = [];
    this._runTx(() => {
      this._stmts.deleteSearchByPrefix.run(`agent:${agentId}:%`);
      this._stmts.deleteAgentMemoryByAgent.run(agentId);
      this._stmts.deleteFilesByPrefix.run(`memory/agents/${agentId}/%`);

      for (const { bucket, fileName, seq, norm } of entries) {
        const dt = norm.date || norm.updated || norm.created || '';
        const title = norm.title || norm.claim || norm.question || norm.id;
        this._stmts.upsertAgentMemory.run(
          norm.id,
          agentId,
          bucket,
          fileName,
          seq,
          dt,
          title,
          JSON.stringify(norm)
        );
        const contentParts = [norm.text, norm.claim, norm.summary, ...(norm.findings || [])].filter(Boolean);
        this._stmts.upsertSearch.run(
          `agent:${agentId}:${norm.id}`,
          'agent',
          norm.id,
          null,
          null,
          norm.target || null,
          agentId,
          title,
          norm.kind,
          dt,
          contentParts.join('\n\n')
        );
      }

      for (const f of fileStats) {
        this._stmts.upsertFile.run(f.rel, 'agent_memory', agentId, f.st.mtimeMs, f.st.size);
      }

      changes.push({ kind: 'agent-memory', action: 'updated', id: agentId });
    });

    return { scanned: fileStats.length, updated: fileStats.length, removed: Math.max(0, prevRels.length - fileStats.length), changes };
  }

  async _syncSingleSummonFile(fileName, existingFiles) {
    const rel = `summons/${fileName}`;
    const filePath = path.join(this.archiveDir, 'summons', fileName);
    const st = await safeStat(filePath);
    const prevRow = existingFiles.get(rel);

    if (!st || !st.isFile()) {
      if (!prevRow) return { scanned: 1, updated: 0, removed: 0, changes: [] };
      const changes = [];
      this._runTx(() => {
        const oldS = this._stmts.getSummonByFile.get(fileName);
        if (oldS) {
          this._stmts.deleteSearchByKey.run(`summons:${oldS.id}`);
          this._stmts.deleteSummonByFile.run(fileName);
          changes.push({ kind: 'summons', action: 'removed', id: oldS.id });
        }
        this._stmts.deleteFile.run(rel);
      });
      return { scanned: 1, updated: 0, removed: 1, changes };
    }

    if (isSameStat(st, prevRow)) {
      return { scanned: 1, updated: 0, removed: 0, changes: [] };
    }

    const s = await safeReadJson(filePath);
    const changes = [];
    this._runTx(() => {
      const oldS = this._stmts.getSummonByFile.get(fileName);
      if (!s || typeof s !== 'object') {
        if (oldS) {
          this._stmts.deleteSearchByKey.run(`summons:${oldS.id}`);
          this._stmts.deleteSummonByFile.run(fileName);
          changes.push({ kind: 'summons', action: 'removed', id: oldS.id });
        }
        this._stmts.upsertFile.run(rel, 'summons', fileName, st.mtimeMs, st.size);
        return;
      }

      const anchorRaw = s.anchor && typeof s.anchor === 'object' ? s.anchor : {};
      const residueRaw = s.residue && typeof s.residue === 'object' ? s.residue : {};
      const response = Array.isArray(s.response)
        ? s.response.map((p) => String(p))
        : (typeof s.response === 'string' && s.response.trim() ? splitParagraphs(s.response) : []);

      const norm = {
        id: s.id || path.basename(fileName, '.json'),
        date: s.date || todayIso(),
        surface: s.surface || 'reader',
        agent: s.agent || 'claude',
        anchor: {
          ref: anchorRaw.ref || anchorRaw.block || anchorRaw.textId || null,
          quote: anchorRaw.quote || '',
        },
        prompt: s.prompt || '',
        response,
        followups: Array.isArray(s.followups) ? s.followups : [],
        residue: {
          gloss: residueRaw.gloss || '',
          crossrefs: Array.isArray(residueRaw.crossrefs) ? residueRaw.crossrefs : [],
          memory: Array.isArray(residueRaw.memory) ? residueRaw.memory : [],
          ...(residueRaw.hypothesis ? { hypothesis: residueRaw.hypothesis } : {}),
        },
      };

      if (oldS && oldS.id !== norm.id) {
        this._stmts.deleteSearchByKey.run(`summons:${oldS.id}`);
        this._stmts.deleteSummonByFile.run(fileName);
      }

      this._stmts.upsertSummon.run(
        norm.id,
        fileName,
        norm.date,
        norm.agent,
        norm.surface,
        norm.anchor.ref,
        norm.anchor.quote,
        norm.prompt,
        JSON.stringify(norm)
      );

      const contentParts = [
        norm.prompt,
        norm.anchor.quote,
        norm.residue.gloss,
        ...norm.response,
        ...norm.followups.map((f) => (f && f.text ? String(f.text) : '')),
      ].filter(Boolean);

      this._stmts.upsertSearch.run(
        `summons:${norm.id}`,
        'summons',
        norm.id,
        null,
        null,
        norm.anchor.ref,
        norm.agent,
        norm.residue.gloss || norm.prompt || norm.id,
        norm.surface,
        norm.date,
        contentParts.join('\n\n')
      );

      this._stmts.upsertFile.run(rel, 'summons', norm.id, st.mtimeMs, st.size);
      changes.push({
        kind: 'summons',
        action: oldS ? 'updated' : 'added',
        id: norm.id,
      });
    });

    return { scanned: 1, updated: 1, removed: 0, changes };
  }

  async _syncStateFile(existingFiles) {
    const rel = 'state.json';
    const filePath = path.join(this.archiveDir, 'state.json');
    const st = await safeStat(filePath);
    const prevRow = existingFiles.get(rel);

    if (!st || !st.isFile()) {
      if (!prevRow) return { scanned: 1, updated: 0, removed: 0, changes: [] };
      this._runTx(() => {
        this._stmts.upsertState.run('{}');
        this._stmts.deleteFile.run(rel);
      });
      return { scanned: 1, updated: 0, removed: 1, changes: [{ kind: 'state', action: 'updated', id: 'state' }] };
    }

    if (isSameStat(st, prevRow)) {
      return { scanned: 1, updated: 0, removed: 0, changes: [] };
    }

    let stateObj = {};
    const parsed = await safeReadJson(filePath);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      stateObj = parsed;
    }

    this._runTx(() => {
      this._stmts.upsertState.run(JSON.stringify(stateObj));
      this._stmts.upsertFile.run(rel, 'state', 'state', st.mtimeMs, st.size);
    });
    return { scanned: 1, updated: 1, removed: 0, changes: [{ kind: 'state', action: 'updated', id: 'state' }] };
  }

  _resolveAllNoteLinks() {
    const allNotes = this._stmts.allLinkedNoteTargets.all();
    const byRelLower = new Map();
    const byStemLower = new Map();
    const byAliasLower = new Map();

    const addToBucket = (map, key, id) => {
      if (!key) return;
      let arr = map.get(key);
      if (!arr) { arr = []; map.set(key, arr); }
      if (!arr.includes(id)) arr.push(id);
    };

    for (const n of allNotes) {
      const relLower = n.rel_path.toLowerCase();
      byRelLower.set(relLower, n.id);
      if (n.ext && relLower.endsWith(n.ext)) {
        byRelLower.set(relLower.slice(0, -n.ext.length), n.id);
      }
      const stem = (n.ext && n.file_name.toLowerCase().endsWith(n.ext))
        ? n.file_name.slice(0, -n.ext.length).toLowerCase()
        : n.file_name.toLowerCase();
      addToBucket(byStemLower, stem, n.id);
      addToBucket(byStemLower, n.file_name.toLowerCase(), n.id);
      if (n.title) addToBucket(byAliasLower, n.title.toLowerCase(), n.id);
      try {
        const aliases = JSON.parse(n.aliases_json || '[]');
        for (const a of aliases) {
          if (a) addToBucket(byAliasLower, String(a).toLowerCase(), n.id);
        }
      } catch {}
    }

    const resolveTarget = (srcId, targetRaw, kind) => {
      const raw = String(targetRaw || '').trim();
      if (!raw) return { targetId: srcId, status: 'resolved' }; // Same-file heading/block link [[#heading]]

      const srcRel = srcId.startsWith('note:') ? srcId.slice(5) : '';
      const srcDir = path.posix.dirname(srcRel) === '.' ? '' : path.posix.dirname(srcRel);
      const normRaw = toPosixRel(raw);

      if (kind === 'markdown' || normRaw.startsWith('./') || normRaw.startsWith('../')) {
        const joined = path.posix.normalize(srcDir ? `${srcDir}/${normRaw}` : normRaw).toLowerCase();
        if (byRelLower.has(joined)) return { targetId: byRelLower.get(joined), status: 'resolved' };
      }

      const lower = normRaw.toLowerCase();
      if (byRelLower.has(lower)) return { targetId: byRelLower.get(lower), status: 'resolved' };

      const stemHits = byStemLower.get(lower);
      if (stemHits && stemHits.length === 1) return { targetId: stemHits[0], status: 'resolved' };
      if (stemHits && stemHits.length > 1) return { targetId: null, status: 'ambiguous' };

      const aliasHits = byAliasLower.get(lower);
      if (aliasHits && aliasHits.length === 1) return { targetId: aliasHits[0], status: 'resolved' };
      if (aliasHits && aliasHits.length > 1) return { targetId: null, status: 'ambiguous' };

      return { targetId: null, status: 'unresolved' };
    };

    const links = this._stmts.allNonExternalNoteLinks.all();
    for (const lnk of links) {
      const res = resolveTarget(lnk.src_id, lnk.target_raw, lnk.kind);
      if (res.targetId !== lnk.target_id || res.status !== lnk.status) {
        this._stmts.updateNoteLinkResolution.run(res.targetId, res.status, lnk.id);
      }
    }
  }

  async _syncLinkedNotes(existingFiles, onlyNoteRels = null) {
    const notesRoot = path.join(this.archiveDir, 'memory', 'notes');
    let candidates;
    let isFullScan = onlyNoteRels === null;

    if (isFullScan) {
      candidates = await walkLinkedNoteFiles(notesRoot);
    } else {
      candidates = onlyNoteRels.map((rel) => ({
        rel,
        abs: path.join(notesRoot, ...rel.split('/')),
        ext: path.posix.extname(rel).toLowerCase(),
      }));
    }

    const statted = await mapConcurrent(candidates, STAT_CONCURRENCY, async (c) => {
      const st = await safeStat(c.abs);
      return { ...c, fileRel: `memory/notes/${c.rel}`, st };
    });

    const toUpdate = [];
    const toRemove = [];
    for (const item of statted) {
      if (!item.st || !item.st.isFile()) {
        if (existingFiles.has(item.fileRel) || this._stmts.getLinkedNoteByRel.get(item.rel)) {
          toRemove.push(item);
        }
        continue;
      }
      if (!isSameStat(item.st, existingFiles.get(item.fileRel))) {
        toUpdate.push(item);
      }
    }

    if (isFullScan) {
      const diskSet = new Set(statted.filter((s) => s.st && s.st.isFile()).map((s) => s.fileRel));
      for (const [rel, row] of existingFiles) {
        if (row.kind === 'linked_note' && !diskSet.has(rel)) {
          const noteRel = rel.slice('memory/notes/'.length);
          toRemove.push({ rel: noteRel, fileRel: rel });
        }
      }
    }

    if (toUpdate.length === 0 && toRemove.length === 0) {
      return { scanned: statted.length, updated: 0, removed: 0, changes: [] };
    }

    const changes = [];
    let updated = 0;
    let removed = 0;
    let noteSetChanged = false;

    // Remove deleted notes
    if (toRemove.length > 0) {
      this._runTx(() => {
        for (const item of toRemove) {
          const old = this._stmts.getLinkedNoteByRel.get(item.rel);
          const id = old ? old.id : `note:${item.rel}`;
          this._stmts.deleteNoteLinksBySrc.run(id);
          this._stmts.deleteSearchByKey.run(`note-doc:${item.rel}`);
          this._stmts.deleteLinkedNoteByRel.run(item.rel);
          this._stmts.deleteFile.run(item.fileRel);
          changes.push({ kind: 'note-doc', action: 'removed', id, relPath: item.rel });
          removed++;
          noteSetChanged = true;
        }
      });
    }

    // Update changed/added notes in bounded batches so >10k-word notes don't spike RAM
    const NOTE_BATCH = 40;
    for (let i = 0; i < toUpdate.length; i += NOTE_BATCH) {
      const batch = toUpdate.slice(i, i + NOTE_BATCH);
      const parsedBatch = await mapConcurrent(batch, 16, async (item) => {
        const raw = (await safeReadText(item.abs)) || '';
        const parsed = parseLinkedNoteContent(item.rel, item.ext, raw, item.st.mtimeMs);
        return { item, parsed };
      });

      this._runTx(() => {
        for (const { item, parsed } of parsedBatch) {
          const existed = Boolean(this._stmts.getLinkedNoteByRel.get(item.rel));
          if (!existed) noteSetChanged = true;

          this._stmts.upsertLinkedNote.run(
            parsed.id,
            parsed.relPath,
            parsed.folder,
            parsed.fileName,
            parsed.ext,
            parsed.title,
            parsed.created,
            parsed.updated,
            item.st.mtimeMs,
            item.st.size,
            parsed.words,
            JSON.stringify(parsed.tags),
            JSON.stringify(parsed.aliases),
            JSON.stringify(parsed.headings),
            JSON.stringify(parsed.blocks),
            JSON.stringify(parsed.tasks),
            JSON.stringify(parsed.features),
            JSON.stringify(parsed.meta)
          );

          this._stmts.deleteNoteLinksBySrc.run(parsed.id);
          for (const lnk of parsed.rawLinks) {
            this._stmts.insertNoteLink.run(
              parsed.id,
              lnk.targetRaw,
              null,
              lnk.heading,
              lnk.blockId,
              lnk.alias,
              lnk.kind,
              lnk.line,
              lnk.external ? 'external' : 'unresolved'
            );
          }

          this._stmts.upsertSearch.run(
            `note-doc:${parsed.relPath}`,
            'note-doc',
            parsed.id,
            null,
            null,
            null,
            '',
            parsed.title,
            parsed.folder,
            parsed.updated,
            parsed.plainText
          );

          this._stmts.upsertFile.run(item.fileRel, 'linked_note', parsed.id, item.st.mtimeMs, item.st.size);
          changes.push({
            kind: 'note-doc',
            action: existed ? 'updated' : 'added',
            id: parsed.id,
            relPath: parsed.relPath,
          });
          updated++;
        }
      });
    }

    // Re-resolve wikilinks & markdown links whenever notes were added/removed/updated
    if (updated > 0 || noteSetChanged) {
      this._runTx(() => {
        this._resolveAllNoteLinks();
      });
    }

    return { scanned: statted.length, updated, removed, changes };
  }

  // ---------- Query methods ----------

  getHealth() {
    this._ensureOpen();
    const db = this.db;
    const countOf = (table) => Number(db.prepare(`SELECT COUNT(*) AS c FROM ${table}`).get()?.c || 0);
    return {
      ok: true,
      archive: this.archiveDir,
      counts: {
        works: countOf('works'),
        texts: countOf('texts'),
        annotations: countOf('annotations'),
        manuscripts: countOf('manuscripts'),
        memory: countOf('memories'),
        summons: countOf('summons'),
      },
    };
  }

  getState() {
    this._ensureOpen();
    const row = this._stmts.getState.get();
    if (!row) return {};
    try {
      const parsed = JSON.parse(row.data_json);
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    } catch {
      return {};
    }
  }

  _hydrateLinkedNoteRow(row) {
    if (!row) return null;
    return {
      id: row.id,
      relPath: row.rel_path,
      folder: row.folder,
      fileName: row.file_name,
      ext: row.ext,
      title: row.title,
      created: row.created,
      updated: row.updated,
      mtimeMs: row.mtime_ms,
      size: row.size,
      words: row.words,
      tags: JSON.parse(row.tags_json || '[]'),
      aliases: JSON.parse(row.aliases_json || '[]'),
      headings: JSON.parse(row.headings_json || '[]'),
      blocks: JSON.parse(row.blocks_json || '[]'),
      tasks: JSON.parse(row.tasks_json || '[]'),
      features: JSON.parse(row.features_json || '{}'),
      meta: JSON.parse(row.meta_json || '{}'),
    };
  }

  getLinkedNotes({ folder = null } = {}) {
    this._ensureOpen();
    const rows = folder !== null
      ? this.db.prepare('SELECT * FROM linked_notes WHERE folder = ? ORDER BY rel_path ASC').all(folder)
      : this.db.prepare('SELECT * FROM linked_notes ORDER BY rel_path ASC').all();
    return rows.map((r) => this._hydrateLinkedNoteRow(r));
  }

  getLinkedNoteById(id) {
    this._ensureOpen();
    const row = this.db.prepare('SELECT * FROM linked_notes WHERE id = ?').get(id);
    return this._hydrateLinkedNoteRow(row);
  }

  getNoteLinks(noteId) {
    this._ensureOpen();
    return this.db
      .prepare('SELECT src_id AS srcId, target_raw AS targetRaw, target_id AS targetId, heading, block_id AS blockId, alias, kind, line, status FROM note_links WHERE src_id = ? ORDER BY line ASC, id ASC')
      .all(noteId);
  }

  getNoteBacklinks(noteId) {
    this._ensureOpen();
    return this.db
      .prepare('SELECT src_id AS srcId, target_raw AS targetRaw, target_id AS targetId, heading, block_id AS blockId, alias, kind, line, status FROM note_links WHERE target_id = ? ORDER BY src_id ASC, line ASC')
      .all(noteId);
  }

  getWorkById(workId) {
    this._ensureOpen();
    const row = this._stmts.getWorkById.get(workId);
    if (!row) return null;
    const work = JSON.parse(row.meta_json);
    const textIds = this.db
      .prepare('SELECT id FROM texts WHERE work_id = ? ORDER BY seq ASC, file_name ASC')
      .all(workId)
      .map((r) => r.id);
    const annCount = Number(
      this.db.prepare('SELECT COUNT(*) AS c FROM annotations WHERE work_id = ?').get(workId)?.c || 0
    );
    work.anchorTexts = textIds;
    work.annotationsInCorpus = annCount;
    work.annotationCount = annCount;
    return work;
  }

  _readChapterBlocksSync(textId, dirName, fileName) {
    const filePath = path.join(this.archiveDir, 'books', dirName, 'text', fileName);
    try {
      const raw = fs.readFileSync(filePath, 'utf8');
      const ch = JSON.parse(raw);
      return normalizeBlocksAndFootnotes(textId, ch.blocks, ch.footnotes);
    } catch {
      return { blocks: [], footnotes: [] };
    }
  }

  getTextById(textId) {
    this._ensureOpen();
    const row = this.db
      .prepare(
        `SELECT id, work_id, dir_name, file_name, seq, title, label, short, form, author, translator, source_json,
                words, chars, block_count, paragraphs, speeches, stanzas, lines, extra_json
         FROM texts WHERE id = ?`
      )
      .get(textId);
    if (!row) return null;

    const prevRow = this.db
      .prepare('SELECT id FROM texts WHERE work_id = ? AND seq < ? ORDER BY seq DESC LIMIT 1')
      .get(row.work_id, row.seq);
    const nextRow = this.db
      .prepare('SELECT id FROM texts WHERE work_id = ? AND seq > ? ORDER BY seq ASC LIMIT 1')
      .get(row.work_id, row.seq);
    const annRows = this.db
      .prepare('SELECT id, date, data_json FROM annotations WHERE text_id = ?')
      .all(textId);
    annRows.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : naturalSort(a.id, b.id)));
    const extra = row.extra_json && row.extra_json !== '{}' ? JSON.parse(row.extra_json) : {};
    const { blocks, footnotes } = this._readChapterBlocksSync(row.id, row.dir_name, row.file_name);

    return {
      ...extra,
      id: row.id,
      workId: row.work_id,
      title: row.title,
      label: row.label,
      short: row.short,
      form: row.form,
      author: row.author,
      translator: row.translator,
      source: JSON.parse(row.source_json),
      words: row.words,
      chars: row.chars,
      blockCount: row.block_count,
      paragraphs: row.paragraphs,
      speeches: row.speeches,
      stanzas: row.stanzas,
      lines: row.lines,
      blocks,
      footnotes,
      annotations: annRows.map((r) => JSON.parse(r.data_json)),
      prevId: prevRow ? prevRow.id : null,
      nextId: nextRow ? nextRow.id : null,
    };
  }

  getTextsByIds(ids) {
    this._ensureOpen();
    if (!Array.isArray(ids) || ids.length === 0) return [];
    const out = [];
    for (const id of ids) {
      const t = this.getTextById(id);
      if (t) out.push(t);
    }
    return out;
  }

  getWorkTexts(workId, { includeBlocks = false } = {}) {
    this._ensureOpen();
    const rows = this.db
      .prepare(
        `SELECT id, work_id, dir_name, file_name, title, label, short, form, author, translator, source_json,
                words, chars, block_count, paragraphs, speeches, stanzas, lines, extra_json
         FROM texts WHERE work_id = ? ORDER BY seq ASC, file_name ASC`
      )
      .all(workId);
    const sourceCache = new Map();
    const parseSource = (s) => {
      let val = sourceCache.get(s);
      if (val === undefined) { val = JSON.parse(s); sourceCache.set(s, val); }
      return val;
    };
    return rows.map((row) => {
      const extra = row.extra_json && row.extra_json !== '{}' ? JSON.parse(row.extra_json) : {};
      const body = includeBlocks
        ? this._readChapterBlocksSync(row.id, row.dir_name, row.file_name)
        : { blocks: [], footnotes: [] };
      return {
        ...extra,
        id: row.id,
        workId: row.work_id,
        title: row.title,
        label: row.label,
        short: row.short,
        form: row.form,
        author: row.author,
        translator: row.translator,
        source: parseSource(row.source_json),
        words: row.words,
        chars: row.chars,
        blockCount: row.block_count,
        paragraphs: row.paragraphs,
        speeches: row.speeches,
        stanzas: row.stanzas,
        lines: row.lines,
        blocks: body.blocks,
        footnotes: body.footnotes,
        ...(includeBlocks ? {} : { _blocksLoaded: false }),
      };
    });
  }

  loadArchiveData({ includeBlocks = true } = {}) {
    this._ensureOpen();
    const db = this.db;

    // 1. Works (sorted by dir_name naturalSort to match archive.mjs)
    const workRows = db.prepare('SELECT id, dir_name, meta_json FROM works').all();
    workRows.sort((a, b) => naturalSort(a.dir_name, b.dir_name));

    const works = [];
    const workById = new Map();
    const workOrder = new Map();
    for (let i = 0; i < workRows.length; i++) {
      const w = JSON.parse(workRows[i].meta_json);
      w.anchorTexts = [];
      w.annotationsInCorpus = 0;
      w.annotationCount = 0;
      works.push(w);
      workById.set(w.id, w);
      workOrder.set(w.id, i);
    }

    // 2. Texts (ordered by work dir_name naturalSort, then chapter seq)
    const textRows = db
      .prepare(
        `SELECT id, work_id, dir_name, file_name, seq, title, label, short, form, author, translator, source_json,
                words, chars, block_count, paragraphs, speeches, stanzas, lines, extra_json
         FROM texts`
      )
      .all();
    textRows.sort((a, b) => {
      const wa = workOrder.get(a.work_id) ?? 1e9;
      const wb = workOrder.get(b.work_id) ?? 1e9;
      if (wa !== wb) return wa - wb;
      return a.seq - b.seq;
    });

    const sourceCache = new Map();
    const texts = new Array(textRows.length);
    for (let i = 0; i < textRows.length; i++) {
      const r = textRows[i];
      let src = sourceCache.get(r.source_json);
      if (src === undefined) {
        src = JSON.parse(r.source_json);
        sourceCache.set(r.source_json, src);
      }
      const extra = r.extra_json && r.extra_json !== '{}' ? JSON.parse(r.extra_json) : null;
      const body = includeBlocks
        ? this._readChapterBlocksSync(r.id, r.dir_name, r.file_name)
        : null;
      const obj = {
        ...(extra || {}),
        id: r.id,
        workId: r.work_id,
        title: r.title,
        label: r.label,
        short: r.short,
        form: r.form,
        author: r.author,
        translator: r.translator,
        source: src,
        words: r.words,
        chars: r.chars,
        blockCount: r.block_count,
        paragraphs: r.paragraphs,
        speeches: r.speeches,
        stanzas: r.stanzas,
        lines: r.lines,
        blocks: body ? body.blocks : [],
        footnotes: body ? body.footnotes : [],
        ...(includeBlocks ? {} : { _blocksLoaded: false }),
      };
      texts[i] = obj;
      const w = workById.get(r.work_id);
      if (w) w.anchorTexts.push(r.id);
    }

    // 3. Annotations (sorted by date, then id naturalSort)
    const annRows = db.prepare('SELECT id, date, work_id, data_json FROM annotations').all();
    annRows.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : naturalSort(a.id, b.id)));
    const annotations = new Array(annRows.length);
    for (let i = 0; i < annRows.length; i++) {
      const a = JSON.parse(annRows[i].data_json);
      annotations[i] = a;
      const w = workById.get(a.workId);
      if (w) {
        w.annotationsInCorpus += 1;
        w.annotationCount += 1;
      }
    }

    // 4. Manuscripts + chapters
    const msRows = db.prepare('SELECT id, dir_name, data_json FROM manuscripts').all();
    msRows.sort((a, b) => naturalSort(a.dir_name, b.dir_name));
    const chRows = db
      .prepare('SELECT manuscript_id, n, id, data_json FROM manuscript_chapters ORDER BY manuscript_id ASC, n ASC')
      .all();
    const chByMs = new Map();
    for (const r of chRows) {
      let arr = chByMs.get(r.manuscript_id);
      if (!arr) {
        arr = [];
        chByMs.set(r.manuscript_id, arr);
      }
      arr.push(JSON.parse(r.data_json));
    }
    const manuscripts = msRows.map((r) => {
      const m = JSON.parse(r.data_json);
      const chs = chByMs.get(r.id) || [];
      chs.sort((a, b) => a.n - b.n || naturalSort(a.id, b.id));
      m.chapters = chs;
      return m;
    });

    // 5. Memories
    const memRows = db.prepare('SELECT id, date, data_json FROM memories').all();
    memRows.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : naturalSort(a.id, b.id)));
    const memories = memRows.map((r) => JSON.parse(r.data_json));

    // 6. Agent memory
    const agentMemory = {};
    for (const aid of AGENT_IDS) {
      agentMemory[aid] = { understanding: [], interpretations: [], hypotheses: [], research: [] };
    }
    const amRows = db
      .prepare('SELECT agent_id, bucket, data_json FROM agent_memory ORDER BY agent_id ASC, bucket ASC, seq ASC')
      .all();
    for (const r of amRows) {
      if (agentMemory[r.agent_id] && agentMemory[r.agent_id][r.bucket]) {
        agentMemory[r.agent_id][r.bucket].push(JSON.parse(r.data_json));
      }
    }

    // 7. Summons
    const sumRows = db.prepare('SELECT id, date, data_json FROM summons').all();
    sumRows.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : naturalSort(a.id, b.id)));
    const summons = sumRows.map((r) => JSON.parse(r.data_json));

    // 8. State
    const state = this.getState();

    return {
      works,
      texts,
      annotations,
      manuscripts,
      memories,
      agentMemory,
      summons,
      state,
    };
  }

  // ---------- File Watcher ----------

  startWatching() {
    if (this.watching || this.closed) return;
    if (!fs.existsSync(this.archiveDir)) return;

    const onFsEvent = (_eventType, filename) => {
      if (this.closed) return;
      if (!filename) {
        this._watchNeedsFullScan = true;
      } else {
        const rel = toPosixRel(String(filename));
        if (isIgnoredWatchPath(rel)) return;
        this._watchDirtyPaths.add(rel);
      }
      this._scheduleWatchSync();
    };

    try {
      const w = fs.watch(this.archiveDir, { recursive: true, persistent: false }, onFsEvent);
      w.on('error', () => {
        this._watchNeedsFullScan = true;
      });
      this._watchers.push(w);
      this.watching = true;
    } catch {
      // Fallback for platforms without recursive fs.watch: watch top-level archive folders
      const dirsToWatch = [
        '',
        'books',
        'notes',
        'manuscripts',
        'memory/yours',
        'memory/her',
        'memory/notes',
        'memory/agents/claude',
        'memory/agents/codex',
        'memory/agents/antigravity',
        'summons',
      ];
      for (const sub of dirsToWatch) {
        const target = sub ? path.join(this.archiveDir, sub) : this.archiveDir;
        if (!fs.existsSync(target)) continue;
        try {
          const w = fs.watch(target, { persistent: false }, (_ev, fn) => {
            if (this.closed) return;
            if (!fn) {
              this._watchNeedsFullScan = true;
            } else {
              const rel = toPosixRel(sub ? `${sub}/${fn}` : String(fn));
              if (isIgnoredWatchPath(rel)) return;
              this._watchDirtyPaths.add(rel);
            }
            this._scheduleWatchSync();
          });
          w.on('error', () => {
            this._watchNeedsFullScan = true;
          });
          this._watchers.push(w);
        } catch {
          // Ignore individual unwatched dir
        }
      }
      this.watching = this._watchers.length > 0;
    }
  }

  _scheduleWatchSync() {
    if (this._watchTimer) clearTimeout(this._watchTimer);
    this._watchTimer = setTimeout(() => {
      this._watchTimer = null;
      if (this.closed) return;
      this.sync().catch((err) => {
        this.emit('error', err);
      });
    }, WATCH_DEBOUNCE_MS);
    if (typeof this._watchTimer.unref === 'function') {
      this._watchTimer.unref();
    }
  }

  stopWatching() {
    if (this._watchTimer) {
      clearTimeout(this._watchTimer);
      this._watchTimer = null;
    }
    for (const w of this._watchers) {
      try { w.close(); } catch {}
    }
    this._watchers = [];
    this.watching = false;
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    this.stopWatching();
    if (this.db) {
      try {
        if (!this.inMemory) {
          this.db.exec('PRAGMA wal_checkpoint(TRUNCATE);');
        }
      } catch {}
      try {
        this.db.close();
      } catch {}
      this.db = null;
      this._stmts = null;
    }
  }
}

// ---------- Active index registry (ref-counted for running servers; leak-free for standalone calls) ----------

const activeRegistry = new Map(); // resolvedArchiveDir -> { index: ArchiveIndex, refs: number }

export function retainArchiveIndex(archiveDir, { watch = false } = {}) {
  const key = path.resolve(archiveDir);
  let entry = activeRegistry.get(key);
  if (!entry || entry.index.closed) {
    const index = new ArchiveIndex(key).open();
    entry = { index, refs: 0 };
    activeRegistry.set(key, entry);
  }
  entry.refs += 1;
  if (watch && !entry.index.watching) {
    entry.index.startWatching();
  }
  return entry.index;
}

export function releaseArchiveIndex(archiveDir) {
  const key = path.resolve(archiveDir);
  const entry = activeRegistry.get(key);
  if (!entry) return;
  entry.refs -= 1;
  if (entry.refs <= 0) {
    activeRegistry.delete(key);
    entry.index.close();
  }
}

export function getActiveArchiveIndex(archiveDir) {
  const key = path.resolve(archiveDir);
  const entry = activeRegistry.get(key);
  if (!entry || entry.index.closed) return null;
  return entry.index;
}

export async function withArchiveIndex(archiveDir, fn) {
  const key = path.resolve(archiveDir);
  const existing = getActiveArchiveIndex(key);
  if (existing) {
    return fn(existing);
  }
  const temp = new ArchiveIndex(key).open();
  try {
    return await fn(temp);
  } finally {
    temp.close();
  }
}

export function closeArchiveIndex(archiveDir) {
  const key = path.resolve(archiveDir);
  const entry = activeRegistry.get(key);
  if (entry) {
    activeRegistry.delete(key);
    entry.index.close();
  }
}

export function closeAllArchiveIndexes() {
  for (const [, entry] of activeRegistry) {
    entry.index.close();
  }
  activeRegistry.clear();
}

export async function notifyArchiveChanged(archiveDir, dirtyRelPaths = null) {
  const idx = getActiveArchiveIndex(archiveDir);
  if (!idx) return null;
  if (dirtyRelPaths && dirtyRelPaths.length > 0) {
    return idx.sync({ dirtyPaths: new Set(dirtyRelPaths.map(toPosixRel)) });
  }
  return idx.sync({ force: true });
}
