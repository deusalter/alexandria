import fs from 'node:fs/promises';
import path from 'node:path';
import { ensureDir, readJsonIfExists, slugify, todayIso, wordCount } from './fs-atomic.mjs';

const AGENT_IDS = ['claude', 'codex', 'antigravity'];

const ARCHIVE_DIRS = [
  'books',
  'notes',
  'manuscripts',
  'memory/yours',
  'memory/agents/claude',
  'memory/agents/codex',
  'memory/agents/antigravity',
  'summons',
];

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

function fnv1a(str) {
  let h = 2166136261;
  const s = String(str || '');
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function naturalSort(a, b) {
  return String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: 'base' });
}

async function safeReadDir(dirPath) {
  try {
    return await fs.readdir(dirPath, { withFileTypes: true });
  } catch (err) {
    if (err && err.code === 'ENOENT') return [];
    throw err;
  }
}

async function readTextIfExists(filePath, fallback = null) {
  try {
    return await fs.readFile(filePath, 'utf8');
  } catch (err) {
    if (err && err.code === 'ENOENT') return fallback;
    throw err;
  }
}

async function readJsonlIfExists(filePath) {
  const raw = await readTextIfExists(filePath, null);
  if (raw == null) return [];
  const items = [];
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      items.push(JSON.parse(trimmed));
    } catch {
      // Skip malformed JSONL line so one corrupted line does not break archive loading.
    }
  }
  return items;
}

function computeAuthorSort(author) {
  const s = String(author || '').trim();
  if (!s) return 'Unknown';
  if (s.includes(',')) return s;
  const parts = s.split(/\s+/);
  if (parts.length <= 1) return s;
  return `${parts[parts.length - 1]}, ${parts.slice(0, -1).join(' ')}`;
}

