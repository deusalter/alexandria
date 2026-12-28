/**
 * What an export will look like, page by page, before it is saved. The pages are made from the export itself: the print
 * book's own HTML and its own paginator, the chapters inside the EPUB, the paragraphs and styles inside the Word file,
 * the text of the Markdown. The result is one HTML page for a frame, which answers through window.stage:
 *   ready            -> { count, single, starts: [{ title, page, files }], over, warnings }; files: the chapters that begin there, in a book and an e-book
 *   show(page, how)  shows the opening that page is in; how: { turn: ms }
 *   near(yes, where) close enough to read; where: { side, x, y }, the first or the second of the pages that lie open (0, 1),
 *                    or a point; pan(dx, dy); spot: where that is now and how much of the width is seen, or null
 */
import { around, facesFor } from '../../ui/js/faces.js';
import crypto from 'node:crypto';
import AdmZip from 'adm-zip';
import { buildBook, buildPaginatorScript } from './pdf.mjs';
import { exportManuscriptDocx } from './docx.mjs';
import { exportManuscriptEpub } from './epub.mjs';
import { exportManuscriptMarkdown } from './markdown.mjs';
import { loadManuscriptForExport } from './markdown-ast.mjs';

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const FACES = '/ui/fonts/';
const face = (name, file, style = 'normal', weight = '400 700') => `@font-face{font-family:"${name}";src:url("${FACES}${file}");font-style:${style};font-weight:${weight}}`;

