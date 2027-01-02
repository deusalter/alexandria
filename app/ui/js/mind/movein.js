/* Moving in from Obsidian: what is in the vault, where each folder goes, then a copy. The vault is only ever read. */
import { api, refresh } from '../archive.js';
import { emit } from '../bus.js';
import { h } from '../dom.js';
import { toast } from '../pieces.js';
import { go, redraw } from '../router.js';
import { state } from '../state.js';
import { store } from '../store.js';
import { askServer } from '../stream.js';
import { forget, HOME } from './folders.js';
import { arrival } from './arrival.js';
import { chosen, idOf, notebooks, up } from './notebooks.js';

const num = n => Number(n || 0).toLocaleString('en');
const b = (label, act, cls = '', more = {}) => h('button', { type: 'button', class: 'mbt ' + cls, onclick: act, ...more }, label);
const here = () => state.route.surface === 'human-memory' && state.route.arg === 'movein';

/* path: where the vault is. Then folders, totals, skipped and odd (what is in it, what stays behind, what only Obsidian can show),
   to (what you chose, by folder), may (whether agents may read it, by folder: none until you say so), in (the folder whose folders you see).
   Then run: { done, total, folder, ctrl }, and in the end the report. */
let S = null;
const again = () => here() && redraw();

export function moveIn(P) {
  let autoPath = '';
  try { autoPath = sessionStorage.getItem('movein.auto') || ''; if (autoPath) sessionStorage.removeItem('movein.auto'); } catch {}
  if (autoPath && !S?.run) {
    S = { path: autoPath };
    P.page.classList.add('mv');
    P.page.replaceChildren();
    where(P.page);
    look({ value: autoPath, focus() {} });
    return;
  }
  S ||= { path: store.get('movein.path', '') };
  P.page.classList.add('mv');
  P.page.replaceChildren();
  if (S.report)
    arrival(P.page, S, {
      open: () => ((S = null), go(HOME)),
      again: () => ((S = { path: S.path }), again()),
      goOn: S.report.stopped && S.folders ? copy : null,
    });
  else if (S.run) copying(P.page);
  else if (S.folders) notebooks(P.page, P.app, S, { redraw, copy, close: () => ((S.in = ''), backOut()), open: () => ((S = null), go(HOME)) });
  else {
    where(P.page);
    underWay();
  }
}
/** In-page step back (or hold while copying); returns false when Escape should leave #human-memory/movein. */
export function closeOne() {
  if (S && S.run) return true;
  if (S?.in && !S.report) {
    S.hand = idOf(S.in); // the one you were in
    S.in = up(S.in);
    redraw();
    return true;
  }
  if (S && S.folders && !S.report) {
    S = { path: S.path };
    redraw();
    return true;
  }
  if (S?.manual && Array.isArray(S.found) && S.found.length && !S.report) {
    S.manual = false;
    S.unsent = false;
    redraw();
    return true;
  }
  if (S?.unsent && !S.report) {
    S.unsent = false;
    const ae = document.activeElement;
    if (ae && ae.closest?.('#main .mv')) {
      if (/^(INPUT|TEXTAREA|SELECT)$/.test(ae.tagName) || ae.isContentEditable) {
        const next = document.querySelector('#main .mv .mv-go:not([hidden]), #main .mv .mv-choose:not([hidden])');
        (next || document.getElementById('main'))?.focus({ preventScroll: true });
      }
      return true;
    }
  }
  S = null;
  return false;
}

/** Clears transient unsent-input state when leaving #human-memory/movein via navigation. */
export function leave() {
  if (S) S.unsent = false;
}

/** Esc: one step back. A copy goes on until you stop it. */
export function backOut() {
  if (!closeOne()) go(HOME);
}

