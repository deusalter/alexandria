import { h } from './dom.js';

/** One row for Ask. A project team shares a job. In a dialogue each agent answers separately. */
export function drawWho(row, { agents, agent, team, name, pick, pickModel, modelOf, together, calls, project = false }) {
  const keepWriting = project ? null : e => e.preventDefault();
  const state = on => ({ [project ? 'aria-checked' : 'aria-pressed']: String(on) });
  row.setAttribute('role', project && !team ? 'radiogroup' : 'group');
  const names = agents.map(id => {
    const on = team ? team.includes(id) : agent === id;
    const mod = !team && on && typeof modelOf === 'function' ? modelOf(id) : '';
    const canModel = !team && on && typeof pickModel === 'function';
    return h('button', {
      type: 'button',
      class: 'mk-name' + (canModel ? ' has-model' : ''),
      'data-agent': id,
      ...state(on),
      ...(canModel ? { 'aria-haspopup': 'menu', 'aria-expanded': 'false' } : {}),
      ...(project && { role: team ? 'checkbox' : 'radio', tabindex: team || on ? '0' : '-1' }),
      onmousedown: keepWriting,
      onclick: e => {
        if (canModel) pickModel(id, e.currentTarget);
        else pick(id, e.detail);
      },
      onkeydown: canModel ? e => {
        if (e.key === 'ArrowDown') {
          e.preventDefault();
          e.stopPropagation();
          pickModel(id, e.currentTarget);
        }
      } : null,
    }, name(id), mod ? h('span', { class: 'who-model' }, ' · ' + mod) : null);
  });
  if (agents.length > 1 && together) {
    names.push(h('button', {
      type: 'button', class: project ? 'thr-together' : 'dl-two', ...state(!!team),
      role: project ? 'switch' : null, onmousedown: keepWriting, onclick: e => together(e.detail),
    }, project ? 'Team' : agents.length === 2 ? 'Both' : 'All'));
  }
  if (calls) names.push(h('span', { class: project ? 'thr-calls' : 'du-calls', role: project ? null : 'status' }, calls));
  row.replaceChildren(...names);
}
