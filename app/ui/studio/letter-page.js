// A letter about your book, beside the pages it is about: #studio/<id>/letters, …/letters/<letter>, …/letters/after.
//
// At the left your pages as they are now, with what was said of them in their margin, in the signs of a proof: dots under words that
// should stand, a wave under words that do not come off, a stroke where less would do, a caret where more would. At the very left
// runs a thread: how a stranger went through these pages who had been told nothing. At the right the letter, and under it the talk.
import { curly, h, shape } from '../js/dom.js';
import { formatCitationText, getCachedSourcesIndex, loadSourcesIndex } from '../js/cite-plain.js';
import { openMenu } from '../js/menu.js';
import { longDate } from '../js/mind/dates.js';
import { headingFor } from '../desk/find-source.js';
import { closed, NOTES, placesOf } from '../desk/withheld.js';
import { nn, UNTITLED } from './basics.js';
import { CALL, DEF, item, LEAD, LI, pieces, UNDER } from './inline.js';
import { placeIn } from './laid.js';
import { pictureIn } from './picture.js';
import { signedNote } from './word-note.js';
import { aboutOf, act, around, beginning, doing, drawn, KIND, nameOf, paragraphs, pressed, remarkParts, SETTLED, shortName, standing, UNSAID, whenOf } from './letter-words.js';

const FELT = { held: 'held', lost: 'lost', drifting: 'drifting', struck: 'struck', doubting: 'in doubt' };
const WIDE = 1120, GAP = 14;
const HAS_CITE = /@[\p{L}\p{N}_{]/u;
const FRONTMATTER_RE = /^---\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/;
const SCENE_BREAK_RE = /^\s*(?:(?:\*\s*){3,}|(?:-\s*){3,}|(?:_\s*){3,}|#)\s*$/;
const DEF_LINE_RE = /^\[\^([^\]\s]+)\]:[ \t]?(.*)$/;
const DEF_BLOCK_RE = /^\[\^[^\]\s]+\]:[^\n]*(?:\n(?:[ \t]*\n)*[ \t]+(?=\S)[^\n]*)*/gm;
const REF_GLOBAL_RE = /\[\^([^\]\s]+)\]/g;
const TRAILING_PUNCT_RE = /^[.,;:!?”’)]+/;
const AX_QUOTE_RE = /^<!-- ax-quote [^\n]*?-->/;
const FENCE_OPEN_RE = /^[ \t]{0,3}(`{3,}|~{3,})([^\n]*)$/;
const TABLE_SEP_RE = /^\s*\|?(?:\s*:?-{3,}:?\s*\|)+\s*(?::?-{3,}:?\s*\|?)?\s*$|^\s*\|(?:\s*:?-{3,}:?\s*\|)+\s*$/;
const wholeYear = (html) => String(html || '').replace(/\b\d+ BC\b(?![^<]*>)/g, '<span class="cite-year">$&</span>');
const escHtml = (s) => String(s || '').replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));

/** Collect inline code spans (`...`) with exact offsets in `text` without altering string length. */
function codeSpansIn(text) {
  const spans = [];
  if (!text.includes('`')) return spans;
  let i = 0;
  while (i < text.length) {
    const open = text.indexOf('`', i);
    if (open < 0) break;
    if (open > 0 && text[open - 1] === '\\') { i = open + 1; continue; }
    let n = 1;
    while (text[open + n] === '`') n++;
    const ticks = '`'.repeat(n);
    let pos = open + n, close = -1;
    while (pos < text.length) {
      const idx = text.indexOf(ticks, pos);
      if (idx < 0) break;
      if (text[idx - 1] !== '`' && text[idx + n] !== '`') {
        if (!text.slice(open + n, idx).includes('\n')) close = idx;
        break;
      }
      pos = idx + 1;
    }
    if (close < 0) { i = open + n; continue; }
    let inner = text.slice(open + n, close);
    if (inner.length >= 2 && inner.startsWith(' ') && inner.endsWith(' ') && inner.trim()) inner = inner.slice(1, -1);
    spans.push({ from: open, to: close + n, inner });
    i = close + n;
  }
  return spans;
}

/** Mask %%...%% comments, multi-line <!--...--> comments, unclosed <!-- comments (up to end of their paragraph only),
 *  and footnote definition blocks with \0 of identical UTF-16 length so raw offsets remain exact. */
function maskLetterNotes(raw, { keepSingleLineHtml = true } = {}) {
  let out = '', at = 0;
  while (at < raw.length) {
    const tail = raw.slice(at);
    const spans = placesOf(tail, NOTES);
    if (!spans.length) { out += tail; break; }
    let restarted = false, cur = 0;
    for (const [from, to] of spans) {
      const slice = tail.slice(from, to);
      if (slice.startsWith('<!--') && !slice.endsWith('-->')) {
        const paraEnd = tail.slice(from).search(/\r?\n[ \t]*\r?\n/);
        const end = paraEnd >= 0 ? from + paraEnd : to;
        out += tail.slice(cur, from) + '\0'.repeat(end - from);
        at += end;
        restarted = true;
        break;
      }
      if (!keepSingleLineHtml || slice.startsWith('%%') || slice.includes('\n')) {
        out += tail.slice(cur, from) + '\0'.repeat(to - from);
        cur = to;
      }
    }
    if (!restarted) { out += tail.slice(cur); break; }
  }
  return out.replace(DEF_BLOCK_RE, (m) => '\0'.repeat(m.length));
}

function isFenceOpen(line) {
  const m = FENCE_OPEN_RE.exec(line);
  if (!m) return null;
  if (m[1][0] === '`' && m[2].includes('`')) return null;
  return { ch: m[1][0], len: m[1].length };
}

function tableCellsOf(rawLine, lineFrom) {
  let s = rawLine, off = 0;
  const lead = /^[ \t]*\|/.exec(s);
  if (lead) { off += lead[0].length; s = s.slice(lead[0].length); }
  const trail = /\|[ \t]*$/.exec(s);
  if (trail && (trail.index === 0 || s[trail.index - 1] !== '\\')) s = s.slice(0, trail.index);
  const cells = [];
  let start = 0, inCode = false;
  for (let k = 0; k < s.length; k++) {
    const ch = s[k];
    if (ch === '\\' && k + 1 < s.length) { k++; continue; }
    if (ch === '`') { inCode = !inCode; continue; }
    if (ch === '|' && !inCode) {
      const chunk = s.slice(start, k);
      const trimL = chunk.length - chunk.trimStart().length;
      cells.push({ raw: chunk.trim().replace(/\\\|/g, '|'), from: lineFrom + off + start + trimL });
      start = k + 1;
    }
  }
  const chunk = s.slice(start);
  const trimL = chunk.length - chunk.trimStart().length;
  cells.push({ raw: chunk.trim().replace(/\\\|/g, '|'), from: lineFrom + off + start + trimL });
  return cells;
}

function tableAlignsOf(sepLine) {
  return tableCellsOf(sepLine, 0).map(({ raw }) => {
    const left = raw.startsWith(':'), right = raw.endsWith(':');
    return left && right ? 'center' : right ? 'end' : '';
  });
}

