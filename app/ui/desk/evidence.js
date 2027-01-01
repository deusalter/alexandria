// Lay a marked or selected passage from the Reader with a question or claim as evidence for or against.
// Kept in the project's plain-file research notes: scholar/projects/<id>/notes/<note>.md.
import { h } from '../js/dom.js';
import { focusQuestion, tree } from './questions.js';

const PROJECTS = '/api/scholar/projects';
const EDIT = 'input, textarea, select, [contenteditable]';

function pageLabelAt(page, blockId, start) {
  const b = page?.blocks?.get?.(blockId)?.b;
  if (!b) return '';
  const hit = (b.pageBreaks || []).findLast((x) => x.offset <= start);
  if (hit?.pageLabel) return String(hit.pageLabel);
  if (hit?.page) return 'p.\u00a0' + hit.page;
  if (b.pageLabel) return String(b.pageLabel);
  if (b.page) return 'p.\u00a0' + b.page;
  return '';
}

function clampBox(pop, host, rect) {
  const hr = host.getBoundingClientRect();
  const pw = pop.offsetWidth || 320;
  const ph = pop.offsetHeight || 220;
  const foot = 52;
  const pad = 12;
  const cx = rect ? rect.left - hr.left + rect.width / 2 : hr.width / 2;
  const left = Math.max(pad, Math.min(hr.width - pw - pad, cx - pw / 2));
  const below = rect ? rect.bottom - hr.top + 8 : hr.height / 3;
  const above = rect ? rect.top - hr.top - ph - 8 : pad;
  const maxTop = Math.max(pad, hr.height - foot - ph - pad);
  const top = below + ph <= hr.height - foot - pad ? below : (above >= pad ? above : Math.max(pad, Math.min(maxTop, below)));
  pop.style.left = Math.round(left) + 'px';
  pop.style.top = Math.round(top) + 'px';
}

