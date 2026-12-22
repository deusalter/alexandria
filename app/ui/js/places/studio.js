/* Studio: your manuscripts, saved as you write. Your words are backed up in this window before every save,
   and offered back if a save never reached the archive. */
import { A, WINDOW, api, chapterSaved, defaultChapter, firstChapterOf, putChapter, refresh } from '../archive.js';
import { openAsk } from '../ask.js';
import { emit } from '../bus.js';
import { h } from '../dom.js';
import { hand } from '../hand.js';
import { answersFor, closePage, followScroll, layoutMargins, readingPage, selectionBar, settle } from '../page.js';
import { go, lastText, openTarget } from '../router.js';

let writeIn = null; // the chapter just made: its editor takes the focus when it opens

const unitOf = ms => (/^essays?$/.test(ms.kind) ? 'Essay' : 'Chapter');
const countWords = text => (text.trim() ? A.wordCount(text) : 0);
const chapterUrl = (ms, n) => '/api/manuscripts/' + encodeURIComponent(ms.id) + '/chapters/' + encodeURIComponent(n);
/** Makes an empty chapter and opens it. */
async function makeChapter(ms, n, opts, still = () => true) {
  const { chapter } = await api('PUT', chapterUrl(ms, n), { title: unitOf(ms) + ' ' + n, text: '' });
  await refresh();
  if (!still()) return;
  writeIn = chapter.id;
  go('#studio/' + chapter.id, opts);
}
function chapterTextToMarkdown(ch) {
  if (!ch) return '';
  if (Array.isArray(ch.text)) return ch.text.join('\n\n');
  if (ch.text != null) return String(ch.text);
  if (Array.isArray(ch.opening)) return ch.opening.join('\n\n');
  if (ch.opening != null) return String(ch.opening);
  return '';
}
function splitParagraphs(text) {
  const norm = String(text || '').replace(/\r\n/g, '\n');
  if (!norm.length) return [];
  return norm.split('\n\n');
}
const numberOf = ch => (ch.n != null && String(ch.n).trim() !== '' ? ch.n : parseInt(ch.id.split('/').pop(), 10) || 1);

// ---------- sessionStorage draft backup ----------
function draftKey(chId) {
  return 'alexandria.draft.' + chId;
}
function readDraft(chId) {
  try {
    const raw = sessionStorage.getItem(draftKey(chId));
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && typeof parsed.text === 'string') return parsed;
  } catch (e) {}
  return null;
}
// Chapters whose last words the server has not confirmed yet. Their draft stays until it has.
const unconfirmed = new Set();
function writeDraft(chId, draft) {
  try {
    sessionStorage.setItem(draftKey(chId), JSON.stringify(draft));
  } catch (e) {}
}
/** The server has these words. The draft may go, unless newer ones have been typed since. */
function confirmed(chId, title, text) {
  const kept = readDraft(chId);
  if (kept && (kept.text !== text || kept.title !== title)) return;
  unconfirmed.delete(chId);
  clearDraft(chId);
}
function clearDraft(chId) {
  try {
    sessionStorage.removeItem(draftKey(chId));
  } catch (e) {}
}

// ---------- the sentence the caret is in: what a question is about when nothing is selected ----------
function sentenceAtCaret(text, offset) {
  const src = String(text || '');
  if (!src.trim()) return '';
  const pos = Math.max(0, Math.min(src.length, offset || 0));

  // Bound to the paragraph around the caret
  let pStart = src.lastIndexOf('\n\n', Math.max(0, pos - 1));
  pStart = pStart < 0 ? 0 : pStart + 2;
  let pEnd = src.indexOf('\n\n', pos);
  pEnd = pEnd < 0 ? src.length : pEnd;

  let para = src.slice(pStart, pEnd);
  let rel = pos - pStart;
  if (!para.trim()) {
    // Caret on a blank line: fall back to the first non-empty paragraph
    const first = src.split(/\n{2,}/).find(p => p.trim());
    if (!first) return '';
    para = first;
    rel = 0;
  }

  const before = para.slice(0, rel);
  const after = para.slice(rel);
  const stopRe = /[.!?](?:\s+|$)|[\n\r]+/g;
  let sStart = 0;
  for (const m of before.matchAll(stopRe)) {
    sStart = m.index + m[0].length;
  }
  const afterMatch = after.match(/[.!?](?:\s+|$)|[\n\r]+/);
  const sEnd = afterMatch ? rel + afterMatch.index + (/[.!?]/.test(afterMatch[0][0]) ? 1 : 0) : para.length;

  let q = para.slice(sStart, sEnd).trim();
  if (!q) q = para.trim();

  const words = q.split(/\s+/).filter(Boolean);
  if (words.length > 24) {
    const caretWords = para.slice(sStart, rel).trim().split(/\s+/).filter(Boolean).length;
    const from = Math.max(0, Math.min(words.length - 18, caretWords - 9));
    q = words.slice(from, from + 18).join(' ');
  }
  return q.trim();
}

