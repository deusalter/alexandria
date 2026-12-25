/* Moving in from Obsidian: what is in the vault, where each folder goes, then a copy. The vault is only ever read. */
import { api, refresh } from '../archive.js';
import { emit } from '../bus.js';
import { h } from '../dom.js';
import { toast } from '../pieces.js';
import { go, hrefFor, redraw } from '../router.js';
import { state } from '../state.js';
import { store } from '../store.js';
import { askServer } from '../stream.js';
import { enc, forget, HOME } from './folders.js';
import { chosen, notebooks, up } from './notebooks.js';
import { toTemplate } from './templates.js';

const num = n => Number(n || 0).toLocaleString('en');
const count = (n, one, many) => (n ? `${num(n)} ${n === 1 ? one : many}` : null);
const b = (label, act, cls = '', more = {}) => h('button', { type: 'button', class: 'mbt ' + cls, onclick: act, ...more }, label);
const last = p => p.split(/[\\/]/).filter(Boolean).pop();
const here = () => state.route.surface === 'human-memory' && state.route.arg === 'movein';

/* path: where the vault is. Then folders, totals, skipped and odd (what is in it, what stays behind, what only Obsidian can show),
   to (what you chose, by folder), may (whether agents may read it, by folder: none until you say so), in (the folder whose folders you see).
   Then run: { done, total, folder, ctrl }, and in the end the report. */
let S = null;
const again = () => here() && redraw();

export function moveIn(P) {
  S ||= { path: store.get('movein.path', '') };
  P.page.classList.add('mv');
  P.page.replaceChildren();
  if (S.report) report(P.page);
  else if (S.run) copying(P.page);
  else if (S.folders) notebooks(P.page, P.app, S, { redraw, copy, close: backOut });
  else {
    where(P.page);
    underWay();
  }
}
/** Esc: one step back. A copy goes on until you stop it. */
export function backOut() {
  if (S && S.run) return;
  if (S?.in && !S.report) {
    S.hand = null;
    S.in = up(S.in);
    return redraw();
  }
  if (S && S.folders && !S.report) {
    S = { path: S.path };
    redraw();
  } else {
    S = null;
    go(HOME);
  }
}