function computeShortTitle(title) {
  const s = String(title || '').trim();
  if (!s) return 'Untitled';
  const short = s.split(/[;:(]/)[0].replace(/,\s*$/, '').trim();
  return short || s;
}

function splitParagraphs(text) {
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

function parseFrontMatter(raw) {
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

function normalizeBlocksAndFootnotes(textId, rawBlocks, rawFootnotes) {
  const footnotes = (Array.isArray(rawFootnotes) ? rawFootnotes : []).map((f, idx) => {
    const paragraphs = Array.isArray(f.paragraphs)
      ? f.paragraphs.map((p) => String(p))
      : (f.text != null ? splitParagraphs(String(f.text)) : []);
    return {
      id: f.id || `${textId}:fn${idx + 1}`,
      mark: f.mark != null ? String(f.mark) : String(idx + 1),
      block: f.block || null,
      paragraphs,
      ...(f.em ? { em: f.em } : {}),
      ...(f.strong ? { strong: f.strong } : {}),
      ...(f.sc ? { sc: f.sc } : {}),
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
    const richExtras = {
      ...(b.em ? { em: b.em } : {}),
      ...(b.strong ? { strong: b.strong } : {}),
      ...(b.sc ? { sc: b.sc } : {}),
      ...(b.dropcap ? { dropcap: b.dropcap } : {}),
      ...(b.dir ? { dir: b.dir } : {}),
      ...(b.lang ? { lang: b.lang } : {}),
      ...(b.refs && b.refs.length ? { refs: b.refs } : {}),
      ...(b.pageLabel ? { pageLabel: b.pageLabel } : {}),
      ...(linkedFns.length ? { fn: linkedFns } : {}),
    };

    if (b.kind === 'verse' || b.type === 'stanza') {
      const lines = Array.isArray(b.lines)
        ? b.lines.map((l, li) => (typeof l === 'string'
          ? { n: li + 1, text: l }
          : { n: l.n != null ? l.n : li + 1, text: String(l.text || ''), ...(l.indent ? { indent: l.indent } : {}) }))
        : String(b.text || '').split('\n').map((t, li) => ({ n: li + 1, text: t }));
      const text = b.text != null ? String(b.text) : lines.map((l) => l.text).join('\n');
      return {
        id,
        n,
        type: 'stanza',
        kind: 'verse',
        text,
        lines,
        ...richExtras,
      };
    }

    if (b.type === 'speech') {
      return {
        id,
        n,
        type: 'speech',
        kind: b.kind || 'p',
        speaker: b.speaker || '',
        text: String(b.text || ''),
        ...richExtras,
      };
    }

    if (b.kind === 'image' || b.type === 'image') {
      return {
        id,
        n,
        type: 'image',
        kind: 'image',
        src: String(b.src || ''),
        ...(b.width ? { width: b.width } : {}),
        ...(b.height ? { height: b.height } : {}),
        ...(b.alt ? { alt: String(b.alt) } : {}),
        ...(b.caption ? { caption: String(b.caption) } : {}),
        text: String(b.text || ''),
        ...richExtras,
      };
    }

    if (b.kind === 'table' || b.type === 'table') {
      return {
        id,
        n,
        type: 'table',
        kind: 'table',
        ...(b.caption ? { caption: String(b.caption) } : {}),
        headers: Array.isArray(b.headers) ? b.headers : [],
        rows: Array.isArray(b.rows) ? b.rows : [],
        text: String(b.text || ''),
        ...richExtras,
      };
    }

    if (b.kind === 'letter' || b.type === 'letter') {
      return {
        id,
        n,
        type: 'letter',
        kind: 'letter',
        ...(b.dateline ? { dateline: String(b.dateline) } : {}),
        ...(b.salutation ? { salutation: String(b.salutation) } : {}),
        ...(Array.isArray(b.paragraphs) ? { paragraphs: b.paragraphs } : {}),
        ...(b.signature ? { signature: String(b.signature) } : {}),
        ...(b.postscript ? { postscript: String(b.postscript) } : {}),
        text: String(b.text || ''),
        ...richExtras,
      };
    }

    if (b.kind === 'break' || b.type === 'break') {
      return {
        id,
        n,
        type: 'break',
        kind: 'break',
        text: String(b.text || ''),
      };
    }

    return {
      id,
      n,
      type: b.type || 'para',
      kind: b.kind || 'p',
      ...(b.level ? { level: b.level } : {}),
      ...(b.attribution ? { attribution: String(b.attribution) } : {}),
      text: String(b.text || ''),
      ...richExtras,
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

// Archives made before 21 December 2026 kept the person's own entries in memory/her. They are now in
// memory/yours. Every file is moved, none is overwritten or deleted, and a move cut short is finished
// the next time the archive opens.
async function moveOldMemoryFolder(base) {
  const from = path.join(base, 'memory', 'her');
  const to = path.join(base, 'memory', 'yours');
  const names = (await safeReadDir(from)).map((d) => d.name);
  if (names.length) await ensureDir(to);
  for (const name of names) {
    const { name: stem, ext } = path.parse(name);
    const taken = new Set((await safeReadDir(to)).map((d) => d.name.toLowerCase()));
    let free = name;
    for (let n = 2; taken.has(free.toLowerCase()); n++) free = `${stem}-${n}${ext}`;
    await fs.rename(path.join(from, name), path.join(to, free));
  }
  await fs.rmdir(from).catch(() => {});
}

/**
 * Create the expected on-disk archive directory layout.
 */
export async function ensureArchiveLayout(archiveDir) {
  const base = path.resolve(archiveDir);
  await ensureDir(base);
  await moveOldMemoryFolder(base);
  await Promise.all(ARCHIVE_DIRS.map((rel) => ensureDir(path.join(base, rel))));
  return base;
}

/**
 * Load the entire archive from disk into normalized collections.
 * Missing directories or files cleanly produce empty collections.
 */
export async function loadArchive(archiveDir) {
  const base = path.resolve(archiveDir);

  // 1. Books & Texts
  const works = [];
  const texts = [];
  const blockLookup = new Map();
  const textLookup = new Map();

  const bookEntries = (await safeReadDir(path.join(base, 'books')))
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort(naturalSort);

  for (const dirName of bookEntries) {
    const bookDir = path.join(base, 'books', dirName);
    const meta = await readJsonIfExists(path.join(bookDir, 'meta.json'), null);
    if (!meta || typeof meta !== 'object') continue;

    const workId = meta.id || dirName;
    const h = fnv1a(workId);
    const title = meta.title || dirName;
    const author = meta.author || 'Unknown';
    const textDir = path.join(bookDir, 'text');
    const textFiles = (await safeReadDir(textDir))
      .filter((d) => d.isFile() && d.name.toLowerCase().endsWith('.json'))
      .map((d) => d.name)
      .sort(naturalSort);

    const anchorTextIds = [];
    let totalWorkWords = 0;

    for (let i = 0; i < textFiles.length; i++) {
      const fileName = textFiles[i];
      const ch = await readJsonIfExists(path.join(textDir, fileName), null);
      if (!ch || typeof ch !== 'object') continue;

      const chNum = ch.n != null ? ch.n : i + 1;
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
      totalWorkWords += words;

      const form = ch.form || (stanzas > 0 && paragraphs === 0 ? 'verse' : speeches > 0 && paragraphs === 0 ? 'dialogue' : 'prose');
      const workShort = meta.short || computeShortTitle(title);
      const textTitle = ch.title || `Chapter ${chNum}`;
      const textLabel = ch.label || textTitle;
      let textShort = ch.short || `ch. ${chNum}`;
      if (workShort && textShort.startsWith(`${workShort} · `)) {
        textShort = textShort.slice(workShort.length + 3);
      } else if (ch.label && textShort.endsWith(` · ${ch.label}`)) {
        textShort = ch.label;
      } else if (meta.originalTitle) {
        const origShort = computeShortTitle(meta.originalTitle);
        if (origShort && textShort.startsWith(`${origShort} · `)) {
          textShort = textShort.slice(origShort.length + 3);
        }
      }

      const textObj = {
        id: textId,
        workId,
        title: textTitle,
        label: ch.label || '',
        short: textShort,
        form,
        author: ch.author || author,
        translator: ch.translator ?? meta.translator ?? null,
        source: ch.source || meta.textSource || { name: meta.edition || 'EPUB', ebook: null, url: null },
        words,
        ...(typeof ch.chars === 'number' ? { chars: ch.chars } : {}),
        ...(ch.matter ? { matter: ch.matter } : {}),
        ...(typeof ch.depth === 'number' ? { depth: ch.depth } : {}),
        ...(Array.isArray(ch.tocPath) ? { tocPath: ch.tocPath } : {}),
        ...(ch.dir ? { dir: ch.dir } : {}),
        ...(ch.lang ? { lang: ch.lang } : {}),
        blockCount: blocks.length,
        paragraphs,
        speeches,
        stanzas,
        lines,
        blocks,
        footnotes,
      };

      texts.push(textObj);
      anchorTextIds.push(textId);
      textLookup.set(textId, workId);
      for (const b of blocks) blockLookup.set(b.id, { workId, textId, targetType: 'block' });
      for (const f of footnotes) blockLookup.set(f.id, { workId, textId, targetType: 'footnote' });
    }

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
    for (const p of passages) {
      if (p && p.id) blockLookup.set(p.id, { workId, textId: null, targetType: 'passage' });
    }

    works.push({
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
      ...(meta.cover ? { cover: meta.cover } : {}),
      ...(meta.dir ? { dir: meta.dir } : {}),
      ...(meta.sourceFormat ? { sourceFormat: meta.sourceFormat } : {}),
      ...(meta.startTextId ? { startTextId: meta.startTextId } : {}),
      ...(Array.isArray(meta.toc) ? { toc: meta.toc } : {}),
      ...(Array.isArray(meta.tags) ? { tags: meta.tags } : {}),
      ...(Array.isArray(meta.collections) ? { collections: meta.collections } : {}),
      rights: meta.rights || 'personal copy',
      quotable: meta.quotable !== undefined ? Boolean(meta.quotable) : true,
      textSource: meta.textSource ?? null,
      anchorTexts: anchorTextIds,
      passages,
    });
  }

  // 2. Annotations (notes/<work-id>.jsonl)
  const annotations = [];
  const noteFiles = (await safeReadDir(path.join(base, 'notes')))
    .filter((d) => d.isFile() && d.name.toLowerCase().endsWith('.jsonl'))
    .map((d) => d.name)
    .sort(naturalSort);

  for (const fileName of noteFiles) {
    const fileWorkId = path.basename(fileName, '.jsonl');
    const rows = await readJsonlIfExists(path.join(base, 'notes', fileName));
    for (const a of rows) {
      if (!a || typeof a !== 'object') continue;
      const target = a.target || a.block || a.textId || fileWorkId;
      const targetInfo = blockLookup.get(target);
      const textId = a.textId ?? (targetInfo ? targetInfo.textId : (textLookup.has(target) ? target : null));
      const workId = a.workId || (targetInfo ? targetInfo.workId : (textId && textLookup.get(textId)) || fileWorkId);
      const targetType = a.targetType || (targetInfo ? targetInfo.targetType : (textLookup.has(target) ? 'text' : 'block'));
      const quote = a.quote || '';
      const start = typeof a.start === 'number' ? a.start : 0;
      const end = typeof a.end === 'number' ? a.end : start + quote.length;

      annotations.push({
        id: a.id || `a-${String(annotations.length + 1).padStart(3, '0')}`,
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
      });
    }
  }

  annotations.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : naturalSort(a.id, b.id)));

  for (const w of works) {
    const count = annotations.filter((a) => a.workId === w.id).length;
    w.annotationsInCorpus = count;
    w.annotationCount = count;
  }

  // 3. Manuscripts (manuscripts/<ms-id>/manuscript.json and <nn>-<slug>.md)
  const manuscripts = [];
  const msEntries = (await safeReadDir(path.join(base, 'manuscripts')))
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort(naturalSort);

  for (const dirName of msEntries) {
    const msDir = path.join(base, 'manuscripts', dirName);
    const msRaw = await readJsonIfExists(path.join(msDir, 'manuscript.json'), null);
    const mdFiles = (await safeReadDir(msDir))
      .filter((d) => d.isFile() && d.name.toLowerCase().endsWith('.md'))
      .map((d) => d.name)
      .sort(naturalSort);

    if (!msRaw && mdFiles.length === 0) continue;
    const ms = msRaw && typeof msRaw === 'object' ? msRaw : {};
    const msId = ms.id || dirName;

    const mdByName = new Map();
    const mdByNum = new Map();
    for (const fileName of mdFiles) {
      const content = await readTextIfExists(path.join(msDir, fileName), '');
      mdByName.set(fileName, content);
      const numMatch = /^(\d+)(?:-(.*))?\.md$/i.exec(fileName);
      if (numMatch) {
        const num = parseInt(numMatch[1], 10);
        if (!mdByNum.has(num)) mdByNum.set(num, { fileName, slug: numMatch[2] || '', content });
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

    // Any extra <nn>-<slug>.md files not listed in manuscript.json
    const usedNums = new Set(chapters.map((c) => c.n));
    for (const fileName of mdFiles) {
      if (usedMdFiles.has(fileName)) continue;
      const rawMarkdown = mdByName.get(fileName) || '';
      const numMatch = /^(\d+)(?:-(.*))?\.md$/i.exec(fileName);
      let n = numMatch ? parseInt(numMatch[1], 10) : chapters.length + 1;
      while (usedNums.has(n)) n++;
      usedNums.add(n);

      const padded = String(n).padStart(2, '0');
      const rawSlug = numMatch && numMatch[2] ? numMatch[2] : path.basename(fileName, '.md');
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
        file: fileName,
      });
    }

    chapters.sort((a, b) => a.n - b.n || naturalSort(a.id, b.id));
    const totalWords = chapters.reduce((acc, c) => acc + c.words, 0);
    const kind = ms.kind || 'novel';

    manuscripts.push({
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
      chapters,
    });
  }

  // 4. Human Memory (memory/yours/<yyyy-mm-dd>-<slug>.md)
  const memories = [];
  const seenMemIds = new Set();
  const memDir = path.join(base, 'memory', 'yours');
  const memFiles = (await safeReadDir(memDir))
    .filter((d) => d.isFile() && d.name.toLowerCase().endsWith('.md'))
    .map((d) => d.name)
    .sort(naturalSort);

  for (const fileName of memFiles) {
    const raw = await readTextIfExists(path.join(memDir, fileName), '');
    const { fm, body } = parseFrontMatter(raw);
    const baseName = path.basename(fileName, '.md');
    const dateMatch = /^(\d{4}-\d{2}-\d{2})(?:-(.+))?$/.exec(baseName);
    const date = (typeof fm.date === 'string' && fm.date) || (dateMatch ? dateMatch[1] : todayIso());
    const slug = (dateMatch && dateMatch[2]) ? dateMatch[2] : slugify(fm.title || baseName, 'entry');

    let id = typeof fm.id === 'string' && fm.id ? fm.id : (baseName.startsWith('h-') ? baseName : `h-${date}`);
    if (seenMemIds.has(id)) {
      id = `h-${date}-${slug}`;
      let suffix = 2;
      while (seenMemIds.has(id)) {
        id = `h-${date}-${slug}-${suffix++}`;
      }
    }
    seenMemIds.add(id);

    const paragraphs = splitParagraphs(body);
    const title = (typeof fm.title === 'string' && fm.title)
      || (slug ? slug.replace(/-/g, ' ').replace(/^\w/, (c) => c.toUpperCase()) : id);
    const links = Array.isArray(fm.links) ? fm.links : (typeof fm.links === 'string' ? [fm.links] : []);
    const motifs = Array.isArray(fm.motifs) ? fm.motifs : (typeof fm.motifs === 'string' ? [fm.motifs] : []);
    const turns = Array.isArray(fm.turns) ? fm.turns : null;
    const words = wordCount(paragraphs) + (turns ? wordCount(turns.map((t) => t.text || '')) : 0);

    memories.push({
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
    });
  }

  memories.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : naturalSort(a.id, b.id)));

  // 5. Agent Memory (memory/agents/<agent>/*.jsonl)
  const agentMemory = {};
  for (const agentId of AGENT_IDS) {
    const buckets = { understanding: [], interpretations: [], hypotheses: [], research: [] };
    const agentDir = path.join(base, 'memory', 'agents', agentId);
    const files = (await safeReadDir(agentDir))
      .filter((d) => d.isFile() && d.name.toLowerCase().endsWith('.jsonl'))
      .map((d) => d.name)
      .sort(naturalSort);

    for (const fileName of files) {
      const rows = await readJsonlIfExists(path.join(agentDir, fileName));
      for (const entry of rows) {
        if (!entry || typeof entry !== 'object') continue;
        const bucket = bucketForEntry(entry, fileName);
        buckets[bucket].push(normalizeAgentEntry(agentId, bucket, entry, buckets[bucket].length));
      }
    }
    agentMemory[agentId] = buckets;
  }

  // 6. Summons (summons/<id>.json)
  const summons = [];
  const summonsDir = path.join(base, 'summons');
  const summonFiles = (await safeReadDir(summonsDir))
    .filter((d) => d.isFile() && d.name.toLowerCase().endsWith('.json'))
    .map((d) => d.name)
    .sort(naturalSort);

  for (const fileName of summonFiles) {
    let s;
    try {
      s = await readJsonIfExists(path.join(summonsDir, fileName), null);
    } catch {
      continue;
    }
    if (!s || typeof s !== 'object') continue;

    const anchorRaw = s.anchor && typeof s.anchor === 'object' ? s.anchor : {};
    const residueRaw = s.residue && typeof s.residue === 'object' ? s.residue : {};
    const response = Array.isArray(s.response)
      ? s.response.map((p) => String(p))
      : (typeof s.response === 'string' && s.response.trim() ? splitParagraphs(s.response) : []);

    summons.push({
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
    });
  }

  summons.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : naturalSort(a.id, b.id)));

  // 7. Interface State (state.json)
  let state = {};
  try {
    const loadedState = await readJsonIfExists(path.join(base, 'state.json'), {});
    if (loadedState && typeof loadedState === 'object' && !Array.isArray(loadedState)) {
      state = loadedState;
    }
  } catch {
    state = {};
  }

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

/**
 * Return archive health summary and real collection counts.
 */
export async function getArchiveHealth(archiveDir) {
  const data = await loadArchive(archiveDir);
  return {
    ok: true,
    archive: path.resolve(archiveDir),
    counts: {
      works: data.works.length,
      texts: data.texts.length,
      annotations: data.annotations.length,
      manuscripts: data.manuscripts.length,
      memory: data.memories.length,
      summons: data.summons.length,
    },
  };
}