// ---------- reusable manuscript creation form ----------
function buildManuscriptForm(opts) {
  const compact = Boolean(opts && opts.compact);
  const onCancel = opts && opts.onCancel;
  let kind = 'novel';
  let submitting = false;

  const titleIn = h('input', {
    type: 'text',
    class: 'live-ms-title',
    placeholder: 'Manuscript title',
    'aria-label': 'Manuscript title',
    autocomplete: 'off',
  });

  const novelBtn = h('button', {
    type: 'button',
    class: 'live-kind-btn on',
    'data-kind': 'novel',
    'aria-pressed': 'true',
    onclick: () => setKind('novel'),
  }, 'Novel');

  const essayBtn = h('button', {
    type: 'button',
    class: 'live-kind-btn',
    'data-kind': 'essay',
    'aria-pressed': 'false',
    onclick: () => setKind('essay'),
  }, 'Essay');

  function setKind(next) {
    if (submitting) return;
    kind = next;
    novelBtn.classList.toggle('on', kind === 'novel');
    novelBtn.setAttribute('aria-pressed', kind === 'novel' ? 'true' : 'false');
    essayBtn.classList.toggle('on', kind === 'essay');
    essayBtn.setAttribute('aria-pressed', kind === 'essay' ? 'true' : 'false');
  }

  const createBtn = h('button', { type: 'submit', class: 'live-action' }, 'Create');
  const cancelBtn = h('button', {
    type: 'button',
    class: 'live-btn-quiet',
    onclick: () => { if (!submitting && onCancel) onCancel(); },
  }, 'Cancel');
  const status = h('span', { class: 'label live-ms-status', role: 'status', 'aria-live': 'polite' }, '');

  const form = h('form', {
    class: 'live-ms-form' + (compact ? ' is-compact' : ''),
    onsubmit: async e => {
      e.preventDefault();
      if (submitting) return;
      const title = titleIn.value.trim();
      if (!title) {
        status.textContent = 'Enter a title first.';
        status.classList.add('is-error');
        titleIn.focus();
        return;
      }
      submitting = true;
      titleIn.disabled = true;
      novelBtn.disabled = true;
      essayBtn.disabled = true;
      createBtn.disabled = true;
      cancelBtn.disabled = true;
      status.classList.remove('is-error');
      status.textContent = 'Creating…';

      try {
        const res = await api('POST', '/api/manuscripts', { title, kind });
        const made = res.manuscript || res;
        await refresh();
        const first = firstChapterOf(A.get(made.id));
        if (!first) return await makeChapter(made, 1);
        writeIn = first.id;
        go('#studio/' + first.id);
      } catch (err) {
        submitting = false;
        titleIn.disabled = false;
        novelBtn.disabled = false;
        essayBtn.disabled = false;
        createBtn.disabled = false;
        cancelBtn.disabled = false;
        status.classList.add('is-error');
        status.textContent = (err && err.message) || 'Could not create manuscript.';
        titleIn.focus();
      }
    },
    onkeydown: e => {
      if (e.key === 'Escape' && !submitting && onCancel) {
        e.preventDefault();
        e.stopPropagation();
        onCancel();
      }
    },
  },
    h('div', { class: 'live-ms-fields' },
      titleIn,
      h('div', { class: 'live-kind-toggle', role: 'group', 'aria-label': 'Manuscript kind' }, novelBtn, essayBtn)
    ),
    h('div', { class: 'live-ms-actions' }, createBtn, h('button', { type: 'button', class: 'live-btn-quiet', onclick: () => { if (!submitting) go('#bring-in'); } }, 'Bring in a draft'), cancelBtn, status)
  );

  return { form, titleIn };
}

