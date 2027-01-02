/* One of your notes beside something else you write (the Studio's page): read there and written there as in Notes, and
   saved in the same way. mind/note.js draws it; here it gets a place of its own, and what leads out of it stays there. */
import { dec } from '../address.js';
import { h } from '../dom.js';
import { on } from '../bus.js';
import { ask, HOME, isNote, ofNotes, parent, stem } from './folders.js';
import { note } from './note.js';

/** Your notes that have these words, by name first and then by what they say; without words, the last ones written on. */
export async function found(q) {
  const { notes = [] } = await ask('/api/notes/list', q ? { q, limit: 60 } : { sort: 'updated', limit: 60 });
  return notes.filter(n => isNote(n.path)).map(n => ({ name: n.title || stem(n.path), by: (n.folder || '').split('/').pop(), note: n.path }));
}

/** o: { path or null for a new one, called: the name a new one begins with, at: a heading, top: how far it was turned,
    named(path): it has a file, or another name; rests(): you have turned it; says(line, name): what the line above it says, and what it is called;
    to(path, at): a link to a note was followed; none(): it is not here any more;
    seek(words): a tag was pressed } */
export function open(place, o) {
  const leaf = h('article', { class: 'nt-leaf' }),
    side = h('aside', { class: 'nt-side', hidden: true }), // what stands beside a note has no room here
    page = h('div', { class: 'mind note-beside' }, leaf, side),
    P = { page, leaf, side, col: h('nav'), folder: o.path ? parent(o.path) : o.folder || '', project: o.project, cast: o.cast, path: o.path, called: o.called || '', stop: [], seek: o.seek, redrawColumn() {}, beside: { named: path => (say(), o.named(path)), none: o.none, to: (...a) => page.isConnected && o.to(...a), day: o.day ? d => page.isConnected && o.day(d) : null } },
    scroll = () => leaf.querySelector('.ns');
  // Its name is not said twice: while the title is in sight, the line above it says where the note is.
  let seen = true;
  const say = () => {
    if (!page.isConnected) return; // something else stands there by now
    const name = P.path ? stem(P.path).replace(/\.(?:pdf|canvas)$/i, '') : P.called || 'New note'; // as its title says
    o.says(seen ? P.folder.split('/').pop() || 'Notes' : name, name);
  };
  const sight = new IntersectionObserver(all => ((seen = all.at(-1).isIntersecting), say()));
  // The empty space under the last words, where a press writes on, fills what is left of the height and no more.
  const room = new ResizeObserver(() => {
    const s = scroll(),
      end = s?.querySelector('.sheet-end');
    if (!end) return;
    const above = end.getBoundingClientRect().top - s.getBoundingClientRect().top + s.scrollTop + parseFloat(getComputedStyle(s).paddingBottom);
    s.style.setProperty('--rest', Math.max(0, Math.floor(s.clientHeight - above)) + 'px');
  });
  // Written elsewhere, it follows, as in Notes.
  P.stop.push(on('elsewhere', ({ changes }) => P.path && (!changes || changes.some(c => ofNotes(c) && (!c.relPath || c.relPath === P.path))) && P.follow?.()));
  place.replaceChildren(page);
  say();
  let rest = 0;
  const ready = note(P, o.at).then(() => {
    const s = scroll();
    if (!s) return (leaf.tabIndex = 0), (seen = false), say(); // a picture, or a canvas: it has no title of its own
    s.tabIndex = 0;
    // A PDF has a title and pages, and no words of yours.
    const title = s.querySelector('.ns-title'), words = s.querySelector('.sheet');
    if (title) sight.observe(title);
    if (words) for (const x of [s, words]) room.observe(x);
    if (o.top && !o.at) s.scrollTop = o.top;
    if (o.quote && P.words) {
      const { words, at } = o.quote;
      const text = P.words.text().replace(/\r\n?/g, '\n');
      const start = text.slice(at, at + words.length) === words ? at : text.indexOf(words);
      const range = start < 0 ? null : P.words.shown(start, start + words.length)[0];
      if (range) {
        const node = range.startContainer;
        const startEl = node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement;
        const block = startEl.closest('.md-block') || startEl;
        block.scrollIntoView({ block: 'center' });
        block.classList.add('arrived');
        setTimeout(() => block.classList.remove('arrived'), 1600);
      }
    }
    s.addEventListener('scroll', () => { clearTimeout(rest); rest = setTimeout(o.rests, 400); }, { passive: true });
  });
  leaf.addEventListener(
    'click',
    e => {
      const a = e.target.closest?.(`a[href^="${HOME}/n/"]`);
      if (!a || e.button || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
      e.preventDefault();
      e.stopPropagation();
      const [path, query] = a.getAttribute('href').slice(HOME.length + 3).split('?');
      o.to(dec(path), new URLSearchParams(query).get('at'));
    },
    true,
  );
  return {
    ready,
    get path() {
      return P.path;
    },
    get top() {
      return scroll()?.scrollTop ?? null; // null while it is not there yet
    },
    /** A list of names or the format bar is open over it, so the keys are for that. */
    busy: () => !!document.querySelector('.sheet-links') || !!page.closest('.desk-beside, .nt-beside')?.querySelector('.selbar.fmt-bar:not([hidden])'),
    /** Where it begins, or in a new one its first empty line. */
    write: () => P.words?.start(),
    /** What you were writing in it is let go; a name you had not finished is the old one again. */
    close: () => P.leave?.(),
    reads: x => x === scroll(),
    focus: () => ready.then(() => page.isConnected && (P.path ? (scroll() || leaf).focus({ preventScroll: true }) : P.called ? P.words?.start() : leaf.querySelector('.ns-title')?.focus())),
    destroy() {
      clearTimeout(rest);
      sight.disconnect();
      room.disconnect();
      for (const stop of P.stop) stop(); // the last words are saved
      page.remove();
    },
  };
}
