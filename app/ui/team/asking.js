// Asking an agent for work, beside what you point at: the thing with its thread through the draft, your line, and who does it.
// What it begins with, which notes belong to the novel, with which model, and whether you see the work before it is done lie
// behind one word, and that word says what is not as usual.
import { addressee, withoutHandle } from '../js/card.js';
import { h } from '../js/dom.js';
import { asWide, makeThread } from './thread.js';

const WHOLE = 'What does not hold together?', NAMES = new Map(); let unsent = '';                        // words you wrote and did not send, until a line has them
const base = (p) => p.slice(p.lastIndexOf('/') + 1).replace(/\.md$/i, ''), some = (l, n = 2) => (l.length > n + 1 ? [...l.slice(0, n), `${l.length - n} more`] : l).join(', '), INNER = ['reads', 'folders', 'models'];
/** Numbers as an index has them: 1–3, 7. */
export const ranges = (l) => l.reduce((out, n) => { const r = out.at(-1); if (r && r[1] === n - 1) r[1] = n; else out.push([n, n]); return out; }, []).map(([a, b]) => (b > a + 1 ? `${a}–${b}` : b > a ? `${a}, ${b}` : a)).join(', ');
/** Chapters in few words: which ones, or how many when they lie all over the draft. */
const inChapters = (l) => { const said = ranges(l); return !l.length ? '' : l.length === 1 ? `chapter ${said}` : said.length > 14 ? `${l.length} chapters` : `chapters ${said}`; };