// ---------- empty state when no manuscripts exist ----------
function renderEmptyStudio(main) {
  const page = h('div', { class: 'page reading studio live-studio-empty' });
  const formHost = h('div', { class: 'live-ms-host', hidden: true });
  const bringIn = h('a', { class: 'live-btn-quiet', href: '#bring-in' }, 'Bring in a draft');
  let startBtn = null;

  function closeForm() {
    formHost.hidden = true;
    formHost.innerHTML = '';
    if (startBtn) {
      startBtn.hidden = false;
      bringIn.hidden = false;
      startBtn.focus();
    }
  }

  function openForm() {
    formHost.innerHTML = '';
    const built = buildManuscriptForm({ compact: false, onCancel: closeForm });
    formHost.append(built.form);
    formHost.hidden = false;
    if (startBtn) startBtn.hidden = true;
    bringIn.hidden = true;
    built.titleIn.focus();
  }

  startBtn = h('button', {
    type: 'button',
    class: 'live-action',
    onclick: openForm,
  }, 'Start a manuscript');

  const empty = h('div', { class: 'live-empty live-studio-empty-box' },
    h('p', { class: 'live-empty-line' }, 'No manuscripts yet.'),
    startBtn,
    bringIn,
    formHost
  );

  page.append(empty);
  main.append(h('div', { class: 'scroller' }, page));
}

// ---------- a manuscript with no chapter yet gets its first ----------
function openFirstChapter(main, ms) {
  const line = h('p', { class: 'live-empty-line' }), again = h('div', { class: 'live-ms-actions', hidden: true }, h('button', { type: 'button', class: 'live-action', onclick: () => run() }, 'Retry'));
  const page = h('div', { class: 'page reading studio live-studio-empty' }, h('div', { class: 'live-empty live-studio-empty-box' }, line, again));
  main.append(h('div', { class: 'scroller' }, page));
  const run = async () => {
    again.hidden = true; line.textContent = 'Opening ' + ms.title + '…';
    try { await makeChapter(ms, 1, { replace: true }, () => page.isConnected); } catch (e) {
      line.textContent = 'Could not create ' + unitOf(ms).toLowerCase() + ' 1 — ' + e.message; again.hidden = false;
    }
  };
  run();
}

// ---------- the place ----------
/** The manuscript and chapter an address opens: { ms, ch }. ch is null when the manuscript has none. */
function whatToOpen(arg) {
  for (const id of [arg, lastText('studio'), defaultChapter()]) {
    const x = id && A.get(id);
    if (x && x.manuscriptId) return { ms: A.get(x.manuscriptId), ch: x };
    if (x && x.chapters) return { ms: x, ch: firstChapterOf(x) };
  }
  return { ms: A.manuscripts[0], ch: firstChapterOf(A.manuscripts[0]) };
}

