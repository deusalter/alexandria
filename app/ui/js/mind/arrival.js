/* A vault that has come: its own words on the page. The note the others lead to with the sentences that lead there, a
   picture out of it, the days written last and a manuscript; under them what came, and what somebody may want to look at.
   movein.js opens it. */
import { api, date } from '../archive.js';
import { h, picture, shape } from '../dom.js';
import { hrefFor } from '../router.js';
import { asRead, enc, HOME, opening } from './folders.js';
import { toTemplate } from './templates.js';

const num = n => Number(n || 0).toLocaleString('en');
const count = (n, one, many = one + 's') => (n ? `${num(n)} ${n === 1 ? one : many}` : null);
const last = p => p.split(/[\\/]/).filter(Boolean).pop();
const isNote = p => /^memory\/notes\/.+\.(md|markdown|txt)$/i.test(p);
const toNote = p => `${HOME}/n/${enc(p.replace(/^memory\/notes\//, ''))}`;
/** The chapter beside which one from Obsidian was kept: it says there that it has two versions. */
const toChapter = p => { const m = /^manuscripts\/([^/]+)\/(\d+)-/.exec(p || ''); return m && `#studio/${enc(m[1])}/${m[2]}`; };

/** How something begins, in so many letters: to the end of a sentence when one ends late enough, or as far as whole words go. */
export function beginning(s, most, late = 0.45) {
  if (s.length <= most) return opening(s);
  const some = s.slice(0, most), end = [...some.matchAll(/[.!?…。！？]["'”’»)\]]*(?=\s)/g)].map(m => m.index + m[0].length).at(-1) || 0;
  if (end > most * late) return asRead(some.slice(0, end));
  const whole = asRead(/\s/.test(s[most]) ? some : some.replace(/\s+(?:\S{1,30}|[!-~]+|\S*:\/\/\S*)$/, ''));
  return whole.replace(/(\s[«“„‘"'([]*)+$/, '').replace(/[\s,;:，、；：،؛–—-]+$/, '') + '…';
}

/** How many letters of the note the others lead to, of a sentence that leads there, and of each day or note below: fewer where the page is lower. */
const LETTERS = [[300, 150, 170], [240, 110, 110], [180, 80, 70], [150, 70, 45]];

/** page, S: what movein.js knows, with its report. acts: { open(), again(), goOn() or null }. */
export function arrival(page, S, { open, again, goOn }) {
  page.className = 'page mind even ar';
  const R = S.report,
    came = (R.copied || 0) + (R.updated || 0) + (R.conflicts || []).length;
  const main = h('div', { class: 'ar-main scroller' });
  const said = [
    count(R.notesImported, 'note'),
    count(R.daybookEntries, 'day'),
    count((R.manuscripts || []).length, 'manuscript'),
    count((R.sources || []).length, 'book'),
    count(R.templates, 'template'),
    count(R.attachments, 'other file'),
    R.stopped ? count(R.remaining, 'file still to come', 'files still to come') : null,
  ].filter(Boolean).join(' · ');
  const nothing = came ? '' : R.stopped ? 'Nothing was copied' : 'Everything was here already';
  const lists = listsOf(R);
  const title = h('h1', { tabindex: '-1' }, last(R.vaultPath || S.path || ''));
  const words = lists.map(([label, rows], i) => h('button', { type: 'button', class: 'word', 'aria-expanded': 'false', onclick: () => show(i) }, label));
  page.append(
    h('header', { class: 'lib-lead' }, title, h('div', { class: 'lib-do' }, h('button', { type: 'button', class: 'word', onclick: again }, 'Look again'))),
    main,
    h('footer', { class: 'ar-foot' }, h('div', null, h('p', { class: 'ar-came', role: 'status' }, [nothing, said].filter(Boolean).join(' · ')), words.length ? h('p', { class: 'ar-look' }, words) : null), goOn ? h('button', { type: 'button', class: 'word', onclick: open }, 'Open them') : null, h('button', { type: 'button', class: 'primary', onclick: goOn || open }, goOn ? 'Go on' : 'Open them')),
  );
  title.focus({ preventScroll: true });

  let got = null, // what there is to see, once it is there
    size = '',
    shown = -1;
  /** As much of each as lets all of them be seen at once; where that cannot be, the page scrolls. */
  function notes() {
    size = [main.clientWidth, main.clientHeight].join();
    for (const [i, most] of [...LETTERS, LETTERS[0]].entries()) {
      main.classList.toggle('low', i === LETTERS.length - 1);
      main.replaceChildren(...pageOf(got, most));
      if (main.scrollHeight <= main.clientHeight + 1) break;
    }
    thread(main);
    // Letters that are still on their way have another width.
    if (document.fonts.status === 'loading') document.fonts.ready.then(() => page.isConnected && shown < 0 && !main.contains(document.activeElement) && notes());
  }
  /** One of the lists takes the place of the notes, and gives it back. */
  function show(i) {
    shown = i === shown ? -1 : i;
    words.forEach((w, j) => w.setAttribute('aria-expanded', String(j === shown)));
    main.classList.remove('come');
    if (shown < 0) return got && notes();
    const [label, rows] = lists[shown];
    main.replaceChildren(h('ul', { class: 'ar-list', 'aria-label': label }, rows.slice(0, 400).map(x => h('li', null, x())), rows.length > 400 ? h('li', null, `and ${num(rows.length - 400)} more`) : null));
    main.scrollTop = 0;
  }
  api('GET', '/api/notes/import/obsidian/arrival')
    .then(now => {
      got = now;
      main.classList.add('come');
      if (page.isConnected && shown < 0) notes();
    })
    .catch(e => console.error(e)); // what came is said below all the same
  // What has just come has its place a moment later, when the archive was read again: then its name leads there.
  S.known?.then(() => {
    for (const n of main.querySelectorAll('[data-ref]')) {
      const href = hrefFor(n.dataset.ref);
      if (href) n.replaceWith(h('a', { href }, n.textContent));
    }
  });
  const watch = new ResizeObserver(() => {
    if (!page.isConnected) return watch.disconnect();
    if (!got || shown >= 0 || size === [main.clientWidth, main.clientHeight].join()) return;
    main.classList.remove('come');
    if (main.contains(document.activeElement)) thread(main); // what you hold stays under your hands
    else notes();
  });
  watch.observe(main);
}

// ---------- the notes themselves ----------
function pageOf({ days, linked, picture: pic, latest, manuscripts = [], books = [], templates = [] }, [much, sentence, some]) {
  const out = [];
  const at = (href, x) => ({ ...x, href: href(x) }),
    notes = latest.map(n => at(x => toNote(x.path), n)),
    yours = manuscripts.map(m => at(x => '#studio/' + enc(x.id), m)),
    more = [...yours, ...books.map(b => at(x => '#reader/' + enc(x.id), b)), ...templates.map(t => at(x => toTemplate(x.id), t))];
  // The note the others lead to; without one what was written last; without notes and days what did come.
  const lead = (linked && at(x => toNote(x.path), linked)) || notes[0] || (days.length ? null : more[0]);
  const rest = [...days, ...yours.slice(0, 1), ...notes, ...(notes.length || days.length ? [] : more)].filter((x, i, all) => x !== lead && all.indexOf(x) === i);
  if (pic) {
    const img = picture('/api/notes/raw?path=' + encodeURIComponent(pic.path), { alt: '' }), where = pic.note ? toNote(pic.note.path) : toNote(pic.path);
    out.push(h('a', { class: 'ar-pic', href: where, 'aria-label': `${last(pic.path)}, ${pic.note ? 'in ' + pic.note.title : 'a picture'}` }, img, pic.note && pic.note.path !== lead?.path ? h('span', null, pic.note.title) : null));
  }
  if (lead)
    out.push(
      h(
        'section',
        { class: 'ar-lead' },
        h('a', { class: 'ar-note', href: lead.href }, h('h2', null, lead.title), lead.begins ? h('p', { class: lead.author ? null : 'mk-you' }, beginning(lead.begins, pic ? much : much * 1.4)) : null),
        linked ? h('ul', { class: 'ar-from', 'aria-label': count(linked.count, 'note leads there', 'notes lead there') }, linked.from.map(f => h('li', null, h('a', { href: toNote(f.path) }, h('span', { class: 'mk-you' }, beginning(f.sentence, sentence)), h('b', null, f.title)))), linked.count > linked.from.length ? h('li', { class: 'ar-more' }, h('a', { href: lead.href }, `${num(linked.count - linked.from.length)} more`)) : null) : null,
      ),
    );
  const under = rest.slice(0, 4).map(x => (x.date === undefined ? h('a', { class: 'ar-one', href: x.href }, h('h3', null, x.title), h('p', { class: x.author ? null : 'mk-you' }, beginning(x.begins || '', some))) : day(x, some)));
  if (under.length) out.push(h('div', { class: 'ar-under', 'data-many': under.length }, under));
  out.forEach((el, i) => el.style.setProperty('--nth', i));
  return out;
}
function day(d, some) {
  const at = /^\d{4}-\d\d-\d\d$/.test(d.date) ? new Date(d.date + 'T12:00') : null;
  return h('a', { class: 'ar-one ar-day', href: `${HOME}/${d.id}` }, at ? h('h3', { 'aria-label': date(d.date) }, h('b', null, at.getDate()), h('span', null, at.toLocaleDateString('en', { weekday: 'long' }), h('br'), at.toLocaleDateString('en', { month: 'long', year: 'numeric' }))) : null, h('p', { class: 'mk-you' }, beginning(d.begins, some)));
}
/** A line of yours runs from the note to each sentence that leads there. */
function thread(main) {
  const lead = main.querySelector('.ar-lead'), from = lead?.querySelector('.ar-from'), name = lead?.querySelector('h2');
  lead?.querySelector('svg')?.remove();
  if (!from) return;
  const box = lead.getBoundingClientRect(), a = name.getBoundingClientRect(), beside = from.getBoundingClientRect().left > a.right;
  const svg = shape('svg', { class: 'ar-thread', 'aria-hidden': 'true', width: box.width, height: box.height });
  const range = document.createRange(); range.selectNodeContents(name); const wide = range.getBoundingClientRect();
  for (const li of from.children) {
    const b = li.getBoundingClientRect(), y = b.top - box.top + parseFloat(getComputedStyle(li.firstElementChild).lineHeight || 20) / 2, x = b.left - box.left - 8;
    const x0 = beside ? wide.right - box.left + 12 : 6, y0 = beside ? a.top - box.top + a.height / 2 : lead.querySelector('.ar-note').getBoundingClientRect().bottom - box.top + 4;
    svg.append(shape('path', { d: beside ? `M${x0} ${y0}C${(x0 + x) / 2} ${y0} ${(x0 + x) / 2} ${y} ${x} ${y}` : `M${x0} ${y0}C${x0} ${y} ${x0} ${y} ${x} ${y}` }));
  }
  lead.prepend(svg);
}

// ---------- what somebody may want to look at ----------
/** [words, rows], each row a function that draws it. */
function listsOf(R) {
  const from = (x, why) => [h('span', null, x.path), why ? h('i', null, why) : null];
  const some = (one, many, list, row) => (list?.length ? [[count(list.length, one, many), list.map(x => () => row(x))]] : []);
  /** You said agents may read it, and it was closed before: it opens where it is, for you to say so there. */
  const closed = x => {
    const href = x.ref ? hrefFor(x.ref) : toNote(x.path);
    return href ? h('a', { href }, x.path) : h('span', { 'data-ref': x.ref }, x.path);
  };
  const kept = x => {
    const href = /^templates\//.test(x.kept || '') ? toTemplate(x.kept.slice('templates/'.length)) : isNote(x.kept || '') ? toNote(x.kept) : toChapter(x.kept);
    return href ? h('a', { href }, x.path) : from(x);
  };
  const notes = R.staysPrivate?.every(x => isNote('memory/notes/' + x.path)),
    forms = R.conflicts?.every(x => /^templates\//.test(x.kept || ''));
  return [
    ...some('file could not be read', 'files could not be read', R.errors, x => from(x, x.error)),
    ...some(`${forms ? 'template' : 'note'} is kept twice`, `${forms ? 'templates' : 'notes'} are kept twice`, R.conflicts, kept),
    ...some('name had to change', 'names had to change', R.renamed, x => [isNote(x.kept) ? kept(x) : h('span', null, x.path), h('i', null, last(x.kept))]),
    ...some(notes ? 'note stays private' : 'file stays private', notes ? 'notes stay private' : 'files stay private', R.staysPrivate, closed),
    ...some('file is a sync program’s copy', 'files are sync programs’ copies', R.syncCopies, x => from(x, last(x.of))),
    // Of a copy that was stopped nobody knows yet: what a link leads to may still come.
    ...some('link leads nowhere', 'links lead nowhere', R.stopped ? null : R.unresolved, x => [h('a', { href: toNote(x.path) }, x.link), h('i', null, x.path)]),
    ...some('file has parts only Obsidian can show', 'files have parts only Obsidian can show', (R.notUnderstood || []).filter(x => !['canvas', 'dataview', 'tasks'].includes(x.kind)), x => from(x, x.kind)),
    ...some('file was left where it is', 'files were left where they are', R.skipped, x => from(x, x.why)),
  ];
}