// ---------- where it is ----------
function where(page) {
  const at = S;
  const hasChooser = typeof window.alexandriaDesktop?.chooseFolder === 'function';
  const box = h('input', {
    class: 'mv-where',
    value: S.path,
    placeholder: 'Folder',
    'aria-label': 'Folder of notes',
    'data-unsent': '',
    spellcheck: 'false',
    autocomplete: 'off',
  });
  const pickFolder = async () => {
    const chooser = window.alexandriaDesktop?.chooseFolder;
    if (!chooser) return;
    const chosenPath = await chooser(box.value);
    if (chosenPath && box.isConnected) {
      box.value = chosenPath;
      look(box);
    }
  };
  const foundHost = h('div', { class: 'mv-found', hidden: true });
  const chooseBtn = hasChooser ? b('Choose a folder', pickFolder, 'main big mv-choose', { disabled: !!S.busy }) : null;
  const lookBtn = b('Look inside', null, hasChooser ? 'mv-go' : 'main big mv-go', { type: 'submit', hidden: !box.value.trim() });
  box.addEventListener('input', () => {
    at.path = box.value;
    at.unsent = Boolean(box.value.trim());
    lookBtn.hidden = !box.value.trim();
  });
  box.addEventListener('keydown', e => {
    if (e.key === 'Escape' && box.value.trim()) at.unsent = false;
  });
  const pathRow = h('div', { class: 'mv-row' }, box, hasChooser ? lookBtn : null);
  const acts = S.busy
    ? h('span', { class: 'mv-wait', role: 'status' }, 'Reading the folder')
    : hasChooser
      ? null
      : h('div', { class: 'mv-acts' }, lookBtn);
  const manualHost = hasChooser
    ? h('div', { class: 'mv-manual has-chooser' }, S.busy ? acts : chooseBtn, pathRow)
    : h('div', { class: 'mv-manual' }, box, acts);
  const otherBtn = h(
    'button',
    {
      type: 'button',
      class: 'mbt mv-other',
      hidden: true,
      onclick: () => {
        at.manual = true;
        manualHost.hidden = false;
        otherBtn.hidden = true;
        box.focus();
      },
    },
    'Another folder',
  );
  const renderFound = vaults => {
    if (!vaults.length || !foundHost.isConnected) return;
    foundHost.hidden = false;
    foundHost.replaceChildren(
      ...vaults.map(v =>
        h(
          'button',
          {
            type: 'button',
            class: 'mv-found-row',
            disabled: !!S.busy,
            onclick: () => {
              box.value = v.path;
              look(box);
            },
          },
          h('span', { class: 'mv-found-name' }, v.name),
          h('span', { class: 'mv-found-path' }, v.path),
        ),
      ),
    );
    const hideManual = !at.manual && !S.error && !S.busy;
    manualHost.hidden = hideManual;
    otherBtn.hidden = !hideManual;
    if (hideManual && (!document.activeElement || document.activeElement === document.body || document.activeElement === box)) {
      foundHost.querySelector('.mv-found-row')?.focus({ preventScroll: true });
    }
  };
  const form = h(
    'form',
    { class: 'mind-empty' },
    h('h1', null, 'A folder of notes'),
    foundHost,
    otherBtn,
    manualHost,
    S.error ? h('p', { class: 'mv-error', role: 'alert' }, S.error) : null,
  );
  form.addEventListener('submit', e => {
    e.preventDefault();
    if (manualHost.hidden && Array.isArray(at.found) && at.found.length === 1) {
      box.value = at.found[0].path;
    }
    look(box);
  });
  form.addEventListener('keydown', e => {
    if (e.key === 'Enter' && manualHost.hidden && Array.isArray(at.found) && at.found.length === 1 && !e.target.closest('button')) {
      e.preventDefault();
      box.value = at.found[0].path;
      look(box);
    }
  });
  page.append(form);
  box.disabled = !!S.busy;
  if (Array.isArray(at.found)) renderFound(at.found);
  else if (!at.busy) {
    api('GET', '/api/import/found?only=obsidian')
      .then(got => {
        const vaults = Array.isArray(got?.obsidian) ? got.obsidian : [];
        at.found = vaults;
        if (S === at) renderFound(vaults);
      })
      .catch(() => {
        at.found = [];
      });
  }
  if (!manualHost.hidden) (hasChooser && !S.error && !box.value.trim() ? chooseBtn : box)?.focus();
}
async function look(box) {
  const at = { path: box.value.trim().replace(/^"|"$/g, ''), busy: true };
  if (!at.path) return box.focus();
  S = at;
  store.set('movein.path', at.path);
  redraw();
  try {
    const got = await api('POST', '/api/notes/import/obsidian/dry-run', { vaultPath: at.path });
    if (!got.folders.some(f => f.notes || f.attachments)) throw new Error('There is nothing in this folder to bring in.');
    Object.assign(at, {
      folders: got.folders,
      totals: got.totals || {},
      skipped: got.skipped || [],
      odd: got.notUnderstood || [],
      to: new Map(),
      may: new Map(),
      in: '',
    });
    for (const f of got.folders) if (f.suggest && f.suggest !== chosen(at.to, f.path, 'notes')) at.to.set(f.path, f.suggest);
  } catch (e) {
    at.error = e.message;
  }
  at.busy = false;
  if (S === at) again();
}

