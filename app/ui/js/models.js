/* Which model an agent uses: kept per place (reading, writing) with a default in Settings.
   Never hardcodes version numbers: uses the models the installed program itself offers,
   plus anything the person typed under "Another model…", and shows the exact version the
   program reports with each answer. */
import { agentName } from './archive.js';
import { emit } from './bus.js';
import { h } from './dom.js';
import { store } from './store.js';

const WRITING_PLACES = new Set(['studio', 'note', 'memory', 'questions', 'sources']);
export const placeGroup = (place) => (WRITING_PLACES.has(String(place || '').toLowerCase()) ? 'writing' : 'reading');

const VALID_MODEL_RE = /^[a-z0-9][a-z0-9._:/ ()[\]-]{0,79}$/i;

/** Format a CLI-reported model string cleanly (never guesses a version not in raw). */
export function formatModelName(raw) {
  const s = typeof raw === 'string' ? raw.trim() : '';
  if (!s) return '';
  const base = s.replace(/[-_]\d{8}$/, '');
  const claudeNew = /^claude[-_](haiku|sonnet|opus|fable)[-_](\d+)(?:[-_.](\d+))?$/i.exec(base);
  if (claudeNew) {
    const fam = claudeNew[1][0].toUpperCase() + claudeNew[1].slice(1).toLowerCase();
    return claudeNew[3] ? `${fam} ${claudeNew[2]}.${claudeNew[3]}` : `${fam} ${claudeNew[2]}`;
  }
  const claudeOld = /^claude[-_](\d+)(?:[-_.](\d+))?[-_](haiku|sonnet|opus|fable)$/i.exec(base);
  if (claudeOld) {
    const fam = claudeOld[3][0].toUpperCase() + claudeOld[3].slice(1).toLowerCase();
    return claudeOld[2] ? `${fam} ${claudeOld[1]}.${claudeOld[2]}` : `${fam} ${claudeOld[1]}`;
  }
  if (/^(haiku|sonnet|opus|fable)$/i.test(base)) {
    return base[0].toUpperCase() + base.slice(1).toLowerCase();
  }
  const clean = base;
  if (/\s/.test(clean) || /[A-Z]/.test(clean)) {
    return clean.replace(/^(GPT-\d+(?:\.\d+)?)-([A-Z])/i, '$1 $2');
  }
  const gpt = /^gpt-(\d+(?:\.\d+)?)(?:-(.+))?$/i.exec(clean);
  if (gpt) {
    const rest = gpt[2]
      ? ' ' + gpt[2].split('-').map((w) => (w ? w[0].toUpperCase() + w.slice(1) : '')).join(' ')
      : '';
    return `GPT-${gpt[1]}${rest}`;
  }
  const gem = /^gemini-(.+)$/i.exec(clean);
  if (gem) {
    return 'Gemini ' + gem[1].split('-').map((w) => (w ? w[0].toUpperCase() + w.slice(1) : '')).join(' ');
  }
  return clean;
}

/** Answer signature: "Claude Code · Haiku 5.5" when the program reported its model, else "Claude Code". */
export function signatureParts(agentId, reportedModel) {
  const model = formatModelName(reportedModel);
  return { agent: agentName(agentId), model };
}

/** Custom models the person has typed for an agent under "Another model…". */
export function customModels(agentId) {
  const saved = store.get(`agents.customModels.${agentId}`, []);
  return Array.isArray(saved) ? saved.filter((x) => typeof x === 'string' && x.trim()) : [];
}

/** Keep a model typed under "Another model…" so it appears in the list from then on. */
export function rememberCustomModel(agentId, raw) {
  const id = String(raw || '').trim();
  if (!id || id.startsWith('-') || id.length > 80 || !VALID_MODEL_RE.test(id)) return null;
  const prev = customModels(agentId);
  if (!prev.includes(id)) store.set(`agents.customModels.${agentId}`, [...prev, id]);
  return id;
}

