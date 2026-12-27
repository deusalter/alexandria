import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import AdmZip from 'adm-zip';
import { XMLParser } from 'fast-xml-parser';
import {
  atomicWriteFile,
  ensureDir,
  safeResolve,
  slugify,
} from '../fs-atomic.mjs';
import { buildDuplicateWorkIndex } from '../import/works.mjs';
import { createImportBatchIndex, importSingleSource, updateSource } from './sources.mjs';
import { parseBibtex, parseCslJson, parseRis } from './formats.mjs';
import { httpError, moveToTrash, normalizeDate, normalizeName, pathExists } from './util.mjs';

const MAX_ZIP_ENTRIES = 5000;
const MAX_SINGLE_FILE_BYTES = 50 * 1024 * 1024; // 50 MB
const MAX_TOTAL_BYTES = 250 * 1024 * 1024; // 250 MB

const MIME_BY_EXT = {
  '.pdf': 'application/pdf',
  '.epub': 'application/epub+zip',
  '.txt': 'text/plain',
  '.md': 'text/markdown',
  '.html': 'text/html',
  '.htm': 'text/html',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.doc': 'application/msword',
  '.rtf': 'application/rtf',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
};

function guessMimeType(filename) {
  const ext = path.extname(filename).toLowerCase();
  return MIME_BY_EXT[ext] || 'application/octet-stream';
}

function sanitizeAttachmentFilename(rawName) {
  const base = path.basename(String(rawName || '').replace(/\\/g, '/'));
  const ext = path.extname(base).replace(/[^a-zA-Z0-9.]/g, '').slice(0, 16);
  const stem = path.basename(base, path.extname(base));
  const cleanStem = slugify(stem, 'attachment');
  return `${cleanStem}${ext.toLowerCase()}`;
}

function toArray(val) {
  if (val == null) return [];
  return Array.isArray(val) ? val : [val];
}

function textOfXml(node) {
  if (node == null) return '';
  if (typeof node === 'string' || typeof node === 'number') {
    return String(node).replace(/\r\n?/g, '\n').trim();
  }
  if (typeof node === 'object') {
    if (typeof node['#text'] === 'string' || typeof node['#text'] === 'number') {
      return String(node['#text']).replace(/\r\n?/g, '\n').trim();
    }
    if (typeof node['rdf:value'] === 'string' || typeof node['rdf:value'] === 'number') {
      return String(node['rdf:value']).replace(/\r\n?/g, '\n').trim();
    }
  }
  return '';
}

function extractRdfPersons(container) {
  const names = [];
  for (const block of toArray(container)) {
    const seq = block?.['rdf:Seq'] || block;
    for (const li of toArray(seq?.['rdf:li'])) {
      const person = li?.['foaf:Person'] || li;
      if (!person) continue;
      if (typeof person === 'string') {
        const parsed = normalizeName(person);
        if (parsed) names.push(parsed);
        continue;
      }
      const surname = textOfXml(person['foaf:surname']);
      const given = textOfXml(person['foaf:givenName'] || person['foaf:givenname']);
      if (surname || given) {
        const n = {};
        if (surname) n.family = surname;
        if (given) n.given = given;
        names.push(n);
      } else {
        const literal = textOfXml(person['foaf:name']);
        if (literal) names.push({ literal });
      }
    }
  }
  return names;
}

const ZOTERO_RDF_TYPE_MAP = {
  'bib:Book': 'book',
  'bib:Article': 'article-journal',
  'bib:BookSection': 'chapter',
  'bib:Document': 'document',
  'bib:Thesis': 'thesis',
  'bib:Report': 'report',
  'bib:Manuscript': 'manuscript',
  'bib:Illustration': 'graphic',
  'bib:Recording': 'song',
  'bib:Letter': 'personal_communication',
  'bib:Legislation': 'legislation',
  'bib:ConferenceProceedings': 'paper-conference',
  'z:Item': 'document',
  'rdf:Description': 'document',
};

const ZOTERO_ITEM_TYPE_TO_CSL = {
  book: 'book',
  journalarticle: 'article-journal',
  booksection: 'chapter',
  conferencepaper: 'paper-conference',
  webpage: 'webpage',
  blogpost: 'post-weblog',
  magazinearticle: 'article-magazine',
  newspaperarticle: 'article-newspaper',
  thesis: 'thesis',
  report: 'report',
  manuscript: 'manuscript',
  encyclopediaarticle: 'entry-encyclopedia',
  dictionaryentry: 'entry-dictionary',
  dataset: 'dataset',
  document: 'document',
};

