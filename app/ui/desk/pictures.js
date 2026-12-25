// Pictures in a draft. A picture stands in the page as it will print, and its caption is written under it. It comes from
// a file you choose, drop or paste; a copy is kept beside the chapters. The line that holds it is never seen.
import { EditorState, Prec, Transaction } from '../vendor/codemirror/state.js';
import { EditorView, keymap } from '../vendor/codemirror/view.js';
import { altKey } from '../js/commands.js';
import { h, picture } from '../js/dom.js';
import { asShown } from '../studio/find.js';
import { pictureIn, turned } from '../studio/picture.js';
import { lines } from '../studio/setting.js';
import { bodyOf, indexAt, section, sectionOf } from '../studio/text.js';
import { nameIt, placeIn, spotFor } from './late.js';

const TAKEN = 'image/png,image/jpeg,image/gif,image/webp,image/avif,image/svg+xml,image/bmp', isPicture = (f) => /^image\//.test(f.type), addressOf = (id, name) => `/api/manuscripts/${encodeURIComponent(id)}/pictures/${encodeURIComponent(name)}`;
// The picture whose line this is: its caption stands from a to b in the text.
const on = (line) => { const p = pictureIn(line.text); return p && { ...p, line, a: line.from + p.a, b: line.from + p.b }; }, at = (st, pos) => on(st.doc.lineAt(pos));
const LARGE = '.ed-plate img.large';   // there is more of it to see than the page shows, by the rule of a book's pictures (reader/set.js)
const clamp = (p, pos) => Math.min(Math.max(pos, p.a), p.b), oneLine = (s) => s.replace(/\s*\n\s*/g, ' ');

// ---- what typing and deleting may not break ----
// A change that would cut a picture's line in two leaves the picture whole, and changes the words on either side.
const whole = EditorState.transactionFilter.of((tr) => {
  const st = tr.startState;
  if (tr.docChanged) {
    if (!tr.isUserEvent('input') && !tr.isUserEvent('delete')) return tr; const out = []; let odd = false, end = null;
    tr.changes.iterChanges((from, to, _a, _b, text) => {
      const p = at(st, from), q = at(st, to), insert = text.toString(), put = (from, to, insert = '') => { if (to > from || insert) { out.push({ from, to, insert }); end = [to, insert.length]; } };
      if ((!p && !q) || (p && from <= p.line.from && to >= p.line.to) && (to === p.line.to || !q || to >= q.line.to)) return put(from, to, insert);
      if (p && p.line.from === q?.line.from) { const a = clamp(p, from), b = clamp(p, to), now = oneLine(insert); odd ||= a !== from || b !== to || now !== insert; return put(a, b, now); }
      const first = p && from > p.line.from, last = q && to > q.line.from && to < q.b, near = q && to >= q.line.from && !last && to < q.line.to; if (!first && !last && !near) return put(from, to, insert); if (near && to === q.line.from && from === st.doc.lineAt(from).from && !insert) return put(from, to);
      odd = true; const words = first ? insert.replace(/^\n+/, '') : insert, start = first ? p.line.to : from, stop = last || to === q?.line.from ? q.line.from : near ? q.line.to : to, gap = (last || to === q?.line.from) && start < stop && !(start === st.doc.lineAt(start).from && !words);
      if (first) put(clamp(p, from), p.b); put(start, stop, (first ? '\n\n' : '') + words + (gap && !(first && !words) ? '\n\n' : '')); if (last) put(q.a, clamp(q, to));
    });
    if (!odd) return tr; const changes = st.changes(out), pos = end ? changes.mapPos(end[0], 1) : changes.mapPos(st.selection.main.head);
    return { changes, selection: { anchor: pos }, userEvent: tr.annotation(Transaction.userEvent), scrollIntoView: true };
  }
  if (!tr.selection || !tr.newSelection.main.empty) return tr; const pos = tr.newSelection.main.head, p = at(st, pos), to = p && clamp(p, pos); return p && to !== pos ? [tr, { selection: { anchor: to }, sequential: true }] : tr;
});

