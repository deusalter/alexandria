import { api } from '../archive.js';
import { redraw } from '../router.js';
import { toast } from '../pieces.js';
import { ask, b, forget } from './folders.js';
import { failed } from './undo.js';
import { h } from '../dom.js';
import { openMenu } from '../menu.js';

export function filingActions(P, sheet, { root, back }, loose) {
  const route = '/api/notes/put-away';
  const leave = () => { if (P.page.isConnected) redraw(); };
  const send = async data => {
    await api('POST', route, { root, ...data });
    forget(); leave();
  };
  const open = b('Put away', async () => {
    const cancel = b('Cancel', leave);
    const pending = h('div', { class: 'pa' }, h('header', null, h('h1', null, 'Put away'), h('span', null, root), cancel),
      h('p', { role: 'status' }, 'Sorting…'));
    pending.onkeydown = e => { if (e.key === 'Escape') { e.stopPropagation(); leave(); } };
    P.leaf.replaceChildren(pending);
    cancel.focus({ preventScroll: true });
    try {
      const plan = await ask(route, { folder: root });
      if (!pending.isConnected) return;
      if (!plan.notes?.length) { leave(); return toast('There are no open notes to put away.'); }
      const page = putAwayPage(plan, leave, notes => send({ notes }));
      P.leaf.replaceChildren(page);
      page.querySelector('header button').focus({ preventScroll: true });
    } catch (e) { if (pending.isConnected) { failed(e); leave(); } }
  }, 'pa-open');
  const undo = b('Step back', async () => {
    undo.disabled = true; undo.textContent = 'Bringing back…';
    try { await send({ back: back.id }); } catch (e) { failed(e); undo.disabled = false; undo.textContent = 'Step back'; }
  });
  (sheet.querySelector('.fp-head') || sheet.querySelector('h1')).after(h('div', { class: 'pa-actions' }, loose && open,
    back && h('span', null, 'Alexandria moved ' + back.count.toLocaleString() + (back.count === 1 ? ' note' : ' notes'), undo)));
}

