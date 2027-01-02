/* Your marks and notes: saving, changing and removing them, and the form they are written in. */
import { A, api, putNote } from './archive.js';
import { h } from './dom.js';
import { sayUndo } from './mind/undo.js';
import { nowhere, toast } from './pieces.js';
import { state } from './state.js';
import { dropEntry, keepEntry } from '../reader/unsaved.js';

const url = id => '/api/annotations/' + encodeURIComponent(id);
const put = res => { const a = res.annotation || res; putNote(a.id, a); return a; };
/** Each of these writes to the archive, then shows it here. They fail with a sentence that can be shown. */
export const addNote = fields => api('POST', '/api/annotations', fields).then(put);
export const changeNote = (id, fields) => api('PATCH', url(id), fields).then(put);
export const removeNote = (id, rev) => api('DELETE', url(id) + (rev ? '?rev=' + encodeURIComponent(rev) : '')).then(res => { putNote(id, null); return res; });
export const restoreNote = (id, fields) => api('POST', url(id) + '/restore', fields).then(put);

const removedNotes = [];
window.addEventListener('hashchange', () => {
  if (!location.hash.startsWith('#human-memory')) removedNotes.length = 0;
});

async function restoreRemoved(entry) {
  if (!entry || entry.restored) return false;
  entry.restored = true;
  const idx = removedNotes.indexOf(entry);
  if (idx >= 0) removedNotes.splice(idx, 1);
  const t = document.getElementById('toast');
  if (t) t.hidden = true;
  try {
    if (entry.trash && entry.id) {
      await restoreNote(entry.id, { trash: entry.trash, ...(entry.workId ? { workId: entry.workId } : {}) });
    } else {
      entry.key ||= 'undo-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8);
      await addNote({ ...entry.kept, key: entry.key });
    }
    entry.done?.();
    return true;
  } catch (e) {
    entry.restored = false;
    removedNotes.push(entry);
    sayUndo((e && e.message) || 'It could not be brought back.', () => restoreRemoved(entry));
    return false;
  }
}

document.addEventListener('keydown', e => {
  if (e.defaultPrevented || !(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey) return;
  if (e.key.toLowerCase() !== 'z') return;
  if (state.route?.surface !== 'human-memory') return;
  const t = e.target;
  if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
  for (let i = removedNotes.length - 1; i >= 0; i--) {
    if (!removedNotes[i].restored) {
      e.preventDefault();
      restoreRemoved(removedNotes[i]);
      return;
    }
  }
});

export const noteButton = (label, onclick, cls = 'live-note-act') => h('button', { type: 'button', class: cls, onclick }, label);
/** The line under a note that says what went wrong. */
export const noteError = () => h('div', { class: 'live-note-err label', hidden: true });

/** Runs work once, with every control off and button saying what is happening. If it fails, everything is
    as it was and the reason is shown. */
export async function whileBusy({ button, doing, controls, error, changed }, work) {
  if (button.disabled) return;
  const was = button.textContent;
  controls.forEach(c => { c.disabled = true; });
  button.textContent = doing; error.hidden = true;
  try { await work(); } catch (e) {
    controls.forEach(c => { c.disabled = false; });
    button.textContent = was;
    error.textContent = e.message; error.hidden = false;
    changed();
  }
}

/** The form a note is written in. Enter saves, Shift+Enter starts a line, Esc cancels.
    save(words) and remove() return promises; changed() is called when the form changes height.
    Returns { parts, focus }: the parts to put in the note, in order. */
export function noteForm({ value = '', label, placeholder = '', rows = 3, cls = '', empty, saveLabel = 'Save', cancelLabel = 'Cancel', save, cancel, remove, changed = () => {} }) {
  const text = h('textarea', { class: ('note-input ' + cls).trim(), rows, placeholder, 'aria-label': label });
  text.value = value;
  const error = noteError();
  const busy = (button, doing, work) => whileBusy({ button, doing, controls, error, changed }, work);
  const submit = () => {
    const words = text.value.trim();
    if (words) return busy(saving, 'Saving…', () => save(words));
    error.textContent = empty; error.hidden = false; changed(); text.focus();
  };
  const saving = noteButton(saveLabel, submit, 'live-note-save');
  const removing = remove && noteButton('Remove mark', () => busy(removing, 'Removing…', remove), 'live-note-act live-note-del');
  const cancelling = noteButton(cancelLabel, cancel, 'live-note-cancel');
  const controls = [text, saving, removing, cancelling].filter(Boolean);
  text.addEventListener('keydown', e => {
    if (e.isComposing) return;
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); e.stopPropagation(); submit(); }
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); cancel(); }
  });
  return {
    parts: [text, error, h('div', { class: 'live-note-bar' }, controls.slice(1))],
    focus() { text.focus(); text.setSelectionRange(text.value.length, text.value.length); },
    words: () => text.value.trim(),
  };
}