// ---- keys: Enter goes on under the picture, Backspace before its caption takes the picture and leaves the words ----
const said = (st, spec) => st.update({ scrollIntoView: true, ...spec }), caret = (st, pos) => said(st, { selection: { anchor: pos }, userEvent: 'select' });
const seen = (st, pos, way) => { if (way < 0) { const all = lines(st, pos, pos); return all.slice(0, -1).filter((x) => !x.hidden).at(-1); } for (let n = st.doc.lineAt(pos).number + 1; n <= st.doc.lines; n++) { const l = st.doc.line(n), x = lines(st, l.from, l.from).at(-1); if (!x.hidden) return x; } return null; };
function enter({ state: st, dispatch }) {
  const { from, to } = st.selection.main, p = at(st, from); if (!p || at(st, to)?.line.from !== p.line.from) return false;
  if (from === to && from === p.a && p.b > p.a) dispatch(said(st, { changes: { from: p.line.from, insert: '\n\n' }, selection: { anchor: p.line.from }, userEvent: 'structure' }));
  else dispatch(said(st, { changes: [{ from, to }, { from: p.line.to, insert: '\n\n' }], selection: { anchor: p.line.to - (to - from) + 2 }, userEvent: 'structure' }));
  return true;
}
const away = (st, p) => said(st, { changes: [{ from: p.line.from, to: p.a }, { from: p.b, to: p.line.to }], selection: { anchor: p.line.from }, userEvent: 'structure' });
const beside = (way) => ({ state: st, dispatch }) => {
  const r = st.selection.main; if (!r.empty) return false; const here = st.doc.lineAt(r.head), p = on(here);
  if (p) { if (p.a === p.b || (way < 0 && r.head === p.a)) { dispatch(away(st, p)); return true; } return way > 0 && r.head === p.b; }
  if (r.head !== (way < 0 ? here.from : here.to)) return false; const x = seen(st, r.head, way), q = x && !x.e && on(x.line); if (!q) return false; const pos = way < 0 ? q.b : q.a;
  if (here.text.trim()) dispatch(caret(st, pos)); else { const from = way < 0 ? q.line.to : here.from, to = way < 0 ? here.to : q.line.from; dispatch(said(st, { changes: { from, to }, selection: { anchor: way < 0 ? pos : pos - (to - from) }, userEvent: 'structure' })); }
  return true;
};

// ---- bringing one in ----
// Every export can hold PNG, JPEG and GIF as they are. Anything else you can see, and a photograph lying on its side, is drawn once more.
async function ready(file) {
  const bytes = new Uint8Array(await file.arrayBuffer()); if (/^image\/(png|gif)$/.test(file.type) || (file.type === 'image/jpeg' && !turned(bytes))) return file;
  const url = URL.createObjectURL(file), img = new Image();
  try {
    img.src = url; await img.decode(); const k = file.type === 'image/svg+xml' ? Math.max(1, 1600 / (img.naturalWidth || 1600)) : 1, c = h('canvas', { width: Math.round((img.naturalWidth || 1600) * k), height: Math.round((img.naturalHeight || 1200) * k) }), g = c.getContext('2d'); g.drawImage(img, 0, 0, c.width, c.height);
    let clear = file.type === 'image/svg+xml'; if (!clear && file.type !== 'image/jpeg') { const d = g.getImageData(0, 0, c.width, c.height).data; for (let i = 3; i < d.length && !clear; i += 4) clear = d[i] < 255; }
    const out = await new Promise((r) => c.toBlob(r, clear ? 'image/png' : 'image/jpeg', .92)); if (!out) throw new Error('It is too large.'); return out;
  } finally { URL.revokeObjectURL(url); }
}

// Where you let go; beside the words, it is the line at that height. The editor remembers how high its lines are, and may not have seen yet that they moved: the line that is under the pointer decides.
function under(view, x, y) {
  const c = view.contentDOM.getBoundingClientRect(); x = Math.min(Math.max(x, c.left + 8), c.right - 8);
  const el = document.elementFromPoint(x, y)?.closest('.cm-line'), line = el && view.contentDOM.contains(el) && view.state.doc.lineAt(view.posAtDOM(el)), pos = view.posAtCoords({ x, y }, false); return !line || (pos >= line.from && pos <= line.to) ? pos : line.to;
}

const open = new Map();   // the pictures of the draft that is open, by its id