// ---------- where it is ----------
const chooser = window.alexandriaDesktop?.chooseFolder; // the desktop app can show you your folders
function where(page) {
  const box = h('input', {
    class: 'mv-where',
    value: S.path,
    placeholder: 'C:\\Users\\you\\Documents\\Vault',
    'aria-label': 'Where your vault is',
    'data-unsent': '',
    spellcheck: 'false',
    autocomplete: 'off',
  });
  const form = h(
    'form',
    { class: 'mind-empty' },
    h('h1', null, 'Move in from Obsidian'),
    box,
    S.error ? h('p', { class: 'mv-error', role: 'alert' }, S.error) : null,
    S.busy
      ? h('span', { class: 'mv-wait', role: 'status' }, 'Reading your vault')
      : h(
          'div',
          { class: 'mv-acts' },
          chooser ? b('Choose', () => chooser(box.value).then(path => path && ((box.value = path), look(box)))) : null,
          b('Look inside', null, 'main big', { type: 'submit' }),
        ),
  );
  form.addEventListener('submit', e => {
    e.preventDefault();
    look(box);
  });
  box.addEventListener('keydown', e => e.key === 'Escape' && (e.stopPropagation(), backOut()));
  page.append(form);
  box.disabled = !!S.busy;
  box.focus();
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
      folders: [...new Set(['', ...S.to.keys(), ...S.may.keys()])].map(path => ({ path, action: chosen(S.to, path, 'notes'), allowAgents: chosen(S.may, path, false) && chosen(S.to, path, 'notes') !== 'templates' })),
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
  forget();
  emit('archive:changed', { changes: [] });
  refresh().catch(e => console.error(e));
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
  n.querySelector('i').textContent = run.total ? run.folder || '' : 'Reading your vault';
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

// ---------- what came of it ----------
const isNote = p => /^memory\/notes\/.+\.(md|markdown|txt)$/i.test(p);
/** The chapter beside which one from Obsidian was kept: it says there that it has two versions. */
const toChapter = p => { const m = /^manuscripts\/([^/]+)\/(\d+)-/.exec(p || ''); return m && `#studio/${enc(m[1])}/${m[2]}`; };
const toNote = p => `${HOME}/n/${enc(p.replace(/^memory\/notes\//, ''))}`;
function report(page) {
  const R = S.report,
    came = (R.copied || 0) + (R.updated || 0) + (R.conflicts || []).length;
  const some = (one, many, list, row) =>
    list && list.length
      ? h(
          'details',
          null,
          h('summary', null, count(list.length, one, many)),
          h(
            'ul',
            null,
            list.slice(0, 400).map(x => h('li', null, row(x))),
            list.length > 400 ? h('li', null, `and ${num(list.length - 400)} more`) : null,
          ),
        )
      : null;
  const from = (x, why) => [h('span', null, x.path), why ? h('i', null, why) : null];
  /** You said agents may read it, and it was closed before: it opens where it is, for you to say so there. */
  const closed = x => {
    const href = x.ref ? hrefFor(x.ref) : toNote(x.path);
    return href ? h('a', { href }, x.path) : from(x);
  };
  page.append(
    h(
      'div',
      { class: 'mv-report scroller' },
      h(
        'h1',
        null,
        came
          ? R.notesImported
            ? `${num(R.notesImported)} ${R.notesImported === 1 ? 'note is' : 'notes are'} here`
            : 'They are here'
          : R.stopped
            ? 'Nothing was copied'
            : 'Everything was here already',
      ),
      h(
        'p',
        null,
        [
          count(R.daybookEntries, 'day', 'days'),
          count((R.manuscripts || []).length, 'manuscript', 'manuscripts'),
          count((R.sources || []).length, 'book', 'books'),
          count(R.templates, 'template', 'templates'),
          count(R.attachments, 'other file', 'other files'),
          R.stopped ? count(R.remaining, 'file still to come', 'files still to come') : null,
          R.stopped ? null : count(R.linksKept, 'link kept', 'links kept'),
        ]
          .filter(Boolean)
          .join(' · '),
      ),
      h(
        'div',
        { class: 'mv-acts' },
        b('Open them', () => ((S = null), go(HOME)), 'main big'),
        R.stopped && S.folders ? b('Go on', copy, 'big') : b('Look again', () => ((S = { path: S.path }), again()), 'big'),
      ),
      some('file could not be read', 'files could not be read', R.errors, x => from(x, x.error)),
      some('note is kept twice, because both had changed', 'notes are kept twice, because both had changed', R.conflicts, x =>
        /^templates\//.test(x.kept || '') ? h('a', { href: toTemplate(x.kept.slice('templates/'.length)) }, x.path) : isNote(x.kept || '') ? h('a', { href: toNote(x.kept) }, x.path) : toChapter(x.kept) ? h('a', { href: toChapter(x.kept) }, x.path) : from(x),
      ),
      R.staysPrivate?.every(x => isNote('memory/notes/' + x.path))
        ? some('note stays private', 'notes stay private', R.staysPrivate, closed)
        : some('file stays private', 'files stay private', R.staysPrivate, closed),
      some('file is a sync program’s copy of another one', 'files are sync programs’ copies of other ones', R.syncCopies, x => from(x, last(x.of))),
      // Of a copy that was stopped nobody knows yet: what a link leads to may still come.
      some('link leads nowhere', 'links lead nowhere', R.stopped ? null : R.unresolved, x => [h('a', { href: toNote(x.path) }, x.link), h('i', null, x.path)]),
      some(
        'file is copied as it is, with parts only Obsidian can show',
        'files are copied as they are, with parts only Obsidian can show',
        R.notUnderstood,
        x => from(x, x.kind),
      ),
      some('file was left where it is', 'files were left where they are', R.skipped, x => from(x, x.why)),
    ),
  );
}