/** Parse a chapter's raw text into styled blocks matching the writing page, keeping exact offsets in `raw`. */
function chapterBlocksOf(raw) {
  const fm = FRONTMATTER_RE.exec(raw);
  const start = fm ? fm[0].length : 0;
  const masked = maskLetterNotes(raw, { keepSingleLineHtml: true });

  const rawLines = [];
  let pos = start;
  for (const part of masked.slice(start).split('\n')) {
    rawLines.push({ text: part, from: pos, to: pos + part.length });
    pos += part.length + 1;
  }

  const blocks = [];
  let i = 0, prevKind = '';
  while (i < rawLines.length) {
    const line = rawLines[i];
    const clean = closed(line.text);
    if (!clean.trim()) { i++; continue; }

    const fence = isFenceOpen(clean);
    if (fence) {
      const firstFrom = line.from;
      const closeRe = new RegExp(`^[ \\t]{0,3}${fence.ch}{${fence.len},}[ \\t]*$`);
      const codeLines = [];
      let lastTo = line.to;
      i++;
      while (i < rawLines.length) {
        const cur = closed(rawLines[i].text);
        lastTo = rawLines[i].to;
        if (closeRe.test(cur)) { i++; break; }
        codeLines.push(cur);
        i++;
      }
      blocks.push({ kind: 'code', code: codeLines.join('\n'), rawFrom: firstFrom, rawTo: lastTo });
      prevKind = 'code';
      continue;
    }

    const pic = pictureIn(clean);
    if (pic) {
      const capAt = line.text.indexOf(pic.caption);
      blocks.push({ kind: 'picture', pic, rawFrom: line.from, rawTo: line.to, captionFrom: capAt >= 0 ? line.from + capAt : line.from + pic.a });
      prevKind = 'picture';
      i++;
      continue;
    }

    if (SCENE_BREAK_RE.test(clean)) {
      blocks.push({ kind: 'break', rawFrom: line.from, rawTo: line.to });
      prevKind = 'break';
      i++;
      continue;
    }

    const hm = /^(#{1,6})\s+/.exec(clean);
    if (hm) {
      const leadLen = /^\s*#{1,6}\s+/.exec(line.text)?.[0].length ?? hm[0].length;
      blocks.push({ kind: 'h', level: hm[1].length, lines: [{ raw: line.text.slice(leadLen), from: line.from + leadLen }], rawFrom: line.from, rawTo: line.to });
      prevKind = 'h';
      i++;
      continue;
    }

    if (clean.includes('|') && i + 1 < rawLines.length && TABLE_SEP_RE.test(closed(rawLines[i + 1].text))) {
      const firstFrom = line.from;
      const head = tableCellsOf(line.text, line.from);
      const align = tableAlignsOf(closed(rawLines[i + 1].text));
      let lastTo = rawLines[i + 1].to;
      i += 2;
      const rows = [];
      while (i < rawLines.length) {
        const nc = closed(rawLines[i].text);
        if (!nc.trim() || !nc.includes('|') || isFenceOpen(nc) || SCENE_BREAK_RE.test(nc) || /^#{1,6}\s+/.test(nc) || /^>\s?/.test(nc)) break;
        rows.push(tableCellsOf(rawLines[i].text, rawLines[i].from));
        lastTo = rawLines[i].to;
        i++;
      }
      blocks.push({ kind: 'table', head, align, rows, rawFrom: firstFrom, rawTo: lastTo });
      prevKind = 'table';
      continue;
    }

    if (/^>\s?/.test(clean)) {
      const group = [];
      const firstFrom = line.from;
      while (i < rawLines.length && /^>\s?/.test(closed(rawLines[i].text))) {
        group.push(rawLines[i]);
        i++;
      }
      const lastTo = group.at(-1).to;
      const cm = CALL.exec(closed(group[0].text));
      if (cm) {
        const callLead = CALL.exec(group[0].text)?.[0].length ?? cm[0].length;
        const headRaw = group[0].text.slice(callLead);
        const bodyLines = group.slice(1).map((l) => {
          const ql = LEAD.q.exec(l.text)?.[0].length || 0;
          return { raw: l.text.slice(ql), from: l.from + ql };
        });
        blocks.push({ kind: 'callout', callType: cm[1], headLine: { raw: headRaw, from: group[0].from + callLead }, lines: bodyLines, rawFrom: firstFrom, rawTo: lastTo });
      } else {
        const qLines = group.map((l) => {
          const ql = LEAD.q.exec(l.text)?.[0].length || 0;
          return { raw: l.text.slice(ql), from: l.from + ql };
        });
        blocks.push({ kind: 'q', lines: qLines, rawFrom: firstFrom, rawTo: lastTo });
      }
      prevKind = 'q';
      continue;
    }

    if (item(clean, false, prevKind === 'li')) {
      const lm = LI.exec(line.text) || LI.exec(clean);
      const leadLen = lm ? lm[0].length : 0;
      const indent = line.text.slice(0, Math.max(0, line.text.search(/\S/))).replace(/\t/g, '  ').length;
      const deep = Math.min(3, indent >> 1);
      const dot = Boolean(lm?.[1]);
      const sign = dot ? '•' : `${lm?.[2] || '1'}.`;
      const items = [{ raw: line.text.slice(leadLen), from: line.from + leadLen }];
      const firstFrom = line.from;
      let lastTo = line.to;
      i++;
      while (i < rawLines.length) {
        const nc = closed(rawLines[i].text);
        if (!nc.trim() || item(nc, false, true) || !UNDER.test(nc)) break;
        const pad = rawLines[i].text.search(/\S/);
        const skip = pad >= 0 ? pad : 0;
        items.push({ raw: rawLines[i].text.slice(skip), from: rawLines[i].from + skip });
        lastTo = rawLines[i].to;
        i++;
      }
      blocks.push({ kind: 'li', sign, dot, deep, lines: items, rawFrom: firstFrom, rawTo: lastTo });
      prevKind = 'li';
      continue;
    }

    const pLines = [{ raw: line.text, from: line.from }];
    const firstFrom = line.from;
    let lastTo = line.to;
    i++;
    while (i < rawLines.length) {
      const nc = closed(rawLines[i].text);
      if (!nc.trim() || isFenceOpen(nc) || pictureIn(nc) || SCENE_BREAK_RE.test(nc) || /^#{1,6}\s+/.test(nc) || /^>\s?/.test(nc) || item(nc, true, false) || (nc.includes('|') && i + 1 < rawLines.length && TABLE_SEP_RE.test(closed(rawLines[i + 1].text)))) break;
      pLines.push({ raw: rawLines[i].text, from: rawLines[i].from });
      lastTo = rawLines[i].to;
      i++;
    }
    blocks.push({ kind: 'p', ind: prevKind === 'p', lines: pLines, rawFrom: firstFrom, rawTo: lastTo });
    prevKind = 'p';
  }
  return blocks;
}

/** Collect footnote definitions and joint footnote/note-citation numbering for one chapter (matches sides.js). */
function prepareChapterNotes(n, raw, rawCites = []) {
  const defs = new Map();
  const lines = raw.split('\n');
  let at = 0;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i], m = DEF_LINE_RE.exec(line);
    if (m && !defs.has(m[1])) {
      const start = at + line.length - m[2].length;
      let text = m[2];
      let j = i + 1, adv = at + line.length + 1;
      while (j < lines.length) {
        if (!lines[j].trim()) {
          if (j + 1 < lines.length && /^[ \t]+\S/.test(lines[j + 1])) { text += '\n'; adv += lines[j].length + 1; j++; continue; }
          break;
        }
        if (/^[ \t]+\S/.test(lines[j])) { text += '\n' + lines[j].trim(); adv += lines[j].length + 1; j++; continue; }
        break;
      }
      defs.set(m[1], { text: text.trim(), start });
      at = adv;
      i = j - 1;
      continue;
    }
    at += line.length + 1;
  }

  const cites = (rawCites || []).map((c) => {
    const hasNote = c.note != null;
    const alone = hasNote && c.noteNumber == null;
    const isNote = hasNote && !alone;
    return {
      from: c.from,
      to: c.to,
      isNote,
      alone,
      no: isNote ? c.noteNumber : 0,
      name: isNote && /^\D/.test(c.text || '') ? String(c.text).replace(/[⁰¹²³⁴⁵⁶⁷⁸⁹]+$/, '') : '',
      html: wholeYear(hasNote ? (c.noteHtml || escHtml(c.note)) : (c.html || escHtml(c.text))),
      plain: c.note || c.text || '',
      missing: Boolean(c.missing),
    };
  }).sort((a, b) => a.from - b.from);

  const noteCites = cites.filter((c) => c.isNote);
  const refNo = new Map(), citeNo = new Map();
  let count = 0, next = 0;
  const upTo = (pos) => { while (next < noteCites.length && noteCites[next].from < pos) citeNo.set(noteCites[next++].from, ++count); };

  const visible = maskLetterNotes(raw, { keepSingleLineHtml: false });
  let offset = 0;
  for (const line of visible.split('\n')) {
    if (!DEF.test(line) && line.includes('[^')) {
      for (const m of line.matchAll(REF_GLOBAL_RE)) {
        if (!refNo.has(m[1])) {
          upTo(offset + m.index);
          refNo.set(m[1], ++count);
        }
      }
    }
    offset += line.length + 1;
  }
  upTo(Infinity);
  return { n, defs, cites, refNo, citeNo };
}

export function mountLetters(host, route, ctx) {
  const [id, , rest = '', spoken = ''] = String(route.arg || '').split('/'), at = `/api/manuscripts/${encodeURIComponent(id)}`;
  const reads = new AbortController(), get = (url) => ctx.api('GET', url, null, { signal: reads.signal }), agents = ctx.agents;
  let dead = false, draft = null, letters = [], it = null, entries = [], here = null, tab = rest === 'after' ? 'after' : 'letter', asking = null;
  let open = null, spot = null, shown = null, toCome = '', behind = false, answering = null, unsent = '', timer = 0, problem = '', laid = 0;
  let cited = { key: '', chapters: {}, works: [], missing: [], style: '' }, noteItems = new Map(), openNote = null, citeLoading = '';

  const sheet = h('section', { class: 'lt-sheet', 'aria-label': 'Your pages', tabindex: '0' }), side = h('section', { class: 'lt-side' }), head = h('header', { class: 'sf-head lt-head' });
  const body = h('div', { class: 'lt-body' }, sheet, side), root = h('div', { class: 'page studio studio-front studio-letters even', tabindex: '-1', 'data-ms': id }, head, body);
  host.append(root);

  const chapters = () => draft?.manuscript?.chapters || [], byN = (n) => chapters().find((c) => Number(c.n) === Number(n));
  const textOf = (n) => String(draft?.texts?.[nn(n)]?.text || '').replace(/\r\n?/g, '\n'), who = () => (it ? nameOf(it, agents) : '');
  const written = () => chapters().filter((c) => textOf(c.n).trim());
  const nowN = () => { const kept = Number(ctx.store.get('place.' + id, null)?.n) || Number(String(ctx.store.get('last.studio', '') || '').split('/')[1]); return byN(kept) && textOf(kept).trim() ? kept : Number(written().at(-1)?.n) || null; };
  const say = (e) => { problem = String(e?.message || e || 'That did not work.'); ctx.announce?.(problem); drawSide(); };
  const send = async (method, path, data) => { const got = await ctx.api(method, `${at}${path}`, data); if (dead) return null; if (got?.letter) take(got.letter); return got; };
  const take = (letter) => { problem = ''; if (!it || it.id === letter.id) it = letter; const i = letters.findIndex((l) => l.id === letter.id); if (i >= 0) letters[i] = { ...letters[i], state: letter.state, step: letter.step, seen: letter.seen !== false }; drawAll(); watch(); };

  /** Whose letter lies open, for the colour of what is said. */
  const agentNow = () => (it && tab === 'letter' && !asking ? (it.cold ? 'stranger' : it.agent) : '');

  // ---------- your pages ----------

  const visibleNs = () => (tab === 'after' ? [shown && byN(shown) ? shown : nowN()] : asking ? asking.chapters : it?.about.chapters || [nowN()]).filter((x) => byN(x));

  const citeRequestFor = (ns) => {
    const style = draft?.manuscript?.style || 'chicago-note-bibliography';
    const texts = {};
    for (const n of ns) {
      const raw = textOf(n);
      if (HAS_CITE.test(raw)) texts[nn(n)] = raw;
    }
    const keys = Object.keys(texts);
    return { style, texts, keys, sig: keys.length ? style + '\0' + keys.map((k) => k + ':' + texts[k]).join('\0') : '' };
  };

  async function loadCitations(ns = visibleNs()) {
    const { style, texts, keys, sig } = citeRequestFor(ns);
    if (!keys.length) { cited = { key: '', chapters: {}, works: [], missing: [], style }; return false; }
    if (cited.key === sig || citeLoading === sig) return false;
    citeLoading = sig;
    try {
      const r = await ctx.api('POST', `${at}/citations`, { texts, style }, { signal: reads.signal });
      if (dead || citeLoading !== sig) return false;
      cited = { key: sig, chapters: r?.chapters || {}, works: r?.works || [], missing: r?.missing || [], style: r?.style || style };
      return true;
    } catch {
      if (dead) return false;
      if (!getCachedSourcesIndex()?.size) await loadSourcesIndex(ctx.api).catch(() => {});
      cited = { key: sig, chapters: {}, works: [], missing: [], style };
      return false;
    } finally {
      if (citeLoading === sig) citeLoading = '';
    }
  }

  function renderNoteSlip(item2) {
    const closeSlip = () => {
      const was = openNote;
      openNote = null;
      syncNoteSlip();
      if (was) sheet.querySelector(`[data-note-key="${CSS.escape(was)}"]`)?.focus({ preventScroll: true });
    };
    const xBtn = h('button', { type: 'button', class: 'lt-x', 'aria-label': 'Close note', onclick: (e) => { e.stopPropagation(); closeSlip(); } }, '×');
    if (item2.kind === 'cite') {
      return h('div', { class: 'lt-note-slip lt-note-cite' + (item2.missing ? ' missing' : ''), role: 'region', 'aria-label': `Citation ${item2.no}` },
        h('span', { class: 'fnmark', 'aria-hidden': 'true' }, String(item2.no)),
        h('div', { class: 'lt-note-body', html: item2.html }),
        xBtn);
    }
    if (item2.kind === 'foot') {
      const body2 = h('div', { class: 'lt-note-body' });
      if (item2.defText) body2.append(renderLineInline(item2.defText, item2.defStart, item2.chap, false, { allowNotes: false }));
      else body2.textContent = 'No footnote text.';
      return h('div', { class: 'lt-note-slip lt-note-foot', role: 'region', 'aria-label': `Footnote ${item2.no}` },
        h('span', { class: 'fnmark', 'aria-hidden': 'true' }, String(item2.no)),
        body2,
        xBtn);
    }
    const by = item2.signed ? [item2.signed.author, item2.signed.date && longDate(item2.signed.date)].filter(Boolean).join(', ') : '';
    return h('div', { class: 'lt-note-slip lt-note-self', role: 'region', 'aria-label': item2.signed ? 'Comment' : 'Note to self' },
      h('div', { class: 'lt-note-body' }, h('span', { class: 'lt-note-italic' }, item2.text), by ? h('small', { class: 'word-signed' }, by) : null),
      xBtn);
  }

  function syncNoteSlip() {
    for (const old of sheet.querySelectorAll('.lt-note-slip')) old.remove();
    for (const b of sheet.querySelectorAll('[data-note-key]')) b.setAttribute('aria-expanded', String(b.dataset.noteKey === openNote));
    if (!openNote) { lay(); return; }
    const item2 = noteItems.get(openNote);
    const trigger = sheet.querySelector(`[data-note-key="${CSS.escape(openNote)}"]`);
    const hostBlock = trigger?.closest('.sf-p, .lt-picture');
    if (!item2 || !hostBlock) { openNote = null; lay(); return; }
    hostBlock.after(renderNoteSlip(item2));
    lay();
  }

  function toggleNote(key) {
    openNote = openNote === key ? null : key;
    syncNoteSlip();
  }

  /** Render one line of chapter prose with every inline sign the writing page dresses. */
  function renderLineInline(rawStr, absFrom, chap, isOpen, { allowNotes = true } = {}) {
    const frag = document.createDocumentFragment();
    const codes = codeSpansIn(rawStr);
    const lineEnd = absFrom + rawStr.length;
    const lineCites = chap && absFrom >= 0 ? chap.cites.filter((c) => c.from >= absFrom && c.to <= lineEnd) : [];
    let lastWasRaised = false;

    const trimTrailingSpace = (parent) => {
      const last = parent.lastChild;
      if (last && last.nodeType === 3 && last.data.endsWith(' ')) last.data = last.data.slice(0, -1);
    };

    const appendPlain = (parent, s) => {
      const clean = closed(s);
      if (!clean) return;
      parent.append(document.createTextNode(clean));
      if (/\S/.test(clean)) lastWasRaised = false;
    };

    const walk = (parent, str, baseLocal, openHere) => {
      const localCites = lineCites
        .map((c) => ({ ...c, lFrom: c.from - absFrom - baseLocal, lTo: c.to - absFrom - baseLocal }))
        .filter((c) => c.lFrom >= 0 && c.lTo <= str.length);
      const localCodes = codes
        .map((c) => ({ ...c, lFrom: c.from - baseLocal, lTo: c.to - baseLocal }))
        .filter((c) => c.lFrom >= 0 && c.lTo <= str.length);

      // Collect non-overlapping top-level tokens: code spans, server citations, and pieces() tokens.
      const events = [];
      for (const c of localCodes) events.push({ kind: '_code', from: c.lFrom, to: c.lTo, inner: c.inner, prio: 0 });
      for (const c of localCites) {
        if (localCodes.some((cd) => cd.lFrom < c.lTo && cd.lTo > c.lFrom)) continue;
        events.push({ kind: '_cite', from: c.lFrom, to: c.lTo, cite: c, prio: 1 });
      }
      for (const p of pieces(str, 0, [], { open: openHere })) {
        if (localCodes.some((cd) => cd.lFrom < p.to && cd.lTo > p.from)) continue;
        if (p.kind === 'cite' && localCites.some((c) => c.lFrom <= p.from && c.lTo >= p.to)) continue;
        if (localCites.some((c) => c.lFrom < p.to && c.lTo > p.from && !(p.from < c.lFrom && p.to > c.lTo))) continue;
        events.push({ ...p, prio: 2 });
      }
      events.sort((a, b) => a.from - b.from || a.prio - b.prio || b.to - a.to);

      let i = 0;
      for (const ev of events) {
        if (ev.from < i) continue;
        if (ev.from > i) appendPlain(parent, str.slice(i, ev.from));
        i = ev.to;

        if (ev.kind === '_code') {
          parent.append(h('code', { class: 'lt-code' }, ev.inner));
          lastWasRaised = false;
          continue;
        }
        if (ev.kind === '_cite') {
          const c = ev.cite;
          if (c.isNote && allowNotes) {
            if (!c.name) trimTrailingSpace(parent);
            else { parent.append(document.createTextNode(c.name)); lastWasRaised = false; }
            let after = 0;
            const tail = str.slice(i);
            const qm = AX_QUOTE_RE.exec(tail);
            if (qm) after += qm[0].length;
            const pm = TRAILING_PUNCT_RE.exec(tail.slice(after));
            if (pm) {
              parent.append(document.createTextNode(pm[0]));
              after += pm[0].length;
            }
            i += after;
            const no = chap.citeNo.get(c.from) || c.no;
            const key = `c:${chap.n}:${c.from}`;
            noteItems.set(key, { key, kind: 'cite', no, html: c.html, plain: c.plain, missing: c.missing });
            const adj = !c.name && lastWasRaised;
            parent.append(h('button', {
              type: 'button',
              class: 'ed-cite as-note' + (c.missing ? ' missing' : '') + (adj ? ' and' : ''),
              'data-lt-skip': '1',
              'data-note-key': key,
              'aria-expanded': String(openNote === key),
              'aria-label': `Citation ${no}: ${c.plain}`,
              onclick: (e) => { e.stopPropagation(); toggleNote(key); },
            }, h('span', { class: 'cite-no' }, String(no))));
            lastWasRaised = true;
          } else {
            parent.append(h('span', { class: 'ed-cite' + (c.missing ? ' missing' : ''), html: c.html }));
            lastWasRaised = false;
          }
          continue;
        }
        if (ev.kind === 'esc') {
          appendPlain(parent, str.slice(ev.from + 1, ev.to));
          continue;
        }
        if (ev.kind === 'cite') {
          appendPlain(parent, formatCitationText(ev.text, getCachedSourcesIndex()));
          continue;
        }
        if (ev.kind === 'ref') {
          if (!allowNotes || !chap) continue;
          const no = chap.refNo.get(ev.id) || ev.id;
          const def = chap.defs.get(ev.id);
          const key = `f:${chap.n}:${ev.id}`;
          noteItems.set(key, { key, kind: 'foot', no, defText: def?.text || '', defStart: def?.start ?? -1, chap });
          parent.append(h('button', {
            type: 'button',
            class: 'ed-ref' + (lastWasRaised ? ' ed-and' : ''),
            'data-lt-skip': '1',
            'data-note-key': key,
            'aria-expanded': String(openNote === key),
            'aria-label': `Footnote ${no}`,
            onclick: (e) => { e.stopPropagation(); toggleNote(key); },
          }, String(no)));
          lastWasRaised = true;
          continue;
        }
        if (ev.kind === 'note') {
          if (!allowNotes || ev.text.startsWith('ax-')) continue;
          const signed = ev.text.startsWith('Word') ? signedNote(ev.text, str.slice(ev.to)) : null;
          if (signed?.parent != null) continue;
          const key = `n:${chap?.n ?? 0}:${absFrom + baseLocal + ev.from}`;
          noteItems.set(key, { key, kind: 'note', text: signed?.text ?? ev.text, signed });
          parent.append(h('button', {
            type: 'button',
            class: 'ed-mark',
            'data-lt-skip': '1',
            'data-note-key': key,
            'aria-expanded': String(openNote === key),
            'aria-label': signed ? 'Comment' : 'Note to self',
            onclick: (e) => { e.stopPropagation(); toggleNote(key); },
          }));
          continue;
        }
        if (ev.kind === 'link') {
          const inner = str.slice(ev.from + ev.a, ev.to - ev.b);
          const span = h('span', { class: 'ed-link wl' });
          const isWiki = str.slice(ev.from, ev.from + 2) === '[[';
          const hashAt = isWiki ? inner.indexOf('#') : -1;
          if (hashAt > 0) {
            const skip = inner[hashAt + 1] === '^' ? 2 : 1;
            walk(span, inner.slice(0, hashAt), baseLocal + ev.from + ev.a, false);
            span.append(h('span', { class: 'ed-sub', 'data-lt-skip': '1' }, ' › '));
            walk(span, inner.slice(hashAt + skip), baseLocal + ev.from + ev.a + hashAt + skip, false);
          } else {
            walk(span, inner, baseLocal + ev.from + ev.a, false);
          }
          parent.append(span);
          lastWasRaised = false;
          continue;
        }
        const inner = str.slice(ev.from + ev.a, ev.to - ev.b);
        const box = document.createDocumentFragment();
        walk(box, inner, baseLocal + ev.from + ev.a, false);
        if (ev.kind === 'both') parent.append(h('strong', null, h('em', null, box)));
        else if (ev.kind === 'sc') parent.append(h('span', { class: 'sc' }, box));
        else {
          const tag = { em: 'em', strong: 'strong', u: 'u', mark: 'mark', strike: 's' }[ev.kind];
          parent.append(tag ? h(tag, null, box) : box);
        }
        lastWasRaised = false;
      }
      if (i < str.length) appendPlain(parent, str.slice(i));
    };

    walk(frag, rawStr, 0, isOpen);
    return frag;
  }

  function renderLinesInto(el, lines, chap, isOpen) {
    lines.forEach((l, idx) => {
      if (idx > 0) el.append(h('br'));
      el.append(renderLineInline(l.raw, l.from, chap, isOpen && idx === 0));
    });
    return el;
  }

  const remarks = () => (it?.reading?.remarks || []).filter((r) => r.there), moments = () => (it?.moments || []).filter((m) => m.there);
  let marks = new Map(); // id -> { els, el (beside the page), what }
  function drawSheet() {
    const keep = sheet.scrollTop, ns = visibleNs(), flow = h('div', { class: 'lt-flow' }), text = h('div', { class: 'lt-text' }), margin = h('div', { class: 'lt-margin' });
    const at2 = sheet.contains(document.activeElement) ? document.activeElement.closest('[data-id], [data-of], [data-note-key]') : null, held = at2?.dataset.of || at2?.dataset.id, heldNote = at2?.dataset.noteKey, knot = at2?.matches('.lt-knot'); // drawn anew, the place you are at stays
    marks = new Map(); noteItems = new Map(); sheet.dataset.agent = agentNow();
    const wantCiteSig = citeRequestFor(ns).sig;
    const needsCites = Boolean(wantCiteSig && cited.key !== wantCiteSig && citeLoading !== wantCiteSig);
    for (const n of ns) {
      const c = byN(n), i = chapters().indexOf(c), raw = textOf(n);
      const chap = prepareChapterNotes(n, raw, cited.chapters[nn(n)] || []);
      text.append(h('h2', { class: 'lt-ch' }, h('span', { class: 'sf-ch-no' }, String(i + 1)), h('span', { class: 'sf-ch-title' }, c.title?.trim() || `Chapter ${i + 1}`)));
      for (const b of chapterBlocksOf(raw)) {
        const attrs = { 'data-n': n, 'data-from': b.rawFrom, 'data-to': b.rawTo };
        if (b.kind === 'break') {
          text.append(h('p', { class: 'lt-break', 'aria-hidden': 'true' }, '* * *'));
        } else if (b.kind === 'picture') {
          const fig = h('figure', { class: 'lt-picture' },
            h('img', { src: `${at}/pictures/${encodeURIComponent(b.pic.name)}`, alt: b.pic.caption || '', loading: 'lazy' }),
            b.pic.caption ? h('figcaption', { class: 'sf-p lt-caption', ...attrs }, renderLineInline(b.pic.caption, b.captionFrom, chap, false)) : null);
          text.append(fig);
        } else if (b.kind === 'h') {
          text.append(renderLinesInto(h('h3', { class: 'sf-p lt-h' + (b.level >= 4 ? ' lt-h-sub' : ''), ...attrs }), b.lines, chap, false));
        } else if (b.kind === 'code') {
          text.append(h('pre', { class: 'sf-p lt-codeblock', ...attrs }, h('code', null, b.code)));
        } else if (b.kind === 'table') {
          const thead = h('thead', null, h('tr', null, b.head.map((cell, ci) =>
            h('th', { ...(b.align[ci] && { style: `text-align:${b.align[ci]}` }) }, renderLineInline(cell.raw, cell.from, chap, false)))));
          const tbody = b.rows.length ? h('tbody', null, b.rows.map((row) =>
            h('tr', null, b.head.map((_, ci) => {
              const cell = row[ci] || { raw: '', from: -1 };
              return h('td', { ...(b.align[ci] && { style: `text-align:${b.align[ci]}` }) }, renderLineInline(cell.raw, cell.from, chap, false));
            })))) : null;
          text.append(h('table', { class: 'sf-p lt-table', ...attrs }, thead, tbody));
        } else if (b.kind === 'callout') {
          const headText = b.headLine.raw.trim()
            ? renderLineInline(b.headLine.raw, b.headLine.from, chap, false)
            : b.callType.slice(0, 1).toUpperCase() + b.callType.slice(1);
          const q = h('blockquote', { class: 'sf-p lt-q lt-callout', ...attrs }, h('div', { class: 'lt-callout-head' }, headText));
          if (b.lines.length) q.append(renderLinesInto(h('div', { class: 'lt-callout-body' }), b.lines, chap, false));
          text.append(q);
        } else if (b.kind === 'q') {
          text.append(renderLinesInto(h('blockquote', { class: 'sf-p lt-q', ...attrs }), b.lines, chap, true));
        } else if (b.kind === 'li') {
          const li = h('div', { class: 'sf-p lt-li' + (b.deep ? ' deep' + b.deep : ''), ...attrs },
            h('span', { class: 'ed-before' + (b.dot ? ' ed-dot' : ''), 'data-lt-skip': '1' }, b.sign));
          renderLinesInto(li, b.lines, chap, true);
          text.append(li);
        } else {
          text.append(renderLinesInto(h('p', { class: 'sf-p' + (b.ind ? ' ind' : ''), ...attrs }), b.lines, chap, true));
        }
      }
    }
    if (cited.works.length || cited.missing.length) {
      const style = cited.style || draft?.manuscript?.style || 'chicago-note-bibliography';
      text.append(h('section', { class: 'works lt-works even', 'aria-label': headingFor(style) },
        h('div', { class: 'works-head' }, h('h2', null, headingFor(style))),
        cited.works.length ? h('div', { class: 'works-list' + (/note|mla|chicago|apa|author-date/.test(style) ? '' : ' plain') },
          cited.works.map((w) => h('p', { class: 'work', 'data-id': w.id, html: wholeYear(w.html) }))) : null,
        cited.missing.length ? h('p', { class: 'works-missing' }, 'Not among your sources: ', cited.missing.map((k) => '@' + k).join(', ')) : null));
    }
    flow.append(text, margin); sheet.replaceChildren(flow);
    if (tab === 'letter' && !asking && it) for (const [x, kind] of [...remarks().map((r) => [r, 'r']), ...moments().map((m) => [m, 'm'])].sort(([a], [b]) => ns.indexOf(a.n) - ns.indexOf(b.n) || a.place.at - b.place.at)) mark(text, margin, x, kind); // in the order of the page, for whoever goes by keys
    if (tab === 'after') for (const e of entries.filter((y) => y.place && ns.includes(y.n))) mark(text, margin, { id: e.id, n: e.n, place: e.place, kind: 'works', state: 'meant' }, 'e');
    if (openNote) syncNoteSlip();
    sheet.scrollTop = keep; lay(); if (heldNote) sheet.querySelector(`[data-note-key="${CSS.escape(heldNote)}"]`)?.focus({ preventScroll: true }); else if (held) { if (knot) knotOf(held)?.focus({ preventScroll: true }); else focusOn(held); }
    requestAnimationFrame(() => { if (!dead) lay(); });
    if (needsCites) loadCitations(ns).then((ok) => { if (ok && !dead) drawSheet(); });
  }
  const paragraphAt = (text, n, where) => [...text.querySelectorAll(`.sf-p[data-n="${n}"]`)].find((p) => where >= Number(p.dataset.from) && where < Number(p.dataset.to) + 1);
  function mark(text, margin, x, kind) {
    const p = paragraphAt(text, x.n, x.place.at); if (!p) return;
    const span = Math.max(1, Number(p.dataset.to) - Number(p.dataset.from)), where = standing(p, x.place.words, (x.place.at - Number(p.dataset.from)) / span);
    if (!where) return;
    const els = kind === 'm' ? around(p, { from: where.from, to: Math.min(where.to, where.from + 1) }, () => h('span', { class: 'lt-at' })) : around(p, where, () => h('span', { class: 'lt-w', 'data-kind': x.kind, 'data-state': x.state, 'data-of': x.id, onclick: (e) => { e.stopPropagation(); press(x, kind); } }));
    const el = kind === 'r' ? remark(x) : kind === 'm' ? moment(x) : null;
    if (el) margin.append(el);
    marks.set(x.id, { els, el, what: x, kind, p });
  }
  function remark(r) {
    const on = open === r.id, settled = SETTLED[r.state];
    const mine = entries.find((e) => e.from?.letter === it.id && e.from?.remark === r.id);
    return h('article', { class: `lt-r${on ? ' is-open' : ''}`, 'data-id': r.id, 'data-kind': r.kind, 'data-state': r.state }, remarkParts(r, { open: on, press: () => show(on ? null : r.id) }),
      settled && (on || mine) ? h('p', { class: 'lt-r-state' }, mine && r.state === 'meant' ? mine.says : settled) : null,
      on ? answering?.meant === r.id ? meantLine(r) : h('p', { class: 'lt-acts' }, r.state === 'open'
        ? [act('This is meant', () => { answering = { meant: r.id }; drawSheet(); sheet.querySelector('.lt-meant')?.focus(); }), act('Set aside', () => settle(r, 'left')), r.kind === 'works' ? null : act('Done', () => settle(r, 'done')), act('Answer', () => { answering = { remark: r.id }; drawSide(); side.querySelector('.lt-answer')?.focus(); })]
        : [act('Open again', () => settle(r, 'open')), act('Answer', () => { answering = { remark: r.id }; drawSide(); side.querySelector('.lt-answer')?.focus(); })]) : null);
  }
  const press = (x, kind) => { if (kind === 'e') { spot = x.id; lay(); } else show(x.id, true); };
  const settle = (r, state, says) => send('PATCH', `/letters/${it.id}/remarks/${r.id}`, { state, ...(says && { says }) }).then(() => { answering = null; return readEntries(); }).then(() => { if (!dead) drawSheet(); }).catch(say);
  function meantLine(r) {
    const line = grows(h('textarea', { class: 'lt-meant', rows: 1, 'aria-label': 'What is meant', placeholder: 'What is meant?' }), (text) => settle(r, 'meant', text), () => { answering = null; drawSheet(); focusOn(r.id); });
    return h('div', { class: 'lt-mean' }, line, h('p', { class: 'lt-acts' }, act('Keep', () => settle(r, 'meant', line.value.trim())), act('Cancel', () => { answering = null; drawSheet(); focusOn(r.id); })));
  }
  const moment = (m) => h('article', { class: `lt-r lt-m${open === m.id ? ' is-open' : ''}`, 'data-id': m.id, 'data-felt': m.state }, h('button', { type: 'button', class: 'lt-r-says', onclick: () => show(open === m.id ? null : m.id) }, h('span', null, open === m.id ? curly(m.says) : beginning(curly(m.says)))));

  /** What stands beside the page stands at the height of its words, and makes room for its neighbours. The thread runs down at the left. */
  function lay() {
    const flow = sheet.querySelector('.lt-flow'); if (!flow || !sheet.clientWidth) return;
    const narrow = body.clientWidth < WIDE || !marks.size; body.classList.toggle('is-narrow', narrow); body.classList.toggle('is-single', body.clientWidth < 820);
    const top = flow.getBoundingClientRect().top, heightOf = (m) => m.els[0].getBoundingClientRect().top - top;
    const margin = flow.querySelector('.lt-margin'), all = [...marks.values()].filter((m) => m.el), cold = Boolean(it?.cold);
    for (const m of all) { const on = open === m.what.id; m.el.hidden = (narrow && !on) || (m.kind === 'm' && !cold && !on); if (narrow) { m.el.style.top = ''; if (m.p.nextElementSibling !== m.el) m.p.after(m.el); } else if (m.el.parentElement !== margin) margin.append(m.el); }
    if (!narrow) {
      const list = all.filter((m) => !m.el.hidden).map((m) => ({ m, want: heightOf(m), h: m.el.offsetHeight })).sort((a, b) => a.want - b.want), i = Math.max(0, list.findIndex((x) => x.m.what.id === open));
      for (let k = 0; k < list.length; k++) list[k].y = list[k].want;
      for (let k = i + 1; k < list.length; k++) list[k].y = Math.max(list[k].want, list[k - 1].y + list[k - 1].h + GAP);
      for (let k = i - 1; k >= 0; k--) list[k].y = Math.min(list[k].want, list[k + 1].y - list[k].h - GAP);
      if (list.length && list[0].y < 0) { list[0].y = 0; for (let k = 1; k < list.length; k++) list[k].y = Math.max(list[k].y, list[k - 1].y + list[k - 1].h + GAP); }
      for (const x of list) x.m.el.style.top = `${Math.round(x.y)}px`;
      const last = list.at(-1); flow.style.minHeight = last ? `${Math.ceil(last.y + last.h + 24)}px` : '';
    } else flow.style.minHeight = '';
    thread(flow, top);
    for (const m of marks.values()) {
      for (const e of m.els) e.classList.toggle('is-on', open === m.what.id || spot === m.what.id);
      if (m.kind !== 'r') continue;
      // With nothing in the margin the words themselves are what you go to by keys.
      const e = m.els[0], on = narrow && open !== m.what.id;
      if (on) { e.tabIndex = 0; e.setAttribute('role', 'button'); e.setAttribute('aria-label', `${m.what.place.words}. ${KIND[m.what.kind]}`); } else for (const a of ['tabindex', 'role', 'aria-label']) e.removeAttribute(a);
    }
    laid++;
  }
  function thread(flow, top) {
    const old = flow.querySelector('.lt-thread'), held = old?.contains(document.activeElement) && document.activeElement.dataset.id; old?.remove();
    const on = [...marks.values()].filter((m) => m.kind === 'm').map((m) => { const r = m.els[0].getBoundingClientRect(); return { m: m.what, y: r.top - top + r.height / 2 }; }).sort((a, b) => a.y - b.y);
    if (!on.length) return;
    const text = flow.querySelector('.lt-text'), from = (text.querySelector('.sf-p')?.getBoundingClientRect().top || top) - top + 6, to = text.getBoundingClientRect().bottom - top - 4, box = h('div', { class: 'lt-thread', role: 'group', 'aria-label': `How ${UNSAID.toLowerCase()} went through these pages` }), svg = shape('svg', { width: 24, height: Math.ceil(to + 4), 'aria-hidden': 'true' });
    const seg = (a, b, felt) => { if (b - a > 1) svg.append(shape('path', { class: 'lt-run', 'data-felt': felt, d: `M12 ${a.toFixed(1)}V${b.toFixed(1)}` })); };
    seg(from, on[0].y - 7, 'held');
    on.forEach((x, i) => { seg(x.y + 7, (on[i + 1]?.y ?? to + 7) - 7, x.m.state); box.append(h('button', { type: 'button', class: 'lt-knot', 'data-id': x.m.id, 'data-felt': x.m.state, 'aria-label': `${FELT[x.m.state] || x.m.state}: ${x.m.says}`, 'aria-pressed': String(open === x.m.id), style: { top: `${Math.round(x.y - 12)}px` }, onclick: () => show(open === x.m.id ? null : x.m.id) })); });
    box.prepend(svg); flow.prepend(box); if (held) knotOf(held)?.focus({ preventScroll: true });
  }
  const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
  function bring(m) { const r = m.els[0].getBoundingClientRect(), s = sheet.getBoundingClientRect(); if (body.classList.contains('is-single')) { m.els[0].scrollIntoView({ block: 'center', behavior: calm() ? 'auto' : 'smooth' }); return; } if (r.top < s.top + 60 || r.bottom > s.bottom - 120) sheet.scrollBy({ top: r.top - s.top - s.height * 0.32, behavior: calm() ? 'auto' : 'smooth' }); }
  const knotOf = (x) => sheet.querySelector(`.lt-knot[data-id="${CSS.escape(x)}"]`);
  /** To what is said, or where it is put away, to what opens it again. */
  const focusOn = (x) => { const m = marks.get(x); if (m) (m.el && !m.el.hidden ? m.el.querySelector('button') : m.kind === 'm' ? knotOf(x) : m.els[0])?.focus({ preventScroll: true }); };
  function show(x, far = false) { const was = open; open = x; if (answering?.meant && answering.meant !== x) answering = null; redraw(was); redraw(x); lay(); const m = marks.get(x); if (m) { bring(m); if (!far || !m.el?.contains(document.activeElement)) focusOn(x); } else if (was) focusOn(was); }
  function redraw(x) { const m = marks.get(x); if (!m?.el) return; const el = m.kind === 'r' ? remark(m.what) : moment(m.what); m.el.replaceWith(el); m.el = el; }

  // ---------- the letter ----------

  /** A quotation in the letter leads to its words on the page, when they still stand there. */
  function find(quote) {
    for (const p of sheet.querySelectorAll('.lt-text .sf-p')) {
      if (!standing(p, quote)) continue;
      return () => { for (const e of sheet.querySelectorAll('.lt-here')) e.replaceWith(...e.childNodes); p.normalize(); const where = standing(p, quote), els = where ? around(p, where, () => h('span', { class: 'lt-here' })) : []; if (els.length) bring({ els }); lay(); };
    }
    return null;
  }
  const tabs = () => h('nav', { class: 'lt-tabs', 'aria-label': 'Letters' },
    h('a', { href: it ? `#studio/${id}/letters/${it.id}` : `#studio/${id}/letters`, 'aria-current': tab === 'letter' ? 'page' : null, onclick: (e) => { e.preventDefault(); turn('letter'); } }, 'Letter'),
    h('a', { href: `#studio/${id}/letters/after`, 'aria-current': tab === 'after' ? 'page' : null, onclick: (e) => { e.preventDefault(); turn('after'); } }, 'What it is after'));
  function turn(to) { if (tab === to && !asking) return; tab = to; asking = to === 'letter' && !it ? begun() : null; open = null; answering = null; ctx.push?.(to === 'after' ? `#studio/${id}/letters/after` : `#studio/${id}/letters${it ? `/${it.id}` : ''}`); sheet.scrollTop = 0; drawAll(); }

  function drawSide() {
    if (dead) return; behind = false;
    const on = document.activeElement, cls = side.contains(on) && on.className, at2 = on?.selectionStart, keep = side.scrollTop;
    side.dataset.agent = agentNow();
    side.replaceChildren(tabs(), ...(asking ? askPart() : tab === 'after' ? afterPart() : letterPart()), problem ? h('p', { class: 'lt-problem', role: 'alert' }, problem) : '');
    side.scrollTop = keep;
    if (cls) { const again = side.querySelector(`textarea.${cls.split(' ')[0]}`); if (again) { again.focus({ preventScroll: true }); if (at2 != null) again.setSelectionRange(at2, at2); } }
  }
  function letterPart() {
    const name = who(), about = aboutOf(it, chapters()), busy = it.state === 'running', out = [];
    out.push(h('p', { class: 'lt-who' }, busy ? `${name} · ${about}` : `${name} read ${about} · ${whenOf(it.ended || it.date)}`));
    if (it.ask) out.push(h('p', { class: 'lt-you' }, it.ask));
    if (busy) out.push(h('p', { class: 'lt-doing', role: 'status' }, doing(it, name)), h('p', { class: 'lt-acts' }, act('Stop', () => send('POST', `/letters/${it.id}/stop`).catch(say))));
    else if (it.state === 'stopped') out.push(h('p', { class: 'lt-stopped' }, it.problem || 'It was stopped.'), h('p', { class: 'lt-acts' }, act('Go on', () => send('POST', `/letters/${it.id}/go-on`).catch(say))));
    else if (it.cold) out.push(h('div', { class: 'lt-letter' }, [['What happens', it.account?.going_on], ['Who', it.account?.who], ['What it is about', it.account?.about], ['What stays', it.account?.stays]].filter((x) => x[1]).flatMap(([name2, t]) => [h('h3', null, name2), h('p', null, curly(t))])));
    else {
      out.push(h('div', { class: 'lt-letter' }, drawn(it.letter, find)));
      const gone = (it.reading?.remarks || []).filter((r) => !r.there && r.state === 'open');
      if (gone.length) out.push(h('div', { class: 'lt-gone' }, gone.map((r) => h('p', null, h('s', null, `“${r.place.words}”`), ' ', beginning(curly(r.says))))));
      out.push(talkPart(name));
    }
    if (!busy) out.push(h('p', { class: 'lt-ways' }, act('Have it read again', () => ask())));
    const others = letters.filter((l) => l.id !== it.id);
    if (others.length) out.push(h('ol', { class: 'lt-others', 'aria-label': 'Other letters' }, others.map((l) => h('li', null, h('a', { href: `#studio/${id}/letters/${l.id}` }, h('b', { 'data-agent': l.cold ? 'stranger' : l.agent }, nameOf(l, agents)), ` ${aboutOf(l, chapters())}`, h('time', { datetime: l.date }, whenOf(l.ended || l.date)))))));
    return out;
  }
  function talkPart(name) {
    const quoted = (t) => { const r = t.remark && it.reading.remarks.find((x) => x.id === t.remark); return r ? h('button', { type: 'button', class: 'lt-of', onclick: () => show(r.id) }, `“${r.place.words.length > 90 ? r.place.words.slice(0, r.place.words.lastIndexOf(' ', 84)) + '…' : r.place.words}”`) : null; };
    const turns = (it.talk || []).map((t, i, all) => (t.by === 'you' ? h('div', { class: 'lt-t is-yours' }, quoted(t), paragraphs(t.text).map((p) => h('p', null, p)))
      : h('div', { class: 'lt-t', 'data-agent': t.by }, t.by !== it.agent ? h('p', { class: 'lt-who' }, shortName(agents, t.by)) : null, t.state === 'running' ? h('p', { class: 'lt-doing', role: 'status' }, `${shortName(agents, t.by)} is thinking.`) : t.state === 'stopped' ? h('p', { class: 'lt-stopped' }, t.problem || 'It was stopped.') : drawn(t.text, find), t.meant && i === all.length - 1 && !entries.some((e) => e.says === t.meant) ? h('p', { class: 'lt-hears' }, t.meant, ' ', act('Keep this', () => ctx.api('POST', `${at}/poetics`, { says: t.meant, ...(it.about.chapters.length === 1 && { n: it.about.chapters[0] }) }).then(readEntries).then(() => drawSide()).catch(say))) : null)));
    const running = (it.talk || []).some((t) => t.state === 'running'), of = answering?.remark && it.reading.remarks.find((r) => r.id === answering.remark);
    const line = grows(h('textarea', { class: 'lt-answer', rows: 1, 'aria-label': `Answer ${name}`, placeholder: `Answer ${name}`, oninput: (e) => { unsent = e.target.value; } }), (text) => { if (running || !text) return; const remark = of?.id; unsent = ''; answering = null; send('POST', `/letters/${it.id}/say`, { text, ...(remark && { remark }) }).catch((e) => { unsent = text; say(e); }); });
    line.value = unsent;
    return h('div', { class: 'lt-talk' }, turns, running ? h('p', { class: 'lt-acts' }, act('Stop', () => send('POST', `/letters/${it.id}/stop`).catch(say))) : h('div', { class: 'lt-write' }, of ? h('p', { class: 'lt-of' }, `“${of.place.words}”`, h('button', { type: 'button', class: 'lt-x', 'aria-label': 'Answer the whole letter', onclick: () => { answering = null; drawSide(); side.querySelector('.lt-answer')?.focus(); } }, '×')) : null, line));
  }
  /** A line that grows as you write. Enter is done, Shift and Enter a new line, Esc leaves it. */
  function grows(t, done, away = null) {
    t.addEventListener('input', () => lay());
    t.addEventListener('keydown', (e) => { if (e.isComposing) return; if (e.key === 'Enter' && !e.shiftKey && !e.ctrlKey && !e.altKey) { e.preventDefault(); done(t.value.trim()); } else if (e.key === 'Escape' && away) { e.preventDefault(); e.stopPropagation(); away(); } });
    return t;
  }

  // ---------- asking ----------

  const begun = (n = Number(route.query?.get?.('ask')) || nowN()) => ({ agent: ctx.store.get('letters.agent', null), cold: false, chapters: n && byN(n) ? [n] : written().slice(0, 1).map((c) => Number(c.n)), ask: '' });
  async function ask() { asking = begun(it?.about.chapters.length === 1 ? it.about.chapters[0] : undefined); open = null; problem = ''; drawAll(); await plan(); side.querySelector('.lt-begin')?.focus({ preventScroll: true }); }
  async function plan() {
    if (!here) here = await agents.here().catch(() => agents.ids);
    if (dead || !asking) return;
    if (!here.includes(asking.agent)) asking.agent = here[0] || null;
    asking.plan = asking.agent && asking.chapters.length ? await ctx.api('POST', `${at}/letters/plan`, { agent: asking.agent, about: { chapters: asking.chapters }, cold: asking.cold }).catch((e) => ({ no: e.message })) : null;
    if (!dead && asking) drawSide();
  }
  function askPart() {
    if (!written().length) return [h('p', { class: 'lt-doing' }, 'There are no words here yet.')];
    if (here && !here.length) return [h('p', { class: 'lt-doing' }, 'No agent is set up.'), h('p', { class: 'lt-ways' }, act('Settings', () => ctx.go('#settings/agents')))];
    const pick = (label, items, name) => { const b = pressed('lt-pick', () => openMenu(b, items, { within: root, label: name }), { 'aria-haspopup': 'menu', 'aria-label': `${name}: ${label}` }, label); return b; }, set = (x) => { Object.assign(asking, x, { plan: null }); drawAll(); plan(); };
    const all = written().map((c) => Number(c.n)), mine = asking.chapters, last = mine.at(-1), upTo = all.slice(0, all.indexOf(last) + 1), named = (ns) => aboutOf({ about: { chapters: ns } }, chapters()), same = (a) => a.join() === mine.join();
    const which = [...all.map((n) => ({ label: named([n]).slice(1, -1), on: same([n]), act: () => set({ chapters: [n] }) })), ...(upTo.length > 1 ? [null, { label: `Everything up to ${named([last])}`, on: same(upTo), act: () => set({ chapters: upTo }) }] : []), ...(all.length > 1 && upTo.length !== all.length ? [{ label: 'The whole draft', on: same(all), act: () => set({ chapters: all }) }] : [])];
    const name = shortName(agents, asking.agent || here?.[0]), no = asking.plan?.no || (asking.plan?.tooLong ? 'That is too much for one letter.' : '');
    const line = grows(h('textarea', { class: 'lt-question', rows: 1, 'aria-label': 'Anything you want to ask', placeholder: 'Anything you want to ask?', oninput: (e) => { asking.ask = e.target.value; } }), () => start()); line.value = asking.ask;
    return [h('p', { class: 'lt-sentence' }, pick(name, (here || []).map((a) => ({ label: shortName(agents, a), on: a === asking.agent, act: () => { ctx.store.set('letters.agent', a); set({ agent: a }); } })), 'Who reads'), ' reads ', pick(mine.length > 1 && !same(all) ? `everything up to ${named([last])}` : same(all) && all.length > 1 ? 'the whole draft' : named(mine), which, 'What is read'), ', as ', pick(asking.cold ? 'a stranger' : 'an editor', [{ label: 'an editor', on: !asking.cold, act: () => set({ cold: false }) }, { label: 'a stranger, who is told nothing', on: asking.cold, act: () => set({ cold: true }) }], 'In what part'), '.'),
      asking.cold ? null : line, no ? h('p', { class: 'lt-problem' }, no) : null,
      h('p', { class: 'lt-ways' }, h('button', { type: 'button', class: 'lt-begin sf-write primary', disabled: no || !asking.agent ? true : null, onclick: start }, 'Have it read'), it ? act('Not now', () => { asking = null; drawAll(); }) : null)].filter(Boolean);
  }
  let starting = false;
  async function start() {
    if (starting || !asking?.agent || asking.plan?.no || asking.plan?.tooLong) return; starting = true;
    try { await ctx.pending?.(); const { agent, cold, chapters: ns, ask: said } = asking, got = await ctx.api('POST', `${at}/letters`, { agent, cold, about: { chapters: ns }, ...(said.trim() && !cold && { ask: said.trim() }) }); if (dead) return; asking = null; it = got.letter; letters = await get(`${at}/letters`).then((r) => r.letters); ctx.replace?.(`#studio/${id}/letters/${it.id}`); drawAll(); watch(); } catch (e) { if (!dead) say(e); } finally { starting = false; }
  }

  // ---------- what the book is after ----------

  const readEntries = () => get(`${at}/poetics`).then((r) => { entries = r.entries || []; });
  function afterPart() {
    const change = (fn) => fn.then(readEntries).then(() => { if (!dead) { drawSheet(); drawSide(); } }).catch(say);
    const row = (e) => { const t = grows(h('textarea', { class: 'lt-says', rows: 1, 'aria-label': 'What it is after', 'data-id': e.id }), () => t.blur(), () => { t.value = e.says; t.blur(); }); t.value = e.says; t.addEventListener('blur', () => { const v = t.value.trim(); if (v === e.says) { if (behind) setTimeout(() => { if (!dead && behind) drawSide(); }); return; } change(v ? ctx.api('PATCH', `${at}/poetics/${e.id}`, { says: v }) : ctx.api('DELETE', `${at}/poetics/${e.id}`)); });
      return h('li', { class: 'lt-e', 'data-kind': e.kind }, t, e.n && byN(e.n) ? h('button', { type: 'button', class: 'lt-of', onclick: () => { spot = e.place ? e.id : null; if (shown !== e.n) { shown = e.n; sheet.scrollTop = 0; drawSheet(); } const m = marks.get(e.id); if (m) bring(m); lay(); } }, e.place ? `“${e.place.words.length > 70 ? e.place.words.slice(0, e.place.words.lastIndexOf(' ', 66)) + '…' : e.place.words}”` : named(e.n)) : null, h('button', { type: 'button', class: 'lt-x', 'aria-label': 'Take it out', onclick: () => change(ctx.api('DELETE', `${at}/poetics/${e.id}`)) }, '×')); };
    const named = (n) => aboutOf({ about: { chapters: [n] } }, chapters()).slice(1, -1);
    // Said once, whether you press Enter or go somewhere else; kept in the line when it could not be written down.
    const add = () => { const v = fresh.value.trim(); if (!v) { if (behind) setTimeout(() => { if (!dead && behind) drawSide(); }); return; } fresh.value = toCome = ''; change(ctx.api('POST', `${at}/poetics`, { says: v }).catch((e) => { toCome = v; throw e; })); };
    const fresh = grows(h('textarea', { class: 'lt-says is-new', rows: 1, 'aria-label': 'Something the book is after', placeholder: entries.length ? 'What else?' : 'What is it after?', oninput: (e) => { toCome = e.target.value; } }), add); fresh.value = toCome; fresh.addEventListener('blur', add);
    const read = it?.reading && it.state === 'done' ? [it.reading.bet, ...it.reading.laws.map((l) => l.law)].filter((s) => s && !entries.some((e) => e.says === s)) : [];
    return [h('ul', { class: 'lt-after' }, entries.map(row), h('li', { class: 'lt-e' }, fresh)),
      read.length ? h('div', { class: 'lt-takes', 'data-agent': it.agent }, h('p', { class: 'lt-who' }, `${who()} takes it to be this`), h('ul', null, read.map((s) => h('li', null, h('p', null, curly(s)), act('So it is', () => change(ctx.api('POST', `${at}/poetics`, { says: s, ...(it.about.chapters.length === 1 && { n: it.about.chapters[0] }) }))))))) : null].filter(Boolean);
  }

  // ---------- together ----------

  function drawHead() {
    const write = () => { const n = asking?.chapters[0] || it?.about.chapters[0] || nowN(), m = open && marks.get(open), c = n && byN(n); if (m && byN(m.what.n)) { ctx.store.set('place.' + id, placeIn(byN(m.what.n), m.what.place.at)); ctx.go(`#studio/${id}/${nn(m.what.n)}`); } else if (c) ctx.go(`#studio/${id}/${nn(n)}`); else ctx.go(`#studio/${id}`); };
    head.replaceChildren(h('h1', { class: 'sf-title' }, h('a', { href: `#studio/${id}/home` }, draft?.manuscript?.title || UNTITLED)), h('button', { type: 'button', class: 'sf-write primary', onclick: write }, 'Write'));
  }
  function drawAll() { if (dead || !draft) return; drawHead(); drawSheet(); drawSide(); }
  const moving = () => it && (it.state === 'running' || (it.talk || []).some((t) => t.state === 'running'));
  function watch() { clearTimeout(timer); if (!dead && moving()) timer = setTimeout(follow, 4000); }
  async function follow() {
    clearTimeout(timer); if (dead || !draft) return;
    try {
      const all = () => JSON.stringify([it, letters, entries], (k, v) => (k === 'seen' ? undefined : v)), was = all(), [list, one] = await Promise.all([get(`${at}/letters`), it ? get(`${at}/letters/${it.id}`) : null, readEntries()]);
      if (dead) return; letters = list.letters || []; if (one?.letter && one.letter.id === it?.id) it = one.letter;
      if (all() !== was) { const at2 = document.activeElement, mine = (s) => root.contains(at2) && at2.matches(s); if (mine('.lt-says')) { behind = true; drawSheet(); } else if (mine('.lt-meant')) drawSide(); else drawAll(); seen(); }
    } catch (e) { if (e?.status === 404 && it) { it = null; asking = begun(); drawAll(); plan(); } }
    watch();
  }
  const seen = () => { if (it?.state === 'done' && it.seen === false) { it.seen = true; ctx.api('POST', `${at}/letters/${it.id}/seen`).catch(() => {}); } };
  async function load() {
    await ctx.pending?.(); if (dead) return;
    const [d, l] = await Promise.all([get(`${at}/draft`), get(`${at}/letters`), readEntries()]); if (dead) return;
    draft = d; letters = l.letters || [];
    const wanted = /^l-/.test(rest) ? rest : letters[0]?.id;
    if (wanted) it = await get(`${at}/letters/${wanted}`).then((r) => r.letter).catch(() => null);
    if (dead) return;
    if (tab === 'letter' && (!it || route.query?.has?.('ask'))) asking = begun();
    await loadCitations();
    if (dead) return;
    drawAll(); seen(); watch(); if (asking) plan();
    // From beside your words, where you write, to the answer you want to give it.
    if (it?.state === 'done' && it.reading?.remarks.some((r) => r.id === spoken)) { answering = { remark: spoken }; if (marks.has(spoken)) show(spoken, true); drawSide(); side.querySelector('.lt-answer')?.focus({ preventScroll: true }); side.querySelector('.lt-answer')?.scrollIntoView({ block: 'nearest' }); }
    document.fonts?.ready?.then?.(() => { if (!dead) lay(); });
  }

  const onKey = (e) => {
    if (dead || e.defaultPrevented || ctx.over?.(e) || e.target.closest?.('textarea, input, .menu-list, #hand, #finder, .dlg')) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === 'Escape' && openNote) { e.preventDefault(); e.stopImmediatePropagation(); const was = openNote; openNote = null; syncNoteSlip(); sheet.querySelector(`[data-note-key="${CSS.escape(was)}"]`)?.focus({ preventScroll: true }); return; }
    if (e.key === 'Escape' && open) { e.preventDefault(); e.stopImmediatePropagation(); show(null); return; }
    const word = e.target.closest?.('.lt-w[role="button"]'); if (word && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); show(word.dataset.of); return; }
    const inMargin = word || e.target.closest?.('.lt-r, .lt-knot'); if (!inMargin || (e.key !== 'ArrowDown' && e.key !== 'ArrowUp')) return;
    const from = inMargin.dataset.of || inMargin.dataset.id;
    const list = [...marks.values()].filter((m) => m.el && (it?.cold || m.kind === marks.get(from)?.kind)).sort((a, b) => (a.els[0].compareDocumentPosition(b.els[0]) & 4 ? -1 : 1)), i = list.findIndex((m) => m.what.id === from), to = list[Math.max(0, Math.min(list.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)))];
    if (to) { e.preventDefault(); show(to.what.id); }
  };
  document.addEventListener('keydown', onKey, true);
  const ro = new ResizeObserver(() => { if (!dead && draft) lay(); }); ro.observe(body);
  const ready = load().catch((e) => { if (!reads.signal.aborted && !dead) root.replaceChildren(h('p', { class: 'desk-gone' }, e?.status === 404 ? 'This work is not in the archive.' : 'The letters could not be opened.')); });
  return {
    home: true, letters: true, id, ready,
    again() { drawAll(); },
    follow() { get(`${at}/draft`).then(async (d) => { if (!dead && d) { draft = d; await loadCitations(); if (!dead) { follow(); drawAll(); } } }).catch(() => {}); },
    followLetters() { follow(); }, followProjects() {}, followNotes() {},
    focus() { (asking ? side.querySelector('.lt-begin') : root)?.focus({ preventScroll: true }); },
    save: () => null, leave() {},
    destroy() { dead = true; reads.abort(); clearTimeout(timer); ro.disconnect(); document.removeEventListener('keydown', onKey, true); root.remove(); return null; },
  };
}