// room: { id, api, root, view(), scale(), say(text, act), toast(text) once the draft is left }
export function makePictures(room) {
  const sizes = new Map(), coming = new Set(), work = new Set(); let dead = false, saved = null;
  // How large they are is learned before the page is set, when there are any.
  async function learn(doc) { let any = false; for (const l of doc.iterLines()) if ((any = !!pictureIn(l))) break; if (!any) return; const r = await fetch(`/api/manuscripts/${encodeURIComponent(room.id)}/pictures`).then((x) => x.json()).catch(() => null); for (const x of r?.pictures || []) sizes.set(x.name, [x.width, x.height]); }
  // The picture as it stands in the page. Its size is known before it is there, so the lines under it do not move.
  function draw(name, view) {
    const box = h('span', { class: 'ed-plate' }), img = picture(addressOf(room.id, name), { draggable: 'false' }), size = sizes.get(name);
    // The editor makes it anew when you come to its caption: what is known of it is there at once, so that a second press finds it.
    const keep = ([w, k]) => { box.style.setProperty('--w', w); box.style.setProperty('--h', k); img.classList.add('sized'); img.classList.toggle('large', Math.max(w, k) > 640); }; if (size) keep(size);
    let pressed = false; img.addEventListener('mousedown', (e) => { pressed = !e.button && !e.shiftKey && img.matches(LARGE) && (view.state.readOnly || !!img.closest('.ed-at')); if (pressed) e.preventDefault(); }); img.addEventListener('click', () => { if (pressed) nearer(img, view); });
    img.addEventListener('load', () => { const is = [img.naturalWidth, img.naturalHeight]; if (is[0] && is[1]) { sizes.set(name, is); keep(is); } /* as it is seen, also when it was turned */ if (!dead) view.requestMeasure(); });
    img.addEventListener('error', () => { box.classList.add('gone'); box.replaceChildren(name + ' is missing'); if (!dead) view.requestMeasure(); }, { once: true });
    box.append(img); return box;
  }
  // Looked at closely, as a picture in a book is. Pressed once the caret goes to its caption, as anywhere on the page; pressed again it comes nearer.
  let plate = null; const drawnNear = async () => { plate ||= import('../reader/plate.js').then((m) => dead ? null : m.makePlate({ host: room.root, scale: room.scale, onClose: (from) => { const v = from.tagName === 'IMG' ? room.view() : EditorView.findFromDOM(from); if (v) v.focus(); else from.focus({ preventScroll: true }); } }), () => null); return plate = await plate; };
  async function nearer(img, view) {
    if (!await drawnNear()) return; if (!img.isConnected) img = view.dom.querySelector('.ed-at ' + LARGE); if (!img) return; const p = at(view.state, view.posAtDOM(img)); plate.show(img, { said: p ? asShown(p.line, p.a, p.b).replace(/\[\^[^\]\s]+\]|<!--.*?-->/g, '').trim() : '', lang: view.contentDOM.lang });
  }
  /** The one whose caption you are in, or else the one in sight. */
  async function look() { const box = document.activeElement?.closest('.cm-scroller') || room.view().scrollDOM; if (!await drawnNear()) return; const img = box.querySelector('.ed-at ' + LARGE) || plate.inSight(box, LARGE); if (img) nearer(img, EditorView.findFromDOM(box)); }
  const back = () => { if (plate?.open) { plate.close(true); room.view()?.focus(); } }, key = (e) => { if (!plate?.open) return false; if (altKey(e) === 'z') { plate.close(); return true; } return !e.ctrlKey && !e.metaKey && !e.altKey && plate.key(e); };
  // It stands after the paragraph the caret was in when you brought it, or where that one is empty. The caret goes to its caption, unless you have gone on.
  function put(src, place) {
    const view = room.view(), st = view.state, s = section(st, indexAt(st, place.at)); if (s?.kind !== 'chapter') throw new Error('Its place is gone.'); const follow = st.selection.main.head === place.at; let line = st.doc.lineAt(Math.max(s.body, place.at)); const blank = !line.text.trim();
    while (!blank && line.to < s.end && line.number < st.doc.lines && st.doc.line(line.number + 1).text.trim()) line = st.doc.line(line.number + 1);
    const from = blank ? line.from : line.to, before = st.sliceDoc(Math.max(s.body, from - 2), from), after = st.sliceDoc(line.to, Math.min(s.end, line.to + 2)), lead = from === s.body || before === '\n\n' ? '' : before.endsWith('\n') ? '\n' : '\n\n', tail = !after || after === '\n\n' ? '' : after.startsWith('\n') ? '\n' : '\n\n';
    const all = [...coming], next = all.slice(all.indexOf(place) + 1).filter((q) => q.at >= s.body && q.at <= (blank ? line.to : from) && !/\n[ \t]*\n/.test(st.sliceDoc(Math.min(q.at, from), from)));   // those you brought to the same paragraph later stand under this one
    view.dispatch({ changes: { from, to: blank ? line.to : from, insert: `${lead}![](${src})${tail}` }, ...(follow ? { selection: { anchor: from + lead.length + 2 }, effects: EditorView.scrollIntoView(from + lead.length + 2, { y: 'end', yMargin: 96 }), scrollIntoView: true } : {}), userEvent: 'structure' }); place.at = from + lead.length + 2; for (const q of next) q.at = place.at;
  }
  const bring = (files) => { const w = bringing(files).finally(() => work.delete(w)); work.add(w); return w; };
  // You have left the draft. What it had is saved first.
  async function late(kept, place) {
    await saved; for (let i = 0; open.get(room.id) && !open.get(room.id).take(kept, place.was); i++) { if (i > 200) throw new Error(''); await new Promise((r) => setTimeout(r, 50)); }
    if (!open.has(room.id)) await nameIt(room, place.was, kept.src); place.was = { ...place.was, words: `![](${kept.src})` };
  }
  function take(kept, was) {
    const view = room.view(); if (!view) return false; const s = sectionOf(view.state, 'chapter', was.n); if (!s) throw new Error('Its chapter is gone.'); sizes.set(kept.name, [kept.width, kept.height]);
    const { at, insert } = spotFor(bodyOf(view.state, s), was, kept.src); view.dispatch({ changes: { from: s.body + at, insert }, userEvent: 'structure' }); return true;
  }
  async function bringing(files) {
    const view = room.view(), s = section(view.state, indexAt(view.state, view.state.selection.main.head)); if (s?.kind !== 'chapter') return room.say('A part has no text of its own.'); const place = { at: view.state.selection.main.head }; coming.add(place); view.focus();   // now, and not when it has come: you may be in Find by then
    for (const file of files) {
      try {
        const body = await ready(file), r = await fetch(`/api/manuscripts/${encodeURIComponent(room.id)}/pictures?name=${encodeURIComponent(file.name || '')}`, { method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body }), kept = await r.json(); if (!r.ok) throw new Error(kept.error); if (dead) { await late(kept, place); continue; }
        sizes.set(kept.name, [kept.width, kept.height]); put(kept.src, place);
      } catch (e) { (dead ? room.toast : room.say)?.(`${file.name || 'The picture'} could not be brought in.${/^(The source image|InvalidState|EncodingError)/.test(e.name + e.message) || !e.message ? '' : ' ' + e.message}`); }
    }
    coming.delete(place);
  }
  const field = h('input', { type: 'file', accept: TAKEN, multiple: true, hidden: true, 'aria-hidden': 'true', onchange: () => { const files = [...field.files]; field.value = ''; if (files.length) bring(files); } }); room.root.append(field);
  const over = (e) => { if (![...e.dataTransfer.types].includes('Files')) return false; e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; return true; };
  const drop = (e, view) => { const files = [...e.dataTransfer.files]; if (!files.length) return false; e.preventDefault(); const some = files.filter(isPicture); if (!some.length) { room.say('Only pictures can be put in the page.'); return true; } const pos = under(view, e.clientX, e.clientY); view.dispatch({ selection: { anchor: pos } }); bring(some); return true; };
  // The margins of the page take a picture too. What lies over it (a panel, an older version, the book beside it) does not, nor a conversation in the margin.
  const margin = (what) => (e) => { const view = room.view(); if (view && !dead && !e.defaultPrevented && e.target.closest?.('.writing-page') && !e.target.closest('.desk-then, .dlg, .summon')) what(e, view); }; room.root.addEventListener('dragover', margin(over)); room.root.addEventListener('drop', margin(drop));
  const extensions = [whole, EditorView.updateListener.of((u) => { if (u.docChanged) for (const p of coming) p.at = u.changes.mapPos(p.at, -1); /* you go on writing there, and it does not go along */ }), Prec.highest(keymap.of([{ key: 'Enter', run: enter }, { key: 'Shift-Enter', run: enter }, ...['Backspace', 'Mod-Backspace', 'Alt-Backspace'].map((key) => ({ key, run: beside(-1) })), ...['Delete', 'Mod-Delete', 'Alt-Delete'].map((key) => ({ key, run: beside(1) }))])),
    Prec.high(EditorView.domEventHandlers({
      paste(e) { const files = [...e.clipboardData.files].filter(isPicture); if (!files.length || e.clipboardData.getData('text/plain')) return false; e.preventDefault(); bring(files); return true; },
      dragover: over, drop,
    }))];
  const me = { take }; open.set(room.id, me); const still = () => (work.size ? Promise.all([...work]) : null);
  return {
    extensions, learn, draw, bring, still, choose: () => field.click(), look, back, key,
    // before: what is still being saved of the draft. -> what is still being brought in, or null
    leave(before) { if (open.get(room.id) === me) open.delete(room.id); saved = Promise.resolve(before).catch(() => {}); const st = room.view()?.state; if (st && !dead) for (const p of coming) { const s = section(st, indexAt(st, p.at)); p.was = { n: s.n, ...placeIn(bodyOf(st, s), p.at - s.body) }; } dead = true; return still(); },
    destroy() { this.leave(saved); field.remove(); plate?.destroy?.(); },
  };
}
