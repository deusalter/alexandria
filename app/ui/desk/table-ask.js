// Asking an agent to look: you choose cells, see what is sent, and ask; the answers come one by one, each to its own cell.
// An asking goes on when you open a book meanwhile, until it is done or you stop it.
import { h } from '../js/dom.js';

const runs = new Map(); // by the address of the piece's questions
const many = (n, one) => `${n.toLocaleString('en')} ${one}${n === 1 ? '' : 's'}`;

// o: { url, api, hear, store, agents: [id], agentName, say(text), rows(), columns(), filled(r, q), table(), changed(), closed() }
export function makeAsking(o) {
  let on = false, chosen = new Set(), agents = null, agent = null, seen = null, all = false, trouble = '', timer = 0, turn = 0, dead = false; const key = (r, q) => `${r}::${q}`, cells = () => [...chosen].map((k) => { const i = k.lastIndexOf('::'); return { rowKey: k.slice(0, i), questionId: k.slice(i + 2) }; });
  const text = h('p', { class: 'rt-sum', role: 'status' }), go = h('button', { type: 'button', class: 'sug-go', onclick: () => (running() ? running().stop() : ask()) }), rest = h('div'), el = h('div', { class: 'type-line sug-line rt-strip even', role: 'group', 'aria-label': 'Ask', hidden: true }, h('div', { class: 'sug-ask' }, text, go), rest); document.body.append(el);
  const running = () => runs.get(o.url);

  // ---- what stands on the threads ----
  function paint() {
    const t = o.table(), run = running(); if (!t) return; t.classList.toggle('picking', on); const waiting = run ? [...run.left] : [];
    for (const td of t.querySelectorAll('tbody td')) { const k = key(td.dataset.r, td.dataset.q), i = waiting.indexOf(k); td.classList.toggle('chosen', on ? chosen.has(k) : i >= 0); td.classList.toggle('reading', !on && i === 0); if (on) td.setAttribute('aria-selected', String(chosen.has(k))); else td.removeAttribute('aria-selected'); }
    for (const th of t.querySelectorAll('tbody th')) th.classList.toggle('shut', on && !o.rows().find((r) => r.rowKey === th.dataset.r)?.readable); show();
  }
  const picks = (list) => h('div', { class: 'picks', role: 'radiogroup', 'aria-label': 'Who' }, list.map((id) => h('button', { type: 'button', role: 'radio', 'data-id': id, 'aria-checked': String(id === agent), tabindex: id === agent ? '0' : '-1', onclick: () => be(id), onkeydown: (e) => { const d = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key]; if (!d) return; e.preventDefault(); e.stopPropagation(); be(list[(list.indexOf(id) + d + list.length) % list.length]); el.querySelector('[aria-checked=true]')?.focus(); } }, o.agentName(id))));
  function be(id) { agent = id; o.store.set('lastAgent', id); look(); }
  function show() {
    const run = running(); el.hidden = !on && !run; o.table()?.parentNode.classList.toggle('stripped', !el.hidden); if (el.hidden) return; go.textContent = run ? 'Stop' : 'Ask'; go.disabled = !run && !(agent && seen?.allowed && seen.allowedCount);
    if (run) { text.textContent = `${o.agentName(run.agent)} has read for ${run.done} of ${run.total}.`; rest.replaceChildren(); return; }
    text.textContent = trouble || (!chosen.size ? 'Nothing chosen' : !seen ? many(chosen.size, 'cell') : !seen.allowed ? seen.blockedReason || 'Nothing may be sent.' : `${many(seen.allowedCount, 'cell')}, ${many(seen.totalChars, 'character')} to ${o.agentName(agent)}`);
    const at = rest.contains(document.activeElement) && document.activeElement.dataset.id, books = new Map(); for (const c of seen?.cells || []) for (const w of c.allowed ? (c.willSend || []).map((x) => (x.kind === 'passage' ? { ...x, id: x.workId || c.rowKey, title: c.sourceTitle, excerpts: 1 } : x.kind === 'claim' ? { ...x, of: c.questionId } : x)) : [{ id: c.rowKey, title: c.sourceTitle, shut: c.blockedReason || 'Kept from agents' }]) { const b = books.get(w.id) || { id: w.id, of: w.of, title: w.title, kind: w.kind, chars: 0, excerpts: 0, shut: w.shut }; b.chars += w.chars || 0; b.excerpts += w.excerpts || 0; books.set(w.id, b); }
    // The books first, then each question with its claims.
    const every = [...books.values()], sent = [...every.filter((b) => b.kind !== 'question' && !b.of), ...every.filter((b) => b.kind === 'question').flatMap((q) => [q, ...every.filter((b) => b.of === q.id)])];
    rest.replaceChildren(h('div', { class: 'sug-row' }, agents?.length ? picks(agents) : '', books.size ? h('button', { type: 'button', class: 'word', 'data-id': 'all', 'aria-expanded': String(all), onclick: () => { all = !all; show(); } }, 'What is sent') : ''), all && books.size ? h('ul', { class: 'rt-sent', tabindex: '0', 'aria-label': 'What is sent' }, sent.map((b) => h('li', { class: b.of ? 'of' : null }, h('span', null, b.title), h('span', null, b.shut || (b.excerpts ? many(b.excerpts, 'passage') + ', ' : '') + many(b.chars, 'character'))))) : '');
    if (at) rest.querySelector(`[data-id="${at}"]`)?.focus({ preventScroll: true });
  }

  // ---- choosing ----
  function choose(list, together) { list = list.filter(([r]) => o.rows().find((x) => x.rowKey === r)?.readable).map(([r, q]) => key(r, q)); const off = together ? list.length && list.every((k) => chosen.has(k)) : chosen.has(list[0]); for (const k of list) if (off) chosen.delete(k); else chosen.add(k); paint(); look(); }
  // A whole row or column means its gaps, when it has any.
  const whole = (list) => { const gaps = list.filter(([r, q]) => !o.filled(r, q) && o.rows().find((x) => x.rowKey === r)?.readable); choose(gaps.length ? gaps : list, true); };
  function press(r, q) { if (r && q) choose([[r, q]]); else if (q) whole(o.rows().map((x) => [x.rowKey, q])); else if (r) whole(o.columns().map((x) => [r, x.questionId])); }
  function look() {
    clearTimeout(timer); const mine = ++turn; seen = null; trouble = ''; show(); if (!on || !chosen.size || !agent) return;
    timer = setTimeout(async () => { try { const x = await o.api('POST', o.url + '/table/propose/preview', { agent, cells: cells() }); if (mine === turn && !dead) { seen = x; show(); } } catch (e) { if (mine === turn && !dead) { trouble = e.message; show(); } } }, 180);
  }
  async function start(r, q) {
    if (running() || on || !o.rows().some((x) => x.readable)) return; on = true; o.table()?.querySelector('.rt-whole')?.remove(); all = false; chosen = new Set(); if (r || q) press(r, q); paint();
    try { const x = await o.api('GET', '/api/agents'), list = Array.isArray(x) ? x : x.agents; agents = o.agents.filter((id) => list.find((a) => a.id === id)?.installed); } catch { agents = []; } if (dead) return; const last = o.store.get('lastAgent', null); agent = agents.includes(last) ? last : agents[0] || null; look(); if (!agent) { trouble = 'No agent is installed on this computer.'; show(); import('../js/no-agent.js').then((m) => { if (text.textContent === m.NO_AGENT) text.append(' ', m.getOne()); }); }
  }
  function stop() { if (!on) return false; on = false; clearTimeout(timer); turn++; chosen.clear(); paint(); o.closed(); return true; }

  // ---- asking ----
  function ask() {
    if (running() || !agent || !seen?.allowed || !seen.allowedCount) return; const list = seen.cells.filter((c) => c.allowed).map(({ rowKey, questionId }) => ({ rowKey, questionId })), ctrl = new AbortController(), name = o.agentName(agent);
    const run = { agent, total: list.length, done: 0, found: 0, none: 0, lost: 0, why: '', left: new Set(list.map((c) => key(c.rowKey, c.questionId))), heard: () => {}, stop: () => { ctrl.abort(); over('Stopped. '); } };
    const over = (first = '', bad = '') => { if (running() !== run) return; runs.delete(o.url); run.heard(); o.say(bad || first + (run.found || run.none || !run.lost ? `${name} found ${run.found ? many(run.found, 'passage') : 'nothing'}${run.none && run.found ? `, and nothing for ${run.none}` : ''}.` : '') + (run.lost ? ` ${many(run.lost, 'answer')} could not be used${run.why ? ': ' + run.why : '.'}` : '') + (!first && run.lost && run.left.size ? ` ${many(run.left.size, 'cell')} ${run.left.size > 1 ? 'were' : 'was'} not asked.` : '')); };
    runs.set(o.url, run); on = false; chosen.clear(); attach(); paint(); o.closed();
    o.hear(o.url + '/table/propose', { agent: run.agent, cells: list, confirm: true }, { ctrl, otherwise: 'message', onFail: (m) => over('', m), unfinished: () => over('', 'The answer was broken off.'),
      onEvent(kind, d) { if (kind === 'cell') { run.left.delete(key(d.rowKey, d.questionId)); run.done++; if (d.status === 'proposed') run.found++; else if (d.status === 'none') run.none++; else { run.lost++; run.why ||= d.reason || ''; } run.heard(); } else if (kind === 'done') { over(d?.stopped ? 'Stopped. ' : ''); return true; } return false; } });
  }
  const attach = () => { const run = running(); if (run) run.heard = () => { if (!dead) { show(); o.changed(); } }; };
  attach();
  return { get on() { return on; }, get busy() { return !!running(); }, start, stop, press, paint, el, destroy() { dead = true; clearTimeout(timer); const run = running(); if (run) run.heard = () => {}; el.remove(); } };
}