// ---- the stage: every kind of page is shown by it ----
const STAGE_CSS = `
html, body { margin: 0; height: 100%; overflow: hidden; background: transparent; }
#stage { position: absolute; inset: 0; overflow: hidden; direction: ltr; }
#open { position: absolute; left: 0; top: 0; transform-origin: 0 0; perspective: 4200px; }
#open .side { position: absolute; top: 0; }
#open .side > * { display: block !important; position: relative; margin: 0; background: var(--paper) !important; }
#open .left { transform-origin: 100% 50%; } #open .right { transform-origin: 0 50%; }
#open .side::after { content: ""; position: absolute; inset: 0; pointer-events: none; box-shadow: inset 0 0 0 1px rgba(40,30,20,.12); }
.bound #open .left::after { background: linear-gradient(to left, rgba(40,28,16,.20), rgba(40,28,16,.05) 3.5%, transparent 9%); }
.bound #open .right::after { background: linear-gradient(to right, rgba(40,28,16,.16), rgba(40,28,16,.04) 3%, transparent 8%); }
#open .edge { position: absolute; top: 2px; bottom: 2px; background: repeating-linear-gradient(to right, var(--paper) 0 1.5px, rgba(60,45,30,.34) 1.5px 2.5px); }
#hold { position: absolute; left: 0; top: 0; visibility: hidden; }
`;
const STAGE = `
window.stage = (() => {
  const open = document.getElementById('open'), bound = document.body.classList.contains('bound'), back = document.documentElement.dir === 'rtl'; const gap = bound ? 0 : 26; let book = null, at = 1, scale = 1, near = null, seen = 1, shift = 0;
  // Which pages lie open together: the first page of a bound book is alone on the right.
  const pair = (n) => book.single ? [n] : bound ? (n < 2 ? [0, 1] : [n - n % 2, n - n % 2 + 1]) : [n - (n + 1) % 2, n - (n + 1) % 2 + 1];
  const side = (n, which) => { const s = document.createElement('div'); s.className = 'side ' + which; s.style.left = (which === 'right' && !book.single ? book.w + gap : 0) + 'px'; s.style.width = book.w + 'px'; s.style.height = book.h + 'px'; if (n < 1 || n > book.count) return null; s.append(book.sheet(n)); return s; };
  const edges = () => { open.querySelectorAll('.edge').forEach((e) => e.remove()); if (!bound || book.single) return; const [first, last] = pair(at), most = Math.min(24, 6 + book.count / 24);
    for (const [part, left] of [[(first - 1) / book.count, !back], [(book.count - last) / book.count, back]]) { if (part <= 0) continue; const e = document.createElement('i'), w = Math.max(2.5, Math.round(part * most / 2.5) * 2.5); e.className = 'edge'; e.style.width = w + 'px'; e.style.left = (left ? -w : book.w * 2) + 'px'; open.prepend(e); } };
  const fit = () => { if (!book) return; const across = book.single ? book.w : book.w * 2 + (bound ? 40 : gap), W = innerWidth, H = innerHeight, whole = Math.min(W / across, H / (book.h + 8)); scale = near ? Math.max(whole * 1.4, Math.min(1.5, (W - 24) / (book.w * 1.04))) : whole;
    const w = (book.single ? book.w : book.w * 2 + gap) * scale, h = book.h * scale; seen = Math.min(1, W / w); let x = (W - w) / 2, y = Math.max(0, (H - h) / 2);
    if (near) { x = w <= W ? (W - w) / 2 : Math.min(0, Math.max(W - w, W / 2 - near.x * w)); y = h <= H ? (H - h) / 2 : Math.min(0, Math.max(H - h, H / 2 - near.y * h)); near.x = w <= W ? .5 : (W / 2 - x) / w; near.y = h <= H ? .5 : (H / 2 - y) / h; }
    shift = x; open.style.transform = 'translate(' + x + 'px,' + y + 'px) scale(' + scale + ')'; };
  // Close up you look at one page, unless you have moved to where neither is whole. Another size of the window shows that page again.
  const mid = (k) => book.single ? .5 : (k === 1) !== back ? .75 : .25;
  const looked = () => { if (book.single) return near.side; const wide = book.w * scale, whole = [0, 1].filter((k) => { const n = pair(at)[k], from = shift + ((k === 1) !== back ? wide + gap * scale : 0); return n >= 1 && n <= book.count && from > -wide * .02 && from + wide < innerWidth + wide * .02; }); return whole.length === 1 ? whole[0] : whole.length ? near.side : null; };
  let turning = 0;
  async function show(n, { turn = 0 } = {}) {
    n = Math.max(1, Math.min(book.count, n)); const was = pair(at), now = pair(n), first = !open.querySelector('.side'); at = n; if (!first && was[0] === now[0]) return;
    const mine = ++turning; open.querySelectorAll('.going').forEach((x) => x.remove()); const old = [...open.querySelectorAll('.side')], L = book.single ? null : side(now[back ? 1 : 0], 'left'), R = side(now[book.single || back ? 0 : 1], 'right');
    old.forEach((x) => x.classList.add('going'));
    if (!turn || first || book.single) { old.forEach((x) => x.remove()); if (L) open.append(L); if (R) open.append(R); edges(); return; }
    const fwd = now[0] > was[0] !== back, of = (w) => old.find((x) => x.classList.contains(w)), lifts = of(fwd ? 'right' : 'left'), lands = fwd ? L : R, under = fwd ? R : L, how = { duration: turn / 2, fill: 'both' };
    if (under) { open.append(under); if (lifts) open.append(lifts); } edges();
    if (lifts) await lifts.animate([{ transform: 'rotateY(0)' }, { transform: 'rotateY(' + (fwd ? -90 : 90) + 'deg)' }], { ...how, easing: 'cubic-bezier(.5,0,1,.6)' }).finished.catch(() => {});
    if (mine !== turning) { lands?.remove(); return; } lifts?.remove();
    if (lands) { open.append(lands); await lands.animate([{ transform: 'rotateY(' + (fwd ? 90 : -90) + 'deg)' }, { transform: 'none' }], { ...how, fill: 'none', easing: 'cubic-bezier(0,.4,.5,1)' }).finished.catch(() => {}); }
    old.forEach((x) => x.remove());
  }
  addEventListener('resize', () => { if (near && near.side != null) near.x = mid(near.side); fit(); });
  const ready = (async () => { await document.fonts.ready; book = await lay(); fit(); return { count: book.count, single: !!book.single, starts: book.starts || [], over: book.over || 0, folios: book.folios || null, warnings: window.__ALEX_WARNINGS__ || [] }; })();
  return { ready, show, pair, get at() { return at; }, get spot() { return near && { ...near, seen }; }, near(yes, { side = null, x = side == null ? .5 : mid(side), y = .2 } = {}) { near = yes ? { side, x, y } : null; fit(); }, pan(dx, dy) { if (!near) return; near.x += dx / (book.w * (book.single ? 1 : 2) * scale); near.y += dy / (book.h * scale); fit(); if (dx) near.side = looked(); } };
})();
`;
// Sheets the paginator has made. label: what each says its number is.
const LAY_SHEETS = (after = '') => `async function lay() {
  const r = window.__ALEX_PAGINATE__(), hold = document.getElementById('book-pages'), all = [...hold.children], w = all[0].offsetWidth, h = all[0].offsetHeight; ${after}
  const folios = all.map((s) => [...s.querySelectorAll('.running-head-bar .rh-left, .running-head-bar .rh-right, .folio-num, .page-no')].map((x) => x.textContent.trim()).find((t) => /^[\\divxlc]+$/.test(t)) || ''); hold.remove();
  return { count: all.length, w, h, folios, over: r.overflowSheets, starts: r.chapterStarts.map((s) => ({ title: s.title, page: s.physicalPage, files: s.files })), sheet: (n) => all[n - 1] };
}`;