export function createEvidencePicker({ A, api, store, go }) {
  let pop = null;
  let offOutside = null;
  let opener = null;
  let lastSay = null;
  let saving = false;
  let dead = false;

  // What you wrote beside a passage and have not laid yet is there again when you come back to that passage.
  const LEFT = 'evidence.left', KEPT = 20;
  const leave = (key, words) => {
    const all = (store?.get?.(LEFT, []) || []).filter((x) => x.key !== key);
    if (words) all.push({ key, ...words });
    store?.set?.(LEFT, all.slice(-KEPT));
  };
  const leftAt = (key) => (store?.get?.(LEFT, []) || []).find((x) => x.key === key) || null;
  // Chosen anew a letter longer or shorter, it is the same passage: what you began beside it is there.
  const nearest = (key) => {
    if (leftAt(key)) return key; const [, block, from, to] = /^(.*) (\d+)-(\d+)$/.exec(key) || []; if (!block) return key;
    return (store?.get?.(LEFT, []) || []).findLast((x) => { const [, b, a, z] = /^(.*) (\d+)-(\d+)$/.exec(x.key) || []; if (b !== block) return false; const both = Math.min(to, z) - Math.max(from, a); return both > 0 && both * 2 >= Math.max(to - from, z - a); })?.key || key;
  };

  function close(restoreFocus = false) {
    if (offOutside) { offOutside(); offOutside = null; }
    if (pop) { pop.remove(); pop = null; }
    saving = false;
    if (restoreFocus && opener?.isConnected) opener.focus({ preventScroll: true });
    opener = null;
  }

  function preferredManuscriptId() {
    const raw = String(store?.get?.('last.studio', '') || '').split('/')[0].trim();
    if (raw && /^ms-[^/]+$/.test(raw) && A.get?.(raw)?.title) return raw;
    const first = (A.manuscripts || []).find((m) => m?.id && m?.title);
    return first ? first.id : null;
  }

  function preferredManuscript() {
    const id = preferredManuscriptId();
    return id ? A.get(id) : null;
  }

  async function loadGroups() {
    const { projects = [] } = await api('GET', PROJECTS);
    const preferred = preferredManuscriptId();
    const ordered = [...projects].sort((a, b) => {
      if (preferred && a.manuscriptId === preferred && b.manuscriptId !== preferred) return -1;
      if (preferred && b.manuscriptId === preferred && a.manuscriptId !== preferred) return 1;
      return String(a.title || '').localeCompare(String(b.title || ''));
    });
    const loaded = await Promise.all(
      ordered.map(async (project) => {
        try {
          const { notes = [] } = await api('GET', `${PROJECTS}/${encodeURIComponent(project.id)}/notes`);
          return { project, questions: tree(notes).filter((q) => q.id) };
        } catch {
          return { project, questions: [] };
        }
      })
    );
    return { projects: ordered, groups: loaded };
  }

  function open({ sel, page, rect, host, say, hide }) {
    const part = sel?.parts?.[0];
    const quote = String(sel?.quote || part?.quote || '').trim();
    if (!part?.block || !quote || !page?.id || !host) return;

    close(false);
    hide?.();
    opener = document.activeElement;

    const textId = page.id;
    const workId = page.chapter?.workId || A.get?.(textId)?.workId || null;
    const blockId = part.block;
    const start = Number.isInteger(part.start) ? part.start : 0;
    const last = sel.parts.at(-1), across = last?.block && last.block !== blockId && Number.isInteger(last.end); // it goes on past its first paragraph
    const end = across ? last.end : Number.isInteger(part.end) ? part.end : start + quote.length;
    const pageLabel = pageLabelAt(page, blockId, start);

    const place = nearest(`${blockId} ${start}-${across ? last.block + ' ' : ''}${end}`), left = leftAt(place);
    let side = left?.side || 'supports';
    let allProjects = [];
    let loadState = 'loading';
    let pending = null; // { title, project, question } reused if evidence POST fails and user retries

    const sideButtons = [
      ['supports', 'For'],
      ['contradicts', 'Against'],
    ].map(([key, label]) =>
      h('button', {
        type: 'button',
        class: 'ev-side',
        role: 'radio',
        'aria-checked': String(key === side),
        'data-side': key,
        onclick: () => setSide(key),
      }, label)
    );

    function setSide(next) {
      side = next;
      for (const b of sideButtons) {
        b.setAttribute('aria-checked', String(b.dataset.side === side));
      }
      written();
    }

    const sidesEl = h('div', { class: 'ev-sides', role: 'radiogroup', 'aria-label': 'Side' }, ...sideButtons);
    sidesEl.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        e.preventDefault();
        const next = side === 'supports' ? 'contradicts' : 'supports';
        setSide(next);
        sideButtons.find((b) => b.dataset.side === next)?.focus();
      }
    });

    const targetMs = preferredManuscript();
    const newHint = (A.manuscripts || []).length > 1 && targetMs?.title ? `A new question — ${targetMs.title}` : 'A new question';
    const shut = h('button', { type: 'button', class: 'ev-shut', 'aria-label': 'Close', onclick: () => close(true) }, '×');
    const head = h('div', { class: 'ev-head' }, sidesEl, shut);
    const noteInput = h('input', { type: 'text', class: 'ev-note', placeholder: 'A note', spellcheck: 'true' });
    const listEl = h('div', { class: 'ev-list', role: 'list' });
    const newInput = h('input', { type: 'text', class: 'ev-new', placeholder: newHint, 'aria-label': 'A new question', spellcheck: 'true' });
    const sayEl = h('p', { class: 'ev-say', role: 'status' });
    if (left) { noteInput.value = left.note || ''; newInput.value = left.question || ''; }
    const written = () => {
      const note = noteInput.value, asked = newInput.value.trim() === pending?.title, question = asked ? '' : newInput.value;
      if (note.trim() || question.trim()) leave(place, { side, note, question });
      else if (leftAt(place)) leave(place, null);
    };
    noteInput.addEventListener('input', written);
    newInput.addEventListener('input', written);

    const el = h('div', { class: 'ev-pick', role: 'dialog', 'aria-label': 'Evidence', tabindex: '-1' }, head, noteInput, listEl, newInput, sayEl);
    el.addEventListener('pointerdown', (e) => e.stopPropagation());
    pop = el;
    host.append(el);
    clampBox(el, host, rect);

    async function layEvidence({ project, parentId, questionId, claimId = null }) {
      if (saving || dead || pop !== el) return;
      saving = true;
      sayEl.textContent = '';
      el.classList.add('busy');
      try {
        const customTitle = noteInput.value.replace(/\s*\n\s*/g, ' ').trim();
        const title = customTitle || quote;
        const link = {
          ref: parentId,
          relation: side,
          ...(workId ? { workId } : {}),
          textId,
          blockId,
          start,
          end,
          ...(across ? { endBlockId: last.block } : {}),
          ...(pageLabel ? { page: pageLabel } : {}),
          quote,
        };
        await api('POST', `${PROJECTS}/${encodeURIComponent(project.id)}/notes`, {
          kind: 'evidence',
          title,
          parentId,
          links: [link],
        });
        if (leftAt(place)) leave(place, null);
        if (dead || pop !== el) return;
        const hasValidMs = Boolean(project.manuscriptId && A.get?.(project.manuscriptId)?.title);
        const scopeId = hasValidMs ? project.manuscriptId : project.id;
        focusQuestion(scopeId, questionId, claimId);
        close(false);
        getSelection()?.removeAllRanges();
        say?.(
          side === 'contradicts' ? 'Laid against.' : 'Laid for.',
          { word: 'Questions', fn: () => go('#questions/' + encodeURIComponent(scopeId)) }
        );
      } catch (e) {
        saving = false;
        el.classList.remove('busy');
        if (!dead && pop === el) sayEl.textContent = 'It could not be kept. ' + (e?.message || '');
      }
    }

    async function ensureTargetProject() {
      if (loadState === 'loading') await loadPromise;
      if (loadState !== 'ready') {
        const { projects = [] } = await api('GET', PROJECTS);
        allProjects = projects;
        loadState = 'ready';
      }
      const ms = preferredManuscript();
      if (ms) {
        let project = allProjects.find((p) => p.manuscriptId === ms.id) || null;
        if (!project) {
          const created = await api('POST', PROJECTS, { title: ms.title, manuscriptId: ms.id });
          project = created.project;
          allProjects.push(project);
        }
        return project;
      }
      let project = allProjects.find((p) => !p.manuscriptId) || null;
      if (!project) {
        const created = await api('POST', PROJECTS, { title: 'Research' });
        project = created.project;
        allProjects.push(project);
      }
      return project;
    }

    async function createAndLay() {
      const qTitle = newInput.value.replace(/\s*\n\s*/g, ' ').trim();
      if (!qTitle || saving || dead || pop !== el) return;
      saving = true;
      sayEl.textContent = '';
      el.classList.add('busy');
      try {
        let project;
        let madeQ;
        if (pending && pending.title === qTitle) {
          project = pending.project;
          madeQ = pending.question;
        } else {
          project = await ensureTargetProject();
          if (dead || pop !== el) return;
          madeQ = (await api('POST', `${PROJECTS}/${encodeURIComponent(project.id)}/notes`, {
            kind: 'question',
            title: qTitle,
          })).note;
          pending = { title: qTitle, project, question: madeQ };
          // It is a question of yours now, and stands in the list: only the note is still to be laid.
          if (noteInput.value.trim()) leave(place, { side, note: noteInput.value, question: '' });
          else leave(place, null);
        }
        if (dead || pop !== el) return;
        saving = false;
        await layEvidence({ project, parentId: madeQ.id, questionId: madeQ.id, claimId: null });
      } catch (e) {
        saving = false;
        el.classList.remove('busy');
        if (!dead && pop === el) sayEl.textContent = 'It could not be kept. ' + (e?.message || '');
      }
    }

    newInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); createAndLay(); }
    });
    noteInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.isComposing) {
        e.preventDefault();
        (listEl.querySelector('.ev-row') || newInput).focus();
      }
    });

    el.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(true); return; }
      if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && !e.ctrlKey && !e.metaKey && !e.altKey) {
        const rows = [...listEl.querySelectorAll('.ev-row')];
        if (!rows.length) return;
        const idx = rows.indexOf(document.activeElement);
        if (idx !== -1) {
          e.preventDefault();
          const next = idx + (e.key === 'ArrowDown' ? 1 : -1);
          if (next >= 0 && next < rows.length) rows[next].focus();
          else if (next >= rows.length) newInput.focus();
          else noteInput.focus();
        } else if (e.key === 'ArrowDown' && document.activeElement === noteInput) {
          e.preventDefault();
          rows[0].focus();
        } else if (e.key === 'ArrowUp' && document.activeElement === newInput) {
          e.preventDefault();
          rows.at(-1).focus();
        }
      }
    });

    const onDown = (e) => { if (pop && !saving && !pop.contains(e.target)) close(false); };
    const onResize = () => { if (pop === el) clampBox(el, host, rect); };
    document.addEventListener('pointerdown', onDown, true);
    window.addEventListener('resize', onResize);
    offOutside = () => {
      document.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('resize', onResize);
    };

    const loadPromise = loadGroups().then(({ projects, groups }) => {
      if (dead || pop !== el) return;
      allProjects = projects;
      loadState = 'ready';
      const nonEmpty = groups.filter((g) => g.questions.length > 0);
      const showProjectHead = nonEmpty.length > 1;
      const nodes = [];
      for (const { project, questions } of nonEmpty) {
        if (showProjectHead) {
          const title = (project.manuscriptId && A.get?.(project.manuscriptId)?.title) || project.title || '';
          if (title) nodes.push(h('div', { class: 'ev-proj' }, title));
        }
        for (const q of questions) {
          nodes.push(
            h('button', {
              type: 'button',
              class: 'ev-row ev-q',
              role: 'listitem',
              onclick: () => layEvidence({ project, parentId: q.id, questionId: q.id, claimId: null }),
            }, q.title)
          );
          for (const c of q.claims) {
            if (!c.id) continue;
            nodes.push(
              h('button', {
                type: 'button',
                class: 'ev-row ev-c',
                role: 'listitem',
                onclick: () => layEvidence({ project, parentId: c.id, questionId: q.id, claimId: c.id }),
              }, c.title)
            );
          }
        }
      }
      listEl.replaceChildren(...nodes);
      clampBox(el, host, rect);
      if (!el.contains(document.activeElement) || document.activeElement === el) {
        (listEl.querySelector('.ev-row') || newInput).focus({ preventScroll: true });
      }
    }).catch((e) => {
      if (dead || pop !== el) return;
      loadState = 'failed';
      sayEl.textContent = 'Questions could not be read. ' + (e?.message || '');
      clampBox(el, host, rect);
      if (!el.contains(document.activeElement) || document.activeElement === el) {
        newInput.focus({ preventScroll: true });
      }
    });
  }

  return {
    action: (info) => {
      if (info?.say) lastSay = info.say;
      return { label: 'Evidence', key: 'Shift+E', run: (runInfo) => open(runInfo) };
    },
    isOpen: () => Boolean(pop),
    key(e, reader) {
      if (pop) {
        if (e.key === 'Escape') { e.preventDefault(); close(true); return true; }
        return false;
      }
      if (e.ctrlKey || e.metaKey || e.altKey || !e.shiftKey) return false;
      if (e.key.toLowerCase() !== 'e' || e.target?.closest?.(EDIT)) return false;
      const page = reader?.flow?.active;
      const host = page?.page?.closest?.('.reading-host');
      if (!page || !host) return false;
      let sel = reader?.notes?.current?.();
      let rect = sel?.range?.getBoundingClientRect?.() || null;
      if (!sel?.parts?.length && reader?.notes?.held) {
        const m = reader.notes.held, b = page.blocks.get(m.block)?.el;
        if (b) {
          const quote = m.quote || b._text?.slice(m.start, m.end) || '';
          sel = { parts: [{ block: m.block, el: b, start: m.start, end: m.end, quote }, ...(m.further || [])], quote };
          rect = page.col.querySelector(`mark[data-a~="${CSS.escape(m.id)}"]`)?.getBoundingClientRect?.() || b.getBoundingClientRect();
        }
      }
      if (!sel?.parts?.length) return false;
      e.preventDefault();
      open({ sel, page, rect, host, hide: () => reader.notes.hide(), say: lastSay });
      return true;
    },
    close: () => close(false),
    destroy() { dead = true; close(false); },
  };
}