/** Your first words for mending what was found: what does not hold, and what you want. You change them, or send them as they are. */
export const toMend = (f, no = (n) => n) => {
  const at = (s) => (s.n ? `chapter ${no(s.n)}` : `“${base(s.path)}”`), why = f.why.trim().replace(/[^.!?…]$/, '$&.'), last = f.second || f.first; if (f.kind === 'reason') return `${why} Give a reason in ${at(last)}.`; if (!f.second) return why + ' Take it up again.';
  return at(f.first) === at(f.second) ? `${why} Make ${at(last)} agree with itself.` : `${why} Make ${f.first.n && f.second.n ? `chapters ${no(f.first.n)} and ${no(f.second.n)}` : `${at(f.first)} and ${at(f.second)}`} agree.`;
};
/** What such a request is about, and what is read first for it. */
export const mendsOf = (f) => { const l = [f.first, f.second].filter(Boolean), s = l.findLast((x) => x.n) || l[0], { before, words, after, at } = s; return { about: { ...(s.n ? { n: s.n } : { path: s.path }), part: { before, words, after, at } }, reads: { chapters: [...new Set(l.filter((x) => x.n).map((x) => x.n))].sort((a, b) => a - b), notes: [...new Set(l.filter((x) => x.path).map((x) => x.path))] } }; };
// o: { api, id, words: the first words of your line, called: what these words are about, reads, about, near, title, ready(): what you wrote is in the archive, after: a piece of work it goes on from, before: [pieces of work], agents(), agentName, index({ name, n }) opens the index of the novel there, store, slot, coming, wide(), send(body), open(id), close(), grown() }
export function makeAsking(o) {
  const url = `/api/manuscripts/${encodeURIComponent(o.id)}`; const wide = []; let plan = null, looking = null, against = !!o.against, web = false, about = o.about, reads = o.reads || null, agent = o.after?.agent || null, team = o.after?.agents || null, agents = null, busy = false, pick = '', dead = false, turned = false, turn = 0; const models = { ...(o.after ? o.after.models : o.store.get('models', null)) };
  const thread = makeThread({ ...o, press() {} }), name = h('button', { type: 'button', class: 'thr-name', 'aria-expanded': 'false', onclick: () => choose('could') }, o.title), could = h('div', { class: 'thr-could', role: 'radiogroup', 'aria-label': 'What it is about', hidden: true });
  const line = h('textarea', { class: 'thr-ask', rows: 1, 'aria-label': o.after ? 'Your answer' : 'What you want done', placeholder: o.after ? 'Answer' : o.against ? WHOLE : 'What do you want done?', maxlength: 4000 }), go = h('button', { type: 'button', class: 'thr-go', onclick: () => send() }, o.after ? 'Answer' : 'Ask');
  const who = h('div', { class: 'thr-who', role: 'radiogroup', 'aria-label': 'Who does it' }), told = h('div', { class: 'thr-with' }), under = h('div', { class: 'thr-with thr-under', role: 'group', 'aria-label': 'How it is done', hidden: true }), picker = h('div', { class: 'thr-pick', hidden: true }), notice = h('p', { class: 'thr-notice', role: 'status', hidden: true }), before = h('div', { class: 'thr-before', role: 'group', 'aria-label': 'Asked before' });
  const el = h('section', { class: 'thr thr-asking even', role: 'group', 'aria-label': 'Ask for work' }, h('button', { type: 'button', class: 'thr-close', 'aria-label': 'Close', title: 'Close (Esc)', onclick: () => o.close() }), h('div', { class: 'thr-head' }, name), could, thread.el, heard(), h('div', { class: 'thr-form' }, line, go), who, told, under, picker, notice, before);
  /** What was said to you, while you answer it. */
  function heard() { const l = (o.after?.parts || [{ by: o.after?.agent, say: o.after?.say }]).filter((x) => x.say); return l.length ? h('div', { class: 'thr-heard', tabindex: '0', role: 'group', 'aria-label': 'What you answer' }, l.map((x) => h('p', { class: 'thr-says' }, h('b', { class: 'mk-name', 'data-agent': x.by }, o.agentName(x.by)), ' ', x.say))) : ''; }
  const say = (t) => { notice.textContent = t || ''; notice.hidden = !t; o.grown(); }, grow = () => { line.style.height = 'auto'; line.style.height = line.scrollHeight + 'px'; before.hidden = !!line.value.trim() || !before.childElementCount; o.grown(); };

  /** Whether one of those you chose can look things up and nothing else. */
  const canSearch = () => (team || [agent]).some((a) => plan?.searches.includes(a));

  // ---- what it is about ----
  const look = (body) => (looking = plans(body));
  async function plans(body = {}) {
    const mine = ++turn; try { await o.ready?.(); const got = await o.api('POST', url + '/asked/plan', { about, near: o.near || '', ...(reads && { reads }), ...(team ? { agents: team } : agent && { agent }), ...(against && { against }), ...(web && { web }), ...body }); if (mine !== turn || dead) return; plan = got; about = got.about.novel ? {} : got.about; for (const c of got.could) if (!wide.some((x) => x.kind === c.kind && x.title === c.title)) wide.push(c); say(''); against &&= !!got.about.novel; web &&= canSearch(); draw(); whom(); } catch (e) { if (mine === turn && !dead) say(e.message || 'The novel could not be read.'); }
  }
  const no = (n) => plan.chapters.findIndex((c) => c.n === n) + 1, kindOf = () => (about.name ? 'name' : about.part ? 'words' : about.n ? 'chapter' : about.path ? 'note' : 'novel'), here = () => wide.find((c) => c.kind === kindOf() && (c.kind !== 'name' || c.title === (plan.name || about.name)));
  const unfolded = () => pick === 'more' || INNER.includes(pick), to = (b) => b?.focus({ preventScroll: true });
  function choose(what) { const was = pick; pick = what === 'more' ? (unfolded() ? '' : what) : pick !== what ? what : INNER.includes(what) ? 'more' : ''; draw(); whom(); if (pick) to(pick === 'more' && was === what ? under.querySelector(`[data-pick=${was}]`) : (pick === 'could' ? could : pick === 'more' ? under : picker).querySelector('[aria-checked=true]:not(:disabled), button:not(:disabled)')); }
  const option = (c) => h('button', { type: 'button', role: 'radio', 'aria-checked': String(c === here()), class: 'is-' + c.kind, onclick: () => { turned = true; about = c.about; reads = null; pick = ''; draw(); look().then(() => line.focus({ preventScroll: true })); } }, c.kind === 'words' ? `“${c.title}”` : c.title);
  // One of several with the arrows, as everywhere; in a list you tick, each is a stop of its own.
  const along = (e) => { const d = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key]; if (!d) return; const all = [...e.currentTarget.querySelectorAll('button:not(:disabled)')], i = all.indexOf(document.activeElement); if (i < 0) return; e.preventDefault(); e.stopPropagation(); all[(i + d + all.length) % all.length].focus({ preventScroll: true }); if (e.currentTarget === who && !team && document.activeElement.role === 'radio') document.activeElement.click(); }; who.addEventListener('keydown', along); could.addEventListener('keydown', along); picker.addEventListener('keydown', along);

  // ---- what it begins with, and what belongs to the novel ----
  const tick = (label, on, off, fn) => h('button', { type: 'button', role: 'checkbox', 'aria-checked': String(on), disabled: off, 'data-k': label, onclick: fn }, label);
  function toggle(list, x) { const has = plan.reads[list].includes(x); reads = { ...plan.reads, [list]: has ? plan.reads[list].filter((y) => y !== x) : [...plan.reads[list], x].sort(list === 'chapters' ? (a, b) => a - b : undefined) }; plan.reads = reads; draw(); whom(); }
  async function belongs(what) { try { await o.api('PUT', url + '/belongs', what); reads = null; await look(); if (what.showFirst !== undefined) to(el.querySelector('.thr-first')); } catch (e) { say(e.message); } }
  /** What it begins with besides what the title says already. */
  const besides = () => { if (!plan || against) return ''; const { chapters, notes } = plan.reads, own = name.textContent; return some([...notes.map(base).filter((x) => x !== own), chapters.length === 1 && chapters[0] === plan.about.n && !plan.name ? '' : inChapters(chapters.map(no).sort((a, b) => a - b))].filter(Boolean)); };
  function draw() {
    if (dead || !plan) return; const k = picker.contains(document.activeElement) && document.activeElement.dataset.k, { novel } = plan, c = here(), { chapters, notes } = plan.reads;
    name.textContent = (c?.kind === 'words' ? (!turned && o.called) || 'These words' : plan.name || c?.title) || base(about.path || '') || novel.title; name.setAttribute('aria-expanded', String(pick === 'could')); name.classList.toggle('long', name.textContent.length > 20); could.hidden = pick !== 'could'; could.replaceChildren(...(pick === 'could' ? wide.map(option) : []));
    thread.draw(plan.thread, { name: name.textContent, wide: o.wide() });
    const first = [...notes.map(base), inChapters(chapters.map(no).sort((a, b) => a - b))].filter(Boolean), word = (what, text, label) => h('button', { type: 'button', 'data-pick': what, 'aria-expanded': String(pick === what), 'aria-label': `${label}: ${text}`, title: label, onclick: () => choose(what) }, text);
    const see = against ? '' : h('button', { type: 'button', role: 'switch', class: 'thr-first', 'aria-checked': String(novel.showFirst), onclick: () => belongs({ showFirst: !novel.showFirst }) }, 'Show me first');
    told.replaceChildren(...(plan.about.novel ? [h('button', { type: 'button', role: 'switch', class: 'thr-against', 'aria-checked': String(against), onclick: () => { against = !against; const calls = plan.calls; look().then(() => { if (plan.calls === calls) whom(); told.querySelector('.thr-against')?.focus({ preventScroll: true }); }); line.placeholder = against ? WHOLE : 'What do you want done?'; } }, 'Against itself')] : []), against || !canSearch() ? '' : h('button', { type: 'button', role: 'switch', class: 'thr-web', 'aria-checked': String(web), title: 'You see every question before it goes', onclick: () => { web = !web; look().then(() => { whom(); told.querySelector('.thr-web')?.focus({ preventScroll: true }); }); } }, 'On the web'), novel.showFirst ? see : '', ...(plan.index && o.index ? [h('button', { type: 'button', class: 'thr-index', onclick: () => o.index({ name: plan.name, n: plan.about.n }) }, 'Index')] : [])); told.hidden = !told.childElementCount;
    under.hidden = !unfolded(); under.replaceChildren(...(under.hidden ? [] : [word('reads', against ? 'Reads all of it' : first.length ? some(first) : 'Reads what it needs', 'Begins with'), plan.folders.length ? word('folders', novel.folders.length ? some(novel.folders.map(base)) : 'No notes', 'The notes of this novel') : '', asked().length ? word('models', with_() || 'Which model', 'With which model') : '', novel.showFirst ? '' : see]));
    picker.hidden = !INNER.includes(pick); picker.classList.toggle('is-folders', pick === 'folders');
    picker.replaceChildren(...(pick === 'reads' ? [h('div', { class: 'thr-nums', role: 'group', 'aria-label': 'Chapters' }, plan.chapters.map((x) => { const b = tick(String(no(x.n)), chapters.includes(x.n), !x.open, () => toggle('chapters', x.n)); b.title = x.title; b.setAttribute('aria-label', `${no(x.n)} ${x.title}`); return b; })), ...plan.notes.map((x) => tick(x.title || base(x.path), notes.includes(x.path), !x.open, () => toggle('notes', x.path)))]
      : pick === 'folders' ? plan.folders.map((f) => { const b = tick(f, novel.folders.includes(f), false, () => belongs({ folders: novel.folders.includes(f) ? novel.folders.filter((x) => x !== f) : [...novel.folders, f] })); b.style.paddingInlineStart = 12 * (f.split('/').length - 1) + 'px'; b.lastChild.data = base(f); return b; }) : pick === 'models' ? asked().map(which) : []));
    if (k) [...picker.querySelectorAll('button')].find((b) => b.dataset.k === k)?.focus({ preventScroll: true }); o.grown();
  }

  // ---- with which model: what the program names, or a name you type; its usual one unless you say ----
  const asked = () => team || (agent ? [agent] : []), with_ = () => asked().map((a) => models[a]).filter(Boolean).join(', ');
  function take(a, m) { if (m) models[a] = m; else delete models[a]; o.store.set('models', { ...models }); draw(); whom(); }
  function which(a) {
    if (!NAMES.has(a)) { NAMES.set(a, []); o.api('GET', `/api/agents/${a}/models`).then((r) => { NAMES.set(a, r.models); if (!dead && pick === 'models' && r.models.length) draw(); }, () => NAMES.delete(a)); }
    const l = NAMES.get(a) || [], one = (label, m) => h('button', { type: 'button', role: 'radio', 'data-k': `${a} ${label}`, 'aria-checked': String((models[a] || '') === m), onclick: () => take(a, m) }, label);
    const other = h('input', { type: 'text', spellcheck: 'false', autocomplete: 'off', maxlength: 80, 'aria-label': `Another model of ${o.agentName(a)}`, placeholder: 'Another', value: models[a] && !l.includes(models[a]) ? models[a] : '', onchange: (e) => take(a, e.target.value.trim()) }); other.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); e.stopPropagation(); take(a, other.value.trim()); line.focus({ preventScroll: true }); } });
    return h('div', { class: 'thr-models', role: 'radiogroup', 'data-agent': a, 'aria-label': o.agentName(a) }, one('Usual', ''), l.map((m) => one(m, m)), other);
  }

  // ---- who ----
  async function find() { try { agents = await o.agents(); } catch { agents = []; } if (dead) return; const last = o.store.get('lastAgent', null); agent = agents.includes(agent) ? agent : agents.includes(last) ? last : agents[0] || null; if (!agents.length) say('No agent is installed on this computer.'); if (team) { team = team.filter((a) => agents.includes(a)); if (!team.length) team = null; } else if (!o.after && !addressee(line.value) && o.store.get('askedTogether', false) === true && agents.length) team = [...agents]; if (team && plan) look(); whom(); }
  /** One of them; or together, where they divide it and question one another. Then a name takes one in or leaves it out. */
  const pickWho = (id) => { if (team) { const next = team.includes(id) ? team.filter((x) => x !== id) : agents.filter((x) => x === id || team.includes(x)); if (next.length) { team = next; look(); } } else { agent = id; if (against || web) look(); else draw(); } if (addressee(line.value)) { line.value = withoutHandle(line.value); grow(); } whom(); who.querySelector(`[data-agent=${id}]`).focus({ preventScroll: true }); };
  function joined() { team = team ? null : [...agents]; if (addressee(line.value)) { line.value = withoutHandle(line.value); grow(); } whom(); if (team) look(); who.querySelector('.thr-together').focus({ preventScroll: true }); }
  function whom() {
    if (!agents) return; who.setAttribute('role', team ? 'group' : 'radiogroup'); const calls = (against || web || team) && (!team || plan?.agents?.join() === team.join()) && plan?.calls, said = [besides(), with_()].filter(Boolean).join(', '), on_ = who.contains(document.activeElement) && document.activeElement, at = on_ && (on_.dataset.agent ? `[data-agent=${on_.dataset.agent}]` : '.' + on_.className);
    who.replaceChildren(...(agents || []).map((a) => { const on = team ? team.includes(a) : a === agent; return h('button', { type: 'button', role: team ? 'checkbox' : 'radio', class: 'mk-name', 'data-agent': a, 'aria-checked': String(on), tabindex: team || on ? '0' : '-1', onclick: () => pickWho(a) }, o.agentName(a).replace(/ Code$/, '')); }), h('span', { class: 'thr-last' }, agents?.length ? h('button', { type: 'button', role: 'switch', class: 'thr-together', 'aria-checked': String(!!team), onclick: joined }, 'Together') : '', plan && asked().length ? h('button', { type: 'button', class: 'thr-more', 'data-pick': 'more', 'aria-label': `How it is done: ${said || 'as usual'}`, 'aria-expanded': String(unfolded()), onclick: () => choose('more') }, said || '…') : ''), calls ? h('span', { class: 'thr-calls' }, calls === 1 ? '1 call' : `at most ${calls} calls`) : '');
    if (at) who.querySelector(at)?.focus({ preventScroll: true }); el.dataset.agent = (team ? team[0] : agent) || '';
  }
  asWide(line, grow); line.addEventListener('input', () => { grow(); const named = addressee(line.value); if (named && agents?.includes(named) && (team || named !== agent)) { agent = named; team = null; whom(); } say(named && agents && !agents.includes(named) ? o.agentName(named) + ' is not installed on this computer.' : ''); });
  async function send() {
    const ask = withoutHandle(line.value) || (against ? WHOLE : ''); if (!ask) return line.focus(); if (busy) return; const named = addressee(line.value); if (!agent && !team || !agents) { await find(); if (!agent) return; if (agents.includes(named)) agent = named; } if (named && !agents.includes(named)) return;
    busy = go.disabled = line.readOnly = true; say(''); let wrote = false; const on = () => { wrote = true; }; o.back(); addEventListener('keydown', on, true);      // you write on at once: no letter falls into a line that has gone
    for (let was; was !== looking;) await (was = looking); if (!team) o.store.set('lastAgent', agent); o.store.set('askedTogether', !!team); try { await o.send({ ...(team ? { agents: team } : { agent }), models: Object.fromEntries(asked().filter((a) => models[a]).map((a) => [a, models[a]])), ask, about, ...(against && { against }), ...(web && !against && { web }), ...(reads && { reads }), ...(o.after && { after: o.after.id }) }); unsent = ''; } catch (e) { say(e.message || 'It could not be asked.'); if (!wrote) line.focus({ preventScroll: true }); } removeEventListener('keydown', on, true); busy = go.disabled = line.readOnly = false;
  }
  el.addEventListener('keydown', (e) => {
    if (e.isComposing) return; if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); if (pick) { const was = pick; pick = INNER.includes(was) ? 'more' : ''; draw(); whom(); to(was === 'could' ? name : el.querySelector(`[data-pick=${was}]`)); } else o.close(); } else if (e.target === line && e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); e.stopPropagation(); send(); }
  });
  before.append(...(o.before || []).slice(0, 4).map((r) => h('button', { type: 'button', 'data-agent': r.agent, onclick: () => o.open(r.id) }, r.ask)));
  if (o.words) line.value = o.words; look({ guess: !o.after && !o.words }); find();
  return { el, name: () => name.textContent, about: () => about, plan: () => plan, focus() { if (unsent && !line.value) line.value = unsent; line.focus({ preventScroll: true }); line.setSelectionRange(line.value.length, line.value.length); grow(); }, redraw: draw, get typed() { return !!line.value.trim(); }, destroy() { dead = true; unsent = line.value; el.remove(); }, sent() { line.value = ''; unsent = ''; } };
}