export function mount(main, r, ctx) {
  if (!A.manuscripts.length) { renderEmptyStudio(main); return { focus: () => main.querySelector('.live-action') }; }
  const { ms, ch } = whatToOpen(r.arg);
  if (!ch) { openFirstChapter(main, ms); return {}; }
  const chN = numberOf(ch), unit = unitOf(ms);

  const P = readingPage('studio');
  P.title = ch.title || (unit + ' ' + chN);

  // ---------- header (.text-head) ----------
  const serverTitle = ch.title || (unit + ' ' + chN);
  const serverText = chapterTextToMarkdown(ch);
  const recovered = readDraft(ch.id);
  const hasRecovered = Boolean(
    recovered && (
      recovered.text !== serverText ||
      (typeof recovered.title === 'string' && recovered.title !== serverTitle)
    )
  );
  if (recovered && !hasRecovered && !unconfirmed.has(ch.id)) clearDraft(ch.id);

  const initialTitle = hasRecovered && typeof recovered.title === 'string' ? recovered.title : serverTitle;
  const initialText = hasRecovered ? recovered.text : serverText;

  const titleInput = h('textarea', {
    rows: 1,
    class: 'text-title live-ch-title',
    placeholder: unit + ' ' + chN,
    'aria-label': 'Chapter title',
  });
  titleInput.value = initialTitle;
  const resizeTitle = () => {
    if (!titleInput.isConnected) return;
    titleInput.style.height = 'auto';
    titleInput.style.height = Math.max(40, titleInput.scrollHeight) + 'px';
  };

  const newMsHost = h('div', { class: 'live-desk-form-host', hidden: true });
  let newMsBtn = null;

  function closeNewMsStrip(returnFocus) {
    newMsHost.hidden = true;
    newMsHost.innerHTML = '';
    if (newMsBtn) {
      newMsBtn.setAttribute('aria-expanded', 'false');
      if (returnFocus) newMsBtn.focus();
    }
    if (P.body.isConnected) layoutMargins(P);
  }

  function toggleNewMsStrip() {
    if (!newMsHost.hidden) {
      closeNewMsStrip(true);
      return;
    }
    newMsHost.innerHTML = '';
    const built = buildManuscriptForm({ compact: true, onCancel: () => closeNewMsStrip(true) });
    newMsHost.append(built.form);
    newMsHost.hidden = false;
    if (newMsBtn) newMsBtn.setAttribute('aria-expanded', 'true');
    if (P.body.isConnected) layoutMargins(P);
    built.titleIn.focus();
  }

  newMsBtn = h('button', {
    type: 'button',
    class: 'live-desk-new',
    'aria-expanded': 'false',
    onclick: toggleNewMsStrip,
  }, '+ New manuscript');

  const msLinks = h('div', { class: 'desk label' },
    ...A.manuscripts.map(m => h('a', {
      href: openTarget(m.id),
      class: m.id === ms.id ? 'on' : '',
    }, m.title)),
    newMsBtn
  );

  const head = h('header', { class: 'text-head' },
    h('div', { class: 'running label' }, `${ms.title} · ${ms.kind || 'manuscript'}`),
    h('div', { class: 'chap label' }, `${unit} ${chN}`),
    titleInput,
    msLinks,
    newMsHost
  );
  P.col.append(head);

  // ---------- recovery notice (if unsaved draft existed in sessionStorage) ----------
  let recoveryBar = null;
  if (hasRecovered) {
    recoveryBar = h('div', { class: 'live-recovery label', role: 'status' },
      h('span', { class: 'live-recovery-msg' }, 'Recovered unsaved text — not yet saved.'),
      h('button', {
        type: 'button',
        class: 'live-retry-btn',
        onclick: () => saveNow('manual'),
      }, 'Save now')
    );
    P.col.append(recoveryBar);
  }

  // ---------- editor textarea ----------
  const ed = h('textarea', {
    class: 'manuscript mk-you live-editor',
    spellcheck: 'true',
    'aria-label': 'Chapter text',
    'data-block': ch.id,
    placeholder: 'Begin writing…',
  });
  ed.value = initialText;
  P.col.append(ed);

  // ---------- footer: live word count + quiet save mark ----------
  const wordsEl = h('span', { class: 'wc' });
  const saveMark = h('span', { class: 'live-save-mark', role: 'status', 'aria-live': 'polite' });
  P.col.append(h('div', { class: 'end label studio-foot' }, wordsEl, saveMark, h('a', { href: '#questions/' + ms.id }, 'Questions'), h('a', { href: '#sources' }, 'Sources'), h('a', { href: '#export/' + ms.id }, 'Export')));

  function updateWordCount() {
    wordsEl.textContent = countWords(ed.value).toLocaleString() + ' words';
  }
  updateWordCount();

  // ---------- right margin: chapter list + New chapter ----------
  const chLinkTitleById = Object.create(null);

  const list = h('div', { class: 'chapters' },
    h('div', { class: 'label' }, ms.title),
    ...(ms.chapters || []).map(c => {
      const titleSpan = h('span', { class: 'chl-title' }, c.title || (unit + ' ' + numberOf(c)));
      chLinkTitleById[c.id] = titleSpan;
      return h('a', {
        href: '#studio/' + c.id,
        class: 'chl' + (c.status ? ' st-' + c.status : '') + (c.id === ch.id ? ' on' : ''),
        'data-ch-id': c.id,
      },
        h('span', { class: 'cn' }, numberOf(c)),
        ' ',
        titleSpan,
        c.status ? h('span', { class: 'label' }, ' ' + c.status) : null
      );
    })
  );

  const newChStatus = h('div', { class: 'label live-new-ch-status', hidden: true });
  const newChBtn = h('button', {
    type: 'button',
    class: 'live-new-ch-btn',
    onclick: async () => {
      newChBtn.disabled = true;
      newChStatus.hidden = true;
      newChStatus.textContent = '';
      if (dirty) {
        try { await saveNow('before-new-chapter'); } catch (e) {}
      }
      const nextN = (ms.chapters || []).reduce((m, c) => Math.max(m, Number(c.n) || 0), 0) + 1;
      try {
        await makeChapter(ms, nextN);
      } catch (err) {
        newChBtn.disabled = false;
        newChStatus.hidden = false;
        newChStatus.textContent = (err && err.message) || ('Could not create ' + unit.toLowerCase() + '.');
        if (P.body.isConnected) layoutMargins(P);
      }
    },
  }, '+ New ' + unit.toLowerCase());
  list.append(newChBtn, newChStatus);

  if (hand.layout.chapters === 'folded') {
    P.page.classList.add('chapters-folded');
    const foldBtn = h('button', {
      type: 'button',
      class: 'ch-fold-btn',
      'aria-expanded': 'false',
      onclick: () => {
        const open = list.classList.toggle('expanded');
        foldBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
        foldBtn.textContent = open ? 'Chapters · fold' : 'Chapters · folded — open';
        layoutMargins(P);
      },
    }, 'Chapters · folded — open');
    list.prepend(foldBtn);
  }
  P.right.append(list);

  // ---------- left margin: what agents answered about this chapter ----------
  P.items.right.push({ el: list, anchor: head });
  for (const g of answersFor(to => [to.ref, to.textId, to.block].some(id => id === ch.id || String(id).startsWith(ch.id + '#')))) {
    P.left.append(g.el);
    P.items.left.push({ el: g.el, anchor: ed, agent: g.agent, summons: g.id });
  }
  if (hand.layout.glosses === 'folded') P.page.classList.add('glosses-folded');

  // ---------- mount into .scroller ----------
  const sc = h('div', { class: 'scroller' }, P.page);
  main.append(sc);

  // ---------- auto-resize textarea without scroll jumps ----------
  function resizeEditor() {
    if (!ed.isConnected) return;
    const prevScroll = sc.scrollTop;
    ed.style.height = '0px';
    const nextH = Math.max(ed.scrollHeight + 4, 320);
    ed.style.height = nextH + 'px';
    if (sc.scrollTop !== prevScroll) sc.scrollTop = prevScroll;
  }
  resizeEditor();
  requestAnimationFrame(() => { resizeTitle(); resizeEditor(); });
  document.fonts.ready.then(() => requestAnimationFrame(() => { resizeTitle(); resizeEditor(); }));
  addEventListener('resize', resizeEditor);

  // ---------- autosave & zero-data-loss state machine ----------
  let dirty = hasRecovered || unconfirmed.has(ch.id);
  let saving = false;
  let saveQueued = false;
  let editVersion = hasRecovered ? 1 : 0;
  let inFlightVersion = -1;
  let saveTimer = null;
  let nextTry = 2000; // after a failed save: 2 s, then twice as long each time, at most 30 s
  let quietTimer = null;
  let tornDown = false;

  function setSaveStatus(state, errorMessage) {
    if (!saveMark.isConnected) return;
    saveMark.classList.remove('is-error', 'is-saving', 'is-saved');
    saveMark.innerHTML = '';
    if (state === 'saving') {
      saveMark.classList.add('is-saving');
      saveMark.textContent = 'Saving…';
    } else if (state === 'saved') {
      saveMark.classList.add('is-saved');
      saveMark.textContent = 'Saved';
    } else if (state === 'error') {
      saveMark.classList.add('is-error');
      const reason = errorMessage || 'Could not reach the local server.';
      saveMark.append(
        document.createTextNode(`Not saved — ${reason} Text kept here.`),
        ' ',
        h('button', {
          type: 'button',
          class: 'live-retry-btn',
          onclick: () => saveNow('manual'),
        }, 'Retry')
      );
    }
  }

  // The archive may have been read again since this page was drawn: then A holds another object for this chapter.
  let left = null; // your last words, when you left before the server had them
  function took(words, opts) {
    Object.assign(ch, words);
    putChapter(ch.id, words, opts);
    for (const m of new Set([ms, A.get(ms.id)])) if (m && Array.isArray(m.chapters)) m.words = m.chapters.reduce((sum, c) => sum + (Number(c.words) || 0), 0);
  }

  async function saveNow(reason) {
    clearTimeout(saveTimer);
    saveTimer = null;
    if (tornDown) return;
    if (!dirty && reason !== 'manual') return;

    if (saving) {
      saveQueued = true;
      return;
    }

    const snapVersion = editVersion;
    const snapRawTitle = titleInput.value;
    const snapTitle = snapRawTitle.trim() || ch.title || (unit + ' ' + chN);
    const snapText = ed.value;

    // Always back up to sessionStorage before sending
    writeDraft(ch.id, { title: snapRawTitle, text: snapText, savedAt: Date.now() });

    unconfirmed.add(ch.id);
    saving = true;
    saveQueued = false;
    inFlightVersion = snapVersion;
    if (reason !== 'again') setSaveStatus('saving');

    try {
      const res = await api('PUT', chapterUrl(ms, chN), { title: snapTitle, text: snapText });
      saving = false;
      inFlightVersion = -1;
      if (tornDown) { confirmed(ch.id, snapRawTitle, snapText); if (editVersion === snapVersion) chapterSaved(ch.id, left); return; }

      if (editVersion === snapVersion && !saveQueued) {
        // Update in-memory corpus object without re-rendering or moving cursor
        const savedTitle = (res && res.chapter && res.chapter.title) || snapTitle;
        const savedWords = (res && typeof res.words === 'number') ? res.words : countWords(snapText);
        took({ title: savedTitle, text: splitParagraphs(snapText), hasFullText: true, words: savedWords }, { saved: true });
        if (chLinkTitleById[ch.id]) {
          chLinkTitleById[ch.id].textContent = savedTitle;
        }
        P.title = savedTitle;
        emit('archive:changed', { changes: [{ kind: 'chapter', action: 'change', id: ch.id }] });

        dirty = false;
        confirmed(ch.id, snapRawTitle, snapText);
        if (recoveryBar && recoveryBar.isConnected) {
          recoveryBar.remove();
          recoveryBar = null;
          if (P.body.isConnected) layoutMargins(P);
        }
        setSaveStatus('saved');
        nextTry = 2000;
      } else {
        // More edits arrived while in flight: keep backup and run follow-up save if still mounted
        dirty = true;
        if (!tornDown) {
          writeDraft(ch.id, { title: titleInput.value, text: ed.value, savedAt: Date.now() });
          if (!saveTimer) saveNow('queued');
        }
      }
    } catch (err) {
      saving = false;
      inFlightVersion = -1;
      if (tornDown) return; // the draft was kept on leaving, and is sent again on coming back
      dirty = true;
      saveQueued = false;
      // Keep all text in editor AND keep sessionStorage backup
      writeDraft(ch.id, { title: titleInput.value, text: ed.value, savedAt: Date.now() });
      // A try nobody asked for leaves the notice as it is, so its button keeps the focus.
      if (reason !== 'again' || !saveMark.classList.contains('is-error')) setSaveStatus('error', err && err.message);
      // The server answered that it will not take them: asking again would not help.
      if (err && err.status >= 400 && err.status < 500) return;
      clearTimeout(saveTimer);
      saveTimer = setTimeout(() => saveNow('again'), nextTry);
      nextTry = Math.min(nextTry * 2, 30000);
    }
  }

  function scheduleAutosave() {
    dirty = true;
    editVersion++;
    P.title = titleInput.value.trim() || ch.title || (unit + ' ' + chN);
    writeDraft(ch.id, { title: titleInput.value, text: ed.value, savedAt: Date.now() });
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => saveNow('debounce'), 800);
  }

  function flushOnLeave() {
    clearTimeout(saveTimer);
    saveTimer = null;
    if (!dirty) return;
    const snapRawTitle = titleInput.value;
    const snapTitle = snapRawTitle.trim() || ch.title || (unit + ' ' + chN);
    const snapText = ed.value;
    writeDraft(ch.id, { title: snapRawTitle, text: snapText, savedAt: Date.now() });
    unconfirmed.add(ch.id);

    // Optimistically update in-memory chapter so immediate navigation keeps latest words
    took(left = { title: snapTitle, text: splitParagraphs(snapText), hasFullText: true, words: countWords(snapText) });
    emit('archive:changed', { changes: [{ kind: 'chapter', action: 'change', id: ch.id }] });

    // Skip duplicate PUT if the exact same version is already in flight
    if (saving && inFlightVersion === editVersion) return;

    const payload = JSON.stringify({ title: snapTitle, text: snapText });
    try {
      fetch(chapterUrl(ms, chN), {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', 'X-Alexandria-Client': WINDOW },
        body: payload,
        keepalive: payload.length <= 60000,
        cache: 'no-store',
      }).then(res => {
        if (res.ok) { confirmed(ch.id, snapRawTitle, snapText); chapterSaved(ch.id, left); }
      }).catch(() => {});
    } catch (e) {}
  }

  // Drawn again while its last words were still on their way: make sure that they arrived.
  if (dirty && !hasRecovered) saveTimer = setTimeout(() => { if (unconfirmed.has(ch.id)) saveNow('again'); else if (!editVersion) dirty = false; }, 800);

  ed.addEventListener('input', () => {
    updateWordCount();
    resizeEditor();
    scheduleAutosave();
    document.body.classList.add('quiet');
    clearTimeout(quietTimer);
    quietTimer = setTimeout(() => document.body.classList.remove('quiet'), 2400);
  });

  ed.addEventListener('blur', () => {
    if (dirty) saveNow('blur');
  });

  titleInput.addEventListener('input', () => {
    if (titleInput.value.includes('\n')) titleInput.value = titleInput.value.replace(/\r?\n/g, ' ');
    resizeTitle();
    scheduleAutosave();
  });

  titleInput.addEventListener('blur', () => {
    if (dirty) saveNow('blur');
  });

  titleInput.addEventListener('keydown', e => {
    if (e.key === 'Enter') {
      e.preventDefault();
      ed.focus();
    }
  });

  const onBeforeUnload = e => {
    if (dirty || saving) {
      writeDraft(ch.id, { title: titleInput.value, text: ed.value, savedAt: Date.now() });
      e.preventDefault();
      e.returnValue = '';
    }
  };
  window.addEventListener('beforeunload', onBeforeUnload);

  // ---------- what is selected, for a question ----------
  P.getEditorSelection = () => ({ quote: ed.value.slice(ed.selectionStart, ed.selectionEnd).trim() || sentenceAtCaret(ed.value, ed.selectionStart), block: ch.id, textId: ch.id });
  P.selbar = selectionBar(P, [['@', 'Ask an agent', openAsk]]);
  let pointer = null; // where the selection was let go, to stand the bar there
  const showBar = () => {
    const quote = document.activeElement === ed ? ed.value.slice(ed.selectionStart, ed.selectionEnd).trim() : '';
    emit('selection', { page: P, quote });
    if (!quote) return P.selbar.hide();
    const page = P.page.getBoundingClientRect(), box = ed.getBoundingClientRect();
    const x = pointer ? pointer.x : box.left + box.width / 2, y = pointer ? pointer.y - 2 : Math.max(box.top, sc.getBoundingClientRect().top + 52);
    P.selbar.at(x - page.left, y - page.top - 44);
  };
  ed.addEventListener('mouseup', e => { pointer = { x: e.clientX, y: e.clientY }; showBar(); });
  ed.addEventListener('keyup', () => { pointer = null; showBar(); });
  ed.addEventListener('blur', () => P.selbar.hide());
  document.addEventListener('selectionchange', showBar);

  settle(P);
  followScroll(P, sc, ch.id);
  P.cleanups.push(() => {
    tornDown = true;
    clearTimeout(quietTimer);
    document.body.classList.remove('quiet');
    flushOnLeave();
    removeEventListener('beforeunload', onBeforeUnload);
    removeEventListener('resize', resizeEditor);
    document.removeEventListener('selectionchange', showBar);
  });

  // ---------- keys ----------
  const ids = ms.chapters.map(c => c.id), step = by => { if (ids.length > 1) go('#studio/' + ids[(ids.indexOf(ch.id) + by + ids.length) % ids.length]); };
  ctx.onKey([']'], () => step(1));
  ctx.onKey(['['], () => step(-1));
  ctx.onKey(['Enter'], () => ed.focus());
  if (writeIn === ch.id) { writeIn = null; requestAnimationFrame(() => { if (ed.isConnected) ed.focus(); }); }
  return { page: P, destroy: () => closePage(P), focus: () => ed };
}