/** The short list of choices for an agent: "Alexandria chooses", "As in <Agent>", discovered models, and kept custom models. */
export function modelsFor(agentId, agentList) {
  const seen = new Set(['auto', '']);
  const out = [
    { id: 'auto', label: 'Alexandria chooses' },
    { id: '', label: `As in ${agentName(agentId)}` },
  ];
  const info = Array.isArray(agentList) ? agentList.find((a) => a.id === agentId) : null;
  const discovered = Array.isArray(info?.models) ? info.models : [];
  for (const m of discovered) {
    const id = typeof m === 'string' ? m.trim() : String(m?.id || '').trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const label = (typeof m === 'object' && m?.label) ? String(m.label) : (formatModelName(id) || id);
    out.push({ id, label });
  }
  for (const id of customModels(agentId)) {
    if (seen.has(id)) continue;
    seen.add(id);
    out.push({ id, label: formatModelName(id) || id });
  }
  return out;
}

/** Chosen model id for an agent in a place ('auto' means "Alexandria chooses", '' means "As in <Agent>"). */
export function chosenModel(agentId, place = null) {
  if (!agentId) return 'auto';
  if (place) {
    const group = placeGroup(place);
    const placed = store.get(`agents.model.${group}.${agentId}`, null);
    if (typeof placed === 'string') return placed;
  }
  const fallback = store.get(`agents.model.${agentId}`, 'auto');
  return typeof fallback === 'string' ? fallback : 'auto';
}

/** Save model choice for a place (reading/writing), or as the default when place is null (Settings). */
export function setChosenModel(agentId, modelId, place = null) {
  const val = modelId === '' ? '' : String(modelId || 'auto').trim();
  if (place) {
    store.set(`agents.model.${placeGroup(place)}.${agentId}`, val);
  } else {
    store.set(`agents.model.${agentId}`, val);
    // Changing the default in Settings clears place overrides so the choice takes effect immediately.
    store.set(`agents.model.reading.${agentId}`, null);
    store.set(`agents.model.writing.${agentId}`, null);
  }
  emit('agents:model', { agent: agentId, model: val, place: place ? placeGroup(place) : null });
  return val;
}

/** Short display label for the chosen model (e.g. "Alexandria chooses", "Haiku", or "As in Claude Code"). */
export function chosenModelLabel(agentId, modelId, agentList) {
  const id = modelId === '' ? '' : String(modelId ?? 'auto').trim();
  if (id === 'auto') return 'Alexandria chooses';
  if (!id) return `As in ${agentName(agentId)}`;
  const found = modelsFor(agentId, agentList).find((m) => m.id === id);
  return found ? found.label : (formatModelName(id) || id);
}

/** Question kinds where the person previously pressed "Ask <Stronger>" so local rules step up next time. */
export function escalatedKinds(book) {
  if (!book) return [];
  const saved = store.get('agents.escalatedKinds.' + book, []);
  return Array.isArray(saved) ? saved.filter((x) => typeof x === 'string' && x.trim()) : [];
}

/** Remember that a question kind needed a stronger answer. */
export function rememberEscalation(kind, book) {
  const k = String(kind || '').trim();
  if (!k || !book) return;
  const prev = escalatedKinds(book);
  if (!prev.includes(k)) store.set('agents.escalatedKinds.' + book, [...prev, k]);
}

let activePicker = null;

export function closeModelPicker(restore = false) {
  if (!activePicker) return false;
  const cur = activePicker;
  activePicker = null;
  cur.close(restore);
  return true;
}

/**
 * Open the short model list for one agent.
 * When `inlineHost` is given (e.g. inside a leaf), renders inline inside it so it never lies over book text.
 * Otherwise opens anchored beside `anchor`, flipping above if near the bottom of the viewport.
 */
