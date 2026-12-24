// Asking an agent for work, beside what you point at: the thing with its thread through the draft, your line, who does it, and
// in one line what it begins with, which notes belong to the novel, and whether you want to see the work before it is done.
import { addressee, withoutHandle } from '../js/card.js';
import { h } from '../js/dom.js';
import { makeThread } from './thread.js';

const WHOLE = 'What does not hold together?'; let unsent = '';                        // words you wrote and did not send, until a line has them
const base = (p) => p.slice(p.lastIndexOf('/') + 1).replace(/\.md$/i, ''), some = (l, n = 2) => (l.length > n + 1 ? [...l.slice(0, n), `${l.length - n} more`] : l).join(', ');
/** Numbers as an index has them: 1–3, 7. */
export const ranges = (l) => l.reduce((out, n) => { const r = out.at(-1); if (r && r[1] === n - 1) r[1] = n; else out.push([n, n]); return out; }, []).map(([a, b]) => (b > a + 1 ? `${a}–${b}` : b > a ? `${a}, ${b}` : a)).join(', ');

/** Your first words for mending what was found: you change them, or send them as they are. */
export const toMend = (f, no = (n) => n) => { const at = (s) => (s.n ? `chapter ${no(s.n)}` : `“${base(s.path)}”`), q = (s) => `“${s.words}”`, big = (s) => s[0].toUpperCase() + s.slice(1); return f.second && f.kind !== 'reason' ? `${big(at(f.first))} has ${q(f.first)}, ${at(f.second)} has ${q(f.second)}. Make them agree.` : f.kind === 'reason' ? `Give a reason for ${q((f.second || f.first))} in ${at(f.second || f.first)}.` : `${q(f.first)} in ${at(f.first)} is never taken up again. Take it up.`; };
/** What such a request is about, and what is read first for it. */
export const mendsOf = (f) => { const l = [f.first, f.second].filter(Boolean), s = l.findLast((x) => x.n) || l[0], { before, words, after, at } = s; return { about: { ...(s.n ? { n: s.n } : { path: s.path }), part: { before, words, after, at } }, reads: { chapters: [...new Set(l.filter((x) => x.n).map((x) => x.n))].sort((a, b) => a - b), notes: [...new Set(l.filter((x) => x.path).map((x) => x.path))] } }; };
// o: { api, id, words: the first words of your line, reads, about, near, title, after: a piece of work it goes on from, before: [pieces of work], agents(), agentName, index({ name, n }) opens the index of the novel there, store, slot, coming, wide(), send(body), open(id), close(), grown() }
export function makeAsking(o) {
  const url = `/api/manuscripts/${encodeURIComponent(o.id)}`; let plan = null, against = !!o.against, web = false, about = o.about, reads = o.reads || null, agent = o.after?.agent || null, team = o.after?.agents || null, agents = null, busy = false, pick = '', dead = false, turn = 0;
  const thread = makeThread({ ...o, press() {} }), name = h('button', { type: 'button', class: 'thr-name', 'aria-expanded': 'false', onclick: () => choose('could') }, o.title), could = h('div', { class: 'thr-could', role: 'radiogroup', 'aria-label': 'What it is about', hidden: true });
  const line = h('textarea', { class: 'thr-ask', rows: 1, 'aria-label': o.after ? 'Your answer' : 'What you want done', placeholder: o.after ? 'Answer' : o.against ? WHOLE : 'What do you want done?', maxlength: 4000 }), go = h('button', { type: 'button', class: 'thr-go', onclick: () => send() }, 'Ask');
  const who = h('div', { class: 'thr-who', role: 'radiogroup', 'aria-label': 'Who does it' }), told = h('div', { class: 'thr-with' }), picker = h('div', { class: 'thr-pick', hidden: true }), notice = h('p', { class: 'thr-notice', role: 'status', hidden: true }), before = h('div', { class: 'thr-before', role: 'group', 'aria-label': 'Asked before' });
  const el = h('section', { class: 'thr thr-asking even', role: 'group', 'aria-label': 'Ask for work' }, h('button', { type: 'button', class: 'thr-close', 'aria-label': 'Close', title: 'Close (Esc)', onclick: () => o.close() }, '×'), h('div', { class: 'thr-head' }, name), could, thread.el, h('div', { class: 'thr-form' }, line, go), who, told, picker, notice, before);
  const say = (t) => { notice.textContent = t || ''; notice.hidden = !t; o.grown(); }, grow = () => { line.style.height = 'auto'; line.style.height = line.scrollHeight + 'px'; before.hidden = !!line.value.trim() || !before.childElementCount; o.grown(); };

  /** Whether one of those you chose can look things up and nothing else. */
  const canSearch = () => (team || [agent]).some((a) => plan?.searches.includes(a));

  // ---- what it is about ----
  async function look(body = {}) {
    const mine = ++turn; try { const got = await o.api('POST', url + '/asked/plan', { about, near: o.near || '', ...(reads && { reads }), ...(team ? { agents: team } : agent && { agent }), ...(against && { against }), ...(web && { web }), ...body }); if (mine !== turn || dead) return; plan = got; about = got.about.novel ? {} : got.about; say(''); against &&= !!got.about.novel; web &&= canSearch(); draw(); whom(); } catch (e) { if (mine === turn && !dead) say(e.message || 'The novel could not be read.'); }
  }
  const no = (n) => plan.chapters.findIndex((c) => c.n === n) + 1, kindOf = () => (about.name ? 'name' : about.part ? 'words' : about.n ? 'chapter' : about.path ? 'note' : 'novel'), here = () => plan.could.find((c) => c.kind === kindOf() && (c.kind !== 'name' || c.title === (plan.name || about.name)));
  function choose(what) { pick = pick === what ? '' : what; draw(); if (pick) (pick === 'could' ? could : picker).querySelector('[aria-checked=true], button')?.focus({ preventScroll: true }); }
  const option = (c) => h('button', { type: 'button', role: 'radio', 'aria-checked': String(c === here()), class: 'is-' + c.kind, onclick: () => { about = c.about; reads = null; pick = ''; draw(); look().then(() => line.focus({ preventScroll: true })); } }, c.kind === 'words' ? `“${c.title}”` : c.title);
  // One of several with the arrows, as everywhere; in a list you tick, each is a stop of its own.
  const along = (e) => { const d = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key]; if (!d) return; const all = [...e.currentTarget.querySelectorAll('button')], i = all.indexOf(document.activeElement); if (i < 0) return; e.preventDefault(); e.stopPropagation(); all[(i + d + all.length) % all.length].focus({ preventScroll: true }); if (e.currentTarget === who && !team && document.activeElement.role === 'radio') document.activeElement.click(); }; who.addEventListener('keydown', along); could.addEventListener('keydown', along); picker.addEventListener('keydown', along);

  // ---- what it begins with, and what belongs to the novel ----
  const tick = (label, on, off, fn) => h('button', { type: 'button', role: 'checkbox', 'aria-checked': String(on), disabled: off, 'data-k': label, onclick: fn }, label);
  function toggle(list, x) { const has = plan.reads[list].includes(x); reads = { ...plan.reads, [list]: has ? plan.reads[list].filter((y) => y !== x) : [...plan.reads[list], x].sort(list === 'chapters' ? (a, b) => a - b : undefined) }; plan.reads = reads; draw(); }
  async function belongs(what) { try { await o.api('PUT', url + '/belongs', what); reads = null; await look(); } catch (e) { say(e.message); } }
  function draw() {
    if (dead || !plan) return; const k = picker.contains(document.activeElement) && document.activeElement.dataset.k, { novel } = plan, c = here(), { chapters, notes } = plan.reads;
    name.textContent = (c?.kind === 'words' ? 'These words' : plan.name || c?.title) || base(about.path || '') || novel.title; name.setAttribute('aria-expanded', String(pick === 'could')); name.classList.toggle('long', name.textContent.length > 20); could.hidden = pick !== 'could'; could.replaceChildren(...(pick === 'could' ? plan.could.map(option) : []));
    thread.draw(plan.thread, { name: name.textContent, wide: o.wide() });
    const first = [...notes.map(base), chapters.length ? `chapter${chapters.length > 1 ? 's' : ''} ${ranges(chapters.map(no))}` : ''].filter(Boolean), word = (what, text, label) => h('button', { type: 'button', 'aria-expanded': String(pick === what), 'aria-label': `${label}: ${text}`, title: label, onclick: () => choose(what) }, text);
    told.replaceChildren(word('reads', against ? 'Reads all of it' : first.length ? some(first) : 'Reads what it needs', 'Begins with'), word('folders', novel.folders.length ? some(novel.folders.map(base)) : 'No notes', 'The notes of this novel'), ...(plan.about.novel ? [h('button', { type: 'button', role: 'switch', class: 'thr-against', 'aria-checked': String(against), onclick: () => { against = !against; const calls = plan.calls; look().then(() => { if (plan.calls === calls) whom(); told.querySelector('.thr-against')?.focus({ preventScroll: true }); }); line.placeholder = against ? WHOLE : 'What do you want done?'; } }, 'Against itself')] : []), h('button', { type: 'button', role: 'switch', class: 'thr-web', hidden: against || !canSearch(), 'aria-checked': String(web), title: 'You see every question before it goes', onclick: () => { web = !web; look().then(() => { whom(); told.querySelector('.thr-web')?.focus({ preventScroll: true }); }); } }, 'On the web'), h('button', { type: 'button', role: 'switch', class: 'thr-first', hidden: against, 'aria-checked': String(novel.showFirst), onclick: () => belongs({ showFirst: !novel.showFirst }) }, 'Show me first'), ...(plan.index && o.index ? [h('button', { type: 'button', class: 'thr-index', onclick: () => o.index({ name: plan.name, n: plan.about.n }) }, 'Index')] : []));
    picker.hidden = !['reads', 'folders'].includes(pick); picker.classList.toggle('is-folders', pick === 'folders');
    picker.replaceChildren(...(pick === 'reads' ? [h('div', { class: 'thr-nums', role: 'group', 'aria-label': 'Chapters' }, plan.chapters.map((x) => { const b = tick(String(no(x.n)), chapters.includes(x.n), !x.open, () => toggle('chapters', x.n)); b.title = x.title; b.setAttribute('aria-label', `${no(x.n)} ${x.title}`); return b; })), ...plan.notes.map((x) => tick(x.title || base(x.path), notes.includes(x.path), !x.open, () => toggle('notes', x.path)))]
      : pick === 'folders' ? plan.folders.map((f) => { const b = tick(f, novel.folders.includes(f), false, () => belongs({ folders: novel.folders.includes(f) ? novel.folders.filter((x) => x !== f) : [...novel.folders, f] })); b.style.paddingInlineStart = 12 * (f.split('/').length - 1) + 'px'; b.lastChild.data = base(f); return b; }) : []));
    if (k) [...picker.querySelectorAll('button')].find((b) => b.dataset.k === k)?.focus({ preventScroll: true }); o.grown();
  }

  // ---- who ----
  async function find() { try { agents = await o.agents(); } catch { agents = []; } if (dead) return; const last = o.store.get('lastAgent', null); agent = agents.includes(agent) ? agent : agents.includes(last) ? last : agents[0] || null; if (!agents.length) say('No agent is installed on this computer.'); if (team) { team = team.filter((a) => agents.includes(a)); if (!team.length) team = null; } else if (!o.after && !addressee(line.value) && o.store.get('askedTogether', false) === true && agents.length) team = [...agents]; if (team && plan) look(); whom(); }
  /** One of them; or together, where they divide it and question one another. Then a name takes one in or leaves it out. */
  const pickWho = (id) => { if (team) { const next = team.includes(id) ? team.filter((x) => x !== id) : agents.filter((x) => x === id || team.includes(x)); if (next.length) { team = next; look(); } } else { agent = id; if (against || web) look(); else draw(); } if (addressee(line.value)) { line.value = withoutHandle(line.value); grow(); } whom(); who.querySelector(`[data-agent=${id}]`).focus({ preventScroll: true }); };
  function joined() { team = team ? null : [...agents]; if (addressee(line.value)) { line.value = withoutHandle(line.value); grow(); } whom(); if (team) look(); who.querySelector('.thr-together').focus({ preventScroll: true }); }
  function whom() {
    who.setAttribute('role', team ? 'group' : 'radiogroup'); const calls = (against || web || team) && (!team || plan?.agents?.join() === team.join()) && plan?.calls, at = who.contains(document.activeElement) && (document.activeElement.dataset.agent || 'together');
    who.replaceChildren(...(agents || []).map((a) => { const on = team ? team.includes(a) : a === agent; return h('button', { type: 'button', role: team ? 'checkbox' : 'radio', class: 'mk-name', 'data-agent': a, 'aria-checked': String(on), tabindex: team || on ? '0' : '-1', onclick: () => pickWho(a) }, o.agentName(a).replace(/ Code$/, '')); }), agents?.length ? h('button', { type: 'button', role: 'switch', class: 'thr-together', 'aria-checked': String(!!team), onclick: joined }, 'Together') : '', calls ? h('span', { class: 'thr-calls' }, calls === 1 ? '1 call' : `at most ${calls} calls`) : '');
    if (at) who.querySelector(at === 'together' ? '.thr-together' : `[data-agent=${at}]`)?.focus({ preventScroll: true }); el.dataset.agent = (team ? team[0] : agent) || '';
  }
  line.addEventListener('input', () => { grow(); const named = addressee(line.value); if (named && agents?.includes(named) && (team || named !== agent)) { agent = named; team = null; whom(); } say(named && agents && !agents.includes(named) ? o.agentName(named) + ' is not installed on this computer.' : ''); });
  async function send() {
    const ask = withoutHandle(line.value) || (against ? WHOLE : ''); if (!ask) return line.focus(); if (busy) return; if (!agent && !team) return find(); const named = addressee(line.value); if (named && !agents.includes(named)) return;
    busy = true; go.disabled = true; say(''); if (!team) o.store.set('lastAgent', agent); o.store.set('askedTogether', !!team); try { await o.send({ ...(team ? { agents: team } : { agent }), ask, about, ...(against && { against }), ...(web && !against && { web }), ...(reads && { reads }), ...(o.after && { after: o.after.id }) }); unsent = ''; } catch (e) { say(e.message || 'It could not be asked.'); } busy = false; go.disabled = false;
  }
  el.addEventListener('keydown', (e) => {
    if (e.isComposing) return; if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); if (pick) { const was = pick; pick = ''; draw(); (was === 'could' ? name : told.children[was === 'reads' ? 0 : 1])?.focus({ preventScroll: true }); } else o.close(); } else if (e.target === line && e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); e.stopPropagation(); send(); }
  });
  before.append(...(o.before || []).slice(0, 4).map((r) => h('button', { type: 'button', 'data-agent': r.agent, onclick: () => o.open(r.id) }, r.ask)));
  if (o.words) line.value = o.words; look({ guess: !o.after && !o.words }); find();
  return { el, name: () => name.textContent, about: () => about, plan: () => plan, focus() { if (unsent && !line.value) line.value = unsent; line.focus({ preventScroll: true }); line.setSelectionRange(line.value.length, line.value.length); grow(); }, redraw: draw, destroy() { dead = true; unsent = line.value; el.remove(); }, sent() { line.value = ''; unsent = ''; } };
}
