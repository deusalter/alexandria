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
import { arrow, openMenu } from '../menu.js';
import { toTemplate } from './templates.js';

const MANY = 6; // names given for one reason
const TO = { notes: 'Notes', daybook: 'Your days', manuscript: 'Studio', sources: 'Library', templates: 'Templates', exclude: 'Leave out' };
const num = n => Number(n || 0).toLocaleString('en');
const count = (n, one, many) => (n ? `${num(n)} ${n === 1 ? one : many}` : null);
const b = (label, act, cls = '', more = {}) => h('button', { type: 'button', class: 'mbt ' + cls, onclick: act, ...more }, label);
const last = p => p.split(/[\\/]/).filter(Boolean).pop();
const here = () => state.route.surface === 'human-memory' && state.route.arg === 'movein';

/* path: where the vault is. Then folders, totals, skipped and odd (what is in it, what stays behind, what only Obsidian can show),
   to (what you chose, by folder), may (whether agents may read it, by folder: none until you say so), all (reasons told in full), open (folders whose folders show). Then run: { done, total, folder, ctrl }, and in the end the report. */
let S = null;
const again = () => here() && redraw();

export function moveIn(P) {
  S ||= { path: store.get('movein.path', '') };
  P.page.classList.add('mv');
  P.page.replaceChildren();
  if (S.report) report(P.page);
  else if (S.run) copying(P.page);
  else if (S.folders) table(P.page);
  else {
    where(P.page);
    underWay();
  }
}
/** Esc: one step back. A copy goes on until you stop it. */
export function backOut() {
  if (S && S.run) return;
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
      all: new Set(),
      open: new Set(['']),
    });
    for (const f of got.folders) if (f.suggest && f.suggest !== chosen(at.to, f.path, 'notes')) at.to.set(f.path, f.suggest);
    // A folder that goes somewhere else than the one it is in is in sight from the start.
    for (const f of got.folders)
      if (f.path && chosen(at.to, f.path, 'notes') !== chosen(at.to, up(f.path), 'notes'))
        for (let p = up(f.path); p; p = up(p)) at.open.add(p);
  } catch (e) {
    at.error = e.message;
  }
  at.busy = false;
  if (S === at) again();
}

// ---------- where each folder goes ----------
const up = p => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : p === '' ? null : '');
/** What you chose for a folder, or for the nearest one it is in. */
function chosen(map, path, otherwise) {
  for (let p = path; p != null; p = up(p)) if (map.has(p)) return map.get(p);
  return otherwise;
}
const goesTo = p => chosen(S.to, p, 'notes');
const mayRead = p => chosen(S.may, p, false);