export function openModelPicker({ anchor, agentId, place = null, agentList = [], inlineHost = null, onPick, onClose } = {}) {
  closeModelPicker(false);
  if (!agentId) return null;

  const current = chosenModel(agentId, place);
  const items = modelsFor(agentId, agentList);
  const inline = Boolean(inlineHost);

  const list = h('div', {
    class: 'mdl-list' + (inline ? ' is-inline' : ''),
    role: 'menu',
    'aria-label': `Model for ${agentName(agentId)}`,
    'data-agent': agentId,
  });

  const pick = (id) => {
    setChosenModel(agentId, id, place);
    close(true);
    onPick?.(id);
  };

  const buttons = [];
  for (const item of items) {
    const active = item.id === current;
    const btn = h('button', {
      type: 'button',
      class: 'mdl-opt',
      role: 'menuitemradio',
      'aria-checked': String(active),
      'data-model': item.id,
      onmousedown: (e) => { if (!inline) e.preventDefault(); },
      onclick: () => pick(item.id),
    }, h('span', { class: 'mdl-mark', 'aria-hidden': 'true' }), h('span', { class: 'mdl-label' }, item.label));
    buttons.push(btn);
    list.append(btn);
  }

  let typing = false;
  const otherBtn = h('button', {
    type: 'button',
    class: 'mdl-opt mdl-other',
    role: 'menuitem',
    onclick: () => openOther(),
  }, h('span', { class: 'mdl-mark', 'aria-hidden': 'true' }), h('span', { class: 'mdl-label' }, 'Another model…'));
  buttons.push(otherBtn);
  list.append(otherBtn);

  function openOther() {
    if (typing) return;
    typing = true;
    const input = h('input', {
      type: 'text',
      class: 'mdl-input',
      placeholder: 'Model name',
      'aria-label': `Another model for ${agentName(agentId)}`,
      autocomplete: 'off',
      spellcheck: 'false',
    });
    const err = h('p', { class: 'mdl-err', role: 'alert', hidden: true });
    input.addEventListener('input', () => { err.hidden = true; err.textContent = ''; });
    const form = h('form', {
      class: 'mdl-custom',
      onsubmit: (e) => {
        e.preventDefault();
        const raw = input.value.trim();
        if (!raw) { input.focus(); return; }
        const saved = rememberCustomModel(agentId, raw);
        if (!saved) {
          err.textContent = 'That model name is not valid.';
          err.hidden = false;
          input.focus();
          return;
        }
        pick(saved);
      },
    }, h('div', { class: 'mdl-custom-row' }, input, h('button', { type: 'submit', class: 'mdl-use' }, 'Use')), err);
    otherBtn.replaceWith(form);
    input.focus({ preventScroll: true });
  }

  const move = (delta) => {
    const focusable = [...list.querySelectorAll('button[role]')];
    if (!focusable.length) return;
    const i = focusable.indexOf(document.activeElement);
    const next = focusable[(i + delta + focusable.length) % focusable.length];
    next?.focus({ preventScroll: true });
  };

  list.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      close(true);
      return;
    }
    if (typing && e.target.tagName === 'INPUT') {
      e.stopPropagation();
      return;
    }
    if (e.key === 'ArrowDown') { e.preventDefault(); e.stopPropagation(); move(1); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); e.stopPropagation(); move(-1); }
    else if (e.key === 'Home') { e.preventDefault(); e.stopPropagation(); list.querySelector('button[role]')?.focus({ preventScroll: true }); }
    else if (e.key === 'End') { e.preventDefault(); e.stopPropagation(); [...list.querySelectorAll('button[role]')].at(-1)?.focus({ preventScroll: true }); }
  });

  const onDown = (e) => {
    if (list.contains(e.target) || anchor?.contains?.(e.target)) return;
    close(false);
  };
  const onResize = () => { if (!inline) position(); };

  function position() {
    if (inline || !anchor) return;
    const r = anchor.getBoundingClientRect();
    list.style.position = 'fixed';
    list.style.left = Math.max(12, Math.min(r.left, innerWidth - 252)) + 'px';
    const estH = list.offsetHeight || (items.length + 1) * 32 + 12;
    const below = innerHeight - r.bottom - 64;
    const above = r.top - 56;
    if (below >= estH || below >= above) {
      list.style.top = (r.bottom + 4) + 'px';
      list.style.bottom = '';
    } else {
      list.style.top = '';
      list.style.bottom = (innerHeight - r.top + 4) + 'px';
    }
  }

  let closed = false;
  function close(restore) {
    if (closed) return;
    closed = true;
    document.removeEventListener('pointerdown', onDown, true);
    removeEventListener('resize', onResize);
    anchor?.setAttribute('aria-expanded', 'false');
    list.remove();
    if (activePicker?.el === list) activePicker = null;
    if (restore && anchor?.isConnected) anchor.focus({ preventScroll: true });
    onClose?.();
  }

  if (inline) {
    inlineHost.replaceChildren(list);
  } else {
    document.body.append(list);
    position();
  }
  anchor?.setAttribute('aria-expanded', 'true');
  const start = list.querySelector('[aria-checked="true"]') || buttons[0];
  start?.focus({ preventScroll: true });

  setTimeout(() => {
    if (!closed) {
      document.addEventListener('pointerdown', onDown, true);
      addEventListener('resize', onResize);
    }
  }, 0);

  activePicker = { el: list, close };
  return activePicker;
}
