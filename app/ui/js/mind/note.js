/* A note: its name, its words under your hands (mind/sheet.js), and beside it the sentences that link to it. */
import { api } from '../archive.js';
import { h } from '../dom.js';
import { toast } from '../pieces.js';
import { go, replace } from '../router.js';
import { iso } from './daybook.js';
import { ask, b, forget, isNote, linksFollowed, nowOpen, startMoving, stem, throwAway, toFolder, toNote } from './folders.js';
import { openMenu } from './menu.js';
import { sheet } from './sheet.js';
import { failed } from './undo.js';

const BLANK = { path: null, title: '', content: '', mtimeMs: null, outgoingLinks: [], embeds: [], backlinks: [] };
export async function note(P, at) {
  let n;
  try {
    n = P.path ? (await ask('/api/notes/file', { path: P.path })).note : BLANK;
  } catch (e) {
    if (!P.page.isConnected) return;
    P.leaf.append(
      h(
        'div',
        { class: 'mind-empty' },
        h('p', null, e.status === 404 ? 'This note is not here any more.' : 'This note could not be read.'),
        h('a', { class: 'mbt main big', href: toFolder(P.folder) }, 'Back to the folder'),
      ),
    );
    return;
  }
  if (!P.page.isConnected) return;
  if (P.path && (!isNote(P.path) || n.content == null)) return file(P, n);
  let mtime = n.mtimeMs,
    saved = n.content,
    busy = null,
    timer = null,
    untitled = !P.path || (/^Untitled( \d+)?$/.test(stem(P.path)) && !n.content.trim());
  const found = new Map((n.outgoingLinks || []).map(l => [l.target, l]));
  const resolved = t => found.get(t) || found.get(t.split('#')[0]);
  const raw = p => '/api/notes/raw?path=' + encodeURIComponent(p),
    web = s => /^[a-z][a-z0-9+.-]*:/i.test(s);
  const link = (target, shown) => {
    const l = resolved(target),
      path = l && l.resolvedPath;
    return h(
      'a',
      {
        class: 'wl' + (l && !path ? ' new' : ''),
        href: path ? toNote(path) + (target.includes('#') ? '?at=' + encodeURIComponent(target.split('#')[1]) : '') : '#',
        onclick: path
          ? null
          : e => {
              e.preventDefault();
              follow(target, l);
            },
      },
      shown,
    );
  };
  async function follow(target, l) {
    // a link typed a moment ago, or to a note that does not exist yet
    await save();
    try {
      const x = l ? null : await ask('/api/notes/resolve', { target, from: P.path });
      const path = x && x.resolvedPath;
      if (path) return go(toNote(path));
      const name = target.split('#')[0].split('/').pop();
      const made = await api('POST', '/api/notes/file', { folder: P.folder, title: name, content: '' });
      forget(P.folder);
      go(toNote(made.note.path));
    } catch (e) {
      failed(e);
    }
  }
  const ctx = {
    link,
    tag: t =>
      h(
        'button',
        {
          type: 'button',
          class: 'md-tag',
          onclick: () => P.seek('#' + t),
        },
        '#' + t,
      ),
    address: (href, kids) =>
      web(href)
        ? h('a', { href, target: '_blank', rel: 'noreferrer noopener' }, kids)
        : link(decodeURIComponent(href.replace(/\.md(?=#|$)/i, '')), kids.map(k => k.textContent || k).join('')),
    embed: (target, alt) => {
      const [t, size] = target.split('|');
      if (web(t)) return h('a', { href: t, target: '_blank', rel: 'noreferrer noopener' }, alt || t);
      const e = (n.embeds || []).find(x => x.target === t || x.raw === target) || resolved(t) || {},
        path = e.resolvedPath;
      if (!path) return h('span', { class: 'wl new' }, alt || t);
      if (/\.(png|jpe?g|gif|webp|avif|svg|bmp)$/i.test(path))
        return h('img', { src: raw(path), alt: alt || '', width: /^\d+/.test(size || '') ? parseInt(size, 10) : null, loading: 'lazy' });
      return h('a', { class: 'wl embed', href: toNote(path) }, alt || stem(path));
    },
    up: () => title.focus(),
  };
  const title = h('textarea', {
    class: 'ns-title',
    rows: 1,
    placeholder: 'Untitled',
    'aria-label': 'Name of the note',
    spellcheck: 'true',
  });
  title.value = untitled ? '' : stem(P.path);
  const fit = () => {
    title.style.height = '0';
    title.style.height = title.scrollHeight + 'px';
  };
  const body = sheet({
    text: n.content,
    ctx,
    onChange: () => {
      clearTimeout(timer);
      timer = setTimeout(save, 700);
    },
    complete: async q => {
      const l = await ask('/api/notes/list', { q, limit: 8 }).catch(() => ({ notes: [] }));
      return (l.notes || [])
        .filter(x => x.path !== P.path)
        .slice(0, 8)
        .map(x => ({ label: x.title || stem(x.path), where: (x.folder || '').split('/').pop(), insert: stem(x.path) }));
    },
  });

  // One thing at a time: a save waits for a rename that is under way, and the other way round.
  const inTurn = act => (busy = (busy || Promise.resolve()).then(act));
  function save() {
    clearTimeout(timer);
    return inTurn(write);
  }
  /* Saves what is on the page. If the file changed somewhere else meanwhile, both versions are kept. */
  async function write() {
    const text = body.text();
    if (!P.path) return make(text);
    if (text === saved) return;
    try {
      const s = await api('PUT', '/api/notes/file', { path: P.path, content: text, expectedMtimeMs: mtime });
      mtime = s.note.mtimeMs;
      saved = text;
    } catch (e) {
      if (e.status !== 409 && e.status !== 404) {
        toast('Not saved yet. Trying again.');
        timer = setTimeout(save, 4000);
        return;
      }
      try {
        const { note: mine } = await beside(text);
        saved = text;
        forget();
        toast('This note changed somewhere else. What you wrote is beside it.', 8000);
        if (nowOpen() === P) go(toNote(mine.path), { replace: true });
      } catch (x) {
        toast('Not saved. Copy your words before you leave.', 12000);
      }
    }
  }
  /** What you wrote, as a note of its own next to the one that changed. */
  async function beside(text) {
    for (let k = 1; ; k++)
      try {
        return await api('POST', '/api/notes/file', {
          folder: P.folder,
          title: `${stem(P.path)} (yours, ${iso()}${k > 1 ? ' ' + k : ''})`,
          content: text,
        });
      } catch (e) {
        if (e.status !== 409 || k > 20) throw e;
      }
  }
  /** The first words of a new note make its file. */
  async function make(text) {
    const name = fileName(title.value);
    if (!text.trim() && !name) return;
    const post = title => api('POST', '/api/notes/file', { folder: P.folder, title, content: text });
    let made;
    try {
      made = await post(name).catch(e => {
        if (e.status !== 409) throw e;
        toast('There is already a note called ' + name + '.');
        title.value = '';
        return post('');
      });
    } catch (e) {
      toast('Not saved yet. Trying again.');
      timer = setTimeout(save, 4000);
      return;
    }
    P.path = made.note.path;
    mtime = made.note.mtimeMs;
    saved = text;
    untitled = !title.value.trim();
    forget(P.folder);
    if (nowOpen() !== P) return nowOpen()?.redrawColumn?.(true);
    replace(toNote(P.path));
    P.redrawColumn(true);
  }
  const fileName = s =>
    s
      .replace(/[\\/:*?"<>|#^[\]]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .replace(/^\.+|[. ]+$/g, '');
  /** Where the note belongs by the name it has now, or null when that is where it is. */
  function newPath() {
    let name = title.value.trim().replace(/\s+/g, ' ');
    if (!name && untitled)
      name = (
        body
          .text()
          .split('\n')
          .find(l => l.trim() && !l.startsWith('---')) || ''
      )
        .replace(/[#*_>[\]`]/g, '')
        .trim()
        .slice(0, 80)
        .trim();
    name = fileName(name);
    return !name || name === stem(P.path) ? null : [P.folder, name + /\.[a-z]+$/i.exec(P.path)[0]].filter(Boolean).join('/');
  }
  /** Gives the file its new name while you go on writing: the page is not drawn again. */
  async function rename() {
    await write();
    const to = P.path && newPath();
    if (!to) return;
    try {
      const done = await api('POST', '/api/notes/move', { from: P.path, to, updateLinks: true });
      P.path = to;
      untitled = false;
      forget();
      linksFollowed(done);
      const { note: now } = await ask('/api/notes/file', { path: to });
      mtime = now.mtimeMs;
      // A link to itself is renamed too: take that over, unless you have written more since.
      if (now.content !== saved && body.text() === saved) body.set(now.content);
      saved = now.content;
    } catch (e) {
      title.value = stem(P.path);
      fit();
      failed(e);
    }
    if (nowOpen() === P) replace(toNote(P.path));
    nowOpen()?.redrawColumn?.(true);
  }
  title.addEventListener('input', fit);
  title.addEventListener('keydown', e => {
    if (e.key === 'Enter' || (e.key === 'ArrowDown' && title.selectionStart === title.value.length)) {
      e.preventDefault();
      body.start();
    } else if (e.key === 'Escape') {
      title.value = stem(P.path);
      title.blur();
    }
  });
  title.addEventListener('blur', () => inTurn(rename));
  const scroll = h(
    'div',
    { class: 'ns scroller' },
    h(
      'header',
      { class: 'ns-head' },
      title,
      h(
        'button',
        {
          type: 'button',
          class: 'nc-more',
          'aria-label': 'This note',
          onclick: e =>
            openMenu(e.currentTarget, [
              {
                label: 'Move',
                act: () => save().then(() => P.path && startMoving(P.path)),
              },
              {
                label: 'Move to the trash',
                act: () => save().then(() => (P.path ? throwAway(P.path, toFolder(P.folder)) : go(toFolder(P.folder)))),
              },
            ]),
        },
        '▾',
      ),
    ),
    h('div', { class: 'ns-body' }, body.el),
  );
  P.leaf.append(scroll);
  fit();
  document.fonts.ready.then(fit);
  margin(P, n, scroll, body.el);
  if (!P.path) title.focus({ preventScroll: true });
  if (at) {
    const t = [...body.el.querySelectorAll('[id]')].find(x => x.id === 'h-' + at.toLowerCase());
    if (t) t.scrollIntoView();
  }
  P.stop.push(async () => {
    clearTimeout(timer);
    body.close();
    body.destroy();
    await save();
    if (untitled) inTurn(rename); // it takes its name from its first line
  });
  /* The window closes: the last words go with it, or it waits for them. */
  const leaving = e => {
    const text = body.text();
    if (text === saved || (!P.path && !text.trim())) return;
    save();
    if (text.length > 15000 || !P.path) return e.preventDefault();
    const last = JSON.stringify({ path: P.path, content: text, expectedMtimeMs: mtime });
    fetch('/api/notes/file', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: last, keepalive: true }).catch(
      () => {},
    );
  };
  addEventListener('beforeunload', leaving);
  P.stop.push(() => removeEventListener('beforeunload', leaving));
}
/** Beside a note: its own headings when it is long, then every sentence that links to it. */
function margin(P, n, scroll, body) {
  const heads = [...body.querySelectorAll('h2, h3, h4')].filter(x => x.classList.contains('md-block')),
    box = h('div', { class: 'lb scroller-y' });
  if (heads.length > 2) {
    const rows = heads.map(x =>
      h(
        'button',
        {
          type: 'button',
          class: 'bl-head ' + x.tagName.toLowerCase(),
          onclick: () => {
            const now = [...body.querySelectorAll('.md-block')].find(y => y.id === x.id);
            if (now) scroll.scrollTo({ top: now.offsetTop - 40, behavior: 'smooth' });
          },
        },
        x.textContent,
      ),
    );
    box.append(h('nav', { class: 'bl-heads', 'aria-label': 'In this note' }, rows));
    const mark = () => {
      const at = heads.findLastIndex(x => x.offsetTop - 80 <= scroll.scrollTop);
      rows.forEach((r, i) => r.classList.toggle('on', i === at));
    };
    scroll.addEventListener('scroll', mark, { passive: true });
    mark();
  }
  for (const l of n.backlinks || [])
    box.append(
      h(
        'a',
        { class: 'bl-from', href: toNote(l.path) },
        h('span', { class: 'bl-title' }, l.title || stem(l.path)),
        h(
          'span',
          { class: 'bl-say' },
          l.start == null ? l.text : [l.text.slice(0, l.start), h('u', null, plainLink(l.text.slice(l.start, l.end))), l.text.slice(l.end)],
        ),
      ),
    );
  P.side.append(box);
}
const plainLink = s => {
  const m = /^!?\[\[([^\]]+)\]\]$/.exec(s);
  if (m) return m[1].split('|').pop().split('/').pop();
  const t = /^\[([^\]]*)\]\(/.exec(s);
  return t ? t[1] : s;
};
/** Anything that is not a note: a picture, a PDF, or its name and a way to open it. */
function file(P, n) {
  const src = '/api/notes/raw?path=' + encodeURIComponent(P.path),
    name = P.path.split('/').pop();
  P.leaf.append(
    /\.(png|jpe?g|gif|webp|avif|svg|bmp)$/i.test(name)
      ? h('div', { class: 'ns-file' }, h('img', { src, alt: name }))
      : /\.pdf$/i.test(name)
        ? h('iframe', { class: 'ns-pdf', src, title: name })
        : h(
            'div',
            { class: 'mind-empty' },
            h('p', null, name),
            h('a', { class: 'mbt main big', href: src, download: name }, 'Save a copy'),
          ),
  );
  margin(P, n, P.leaf, h('div'));
}
