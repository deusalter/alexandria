import { api } from './archive.js';
import { enc } from './address.js';
import { h } from './dom.js';
import { emit, on } from './bus.js';
import { openMenu } from './menu.js';
import { toast } from './pieces.js';

const read = scope => api('GET', '/api/project-rules?' + new URLSearchParams(scope));
const stem = path => path.split('/').pop().replace(/\.md$/i, '');
const put = async (rule, mode) => {
  try {
    await api('PUT', '/api/project-rules', { ...rule, mode });
    emit('rules');
  } catch (err) { toast(err.message); }
};
const menu = (button, rule, { onAct } = {}) => openMenu(button, rule.skill ? [
  ...(rule.changed ? [{ label: 'Use this version', act: () => { onAct?.(); return put(rule, 'skill'); } }] : []),
  { label: 'Remove rule', act: () => { onAct?.(); return put(rule, 'remove'); } },
] : [
  { label: 'Always read', on: rule.always, act: () => { onAct?.(); return put(rule, 'always'); } },
  { label: 'When needed', on: !rule.always, act: () => { onAct?.(); return put(rule, 'when'); } },
  { label: 'Move to the front', act: () => { onAct?.(); return put(rule, 'first'); } },
  null, { label: 'Remove rule', act: () => { onAct?.(); return put(rule, 'remove'); } },
], { label: stem(rule.path) });

const folderOf = P => /\/skill\.md$/i.test(P.path)
  ? P.folder.replace(/\/skills\/[^/]+$/i, '').replace(/^skills\/[^/]+$/i, 'skills') : P.folder || '';
export function noteRule(P, revision) {
  let own;
  const mark = h('button', { type: 'button', class: 'ns-rule', hidden: true, 'aria-haspopup': 'menu', onclick: () => { if (own) menu(mark, own); } }, 'Rule');
  async function refresh() {
    const path = P.path;
    if (own && own.path !== path) { own = null; mark.hidden = true; }
    const data = path && await read({ path }).catch(() => null);
    if (path !== P.path) return;
    const matches = data?.rules?.filter(r => r.rev === revision()) || [];
    own = matches.find(r => r.folder === folderOf(P)) || matches[0];
    const hadFocus = mark.contains(document.activeElement);
    mark.hidden = !own;
    if (hadFocus && mark.hidden) {
      (P.page?.querySelector('.ns-head [aria-label="This note"]') || P.page?.querySelector('.ns-title'))?.focus({ preventScroll: true });
    }
    mark.textContent = own?.skill ? 'Skill' : 'Rule';
    mark.title = own?.work || own?.folder || 'Notes';
  }
  P.stop.push(on('rules', refresh));
  refresh();
  return { mark, refresh, action: () => {
    if (!P.path || !/\.md$/i.test(P.path)) return [];
    const skill = /\/skill\.md$/i.test(P.path);
    const folder = folderOf(P);
    const selected = own && own.folder === folder;
    return [{ label: skill ? (selected ? 'Remove folder skill' : 'Make a folder skill') : (selected ? 'Remove folder rule' : 'Make a folder rule'), act: async () => {
      await P.save();
      if (P.path) await put({ folder, path: P.path, rev: revision() }, selected ? 'remove' : skill ? 'skill' : 'always');
    } }];
  } };
}