function table(page) {
  const kids = new Map();
  for (const f of S.folders) if (f.path) kids.set(up(f.path), [...(kids.get(up(f.path)) || []), f]);
  // The counts of a folder hold those of the folders in it, only the vault's own do not. This is what is in it and nowhere deeper.
  const own = (f, k) => (!f.path ? f[k] || 0 : (kids.get(f.path) || []).reduce((n, x) => n - (x[k] || 0), f[k] || 0));
  const shown = f => {
    for (let p = up(f.path); p != null; p = up(p)) if (!S.open.has(p)) return false;
    return true;
  };
  const set = (map, f, value) => {
    for (const p of [...map.keys()]) if (p !== f.path && (!f.path || p.startsWith(f.path + '/'))) map.delete(p); // it goes for all of it
    map.set(f.path, value);
    S.touched = true;
    draw();
  };
  const list = h('div', { class: 'mv-list scroller', role: 'table', 'aria-label': 'What comes' }),
    stays = h('section', { class: 'mv-stays scroller', tabindex: '-1', 'aria-label': 'What stays behind' }),
    foot = h('footer', { class: 'mv-foot' });
  /** What stays in Obsidian, by the reason it does; then what comes but can only be shown there. */
  function behind() {
    const why = new Map(),
      add = (reason, name) => why.set(reason, [...(why.get(reason) || []), name]),
      plain = why => (/metadata/i.test(why) ? 'System files' : why.replace(/ \(\.\w+\)$/, ''));
    for (const f of S.folders) if (goesTo(f.path) === 'exclude' && (f.path ? goesTo(up(f.path)) !== 'exclude' : true)) add('You leave it out', f.path || last(S.path));
    for (const x of S.skipped) add(plain(x.why), x.path);
    const odd = new Map(),
      templater = S.odd.filter(x => x.kind === 'templater' && goesTo(up(x.path)) === 'templates').map(x => last(x.path).replace(/\.md$/i, ''));
    for (const x of S.odd)
      if (x.kind !== 'templater' && goesTo(up(x.path)) !== 'exclude') {
        const reason = x.kind === 'non-utf8' ? 'Its letters cannot be read' : 'Only Obsidian can show it';
        odd.set(reason, [...(odd.get(reason) || []), last(x.path)]);
      }
    const part = (title, groups) =>
      groups.length
        ? [h('h2', null, title), h('dl', null, groups.flatMap(([reason, names]) => [h('dt', null, reason), h('dd', null, S.all.has(reason) ? names.join(', ') : names.slice(0, MANY).join(', '), names.length > MANY && !S.all.has(reason) ? [' ', b(`and ${num(names.length - MANY)} more`, () => (S.all.add(reason), behind(), stays.focus({ preventScroll: true })), 'mv-all')] : null)]))]
        : [];
    stays.replaceChildren(
      ...part('Stays behind', [...why]),
      ...part('Comes as a plain file', [...odd]),
      ...part('Templates', templater.length ? [['Templater’s commands stay as they are', templater]] : []),
    );
  }

  const may = (f, on, label, said) =>
    h(
      'button',
      {
        type: 'button',
        class: 'mbt mv-may',
        role: 'checkbox',
        'aria-checked': String(on),
        'aria-label': label,
        'data-key': 'may|' + (said ? '*' : f.path),
        onclick: () => set(S.may, f, on !== true),
      },
      said,
      h('i', { class: 'md-box', 'aria-hidden': 'true' }),
    );
  function row(f) {
    const to = goesTo(f.path),
      inside = kids.has(f.path),
      open = S.open.has(f.path),
      name = f.path ? last(f.path) : last(S.path);
    const where = b(
      [TO[to], arrow()],
      e =>
        openMenu(
          e.currentTarget,
          Object.entries(TO).map(([k, label]) => ({ label, on: k === to, act: () => set(S.to, f, k) })),
        ),
      '',
      {
        'data-key': 'to|' + f.path,
        'aria-label': `${name} goes to ${TO[to]}`,
        'aria-haspopup': 'menu',
        'aria-expanded': 'false',
      },
    );
    const n = f.path ? f : S.totals; // a choice for the vault itself goes for all of it
    const status = n.conflict
      ? count(n.conflict, 'kept twice', 'kept twice')
      : n.new
        ? n.same ? count(n.new, 'new', 'new') : ''
        : n.changed
          ? count(n.changed, 'changed', 'changed')
          : n.notes
            ? 'here already'
            : '';
    return h(
      'div',
      {
        class: 'mv-row' + (to === 'exclude' ? ' out' : ''),
        role: 'row',
        style: { '--d': f.path ? f.path.split('/').length : 0 },
        'data-path': f.path,
      },
      h(
        'span',
        { role: 'cell' },
        inside && f.path
          ? h(
              'button',
              {
                type: 'button',
                class: 'mv-name',
                'data-key': 'name|' + f.path,
                'aria-expanded': String(open),
                onclick: () => (open ? S.open.delete(f.path) : S.open.add(f.path), draw()),
              },
              name,
              h('i', { 'aria-hidden': 'true' }, open ? '−' : '+'),
            )
          : h('span', { class: 'mv-name' }, name),
      ),
      h('s', { 'aria-hidden': 'true' }),
      h('span', { class: 'mv-n', role: 'cell' }, count(n.notes, 'note', 'notes') || count(n.attachments, 'other file', 'other files')),
      h('span', { class: 'mv-n', role: 'cell' }, status),
      h('span', { role: 'cell' }, where),
      h('span', { role: 'cell' }, to === 'exclude' || to === 'templates' ? null : may(f, mayRead(f.path), `Agents may read ${name}`)),
    );
  }
  function draw() {
    const at = list.scrollTop,
      key = document.activeElement?.dataset?.key;
    const come = S.folders.filter(f => !['exclude', 'templates'].includes(goesTo(f.path))), // agents are never given templates
      read = come.filter(f => mayRead(f.path)).length;
    list.replaceChildren(
      h('div', { class: 'mv-top', role: 'row' }, h('span', { role: 'cell' }, !come.length ? null : may({ path: '' }, read ? (read === come.length ? true : 'mixed') : false, 'Agents may read all of it', 'Agents may read'))),
      ...S.folders.filter(shown).map(row),
    );
    list.scrollTop = at;
    behind();
    if (key) [...list.querySelectorAll('[data-key]')].find(x => x.dataset.key === key)?.focus({ preventScroll: true });
    const going = S.folders.filter(f => goesTo(f.path) !== 'exclude'),
      sum = k => going.reduce((n, f) => n + own(f, k), 0),
      fresh = sum('new') + sum('changed') + sum('conflict'),
      nothing = !fresh && !S.touched,
      all = [count(sum('notes'), 'note', 'notes'), count(sum('attachments'), 'other file', 'other files')].filter(Boolean).join(' and ');
    foot.replaceChildren(
      h(
        'span',
        null,
        !fresh && all ? `${all}, all here already` : sum('same') ? `${all}, ${num(fresh)} new or changed` : all,
      ),
      b('Cancel', backOut),
      nothing ? b('Open them', () => ((S = null), go(HOME)), 'main big') : b('Copy them in', copy, 'main big', { disabled: !going.length }),
    );
  }
  page.append(h('header', { class: 'mv-head' }, h('h1', null, last(S.path))), list, stays, foot);
  draw();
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
      folders: [...new Set(['', ...S.to.keys(), ...S.may.keys()])].map(path => ({ path, action: goesTo(path), allowAgents: mayRead(path) && goesTo(path) !== 'templates' })),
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
  const known = refresh().catch(e => console.error(e));
  again();
  known.then(lead);
}
/** What has just come has its place a moment later, when the archive was read again: then its name leads there. */
function lead() {
  for (const n of document.querySelectorAll('.mv-report [data-ref]')) {
    const href = hrefFor(n.dataset.ref);
    if (href) n.replaceWith(h('a', { href }, n.textContent));
  }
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
    return href ? h('a', { href }, x.path) : h('span', { 'data-ref': x.ref }, x.path);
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
