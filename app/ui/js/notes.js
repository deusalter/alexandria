/* Editing and deleting a note from outside the Reader. */
// ================= YOUR MEMORY -> YOUR NOTES IN BOOKS ACTIONS =================
export function noteActionButtons(a, opts = {}) {
  const notify = () => {
    if (typeof opts.onChanged === 'function') opts.onChanged();
    else redraw();
  };

  const editBtn = h('button', {
    type: 'button',
    class: 'live-note-act',
    onclick: () => openInlineEdit(),
  }, 'Edit');

  const delBtn = h('button', {
    type: 'button',
    class: 'live-note-act live-note-del',
    onclick: async () => {
      delBtn.disabled = true;
      editBtn.disabled = true;
      delBtn.textContent = 'Removing…';
      try {
        await api('DELETE', '/api/annotations/' + encodeURIComponent(a.id));
        await refresh();
        notify();
        toast('Removed.');
      } catch (err) {
        delBtn.disabled = false;
        editBtn.disabled = false;
        delBtn.textContent = 'Delete';
        const msg = (err && err.message) || 'Could not delete note.';
        toast(msg);
        const row = wrap.closest('.hn');
        if (row) {
          let errEl = row.querySelector(':scope > .live-note-err');
          if (!errEl) {
            errEl = h('div', { class: 'live-note-err label' });
            row.append(errEl);
          }
          errEl.textContent = msg;
          errEl.hidden = false;
        }
      }
    },
  }, 'Delete');

  const wrap = h('span', { class: 'live-note-acts' }, editBtn, delBtn);

  function openInlineEdit() {
    const row = wrap.closest('.hn');
    if (!row) return;
    const existing = row.querySelector('.live-hn-edit');
    if (existing) {
      const t = existing.querySelector('textarea');
      if (t) t.focus();
      return;
    }

    const origNoteP = row.querySelector(':scope > p.mk-you');
    const actionsBar = row.querySelector(':scope > .live-hn-actions');
    if (origNoteP) origNoteP.hidden = true;
    wrap.hidden = true;

    const ta = h('textarea', {
      class: 'note-input live-hn-input',
      rows: 3,
      placeholder: 'Your note…',
      'aria-label': 'Edit note',
    });
    ta.value = a.note || '';
    const errEl = h('div', { class: 'live-note-err label', hidden: true });
    let saving = false;

    const closeForm = () => {
      form.remove();
      if (origNoteP) origNoteP.hidden = false;
      wrap.hidden = false;
    };

    const doSave = async () => {
      if (saving) return;
      const val = ta.value.trim();
      if (!val) {
        errEl.textContent = 'Write a note first, or use Delete to remove.';
        errEl.hidden = false;
        ta.focus();
        return;
      }
      saving = true;
      ta.disabled = true;
      saveBtn.disabled = true;
      cancelBtn.disabled = true;
      saveBtn.textContent = 'Saving…';
      errEl.hidden = true;
      try {
        const patch = (a.kind === 'mark' || a.kind === 'highlight')
          ? { kind: 'note', note: val }
          : { note: val };
        await api('PATCH', '/api/annotations/' + encodeURIComponent(a.id), patch);
        await refresh();
        notify();
        toast('Note saved.');
      } catch (err) {
        saving = false;
        ta.disabled = false;
        saveBtn.disabled = false;
        cancelBtn.disabled = false;
        saveBtn.textContent = 'Save';
        errEl.textContent = (err && err.message) || 'Could not update note.';
        errEl.hidden = false;
        ta.focus();
      }
    };

    const saveBtn = h('button', { type: 'button', class: 'live-note-save', onclick: () => doSave() }, 'Save');
    const cancelBtn = h('button', { type: 'button', class: 'live-note-cancel', onclick: () => closeForm() }, 'Cancel');
    const form = h('div', { class: 'live-hn-edit' },
      ta,
      errEl,
      h('div', { class: 'live-note-bar' }, saveBtn, cancelBtn)
    );

    ta.addEventListener('keydown', e => {
      if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); e.stopPropagation(); doSave(); }
      else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeForm(); }
    });

    if (actionsBar) actionsBar.before(form);
    else row.append(form);
    ta.focus();
    ta.setSelectionRange(ta.value.length, ta.value.length);
  }

  return wrap;
}
})();
