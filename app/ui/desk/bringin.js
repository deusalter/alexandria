// Bringing a draft in: the whole of it, with a line across wherever it will be cut into chapters. A cut is made between two
// paragraphs, taken away, or left; nothing is kept until it is right. The words are the person's, and are only divided.
import { on } from '../js/bus.js';
import { h } from '../js/dom.js';
import { captioned, FOLDER, pictureIn, turned } from '../studio/picture.js';
import { wordsIn } from '../studio/count.js';
import { renderFormattedInline } from '../studio/table-plan.js';
import { blocksOf, noteNumbers } from './bring-blocks.js';
import { chosen, inFolder, isProjectFile, projectIn } from './scrivener.js';

const many = (n) => n.toLocaleString('en');
const BLOCK = '.bring-piece > :is(p, .bring-b)'; // what a cut may stand between
// ---- the draft and its cuts. A piece: { title, text, part, out, mine }. mine: a cut you made, whose name was not in the file. ----
/** Where one paragraph ends and the next begins: [[from, to], …] */
export const gapsOf = (text) => [...text.matchAll(/\r?\n(?:[ \t]*\r?\n)+/g)].filter((m) => m.index > 0 && m.index + m[0].length < text.length).map((m) => [m.index, m.index + m[0].length]);
const heading = (line) => { const t = line.trim(), md = /^#{1,6}\s+(.+?)\s*#*$/.exec(t); if (md) return md[1]; return !/\n/.test(t) && t.length < 70 && !/[.!?,;:…"”’)\]*_-]$/.test(t) && /[\p{L}\p{N}]/u.test(t) ? t : null; };
/** Cuts a piece at a gap. A short line standing at the cut is the name of what follows. */
export function cut(pieces, i, [from, to]) {
  const p = pieces[i], rest = p.text.slice(to), [end, on] = gapsOf(rest)[0] || [rest.length, rest.length], name = end < rest.length ? heading(rest.slice(0, end)) : null;
  const next = { title: name || '', text: name ? rest.slice(on) : rest, part: p.part, mine: !name }; return [...pieces.slice(0, i), { ...p, text: p.text.slice(0, from) }, next, ...pieces.slice(i + 1)];
}
/** Takes away the cut before a piece. A name that stood in the file stays in the text as a heading. */
export function join(pieces, i) {
  const a = pieces[i - 1], b = pieces[i]; if (!a || !b) return pieces; const name = b.title && !b.mine ? '## ' + b.title : '';
  return [...pieces.slice(0, i - 1), { ...a, text: [a.text, name, b.text].filter((x) => x.trim()).join('\n\n') }, ...pieces.slice(i + 1)];
}
export const FILES = '.docx,.md,.markdown,.txt,.zip';

// ---- its pictures: src -> { url, blob, width, height }. They come with the draft, and go with the chapters that name them. ----
/** A picture as Word shows it, where its sides were cut off or it was turned there; a photograph held sideways is set upright, as in pictures.js. */
async function asShown(blob, { cut: [l, t, r, b] = [0, 0, 0, 0], mirror = false, turn = 0 }) {
  const all = await createImageBitmap(blob), w = Math.max(1, Math.round(all.width * (1 - l - r))), k = Math.max(1, Math.round(all.height * (1 - t - b))), c = h('canvas', { width: turn % 2 ? k : w, height: turn % 2 ? w : k }), g = c.getContext('2d');
  g.translate(c.width / 2, c.height / 2); g.rotate(turn * Math.PI / 2); g.scale(mirror ? -1 : 1, 1); g.drawImage(all, -all.width * l - w / 2, -all.height * t - k / 2); all.close();
  const out = await new Promise((done) => c.toBlob(done, blob.type, .92)); return out && { blob: out, width: c.width, height: c.height };
}
async function picturesIn(told, files, warnings) {
  const by = new Map(files.map((f) => [FOLDER + f.name, f])), out = new Map();
  for (const it of told || []) {
    const file = by.get(it.src); if (!file) continue; const { width, height, cut, mirror, turn } = it, plain = { blob: file, width, height }; if (!cut && !mirror && !turn && !turned(new Uint8Array(await file.arrayBuffer()))) { out.set(it.src, plain); continue; }
    const drawn = await asShown(file, it).catch(() => null); if (!drawn && cut) warnings.push('A picture came whole: what was cut off it in Word is there again.'); out.set(it.src, drawn || plain);
  }
  for (const p of out.values()) p.url = URL.createObjectURL(p.blob); return out;
}
const forget = (draft) => { for (const p of draft?.pictures.values() || []) URL.revokeObjectURL(p.url); };

let kept = null, back = [], at = 0; // a draft half divided, and the way back through it, are still here when you come back
// o: { host, api, menu(button, items), line(element, name, how), still(), done(manuscript) }
export function makeBringIn(o) {
  const handLine = o.line;
  let d = kept, line = null, busy = false, dead = false, typing = false, put = -1; /* put: where the draft was scrolled to for you, and not by you */ let caret = null; /* the chapter whose name has the keyboard */ const drawn = new WeakMap(), counted = new WeakMap();
  const file = h('input', { type: 'file', hidden: true, accept: FILES, onchange: () => { if (file.files[0]) read(file.files[0]); file.value = ''; } }), choose = () => file.click();
  const folder = h('input', { type: 'file', webkitdirectory: '', onchange: () => { const all = chosen(folder.files); if (all.length) read({ name: all[0].path.split('/')[0], file: () => projectIn(all) }); folder.value = ''; } }), chooseFolder = () => folder.click();
  const root = h('div', { class: 'page bringin even' }), said = h('p', { class: 'bring-said', role: 'status' }); o.host.append(root);

  // A header holds plain letters only. A file named with others is sent under this name, and gets its own back as title.
  const PLAIN = 'zzdraft', plain = (name) => /^[\x20-\x7e]+$/.test(name) ? name : PLAIN + (/(\.(?:scriv|folder))?\.[a-z]+$/i.exec(name)?.[0] || '');
  // given: a file, or { name, file() } for one that has to be made first
  async function read(given) {
    let f = given; if (busy) return; busy = true; said.textContent = ''; root.classList.add('reading'); const slow = setTimeout(() => { said.textContent = 'Reading ' + given.name; }, 1500);
    try {
      if (isProjectFile(f.name)) throw new Error('Its words are in the folder around it.'); if (typeof f.file === 'function') f = await f.file();
      const r = await fetch('/api/drafts/preview', { method: 'POST', headers: { 'content-type': 'application/octet-stream', 'x-filename': plain(f.name), accept: 'multipart/form-data, application/json' }, body: f }), both = /^multipart/.test(r.headers.get('content-type')) ? await r.formData() : null, j = both ? JSON.parse(both.get('draft')) : await r.json(); if (!r.ok) throw new Error(j.error); if (dead) return;
      const title = j.title.toLowerCase() === PLAIN ? f.name.replace(/(\.(?:scriv|folder))?\.[^.]+$/, '') : j.title;
      if (!j.chapters.some((c) => c.text.trim())) throw new Error('There are no words in it.');
      const pictures = await picturesIn(j.pictures, both?.getAll('picture') || [], j.warnings); if (dead) return forget({ pictures });
      forget(kept); d = kept = { name: given.name, pictures, title, subtitle: j.subtitle, byline: j.byline, kind: j.kind === 'essay' || j.kind === 'essays' ? 'essay' : 'novel', parts: j.parts, warnings: j.warnings, pieces: j.chapters.map((c) => ({ title: c.title, text: c.text, part: c.part, summary: c.summary })) }; back = []; at = 0; said.textContent = ''; draw();
    } catch (e) { if (!dead) said.textContent = `${given.name} could not be read. ${e.message}`; } finally { clearTimeout(slow); busy = false; root.classList.remove('reading'); }
  }

  // ---- nothing yet ----
  const title = h('textarea', { class: 'bring-title', rows: '1', placeholder: 'Title', 'aria-label': 'Title', autocomplete: 'off', oninput: () => { if (/[\r\n]/.test(title.value)) { const one = (t) => t.replace(/\s*[\r\n]+\s*/g, ' '), was = title.selectionStart, all = one(title.value), on = one(title.value.slice(0, was)).length; title.value = all; title.setSelectionRange(on, on); } d.title = title.value; fit(); }, onkeydown: (e) => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); by.focus(); } } }), by = h('input', { class: 'bring-by', type: 'text', 'aria-label': 'Author', placeholder: 'Your name', autocomplete: 'off', spellcheck: 'false', oninput: () => { d.byline = by.value; } });
  const list = h('div', { class: 'bring-list', role: 'list', 'aria-label': 'Chapters' }), text = h('div', { class: 'bring-text', tabindex: '0', role: 'group', 'aria-label': 'The draft' }), mark = h('button', { type: 'button', class: 'bring-cut', tabindex: '-1', hidden: true, onclick: () => line && make(line) }, h('span', null, 'Cut here')), knife = h('i', { 'aria-hidden': 'true' }), go = h('button', { type: 'button', class: 'primary', onclick: () => bring() }), undo = h('button', { type: 'button', class: 'word', hidden: true, onclick: () => step() }, 'Undo');
  const kinds = h('div', { class: 'choice', role: 'radiogroup', 'aria-label': 'Kind' }, [['novel', 'Novel'], ['essay', 'Essay']].map(([id, name]) => h('button', { type: 'button', role: 'radio', 'data-id': id, onclick: () => { d.kind = id; kind(); } }, name)));
  const kind = () => kinds.querySelectorAll('button').forEach((b) => { const is = b.dataset.id === d.kind; b.setAttribute('aria-checked', String(is)); b.tabIndex = is ? 0 : -1; });
  kinds.addEventListener('keydown', (e) => { if (!/^Arrow/.test(e.key)) return; e.preventDefault(); d.kind = d.kind === 'novel' ? 'essay' : 'novel'; kind(); kinds.querySelector('[tabindex="0"]').focus(); });
  const fit = () => title.classList.toggle('long', title.value.length > 36);
  const prose = s => s.replace(/<!-- ax-word-start \d+ -->|<!-- Word(?: · [^\n]*?)? — .*? --><!-- ax-word-end \d+ [^\n]*? -->/g, '');
  const words = (p) => { if (!counted.has(p)) counted.set(p, wordsIn(prose(p.text))); return counted.get(p); };
  // A draft that is not cut yet is one line, from edge to edge of the window. It swells where the file you hold will fall.
  const thread = h('i', { class: 'bring-thread', 'aria-hidden': 'true' }); let held = .74;
  const lay = () => thread.isConnected && handLine(thread, 'draft', { at: [-.03, -.018, -.008, 0, .008, .018, .03].map((x) => held + x), size: 5.4 });
  /** Each chapter's line is as long as its words, and thick where its paragraphs are short. Drawn when it comes into sight. */
  let spun = new WeakMap(); const near = new IntersectionObserver((seen) => { for (const { target: el, isIntersecting } of seen) if (isIntersecting) { near.unobserve(el); const p = el._piece, gaps = gapsOf(p.text), few = Math.ceil(gaps.length / Math.max(1, el.clientWidth / 14)); handLine(el, 'c' + p.text.length, { at: gaps.filter((_, i) => i % few === 0).map(([x]) => x / p.text.length), size: 1.5 }); } }, { root: list });
  function lineOf(p, long) { const was = spun.get(p); if (was?._long === long) return was; const el = h('i', { class: 'bring-long', 'aria-hidden': 'true', style: { width: long } }); el._piece = p; el._long = long; spun.set(p, el); near.observe(el); return el; }
  /** Another theme. */
  const respin = () => { spun = new WeakMap(); for (const el of list.querySelectorAll('.bring-long')) { spun.set(el._piece, el); near.unobserve(el); near.observe(el); } };
  function draw() {
    if (!d) { root.className = 'page bringin even empty'; root.replaceChildren(h('div', { class: 'bring-none' }, h('h1', null, 'Your draft'), thread, h('div', { class: 'bring-ways' }, h('button', { type: 'button', class: 'primary', onclick: choose }, 'Choose a file'), h('button', { type: 'button', class: 'word', onclick: chooseFolder }, 'Bring in a folder')), said), file); lay(); return; }
    root.className = 'page bringin even'; title.value = d.title; fit(); by.value = d.byline || ''; kind();
    root.replaceChildren(h('aside', { class: 'bring-side', 'aria-label': 'Chapters' }, h('div', { class: 'bring-head' }, title, by, h('div', { class: 'bring-kind' }, kinds, h('button', { type: 'button', class: 'word', 'aria-haspopup': 'menu', 'aria-expanded': 'false', onkeydown: (e) => { if (e.key === 'ArrowDown') { e.preventDefault(); e.currentTarget.click(); } }, onclick: (e) => o.menu(e.currentTarget, [{ label: 'A file', act: choose }, { label: 'A folder', act: chooseFolder }]) }, 'Another draft'))), list, h('div', { class: 'bring-foot' }, d.warnings.length ? h('div', { class: 'bring-warn' }, d.warnings.map((w) => h('p', null, w))) : null, h('div', { class: 'bring-do' }, go, undo), said)), h('div', { class: 'bring-view' }, text, mark), file); pieces(); if (at) show(at);
  }
  function pieces(focus) {
    const all = d.pieces, most = Math.max(1, ...all.map(words)), top = text.scrollTop; at = Math.max(0, Math.min(all.length - 1, at)); let n = 0; const parts = d.parts.length ? new Map(d.parts.map((p) => [p.n, p.title])) : new Map(); let part = null; const out = [];
    all.forEach((p, i) => {
      if (parts.has(p.part) && p.part !== part) { part = p.part; out.push(h('div', { class: 'bring-part', role: 'presentation' }, parts.get(p.part))); } if (!p.out) n++; const no = p.out ? '' : n;
      const name = h('input', { type: 'text', value: p.title, placeholder: 'Chapter ' + no, 'aria-label': 'Name of chapter ' + (no || i + 1), autocomplete: 'off', onfocus: () => { typing = false; if (caret !== p) choose_(i, false); caret = p; }, onblur: (e) => { if (root.contains(e.relatedTarget)) caret = null; /* and not when you go to another window, or to Search, and back */ }, onclick: () => choose_(i, false), oninput: () => { typing = true; p.title = name.value; p.mine = false; const t = drawn.get(p)?.querySelector('h2'); if (t) t.textContent = p.title || 'Chapter ' + no; } });
      out.push(h('div', { class: 'bring-row' + (i === at ? ' on' : '') + (p.out ? ' out' : ''), role: 'listitem', 'data-i': i, onmousedown: (e) => { if (!e.target.closest('button, input')) e.preventDefault(); /* the rows keep still until you let go */ }, onclick: (e) => { if (!e.target.closest('button, input')) { choose_(i); name.focus({ preventScroll: true }); } } }, h('span', { class: 'bring-n' }, String(no)), name, h('span', { class: 'bring-w' }, many(words(p))), lineOf(p, (words(p) / most * 100).toFixed(2) + '%'),
        h('div', { class: 'bring-acts' }, i ? h('button', { type: 'button', onclick: () => change(join(all, i), i - 1) }, 'Join above') : null, h('button', { type: 'button', onclick: () => change(all.map((x) => x === p ? { ...p, out: !p.out } : x), i) }, p.out ? 'Bring back' : 'Leave out'))));
    });
    list.replaceChildren(...out); let k = 0; const now = all.map((p) => section(p, p.out ? 0 : ++k)), are = new Set(now); for (const el of [...text.children]) if (!are.has(el)) el.remove(); now.forEach((el, i) => { if (text.children[i] !== el) text.insertBefore(el, text.children[i] || null); }); to(top); go.textContent = n === 1 ? 'Bring in' : `Bring in ${n} chapters`; go.disabled = !n; undo.hidden = !back.length; if (focus) list.querySelector('.on input')?.focus({ preventScroll: true });
  }
  /** A picture as large as the page of the draft shows it, with its caption. */
  function plateOf(line) {
    const is = pictureIn(line), p = is && d.pictures.get(is.src); if (!p) return null;
    return h('p', { class: 'bring-plate' }, h('img', { src: p.url, alt: is.caption, draggable: 'false', style: `--w:${p.width};--r:${p.width / p.height}` }), is.caption || null);
  }
  function section(p, no) {
    let el = drawn.get(p); if (!el) {
      const numbers = noteNumbers(p.text), gaps = gapsOf(p.text), cuts = [[0, 0], ...gaps]; el = h('section', { class: 'bring-piece' }, h('h2'), p.text.trim() ? cuts.map(([, from], k) => { const s = prose(p.text.slice(from, gaps[k]?.[0] ?? p.text.length)), plate = plateOf(s), hd = /^#{1,6}\s+(.*)$/.exec(s.trim()), brk = !hd && /^\s*([*#•\-–—]\s*){1,5}$/.test(s); const b = plate || hd || brk ? null : blocksOf(s, numbers), x = plate || (hd || brk ? h('p', { class: hd ? 'hd' : 'brk' }, hd ? renderFormattedInline(hd[1], { open: true }) : s) : b.length === 1 && b[0].p ? h('p', null, b[0].p) : h('div', { class: 'bring-b' }, b.map((y) => (y.p ? h('p', null, y.p) : y)))); x._gap = k ? gaps[k - 1] : null; return x; }) : h('p', { class: 'bring-void' }, 'Empty')); drawn.set(p, el); el._piece = p;
    }
    el.querySelector('h2').textContent = p.title || (no ? 'Chapter ' + no : ''); el.classList.toggle('out', !!p.out); return el;
  }
  const change = (next, to = at, scroll = false) => { back.push({ pieces: d.pieces, at }); d.pieces = next; at = to; hide(); pieces(true); if (scroll) show(to); };
  function step() { if (busy) return; const was = back.pop(); if (!was) return; d.pieces = was.pieces; at = was.at; hide(); pieces(true); show(at); }
  const to = (y) => { text.scrollTop = y; put = text.scrollTop; };
  function show(i) { const el = text.children[i]; if (el) to(el.offsetTop + (i ? 2 : 0)); list.querySelector('.on')?.scrollIntoView({ block: 'nearest' }); }
  function choose_(i, scroll = true) { if (i !== at) { at = i; list.querySelectorAll('.bring-row').forEach((r) => r.classList.toggle('on', +r.dataset.i === i)); show(i); } else if (scroll) show(i); }

  // ---- the line that cuts: under the pointer, or moved with the arrows ----
  const hide = () => { line = null; mark.hidden = true; };
  function rule(p) { if (!p?._gap) return hide(); line = p; const r = p.getBoundingClientRect(), v = text.getBoundingClientRect(), before = p.previousElementSibling.getBoundingClientRect(); mark.hidden = false; mark.style.top = (before.bottom + r.top) / 2 - v.top + 'px'; mark.style.left = r.left - v.left + 'px'; mark.style.width = r.width + 'px'; if (knife.parentNode !== mark) mark.prepend(knife); if (!knife.firstChild) handLine(knife, 'cut', { size: 1.8 }); }
  const make = (p) => { const s = p.closest('section'), i = d.pieces.indexOf(s._piece), y = p.getBoundingClientRect().top, had = document.activeElement === text; if (i < 0) return; change(cut(d.pieces, i, p._gap), i + 1); const el = text.children[i + 1]; to(text.scrollTop + el.getBoundingClientRect().top - y + 40); if (had) text.focus({ preventScroll: true }); };
  text.addEventListener('pointermove', (e) => { const p = e.target.closest?.(BLOCK) || document.elementFromPoint(text.getBoundingClientRect().left + text.clientWidth / 2, e.clientY)?.closest(BLOCK); if (!p) return; const r = p.getBoundingClientRect(), up = e.clientY < r.top + r.height / 2; rule(up ? p : p.nextElementSibling); });
  root.addEventListener('pointerleave', hide); text.addEventListener('scroll', () => { if (dead || !root.isConnected) return; if (document.activeElement !== text) hide(); else if (line) rule(line); if (resized() || Math.abs(text.scrollTop - put) < 1) return; put = -1; const i = [...text.children].findLastIndex((s) => s.offsetTop - text.scrollTop < 60); if (i >= 0 && i !== at) { at = i; list.querySelectorAll('.bring-row').forEach((r) => { const is = +r.dataset.i === i; r.classList.toggle('on', is); if (is) r.scrollIntoView({ block: 'nearest' }); }); } }, { passive: true });
  text.addEventListener('keydown', (e) => {
    const by = { ArrowDown: 1, ArrowUp: -1 }[e.key]; if (by) { e.preventDefault(); const all = [...text.querySelectorAll(BLOCK)].filter((p) => p._gap), top = text.getBoundingClientRect().top, i = line ? all.indexOf(line) + by : Math.max(0, all.findIndex((p) => p.getBoundingClientRect().top > top + 40)); const p = all[Math.max(0, Math.min(all.length - 1, i))]; if (!p) return; const r = p.getBoundingClientRect(), v = text.getBoundingClientRect(); if (r.top < v.top + 90) text.scrollTop -= v.top + 90 - r.top; else if (r.top > v.bottom - 120) text.scrollTop += r.top - v.bottom + 220; rule(p); }
    else if (e.key === 'Enter' && line) { e.preventDefault(); make(line); } else if (e.key === 'Escape' && line) { e.preventDefault(); e.stopPropagation(); hide(); }
  });
  const toName = (i) => { const next = list.querySelector(`[data-i="${i}"] input`); if (next && i === at) show(i); next?.focus({ preventScroll: true }); return next; };
  // Another size of the window moves the words, and you have not. Its scroll may be told before the observer is.
  let size = ''; const resized = () => { const now = text.clientWidth + ' ' + text.clientHeight; if (now === size) return false; size = now; put = text.scrollTop; return true; };
  const sized = new ResizeObserver(() => { resized(); if (line && !mark.hidden) rule(line); }); sized.observe(text);
  const unlined = on('theme', () => { knife.replaceChildren(); if (line) rule(line); lay(); respin(); });
  list.addEventListener('keydown', (e) => {
    const row = e.target.closest('.bring-row'); if (!row) return; const i = +row.dataset.i, by = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (by && !e.altKey) { e.preventDefault(); toName(i + by)?.select(); } else if (e.key === 'Enter' && e.target.tagName === 'INPUT') { e.preventDefault(); toName(i + 1); } else if (e.key === 'Escape' && e.target.tagName === 'INPUT') { e.preventDefault(); e.stopPropagation(); text.focus({ preventScroll: true }); }
  });
  // Undo goes back through the cuts, unless you have just typed in a name: then it is the typing that is undone.
  function key(e) { const own = /^(INPUT|TEXTAREA)$/.test(e.target.tagName) && (typing || !list.contains(e.target)); if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !e.shiftKey && !e.altKey && d && !busy && back.length && !own) { step(); return true; } return false; }
  root.addEventListener('keydown', (e) => { if (key(e)) { e.preventDefault(); e.stopPropagation(); } });
  root.addEventListener('dragover', (e) => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); root.classList.add('over'); if (!d && Math.abs(e.clientX / innerWidth - held) > .01) { held = e.clientX / innerWidth; lay(); } } }); root.addEventListener('dragleave', (e) => { if (!root.contains(e.relatedTarget)) root.classList.remove('over'); }); root.addEventListener('drop', (e) => { root.classList.remove('over'); const f = e.dataTransfer.files[0], dir = [...e.dataTransfer.items].find((x) => x.kind === 'file')?.webkitGetAsEntry?.(); if (f || dir) { e.preventDefault(); read(dir?.isDirectory ? { name: dir.name, file: async () => projectIn(await inFolder(dir)) } : f); } });

  async function bring() {
    if (busy) return; busy = true; go.disabled = true; said.textContent = ''; root.classList.add('reading'); root.inert = true; /* what you changed now would not come along */ const chapters = d.pieces.filter((p) => !p.out).map(({ title, text, part, summary }) => ({ title, text, part, summary }));
    const draft = { title: d.title.trim() || 'Untitled', subtitle: d.subtitle, byline: d.byline, kind: d.kind, parts: d.parts, chapters }, named = [...d.pictures].filter(([src]) => chapters.some((c) => c.text.includes(`](${src})`))); let form = null;
    if (named.length) { form = new FormData(); form.append('draft', JSON.stringify(draft)); for (const [src, p] of named) form.append('picture', p.blob, src.slice(FOLDER.length)); }
    try { const { manuscript } = await o.api('POST', '/api/drafts/import', form || draft, { raw: !!form }); forget(kept); kept = null; back = []; at = 0; await o.done(manuscript); }
    catch (e) { root.inert = false; said.textContent = 'It could not be brought in. ' + e.message; go.disabled = false; if (!dead) go.focus({ preventScroll: true }); } finally { busy = false; root.classList.remove('reading'); }
  }
  draw(); return { key, read, focus: () => d ? list.querySelector('.on input') : root.querySelector('.primary'), get draft() { return d; }, destroy() { dead = true; unlined(); sized.disconnect(); near.disconnect(); root.remove(); } };
}
