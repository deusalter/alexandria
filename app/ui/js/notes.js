/* Your marks and notes: saving, changing and removing them, and the form they are written in. */
import { api, putNote } from './archive.js';
import { h } from './dom.js';
import { toast } from './pieces.js';

const url = id => '/api/annotations/' + encodeURIComponent(id);
const put = res => { const a = res.annotation || res; putNote(a.id, a); };
/** Each of these writes to the archive, then shows it here. They fail with a sentence that can be shown. */
export const addNote = fields => api('POST', '/api/annotations', fields).then(put);
export const changeNote = (id, fields) => api('PATCH', url(id), fields).then(put);
export const removeNote = id => api('DELETE', url(id)).then(() => putNote(id, null));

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
  };
}

/** Edit and Delete for a note in a list. row holds the words in .mk-you and these buttons in .live-hn-actions;
    done() draws the list again. */
export function noteActions(a, row, done) {
  const error = noteError();
  const edit = noteButton('Edit', () => {
    const words = row.querySelector(':scope > .mk-you');
    const show = on => { acts.hidden = !on; if (words) words.hidden = !on; };
    const form = noteForm({
      value: a.note || '', label: 'Edit note', placeholder: 'Your note…', cls: 'live-hn-input', empty: 'Write a note first, or use Delete to remove.',
      cancel: () => { box.remove(); show(true); edit.focus(); },
      save: async note => { await changeNote(a.id, a.note ? { note } : { kind: 'note', note }); done(); toast('Note saved.'); },
    });
    const box = h('div', { class: 'live-hn-edit' }, form.parts);
    show(false);
    row.querySelector(':scope > .live-hn-actions').before(box);
    form.focus();
  });
  const del = noteButton('Delete', () => {
    row.append(error);
    whileBusy({ button: del, doing: 'Removing…', controls: [edit, del], error, changed: () => {} },
      async () => { await removeNote(a.id); done(); toast('Removed.'); });
  }, 'live-note-act live-note-del');
  const acts = h('span', { class: 'live-note-acts' }, edit, del);
  return acts;
}
