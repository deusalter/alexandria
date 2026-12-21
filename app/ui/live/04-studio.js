/* Alexandria live Studio: real Markdown chapter editor, debounced autosave, manuscript & chapter creation. */
(function () {
  'use strict';
  if (!window.AX || !window.AX.live || !window.AX.live.active) return;

  const A = window.ALEXANDRIA;
  const AX = window.AX;
  const live = AX.live;
  const { h, date } = AX;

  let pendingFocusChapterId = null;
  let studioRenderSeq = 0;

  // ---------- helpers ----------
  function isEssayKind(kind) {
    return kind === 'essay' || kind === 'essays';
  }
  function chapterUnit(kind) {
    return isEssayKind(kind) ? 'Essay' : 'Chapter';
  }
  function countWords(text) {
    const s = String(text || '').trim();
    if (!s) return 0;
    if (typeof A.wordCount === 'function') return A.wordCount(s);
    return s.split(/\s+/).filter(Boolean).length;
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
  function chapterNumberOf(ch) {
    if (ch && ch.n != null && String(ch.n).trim() !== '') return ch.n;
    if (ch && typeof ch.id === 'string' && ch.id.includes('/')) {
      const n = parseInt(ch.id.split('/').pop(), 10);
      if (!isNaN(n) && n > 0) return n;
    }
    return 1;
  }
  function firstChapterOf(ms) {
    const chs = (ms && ms.chapters) || [];
    return chs.find(c => c.hasFullText || (c.text && c.text.length)) || chs[0] || null;
  }
  function manuscriptHref(ms) {
    const ch = firstChapterOf(ms);
    return '#studio/' + (ch ? ch.id : ms.id);
  }

  // ---------- sessionStorage draft backup ----------
  function draftKey(chId) {
    return 'alexandria.draft.' + chId;
  }
  function readDraft(chId) {
    try {
      const raw = sessionStorage.getItem(draftKey(chId));
      if (!raw) return null;
      try {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object' && typeof parsed.text === 'string') return parsed;
        if (typeof parsed === 'string') return { text: parsed };
      } catch (e) {
        return { text: raw };
      }
    } catch (e) {}
    return null;
  }
  function writeDraft(chId, draft) {
    try {
      sessionStorage.setItem(draftKey(chId), JSON.stringify(draft));
    } catch (e) {}
  }
  function clearDraft(chId) {
    try {
      sessionStorage.removeItem(draftKey(chId));
    } catch (e) {}
  }
  function draftMatches(draft, rawTitle, text) {
    if (!draft || draft.text !== text) return false;
    if (typeof draft.title === 'string' && typeof rawTitle === 'string' && draft.title !== rawTitle) return false;
    return true;
  }

  // ---------- per-chapter serialized save queue ----------
  const chapterSaveQueues = Object.create(null);

  function getChapterQueue(chId) {
    if (!chapterSaveQueues[chId]) {
      chapterSaveQueues[chId] = {
        chain: Promise.resolve(),
        pendingCount: 0,
        latestEnqueued: null,
        listeners: new Set(),
      };
    }
    return chapterSaveQueues[chId];
  }

  function isChapterSaving(chId) {
    const q = chapterSaveQueues[chId];
    return Boolean(q && q.pendingCount > 0);
  }

  function notifyChapterQueue(chId, event) {
    const q = chapterSaveQueues[chId];
    if (!q) return;
    q.listeners.forEach(fn => {
      try { fn(event); } catch (e) {}
    });
  }

  function commitConfirmedSave(chId, msId, savedTitle, savedText, savedWords, savedRevision) {
    const curCh = A.get(chId);
    if (curCh) {
      if (typeof savedRevision === 'string') curCh.revision = savedRevision;
      curCh.title = savedTitle;
      curCh.text = splitParagraphs(savedText);
      curCh.rawText = savedText;
      curCh.hasFullText = true;
      curCh.words = savedWords;
      const curMs = (curCh.manuscriptId && A.get(curCh.manuscriptId)) || (msId && A.get(msId));
      if (curMs && Array.isArray(curMs.chapters)) {
        curMs.words = curMs.chapters.reduce((sum, c) => sum + (Number(c.words) || 0), 0);
      }
    }
    live._gotoDirty = true;
  }

  function enqueueChapterSave(opts) {
    const {
      chId,
      msId,
      chN,
      rawTitle,
      title,
      text,
      forceOverwrite = false,
      omitBaseRevision = false,
      fallbackBaseRevision,
    } = opts;
    const q = getChapterQueue(chId);
    q.pendingCount += 1;
    q.latestEnqueued = { rawTitle, title, text, forceOverwrite: Boolean(forceOverwrite) };

    const run = async () => {
      let eventToNotify = null;
      try {
        const preDraft = readDraft(chId);
        if (!forceOverwrite && preDraft && preDraft.conflicted) {
          return { ok: false, skipped: true, conflicted: true };
        }

        const curCh = A.get(chId);
        const putBody = { title, text };
        let sentBaseRevision = undefined;

        if (!forceOverwrite && !omitBaseRevision) {
          if (
            preDraft &&
            Object.prototype.hasOwnProperty.call(preDraft, 'baseRevision') &&
            preDraft.baseRevision !== undefined
          ) {
            sentBaseRevision = preDraft.baseRevision;
          } else if (curCh && curCh.revision !== undefined) {
            sentBaseRevision = curCh.revision;
          } else if (fallbackBaseRevision !== undefined) {
            sentBaseRevision = fallbackBaseRevision;
          }
          if (sentBaseRevision !== undefined) {
            putBody.baseRevision = sentBaseRevision;
          }
        }

        notifyChapterQueue(chId, { type: 'saving', rawTitle, title, text, forceOverwrite });

        try {
          const res = await live.api(
            'PUT',
            `/api/manuscripts/${encodeURIComponent(msId)}/chapters/${encodeURIComponent(String(chN))}`,
            putBody
          );
          const savedRevision = res && typeof res.revision === 'string' ? res.revision : undefined;
          const savedTitle = (res && res.chapter && res.chapter.title) || title;
          const savedWords = (res && typeof res.words === 'number') ? res.words : countWords(text);

          commitConfirmedSave(chId, msId, savedTitle, text, savedWords, savedRevision);

          const latestDraft = readDraft(chId);
          if (latestDraft) {
            if (draftMatches(latestDraft, rawTitle, text)) {
              clearDraft(chId);
            } else if (savedRevision !== undefined) {
              const updatedDraft = {
                ...latestDraft,
                baseRevision: savedRevision,
                conflicted: false,
                savedAt: Date.now(),
              };
              delete updatedDraft.conflictMessage;
              delete updatedDraft.serverRevision;
              delete updatedDraft.serverText;
              writeDraft(chId, updatedDraft);
            }
          }

          const result = {
            ok: true,
            revision: savedRevision,
            title: savedTitle,
            rawTitle,
            text,
            words: savedWords,
            chapter: res && res.chapter,
            forceOverwrite: Boolean(forceOverwrite),
          };
          eventToNotify = { type: 'saved', ...result };
          return result;
        } catch (err) {
          const isConflict = Boolean(err && (err.status === 409 || (err.data && err.data.conflict)));
          const latestDraft = readDraft(chId);
          const keepTitle = latestDraft && typeof latestDraft.title === 'string' ? latestDraft.title : rawTitle;
          const keepText = latestDraft && typeof latestDraft.text === 'string' ? latestDraft.text : text;
          const keepBase = latestDraft && Object.prototype.hasOwnProperty.call(latestDraft, 'baseRevision')
            ? latestDraft.baseRevision
            : sentBaseRevision;

          if (isConflict) {
            const message = (err && err.message) || 'This chapter changed since you opened it.';
            const serverRevision = err && err.data && err.data.currentRevision !== undefined ? err.data.currentRevision : null;
            const serverText = err && err.data && typeof err.data.currentText === 'string' ? err.data.currentText : null;
            writeDraft(chId, {
              title: keepTitle,
              text: keepText,
              baseRevision: keepBase,
              conflicted: true,
              conflictMessage: message,
              serverRevision,
              serverText,
              savedAt: Date.now(),
            });
            const result = { ok: false, conflicted: true, message, serverRevision, serverText, err };
            eventToNotify = { type: 'conflict', ...result };
            return result;
          }

          const wasConflicted = Boolean(latestDraft && latestDraft.conflicted);
          const nextDraft = {
            ...(latestDraft || {}),
            title: keepTitle,
            text: keepText,
            conflicted: wasConflicted,
            savedAt: Date.now(),
          };
          if (keepBase !== undefined) nextDraft.baseRevision = keepBase;
          writeDraft(chId, nextDraft);

          const message = (err && err.message) || 'Could not reach the local server.';
          const result = { ok: false, conflicted: wasConflicted, message, err };
          eventToNotify = { type: 'error', ...result };
          return result;
        }
      } finally {
        q.pendingCount = Math.max(0, q.pendingCount - 1);
        if (q.pendingCount === 0) {
          q.latestEnqueued = null;
        }
        if (eventToNotify) notifyChapterQueue(chId, eventToNotify);
        if (q.pendingCount === 0 && q.listeners.size === 0 && chapterSaveQueues[chId] === q) {
          delete chapterSaveQueues[chId];
        }
      }
    };

    const next = q.chain.then(run, run);
    q.chain = next.then(() => {}, () => {});
    return next;
  }

  // ---------- sentence extraction around textarea caret (for 05-summon.js) ----------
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

  // ---------- reading page shell & margin layout (matches reader.js) ----------
  function readingPage(kind) {
    const page = h('div', { class: 'page reading ' + kind });
    const furniture = h('div', { class: 'furniture', 'aria-hidden': 'true' });
    const left = h('div', { class: 'margin left', 'aria-label': 'The agents' });
    const col = h('div', { class: 'column' });
    const right = h('div', { class: 'margin right', 'aria-label': 'Your notes' });
    const tethers = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    tethers.setAttribute('class', 'tethers');
    const body = h('div', { class: 'reading-body' }, tethers, left, col, right);
    page.append(furniture, body);
    return { page, furniture, left, col, right, body, tethers };
  }

  function settle(P) {
    const go = () => {
      if (!P.body.isConnected) return;
      AX.layoutMargins(P);
    };
    requestAnimationFrame(go);
    if (document.fonts && document.fonts.ready) {
      document.fonts.ready.then(() => requestAnimationFrame(go));
    }
    const timer = setTimeout(go, 350);
    const ro = new ResizeObserver(() => requestAnimationFrame(go));
    ro.observe(P.col);
    const onResize = () => {
      if (!P.body.isConnected) {
        removeEventListener('resize', onResize);
        return;
      }
      requestAnimationFrame(go);
    };
    addEventListener('resize', onResize);
    AX._activePage = P;
    return () => {
      clearTimeout(timer);
      ro.disconnect();
      removeEventListener('resize', onResize);
    };
  }

  function keepPlace(surface, id, sc) {
    AX.store.set('last.' + surface, id);
    let t = null;
    const onScroll = () => {
      clearTimeout(t);
      t = setTimeout(() => AX.store.set('scroll.' + id, Math.round(sc.scrollTop)), 250);
    };
    sc.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      clearTimeout(t);
      sc.removeEventListener('scroll', onScroll);
    };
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
          const res = await live.api('POST', '/api/manuscripts', { title, kind });
          const created = (res && res.manuscript) || res || {};
          const msId = created.id;
          let chId = created.chapters && created.chapters[0] && created.chapters[0].id;
          await live.refreshCorpus();

          if (!chId && msId) {
            const refreshed = A.get(msId);
            if (refreshed && refreshed.chapters && refreshed.chapters.length) {
              chId = refreshed.chapters[0].id;
            } else {
              const firstTitle = kind === 'essay' ? 'Essay 1' : 'Chapter 1';
              const putRes = await live.api('PUT', '/api/manuscripts/' + encodeURIComponent(msId) + '/chapters/1', {
                title: firstTitle,
                text: '',
              });
              await live.refreshCorpus();
              chId = (putRes && putRes.chapter && putRes.chapter.id)
                || (A.get(msId) && A.get(msId).chapters && A.get(msId).chapters[0] && A.get(msId).chapters[0].id)
                || (msId + '/01');
            }
          }
          pendingFocusChapterId = chId || true;
          AX.go('#studio/' + (chId || msId || ''));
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
      h('div', { class: 'live-ms-actions' }, createBtn, cancelBtn, status)
    );

    return { form, titleIn };
  }

  // ---------- empty state when no manuscripts exist ----------
  function renderEmptyStudio(main) {
    const page = h('div', { class: 'page reading studio live-studio-empty' });
    const formHost = h('div', { class: 'live-ms-host', hidden: true });
    let startBtn = null;

    function closeForm() {
      formHost.hidden = true;
      formHost.innerHTML = '';
      if (startBtn) {
        startBtn.hidden = false;
        startBtn.focus();
      }
    }

    function openForm() {
      formHost.innerHTML = '';
      const built = buildManuscriptForm({ compact: false, onCancel: closeForm });
      formHost.append(built.form);
      formHost.hidden = false;
      if (startBtn) startBtn.hidden = true;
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
      formHost
    );

    page.append(empty);
    main.append(h('div', { class: 'scroller' }, page));
  }

  // ---------- ensure first chapter when manuscript has 0 chapters ----------
  function createFirstChapterAndOpen(main, ms, seq) {
    const unit = chapterUnit(ms.kind);
    const page = h('div', { class: 'page reading studio live-studio-empty' });
    const statusLine = h('p', { class: 'live-empty-line' }, `Opening ${ms.title}…`);
    const retryWrap = h('div', { class: 'live-ms-actions', hidden: true });
    page.append(h('div', { class: 'live-empty live-studio-empty-box' }, statusLine, retryWrap));
    main.append(h('div', { class: 'scroller' }, page));

    async function run() {
      retryWrap.hidden = true;
      retryWrap.innerHTML = '';
      statusLine.textContent = `Opening ${ms.title}…`;
      try {
        const res = await live.api('PUT', '/api/manuscripts/' + encodeURIComponent(ms.id) + '/chapters/1', {
          title: unit + ' 1',
          text: '',
        });
        if (seq !== studioRenderSeq || !page.isConnected) return;
        await live.refreshCorpus();
        if (seq !== studioRenderSeq || !page.isConnected) return;
        const targetId = (res && res.chapter && res.chapter.id)
          || (A.get(ms.id) && A.get(ms.id).chapters && A.get(ms.id).chapters[0] && A.get(ms.id).chapters[0].id)
          || (ms.id + '/01');
        pendingFocusChapterId = targetId;
        AX.go('#studio/' + targetId, { replace: true });
      } catch (err) {
        if (seq !== studioRenderSeq || !page.isConnected) return;
        statusLine.textContent = 'Could not create ' + unit.toLowerCase() + ' 1 — ' + ((err && err.message) || 'request failed.');
        retryWrap.append(h('button', { type: 'button', class: 'live-action', onclick: run }, 'Retry'));
        retryWrap.hidden = false;
      }
    }
    run();
  }

  // ---------- main Studio surface ----------
  AX.surfaces.studio = function (main, r) {
    const seq = ++studioRenderSeq;

    if (!A.manuscripts || !A.manuscripts.length) {
      renderEmptyStudio(main);
      return;
    }

    // Resolve target chapter or manuscript
    const want = (r && r.arg) || AX.lastText('studio') || live.defaultChapter();
    let ch = null;
    let ms = null;

    if (want) {
      const found = A.get(want);
      if (found && (A.typeOf(found.id) === 'chapter' || found.manuscriptId)) {
        ch = found;
        ms = A.get(ch.manuscriptId) || A.manuscripts.find(m => m.id === ch.manuscriptId) || null;
      } else if (found && (A.typeOf(found.id) === 'manuscript' || Array.isArray(found.chapters))) {
        ms = found;
        ch = firstChapterOf(ms);
      } else if (typeof want === 'string' && want.startsWith('ms-') && !want.includes('/')) {
        ms = A.manuscripts.find(m => m.id === want) || null;
        if (ms) ch = firstChapterOf(ms);
      }
    }

    if (!ms) {
      const defChId = live.defaultChapter();
      const defCh = defChId && A.get(defChId);
      if (defCh && defCh.manuscriptId) {
        ch = defCh;
        ms = A.get(defCh.manuscriptId);
      }
    }
    if (!ms) {
      ms = A.manuscripts[0];
      ch = firstChapterOf(ms);
    }
    if (ms && !ch) {
      createFirstChapterAndOpen(main, ms, seq);
      return;
    }

    const chN = chapterNumberOf(ch);
    const unit = chapterUnit(ms.kind);

    const P = readingPage('studio');
    P.title = ch.title || (unit + ' ' + chN);
    P.progress = 0;

    // ---------- header (.text-head) ----------
    const serverTitle = ch.title || (unit + ' ' + chN);
    const serverText = chapterTextToMarkdown(ch);
    const recovered = readDraft(ch.id);
    const chapterInFlight = isChapterSaving(ch.id);
    const hasRecovered = Boolean(
      recovered && (
        recovered.text !== serverText ||
        (typeof recovered.title === 'string' && recovered.title !== serverTitle)
      )
    );
    if (recovered && !hasRecovered && !chapterInFlight) clearDraft(ch.id);

    const hasRecoveredBaseRev = Boolean(
      hasRecovered &&
      Object.prototype.hasOwnProperty.call(recovered, 'baseRevision') &&
      recovered.baseRevision !== undefined
    );
    const revMismatch = Boolean(
      hasRecoveredBaseRev &&
      ch.revision !== undefined &&
      recovered.baseRevision !== ch.revision
    );
    const initialConflicted = Boolean(
      hasRecovered && (recovered.conflicted || revMismatch)
    );
    const initialConflictInfo = initialConflicted
      ? {
          message: (recovered && recovered.conflictMessage) || 'This chapter changed since you opened it.',
          serverRevision: ch.revision !== undefined
            ? ch.revision
            : (recovered && recovered.serverRevision !== undefined ? recovered.serverRevision : null),
          serverText: revMismatch
            ? serverText
            : (recovered && typeof recovered.serverText === 'string' ? recovered.serverText : serverText),
        }
      : null;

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
      if (P.body.isConnected) AX.layoutMargins(P);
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
      if (P.body.isConnected) AX.layoutMargins(P);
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
        href: manuscriptHref(m),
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

    // ---------- recovery / conflict banner placeholder (managed dynamically) ----------
    let recoveryBar = null;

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
    P.col.append(h('div', { class: 'end label studio-foot' }, wordsEl, saveMark));

    function updateWordCount() {
      wordsEl.textContent = countWords(ed.value).toLocaleString() + ' words';
    }
    updateWordCount();

    // ---------- right margin: chapter list + New chapter ----------
    const hl = (AX.hand && !AX.hand.holding && AX.hand.layout) || {};
    const chLinkTitleById = Object.create(null);

    const list = h('div', { class: 'chapters' },
      h('div', { class: 'label' }, ms.title),
      ...(ms.chapters || []).map(c => {
        const titleSpan = h('span', { class: 'chl-title' }, c.title || (unit + ' ' + chapterNumberOf(c)));
        chLinkTitleById[c.id] = titleSpan;
        return h('a', {
          href: '#studio/' + c.id,
          class: 'chl' + (c.status ? ' st-' + c.status : '') + (c.id === ch.id ? ' on' : ''),
          'data-ch-id': c.id,
        },
          h('span', { class: 'cn' }, chapterNumberOf(c)),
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
        if (dirty && !conflicted) {
          try { await saveNow('before-new-chapter'); } catch (e) {}
        }
        const nextN = (ms.chapters || []).reduce((m, c) => Math.max(m, Number(c.n) || 0), 0) + 1;
        const newTitle = unit + ' ' + nextN;
        try {
          const res = await live.api('PUT', `/api/manuscripts/${encodeURIComponent(ms.id)}/chapters/${nextN}`, {
            title: newTitle,
            text: '',
          });
          await live.refreshCorpus();
          const targetId = (res && res.chapter && res.chapter.id)
            || (ms.id + '/' + String(nextN).padStart(2, '0'));
          pendingFocusChapterId = targetId;
          AX.go('#studio/' + targetId);
        } catch (err) {
          newChBtn.disabled = false;
          newChStatus.hidden = false;
          newChStatus.textContent = (err && err.message) || ('Could not create ' + unit.toLowerCase() + '.');
          if (P.body.isConnected) AX.layoutMargins(P);
        }
      },
    }, '+ New ' + unit.toLowerCase());
    list.append(newChBtn, newChStatus);

    if (hl.chapters === 'folded') {
      P.page.classList.add('chapters-folded');
      const foldBtn = h('button', {
        type: 'button',
        class: 'ch-fold-btn',
        'aria-expanded': 'false',
        onclick: () => {
          const open = list.classList.toggle('expanded');
          foldBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
          foldBtn.textContent = open ? 'Chapters · fold' : 'Chapters · folded — open';
          AX.layoutMargins(P);
        },
      }, 'Chapters · folded — open');
      list.prepend(foldBtn);
    }
    P.right.append(list);

    // ---------- left margin: agent glosses & summons anchored to ch.id ----------
    const items = { left: [], right: [{ el: list, anchor: head }] };
    const seenSummonIds = new Set();

    (A.summons || []).forEach(s => {
      if (!s || !s.anchor) return;
      const ref = s.anchor.ref;
      const matches = (ref && (ref === ch.id || ref.startsWith(ch.id + '#')))
        || s.anchor.textId === ch.id
        || s.anchor.block === ch.id;
      if (!matches) return;
      seenSummonIds.add(s.id);
      const glossText = (s.residue && s.residue.gloss)
        || s.gloss
        || (Array.isArray(s.response) ? s.response[0] : (typeof s.response === 'string' ? s.response : ''))
        || (typeof s.reply === 'string' ? s.reply : '');
      const fullReply = Array.isArray(s.response)
        ? s.response.join('\n\n')
        : (typeof s.reply === 'string' ? s.reply : null);
      const sp = glossText && AX.lead ? AX.lead(glossText, 40) : { lead: glossText, rest: '' };
      const cleanPrompt = String(s.prompt || '').replace(/^@\w+\s*/, '').trim();
      const el = AX.agentGloss(s.agent, {
        kind: s.date ? ('kept gloss, ' + date(s.date)) : 'kept gloss',
        text: sp.lead || glossText,
        fullText: fullReply && fullReply !== (sp.lead || glossText) ? fullReply : (sp.rest ? glossText : null),
        foot: cleanPrompt ? ('asked: ' + cleanPrompt) : null,
      });
      P.left.append(el);
      items.left.push({ el, anchor: ed, agent: s.agent, summons: s.id });
    });

    (AX.store.get('kept', []) || []).forEach(k => {
      if (!k || !k.target) return;
      if (k.target !== ch.id && !k.target.startsWith(ch.id + '#')) return;
      if (k.summons && seenSummonIds.has(k.summons)) return;
      const el = AX.agentGloss(k.agent, {
        kind: 'kept today',
        text: k.gloss || '',
        foot: k.prompt ? ('asked: ' + String(k.prompt).replace(/^@\w+\s*/, '')) : null,
      });
      P.left.append(el);
      items.left.push({ el, anchor: ed, agent: k.agent });
    });

    P.items = items;
    if (hl.glosses === 'folded') P.page.classList.add('glosses-folded');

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
    if (document.fonts && document.fonts.ready) {
      document.fonts.ready.then(() => requestAnimationFrame(() => { resizeTitle(); resizeEditor(); }));
    }
    const onWinResize = () => {
      if (!ed.isConnected) {
        removeEventListener('resize', onWinResize);
        return;
      }
      resizeEditor();
    };
    addEventListener('resize', onWinResize);

    // ---------- autosave & zero-data-loss state machine ----------
    let dirty = hasRecovered;
    let saving = false;
    let saveQueued = false;
    let pendingForceOverwrite = false;
    let editVersion = hasRecovered ? 1 : 0;
    let draftBaseRevision = hasRecovered
      ? (hasRecoveredBaseRev ? recovered.baseRevision : undefined)
      : ch.revision;
    let hasDraftBaseRev = draftBaseRevision !== undefined;
    let conflicted = initialConflicted;
    let conflictInfo = initialConflictInfo;
    let saveTimer = null;
    let quietTimer = null;
    let tornDown = false;

    function persistDraft() {
      const payload = {
        title: titleInput.value,
        text: ed.value,
        conflicted: Boolean(conflicted),
        savedAt: Date.now(),
      };
      if (hasDraftBaseRev) {
        payload.baseRevision = draftBaseRevision;
      }
      if (conflicted && conflictInfo) {
        if (conflictInfo.message) payload.conflictMessage = conflictInfo.message;
        if (conflictInfo.serverRevision !== undefined) payload.serverRevision = conflictInfo.serverRevision;
        if (conflictInfo.serverText !== undefined) payload.serverText = conflictInfo.serverText;
      }
      writeDraft(ch.id, payload);
    }

    function removeRecoveryBar() {
      if (recoveryBar && recoveryBar.isConnected) {
        recoveryBar.remove();
        recoveryBar = null;
        if (P.body.isConnected) AX.layoutMargins(P);
      } else {
        recoveryBar = null;
      }
    }

    function setConflictButtonsDisabled(disabled) {
      P.col.querySelectorAll('.live-conflict-btn').forEach(btn => {
        btn.disabled = Boolean(disabled);
      });
    }

    async function loadDiskVersion() {
      if (tornDown) return;
      setConflictButtonsDisabled(true);
      try {
        await live.refreshCorpus();
      } catch (e) {
        // Fall back to the server text captured from the 409 response or page load.
      }
      if (tornDown) return;
      const freshCh = A.get(ch.id) || ch;
      const nextTitle = freshCh.title || (unit + ' ' + chN);
      const nextText = (freshCh && freshCh !== ch)
        ? chapterTextToMarkdown(freshCh)
        : (conflictInfo && typeof conflictInfo.serverText === 'string'
            ? conflictInfo.serverText
            : chapterTextToMarkdown(freshCh));
      const nextRev = (freshCh && freshCh.revision !== undefined)
        ? freshCh.revision
        : (conflictInfo && conflictInfo.serverRevision !== undefined ? conflictInfo.serverRevision : ch.revision);

      ch = freshCh;
      draftBaseRevision = nextRev;
      hasDraftBaseRev = draftBaseRevision !== undefined;
      conflicted = false;
      conflictInfo = null;
      dirty = false;
      editVersion++;

      titleInput.value = nextTitle;
      ed.value = nextText;
      P.title = nextTitle;
      if (chLinkTitleById[ch.id]) chLinkTitleById[ch.id].textContent = nextTitle;
      updateWordCount();
      resizeTitle();
      resizeEditor();

      clearDraft(ch.id);
      removeRecoveryBar();
      setSaveStatus('loaded');
    }

    function renderRecoveryBar() {
      if (tornDown || !P.col.isConnected) return;
      if (recoveryBar && recoveryBar.isConnected) recoveryBar.remove();
      if (conflicted) {
        recoveryBar = h('div', { class: 'live-recovery is-conflict label', role: 'status' },
          h('span', { class: 'live-recovery-msg' }, 'This chapter changed elsewhere. Your draft is kept here; saving it backs up the other copy in trash.'),
          h('div', { class: 'live-recovery-actions' },
            h('button', {
              type: 'button',
              class: 'live-conflict-btn',
              'data-action': 'keep-mine',
              onclick: () => saveNow('keep-mine'),
            }, 'Keep my version'),
            h('button', {
              type: 'button',
              class: 'live-conflict-btn is-secondary',
              'data-action': 'load-disk',
              onclick: () => loadDiskVersion(),
            }, 'Load disk version')
          )
        );
      } else {
        recoveryBar = h('div', { class: 'live-recovery label', role: 'status' },
          h('span', { class: 'live-recovery-msg' }, 'Recovered unsaved text — not yet saved.'),
          h('button', {
            type: 'button',
            class: 'live-retry-btn',
            onclick: () => saveNow('manual'),
          }, 'Save now')
        );
      }
      P.col.insertBefore(recoveryBar, ed);
      if (P.body.isConnected) AX.layoutMargins(P);
    }

    function setSaveStatus(state, errorMessage) {
      if (!saveMark.isConnected) return;
      saveMark.classList.remove('is-error', 'is-conflict', 'is-saving', 'is-saved');
      saveMark.innerHTML = '';
      if (state === 'saving') {
        saveMark.classList.add('is-saving');
        saveMark.textContent = 'Saving…';
      } else if (state === 'saved') {
        saveMark.classList.add('is-saved');
        saveMark.textContent = 'Saved';
      } else if (state === 'loaded') {
        saveMark.textContent = 'Loaded version on disk';
      } else if (state === 'conflict') {
        saveMark.classList.add('is-error', 'is-conflict');
        const reason = errorMessage || 'This chapter changed since you opened it.';
        saveMark.append(
          document.createTextNode(`Not saved — ${reason} Text kept here.`),
          ' ',
          h('button', {
            type: 'button',
            class: 'live-conflict-btn',
            'data-action': 'keep-mine',
            onclick: () => saveNow('keep-mine'),
          }, 'Keep my version'),
          ' ',
          h('button', {
            type: 'button',
            class: 'live-conflict-btn is-secondary',
            'data-action': 'load-disk',
            onclick: () => loadDiskVersion(),
          }, 'Load disk version')
        );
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

    async function saveNow(reason) {
      clearTimeout(saveTimer);
      saveTimer = null;
      if (tornDown) return;

      const forceOverwrite = reason === 'keep-mine';
      if (conflicted && !forceOverwrite) return;
      if (!dirty && reason !== 'manual' && !forceOverwrite) return;

      if (saving || isChapterSaving(ch.id)) {
        saveQueued = true;
        if (forceOverwrite) pendingForceOverwrite = true;
        return;
      }

      const snapVersion = editVersion;
      const snapRawTitle = titleInput.value;
      const snapTitle = snapRawTitle.trim() || ch.title || (unit + ' ' + chN);
      const snapText = ed.value;

      // Always back up to sessionStorage before sending
      persistDraft();

      saving = true;
      saveQueued = false;
      pendingForceOverwrite = false;
      setConflictButtonsDisabled(true);
      setSaveStatus('saving');

      const result = await enqueueChapterSave({
        chId: ch.id,
        msId: ms.id,
        chN,
        rawTitle: snapRawTitle,
        title: snapTitle,
        text: snapText,
        forceOverwrite,
        omitBaseRevision: !hasDraftBaseRev,
        fallbackBaseRevision: draftBaseRevision,
      });

      saving = false;

      if (tornDown) return;

      if (result && result.ok) {
        if (typeof result.revision === 'string') {
          draftBaseRevision = result.revision;
          hasDraftBaseRev = true;
        }
        conflicted = false;
        conflictInfo = null;
        if (chLinkTitleById[ch.id]) {
          chLinkTitleById[ch.id].textContent = result.title;
        }
        P.title = result.title;

        if (editVersion === snapVersion && !saveQueued) {
          dirty = false;
          removeRecoveryBar();
          setSaveStatus('saved');
        } else {
          // More edits arrived while in flight: keep backup and run follow-up save
          dirty = true;
          persistDraft();
          if (!saveTimer) saveNow(pendingForceOverwrite ? 'keep-mine' : 'queued');
        }
      } else if (result && result.conflicted) {
        dirty = true;
        saveQueued = false;
        pendingForceOverwrite = false;
        conflicted = true;
        conflictInfo = {
          message: result.message || 'This chapter changed since you opened it.',
          serverRevision: result.serverRevision !== undefined ? result.serverRevision : null,
          serverText: typeof result.serverText === 'string' ? result.serverText : null,
        };
        persistDraft();
        renderRecoveryBar();
        setSaveStatus('conflict', conflictInfo.message);
      } else {
        dirty = true;
        saveQueued = false;
        pendingForceOverwrite = false;
        persistDraft();
        if (conflicted) {
          renderRecoveryBar();
          setSaveStatus('conflict', (result && result.message) || (conflictInfo && conflictInfo.message));
        } else {
          setSaveStatus('error', result && result.message);
        }
      }
    }

    const onQueueEvent = ev => {
      if (tornDown || saving) return;
      if (ev.type === 'saving') {
        setSaveStatus('saving');
        return;
      }
      if (ev.type === 'saved') {
        if (typeof ev.revision === 'string') {
          draftBaseRevision = ev.revision;
          hasDraftBaseRev = true;
        }
        conflicted = false;
        conflictInfo = null;
        if (chLinkTitleById[ch.id]) chLinkTitleById[ch.id].textContent = ev.title;
        P.title = ev.title;
        if (ed.value === ev.text && titleInput.value === ev.rawTitle) {
          dirty = false;
          removeRecoveryBar();
          setSaveStatus('saved');
        } else {
          dirty = true;
          persistDraft();
          if (!saveTimer) saveNow(pendingForceOverwrite ? 'keep-mine' : 'queued');
        }
        return;
      }
      if (ev.type === 'conflict') {
        dirty = true;
        saveQueued = false;
        pendingForceOverwrite = false;
        conflicted = true;
        conflictInfo = {
          message: ev.message || 'This chapter changed since you opened it.',
          serverRevision: ev.serverRevision !== undefined ? ev.serverRevision : null,
          serverText: typeof ev.serverText === 'string' ? ev.serverText : null,
        };
        persistDraft();
        renderRecoveryBar();
        setSaveStatus('conflict', conflictInfo.message);
        return;
      }
      if (ev.type === 'error') {
        dirty = true;
        saveQueued = false;
        pendingForceOverwrite = false;
        persistDraft();
        if (conflicted) {
          renderRecoveryBar();
          setSaveStatus('conflict', ev.message || (conflictInfo && conflictInfo.message));
        } else {
          renderRecoveryBar();
          setSaveStatus('error', ev.message);
        }
      }
    };

    const queue = getChapterQueue(ch.id);
    queue.listeners.add(onQueueEvent);

    if (conflicted) {
      persistDraft();
      renderRecoveryBar();
      setSaveStatus('conflict', conflictInfo && conflictInfo.message);
    } else if (chapterInFlight) {
      setSaveStatus('saving');
    } else if (hasRecovered) {
      renderRecoveryBar();
    }

    function scheduleAutosave() {
      dirty = true;
      editVersion++;
      P.title = titleInput.value.trim() || ch.title || (unit + ' ' + chN);
      persistDraft();
      clearTimeout(saveTimer);
      saveTimer = null;
      if (conflicted) return;
      saveTimer = setTimeout(() => saveNow('debounce'), 800);
    }

    function flushOnLeave() {
      clearTimeout(saveTimer);
      saveTimer = null;
      if (!dirty) return;
      const snapRawTitle = titleInput.value;
      const snapTitle = snapRawTitle.trim() || ch.title || (unit + ' ' + chN);
      const snapText = ed.value;

      // Keep draft in sessionStorage without mutating ch.text/ch.title until server confirms save.
      persistDraft();

      // Never auto-save a conflicted chapter on leave; keep conflict state intact.
      if (conflicted) return;

      // Skip duplicate PUT if the exact same snapshot is already in flight or queued.
      const q = chapterSaveQueues[ch.id];
      if (
        q &&
        q.pendingCount > 0 &&
        q.latestEnqueued &&
        q.latestEnqueued.text === snapText &&
        q.latestEnqueued.title === snapTitle &&
        q.latestEnqueued.rawTitle === snapRawTitle
      ) {
        return;
      }

      enqueueChapterSave({
        chId: ch.id,
        msId: ms.id,
        chN,
        rawTitle: snapRawTitle,
        title: snapTitle,
        text: snapText,
        forceOverwrite: false,
        omitBaseRevision: !hasDraftBaseRev,
        fallbackBaseRevision: draftBaseRevision,
      });
    }

    ed.addEventListener('input', () => {
      updateWordCount();
      resizeEditor();
      scheduleAutosave();
      document.body.classList.add('quiet');
      clearTimeout(quietTimer);
      quietTimer = setTimeout(() => document.body.classList.remove('quiet'), 2400);
    });

    ed.addEventListener('blur', () => {
      if (dirty && !conflicted) saveNow('blur');
    });

    titleInput.addEventListener('input', () => {
      if (titleInput.value.includes('\n')) titleInput.value = titleInput.value.replace(/\r?\n/g, ' ');
      resizeTitle();
      scheduleAutosave();
    });

    titleInput.addEventListener('blur', () => {
      if (dirty && !conflicted) saveNow('blur');
    });

    titleInput.addEventListener('keydown', e => {
      if (e.key === 'Enter') {
        e.preventDefault();
        ed.focus();
      }
    });

    const onBeforeUnload = e => {
      if (dirty || saving || isChapterSaving(ch.id)) {
        persistDraft();
        e.preventDefault();
        e.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', onBeforeUnload);

    // ---------- expose selection for 05-summon.js & wire selection bar ----------
    P.getEditorSelection = function () {
      const val = ed.value || '';
      const start = typeof ed.selectionStart === 'number' ? ed.selectionStart : 0;
      const end = typeof ed.selectionEnd === 'number' ? ed.selectionEnd : start;
      let quote = '';
      if (end > start) {
        quote = val.slice(start, end).trim();
      }
      if (!quote && val.trim()) {
        quote = sentenceAtCaret(val, start);
      }
      return { quote, block: ch.id, textId: ch.id };
    };

    if (typeof AX.selectionBar === 'function') {
      AX.selectionBar(P);
    }
    const baseSelCleanup = P.cleanup;

    // Enhance .selbar for <textarea> selections in Studio (show only "@ Ask an agent")
    let selbar = P.page.querySelector('.selbar');
    if (selbar) {
      selbar.querySelectorAll('button').forEach(btn => {
        const txt = (btn.textContent || '').toLowerCase();
        if (txt.includes('note') || txt.includes('mark')) btn.hidden = true;
      });
    } else {
      selbar = h('div', { class: 'selbar', hidden: true },
        h('button', {
          type: 'button',
          onmousedown: e => { e.preventDefault(); AX.summon && AX.summon(); },
        }, h('span', { class: 'k' }, '@'), ' Ask an agent')
      );
      P.page.append(selbar);
    }

    let lastPtr = null;
    const onEdMouseUp = e => {
      lastPtr = { x: e.clientX, y: e.clientY };
      updateEditorSelbar();
    };
    const updateEditorSelbar = () => {
      if (!selbar || !ed.isConnected) return;
      if (document.activeElement !== ed) {
        const s = getSelection();
        if (!s || !s.rangeCount || s.isCollapsed || !P.col.contains(s.anchorNode)) {
          selbar.hidden = true;
        }
        return;
      }
      const start = ed.selectionStart;
      const end = ed.selectionEnd;
      if (typeof start !== 'number' || typeof end !== 'number' || end <= start) {
        selbar.hidden = true;
        return;
      }
      const selected = ed.value.slice(start, end).trim();
      if (!selected) {
        selbar.hidden = true;
        return;
      }
      const pr = P.page.getBoundingClientRect();
      const er = ed.getBoundingClientRect();
      const scR = sc.getBoundingClientRect();
      let left = er.left - pr.left + er.width / 2;
      let top = Math.max(er.top, scR.top + 52) - pr.top - 44;
      if (lastPtr && lastPtr.x >= er.left && lastPtr.x <= er.right && lastPtr.y >= er.top && lastPtr.y <= er.bottom) {
        left = lastPtr.x - pr.left;
        top = lastPtr.y - pr.top - 46;
      }
      left = Math.max(80, Math.min(pr.width - 80, left));
      top = Math.max(8, top);
      selbar.hidden = false;
      selbar.style.left = left + 'px';
      selbar.style.top = top + 'px';
    };
    const onEdKeyUp = () => {
      lastPtr = null;
      updateEditorSelbar();
    };
    const onEdBlurSel = () => {
      if (selbar) selbar.hidden = true;
    };

    ed.addEventListener('select', updateEditorSelbar);
    ed.addEventListener('mouseup', onEdMouseUp);
    ed.addEventListener('keyup', onEdKeyUp);
    ed.addEventListener('blur', onEdBlurSel);
    document.addEventListener('selectionchange', updateEditorSelbar);

    // ---------- settle margins, scroll progress, place memory ----------
    const settleCleanup = settle(P);
    const onScrollProgress = () => {
      const p = sc.scrollTop / Math.max(1, sc.scrollHeight - sc.clientHeight);
      P.progress = p;
      if (P.onProgress) P.onProgress(p);
    };
    sc.addEventListener('scroll', onScrollProgress, { passive: true });
    const placeCleanup = keepPlace('studio', ch.id, sc);

    // ---------- cleanup hook (called by AX.render on route change) ----------
    P.cleanup = function () {
      tornDown = true;
      clearTimeout(quietTimer);
      document.body.classList.remove('quiet');
      flushOnLeave();
      queue.listeners.delete(onQueueEvent);
      if (queue.pendingCount === 0 && queue.listeners.size === 0 && chapterSaveQueues[ch.id] === queue) {
        delete chapterSaveQueues[ch.id];
      }
      window.removeEventListener('beforeunload', onBeforeUnload);
      removeEventListener('resize', onWinResize);
      sc.removeEventListener('scroll', onScrollProgress);
      ed.removeEventListener('select', updateEditorSelbar);
      ed.removeEventListener('mouseup', onEdMouseUp);
      ed.removeEventListener('keyup', onEdKeyUp);
      ed.removeEventListener('blur', onEdBlurSel);
      document.removeEventListener('selectionchange', updateEditorSelbar);
      if (baseSelCleanup) baseSelCleanup();
      if (settleCleanup) settleCleanup();
      if (placeCleanup) placeCleanup();
    };

    // ---------- focus & keyboard shortcuts ----------
    AX.focusTarget = () => ed;

    const allIds = (ms.chapters || []).map(c => c.id);
    const idx = allIds.indexOf(ch.id);
    if (allIds.length > 1 && idx >= 0) {
      AX.onKey([']'], () => AX.go('#studio/' + allIds[(idx + 1) % allIds.length]));
      AX.onKey(['['], () => AX.go('#studio/' + allIds[(idx - 1 + allIds.length) % allIds.length]));
    }
    AX.onKey(['Enter'], () => { ed.focus(); });
    AX.onKey(['K', 'C', 'X'], e => AX.verdictOnSummon && AX.verdictOnSummon(e.key.toUpperCase()));

    // Focus editor immediately after creating a new manuscript or chapter
    if (pendingFocusChapterId === true || pendingFocusChapterId === ch.id) {
      pendingFocusChapterId = null;
      requestAnimationFrame(() => {
        if (ed.isConnected) ed.focus();
      });
    }
  };
})();
