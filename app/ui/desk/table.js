// The questions of a piece against its books. Each question is a thread hanging from the middle of its scale; a passage is a
// slip upon it, to the left when it speaks for, to the right when it speaks against. Where nothing was found the thread is bare.
import { h } from '../js/dom.js';

const SIDE = { supports: 'for', contradicts: 'against' };
export const sideOf = (e) => SIDE[e.relation] || 'on';
const spoken = { for: 'For', against: 'Against', on: '' };

// o: { host, data, head, agentName }
export function makeTable(o) {
  const { rows, columns, cells } = o.data; let at = o.at || [0, 0];
  const cell = (r, q) => cells[`${r.rowKey}::${q.questionId}`] || { entries: [], notFound: null };
  const tally = (q) => { const all = rows.flatMap((r) => cell(r, q).entries), n = (s) => all.filter((e) => sideOf(e) === s).length; return [n('for'), n('against')]; }, most = Math.max(3, ...columns.flatMap(tally));
  const slip = (e, more) => h('div', { class: 'rt-slip ' + sideOf(e) + (e.status === 'proposed' ? ' waits' : ''), 'data-agent': e.status === 'proposed' ? e.proposedBy : null }, h('span', { class: 'rt-words' }, spoken[sideOf(e)] ? h('span', { class: 'sr' }, spoken[sideOf(e)] + ': ') : null, e.quote || e.title), e.status === 'proposed' ? h('b', null, o.agentName(e.proposedBy)) : more ? h('i', null, `+${more}`) : null);
  const draw = (r, q) => { const c = cell(r, q); if (c.entries.length) { const first = c.entries.find((e) => e.status !== 'proposed') || c.entries[0]; return slip(first, c.entries.length - 1); } return c.notFound ? h('span', { class: 'rt-none', 'data-agent': c.notFound.agent }, h('i', { 'aria-hidden': 'true' }), h('span', null, h('span', { class: 'sr' }, 'Nothing found, '), o.agentName(c.notFound.agent))) : null; };
  // The slip you are at is whole: every passage of the cell, where it is from, and what you can do with it.
  const whole = (r, q) => { const c = cell(r, q); return c.entries.length ? h('div', { class: 'rt-whole' + (columns.indexOf(q) > columns.length - 3 ? ' back' : '') }, c.entries.map((e) => h('div', { class: 'rt-one' + (e.status === 'proposed' ? ' waits' : ''), 'data-agent': e.status === 'proposed' ? e.proposedBy : null }, h('blockquote', null, e.quote || e.title), h('div', { class: 'rt-acts' }, h('span', { class: 'rt-from' }, [spoken[sideOf(e)], e.status === 'proposed' ? o.agentName(e.proposedBy) : e.page].filter(Boolean).join(', ')), h('button', { type: 'button', tabindex: '-1' }, 'Open'), e.status === 'proposed' ? [h('button', { type: 'button', tabindex: '-1' }, 'Take'), h('button', { type: 'button', tabindex: '-1' }, 'Leave')] : h('button', { type: 'button', tabindex: '-1' }, 'Remove'))))) : null; };
  const table = h('table', { class: 'rt', role: 'grid', style: { '--n': columns.length } },
    h('thead', null, h('tr', null, h('td', { class: 'rt-corner' }, o.head), columns.map((q) => { const [a, b] = tally(q); return h('th', { scope: 'col' }, h('span', { class: 'rt-q' }, q.title), h('span', { class: 'ask-scale', role: 'img', 'aria-label': `${a} for, ${b} against` }, h('i', { style: { width: a / most * 50 + '%' } }), h('b', { style: { width: b / most * 50 + '%' } }))); }))),
    h('tbody', null, rows.map((r, y) => h('tr', null, h('th', { scope: 'row' }, h('span', { class: 'rt-book' }, r.title), h('span', { class: 'rt-by' }, r.author)), columns.map((q, x) => h('td', { tabindex: y === at[0] && x === at[1] ? '0' : '-1' }, draw(r, q)))))));
  table.addEventListener('focusin', (e) => { const td = e.target.closest('tbody td'); if (!td || td.querySelector('.rt-whole')) return; table.querySelector('.rt-whole')?.remove(); const y = td.parentNode.rowIndex - 1, x = td.cellIndex - 1, w = whole(rows[y], columns[x]); if (w) td.append(w); });
  o.host.replaceChildren(table); return { table };
}