// Folder and work share the same line. A work can see and distinguish the rules of its folders.
export function ruleLine(scope) {
  let expanded = false, turn = 0, actedHere = false;
  const hideWhenEmpty = scope.folder != null && !scope.showEmpty;
  const queryScope = scope.showEmpty ? { folder: scope.folder } : scope;
  const body = h('div'), heading = h('button', { type: 'button', 'aria-expanded': 'false', onclick: () => {
    expanded = !expanded;
    draw();
  } }, 'Agent rules');
  const root = h('div', { class: 'project-rules', hidden: hideWhenEmpty }, heading, body);
  async function draw() {
    const mine = ++turn, focusedBefore = root.contains(document.activeElement);
    heading.setAttribute('aria-expanded', String(expanded));
    if (!expanded) body.replaceChildren();
    const data = await read(expanded ? queryScope : { ...queryScope, summary: 1 }).catch(() => null);
    if (mine !== turn) return;
    const hadFocus = focusedBefore || actedHere || root.contains(document.activeElement);
    actedHere = false;
    if (!data) { if (expanded) body.textContent = 'Could not read the rules.'; return; }
    const { rules, candidates } = data;
    const willHide = hideWhenEmpty && !rules.length && !expanded;
    root.hidden = willHide;
    heading.textContent = rules.length ? 'Agent rules · ' + rules.length : 'Agent rules';
    if (willHide) {
      if (hadFocus) {
        const col = root.closest('.nt-col');
        (col?.querySelector('.nc-here-row .nc-more, .nc-here, .nc-tree a[role="treeitem"], .nc-find') || col)?.focus({ preventScroll: true });
      }
      return;
    }
    if (!expanded) return;
    const unused = candidates.filter(c => c.open && !rules.some(r => r.path === c.path));
    const label = path => {
      const c = candidates.find(n => n.path === path);
      return c?.skill ? '/' + (c.name || path.split('/').at(-2)) : stem(path);
    };
    const link = path => h('a', { href: '#human-memory/n/' + enc(path), title: path }, label(path));
    const row = (path, button) => h('div', { class: 'pr-row' }, link(path), button);
    const more = h('div');
    const find = h('input', { type: 'search', 'aria-label': 'Find a rule', placeholder: 'Find a note', oninput: list });
    function list() {
      const q = find.value.toLowerCase().trim();
      const found = unused.filter(c => q ? (c.path + ' /' + (c.name || '')).toLowerCase().includes(q) : c.suggested);
      more.replaceChildren(...found.slice(0, 12).map(({ path, rev, skill }) => row(path,
        h('button', { type: 'button', 'aria-label': 'Add ' + label(path) + ' as a rule',
          onclick: () => { actedHere = true; put({ ...queryScope, path, rev }, skill ? 'skill' : 'when'); } }, 'Add'))));
    }
    body.replaceChildren(...rules.map(r => {
      const shared = scope.work && !r.work, here = candidates.find(c => c.path === r.path);
      const when = !here?.open ? 'Closed' : r.changed ? 'Review' : r.skill ? 'Skill' : r.always ? 'Always' : 'When needed';
      return row(r.path, h('button', { type: 'button', 'aria-haspopup': 'menu', title: r.folder || r.work || 'Notes',
        onclick: e => menu(e.currentTarget, r, { onAct: () => { actedHere = true; } }) }, (shared ? 'Folder · ' : '') + when));
    }), ...(unused.length ? [find, more] : []));
    list();
    if (hadFocus && !root.contains(document.activeElement)) {
      (body.querySelector(':scope > .pr-row button') || heading).focus({ preventScroll: true });
    }
  }
  root.addEventListener('rules', draw);
  root.addEventListener('rules:open', () => {
    expanded = true;
    root.hidden = false;
    heading.focus({ preventScroll: true });
    root.scrollIntoView({ block: 'nearest' });
    draw().then(() => {
      if (expanded && root.isConnected && !root.hidden) {
        (body.querySelector('input') || heading).focus({ preventScroll: true });
        root.scrollIntoView({ block: 'nearest' });
      }
    });
  });
  draw();
  return root;
}

on('rules', () => document.querySelectorAll('.project-rules').forEach(el => el.dispatchEvent(new Event('rules'))));
// Link only the names recorded with this question, preserving every character the writer typed.
export function questionWords(text, skills) {
  if (!skills?.length) return [text];
  const out = [];
  let at = 0;
  for (const m of text.matchAll(/(?:^|(?<=\s))\/([\p{L}\p{M}\p{N}_-]+)(?=$|[\s.,!?;:)])/gu)) {
    const skill = skills.find(s => s.name === m[1].toLowerCase());
    if (!skill) continue;
    out.push(text.slice(at, m.index), h('a', { class: 'skill-link', href: '#human-memory/n/' + enc(skill.path) }, m[0]));
    at = m.index + m[0].length;
  }
  return [...out, text.slice(at)];
}

