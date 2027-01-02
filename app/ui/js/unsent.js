/* Words the archive does not have yet: a manuscript's, and notes in the margins of books. This browser keeps them
   (ui/studio/draft.js, ui/reader/unsaved.js). From here they are sent as soon as the archive answers, wherever you are, and
   until then the bar says that there are some. */
import { A, api, putNote, refresh } from './archive.js';
import { announce } from './pieces.js';
import { state } from './state.js';
import { allEntries } from '../reader/unsaved.js';
import { planKeeper } from '../studio/plan-keeper.js';

const MANUSCRIPT = 'alexandria.unsaved.', NOTES = 'alexandria.unsaved-notes', AGAIN = [2000, 5000, 15000, 30000];
const local = window.localStorage, told = () => dispatchEvent(new Event('ax:unsaved'));
let timer = 0, tries = 0, sending = false, both = null; // both: the manuscript in which a chapter was changed elsewhere too
const tried = new Map(); // what could not be sent, as it was: { how, raw }

const rawOf = notes => notes.map(x => x.raw).join('\n');
function left() {
  const out = [], notes = allEntries(local), last = (notes.find(x => x.w.conflict) || notes.at(-1))?.w;
  if (last) out.push({ key: NOTES, raw: rawOf(notes), notes: true, to: '#reader/' + last.textId, name: A.get(last.textId)?.title });
  for (let i = 0; i < local.length; i++) {
    const key = local.key(i); if (!key?.startsWith(MANUSCRIPT)) continue;
    const raw = local.getItem(key); let it = null; try { it = JSON.parse(raw); } catch { /* cut short */ }
    if (it?.order && !it.clean) { const id = key.slice(MANUSCRIPT.length).split(' ')[0]; out.push({ key, raw, id, to: '#studio/' + id, name: A.manuscripts.find(m => m.id === id)?.title }); }
  }
  for (const p of planKeeper.storedPendingEntries(local)) {
    out.push({
      key: p.key,
      raw: p.raw,
      plan: true,
      id: p.msId,
      to: `#studio/${p.msId}/${String(p.n).padStart(2, '0')}?panel=plan`,
      name: A.manuscripts.find(m => m.id === p.msId)?.title,
    });
  }
  return out;
}
// A book on the page, in the Reader or beside a draft, sends the notes that are left itself, and says so when it cannot.
const reading = () => state.route?.surface === 'reader' || (state.route?.surface === 'studio' && !!document.querySelector('.desk-beside:not([hidden]) .book'));
const isOpen = x => {
  const { surface, arg } = state.route || {};
  if (x.notes) return reading();
  if (surface !== 'studio' || String(arg || '').split('/')[0] !== x.id) return false;
  return x.plan ? !/^[^/]+\/(?:home|table|letters)(?:\/|$)/.test(String(arg || '')) : true;
};

let said = '', saying = 0;
/** The same aloud: once, not at every attempt, after the name of the place you came to; and once more when all of it has arrived. */
function tell(words) {
  if (words === said) return;
  const arrived = !words && said.startsWith('Not saved') && !left().some(x => tried.has(x.key)); // what you are writing just now is on its way as always
  said = words; clearTimeout(saying);
  if (words || arrived) saying = setTimeout(announce, 900, words || 'Saved.');
}

/** The word in the bar: only where the place itself does not say it, and only once sending has failed. */
function draw() {
  const el = document.getElementById('unsent'), x = left().find(y => ['no', 'refused'].includes(tried.get(y.key)?.how) && !isOpen(y));
  if (both && isOpen({ id: both })) both = null;
  el.hidden = !x && !both; if (el.hidden) { tell(''); return; }
  el.textContent = x ? 'Not saved' : 'Both texts kept'; el.href = x ? x.to : '#studio/' + both;
  const draft = !x && A.manuscripts.find(m => m.id === both)?.title;
  el.title = x ? (x.name ? x.name + ': ' : '') + 'words that are kept in this window' : (draft ? draft + ': a' : 'A') + ' chapter was changed somewhere else, and both texts are there';
  tell(el.textContent + '. ' + el.title);
}

/** You have come to a place: what the one you left could not send is sent from here. */
export function drawUnsent() { draw(); if (!timer && left().some(x => !isOpen(x) && !tried.has(x.key))) timer = setTimeout(send, 1500); }

async function one(x) {
  if (x.plan) return planKeeper.recoverStoredPending(x.key, { api, local });
  if (!x.notes) return (await import('../studio/unsent.js')).sendLeft(x.key, { api, local, onKept: told });
  if (reading()) return { how: 'open' };
  const { makeKeep } = await import('../reader/keep.js');
  await makeKeep({ A, api, local, remember: (action, a) => putNote(a.id, action === 'remove' ? null : a), unsaved: told }).recover();
  // A note that was changed somewhere else too waits for you, in the book: both texts are shown there.
  const rest = allEntries(local); return { raw: rawOf(rest), how: !rest.length ? 'sent' : rest.every(x => x.w.conflict) ? 'refused' : 'no' };
}
async function send() {
  clearTimeout(timer); timer = 0; if (sending) { timer = setTimeout(send, 1500); return; } sending = true; let again = false, sent = false;
  try {
    for (const x of left()) {
      const was = tried.get(x.key); if (was && was.raw === x.raw && ['refused', 'gone'].includes(was.how)) continue; // asking again would not help
      let r; try { r = await one(x); } catch (e) { console.error(e); r = { how: 'no' }; }
      if (r.how === 'sent' || r.how === 'open') tried.delete(x.key); else tried.set(x.key, { how: r.how, raw: r.raw ?? x.raw });
      if (r.both) both = x.id; sent ||= r.how === 'sent' && !x.notes; again ||= r.how === 'no';
    }
  } finally { sending = false; }
  draw(); if (sent) refresh();
  if (again) timer ||= setTimeout(send, AGAIN[Math.min(tries++, AGAIN.length - 1)]); else tries = 0;
}

/** Try once to deliver any unsaved local copy of this manuscript. Returns true when none remains. */
export async function flushUnsent(msId) {
  const pending = left().filter(x => !x.notes && x.id === msId);
  if (!pending.length) return true;
  let ok = true, sent = false;
  for (const x of pending) {
    let r;
    try { r = await one(x); } catch { r = { how: 'no' }; }
    if (r.how === 'sent') { tried.delete(x.key); sent = true; }
    else { tried.set(x.key, { how: r.how, raw: r.raw ?? x.raw }); ok = false; }
    if (r.both) both = x.id;
  }
  draw();
  if (sent) refresh();
  return ok;
}

/** Looks for such words now, and whenever some are kept, the connection is back or you come back to the window. */
export function startUnsent() {
  timer = setTimeout(send, 1500); // the place that opens first sends its own
  addEventListener('ax:unsaved', () => { draw(); timer ||= setTimeout(send, 1500); });
  for (const back of ['online', 'focus']) addEventListener(back, () => { if (left().length) send(); });
}