function page({ title, css, body, script, bound, night, lang = 'en', dir = 'ltr', warnings = [] }) {
  const nonce = crypto.randomBytes(16).toString('base64');
  const cleanWarnings = Array.isArray(warnings) ? warnings : [];
  const safeWarnings = JSON.stringify(cleanWarnings)
    .replace(/</g, '\\u003c')
    .replace(/-->/g, '--\\u003e')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
  return {
    nonce,
    warnings: cleanWarnings,
    html: `<!DOCTYPE html><html lang="${esc(lang)}" dir="${dir}"><head><meta charset="utf-8"><title>${esc(title)}</title><style>${css}\n:root{--paper:${night ? '#e8e2d5' : '#fffdf7'}}${STAGE_CSS}${dir === 'rtl' ? '#open .side { direction: rtl; }' : ''}</style></head><body class="${bound ? 'bound' : ''}">${body}<div id="stage"><div id="open"></div></div><script nonce="${nonce}">window.__ALEX_WARNINGS__=${safeWarnings};\n${script}\n${STAGE}</script></body></html>`,
  };
}

// ---- the print book ----
async function book(archiveDir, msId, options, night) {
  const { html, ms, book: own, warnings } = await buildBook(archiveDir, msId, options);
  const part = (re) => re.exec(html)?.[1] || '';
  // The fonts it names on this disk are the ones this server hands out.
  const css = part(/<style>([\s\S]*?)<\/style>/).replace(/url\("file:[^"]*?\/ui\/fonts\/([^"]*)"\)/g, (_, f) => `url("${FACES}${f}")`);
  const body = part(/<body>([\s\S]*)<script>/), script = html.slice(html.lastIndexOf('<script>') + 8, html.lastIndexOf('</script>'));
  return page({ title: ms.title, css, body, script: script + LAY_SHEETS(), bound: true, night, lang: own.lang, dir: own.dir, warnings });
}

const MIME = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif' };
const dataUrl = (zip, file) => { const data = zip.readFile(file); return data ? `data:${MIME[file.split('.').pop().toLowerCase()] || 'image/png'};base64,${data.toString('base64')}` : ''; };

// ---- the e-book: the chapters in the file, as a reading device sets them ----
async function ebook(archiveDir, msId, options, night) {
  const { buffer, warnings } = await exportManuscriptEpub(archiveDir, msId, options), zip = new AdmZip(buffer), read = (f) => zip.readAsText('OEBPS/' + f);
  const opf = read('content.opf'), hrefs = new Map([...opf.matchAll(/<item id="([^"]+)" href="([^"]+)"/g)].map((m) => [m[1], m[2]]));
  const spine = [...opf.matchAll(/<itemref idref="([^"]+)"([^>]*)\/>/g)].filter((m) => !/linear="no"/.test(m[2])).map((m) => m[1]);
  const cover = `data:image/svg+xml;base64,${Buffer.from(read('images/cover.svg')).toString('base64')}`;
  const lang = /<dc:language>([^<]*)/.exec(opf)?.[1] || 'en', dir = /page-progression-direction="rtl"/.test(opf) ? 'rtl' : 'ltr';
  const files = (await loadManuscriptForExport(archiveDir, msId, options)).chapters.map((c) => c.file), own = new Map(spine.filter((id) => /^ch\d/.test(id)).map((id, i) => [id, files[i] || '']));
  const docs = spine.map((id) => { const x = read(hrefs.get(id)).replace(/(<figure class="picture"><img src=")([^"]+)/g, (_, a, src) => a + dataUrl(zip, 'OEBPS/' + unesc(src))), title = /<title>([\s\S]*?)<\/title>/.exec(x)?.[1] || ''; return id === 'cover' ? `<div class="doc" data-kind="cover"><img alt="" src="${cover}"></div>` : `<div class="doc" data-kind="${/^ch\d|^bib/.test(id) ? 'chapter' : 'front'}" data-title="${title}" data-file="${esc(own.get(id) || '')}"><div class="own" lang="${esc(lang)}" dir="${dir}">${/<body[^>]*>([\s\S]*)<\/body>/.exec(x)?.[1] || ''}</div></div>`; });
  const css = `${face('Literata', 'literata/Literata-VF.woff2')}${face('Literata', 'literata/Literata-Italic-VF.woff2', 'italic')}
${read('styles/book.css').replace(/(^|\n)(html|body)(?=[\s.{])/g, '$1.none').replace(/html(?=\[dir)/g, '.own')}
.own { font-family: ${around('Literata, Georgia, serif')}; }
${facesFor('Literata, Georgia, serif')}
.doc { overflow-wrap: break-word; width: 384px; height: 620px; columns: 384px; column-gap: 40px; column-fill: auto; font: 17px/1.5 Literata, Georgia, serif; color: #1d1a16; font-variant-numeric: oldstyle-nums proportional-nums; widows: 2; orphans: 2; } .doc a { color: inherit; } .doc * { max-width: 100%; }
.doc figure.picture img { max-height: 500px; } .screen { position: relative; width: 480px; height: 720px; overflow: hidden; direction: ltr; } .screen > .doc { position: absolute; left: 48px; top: 50px; } .screen > img { width: 100%; height: 100%; object-fit: cover; display: block; }`;
  const script = `async function lay() {
  const hold = document.getElementById('hold'), pages = [], starts = [];
  for (const d of [...hold.children]) { const n = d.dataset.kind === 'cover' ? 1 : Math.max(1, Math.round((d.scrollWidth + 40) / 424)); if (d.dataset.kind === 'chapter') starts.push({ title: d.dataset.title, page: pages.length + 1, files: [d.dataset.file].filter(Boolean) }); for (let i = 0; i < n; i++) pages.push([d, i]); } hold.remove();
  return { count: pages.length, w: 480, h: 720, starts, sheet(n) { const [d, i] = pages[n - 1], s = document.createElement('div'); s.className = 'screen'; if (d.dataset.kind === 'cover') s.append(d.firstElementChild.cloneNode()); else { const c = d.cloneNode(true); c.style.left = 48 - i * 424 + 'px'; c.style.clipPath = 'inset(0 ' + -i * 424 + 'px 0 ' + i * 424 + 'px)'; s.append(c); } return s; } };
}`;
  const title = /<dc:title>([\s\S]*?)<\/dc:title>/.exec(opf)?.[1] || '';
  return page({ title, css, body: `<div id="hold">${docs.join('')}</div>`, script, night, lang, dir, warnings });
}

