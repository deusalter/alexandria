/* Your templates (#human-memory/templates), and one of them as the page it is, written like any other. */
import { api } from '../archive.js';
import { afterYou, onFiles } from '../bus.js';
import { h, shape } from '../dom.js';
import { arrow, openMenu } from '../menu.js';
import { nothing, toast } from '../pieces.js';
import { go, redraw, replace } from '../router.js';
import { plain } from './daybook.js';
import { comeBack, keeps, leaves, patience, renamed, sayIn } from './keeping.js';
import { nowOpen } from './folders.js';
import { sheet } from './sheet.js';
import { KINDS, TEMPLATES, toTemplate, useAsTemplate } from './templates.js';
import { failed, sayUndo } from './undo.js';

const file = id => '/api/templates/file?id=' + encodeURIComponent(id);

/** Miniature page schematic showing what each kind of template is, without numbers that read as counts. */
function sheetGlyph(kind) {
  const isBook = kind === 'book';
  const svg = shape('svg', { class: 'tp-glyph', viewBox: isBook ? '0 0 150 112' : '0 0 84 112', 'aria-hidden': 'true' });
  const line = (x1, y1, x2, y2, cls = 'tp-line') => shape('line', { class: cls, x1: String(x1), y1: String(y1), x2: String(x2), y2: String(y2) });
  if (kind === 'note') {
    svg.append(
      line(14, 24, 54, 24, 'tp-accent'),
      line(14, 40, 70, 40),
      line(14, 50, 66, 50),
      line(14, 60, 70, 60),
      line(14, 70, 48, 70),
    );
  } else if (kind === 'day') {
    svg.append(
      line(14, 22, 70, 22, 'tp-accent'),
      shape('rect', { class: 'tp-grid', x: '14', y: '32', width: '56', height: '42' }),
      line(28, 32, 28, 74, 'tp-grid'),
      line(42, 32, 42, 74, 'tp-grid'),
      line(56, 32, 56, 74, 'tp-grid'),
      line(14, 46, 70, 46, 'tp-grid'),
      line(14, 60, 70, 60, 'tp-grid'),
      shape('rect', { class: 'tp-today', x: '42', y: '46', width: '14', height: '14' }),
      line(14, 86, 68, 86),
      line(14, 95, 50, 95),
    );
  } else if (kind === 'book') {
    svg.append(
      line(75, 0, 75, 112, 'tp-spine'),
      line(16, 34, 60, 34),
      line(16, 44, 58, 44),
      line(16, 54, 60, 54),
      line(16, 64, 46, 64),
      line(98, 28, 126, 28, 'tp-accent'),
      line(90, 44, 134, 44),
      line(90, 54, 132, 54),
      line(90, 64, 134, 64),
      line(90, 74, 118, 74),
    );
  } else if (kind === 'chapter') {
    svg.append(
      line(36, 28, 48, 28, 'tp-accent-thin'),
      line(22, 38, 62, 38, 'tp-accent'),
      shape('rect', { class: 'tp-dropcap', x: '14', y: '52', width: '13', height: '14' }),
      line(33, 56, 70, 56),
      line(33, 64, 68, 64),
      line(14, 74, 70, 74),
      line(14, 84, 66, 84),
      line(14, 94, 50, 94),
    );
  }
  return svg;
}

/** An empty sheet of each kind: one you press becomes a template, its name ready to be typed. */
function sheets() {
  const el = h('div', { class: 'tp-sheets', role: 'group', 'aria-label': 'New template' },
    KINDS.map(([kind, name]) => h('button', {
      type: 'button',
      'data-kind': kind,
      onclick: async () => {
        if (el.ariaBusy) return;
        el.ariaBusy = 'true';
        await useAsTemplate(kind, { name: '', content: '' });
        el.ariaBusy = null;
      },
    }, h('span', { class: 'tp-sheet', 'aria-hidden': 'true' }, sheetGlyph(kind)), name)));
  return el;
}

export async function templates(P, path, naming) {
  if (path) return one(P, path, naming);
  let all;
  try {
    all = (await api('GET', '/api/templates')).templates;
  } catch (e) {
    return failed(e);
  }
  if (!P.page.isConnected) return;
  const row = (t, every) =>
    h(
      'a',
      { class: 'fp-row tp-row', href: toTemplate(t.id) },
      h('span', { class: 'fp-when' }),
      h('span', null, h('b', null, t.name, t.isDefault && every ? h('span', { class: 'tp-every', role: 'img', 'aria-label': every }, '✓') : null)),
    );
  const make = sheets();
  const list = h('div');
  const draw = () => {
    list.className = all.length ? 'fp scroller' : 'mind-empty';
    list.replaceChildren(
      h('h1', { class: all.length ? 'ns-title' : null }, all.length ? 'Templates' : 'No templates yet'),
      ...KINDS.flatMap(([kind, name, every]) => {
        const some = all.filter(t => t.kind === kind).sort((a, b) => a.name.localeCompare(b.name));
        return some.length ? [h('h2', { class: 'tp-kind' }, name), ...some.map(t => row(t, every))] : [];
      }),
      make,
    );
  };
  draw();
  P.leaf.append(list);
  // One came, went or has another name since.
  const again = async () => {
    const now = await api('GET', '/api/templates').catch(() => null);
    if (!now || !list.isConnected || JSON.stringify(now.templates) === JSON.stringify(all)) return;
    all = now.templates;
    const was = list.contains(document.activeElement) && document.activeElement;
    draw();
    if (!was) return;
    const at = was.getAttribute('href');
    (at ? [...list.querySelectorAll('a')].find(a => a.getAttribute('href') === at) || list.querySelector('a, button') : was).focus({ preventScroll: true });
  };
  P.stop.push(onFiles('template', again));
}