let keep = null, sends = null;
const local = window.localStorage, me = 'left-' + Math.random().toString(36).slice(2), told = () => dispatchEvent(new Event('ax:unsaved'));
const keeper = () => import('../reader/keep.js').then(m => (keep ||= m.makeKeep({ A, api, local, unsaved: told })));
const has = (a, fields) => { Object.assign(a, fields); if (A.get(a.id)) putNote(a.id, fields); };
/** Words you left in a form go into the archive. Until they are there this window keeps them, and unsent.js sends them again. */
function sendLeft(a, note) {
  const words = { textId: a.textId, block: a.target ?? a.block, start: a.start, end: a.end, quote: a.quote, further: a.further, note, ...(a.rev ? { rev: a.rev } : {}) };
  if (!keep) {
    // What keeps them has not come yet, and the window may close before it does: they wait as those of a window that is gone.
    const key = me + ' ' + a.id, stays = keepEntry(local, key, { ...words, id: a.id, from: me, at: Date.now() });
    return keeper().then(() => { sendLeft(a, note); dropEntry(local, key); }, e => (stays ? told() : toast(e.message)));
  }
  const was = { note: a.note || '', kind: a.kind }, kind = a.note ? {} : { kind: 'note' }; // a mark becomes a note
  keep.put(a.id, words);
  has(a, { note, ...kind }); // what is drawn meanwhile shows it
    const send = () => {
      const fields = { note, ...kind, ...(a.rev ? { rev: a.rev } : {}) };
      const req = api('PATCH', url(a.id), fields, { keepalive: note.length < 15000 });
      return (keep ? keep.fly(req) : req).then(res => {
        const saved = res.annotation;
        if (keep && keep.words(a.id, a) === note) keep.drop(a.id, null, a);
        has(a, a.note === note ? saved : { rev: saved.rev }); // you may have written more meanwhile
      }, () => {
        if (a.note === note) has(a, was); // as the archive has it: by that it is known that yours are still to be sent
        told();
      });
    };
    const next = sends ? sends.then(send) : send();
    sends = keep ? keep.during(next) : next;
    const cur = sends;
    cur.finally(() => { if (sends === cur) sends = null; });
}

/** The list is drawn again after what you did, a moment later: the keyboard goes on from the button found() names, unless you
    have gone to something else meanwhile. */
function goOn(row, found, until = performance.now() + 2000) {
  const to = row.isConnected ? null : found();
  if (to) { if (nowhere()) to.focus({ preventScroll: true }); } else if (performance.now() < until) setTimeout(() => goOn(row, found, until), 30);
}
const buttonOf = (id, cls) => document.querySelector(`[data-id="${CSS.escape(id)}"] ${cls}`);

async function copyPlain(text) {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch { /* fall through */ }
  }
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.setAttribute('readonly', '');
  ta.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0';
  document.body.append(ta);
  ta.select();
  let ok = false;
  try { ok = document.execCommand('copy'); } catch { /* ignore */ }
  ta.remove();
  return ok;
}

/** Copy, Edit and Delete for a note in a list. row holds the words in .mk-you and these buttons in .live-hn-actions;
    done() draws the list again. */
