// Shared quick cross-project thought ("for: <Project>") used on #studio/projects and inside Studio Home.
// Uses POST /api/notes/file with { folder, title, content, project } when the project has a note folder
// (automatically meshing with folder auto-filing), falling back to a chapter plan question only when confirmed folderless.
import { h } from '../js/dom.js';
import { planKeeper } from './plan-keeper.js';
import { nn, UNTITLED } from './basics.js';

function shortTitle(text) {
  const clean = String(text || '').replace(/[^\p{L}\p{N}\s'-]+/gu, ' ').replace(/\s+/g, ' ').trim();
  const words = clean.split(' ').filter(Boolean).slice(0, 6).join(' ');
  return (words || 'Quick thought').slice(0, 56).trim();
}

/** Single choke point for keeping a quick thought for any project without leaving the current one. */
export async function keepThoughtForProject(api, target, text) {
  const trimmed = String(text || '').trim();
  if (!trimmed || !target) throw new Error('Write a thought first.');
  let folder = target.folder || '';
  if (!folder && target.id) {
    const belongs = await api('GET', `/api/manuscripts/${encodeURIComponent(target.id)}/belongs`);
    folder = belongs?.folders?.[0] || '';
  }
  if (folder) {
    const body = {
      folder,
      title: shortTitle(trimmed),
      content: `${trimmed}\n`,
      ...(target.id ? { project: target.id } : {}),
    };
    const res = await api('POST', '/api/notes/file', body);
    return { kind: 'note', path: res?.note?.path || null, title: target.title || UNTITLED };
  }
  if (!target.id) throw new Error('This project has no work or note folder yet.');
  const encId = encodeURIComponent(target.id);
  const readEpochs = planKeeper.snapshotEpochs(target.id);
  const [draftRes, cur] = await Promise.all([
    api('GET', `/api/manuscripts/${encId}/draft`),
    api('GET', `/api/manuscripts/${encId}/plans`),
  ]);
  const chs = draftRes?.manuscript?.chapters || [];
  if (!chs.length) throw new Error('This project has no chapter or note folder yet.');
  const preferredN = Number(target.leadWork?.stoppedN || 0);
  const liveCh = chs.find((c) => Number(c.n) === preferredN) || chs[0];
  const chN = Number(liveCh.n);
  const prev = cur?.plans?.[nn(chN)] || null;
  const expectedRev = prev?.rev || cur?.emptyRev;
  if (!expectedRev) throw new Error('Could not verify the current chapter plan.');

  planKeeper.observeRead(target.id, chN, prev, {
    emptyRev: cur?.emptyRev || null,
    verified: true,
    readEpoch: readEpochs.get(chN) || 0,
  });
  if (planKeeper.conflictOf(target.id, chN)) {
    throw new Error('This chapter plan has an unresolved conflict. Open it to resolve first.');
  }
  const sendPlan = (id, numN, payload) => api('PUT', `/api/manuscripts/${encodeURIComponent(id)}/plans/${numN}`, payload);
  const saved = await planKeeper.edit(
    target.id,
    chN,
    (plan) => ({ questions: [...(plan.questions || []), trimmed] }),
    sendPlan
  );
  if (!saved) {
    throw new Error(planKeeper.conflictOf(target.id, chN) ? 'This chapter plan changed elsewhere.' : 'Could not keep thought.');
  }
  return { kind: 'plan', path: null, chN, plan: saved, title: target.title || UNTITLED };
}

export function makeQuickThoughtBar({ api, projects, defaultKey = '', onKept, onClose }) {
  let list = (projects || []).filter(Boolean);
  let targetKey = list.some((p) => p.key === defaultKey) ? defaultKey : (list[0]?.key || '');
  let busy = false;

  const selectEl = h('select', {
    class: 'sp-quick-select',
    'aria-label': 'Project for this thought',
    onchange: (e) => { targetKey = e.target.value; },
  });
  const errEl = h('p', { class: 'sp-quick-err', role: 'alert', hidden: true });
  const setError = (msg) => {
    errEl.textContent = msg || '';
    errEl.hidden = !msg;
  };
  const setProjects = (nextProjects) => {
    const prevTarget = list.find((p) => p.key === targetKey);
    list = (nextProjects || []).filter(Boolean);
    if (!list.some((p) => p.key === targetKey)) {
      const byWork = prevTarget?.id ? list.find((p) => p.id === prevTarget.id || p.works?.some((w) => w.id === prevTarget.id)) : null;
      targetKey = byWork?.key || list[0]?.key || '';
    }
    selectEl.replaceChildren(
      ...list.map((p) => h('option', { value: p.key, selected: p.key === targetKey }, p.title || UNTITLED))
    );
    selectEl.value = targetKey;
  };
  setProjects(list);

  const inputEl = h('input', {
    type: 'text',
    class: 'sp-quick-input',
    placeholder: 'A line, a thought, a question',
    'aria-label': 'Quick thought',
    oninput: () => setError(''),
    onkeydown: (e) => {
      if (e.key === 'Escape') { e.preventDefault(); onClose?.(); }
    },
  });
  const saveBtn = h('button', { type: 'submit', class: 'sp-quick-save' }, 'Keep');
  const closeBtn = h('button', { type: 'button', class: 'sp-quick-cancel', onclick: () => onClose?.() }, 'Close');

  const form = h(
    'form',
    {
      class: 'sp-quick-form',
      onsubmit: async (e) => {
        e.preventDefault();
        if (busy) return;
        const text = inputEl.value.trim();
        const target = list.find((p) => p.key === targetKey) || list[0];
        if (!text || !target) return;
        busy = true;
        saveBtn.disabled = true;
        inputEl.disabled = true;
        selectEl.disabled = true;
        setError('');
        try {
          const kept = await keepThoughtForProject(api, target, text);
          if (inputEl.value.trim() === text) inputEl.value = '';
          onKept?.(kept, target);
        } catch (err) {
          const msg = err?.message || 'Could not keep thought.';
          setError(msg);
          onKept?.({ error: msg }, target);
        } finally {
          busy = false;
          saveBtn.disabled = false;
          inputEl.disabled = false;
          selectEl.disabled = false;
        }
      },
    },
    h('label', { class: 'sp-quick-for' }, 'for: ', selectEl),
    inputEl,
    saveBtn,
    closeBtn,
    errEl
  );
  return { form, input: inputEl, setProjects, setError };
}