/** A template you gave another name → where it is now: Back still leads to it. */
const called = new Map();
async function one(P, path, naming) {
  let t, mine; // mine: what you wrote here a moment ago, when it could not be saved
  try {
    [{ template: t }, mine] = await comeBack(file(path), () => api('GET', file(path)), () => P.page.isConnected);
  } catch (e) {
    if (!P.page.isConnected) return;
    if (e.status === 404 && called.has(path)) return go(toTemplate(called.get(path)), { replace: true });
    P.page.append(nothing(e.status === 404 ? 'This template is not here any more' : 'This template could not be read', h('a', { class: 'primary', href: TEMPLATES }, 'Templates')));
    return;
  }
  if (!P.page.isConnected) return;
  const every = KINDS.find(k => k[0] === t.kind)[2];
  if (mine) t.rev = mine.rev;
  let saved = mine ? mine.saved : t.page,
    timer = null,
    pace = { since: 0 }, // see patience
    left = false, // you went to another page
    back = null,
    sent = null, // the words that are on their way to the file
    under = 0,
    turn = Promise.resolve();
  const title = h('textarea', { class: 'ns-title', rows: 1, 'aria-label': 'Name of the template', placeholder: t.name, 'data-kept': 'yes' });
  title.value = t.name;
  const fit = () => {
    title.style.height = '0';
    title.style.height = title.scrollHeight + 'px';
  };
  const body = sheet({ text: mine ? mine.text : t.page, label: 'The template', ctx: plain, onChange: () => (clearTimeout(timer), (timer = setTimeout(save, patience(pace)))) });
  const inTurn = act => (under++, (turn = turn.then(act).catch(failed).finally(() => under--)));
  const save = () => (clearTimeout(timer), (pace.since = 0), inTurn(write));
  const put = (more, opts) => api('PUT', '/api/templates/file', { id: t.id, expectedRev: t.rev, ...more }, opts).then(r => (t = r.template));
  async function write() {
    pace.since = 0;
    const page = body.text();
    if (page === saved) return;
    try {
      sent = page;
      await put({ page }).finally(() => (sent = null));
      saved = page;
      if (left && safe()) finish();
    } catch (e) {
      if (e.status !== 409 && e.status !== 404 && e.status !== 422) {
        toast('Not saved yet. Trying again.');
        clearTimeout(timer);
        timer = setTimeout(save, 4000);
        return;
      }
      // Changed or gone somewhere else, or not a file that can be written over: what you wrote becomes a template beside it.
      let made;
      for (let k = 1; ; k++)
        try {
          made = (await api('POST', '/api/templates', { name: `${t.name} (yours${k > 1 ? ' ' + k : ''})`, kind: t.kind, content: page })).template;
          break;
        } catch (x) {
          if (x.status !== 409 || k > 20) throw x;
        }
      const naming = title.value.trim() !== t.name;
      t = made; // what you wrote meanwhile goes there too
      if (!naming) sayIn(title, t.name); // or the name you are giving it is asked for next
      fit();
      saved = page;
      toast(`${e.status === 422 ? e.message : 'This template changed somewhere else.'} What you wrote is beside it.`, 8000);
      if (nowOpen() === P) replace(toTemplate(t.id)); // the page is the copy now, and stays under your hands
      if (left && safe()) finish();
    }
  }
  // It was written elsewhere. While all you wrote is saved, the page follows; what is not saved yet meets it in write().
  let waits = false;
  const wait = () => {
    if (waits) return;
    waits = true;
    afterYou(700, () => ((waits = false), inTurn(catchUp)));
  };
  async function catchUp() {
    if (left || !P.page.isConnected || body.text() !== saved) return;
    const now = (await api('GET', file(t.id)).catch(() => null))?.template; // gone: yours stays on the page, and is kept when you write in it
    if (!now || left || body.text() !== saved || now.rev === t.rev) return;
    const sel = getSelection(),
      chosen = !sel.isCollapsed && body.el.contains(sel.anchorNode);
    if (now.page !== saved && (chosen || !body.follow(now.page))) return wait();
    t = now;
    saved = body.text();
  }
  P.stop.push(onFiles('template', () => inTurn(catchUp)));
  const rename = () =>
    inTurn(async () => {
      const name = title.value.trim();
      if (!name || name === t.name) return void ((title.value = t.name), fit());
      await write(); // the words first: did the template change somewhere else, their copy gets the name
      const was = t.id;
      try {
        await put({ name });
      } catch (e) {
        if (e.data?.conflict) {
          toast('This template changed somewhere else. Name it again.', 8000);
          if (nowOpen() === P) redraw(); // to what it says now
          return;
        }
        toast(e.status === 409 ? `There is already a template called ${name}.` : e.message);
      }
      if (t.id !== was) (called.delete(t.id), called.set(was, t.id));
      renamed(place => (place === file(was) ? file(t.id) : null));
      title.value = t.name;
      fit();
      if (t.id !== was && nowOpen() === P) replace(toTemplate(t.id));
    });
  title.addEventListener('input', fit);
  title.addEventListener('blur', rename);
  title.addEventListener('keydown', e => {
    if (e.key === 'Enter' || (e.key === 'ArrowDown' && title.selectionStart === title.value.length)) {
      e.preventDefault();
      body.start();
    } else if (e.key === 'Escape') {
      title.value = t.name;
      title.blur();
    }
  });
  const trash = async () => {
    await save();
    try {
      const gone = await api('DELETE', file(t.id));
      if (nowOpen() === P) go(TEMPLATES, { replace: true });
      sayUndo('In the trash.', async () => {
        const back = await api('POST', '/api/templates/restore', { id: gone.trashedTo });
        go(toTemplate(back.template.id));
      }, 'trash:' + gone.trashedTo);
    } catch (e) {
      failed(e);
    }
  };
  const always = () =>
    inTurn(async () => {
      await write();
      await put({ isDefault: !t.isDefault });
    });
  const more = h(
    'button',
    {
      type: 'button',
      class: 'nc-more',
      'aria-label': 'This template',
      'aria-haspopup': 'menu',
      'aria-expanded': 'false',
      onclick: e =>
        openMenu(
          e.currentTarget,
          [
            ...(every ? [{ label: `Start ${every.toLowerCase()} with this`, on: t.isDefault, act: always }] : []),
            { label: 'Move to the trash', act: trash },
          ],
          { label: 'This template' },
        ),
    },
    arrow(),
  );
  const scroll = h('div', { class: 'ns scroller' }, h('header', { class: 'ns-head' }, title, more), h('div', { class: 'ns-body' }, body.el));
  P.leaf.append(scroll);
  fit();
  document.fonts.ready.then(fit);
  if (naming) {
    title.focus({ preventScroll: true });
    title.select();
  }
  function safe() {
    return body.text() === saved;
  }
  const done = keeps(() => save().then(safe));
  let keepaliveSent = null;
  const flushLeaving = (e, { allowPrompt = false } = {}) => {
    const page = body.text();
    const renamed = title.value.trim();
    const nameChanged = Boolean(renamed && renamed !== t.name);
    if (safe() && (sent === null || sent === page) && !nameChanged) return; // words you took back while they were on their way would be there again
    clearTimeout(timer);
    const payload = { id: t.id, expectedRev: t.rev, ...(page !== saved ? { page } : {}), ...(nameChanged ? { name: renamed } : {}) };
    const bodyStr = JSON.stringify(payload);
    if (!under && bodyStr.length < 60000) {
      if (keepaliveSent !== bodyStr) {
        keepaliveSent = bodyStr;
        fetch('/api/templates/file', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: bodyStr, keepalive: true }).catch(() => {});
      }
      if (allowPrompt && e) e.preventDefault();
      return;
    }
    save();
    if (allowPrompt && e) e.preventDefault();
  };
  const onBeforeUnload = e => flushLeaving(e, { allowPrompt: true });
  const onPageHide = e => flushLeaving(e, { allowPrompt: false });
  const onVis = () => {
    if (document.visibilityState !== 'hidden') return;
    keepaliveSent = null;
    if (!safe()) save();
    else if (title.value.trim() && title.value.trim() !== t.name) rename();
  };
  addEventListener('beforeunload', onBeforeUnload);
  addEventListener('pagehide', onPageHide);
  document.addEventListener('visibilitychange', onVis);
  function finish() {
    done();
    back?.();
    removeEventListener('beforeunload', onBeforeUnload);
    removeEventListener('pagehide', onPageHide);
    document.removeEventListener('visibilitychange', onVis);
  }
  P.stop.push(() => {
    body.close();
    body.destroy();
    const kept = save().then(() => {
      left = true;
      if (safe()) finish(); // or it goes on trying, and the window waits for it
    });
    back = leaves(file(t.id), {
      still: () => kept.then(() => turn),
      busy: () => under > 0,
      give() {
        clearTimeout(timer);
        const over = safe() ? null : { text: body.text(), saved, rev: t.rev };
        saved = body.text();
        finish();
        return over;
      },
    });
    return kept;
  });
  if (mine) save();
}