// The slash stays in the writer's words. Offer completion only while they are typing one.
let serial = 0;
export function offerSkills(line, source, grown, after = line.parentElement) {
  if (typeof source !== 'function' && !/^(ms-|note:)/.test(source)) return;
  const id = 'skill-list-' + ++serial;
  const list = h('div', { id, class: 'skill-list', role: 'listbox', 'aria-label': 'Skills', hidden: true });
  after?.after(list);
  let turn = 0, at = 0, reading;
  // Remember only completed names. Ordinary text, including a slash you typed, edits normally.
  let previous = line.value, picked = [];
  const changed = () => line.dispatchEvent(new Event('input', { bubbles: true }));
  line.addEventListener('input', () => {
    const next = line.value, shift = next.length - previous.length;
    let first = 0, last = previous.length;
    while (first < last && previous[first] === next[first]) first++;
    while (last > first && last + shift > first && previous[last - 1] === next[last + shift - 1]) last--;
    picked = picked.filter(p => {
      if (p.start >= last) p.start += shift;
      else if (p.start + p.token.length > first) return false;
      return next.startsWith(p.token, p.start);
    });
    previous = next;
  });
  line.addEventListener('beforeinput', e => {
    if (e.inputType !== 'deleteContentBackward' || e.isComposing || !e.cancelable || line.selectionStart !== line.selectionEnd || line.value !== previous) return;
    const at = line.selectionEnd;
    const hit = picked.find(({ start, token }) => {
      const end = start + token.length;
      return (end === at || (end + 1 === at && line.value[end] === ' ')) && (!start || /\s/.test(line.value[start - 1])) && !/[\p{L}\p{M}\p{N}_-]/u.test(line.value[end] || '');
    });
    if (!hit) return;
    e.preventDefault();
    line.setRangeText('', hit.start, at, 'end');
    changed();
  });
  const hide = () => {
    turn++;
    list.hidden = true;
    line.removeAttribute('aria-activedescendant');
    line.removeAttribute('aria-controls');
    if (list.childElementCount) { list.replaceChildren(); grown?.(); }
  };
  const highlight = i => {
    at = (i + list.childElementCount) % list.childElementCount;
    for (const item of list.children) item.setAttribute('aria-selected', String(item === list.children[at]));
    const active = list.children[at];
    line.setAttribute('aria-activedescendant', active.id);
    const dy = active.getBoundingClientRect().top - list.getBoundingClientRect().top;
    if (dy < 0) list.scrollTop += dy;
    else if (dy + active.offsetHeight > list.clientHeight) list.scrollTop += dy + active.offsetHeight - list.clientHeight;
  };
  const prefix = () => line.selectionStart === line.selectionEnd && line.value.slice(0, line.selectionStart).match(/(?:^|\s)\/([\p{L}\p{M}\p{N}_-]*)$/u);
  line.addEventListener('input', async () => {
    hide();
    const m = prefix(), mine = turn;
    if (!m) { reading = null; return; }
    const ref = typeof source === 'function' ? source() : source;
    if (!/^(ms-|note:)/.test(ref)) return;
    reading ||= api('GET', '/api/project-skills?' + new URLSearchParams({ ref })).catch(() => []);
    const skills = await reading;
    if (turn !== mine || !line.isConnected || document.activeElement !== line) return;
    const typed = m[1].toLowerCase();
    const found = skills.filter(s => s.name.startsWith(typed)).sort((a, b) => a.name.localeCompare(b.name));
    if (!found.length || (found.length === 1 && found[0].name === typed)) return;
    list.replaceChildren(...found.map(({ name, description }, i) => h('button', {
      id: id + '-' + i, type: 'button', tabindex: -1, role: 'option', title: description,
      onpointermove: () => { if (at !== i) highlight(i); }, onmousedown: e => e.preventDefault(), onclick: () => {
        if (prefix()?.[1] !== m[1]) return hide();
        const end = line.selectionEnd;
        line.setRangeText(name + ' ', end - m[1].length, end, 'end');
        changed();
        picked.push({ start: end - m[1].length - 1, token: '/' + name });
      },
    }, h('span', {}, '/' + name), h('span', {}, description))));
    list.hidden = false;
    line.setAttribute('aria-controls', id);
    highlight(0);
    grown?.();
  });
  line.addEventListener('blur', () => { reading = null; hide(); });
  line.addEventListener('click', hide);
  line.addEventListener('keydown', e => {
    if (list.hidden || e.isComposing || e.shiftKey) return;
    if (!['ArrowDown', 'ArrowUp', 'Escape', 'Enter', 'Tab'].includes(e.key)) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    if (e.key === 'Escape') hide();
    else if (e.key.startsWith('Arrow')) highlight(at + (e.key === 'ArrowDown' ? 1 : -1));
    else list.children[at].click();
  }, true);
  return list;
}

window.renderProjectRules = (container, work, { folder, showEmpty } = {}) => container.replaceChildren(ruleLine(folder ? { folder, ...(showEmpty ? { showEmpty: true } : {}) } : { work }));
