// Shared quick cross-project thought ("for: <Project>") used on #studio/projects and inside Studio Home.
// Uses POST /api/notes/file with { folder, title, content, project } when the project has a note folder
// (automatically meshing with folder auto-filing), falling back to a chapter plan question if folderless.
import { h } from '../js/dom.js';
import { nn, UNTITLED } from './text.js';

function shortTitle(text) {
  const clean = String(text || '').replace(/[^\p{L}\p{N}\s'-]+/gu, ' ').replace(/\s+/g, ' ').trim();
  const words = clean.split(' ').filter(Boolean).slice(0, 6).join(' ');
  return (words || 'Quick thought').slice(0, 56).trim();
}

/** Single choke point for keeping a quick thought for any project without leaving the current one. */
export async function keepThoughtForProject(api, target, text) {
  const trimmed = String(text || '').trim();
  if (!trimmed || !target) throw new Error('Write a thought first.');
  if (target.folder) {
    const body = {
      folder: target.folder,
      title: shortTitle(trimmed),
      content: `${trimmed}\n`,
      ...(target.id ? { project: target.id } : {}),
    };
    const res = await api('POST', '/api/notes/file', body);
    return { kind: 'note', path: res?.note?.path || null, title: target.title || UNTITLED };
  }
  if (!target.id) throw new Error('This project has no work or note folder yet.');
  const chN = Number(target.leadWork?.stoppedN || 1);
  const cur = await api('GET', `/api/manuscripts/${encodeURIComponent(target.id)}/plans`).catch(() => ({ plans: {} }));
  const prev = cur?.plans?.[nn(chN)] || {};
  const qs = [...(prev.questions || []), trimmed];
  await api('PUT', `/api/manuscripts/${encodeURIComponent(target.id)}/plans/${chN}`, {
    questions: qs,
    ...(prev.rev ? { expectedRev: prev.rev } : cur?.emptyRev ? { expectedRev: cur.emptyRev } : {}),
  });
  return { kind: 'plan', path: null, title: target.title || UNTITLED };
}

export function makeQuickThoughtBar({ api, projects, defaultKey = '', onKept, onClose }) {
  const list = (projects || []).filter(Boolean);
  let targetKey = list.some((p) => p.key === defaultKey) ? defaultKey : (list[0]?.key || '');
  let busy = false;

  const selectEl = h(
    'select',
    {
      class: 'sp-quick-select',
      'aria-label': 'Project for this thought',
      onchange: (e) => { targetKey = e.target.value; },
    },
    ...list.map((p) => h('option', { value: p.key, selected: p.key === targetKey }, p.title || UNTITLED))
  );
  const inputEl = h('input', {
    type: 'text',
    class: 'sp-quick-input',
    placeholder: 'A line, a thought, a question',
    'aria-label': 'Quick thought',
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
        try {
          const kept = await keepThoughtForProject(api, target, text);
          inputEl.value = '';
          onKept?.(kept, target);
        } catch (err) {
          onKept?.({ error: err?.message || 'Could not keep thought.' }, target);
        } finally {
          busy = false;
          saveBtn.disabled = false;
        }
      },
    },
    h('label', { class: 'sp-quick-for' }, 'for: ', selectEl),
    inputEl,
    saveBtn,
    closeBtn
  );
  return { form, input: inputEl };
}