// ---- Word: its own paragraphs, styles, header and notes ----
const unesc = (s) => s.replace(/&(lt|gt|quot|apos|amp|#(\d+)|#x([\da-f]+));/gi, (_, n, d, x) => d ? String.fromCodePoint(+d) : x ? String.fromCodePoint(parseInt(x, 16)) : { lt: '<', gt: '>', quot: '"', apos: "'", amp: '&' }[n]);
/** XML as a tree: { name, at: {}, kids: [] }, text as strings. For the files made here, not for anyone's. */
export function readXml(xml) {
  const root = { name: '', at: {}, kids: [] }, open = [root];
  for (const m of xml.matchAll(/<\?[\s\S]*?\?>|<!--[\s\S]*?-->|<\/([\w:]+)\s*>|<([\w:]+)((?:\s+[\w:]+="[^"]*")*)\s*(\/?)>|([^<]+)/g)) {
    const top = open.at(-1);
    if (m[1]) { if (open.length > 1) open.pop(); } else if (m[2]) { const el = { name: m[2], at: Object.fromEntries([...m[3].matchAll(/([\w:]+)="([^"]*)"/g)].map((a) => [a[1], unesc(a[2])])), kids: [] }; top.kids.push(el); if (!m[4]) open.push(el); } else if (m[5]) top.kids.push(unesc(m[5]));
  }
  return root;
}
const kid = (el, name) => el?.kids.find((k) => k.name === name), kids = (el, name) => (el?.kids || []).filter((k) => k.name === name), val = (el, name) => kid(el, name)?.at['w:val'];
const on = (el, name) => { const k = kid(el, name); return k ? !/^(0|false|none)$/.test(k.at['w:val'] ?? '1') : undefined; };
const given = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));
const paraOf = (p) => { const s = kid(p, 'w:spacing')?.at || {}, i = kid(p, 'w:ind')?.at || {}, n = (v) => v === undefined ? undefined : +v / 20, line = s['w:line'] && (s['w:lineRule'] === 'auto' || !s['w:lineRule'] ? +s['w:line'] / 240 * 1.15 : +s['w:line'] / 20 + 'pt'); return given({ before: n(s['w:before']), after: n(s['w:after']), line, left: n(i['w:left'] ?? i['w:start']), right: n(i['w:right'] ?? i['w:end']), first: i['w:hanging'] !== undefined ? -n(i['w:hanging']) : n(i['w:firstLine']), align: val(p, 'w:jc'), back: on(p, 'w:bidi'), breaks: on(p, 'w:pageBreakBefore'), rule: kid(kid(p, 'w:pBdr'), 'w:bottom') ? true : undefined }); };
const runOf = (r) => given({ font: kid(r, 'w:rFonts')?.at[kid(r, 'w:rtl') || kid(r, 'w:cs') ? 'w:cs' : kid(r, 'w:rFonts').at['w:hint'] ? 'w:eastAsia' : 'w:ascii'], dots: kid(r, 'w:em') ? true : undefined, size: val(r, 'w:sz') && +val(r, 'w:sz') / 2, bold: on(r, 'w:b'), italic: on(r, 'w:i'), strike: on(r, 'w:strike'), under: on(r, 'w:u'), highlight: val(r, 'w:highlight'), caps: on(r, 'w:caps'), small: on(r, 'w:smallCaps'), colour: val(r, 'w:color'), lift: val(r, 'w:vertAlign') });
const runCss = (r) => [r.font && `font-family:"${r.font.replace(/["\\;{}<>]/g, '')}",serif`, r.size && `font-size:${r.size}pt`, r.bold !== undefined && `font-weight:${r.bold ? 700 : 400}`, r.italic !== undefined && `font-style:${r.italic ? 'italic' : 'normal'}`, (r.strike || r.under) && `text-decoration:${r.strike && r.under ? 'underline line-through' : r.strike ? 'line-through' : 'underline'}`, r.highlight === 'yellow' && 'background-color:#f0d69b;color:#111;padding:.04em .08em', r.caps && 'text-transform:uppercase', r.small && 'font-variant-caps:small-caps', /^[\da-f]{6}$/i.test(r.colour || '') && `color:#${r.colour}`, r.dots && 'text-emphasis:filled dot', r.lift === 'superscript' && 'vertical-align:super;font-size:.65em;line-height:0'].filter(Boolean).join(';');
const paraCss = (p) => `${p.back ? 'direction:rtl;' : ''}margin-block:${p.before || 0}pt ${p.after || 0}pt;margin-inline:${p.left || 0}pt ${p.right || 0}pt;text-indent:${p.first || 0}pt;line-height:${p.line || 1.15};text-align:${{ both: 'justify', center: 'center', right: 'end', end: 'end' }[p.align] || 'start'}${p.rule ? ';border-bottom:.5pt solid #bbb;padding-bottom:6pt' : ''}`;

async function word(archiveDir, msId, options, night) {
  const chapters = new Map();
  const { buffer, warnings } = await exportManuscriptDocx(archiveDir, msId, options, chapters), zip = new AdmZip(buffer), read = (f) => readXml(zip.readAsText('word/' + f)).kids.find((k) => k.name);
  const sheet = read('styles.xml'), defaults = kid(sheet, 'w:docDefaults'), base = { p: paraOf(kid(kid(defaults, 'w:pPrDefault'), 'w:pPr')), r: runOf(kid(kid(defaults, 'w:rPrDefault'), 'w:rPr')) };
  const styles = new Map(kids(sheet, 'w:style').map((s) => [s.at['w:styleId'], s])), known = new Map();
  const style = (id) => { if (known.has(id)) return known.get(id); const s = styles.get(id), up = s && val(s, 'w:basedOn'), from = up ? style(up) : base; const own = s ? { p: { ...from.p, ...paraOf(kid(s, 'w:pPr')) }, r: { ...(s.at['w:type'] === 'character' ? {} : from.r), ...runOf(kid(s, 'w:rPr')) } } : base; known.set(id, own); return own; };
  const looks = new Map(), look = (css) => { if (!looks.has(css)) looks.set(css, 'w' + looks.size); return looks.get(css); };
  const media = new Map(kids(read('_rels/document.xml.rels'), 'Relationship').map((r) => [r.at.Id, r.at.Target])), deep = (el, name) => { for (const k of el.kids) { if (typeof k === 'string') continue; const x = k.name === name ? k : deep(k, name); if (x) return x; } return null; };
  const drawing = (d) => { const size = deep(d, 'wp:extent').at, inches = (v) => (+v / 914400).toFixed(3) + 'in'; return `<img alt="${esc(deep(d, 'wp:docPr').at.descr)}" src="${dataUrl(zip, 'word/' + media.get(deep(d, 'a:blip').at['r:embed']))}" style="width:${inches(size.cx)};height:${inches(size.cy)};vertical-align:bottom">`; };
  let count = 0;
  const run = (r, pageNo) => {
    const p = kid(r, 'w:rPr'), css = runCss({ ...(val(p, 'w:rStyle') ? style(val(p, 'w:rStyle')).r : {}), ...runOf(p) }); let out = '';
    for (const k of r.kids) { if (k.name === 'w:t') out += esc(k.kids.join('')).replace(/ {2,}/g, (x) => '\u00A0'.repeat(x.length)); else if (k.name === 'w:drawing') out += drawing(k); else if (k.name === 'w:tab') out += '<span class="tab"></span>'; else if (k.name === 'w:br' && k.at['w:type'] !== 'page') out += '<br>'; else if (k.name === 'w:footnoteReference') out += `<span data-fn-id="${k.at['w:id']}">${++count}</span>`; else if (k.name === 'w:footnoteRef') out += '<span class="no"></span>'; }
    return out && css && !pageNo ? `<span class="${look(css)}">${out}</span>` : out;
  };
  const inside = (p) => p.kids.map((k) => k.name === 'w:r' ? run(k) : k.name === 'w:hyperlink' ? k.kids.filter((x) => x.name === 'w:r').map((x) => run(x)).join('') : '').join('');
  const starts = new Map(kids(read('numbering.xml'), 'w:num').map((n) => [n.at['w:numId'], +(kid(kid(n, 'w:lvlOverride'), 'w:startOverride')?.at['w:val'] ?? 1)])), numbers = new Map();
  const para = (p, cls = '', file) => {
    const pPr = kid(p, 'w:pPr'), s = style(val(pPr, 'w:pStyle') || 'Normal'), num = kid(pPr, 'w:numPr'), tabs = kid(pPr, 'w:tabs'); let mark = '';
    if (num) { const id = val(num, 'w:numId'); if (id === '1') mark = '•'; else { numbers.set(id, (numbers.get(id) ?? (starts.get(id) ?? 1) - 1) + 1); mark = numbers.get(id) + '.'; } mark = `<span class="mark">${mark}</span>`; }
    const is = look(paraCss({ ...s.p, ...paraOf(pPr) }) + ';' + runCss(s.r));
    return `<p class="${cls} ${is}${tabs ? ' tabbed' : ''}" data-look="${is}"${file ? ' data-chapter="' + esc(file) + '"' : ''}>${mark}${inside(p) || '&#8203;'}</p>`;
  };
  const table = (t) => {
    const tr = (row, tag) => `<tr>${kids(row, 'w:tc').map((c) => { const pr = kid(c, 'w:tcPr'), b = kid(pr, 'w:tcBorders'), line = (side) => { const x = kid(b, 'w:' + side)?.at['w:sz']; return x ? `border-${side}:${+x / 8}pt solid;` : ''; }; return `<${tag} style="width:${(+(kid(pr, 'w:tcW')?.at['w:w'] || 0) / 1440).toFixed(3)}in;${line('top')}${line('bottom')}">${kids(c, 'w:p').map((p) => para(p)).join('')}</${tag}>`; }).join('')}</tr>`;
    const pr = kid(t, 'w:tblPr'), rows = kids(t, 'w:tr'), head = rows.filter((r) => kid(kid(r, 'w:trPr'), 'w:tblHeader')), body = rows.slice(head.length);
    return `<table class="flow-block"${kid(pr, 'w:bidiVisual') ? ' dir="rtl"' : ''}>${head.length ? `<thead>${head.map((r) => tr(r, 'th')).join('')}</thead>` : ''}<tbody>${body.map((r) => tr(r, 'td')).join('')}</tbody></table>`;
  };
  const doc = kid(read('document.xml'), 'w:body'), last = kid(doc, 'w:sectPr'), sections = [{ paras: [], sect: null }], title = [];
  const restartEachSect = val(kid(last, 'w:footnotePr'), 'w:numRestart') === 'eachSect' || (zip.getEntry('word/settings.xml') && val(kid(read('settings.xml'), 'w:footnotePr'), 'w:numRestart') === 'eachSect');
  const fresh = () => { const s = { paras: [], sect: null }; sections.push(s); return s; };
  for (const [index, p] of doc.kids.filter((p) => p.name).entries()) {
    if (p.name === 'w:tbl') { sections.at(-1).paras.push(table(p)); continue; }
    if (p.name !== 'w:p') continue;
    const pPr = kid(p, 'w:pPr'), sect = kid(pPr, 'w:sectPr'); if (sect) { sections.at(-1).sect = sect; if (restartEachSect) count = 0; if (val(sect, 'w:type') !== 'continuous') fresh(); continue; }
    if (p.kids.some((r) => r.name === 'w:r' && kid(r, 'w:br')?.at['w:type'] === 'page')) { fresh(); continue; }
    const id = val(pPr, 'w:pStyle') || 'Normal'; if ({ ...style(id).p, ...paraOf(pPr) }.breaks && sections.at(-1).paras.length) fresh();
    const s = sections.at(-1), words = kids(p, 'w:r').flatMap((r) => kids(r, 'w:t')).map((t) => esc(t.kids.join(''))).join(''); if (/^Heading1$|^Title$/.test(id)) { s.title ||= words; title.push(words); } s.paras.push(para(p, 'flow-block body-para' + (/^Heading|^Picture$/.test(id) ? ' flow-heading' : '') + (id === 'Heading1' ? ' section-title' : ''), chapters.get(index)));
  }
  const size = kid(last, 'w:pgSz').at, mar = kid(last, 'w:pgMar').at, inch = (v) => +v / 1440 + 'in';
  const plain = sections.filter((s) => s.sect && !kid(s.sect, 'w:headerReference') && !kid(s.sect, 'w:footerReference')).length;
  const firstBodySect = sections.find((s) => s.sect && (kid(s.sect, 'w:headerReference') || kid(s.sect, 'w:footerReference')))?.sect || last;
  const notes = new Map(kids(read('footnotes.xml'), 'w:footnote').filter((f) => !f.at['w:type']).map((f) => [f.at['w:id'], f]));
  const furniture = (file) => { if (!zip.getEntry('word/' + file)) return ''; return kids(read(file), 'w:p').map((p) => { let field = false, html = ''; for (const r of kids(p, 'w:r')) { if (kid(r, 'w:fldChar')?.at['w:fldCharType'] === 'begin') { field = true; html += '<span class="page-no"></span>'; } if (!field) html += run(r, true); if (kid(r, 'w:fldChar')?.at['w:fldCharType'] === 'end') field = false; } const s = style(val(kid(p, 'w:pPr'), 'w:pStyle') || 'Normal'); return html && `<p class="${look(paraCss({ ...s.p, ...paraOf(kid(p, 'w:pPr')) }) + ';' + runCss(s.r))}">${html}</p>`; }).join(''); };
  const head = furniture('header1.xml'), foot = furniture('footer1.xml'), titled = !!kid(firstBodySect, 'w:titlePg');
  const all = sections.filter((s) => s.paras.length).map((s) => { const html = s.paras.join(''), refs = [...html.matchAll(/data-fn-id="(\d+)">(\d+)/g)];
    return `<section data-kind="chapter" data-running-head="${s.title || ''}"><div class="flow-content">${html}</div>${refs.map(([, id, no]) => `<template class="fn-def-template" data-fn-id="${id}">${notes.has(id) ? notes.get(id).kids.map((p) => (p.name === 'w:tbl' ? table(p) : p.name === 'w:p' ? para(p) : '')).join('').replace('<span class="no"></span>', no) : ''}</template>`).join('')}</section>`; });
  const css = `* { box-sizing: border-box; } #book-source { position: absolute; visibility: hidden; width: ${(size['w:w'] - mar['w:left'] - mar['w:right']) / 1440}in; }
.book-sheet { position: relative; width: ${inch(size['w:w'])}; height: ${inch(size['w:h'])}; padding: ${inch(mar['w:top'])} ${inch(mar['w:right'])} ${inch(mar['w:bottom'])} ${inch(mar['w:left'])}; overflow: hidden; color: #111; ${runCss(base.r)}; font-kerning: normal; }
.page-body { display: flow-root; } .page-footnotes, .word-head, .word-foot { position: absolute; left: ${inch(mar['w:left'])}; right: ${inch(mar['w:right'])}; } .page-footnotes { bottom: ${inch(mar['w:bottom'])}; } .page-footnotes.fn-top-only { bottom: auto; top: ${inch(mar['w:top'])}; } .word-head { top: ${inch(mar['w:header'])}; } .word-foot { bottom: ${inch(mar['w:footer'])}; }
.fn-rule { width: 2in; border-top: .5pt solid #333; margin: 6pt 0 4pt; } .fn-rule.fn-rule-cont { width: 100%; } p { orphans: 2; widows: 2; overflow-wrap: break-word; } .running-head-bar, .folio-foot-bar { display: none; } .tab { display: inline-block; width: .5in; } .tabbed { display: flex; } .tabbed .tab { flex: 1; } .mark { display: inline-block; width: .25in; margin-inline-start: -.25in; text-indent: 0; }
${[...looks].map(([c, n]) => `.${n}{${c}}`).join('\n')}
table { margin: 0 auto; border-collapse: collapse; max-width: 100%; } table .may-break, table.may-break p { overflow-wrap: anywhere; } th, td { padding: 0 var(--beside, 5.5pt); vertical-align: top; text-align: start; font-weight: 400; } th { vertical-align: bottom; }
p.cont-para { text-indent: 0; margin-top: 0; } p.split-para { margin-bottom: 0; }`;
  const said = (s) => JSON.stringify(s).replace(/</g, '\\u003c');
  const after = `
  // Word may put a title, a part or several chapters on one page.
  const byPage = new Map(r.chapterStarts.map(c => [c.physicalPage, c])), seen = new Set();
  all.forEach((s, i) => {
    for (const p of s.querySelectorAll('[data-chapter]')) {
      const file = p.dataset.chapter;
      if (seen.has(file)) continue;
      seen.add(file);
      if (!byPage.has(i + 1)) byPage.set(i + 1, { physicalPage: i + 1, title: p.textContent, files: [] });
      byPage.get(i + 1).files.push(file);
    }
  });
  r.chapterStarts = [...byPage.values()].sort((a, b) => a.physicalPage - b.physicalPage);
  all.forEach((s, i) => { const no = i + 1 - ${plain}; if (no < 1 || (no === 1 && ${titled})) return; for (const [cls, html] of [['word-head', ${said(head)}], ['word-foot', ${said(foot)}]]) { if (!html) continue; const d = document.createElement('div'); d.className = cls; d.innerHTML = html; d.querySelectorAll('.page-no').forEach((x) => { x.textContent = no; }); s.append(d); } });`;
  return page({ title: title[0] || '', css, body: `<div id="book-source">${all.join('')}</div><div id="book-pages"></div>`, script: buildPaginatorScript({ rectoChapters: false, bookRunningHead: '', includeHalfTitle: false }) + LAY_SHEETS(after), night, warnings });
}

// ---- Markdown: the text as it is in the file ----
async function markdown(archiveDir, msId, options, night) {
  const preview = { chapters: new Map() };
  const { content, files, warnings } = await exportManuscriptMarkdown(archiveDir, msId, options, preview), all = files ? Object.entries(files) : [['', content]], title = /^title:\s*"?(.*?)"?\s*$/m.exec(all[0][1])?.[1] || '';
  const css = `${face('Commit Mono', 'commit-mono/commit-mono-latin-400-normal.woff2', 'normal', '400')} .doc { width: 620px; height: 780px; columns: 620px; column-gap: 40px; column-fill: auto; font: 13px/20px "Commit Mono", monospace; color: #1d1a16; white-space: pre-wrap; overflow-wrap: anywhere; } .doc b { font-weight: 400; color: #8b5a2b; }
.screen { position: relative; width: 740px; height: 900px; overflow: hidden; } .screen > .doc { position: absolute; left: 60px; top: 60px; }`;
  const set = (text) => esc(text).replace(/^(#{1,6} .*|---|\[\^[^\]]+\]:)/gm, '<b>$1</b>');
  // Mark only the headings made by the writer of the file. A heading in the
  // prose may have exactly the same words. Keep the file's line breaks intact.
  const combined = () => preview.sections.map((section, i) => {
    const ch = preview.chapters.get(i);
    return ch ? '<span data-chapter="' + esc(ch.file) + '" data-name="' + esc(ch.title) + '">' + set(section) + '</span>' : set(section);
  }).join('\n\n') + '\n';
  const script = `async function lay() { let n = 0; const starts = [], docs = [...document.querySelectorAll('#hold .doc')].map((d) => { const from = n; n += Math.max(1, Math.round((d.scrollWidth + 40) / 660)); if (d.dataset.file) starts.push({ page: from + 1, title: d.dataset.file, files: [d.dataset.file] });
    for (const ch of d.querySelectorAll('[data-chapter]')) {
      const page = from + 1 + Math.round((ch.getClientRects()[0].left - d.getBoundingClientRect().left) / 660);
      if (starts.at(-1)?.page !== page) starts.push({ page, title: ch.dataset.name, files: [] });
      starts.at(-1).files.push(ch.dataset.chapter);
    }
    return { d, from, to: n }; }); document.getElementById('hold').remove(); return { single: true, count: n, w: 740, h: 900, starts, sheet(page) { const { d, from } = docs.find((x) => page <= x.to), k = page - from, s = document.createElement('div'), c = d.cloneNode(true); s.className = 'screen'; c.style.left = 60 - (k - 1) * 660 + 'px'; c.style.clipPath = 'inset(0 ' + -(k - 1) * 660 + 'px 0 ' + (k - 1) * 660 + 'px)'; s.append(c); return s; } }; }`;
  return page({ title, css, body: `<div id="hold">${all.map(([name, text]) => `<div class="doc" data-file="${esc(name)}">${name ? set(text) : combined()}</div>`).join('')}</div>`, script, night, warnings });
}

const KINDS = { pdf: book, epub: ebook, docx: word, markdown };
export const canPreview = (format) => Object.hasOwn(KINDS, format);
export async function previewExport(archiveDir, msId, format, options = {}, { night = false } = {}) {
  const { html, nonce, warnings } = await KINDS[format](archiveDir, msId, options, night);
  // Nothing in a manuscript can run here or reach out: only the script made above.
  return { html, warnings, policy: `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'unsafe-inline'; font-src 'self'; img-src data:; base-uri 'none'; form-action 'none'; frame-ancestors 'self'` };
}