function putAwayPage({ root, folders, notes, proposed }, leave, move) {
  const button = (name, act, attrs) => h('button', { type: 'button', onclick: act, ...attrs }, name);
  const page = h('div', { class: 'pa' }), index = h('div', { class: 'pa-index scroller' });
  const opened = new Set(), offsets = new Map(), names = new Map(proposed.map(f => [f, f.slice(root.length + 1)]));
  const groups = [...folders, ...proposed, ''];
  const folderName = f => names.get(f) || f.slice(root.length + 1).replaceAll('/', ' › ') || 'Leave here';
  const checked = n => !!n.folder && !n.skip;
  let dragged, busy = false;
  const cancel = button('Cancel', () => { if (!busy) leave(); });
  const commit = button('', async () => {
    if (busy) return;
    busy = true; index.inert = true; cancel.disabled = true; commit.disabled = true;
    commit.setAttribute('aria-busy', 'true');
    commit.textContent = commit.textContent.replace('Move ', 'Moving ') + '…';
    try {
      await move(notes.filter(checked).map(n => ({ path: n.path, proposed: names.has(n.folder) ? n.folder : undefined, folder: names.has(n.folder) ? root + '/' + names.get(n.folder).trim() : n.folder, rev: n.rev })));
    } catch (e) { status.textContent = e.message; } finally {
      busy = false; index.inert = false; cancel.disabled = false; commit.removeAttribute('aria-busy'); update();
    }
  }, { class: 'mbt main' });
  const update = () => {
    const count = notes.filter(checked).length;
    commit.disabled = !count;
    commit.textContent = 'Move ' + count.toLocaleString() + (count === 1 ? ' note' : ' notes');
  };
  const status = h('small', { role: 'alert' });
  page.append(h('header', null, h('h1', null, 'Put away'), h('span', null, root), status, cancel, commit), index);
  page.addEventListener('keydown', e => {
    if (e.key === 'Escape' && !e.isComposing && !busy) { e.preventDefault(); e.stopPropagation(); leave(); }
  });
  function send(n, f) {
    n.folder = f; n.skip = false;
    opened.add(f); draw(n);
  }
  function draw(focus) {
    let next;
    const top = index.scrollTop;
    index.replaceChildren();
    const buckets = new Map(groups.map(f => [f, []]));
    for (const n of notes) buckets.get(n.folder).push(n);
    for (const [f, rows] of buckets) {
      if (!rows.length) continue;
      const section = h('section'), title = folderName(f), show = opened.has(f), here = !!f;
      const heading = button(title, () => {
        if (here) { const all = rows.every(checked); for (const n of rows) n.skip = all; }
        else if (show) opened.delete(f); else opened.add(f);
        draw(f);
      });
      if (focus === f) next = heading;
      const mark = () => {
        if (!here) return;
        const count = rows.filter(checked).length;
        heading.setAttribute('aria-checked', count === 0 ? 'false' : count === rows.length ? 'true' : 'mixed');
      };
      if (here) heading.setAttribute('role', 'checkbox');
      else heading.setAttribute('aria-expanded', String(show));
      mark();
      const head = h('h2', null, heading);
      if (names.has(f)) {
        const name = h('input', { type: 'text', value: names.get(f), 'aria-label': 'New folder name', maxlength: 100 });
        const label = () => heading.setAttribute('aria-label', 'Move to ' + (name.value.trim() || 'new folder'));
        name.oninput = () => { names.set(f, name.value); label(); };
        heading.textContent = ''; label();
        head.append(name, h('small', null, 'new folder'));
      } else if (!here) head.append(h('small', null, rows.length.toLocaleString()));
      section.append(head);
      section.ondragover = e => { if (dragged) { e.preventDefault(); section.classList.add('receives'); } };
      section.ondragleave = e => { if (!section.contains(e.relatedTarget)) section.classList.remove('receives'); };
      section.ondrop = e => { if (dragged) { e.preventDefault(); const n = dragged; dragged = null; send(n, f); } };
      // Keep at most one page of an expanded group in the document.
      const size = 32, focused = focus?.folder === f ? rows.indexOf(focus) : -1;
      const start = !show ? 0 : focused >= 0 ? Math.floor(focused / size) * size : Math.min(offsets.get(f) || 0, Math.floor((rows.length - 1) / size) * size);
      offsets.set(f, start);
      const end = show ? start + size : here ? (rows.length === 9 ? 9 : 8) : 0;
      const turn = (label, to) => button(label, () => { opened.add(f); draw(rows[to]); }, { class: 'pa-more' });
      if (start) section.append(turn('Previous', start - size));
      for (const n of rows.slice(start, end)) {
        if (groups.length === 1) {
          const line = h('div', { class: 'pa-row', tabindex: -1 }, n.title);
          if (focus === n) next = line;
          section.append(line);
          continue;
        }
        const choose = button('Move to', () => openMenu(choose, groups.filter(g => g !== f).map(g => ({ label: folderName(g), act: () => send(n, g) }))), { 'aria-haspopup': 'menu', 'aria-label': 'Move ' + n.title + ' to' });
        const item = button(n.title, () => {
          if (!here) return choose.click();
          n.skip = !n.skip; item.setAttribute('aria-checked', String(checked(n))); mark(); update();
        }, here ? { role: 'checkbox', 'aria-checked': String(checked(n)) } : {});
        if (focus === n) next = item;
        const line = h('div', { class: 'pa-row', draggable: 'true' }, item, choose);
        line.ondragstart = e => { dragged = n; e.dataTransfer.setData('text/plain', n.title); };
        line.ondragend = () => { dragged = null; index.querySelectorAll('.receives').forEach(s => s.classList.remove('receives')); };
        section.append(line);
      }
      if ((here || show) && rows.length > end) section.append(turn(show ? 'Next' : (rows.length - end).toLocaleString() + ' more', end));
      index.append(section);
    }
    index.scrollTop = top; update(); next?.focus();
  }
  page.tabIndex = -1;
  draw(); return page;
}
