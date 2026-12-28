// What another program puts on the clipboard, as Markdown: Word, LibreOffice, Google Docs, a page on the web. Italics,
// bold, underline, highlight, headings, quotations, lists, tables and footnotes stay what they are, and paragraphs stay paragraphs.
// Nothing in it is run, shown or fetched: it is only read.
const SKIP = /^(STYLE|SCRIPT|HEAD|TITLE|META|LINK|NOSCRIPT|TEMPLATE|SVG|IMG|PICTURE|VIDEO|AUDIO|IFRAME|OBJECT|BUTTON|INPUT|SELECT|TEXTAREA|CANVAS|XML)$/i;
const BLOCK = /^(P|DIV|SECTION|ARTICLE|MAIN|HEADER|FOOTER|ASIDE|NAV|FIGURE|FIGCAPTION|ADDRESS|PRE|DL|DT|DD|FORM|FIELDSET|DETAILS|SUMMARY|CENTER|TBODY|THEAD|TFOOT|TR|TD|TH|CAPTION|BODY)$/;
const BREAK = /^(\*\s?\*\s?\*|#)$/, MARKDOWN = /^#{1,6} \S|<!--|\[(?:[^[\]\n]*\s)?-?@[^\s[\]]|\[\^[^\]\s]+\]|\[\[[^\]\n]+\]\]|(?<![*\\\p{L}\p{N}])\*{1,3}[^\s*][^*\n]*\*|==[^\s=][^=\n]*==|~~[^\s~][^~\n]*~~|<(?:u|mark|i|b|em|strong|s)>|^\s*```/gmu;
// The plain text is Markdown when signs stand in it that nobody sees in the other: a star that is seen there is a star.
const flat = (t) => t.replace(/\s+/g, ' '), signed = (plain, body) => { let seen = null; for (const [m] of plain.matchAll(MARKDOWN)) if (!(seen ??= flat(body.textContent)).includes(flat(m))) return true; return false; };
// What other programs put between two scenes. In a manuscript it is three stars, however the page then prints it.
const SCENE = /^(⁂|❦|\*(\s*\*){2,}|~(\s*~){2,}|•(\s*•){2,}|#(\s*#){2,}|-{3,})$/;
const style = (el, name) => el.style?.getPropertyValue(name) || '', raw = (el) => el.getAttribute('style') || '';
const px = (v) => { const m = /^(-?[\d.]+)(pt|px|in|cm|mm|em|rem)?/.exec(v); return m ? m[1] * ({ pt: 4 / 3, in: 96, cm: 37.8, mm: 3.78, em: 16, rem: 16 }[m[2]] || 1) : 0; };
const NAMED_HL = /^(?:yellow|lime|aqua|cyan|fuchsia|magenta|pink|gold|khaki|wheat|bisque|lavender|plum|violet|salmon|coral|orange|moccasin|peachpuff|lemonchiffon|lightyellow|palegoldenrod|palegreen|paleturquoise|lightblue|lightpink|lightcyan|lightgreen|mistyrose|honeydew|papayawhip|cornsilk|beige|navajowhite|thistle|powderblue|skyblue|aquamarine|chartreuse|springgreen|turquoise|hotpink|deeppink|greenyellow|lawngreen|mediumspringgreen|lightsalmon|lightcoral|sandybrown|goldenrod|tan|silver|darkgray|darkgrey|lightgrey|lightgray)$/i;
function isHighlightColor(v) {
  if (!v) return false;
  const s = v.trim().toLowerCase().replace(/\s*!important$/, '');
  if (!s || /^(?:transparent|none|inherit|initial|unset|revert|auto|window|windowtext|canvas|canvastext|currentcolor|white|black)$/.test(s)) return false;
  if (NAMED_HL.test(s)) return true;
  let r, g, b, a = 1, m = /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/.exec(s);
  if (m) {
    const h = m[1];
    if (h.length <= 4) { r = parseInt(h[0] + h[0], 16); g = parseInt(h[1] + h[1], 16); b = parseInt(h[2] + h[2], 16); if (h.length === 4) a = parseInt(h[3] + h[3], 16) / 255; }
    else { r = parseInt(h.slice(0, 2), 16); g = parseInt(h.slice(2, 4), 16); b = parseInt(h.slice(4, 6), 16); if (h.length === 8) a = parseInt(h.slice(6, 8), 16) / 255; }
  } else if ((m = /^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/.exec(s))) {
    r = +m[1]; g = +m[2]; b = +m[3]; if (m[4]) a = m[4].endsWith('%') ? parseFloat(m[4]) / 100 : +m[4];
  } else return false;
  return a > 0.02 && Math.max(r, g, b) - Math.min(r, g, b) >= 18;
}
// Word says how a style of your own looks at the head of what it copies, not where it is used: class -> what it says of slant,
// weight, decoration, highlight and room at the left. Word's own styles for paragraphs say nothing here: that a title is bold is how Word sets one.
const STYLE_PROPS = ['font-style', 'font-weight', 'text-decoration', 'text-decoration-line', 'background-color', 'background', 'font-variant', 'font-variant-caps', 'margin-left'];
function sheet(doc) {
  const by = new Map(); if (typeof CSSStyleSheet !== 'function') return by;
  for (const el of doc.querySelectorAll('style')) {
    const css = new CSSStyleSheet(); try { css.replaceSync(el.textContent); } catch { continue; }
    for (const { selectorText, style: s } of css.cssRules) for (const one of (selectorText || '').split(',')) {
      const m = /^\s*([a-z][\w]*)?\.([\w-]+)\s*$/i.exec(one), said = m && STYLE_PROPS.filter((n) => s.getPropertyValue(n)); if (!said?.length || (/^Mso/.test(m[2]) && !/^span$/i.test(m[1] || ''))) continue;
      for (const n of said) { if (!by.has(m[2])) by.set(m[2], []); by.get(m[2]).push([m[1]?.toUpperCase(), n, s.getPropertyValue(n)]); }
    }
  }
  return by;
}

// ---- the letters of a paragraph: runs of { t, em, strong, u, mark, strike, sc }, a line break being "\n" ----
const FLAGS = ['em', 'strong', 'u', 'mark', 'strike', 'sc'];
const sameFlags = (a, b) => FLAGS.every((k) => Boolean(a[k]) === Boolean(b[k]));
const literal = (t) => t.replace(/\*(?=\S)|(?<=\S)\*/g, '\\*').replace(/(?<![\p{L}\p{N}_])_(?=\S)/gu, '\\_').replace(/==(?=\S)|(?<=\S)==/g, '\\==').replace(/~~(?=\S)|(?<=\S)~~/g, '\\~~').replace(/<!--/g, '\\<!--').replace(/\[(?=\^[^\]\s]+\])/g, '\\[');
const WRAPS = [['mark', '==', '=='], ['u', '<u>', '</u>'], ['strike', '~~', '~~'], ['sc', '<span class="smallcaps">', '</span>']];
function emitRuns(runs, layer = 0) {
  if (layer >= WRAPS.length) {
    let out = '';
    for (const { t, em, strong, sign } of runs) {
      if (sign) { out += t; continue; }
      const s = '*'.repeat((em ? 1 : 0) + (strong ? 2 : 0));
      if (!s) { out += literal(t); continue; }
      const [, a, b, c] = /^(\s*)([\s\S]*?)(\s*)$/.exec(t);
      out += b ? a + s + literal(b) + s + c : t;
    }
    return out;
  }
  const [flag, open, close] = WRAPS[layer];
  let out = '', i = 0;
  while (i < runs.length) {
    if (!runs[i][flag] || runs[i].sign) {
      let j = i + 1; while (j < runs.length && (!runs[j][flag] || runs[j].sign)) j++;
      out += emitRuns(runs.slice(i, j), layer + 1); i = j; continue;
    }
    let j = i + 1; while (j < runs.length && runs[j][flag] && !runs[j].sign) j++;
    const inner = emitRuns(runs.slice(i, j), layer + 1), [, a, b, c] = /^(\s*)([\s\S]*?)(\s*)$/.exec(inner);
    out += b ? a + open + b + close + c : inner;
    i = j;
  }
  return out;
}
function written(runs, heading) {
  const l = []; for (const [k, r] of runs.entries()) {
    const x = heading ? { ...r, strong: false } : { ...r };
    if (!x.t.trim() && !x.sign) { let j = k + 1; while (runs[j] && !runs[j].sign && !runs[j].t.trim()) j++; const a = l.at(-1), b = runs[j]; for (const f of FLAGS) x[f] = (f === 'strong' && heading) ? false : !!(a?.[f] && b?.[f]); }
    const last = l.at(-1); if (last && sameFlags(last, x) && !last.sign && !x.sign) last.t += x.t; else l.push(x);
  }
  for (let i = 1; i < l.length; i++) { const a = l[i - 1], b = l[i]; if ((a.em || a.strong) && (b.em || b.strong) && /\S$/.test(a.t) && /^\S/.test(b.t)) { const em = a.em && b.em, strong = a.strong && b.strong; if (em || strong) { Object.assign(a, { em, strong }); Object.assign(b, { em, strong }); } else Object.assign(a.em ? b : a, { em, strong }); } }   // two kinds that touch keep what they share, or the italics
  const same = []; for (const x of l) { const last = same.at(-1); if (last && sameFlags(last, x) && !last.sign && !x.sign) last.t += x.t; else same.push(x); }
  const lines = [[]];
  for (const r of same) {
    if (r.sign) { lines.at(-1).push(r); continue; }
    r.t.split('\n').forEach((part, idx) => { if (idx) lines.push([]); if (part) lines.at(-1).push({ ...r, t: part }); });
  }
  return lines.map((row) => emitRuns(row)).join('\n').replace(/[ \t]*\n[ \t]*/g, '\n').replace(/ {2,}/g, ' ').trim();
}

// html, and the same as plain text -> Markdown; or null when the plain text says as much. links: whether links are kept.
export function markdownOf(html, plain = '', { links = false } = {}) {
  if (!html) return null;
  const doc = new DOMParser().parseFromString(html, 'text/html'), { body } = doc, first = body.querySelector('div, pre, p, span'); if (first && /^pre$/.test(style(first, 'white-space')) && /mono|consol|courier|menlo/i.test(style(first, 'font-family'))) return null;   // out of a program for code
  if (signed(plain, body) || (first?.nodeName === 'PRE' && flat(first.textContent).trim() === flat(body.textContent).trim())) return null;   // it is Markdown already, or lines and nothing else
  const styles = sheet(doc), look = (el, name) => style(el, name) || (styles.size && [...el.classList].flatMap((c) => styles.get(c) || []).findLast(([tag, n]) => n === name && (!tag || tag === el.nodeName))?.[2]) || '', left = (el) => px(look(el, 'margin-left') || style(el, 'margin-inline-start'));
  const gone = new Set(), notes = [], numbers = new Map(), hash = (a) => { const m = /#(.+)$/.exec(a.getAttribute('href') || ''); try { return m && decodeURIComponent(m[1]); } catch { return null; } };
  const named = new Map(); for (const el of body.querySelectorAll('[id], a[name]')) for (const n of [el.id, el.getAttribute('name')]) if (n && !named.has(n)) named.set(n, el);
  const SIGN = /^\s*[[(]?\s*(\d{1,4}|[a-z]|[ivxl]+|[*†‡§¶]+)\s*[\])]?\s*$/i, follows = (a, b) => !!(a.compareDocumentPosition(b) & 4) && !a.contains(b), PLACE = 'p, li, td, th, dd, blockquote, h1, h2, h3, h4, h5, h6';
  // A footnote is a small number that leads to a place further down, from which something leads back up to it.
  for (const a of body.querySelectorAll('a[href*="#"]')) {
    const to = named.get(hash(a)); if (!to || !follows(a, to) || !SIGN.test(a.textContent)) continue;
    const home = to.closest('[style*="mso-element:footnote"], [style*="mso-element:endnote"], [id^="sdfootnote"]:not(a), [id^="sdendnote"]:not(a), li') || to.closest('p, dd, div') || to; if (home === body || home.contains(a)) continue;
    if (home.querySelector('h1, h2, h3, h4, h5, h6')) continue; if (a.closest('del[datetime]')) { gone.add(home); continue; } let n = notes.find((x) => x.home === home); const near = a.closest(PLACE), back = [...home.querySelectorAll('a[href*="#"]')].filter((x) => { const up = named.get(hash(x)); return up && !follows(x, up) && !home.contains(up) && (n || up.contains(a) || a.contains(up) || (near && up.closest(PLACE) === near)); }); if (!back.length) continue;
    if (!n) { notes.push(n = { home }); gone.add(home); for (const x of back) gone.add(x); } numbers.set(a, notes.indexOf(n) + 1);
  }

  // What somebody said beside the text in Word is a note beside it here, with the name of who said it, and no part of the text.
  const remarks = new Map(); for (const a of body.querySelectorAll('a.msocomanchor')) {
    const to = named.get(hash(a))?.closest('[style*="mso-element:comment"]'); if (!to || to.contains(a)) continue;
    const who = /mso-comment-author:\s*(?:"([^"]*)"|([^;"]+))/.exec([...to.querySelectorAll('[style*="mso-comment-author"]')].map(raw)[0] || ''), text = [...to.querySelectorAll('p')].map((p) => { const c = p.cloneNode(true); for (const x of c.querySelectorAll('.MsoCommentReference, .msocomoff')) x.remove(); return flat(c.textContent).trim(); }).filter(Boolean).join(' ');
    remarks.set(a, text ? `<!-- ${[(who?.[1] || who?.[2] || '').trim(), text].filter(Boolean).join(': ').replace(/-->/g, '-- >').replace(/^ax-/, 'ax -')} -->` : '');
  }

  const PLAIN = { em: false, strong: false, u: false, mark: false, strike: false, sc: false };
  let blocks = [], runs = [], rich = notes.length > 0 || remarks.size > 0; const airy = [...body.querySelectorAll('div')].some((d) => d.childNodes.length === 1 && d.firstChild.nodeName === 'BR'), edge = [...body.querySelectorAll('p')].filter((p) => p.textContent.trim() && !p.closest('[style*="mso-element"]') && ![...gone].some((x) => x.contains(p))).map((p) => Math.max(0, left(p))), least = edge.length > 1 ? Math.min(...edge) : Infinity;
  let item = null; const flush = (kind, tight) => { const now = runs; runs = []; if (!now.some((r) => r.t.trim())) { if (blocks.length && now.some((r) => r.t.includes('\n'))) blocks.at(-1).shut = true; return; } const parts = [[]]; for (const r of now) r.t.split(/\n[ \t]*\n\s*/).forEach((t, i) => { if (i) parts.push([]); if (t) parts.at(-1).push({ ...r, t }); }); for (const p of parts) { const text = written(p, kind[0] === 'h'); if (!text) continue; if (kind[0] !== 'l' || !item) blocks.push({ kind, text, tight }); else if (!item.b) blocks.push(item.b = { kind, text }); else if (item.b === blocks.at(-1)) item.b.text += ' ' + text; else blocks.push({ kind: kind.replace(/(\d+\.|-) $/, '  '), text }); } };   // an item has one sign, however many paragraphs it has
  function walk(node, c) {
    for (const el of node.childNodes) {
      if (el.nodeType === 3) { const t = c.pre ? el.data.replace(/\r\n?/g, '\n').replace(/[ \t]+/g, ' ') : el.data.replace(/[ \t\r\n]+/g, ' '); runs.push({ t, em: c.em, strong: c.strong, u: c.u, mark: c.mark, strike: c.strike, sc: c.sc }); if ((c.em || c.strong || c.u || c.mark || c.strike || c.sc) && t.trim()) rich = true; continue; }
      if (el.nodeType !== 1 || gone.has(el) || SKIP.test(el.nodeName)) continue; const tag = el.nodeName, css = raw(el);
      if (/display:\s*none|mso-hide:\s*all|mso-list:\s*ignore|mso-element:\s*((foot|end)note-(separator|continuation)|comment-list)/i.test(css) || el.hidden) continue;
      if (tag === 'DEL' && el.hasAttribute('datetime')) { rich = true; continue; }   // taken out in Word, and still shown there
      if (remarks.has(el) || /\bMsoCommentReference\b/.test(el.className)) { const a = [el, ...el.querySelectorAll('a')].find((x) => remarks.has(x)); if (a) { if (remarks.get(a)) runs.push({ t: remarks.get(a), ...PLAIN, sign: true }); continue; } }
      if (tag === 'BR') { if (blocks.length && el.previousElementSibling?.nodeName === 'P' && el.nextElementSibling?.nodeName === 'P') blocks.at(-1).gap = true; if (el.className !== 'Apple-interchange-newline') runs.push({ t: '\n', ...PLAIN }); continue; }
      if (tag === 'HR') { flush(c.kind); if (!el.closest('[style*="mso-element"]') && (el.nextElementSibling || el.nextSibling) && blocks.length) { blocks.push({ kind: 'p', text: '***' }); rich = true; } continue; }
      if (numbers.has(el)) { runs.push({ t: `[^${numbers.get(el)}]`, ...PLAIN, sign: true }); continue; }
      const slant = look(el, 'font-style'), weight = look(el, 'font-weight'), space = style(el, 'white-space');
      const deco = look(el, 'text-decoration-line') || look(el, 'text-decoration');
      const msoHl = /mso-highlight:\s*([^;]+)/i.exec(css)?.[1]?.trim();
      const inlineEl = !(BLOCK.test(tag) || /^(?:H[1-6]|UL|OL|LI|BLOCKQUOTE|TABLE)$/.test(tag));
      const bg = inlineEl ? (look(el, 'background-color') || look(el, 'background')) : '';
      const fvc = look(el, 'font-variant-caps') || look(el, 'font-variant');
      let u = c.u; if (tag === 'U') u = true; if (deco) { if (/\bunderline\b/i.test(deco) && tag !== 'A') u = true; else if (/\bnone\b/i.test(deco)) u = false; }
      let mark = c.mark; if (tag === 'MARK') mark = true;
      else if (msoHl) mark = !/^(?:none|auto|transparent|windowtext)$/i.test(msoHl);
      else if (bg) { const low = bg.trim().toLowerCase(); if (/^(?:transparent|none|white|#fff(?:fff)?|inherit|initial|unset)$/.test(low)) mark = false; else if (isHighlightColor(bg)) mark = true; }
      let strike = c.strike; if (tag === 'S' || tag === 'STRIKE') strike = true; else if (deco && /\bline-through\b/i.test(deco) && tag !== 'DEL') strike = true; else if (deco && /\bnone\b/i.test(deco)) strike = false;
      let sc = c.sc; if (fvc) { if (/small-caps/i.test(fvc)) sc = true; else if (/\bnormal\b/i.test(fvc)) sc = false; } else if (tag === 'SPAN' && /\b(?:smallcaps|small-caps|sc)\b/i.test(el.className)) sc = true;
      const next = { ...c, pre: space ? /^pre/.test(space) : c.pre || tag === 'PRE', em: slant ? /italic|oblique/.test(slant) : c.em || /^(I|EM|CITE|DFN|VAR)$/.test(tag), strong: weight ? /bold/.test(weight) || weight >= 600 : c.strong || /^(B|STRONG)$/.test(tag), u, mark, strike, sc };
      const h = /^H([1-6])$/.exec(tag), quote = tag === 'BLOCKQUOTE' || /\bMso(Intense)?Quote\b/.test(el.className);
      if (h || /\bMso(Title|Subtitle)\b/.test(el.className)) { flush(c.kind); rich = true; walk(el, { ...next, em: false, strong: false, kind: 'h' + Math.min(3, h ? +h[1] : 1) }); flush('h' + Math.min(3, h ? +h[1] : 1)); continue; }
      if (tag === 'UL' || tag === 'OL') { flush(c.kind); rich = true; walk(el, { ...next, list: { deep: (c.list?.deep ?? -1) + 1, n: tag === 'OL' ? Number(el.getAttribute('start')) || 1 : 0 } }); flush(c.kind); continue; }
      if (tag === 'LI' || /mso-list:\s*l\d/i.test(css)) { flush(c.kind); rich = true; const own = tag === 'LI' ? c.list || { deep: 0, n: 0 } : { deep: Number(/level(\d)/i.exec(css)?.[1] || 1) - 1, n: parseInt(/\d+/.exec([...el.querySelectorAll('[style*="Ignore" i]')][0]?.textContent)?.[0] || 0, 10) }, kind = 'l' + '  '.repeat(own.deep) + (own.n ? own.n + '. ' : '- '); if (own.n) own.n++; const was = item; item = {}; walk(el, { ...next, kind, list: own }); flush(kind); item = was; continue; }
      if (tag === 'TABLE') { const rows = [...el.rows], wide = Math.max(0, ...rows.map((r) => r.cells.length)); if (rows.length > 1 && wide > 1 && !el.querySelector('table')) { flush(c.kind); const keep = blocks, line = (cells) => '| ' + cells.map((t) => t.replace(/\|/g, '\\|')).join(' | ') + ' |', all = rows.map((r) => [...Array(wide)].map((_, i) => { if (!r.cells[i]) return ''; blocks = []; walk(r.cells[i], { ...next, kind: 'p', list: null }); flush('p'); return blocks.map((b) => b.text.replace(/\n/g, ' ')).join(' '); })); blocks = keep; blocks.push({ kind: 'p', text: [line(all[0]), line(all[0].map(() => '---')), ...all.slice(1).map(line)].join('\n') }); rich = true; continue; } }
      if (tag === 'P' && c.kind === 'p' && blocks.length && !runs.some((r) => r.t.trim()) && !el.textContent.trim() && !el.querySelector('img, object, svg')) blocks.at(-1).gap = true;
      if (quote || (tag === 'P' && c.kind === 'p' && left(el) - least >= 30)) { flush(c.kind); rich = true; walk(el, { ...next, kind: 'q' }); flush('q'); continue; }
      if (BLOCK.test(tag) || tag === 'TABLE') { flush(c.kind); walk(el, next); flush(c.kind, tag === 'DIV' && airy); continue; }
      const link = links && tag === 'A' && /^https?:/.test(el.getAttribute('href') || '') && el.textContent.trim(); if (link) { runs.push({ t: '[', sign: true, ...PLAIN }); rich = true; }
      if (tag === 'Q') runs.push({ t: '“', em: next.em, strong: next.strong, u: next.u, mark: next.mark, strike: next.strike, sc: next.sc }); walk(el, next); if (tag === 'Q') runs.push({ t: '”', em: next.em, strong: next.strong, u: next.u, mark: next.mark, strike: next.strike, sc: next.sc }); if (link) runs.push({ t: `](${el.getAttribute('href').replace(/[()\s]/g, (x) => '%' + x.charCodeAt(0).toString(16).padStart(2, '0'))})`, sign: true, ...PLAIN });
    }
  }
  const dress = ({ kind, text }) => kind[0] === 'h' ? '#'.repeat(kind[1]) + ' ' + text.replace(/\n/g, ' ') : kind === 'q' ? text.split('\n').map((l) => '> ' + l).join('\n') : kind[0] === 'l' ? kind.slice(1) + text.replace(/\n/g, ' ') : BREAK.test(text.replace(/\\/g, '')) ? text.replace(/\\/g, '') : SCENE.test(text.replace(/\\/g, '')) ? '***' : text.replace(/^(#{1,6} |>)/gm, '\\$1');
  walk(body, { kind: 'p', ...PLAIN, list: null }); flush('p'); const main = blocks; let out = '';
  // Where paragraphs follow each other without an empty line, the few that have one between them part two scenes.
  const ends = main.map((b, i) => (b.kind === 'p' && main[i + 1]?.kind === 'p' && !b.tight && ![b, main[i + 1]].some((x) => dress(x) === '***' || BREAK.test(dress(x))) ? b : null)).filter(Boolean), parted = ends.filter((b) => b.gap);
  const scenes = parted.length && parted.length * 5 <= ends.length && ends.reduce((n, b) => n + b.text.length, 0) >= 60 * ends.length ? new Set(parted) : null;
  main.forEach((b, i) => { const a = main[i - 1]; out += (!a ? '' : a.kind[0] === 'l' && b.kind[0] === 'l' ? '\n' : a.tight && b.tight && a.kind === b.kind && !a.shut ? '\n' : scenes?.has(a) ? '\n\n***\n\n' : '\n\n') + dress(b); });
  if (!rich && main.length < 2) return null; if (main.length === 1 && main[0].kind === 'p' && !notes.length) out = (/^[ \t\xa0]/.test(plain) ? ' ' : '') + out + (/[ \t\xa0]$/.test(plain) ? ' ' : '');   // a few words, with the space that was chosen with them
  const under = notes.map(({ home }, i) => { gone.delete(home); blocks = []; walk(home, { kind: 'p', ...PLAIN, list: null }); flush('p'); return `[^${i + 1}]: ` + blocks.map((b) => b.text.replace(/\n/g, ' ')).join('\n\n    '); });
  return out + (under.length ? '\n\n' + under.join('\n') : '');
}
