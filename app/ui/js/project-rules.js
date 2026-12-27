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
const menu = (button, rule) => openMenu(button, [
  { label: 'Always read', on: rule.always, act: () => put(rule, 'always') },
  { label: 'When needed', on: !rule.always, act: () => put(rule, 'when') },
  { label: 'Move to the front', act: () => put(rule, 'first') },
  null, { label: 'Remove rule', act: () => put(rule, 'remove') },
], { label: stem(rule.path) });

export function noteRule(P, revision) {
  let own;
  const mark = h('button', { type: 'button', class: 'ns-rule', hidden: true, 'aria-haspopup': 'menu', onclick: () => menu(mark, own) }, 'Rule');
  async function refresh() {
    const path = P.path;
    if (own && own.path !== path) { own = null; mark.hidden = true; }
    const data = path && await read({ path }).catch(() => null);
    if (path !== P.path) return;
    const matches = data?.rules?.filter(r => r.rev === revision()) || [];
    own = matches.find(r => r.folder === (P.folder || '')) || matches[0];
    mark.hidden = !own;
    mark.title = own?.work || own?.folder || 'Notes';
  }
  P.stop.push(on('rules', refresh));
  refresh();
  return { mark, refresh, action: () => {
    if (!P.path || !/\.md$/i.test(P.path)) return [];
    const folder = P.folder || '';
    const selected = own && own.folder === folder;
    return [{ label: selected ? 'Remove folder rule' : 'Make a folder rule', act: async () => {
      await P.save();
      if (P.path) await put({ folder, path: P.path, rev: revision() }, selected ? 'remove' : 'always');
    } }];
  } };
}

// Folder and work share the same line. A work can see and distinguish the rules of its folders.
export function ruleLine(scope) {
  let expanded = false, turn = 0;
  const body = h('div'), heading = h('button', { type: 'button', 'aria-expanded': 'false', onclick: () => {
    expanded = !expanded;
    draw();
  } }, 'Rules');
  const root = h('div', { class: 'project-rules', hidden: scope.folder === '' }, heading, body);
  async function draw() {
    const mine = ++turn, focused = root.contains(document.activeElement);
    heading.setAttribute('aria-expanded', String(expanded));
    if (!expanded) body.replaceChildren();
    const data = await read(expanded ? scope : { ...scope, summary: 1 }).catch(() => null);
    if (mine !== turn) return;
    if (!data) { if (expanded) body.textContent = 'Could not read the rules.'; return; }
    const { rules, candidates } = data;
    root.hidden = scope.folder === '' && !rules.length;
    heading.textContent = rules.length ? 'Rules · ' + rules.length : 'Rules';
    if (!expanded) return;
    const unused = candidates.filter(c => c.open && !rules.some(r => r.path === c.path));
    const link = path => h('a', { href: '#human-memory/n/' + enc(path), title: path }, stem(path));
    const row = (path, button) => h('div', { class: 'pr-row' }, link(path), button);
    const more = h('div');
    const find = h('input', { type: 'search', 'aria-label': 'Find a rule', placeholder: 'Find a note', oninput: list });
    function list() {
      const q = find.value.toLowerCase().trim();
      const found = unused.filter(c => q ? c.path.toLowerCase().includes(q) : c.suggested);
      more.replaceChildren(...found.slice(0, 12).map(({ path }) => row(path,
        h('button', { type: 'button', 'aria-label': 'Add ' + stem(path) + ' as a rule', onclick: () => put({ ...scope, path }, 'when') }, 'Add'))));
    }
    body.replaceChildren(...rules.map(r => {
      const shared = scope.work && !r.work, here = candidates.find(c => c.path === r.path);
      const when = !here?.open ? 'Closed' : r.changed ? 'Review' : r.always ? 'Always' : 'When needed';
      return row(r.path, h('button', { type: 'button', 'aria-haspopup': 'menu', title: r.folder || r.work || 'Notes',
        onclick: e => menu(e.currentTarget, r) }, (shared ? 'Folder · ' : '') + when));
    }), ...(unused.length ? [find, more] : []));
    list();
    if (focused && !root.contains(document.activeElement)) heading.focus({ preventScroll: true });
  }
  root.addEventListener('rules', draw);
  draw();
  return root;
}

on('rules', () => document.querySelectorAll('.project-rules').forEach(el => el.dispatchEvent(new Event('rules'))));
window.renderProjectRules = (container, work) => container.replaceChildren(ruleLine({ work }));