const HTML_NAMED_ENTITIES = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ',
  ndash: '–', mdash: '—', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”',
  hellip: '…', laquo: '«', raquo: '»', sbquo: '‚', bdquo: '„', lsaquo: '‹', rsaquo: '›',
  copy: '©', reg: '®', trade: '™', deg: '°', plusmn: '±', times: '×', divide: '÷',
  sect: '§', para: '¶', middot: '·', bull: '•', dagger: '†', Dagger: '‡', permil: '‰',
  prime: '′', Prime: '″', euro: '€', pound: '£', yen: '¥', cent: '¢',
  ensp: ' ', emsp: ' ', thinsp: ' ', shy: '',
  Agrave: 'À', Aacute: 'Á', Acirc: 'Â', Atilde: 'Ã', Auml: 'Ä', Aring: 'Å', AElig: 'Æ',
  Ccedil: 'Ç', Egrave: 'È', Eacute: 'É', Ecirc: 'Ê', Euml: 'Ë',
  Igrave: 'Ì', Iacute: 'Í', Icirc: 'Î', Iuml: 'Ï', ETH: 'Ð', Ntilde: 'Ñ',
  Ograve: 'Ò', Oacute: 'Ó', Ocirc: 'Ô', Otilde: 'Õ', Ouml: 'Ö', Oslash: 'Ø', OElig: 'Œ',
  Ugrave: 'Ù', Uacute: 'Ú', Ucirc: 'Û', Uuml: 'Ü', Yacute: 'Ý', THORN: 'Þ', szlig: 'ß',
  agrave: 'à', aacute: 'á', acirc: 'â', atilde: 'ã', auml: 'ä', aring: 'å', aelig: 'æ',
  ccedil: 'ç', egrave: 'è', eacute: 'é', ecirc: 'ê', euml: 'ë',
  igrave: 'ì', iacute: 'í', icirc: 'î', iuml: 'ï', eth: 'ð', ntilde: 'ñ',
  ograve: 'ò', oacute: 'ó', ocirc: 'ô', otilde: 'õ', ouml: 'ö', oslash: 'ø', oelig: 'œ',
  ugrave: 'ù', uacute: 'ú', ucirc: 'û', uuml: 'ü', yacute: 'ý', thorn: 'þ', yuml: 'ÿ',
  Scaron: 'Š', scaron: 'š', Yuml: 'Ÿ',
};

function safeCodePoint(cp, fallback) {
  if (!Number.isInteger(cp) || cp < 1 || cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff)) {
    return fallback;
  }
  return String.fromCodePoint(cp);
}

function decodeHtmlEntities(str) {
  return String(str || '').replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z]+);/g, (m, code) => {
    if (code.startsWith('#x') || code.startsWith('#X')) {
      return safeCodePoint(parseInt(code.slice(2), 16), m);
    }
    if (code.startsWith('#')) {
      return safeCodePoint(parseInt(code.slice(1), 10), m);
    }
    if (Object.prototype.hasOwnProperty.call(HTML_NAMED_ENTITIES, code)) {
      return HTML_NAMED_ENTITIES[code];
    }
    const lower = code.toLowerCase();
    return Object.prototype.hasOwnProperty.call(HTML_NAMED_ENTITIES, lower)
      ? HTML_NAMED_ENTITIES[lower]
      : m;
  });
}