// ---------- the copy ----------
function copy() {
  const run = (S.run = { done: 0, total: 0, folder: '', ctrl: new AbortController() }),
    at = S;
  const stopped = why => {
    S = { path: at.path, error: why };
    again();
  };
  at.report = null;
  redraw();
  askServer(
    '/api/notes/import/obsidian/run?stream=1',
    {
      vaultPath: S.path,
      // Where it goes is said only of a folder you chose it for: one that agents may read is still part of the manuscript it lies in.
      folders: [...new Set(['', ...S.to.keys(), ...S.may.keys()])].map(path => ({ path, ...((!path || S.to.has(path)) && { action: chosen(S.to, path, 'notes') }), allowAgents: chosen(S.may, path, false) && chosen(S.to, path, 'notes') !== 'templates' })),
    },
    {
      ctrl: run.ctrl,
      otherwise: 'progress',
      onFail: stopped,
      unfinished: async () => (await underWay(at)) || stopped('It stopped before it was done. What was copied is here; look again to go on.'),
      onEvent(kind, d) {
        if (kind === 'progress') {
          Object.assign(run, d);
          fill(run);
        }
        if (kind !== 'done') return false;
        arrived(at, d.report || d);
        return true;
      },
    },
  );
}
function arrived(at, report) {
  at.run = null;
  at.report = report;
  if (!report.stopped && (report.copied || report.updated || report.conflicts?.length)) emit('import:kept');
  forget();
  emit('archive:changed', { changes: [] });
  at.known = refresh().catch(e => console.error(e));
  again();
}
/** A copy goes on while the page is away: it is shown again, and says true when there was one. */
async function underWay(at) {
  const look = () => api('GET', '/api/notes/import/obsidian/progress').catch(() => null);
  let now = await look();
  if (!now?.running || (!at && (S?.run || S?.folders || S?.busy))) return false;
  at = S = at || { path: store.get('movein.path', '') };
  at.run = { ...now };
  again();
  while (S === at && now?.running) {
    await new Promise(r => setTimeout(r, 500));
    now = await look();
    if (now?.running) fill(Object.assign(at.run, now));
  }
  if (S !== at) return true;
  if (now?.lastReport) arrived(at, now.lastReport);
  else {
    S = { path: at.path, error: now?.lastError };
    again();
  }
  return true;
}
function fill(run) {
  const n = document.querySelector('.mv-now');
  if (!n) return;
  n.querySelector('b').textContent = run.total ? num(run.done) : '';
  n.querySelector('i').textContent = run.total ? run.folder || '' : 'Reading the folder';
  n.querySelector('.mv-bar').style.transform = `scaleX(${run.total ? run.done / run.total : 0})`;
}
function copying(page) {
  page.append(
    h(
      'div',
      { class: 'mind-empty mv-now', role: 'status' },
      h('b'),
      h('span', { class: 'mv-line' }, h('span', { class: 'mv-bar' })),
      h('i'),
      b(
        'Stop',
        async e => {
          const button = e.currentTarget;
          button.disabled = true;
          button.textContent = 'Stopping';
          await api('POST', '/api/notes/import/obsidian/stop').catch(x => {
            button.disabled = false;
            button.textContent = 'Stop';
            toast(x.message);
          });
        },
        'big',
      ),
    ),
  );
  fill(S.run);
}