export function noteActions(a, row, done) {
  const error = noteError();
  const quote = String(a.quote || a.text || '').trim();
  const copy = quote
    ? noteButton('Copy', async () => {
        if (await copyPlain(quote)) toast('Copied.');
        else toast('Could not copy.');
      }, 'live-note-act live-note-copy')
    : null;
  const edit = noteButton('Edit', () => {
    let words = row.querySelector(':scope > .mk-you');
    const show = on => { acts.hidden = !on; if (words) words.hidden = !on; };
    let over = false;
    const close = () => { box.remove(); show(true); };
    const form = noteForm({
      value: a.note || '', label: 'Edit note', placeholder: 'Your note…', cls: 'live-hn-input', empty: 'Write a note first, or use Delete to remove.',
      cancel: () => { over = true; close(); edit.focus(); },
      save: async note => {
        over = true; const { rev } = a;
        try { await changeNote(a.id, a.note ? { note } : { kind: 'note', note }); } catch (e) { over = false; if (box.isConnected) throw e; over = true; return sendLeft(a.rev === rev ? a : { ...a, rev }, note); } // you have gone elsewhere: it is kept, and sent again; what you wrote there since is not written over
        done(); goOn(row, () => buttonOf(a.id, '.live-note-edit')); toast('Note saved.');
      },
      changed: () => form.focus(), // what went wrong is said below it
    });
    const box = h('div', { class: 'live-hn-edit' }, form.parts);
    // What you typed is kept when you leave without a word, as everywhere else. Only Cancel and Esc drop it.
    const left = () => {
      const note = form.words();
      if (over || !note || note === (a.note || '')) return;
      over = true;
      if (!words) row.querySelector(':scope > .live-hn-actions').before(words = h('p', { class: 'mk-you' }));
      words.textContent = note;
      sendLeft(a, note);
      // What you are pressing stays under the pointer until you let go.
      if (document.querySelector(':active')) addEventListener('pointerup', () => setTimeout(close), { once: true });
      else close();
    };
    const going = () => { left(); if (over || !box.isConnected) { for (const e of ['hashchange', 'pagehide']) removeEventListener(e, going); document.removeEventListener('visibilitychange', onVis); } };
    const onVis = () => {
      if (document.visibilityState !== 'hidden') return;
      if (over || !box.isConnected) { document.removeEventListener('visibilitychange', onVis); return; }
      const note = form.words();
      if (!note || note === (a.note || '')) return;
      sendLeft(a, note);
    };
    for (const e of ['hashchange', 'pagehide']) addEventListener(e, going);
    document.addEventListener('visibilitychange', onVis);
    box.addEventListener('focusout', e => { if (!box.contains(e.relatedTarget) && document.activeElement !== e.target) left(); }); // not when only the window is left
    box.addEventListener('mousedown', e => { if (!e.target.closest('textarea, button')) e.preventDefault(); });
    keeper().catch(() => {});
    show(false);
    row.querySelector(':scope > .live-hn-actions').before(box);
    form.focus();
  }, 'live-note-act live-note-edit');
  const del = noteButton('Delete', () => {
    row.append(error);
    whileBusy({ button: del, doing: 'Removing…', controls: [copy, edit, del].filter(Boolean), error, changed: () => {} }, async () => {
      let res;
      try {
        res = await removeNote(a.id, a.rev);
      } catch (e) {
        if (e && e.status === 409 && e.data?.annotation) {
          putNote(a.id, e.data.annotation);
          done();
          toast('This note changed elsewhere. The newer version is shown.');
          return;
        }
        throw e;
      }
      const entry = { id: a.id, trash: res?.trash || null, workId: res?.workId || a.workId || null, done, restored: false };
      removedNotes.push(entry);
      const all = [...document.querySelectorAll('.live-note-del')], i = all.indexOf(del), next = (all[i + 1] || all[i - 1])?.closest('[data-id]')?.dataset.id;
      done();
      goOn(row, () => (next ? buttonOf(next, '.live-note-del') : document.getElementById('main')));
      sayUndo(a.note ? 'Note removed.' : 'Mark removed.', () => restoreRemoved(entry));
    });
  }, 'live-note-act live-note-del');
  const acts = h('span', { class: 'live-note-acts' }, copy, edit, del);
  return acts;
}