function htmlNoteToPlainText(raw) {
  let s = String(raw || '').replace(/\r\n/g, '\n');
  // Preserve paragraph breaks and explicit line breaks before stripping tags
  s = s
    .replace(/<\/(?:p|div|blockquote|h[1-6]|pre)>\s*<(?:p|div|blockquote|h[1-6]|pre)\b[^>]*>/gi, '\n\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/li>\s*<li\b[^>]*>/gi, '\n')
    .replace(/<\/?(?:p|div|blockquote|ul|ol|li|h[1-6]|pre)\b[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, '');
  s = decodeHtmlEntities(s);
  return s
    .split('\n')
    .map((line) => line.replace(/[ \t]+/g, ' ').trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * Parse Zotero RDF XML into CSL-JSON items with `_attachments` paths.
 */
export function parseZoteroRdf(xmlText) {
  const rawXml = String(xmlText || '');
  if (/<!(?:DOCTYPE|ENTITY)\b/i.test(rawXml)) {
    throw httpError(400, 'Zotero RDF XML must not contain DOCTYPE or ENTITY declarations.');
  }

  const parser = new XMLParser({
    ignoreAttributes: false,
    attributeNamePrefix: '@_',
    trimValues: true,
    parseTagValue: false,
    htmlEntities: true,
    // DOCTYPE/ENTITY declarations are rejected above; allow large libraries with many standard XML entities (&amp;, &#233;, etc.).
    processEntities: { enabled: true, maxTotalExpansions: 1_000_000 },
  });

  let doc;
  try {
    doc = parser.parse(rawXml);
  } catch {
    throw httpError(400, 'Invalid Zotero RDF XML.');
  }

  const root = doc?.['rdf:RDF'];
  if (!root || typeof root !== 'object') {
    throw httpError(400, 'File is not a valid Zotero RDF export.');
  }

  // Index top-level containers (e.g. <bib:Journal rdf:about="urn:issn:...">, <bib:Series>) referenced by rdf:resource
  const containersByAbout = new Map();
  for (const containerTag of ['bib:Journal', 'bib:Book', 'bib:Series', 'bib:Periodical', 'bib:Collection']) {
    for (const cNode of toArray(root[containerTag])) {
      if (!cNode || typeof cNode !== 'object') continue;
      const about = cNode['@_rdf:about'];
      if (about) containersByAbout.set(about, { tag: containerTag, node: cNode });
    }
  }

  // Index standalone notes (<bib:Memo rdf:about="#n1"><rdf:value>...</rdf:value></bib:Memo>)
  const memosByAbout = new Map();
  for (const memo of toArray(root['bib:Memo'])) {
    if (!memo || typeof memo !== 'object') continue;
    const about = memo['@_rdf:about'] || '';
    const val = htmlNoteToPlainText(textOfXml(memo['rdf:value']));
    if (about && val) memosByAbout.set(about, val);
  }

  // Index attachments by rdf:about
  const attachmentsByAbout = new Map();
  for (const att of toArray(root['z:Attachment'])) {
    if (!att || typeof att !== 'object') continue;
    const about = att['@_rdf:about'] || '';
    const resourceNode = att['rdf:resource'];
    const relPath =
      (resourceNode && typeof resourceNode === 'object' ? resourceNode['@_rdf:resource'] : '') ||
      textOfXml(resourceNode);
    const title = textOfXml(att['dc:title']);
    const mimeType = textOfXml(att['link:type']);
    if (about && relPath) {
      attachmentsByAbout.set(about, {
        path: relPath,
        ...(title ? { title } : {}),
        ...(mimeType ? { mimeType } : {}),
      });
    }
  }

  const items = [];
  const warnings = [];

  for (const [tagName, cslType] of Object.entries(ZOTERO_RDF_TYPE_MAP)) {
    for (const node of toArray(root[tagName])) {
      if (!node || typeof node !== 'object') continue;

      // Skip standalone container descriptions in <bib:Book> that only serve as rdf:resource targets
      // unless they carry a z:itemType or are not referenced exclusively as containers.
      const zItemType = textOfXml(node['z:itemType']).toLowerCase();
      if (tagName === 'rdf:Description' && !zItemType && !textOfXml(node['dc:title'])) {
        continue;
      }

      const title = textOfXml(node['dc:title']);
      if (!title) {
        warnings.push(`Skipped Zotero RDF ${tagName} item with no title.`);
        continue;
      }

      const resolvedType = ZOTERO_ITEM_TYPE_TO_CSL[zItemType] || cslType;

      const item = {
        type: resolvedType,
        title,
      };

      const shortTitle = textOfXml(node['z:shortTitle']);
      if (shortTitle) item['title-short'] = shortTitle;

      const authors = extractRdfPersons(node['bib:authors']);
      if (authors.length) item.author = authors;
      const editors = extractRdfPersons(node['bib:editors']);
      if (editors.length) item.editor = editors;
      const translators = extractRdfPersons(node['z:translators']);
      if (translators.length) item.translator = translators;

      const pubNode = node['dc:publisher']?.['foaf:Organization'] || node['dc:publisher'];
      if (pubNode) {
        const pubName = textOfXml(pubNode['foaf:name'] || pubNode);
        if (pubName) item.publisher = pubName;
        const adr = pubNode['vcard:adr']?.['vcard:Address']?.['vcard:locality'];
        const place = textOfXml(adr);
        if (place) item['publisher-place'] = place;
      }

      // Container or Series: inline OR linked via <dcterms:isPartOf rdf:resource="urn:..."/>
      const partOfList = toArray(node['dcterms:isPartOf']);
      for (const partOf of partOfList) {
        if (!partOf || typeof partOf !== 'object') continue;
        const refUri = partOf['@_rdf:resource'];
        let containerTag = null;
        let containerNode = null;

        if (refUri && containersByAbout.has(refUri)) {
          const hit = containersByAbout.get(refUri);
          containerTag = hit.tag;
          containerNode = hit.node;
        } else if (partOf['bib:Series']) {
          containerTag = 'bib:Series';
          containerNode = partOf['bib:Series'];
        } else if (partOf['bib:Journal']) {
          containerTag = 'bib:Journal';
          containerNode = partOf['bib:Journal'];
        } else if (partOf['bib:Book']) {
          containerTag = 'bib:Book';
          containerNode = partOf['bib:Book'];
        } else if (partOf['bib:Periodical']) {
          containerTag = 'bib:Periodical';
          containerNode = partOf['bib:Periodical'];
        } else {
          containerNode = partOf;
        }

        if (containerTag === 'bib:Series') {
          const seriesTitle = textOfXml(containerNode?.['dc:title']);
          if (seriesTitle) item['collection-title'] = seriesTitle;
          const seriesNum = textOfXml(containerNode?.['dc:identifier']);
          if (seriesNum) item['collection-number'] = seriesNum;
        } else {
          const containerTitle = textOfXml(containerNode?.['dc:title']);
          if (containerTitle && !item['container-title']) item['container-title'] = containerTitle;
          const vol = textOfXml(node['prism:volume'] || containerNode?.['prism:volume']);
          if (vol && !item.volume) item.volume = vol;
          const iss = textOfXml(node['prism:number'] || containerNode?.['prism:number']);
          if (iss && !item.issue) item.issue = iss;
          for (const idVal of toArray(containerNode?.['dc:identifier'])) {
            const s = textOfXml(idVal);
            if (/^DOI\s+/i.test(s) && !item.DOI) item.DOI = s.replace(/^DOI\s+/i, '').trim();
            else if (/^ISSN\s+/i.test(s) && !item.ISSN) item.ISSN = s.replace(/^ISSN\s+/i, '').trim();
            else if (/^ISBN\s+/i.test(s) && !item.ISBN) item.ISBN = s.replace(/^ISBN\s+/i, '').trim();
          }
          if (!item.ISSN && typeof refUri === 'string' && /^urn:issn:/i.test(refUri)) {
            item.ISSN = refUri.replace(/^urn:issn:/i, '').trim();
          }
          // Check nested <dcterms:isPartOf><bib:Series> inside a containing <bib:Book> (for chapters in a series)
          for (const nestedPart of toArray(containerNode?.['dcterms:isPartOf'])) {
            if (!nestedPart || typeof nestedPart !== 'object') continue;
            const nRef = nestedPart['@_rdf:resource'];
            const seriesNode =
              (nRef && containersByAbout.get(nRef)?.tag === 'bib:Series' ? containersByAbout.get(nRef).node : null) ||
              nestedPart['bib:Series'] ||
              null;
            if (seriesNode) {
              const sTitle = textOfXml(seriesNode['dc:title']);
              if (sTitle && !item['collection-title']) item['collection-title'] = sTitle;
              const sNum = textOfXml(seriesNode['dc:identifier']);
              if (sNum && !item['collection-number']) item['collection-number'] = sNum;
            }
          }
        }
      }
      if (!item.volume) {
        const vol = textOfXml(node['prism:volume']);
        if (vol) item.volume = vol;
      }
      if (!item.issue) {
        const iss = textOfXml(node['prism:number']);
        if (iss) item.issue = iss;
      }

      // Identifiers (DOI, ISBN, ISSN, URL)
      for (const idNode of toArray(node['dc:identifier'])) {
        if (idNode && typeof idNode === 'object' && idNode['dcterms:URI']) {
          const uri = textOfXml(idNode['dcterms:URI']['rdf:value'] || idNode['dcterms:URI']);
          if (uri) item.URL = uri;
          continue;
        }
        const s = textOfXml(idNode);
        if (/^DOI\s+/i.test(s)) item.DOI = s.replace(/^DOI\s+/i, '').trim();
        else if (/^ISBN\s+/i.test(s)) item.ISBN = s.replace(/^ISBN\s+/i, '').trim();
        else if (/^ISSN\s+/i.test(s)) item.ISSN = s.replace(/^ISSN\s+/i, '').trim();
      }

      const pages = textOfXml(node['bib:pages']);
      if (pages) item.page = pages;
      const edition = textOfXml(node['prism:edition']);
      if (edition) item.edition = edition;
      const zType = textOfXml(node['z:type']);
      if (zType) item.genre = zType;
      const lang = textOfXml(node['z:language']);
      if (lang) item.language = lang;
      const abs = textOfXml(node['dcterms:abstract']);
      if (abs) item.abstract = abs;
      const dateStr = textOfXml(node['dc:date']);
      if (dateStr) {
        const parsedDate = normalizeDate(dateStr);
        if (parsedDate) item.issued = parsedDate;
      }
      const accessedStr = textOfXml(node['dcterms:dateSubmitted']);
      if (accessedStr) {
        const dateOnly = accessedStr.split(/[T\s]/)[0];
        const parsedAcc = normalizeDate(dateOnly);
        if (parsedAcc) item.accessed = parsedAcc;
      }

      // Tags (<dc:subject>)
      const tags = [];
      for (const subj of toArray(node['dc:subject'])) {
        const tagText =
          (subj && typeof subj === 'object' && (textOfXml(subj['z:AutomaticTag']?.['rdf:value'] || subj['rdf:value'] || subj))) ||
          textOfXml(subj);
        if (tagText) tags.push(tagText);
      }
      if (tags.length) item.keyword = tags.join(', ');

      // Linked notes (<dcterms:isReferencedBy rdf:resource="#n1"/> -> <bib:Memo>)
      const notes = [];
      for (const refNode of toArray(node['dcterms:isReferencedBy'])) {
        if (!refNode || typeof refNode !== 'object') continue;
        const ref = refNode['@_rdf:resource'];
        if (ref && memosByAbout.has(ref)) {
          notes.push(memosByAbout.get(ref));
        } else if (refNode['bib:Memo']) {
          const inlineMemo = htmlNoteToPlainText(textOfXml(refNode['bib:Memo']['rdf:value']));
          if (inlineMemo) notes.push(inlineMemo);
        }
      }
      if (notes.length) item.note = notes.join('\n\n');

      const linkedAttachments = [];
      for (const link of toArray(node['link:link'])) {
        const ref = link?.['@_rdf:resource'];
        if (ref && attachmentsByAbout.has(ref)) {
          linkedAttachments.push(attachmentsByAbout.get(ref));
        }
      }
      if (linkedAttachments.length) {
        item._attachments = linkedAttachments;
      }

      items.push(item);
    }
  }

  return { items, warnings };
}

function normalizeRelativeAttachmentPath(rawPath) {
  let cleaned = String(rawPath || '').trim().replace(/^file:\/\//i, '');
  try {
    cleaned = decodeURIComponent(cleaned);
  } catch {
    // Keep original if percent-encoding is malformed
  }
  cleaned = cleaned.replace(/\\/g, '/').replace(/^\/+/, '');
  if (!cleaned || cleaned.includes('\0')) return null;
  const parts = cleaned.split('/').filter(Boolean);
  if (parts.some((p) => p === '..' || p === '.')) return null;
  if (/^[a-zA-Z]:/.test(parts[0] || '')) return null;
  return parts.join('/');
}

function pickMetadataEntry(fileNames) {
  const priority = ['.rdf', '.bib', '.ris', '.json'];
  for (const ext of priority) {
    const match = fileNames.find((f) => f.toLowerCase().endsWith(ext) && !path.basename(f).startsWith('.'));
    if (match) return match;
  }
  return null;
}

function parseMetadataByExt(ext, content) {
  if (ext === '.rdf') return { format: 'zotero-rdf', ...parseZoteroRdf(content) };
  if (ext === '.bib') return { format: 'bibtex', ...parseBibtex(content) };
  if (ext === '.ris') return { format: 'ris', ...parseRis(content) };
  if (ext === '.json') return { format: 'csl-json', ...parseCslJson(content) };
  throw httpError(400, `Unsupported Zotero export metadata file: ${ext}`);
}

// Two names are one file where the disk ignores case, so "P.pdf" and "p.pdf" need two names everywhere.
const nameKey = (name) => String(name).normalize('NFC').toLowerCase();

function takeAttachmentName(rel, takenNames) {
  const wanted = sanitizeAttachmentFilename(rel);
  const ext = path.extname(wanted);
  const stem = path.basename(wanted, ext);
  let filename = wanted;
  for (let n = 2; takenNames.has(nameKey(filename)); n += 1) filename = `${stem}-${n}${ext}`;
  takenNames.add(nameKey(filename));
  return filename;
}

async function persistZoteroItems(archiveDir, parsedItems, readAttachmentFn, { onDuplicate = 'rename', sourceFormat = 'zotero', maxTotalBytes = MAX_TOTAL_BYTES } = {}) {
  const imported = [];
  const completed = [];
  const skipped = [];
  const errors = [];
  const warnings = [];
  const batchIndex = await createImportBatchIndex(archiveDir);
  let totalCopiedBytes = 0;
  // A paper that stands in your Library already is one with its entry here.
  const books = parsedItems.some((x) => x._attachments?.length) ? await buildDuplicateWorkIndex(archiveDir) : null;
  // A file that several entries bring is none of them alone.
  const bookOf = async (attachments) => {
    for (const att of attachments) {
      const rel = normalizeRelativeAttachmentPath(att.path), buf = rel && /\.(pdf|epub|docx)$/i.test(rel) ? await readAttachmentFn(rel).catch(() => null) : null;
      const same = buf && books.find({ sourceHash: createHash('sha256').update(buf).digest('hex') });
      if (same?.match) return same.match.id;
    }
    return null;
  };

  const booksOf = new Map(), brought = new Map();
  if (books) for (const item of parsedItems) {
    const id = item._attachments?.length ? await bookOf(item._attachments) : null;
    if (id) { booksOf.set(item, id); brought.set(id, (brought.get(id) || 0) + 1); }
  }

  for (const rawItem of parsedItems) {
    const rawAttachments = Array.isArray(rawItem._attachments) ? rawItem._attachments : [];
    const cleanItem = { ...rawItem };
    delete cleanItem._attachments;

    let saved;
    let replacedId = null;
    try {
      // Preserve existing attachments initially; only replace them if at least one new attachment file is actually read.
      const res = await importSingleSource(
        archiveDir,
        {
          ...cleanItem,
          'x-alexandria': {
            ...(cleanItem['x-alexandria'] || {}),
            importedFrom: `zotero:${sourceFormat}`,
          },
        },
        { onDuplicate, batchIndex, replaceAttachments: false, withFiles: rawAttachments.length > 0, book: brought.get(booksOf.get(rawItem)) === 1 ? booksOf.get(rawItem) : null }
      );
      saved = res.source;
      replacedId = res.replacedId;
      if (res.added) {
        completed.push({ id: saved.id, title: saved.title, added: res.added });
        continue;
      }
    } catch (err) {
      if (err && err.statusCode === 409 && (onDuplicate === 'skip' || onDuplicate === 'complete')) {
        skipped.push({ id: rawItem.id || null, title: rawItem.title || '', reason: err.message });
      } else {
        errors.push({ id: rawItem.id || null, title: rawItem.title || '', error: err?.message || String(err) });
      }
      continue;
    }

    // Read and validate replacement attachment files BEFORE touching any existing attachments on disk.
    // A file that cannot be read still takes its name, so its neighbours keep theirs from one import to the next.
    const loadedAttachments = [];
    const takenNames = new Set();
    const missingNames = new Set();

    for (const att of rawAttachments) {
      const rel = normalizeRelativeAttachmentPath(att.path);
      if (!rel) {
        warnings.push(`Skipped unsafe attachment path "${att.path}" on "${saved.id}".`);
        continue;
      }

      const filename = takeAttachmentName(rel, takenNames);
      let buf;
      try {
        buf = await readAttachmentFn(rel);
      } catch (err) {
        warnings.push(`Could not read attachment "${rel}" for "${saved.id}": ${err?.message || err}`);
        missingNames.add(nameKey(filename));
        continue;
      }
      if (!buf) {
        warnings.push(`Attachment "${rel}" referenced by "${saved.id}" was not found in the export.`);
        missingNames.add(nameKey(filename));
        continue;
      }
      if (buf.length > MAX_SINGLE_FILE_BYTES) {
        warnings.push(`Attachment "${rel}" exceeds the 50 MB single-file limit and was skipped.`);
        missingNames.add(nameKey(filename));
        continue;
      }
      totalCopiedBytes += buf.length;
      if (Number.isFinite(maxTotalBytes) && totalCopiedBytes > maxTotalBytes) {
        throw httpError(413, 'Zotero import attachments exceed the 250 MB total size limit.');
      }

      loadedAttachments.push({ filename, buf, att });
    }

    if (loadedAttachments.length > 0) {
      // On partial overwrite, retain any previously saved attachment whose replacement file was missing.
      if (replacedId && missingNames.size > 0 && Array.isArray(saved['x-alexandria']?.attachments)) {
        for (const prevAtt of saved['x-alexandria'].attachments) {
          const prevName = prevAtt?.filename;
          if (!prevName || !missingNames.has(nameKey(prevName))) continue;
          const prevPath = safeResolve(archiveDir, 'scholar', 'files', saved.id, prevName);
          try {
            const prevBuf = await fs.readFile(prevPath);
            missingNames.delete(nameKey(prevName));
            loadedAttachments.push({
              filename: prevName,
              buf: prevBuf,
              att: { mimeType: prevAtt.mimeType, ...(prevAtt.title ? { title: prevAtt.title } : {}) },
            });
          } catch {
            // Skip if missing on disk
          }
        }
      }

      if (replacedId) {
        const oldFilesDir = safeResolve(archiveDir, 'scholar', 'files', saved.id);
        if (await pathExists(oldFilesDir)) {
          await moveToTrash(archiveDir, oldFilesDir, 'files');
        }
        if (replacedId !== saved.id) {
          const origFilesDir = safeResolve(archiveDir, 'scholar', 'files', replacedId);
          if (await pathExists(origFilesDir)) {
            await moveToTrash(archiveDir, origFilesDir, 'files');
          }
        }
      }

      const destDir = safeResolve(archiveDir, 'scholar', 'files', saved.id);
      await ensureDir(destDir);
      const copiedAttachments = [];
      for (const { filename, buf, att } of loadedAttachments) {
        const destPath = safeResolve(destDir, filename);
        await atomicWriteFile(destPath, buf);
        copiedAttachments.push({
          filename,
          path: `scholar/files/${saved.id}/${filename}`,
          mimeType: att.mimeType || guessMimeType(filename),
          size: buf.length,
          ...(att.title ? { title: att.title } : {}),
        });
      }

      saved = await updateSource(archiveDir, saved.id, {
        attachments: copiedAttachments,
      });
      batchIndex.update(saved);
    }

    imported.push(saved);
  }

  return { imported, completed, skipped, errors, warnings };
}

/** Import bibliographic references (and storage: attachments) from a live Zotero data directory (`zotero.sqlite`). */
export async function importZoteroDataDirectory(archiveDir, dirPath, options = {}) {
  const rootDir = path.resolve(String(dirPath || '')), rootReal = await fs.realpath(rootDir).catch(() => rootDir);
  const inside = (base, cand) => { if (!base || !cand) return false; const r = path.relative(base, cand); return !r.startsWith('..') && !path.isAbsolute(r); };
  const dbReal = await fs.realpath(path.join(rootDir, 'zotero.sqlite')).catch(() => null);
  if (!inside(rootReal, dbReal) || !(await fs.stat(dbReal).catch(() => null))?.isFile()) return null;
  const rawStorage = await fs.realpath(path.join(rootReal, 'storage')).catch(() => null);
  const storageReal = inside(rootReal, rawStorage) && (await fs.stat(rawStorage).catch(() => null))?.isDirectory() ? rawStorage : null;

  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-zotero-')), copyPath = path.join(tmpDir, 'zotero.sqlite');
  let db = null;
  const parsedItems = [], liveRelPaths = [];
  try {
    await fs.copyFile(dbReal, copyPath);
    for (const s of ['-wal', '-shm']) {
      const st = await fs.lstat(`${dbReal}${s}`).catch(() => null);
      if (st?.isFile() && !st.isSymbolicLink()) await fs.copyFile(`${dbReal}${s}`, `${copyPath}${s}`);
    }
    db = new DatabaseSync(copyPath, { readOnly: true });
    const tables = new Set(db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((r) => String(r.name || '')));
    if (!['items', 'itemTypes', 'itemData', 'fields', 'itemDataValues'].every((t) => tables.has(t))) return null;
    const hasDel = tables.has('deletedItems');
    const noDel = hasDel ? 'AND i.itemID NOT IN (SELECT itemID FROM deletedItems)' : '';
    const rows = db.prepare(`SELECT i.itemID, t.typeName FROM items i JOIN itemTypes t ON t.itemTypeID = i.itemTypeID WHERE t.typeName NOT IN ('attachment','note','annotation') ${noDel}`).all();
    const fieldsById = new Map(), creatorsById = new Map(), attsByParent = new Map();
    for (const r of db.prepare('SELECT d.itemID, f.fieldName, v.value FROM itemData d JOIN fields f ON f.fieldID = d.fieldID JOIN itemDataValues v ON v.valueID = d.valueID').all()) {
      (fieldsById.get(r.itemID) || fieldsById.set(r.itemID, {}).get(r.itemID))[String(r.fieldName).toLowerCase()] = String(r.value ?? '');
    }
    if (['itemCreators', 'creators', 'creatorTypes'].every((t) => tables.has(t))) {
      for (const r of db.prepare('SELECT ic.itemID, ct.creatorType, c.firstName, c.lastName, c.fieldMode FROM itemCreators ic JOIN creators c ON c.creatorID = ic.creatorID JOIN creatorTypes ct ON ct.creatorTypeID = ic.creatorTypeID ORDER BY ic.itemID, ic.orderIndex').all()) {
        (creatorsById.get(r.itemID) || creatorsById.set(r.itemID, []).get(r.itemID)).push(r);
      }
    }
    if (tables.has('itemAttachments')) {
      const parentAlive = hasDel ? 'AND (a.parentItemID IS NULL OR a.parentItemID NOT IN (SELECT itemID FROM deletedItems))' : '';
      for (const r of db.prepare(`SELECT a.parentItemID, i.key, a.path, a.contentType FROM itemAttachments a JOIN items i ON i.itemID = a.itemID WHERE a.path LIKE 'storage:%' ${noDel} ${parentAlive}`).all()) {
        const rel = `storage/${r.key}/${String(r.path).slice(8)}`;
        liveRelPaths.push(rel);
        if (r.parentItemID != null) (attsByParent.get(r.parentItemID) || attsByParent.set(r.parentItemID, []).get(r.parentItemID)).push({ path: rel, mimeType: r.contentType || undefined });
      }
    }
    const MAP = { doi: 'DOI', url: 'URL', isbn: 'ISBN', issn: 'ISSN', publisher: 'publisher', place: 'publisher-place', volume: 'volume', issue: 'issue', pages: 'page', abstractnote: 'abstract', publicationtitle: 'container-title', booktitle: 'container-title', proceedingstitle: 'container-title', shorttitle: 'title-short' };
    for (const row of rows) {
      const f = fieldsById.get(row.itemID) || {}, item = { type: ZOTERO_ITEM_TYPE_TO_CSL[String(row.typeName || '').toLowerCase()] || 'document', title: (f.title || '').trim() || 'Untitled' };
      for (const [zk, ck] of Object.entries(MAP)) if (f[zk]?.trim() && !item[ck]) item[ck] = f[zk].trim();
      const issued = f.date ? normalizeDate(f.date) : null;
      if (issued) item.issued = issued;
      for (const cr of creatorsById.get(row.itemID) || []) {
        const role = cr.creatorType === 'editor' ? 'editor' : cr.creatorType === 'translator' ? 'translator' : 'author';
        const p = Number(cr.fieldMode) === 1 || !cr.firstName ? { literal: String(cr.lastName || '').trim() } : { family: String(cr.lastName || '').trim(), given: String(cr.firstName || '').trim() };
        if (p.literal || p.family) (item[role] ||= []).push(p);
      }
      if (attsByParent.get(row.itemID)?.length) item._attachments = attsByParent.get(row.itemID);
      parsedItems.push(item);
    }
  } finally {
    try { db?.close(); } catch {}
    await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  }
  const resolveStored = async (relPath) => {
    if (!storageReal) return null;
    const real = await fs.realpath(safeResolve(rootDir, relPath)).catch(() => null);
    if (!real) return null;
    if (!inside(storageReal, real)) throw httpError(403, 'Attachment symlink escapes Zotero storage.');
    const st = await fs.stat(real).catch(() => null);
    return st?.isFile() ? { real, size: st.size } : null;
  };
  const readAtt = async (relPath) => {
    const hit = await resolveStored(relPath);
    if (!hit) return null;
    if (hit.size > MAX_SINGLE_FILE_BYTES) throw httpError(413, 'Attachment file is too large.');
    return fs.readFile(hit.real);
  };
  const liveStorageFiles = [];
  for (const rel of liveRelPaths) {
    if (!/\.(?:epub|pdf)$/i.test(rel)) continue;
    const hit = await resolveStored(rel).catch(() => null);
    if (hit) liveStorageFiles.push(hit.real);
  }
  const persisted = await persistZoteroItems(archiveDir, parsedItems, readAtt, {
    onDuplicate: options.onDuplicate || 'skip', sourceFormat: 'sqlite', maxTotalBytes: options.maxTotalBytes ?? Infinity,
  });
  return { format: 'zotero:sqlite', ...persisted, liveStorageFiles };
}

/**
 * Import a Zotero export directory (metadata file + files/ folder).
 */
export async function importZoteroDirectory(archiveDir, dirPath, options = {}) {
  if (typeof dirPath !== 'string' || !dirPath.trim()) {
    throw httpError(400, 'Zotero export directory path is required.');
  }
  const rootDir = path.resolve(dirPath);
  let stat;
  try {
    stat = await fs.stat(rootDir);
  } catch {
    throw httpError(404, 'Zotero export directory was not found.');
  }
  if (!stat.isDirectory()) {
    throw httpError(400, 'Zotero export path must be a directory.');
  }

  const entries = await fs.readdir(rootDir, { withFileTypes: true });
  const topFiles = entries.filter((e) => e.isFile()).map((e) => e.name).sort();
  const metaFile = pickMetadataEntry(topFiles);
  if (!metaFile) {
    throw httpError(400, 'No Zotero export metadata file (.rdf, .bib, .ris, or .json) found in directory.');
  }

  const metaContent = await fs.readFile(safeResolve(rootDir, metaFile), 'utf8');
  const parsed = parseMetadataByExt(path.extname(metaFile).toLowerCase(), metaContent);

  const rootReal = await fs.realpath(rootDir);
  const readAttachment = async (relPath) => {
    const candidate = safeResolve(rootDir, relPath);
    try {
      const candidateReal = await fs.realpath(candidate);
      const relCheck = path.relative(rootReal, candidateReal);
      if (relCheck.startsWith('..') || path.isAbsolute(relCheck)) {
        throw httpError(403, 'Attachment symlink escapes export directory.');
      }
      const st = await fs.stat(candidateReal);
      if (!st.isFile()) return null;
      if (st.size > MAX_SINGLE_FILE_BYTES) {
        throw httpError(413, 'Attachment file is too large.');
      }
      return await fs.readFile(candidateReal);
    } catch (err) {
      if (err && err.code === 'ENOENT') return null;
      throw err;
    }
  };

  const result = await persistZoteroItems(archiveDir, parsed.items, readAttachment, {
    onDuplicate: options.onDuplicate || 'rename',
    sourceFormat: parsed.format,
  });

  return {
    format: `zotero:${parsed.format}`,
    metadataFile: metaFile,
    ...result,
    warnings: [...parsed.warnings, ...result.warnings],
  };
}

/**
 * Import a Zotero export ZIP archive (metadata file + files/ folder inside the zip).
 */
export async function importZoteroZip(archiveDir, zipBuffer, options = {}) {
  if (!Buffer.isBuffer(zipBuffer) && !(zipBuffer instanceof Uint8Array)) {
    throw httpError(400, 'Zotero zip payload must be binary data.');
  }
  if (!zipBuffer.length) {
    throw httpError(400, 'Zotero zip payload is empty.');
  }

  let zip;
  try {
    zip = new AdmZip(Buffer.from(zipBuffer));
  } catch {
    throw httpError(400, 'Invalid ZIP archive.');
  }

  const entries = zip.getEntries();
  if (entries.length > MAX_ZIP_ENTRIES) {
    throw httpError(413, 'ZIP archive contains too many entries.');
  }

  const entryMap = new Map();
  let declaredTotal = 0;

  for (const entry of entries) {
    if (entry.isDirectory) continue;
    const rawName = String(entry.entryName || '').replace(/\\/g, '/');
    if (rawName.startsWith('__MACOSX/') || path.basename(rawName).startsWith('._')) continue;
    const norm = normalizeRelativeAttachmentPath(rawName);
    if (!norm) {
      throw httpError(400, `ZIP archive contains an unsafe entry path: ${rawName}`);
    }
    const size = entry.header?.size ?? 0;
    if (size > MAX_SINGLE_FILE_BYTES) {
      throw httpError(413, `ZIP entry "${norm}" exceeds the 50 MB single-file limit.`);
    }
    declaredTotal += size;
    if (declaredTotal > MAX_TOTAL_BYTES) {
      throw httpError(413, 'ZIP archive uncompressed size exceeds 250 MB limit.');
    }
    entryMap.set(norm, entry);
  }

  const allPaths = [...entryMap.keys()];
  let basePrefix = '';
  const topSegments = new Set(allPaths.map((p) => p.split('/')[0]));
  const rootFiles = allPaths.filter((p) => !p.includes('/'));

  if (!pickMetadataEntry(rootFiles) && topSegments.size === 1) {
    const onlyDir = [...topSegments][0];
    const nestedRootFiles = allPaths
      .filter((p) => p.startsWith(`${onlyDir}/`) && !p.slice(onlyDir.length + 1).includes('/'))
      .map((p) => p.slice(onlyDir.length + 1));
    if (pickMetadataEntry(nestedRootFiles)) {
      basePrefix = `${onlyDir}/`;
    }
  }

  const candidateTopFiles = allPaths
    .filter((p) => p.startsWith(basePrefix) && !p.slice(basePrefix.length).includes('/'))
    .map((p) => p.slice(basePrefix.length))
    .sort();

  const metaFile = pickMetadataEntry(candidateTopFiles);
  if (!metaFile) {
    throw httpError(400, 'No Zotero export metadata file (.rdf, .bib, .ris, or .json) found in ZIP archive.');
  }

  const metaEntry = entryMap.get(`${basePrefix}${metaFile}`);
  const metaBuf = metaEntry.getData();
  if (metaBuf.length > MAX_SINGLE_FILE_BYTES) {
    throw httpError(413, 'Zotero metadata file exceeds the 50 MB single-file limit.');
  }
  let actualReadBytes = metaBuf.length;
  const metaContent = metaBuf.toString('utf8');
  const parsed = parseMetadataByExt(path.extname(metaFile).toLowerCase(), metaContent);

  const readAttachment = async (relPath) => {
    const directKey = `${basePrefix}${relPath}`;
    const entry = entryMap.get(directKey) || entryMap.get(relPath);
    if (!entry) return null;
    const buf = entry.getData();
    if (buf.length > MAX_SINGLE_FILE_BYTES) {
      throw httpError(413, 'Attachment file is too large.');
    }
    actualReadBytes += buf.length;
    if (actualReadBytes > MAX_TOTAL_BYTES) {
      throw httpError(413, 'ZIP archive uncompressed content exceeds 250 MB limit.');
    }
    return buf;
  };

  const result = await persistZoteroItems(archiveDir, parsed.items, readAttachment, {
    onDuplicate: options.onDuplicate || 'rename',
    sourceFormat: parsed.format,
  });

  return {
    format: `zotero:${parsed.format}`,
    metadataFile: metaFile,
    ...result,
    warnings: [...parsed.warnings, ...result.warnings],
  };
}
