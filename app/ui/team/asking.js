// Asking an agent for work, beside what you point at: the thing with its thread through the draft, your line, who does it, and
// in one line what it begins with, which notes belong to the novel, and whether you want to see the work before it is done.
import { offerSkills, ruleLine } from '../js/project-rules.js';
import { addressee, withoutHandle } from '../js/card.js';
import { h } from '../js/dom.js';
import { drawWho } from '../js/who.js';
import { chosenModel, chosenModelLabel, closeModelPicker, openModelPicker } from '../js/models.js';
import { addressedAgent, agentListNow, ensureAgentList, isAgentSignedOut, pickAgent, signedOutNotice, unresolvedHandleNotice } from '../js/yours.js';
import { quoted } from './back.js';
import { comingBack, NO_AGENT, toAgentsSettings } from '../js/no-agent.js';
import { asksForWork } from './intent.js';
import { makeChoices } from './read-picker.js';
import { makeThread } from './thread.js';

/** Your first words for mending what was seen: you change them, or send them as they are. */
const toMend = (f) => `${f.why.replace(/[.!?]?$/, '.')} Mend it.`;
/** What such a request is about, which work saw it and who did that, and what is read first for it. */
export const mendsOf = (r, f) => { const l = [f.first, f.second].filter(Boolean), side = f.kind === 'reason' && f.second?.n ? f.second : f.first, { before, words, after, at, ...s } = side; return { mends: r.id, words: toMend(f), by: f.by, at: side, about: { ...(s.n ? { n: s.n } : { path: s.path }), part: { before, words, after, at } }, reads: { chapters: [...new Set(l.filter((x) => x.n).map((x) => x.n))].sort((a, b) => a - b), notes: [...new Set(l.filter((x) => x.path).map((x) => x.path))] } }; };
const WHOLE = 'What does not hold together?', unsent = [];                       // words you wrote and did not send, the newest last, until a line has them: { words, ms, of: the work they answer, mends }
const base = (p) => p.slice(p.lastIndexOf('/') + 1).replace(/\.md$/i, ''), some = (l, n = 2) => (l.length > n + 1 ? [...l.slice(0, n), `${l.length - n} more`] : l).join(', ');
/** Numbers as an index has them: 1–3, 7. */
export const ranges = (l) => l.reduce((out, n) => { const r = out.at(-1); if (r && r[1] === n - 1) r[1] = n; else out.push([n, n]); return out; }, []).map(([a, b]) => (b > a + 1 ? `${a}–${b}` : b > a ? `${a}, ${b}` : a)).join(', ');

// o: { api, id, about, near, title, words: the first words of your line, mends: the work they are from, reads, by: who is asked, ready(): what you wrote is in the archive, after: a piece of work it goes on from, agents(), agentName, store, slot, coming, wide(), send(body), open(id), close(), grown(), failed(text): it could not be asked, and the line has gone }
export function makeAsking(o) {
  const url = `/api/manuscripts/${encodeURIComponent(o.id)}`; const wide = []; let plan, against = false, about = o.about, reads = o.reads || null, agent = o.by || o.after?.agent || null, team = o.by ? null : o.after?.agents || null, agents = null, busy = false, pick = '', dead = false, turn = 0, came = false, mends = o.mends, signedOutAgent = null, allowOnce = null;
  const thread = makeThread({ ...o, press() {} }), name = h('button', { type: 'button', class: 'thr-name', 'aria-expanded': 'false', onclick: () => choose('could') }, o.title), could = h('div', { class: 'thr-could', role: 'radiogroup', 'aria-label': 'What it is about', hidden: true });
  const both = !!o.answer && !o.after && !o.mends;
  const what = both ? 'Ask' : o.after && o.by ? 'Ask another' : o.after ? 'Answer' : 'What do you want done?', line = h('textarea', { class: 'thr-ask', rows: 1, 'aria-label': both ? 'Your question or request' : o.after && o.by ? what : o.after ? 'Your answer' : 'What you want done', placeholder: what, maxlength: 4000 }), go = h('button', { type: 'button', class: 'thr-go', onclick: () => send() }, both || o.draft ? 'Work' : 'Ask');
  const answer = h('button', { type: 'button', class: 'thr-go thr-answer', onclick: () => reply() }, 'Answer');
  const wantWork = () => {
    if (!both) return true;
    if (source || o.draft || (plan && against)) return true;
    if (plan === null) return false;
    return asksForWork(withoutHandle(line.value, agents || []));
  };
  function actions() {
    if (!both) return;
    const onlyWork = Boolean(source || (plan && against));
    const workMain = wantWork();
    answer.hidden = onlyWork;
    go.hidden = !plan;
    for (const b of [answer, go]) {
      const main = b === (workMain ? go : answer);
      b.classList.toggle('thr-primary', main);
      if (main) b.setAttribute('aria-keyshortcuts', 'Enter');
      else b.removeAttribute('aria-keyshortcuts');
    }
    if (plan) showMode();
  }
  const submit = () => (both && !answer.hidden && answer.classList.contains('thr-primary') ? reply() : send());
  const who = h('div', { class: 'thr-who', role: 'radiogroup', 'aria-label': 'Who does it', hidden: true }), told = h('div', { class: 'thr-with' }), picker = h('div', { class: 'thr-pick', hidden: true }), notice = h('p', { class: 'thr-notice', role: 'status', hidden: true }), before = h('div', { class: 'thr-before', role: 'group', 'aria-label': 'Asked before' });
  const check = h('button', { type: 'button', class: 'thr-check-notes', hidden: true, onclick: () => send(true) }, 'Check this chapter against my notes');
  const showCheck = () => { check.hidden = !!(line.value.trim() || !agents?.length || team || o.after || !o.about.n || mends || !plan?.notes.some(n => n.open)); };
  // Keep the controls in place when the plan comes back, including keyboard focus.
  let saving, choice, savedShowFirst = null, source = o.draft?.source, askMode = null;
  actions();
  const mode = h('div', { class: 'thr-mode', role: 'radiogroup', 'aria-label': 'Changes to this project', hidden: true },
    ['Change it', 'Show me first'].map((label, i) => h('button', {
      type: 'button', role: 'radio', class: i ? 'thr-first' : 'thr-direct',
      onclick: () => setMode(!!i),
    }, label)));
  function showMode() {
    if (!plan) return;
    const wasHidden = mode.hidden;
    mode.hidden = against || (both && !wantWork());
    const first = choice ?? plan.novel.showFirst;
    for (const b of mode.children) {
      const on = b.classList.contains('thr-first') === first;
      b.setAttribute('aria-checked', String(on));
      b.tabIndex = on ? 0 : -1;
    }
    if (mode.hidden !== wasHidden) o.grown();
  }
  function setMode(first) {
    if ((choice ?? plan.novel.showFirst) === first) return;
    choice = first;
    showMode();
    // Arrow presses can arrive before the previous choice reaches the archive.
    const put = () => o.api('PUT', url + '/belongs', { showFirst: first });
    const pending = (saving || Promise.resolve()).then(put).then(novel => {
      savedShowFirst = novel.showFirst;
      if (plan?.novel) plan.novel.showFirst = novel.showFirst;
      return true;
    }, e => {
      if (pending === saving && !dead) say(e.message);
      return false;
    }).finally(() => {
      if (pending === saving) {
        const hadFocus = mode.contains(document.activeElement);
        saving = null; choice = null; showMode();
        if (hadFocus) mode.querySelector('[aria-checked=true]')?.focus({ preventScroll: true });
      }
    });
    saving = pending;
  }
  mode.addEventListener('keydown', e => {
    if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) return;
    e.preventDefault(); e.stopPropagation();
    const other = mode.querySelector('[aria-checked=false]');
    other.focus({ preventScroll: true });
    other.click();
  });
  const el = h('section', { class: 'thr thr-asking even', role: 'group', 'aria-label': both ? 'Ask' : 'Ask for work' }, h('button', { type: 'button', class: 'thr-close', 'aria-label': 'Close', title: 'Close (Esc)', onclick: () => o.close() }), h('div', { class: 'thr-head' }, name), could, thread.el, h('div', { class: 'thr-form' }, line, ...(both ? [answer, go] : [go])), who, told, mode, check, picker, notice, before);
  offerSkills(line, o.id, o.grown);
  let grownHeight = '', grownBefore = before.hidden;
  const askAnywayInDraft = (id, then = null) => {
    allowOnce = id;
    signedOutAgent = null;
    askMode = null;
    say('');
    if (then) {
      if (!dead) then(id);
      return;
    }
    agent = id;
    team = null;
    actions();
    whom();
    line.focus({ preventScroll: true });
  };
  const say = (t) => {
    notice.replaceChildren(...(t === NO_AGENT
      ? [toAgentsSettings(() => o.close(), agentListNow(), { onAskAnyway: (id) => askAnywayInDraft(id) })]
      : t && typeof t === 'object'
        ? [t]
        : [t || '']));
    notice.hidden = !t;
    o.grown();
  }, grow = (quiet = false) => { line.style.height = 'auto'; const nextHeight = line.scrollHeight + 'px'; line.style.height = nextHeight; const nextBefore = !!line.value.trim() || !before.childElementCount; before.hidden = nextBefore; const changed = nextHeight !== grownHeight || nextBefore !== grownBefore; grownHeight = nextHeight; grownBefore = nextBefore; if (!quiet && changed) o.grown(); }, hint = () => { const t = against ? WHOLE : what; if (line.placeholder !== t) { line.placeholder = t; grow(); } };

  /** What you began and did not send comes back, to an answer only what was meant for it. Words you were offered and left as they were are not yours. */
  function resume() { if (came || line.value) return; came = true; const here = (x) => x.ms === o.id, of = o.after?.id; let i = unsent.findLastIndex((x) => here(x) && x.of === of); if (i < 0 && !of) i = unsent.findLastIndex(here); if (i >= 0) { const [x] = unsent.splice(i, 1); line.value = x.words; mends = x.mends; source = x.source; actions(); } }
  function keep() { const words = line.value; if (words.trim() && (o.draft || words !== o.words) && !unsent.some((x) => x.words === words && x.ms === o.id)) unsent.push({ words, ms: o.id, of: o.after?.id, mends, source }); }

  // ---- what it is about ----
  let planned, finding = null, started = false, startFrame = 0;
  function look(body) { return planned = readPlan(body); }
  function start() {
    if (started || dead) return;
    started = true;
    if (startFrame) { cancelAnimationFrame(startFrame); startFrame = 0; }
    look(begins);
    find();
  }
  const sayLeftOut = (leftOut, then) => {
    let putting = false;
    const btn = h('button', {
      type: 'button',
      class: 'mbt',
      onclick: async () => {
        if (putting) return;
        putting = true;
        try {
          await o.api('POST', `/api/works/${encodeURIComponent(leftOut.workId)}/knows/leave-out`, {
            ref: leftOut.ref,
            kind: leftOut.kind,
            label: leftOut.label || '',
            leaveOut: false,
          });
          if (!dead) { say(''); then(); }
        } catch (err) {
          if (!dead) say(err?.message || 'Could not put this item back.');
        } finally {
          putting = false;
        }
      },
    }, 'Put back');
    notice.replaceChildren(`${leftOut.label || 'This'} is left out for this book. `, btn);
    notice.hidden = false;
    o.grown();
  };
  async function readPlan(body = {}) {
    const mine = ++turn; try { await o.ready?.(); const got = await o.api('POST', url + '/asked/plan', { about, near: o.near || '', ...(reads && { reads }), ...(team ? { agents: team } : against && agent && { agent }), ...(against && { against }), ...(o.after && { after: o.after.id }), ...body }); if (mine !== turn || dead) return; if (savedShowFirst !== null && got.novel) got.novel.showFirst = savedShowFirst; plan = got; about = got.about.novel ? {} : got.about; for (const c of got.could) if (!wide.some((x) => x.kind === c.kind && x.title === c.title)) wide.push(c); if (agents?.length !== 0 && !signedOutAgent) say(''); against &&= !!got.about.novel; hint(); draw(); whom(); } catch (e) { if (mine === turn && !dead) { plan = null; if (both && team) { agent = team[0] || agent; team = null; } whom(); if (e?.data?.leftOut) sayLeftOut(e.data.leftOut, () => look(body)); else say(e.message || 'The novel could not be read.'); } }
  }
  const no = (n) => plan.chapters.findIndex((c) => c.n === n) + 1, kindOf = () => (about.name ? 'name' : about.part ? 'words' : about.n ? 'chapter' : about.path ? 'note' : 'novel'), here = () => wide.find((c) => c.kind === kindOf() && (c.kind !== 'name' || c.title === (plan.name || about.name)));
  function choose(what) { start(); pick = pick === what ? '' : what; if (pick === 'reads') rules = null; draw(); if (pick === 'reads') picker.querySelector('input')?.focus({ preventScroll: true }); else if (pick) (pick === 'could' ? could : picker).querySelector('[aria-checked=true]:not(:disabled), button:not(:disabled)')?.focus({ preventScroll: true }); }
  const option = (c) => h('button', { type: 'button', role: 'radio', 'aria-checked': String(c === here()), class: 'is-' + c.kind, onclick: () => { about = c.about; reads = null; pick = ''; draw(); look().then(() => line.focus({ preventScroll: true })); } }, c.kind === 'words' ? quoted(c.title) : c.title);
  // One of several with the arrows, as everywhere; in a list you tick, each is a stop of its own.
  const along = (e) => { const d = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key]; if (!d) return; const all = [...e.currentTarget.querySelectorAll('button:not(:disabled)')].filter(b => !b.matches('.thr-open:has(+ :enabled)') || b === document.activeElement), i = all.indexOf(document.activeElement); if (i < 0) return; e.preventDefault(); e.stopPropagation(); all[(i + d + all.length) % all.length].focus({ preventScroll: e.currentTarget !== picker }); if (e.currentTarget === who && !team && document.activeElement.role === 'radio') document.activeElement.click(); }; who.addEventListener('keydown', along); could.addEventListener('keydown', along); picker.addEventListener('keydown', along);

  // ---- what it begins with, and what belongs to the novel ----
  const tick = (label, on, off, fn) => h('button', { type: 'button', role: 'checkbox', 'aria-checked': String(on), disabled: off, 'data-k': label, onclick: fn }, label);
  let choices = null;
  const getChoices = () => (choices ||= makeChoices((list, picked, remove) => {
    const next = new Set(plan.reads[list]);
    for (const x of picked) if (remove) next.delete(x); else next.add(x);
    reads = { ...plan.reads, [list]: [...next].sort(list === 'chapters' ? (a, b) => a - b : undefined) };
    plan.reads = reads;
    draw();
  }, o.grown));
  let rules;
  async function belongs(what) { try { rules = null; await o.api('PUT', url + '/belongs', what); reads = null; await look(); } catch (e) { say(e.message); } }
  function draw() {
    if (dead || !plan) return; const k = picker.contains(document.activeElement) && document.activeElement.dataset.k, { novel } = plan, c = here(), { chapters, notes } = plan.reads;
    name.textContent = (c?.kind === 'words' ? quoted(c.title) : plan.name || c?.title) || base(about.path || '') || novel.title; name.setAttribute('aria-expanded', String(pick === 'could')); name.classList.toggle('long', name.textContent.length > 20); could.hidden = pick !== 'could'; could.replaceChildren(...(pick === 'could' ? wide.map(option) : []));
    thread.draw(plan.thread, { name: name.textContent, wide: o.wide() });
    const own = notes.includes(plan.page) ? plan.page : notes[0], rest = notes.filter((p) => p !== own), first = [notes.length > 2 ? `${notes.length.toLocaleString()} notes` : own ? base(own) : '', rest.length === 1 ? base(rest[0]) : '', chapters.length ? `chapter${chapters.length > 1 ? 's' : ''} ${ranges(chapters.map(no).sort((a, b) => a - b))}` : ''].filter(Boolean), word = (what, text, label) => h('button', { type: 'button', 'aria-expanded': String(pick === what), 'aria-label': what === 'reads' ? text : `${label}: ${text}`, title: label, onclick: () => choose(what) }, text);
    told.replaceChildren(word('reads', against ? 'Reads all of it' : first.length ? 'reads ' + first.join(', ') : 'Reads what it needs', 'Begins with'), plan.folders.length && !novel.folders.length ? word('folders', 'No notes', 'The notes of this novel') : '', ...(plan.about.novel ? [h('button', { type: 'button', role: 'switch', class: 'thr-against', 'aria-checked': String(against), onclick: () => { against = !against; const calls = plan.calls; look().then(() => { if (plan.calls === calls) whom(); told.querySelector('.thr-against')?.focus({ preventScroll: true }); }); hint(); } }, 'Against itself')] : []));
    showMode();
    showCheck();
    picker.hidden = !['reads', 'folders'].includes(pick); picker.classList.toggle('is-folders', pick === 'folders');
    const items = pick === 'reads' ? getChoices()(plan, novel.folders.length ? [
      h('button', { type: 'button', class: 'thr-of', title: 'The notes of this novel', onclick: () => choose('folders') }, some(novel.folders.map(base))),
      rules ||= ruleLine({ work: novel.id }),
    ] : [])
      : pick === 'folders' ? plan.folders.map((f) => { const b = tick(f, novel.folders.includes(f), false, () => belongs({ folders: novel.folders.includes(f) ? novel.folders.filter((x) => x !== f) : [...novel.folders, f] })); b.style.paddingInlineStart = 12 * (f.split('/').length - 1) + 'px'; b.lastChild.data = base(f); return b; }) : [];
    // Leave Find and the scrolling list in place while a choice changes.
    if (pick !== 'reads' || items[0] !== picker.firstElementChild) picker.replaceChildren(...items);
    if (k) [...picker.querySelectorAll('button')].find((b) => b.dataset.k === k)?.focus();
    o.grown();
  }

  // ---- who ----
  function find() {
    return finding ||= (async () => {
      try { agents = await o.agents(); } catch { agents = []; }
      if (dead) return;
      const listNow = agentListNow();
      agent = pickAgent(agents, listNow, agent);
      const addr = addressedAgent(line.value, listNow || []);
      if (addr.signedOut && addr.agent !== allowOnce) {
        signedOutAgent = addr.agent;
        say(signedOutNotice(addr.agent, { onLeave: () => o.close(), onAskAnyway: (id) => askAnywayInDraft(id, () => (askMode || submit)()) }));
      } else if (addr.unresolved) {
        signedOutAgent = null;
        say(unresolvedHandleNotice(addr));
      } else {
        signedOutAgent = null;
        if (!agents.length) say(NO_AGENT);
        else if (notice.querySelector('.no-agent-link')) say('');
      }
      if (team) { team = team.filter((a) => agents.includes(a)); if (team.length < 2 || (both && plan === null)) { agent = team[0] || agent; team = null; } }
      else if (!both && !o.draft && !source && !o.after && !addressee(line.value, agents) && o.store.get('askedTogether', false) === true && agents.length > 1) team = [...agents];
      if (team) look(plan ? {} : begins);
      whom();
    })().finally(() => { finding = null; });
  }
  const back = comingBack(() => { if ((agents && !agents.length) || signedOutAgent) find().then(() => { if (!dead && signedOutAgent && !addressedAgent(line.value, agentListNow() || []).signedOut) { signedOutAgent = null; say(''); } }); });
  // Chosen with the mouse, you write on in the line; by keyboard you stay among the names.
  /** One of them; or together, where they divide it and question one another. Then a name takes one in or leaves it out. */
  const pickWho = (id, by) => { closeModelPicker(false); if (team) { const next = team.includes(id) ? team.filter((x) => x !== id) : agents.filter((x) => x === id || team.includes(x)); if (next.length === 1) { agent = next[0]; team = null; } else team = next; look(); } else { agent = id; if (against) look(); } if (addressee(line.value, agents || [])) { line.value = withoutHandle(line.value, agents || []); grow(); } whom(); (by ? line : who.querySelector(`[data-agent=${team ? id : agent}]`)).focus({ preventScroll: true }); };
  function joined(by) { closeModelPicker(false); team = team ? null : [...agents]; if (addressee(line.value, agents || [])) { line.value = withoutHandle(line.value, agents || []); grow(); } whom(); if (team || against) look(plan ? {} : begins); (by ? line : who.querySelector('.thr-together')).focus({ preventScroll: true }); }
  function whom() {
    const calls = (team ? plan?.agents?.join() === team.join() : against && plan?.against && !plan.agents) && plan?.calls, at = who.contains(document.activeElement) && (document.activeElement.dataset.agent || 'together');
    const agentList = agentListNow() || [];
    drawWho(who, {
      agents: agents || [], agent, team, project: !both || plan !== null, name: id => o.agentName(id).replace(/ Code$/, ''),
      modelOf: id => {
        const m = chosenModel(id, 'studio');
        return m && m !== 'auto' ? chosenModelLabel(id, m, agentList) : '';
      },
      pickModel(id, btn) {
        openModelPicker({
          anchor: btn,
          agentId: id,
          place: 'studio',
          agentList,
          onPick: () => { whom(); line.focus({ preventScroll: true }); },
        });
      },
      pick: pickWho, together: joined, calls: calls && (calls === 1 ? '1 call' : `at most ${calls} calls`),
    });
    who.hidden = !agents || (agents.length < 2 && !calls);
    showCheck();
    if (at) who.querySelector(at === 'together' ? '.thr-together' : `[data-agent=${at}]`)?.focus({ preventScroll: true }); el.dataset.agent = (team ? team[0] : agent) || '';
    actions();
  }
  line.addEventListener('input', () => {
    askMode = null;
    if (source && !line.value.trim()) source = null;
    actions(); showCheck(); grow();
    const listNow = agentListNow();
    const addr = listNow ? addressedAgent(line.value, listNow) : { agent: null, signedOut: false, unresolved: false, text: line.value.trim() };
    if (addr.signedOut && addr.agent !== allowOnce) {
      signedOutAgent = addr.agent;
      say(signedOutNotice(addr.agent, { onLeave: () => o.close(), onAskAnyway: (id) => askAnywayInDraft(id, () => submit()) }));
      return;
    }
    if (addr.unresolved) {
      signedOutAgent = null;
      say(unresolvedHandleNotice(addr));
      return;
    }
    signedOutAgent = null;
    if (addr.agent && agents?.includes(addr.agent) && (team || addr.agent !== agent)) { agent = addr.agent; team = null; whom(); }
    say(agents && !agents.length ? NO_AGENT : '');
  });
  async function reply() {
    if (source) return;
    if (!line.value.trim()) return line.focus();
    if (busy || dead) return;
    const wordsBefore = line.value;
    let list = agentListNow();
    if (!list) {
      list = await ensureAgentList();
      if (dead || busy || line.value !== wordsBefore) return;
    }
    const allow = allowOnce;
    const addr = addressedAgent(line.value, list);
    if (addr.signedOut && addr.agent !== allow) {
      signedOutAgent = addr.agent;
      askMode = () => reply();
      say(signedOutNotice(addr.agent, { onLeave: () => o.close(), onAskAnyway: (id) => askAnywayInDraft(id, () => reply()) }));
      return;
    }
    if (addr.unresolved) {
      signedOutAgent = null;
      say(unresolvedHandleNotice(addr));
      return;
    }
    start();
    if (!agent && !allow) await find();
    const chosenAgent = addr.agent || agent || allow || team?.[0] || agents?.[0];
    if (dead || !chosenAgent || busy) return;
    const wasAllow = allow && chosenAgent === allow;
    allowOnce = null;
    const words = line.value;
    o.store.set('askedTogether', false);
    line.value = '';
    o.answer({ words, agent: chosenAgent, about, reads, ...(wasAllow ? { allowOnce: chosenAgent } : {}) });
  }
  async function send(checkNotes = false) {
    // Enter while Studio saves the chapter still means Work. Never switch the request
    // to Answer when the plan fails, or send words edited while we were waiting.
    const preWords = line.value;
    let preList = agentListNow();
    if (!checkNotes && !preList && /^\s*@[a-zA-Z]+/.test(preWords)) {
      preList = await ensureAgentList();
      if (dead || busy || line.value !== preWords) return;
    }
    const preAddr = !checkNotes ? addressedAgent(line.value, preList) : { agent: null, signedOut: false, unresolved: false, text: '' };
    if (preAddr.signedOut && preAddr.agent !== allowOnce) {
      signedOutAgent = preAddr.agent;
      askMode = () => send(checkNotes);
      say(signedOutNotice(preAddr.agent, { onLeave: () => o.close(), onAskAnyway: (id) => askAnywayInDraft(id, () => send(checkNotes)) }));
      return;
    }
    if (preAddr.unresolved) {
      signedOutAgent = null;
      say(unresolvedHandleNotice(preAddr));
      return;
    }
    start();
    if ((both || source) && plan === undefined) {
      const words = line.value;
      while (!dead && plan === undefined) await planned;
      if (dead || words !== line.value) return;
    }
    if (dead || busy || ((both || source) && !plan)) return;
    if (!checkNotes && line.value.trim().length > line.maxLength) {
      say(`Shorten your request to ${line.maxLength} characters.`);
      return line.focus();
    }
    while (saving) if (!await saving || dead) return;
    if (!agent && !team && !allowOnce || !agents) { await find(); if (dead || busy || (!agent && !allowOnce)) return; }
    let list = agentListNow();
    if (!checkNotes && !list) {
      const w = line.value;
      list = await ensureAgentList();
      if (dead || busy || line.value !== w) return;
    }
    const allow = allowOnce;
    const addr = !checkNotes ? addressedAgent(line.value, list) : { agent: null, signedOut: false, unresolved: false, text: '' };
    if (addr.signedOut && addr.agent !== allow) {
      signedOutAgent = addr.agent;
      askMode = () => send(checkNotes);
      say(signedOutNotice(addr.agent, { onLeave: () => o.close(), onAskAnyway: (id) => askAnywayInDraft(id, () => send(checkNotes)) }));
      return;
    }
    if (addr.unresolved) {
      signedOutAgent = null;
      say(unresolvedHandleNotice(addr));
      return;
    }
    const chosenAgent = addr.agent || agent || allow;
    if (addr.agent && (agents?.includes(addr.agent) || addr.agent === allow)) { agent = addr.agent; team = null; }
    const ask = checkNotes ? 'Does this chapter contradict my notes?' : addr.text || (against ? WHOLE : ''); if (!ask) return line.focus(); if (busy) return;
    allowOnce = null;
    busy = go.disabled = line.readOnly = true; say(''); let wrote = false; const on = () => { wrote = true; }; o.back(); addEventListener('keydown', on, true);      // you write on at once: no letter falls into a line that has gone
    if (!team && chosenAgent && !isAgentSignedOut(chosenAgent, list)) o.store.set('lastAgent', chosenAgent); o.store.set('askedTogether', !!team);
    const rawChosen = !team && chosenAgent ? chosenModel(chosenAgent, 'studio') : '';
    const chosen = rawChosen && rawChosen !== 'auto' ? rawChosen : '';
    try { await o.send({ ...(team ? { agents: team } : { agent: chosenAgent, ...(chosen ? { model: chosen } : {}) }), ask, ...(source && !checkNotes && { source }), ...(checkNotes ? { checkNotes, about: { n: o.about.n } } : { about }), ...(!checkNotes && against && { against }), ...(reads && { reads }), ...(o.after && { after: o.after.id }), ...(mends && { mends }) }); } catch (e) { if (dead) { keep(); o.failed(e.message || 'It could not be asked.'); } else if (e?.data?.leftOut) { sayLeftOut(e.data.leftOut, () => { look(); send(checkNotes); }); } else { say(e.message || 'It could not be asked.'); if (!wrote) line.focus({ preventScroll: true }); } } removeEventListener('keydown', on, true); busy = go.disabled = line.readOnly = false;
    if (!dead && agents) agent = pickAgent(agents, agentListNow());
  }
  el.addEventListener('keydown', (e) => {
    if (e.isComposing) return; if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); if (pick) { const was = pick; pick = ''; draw(); (was === 'could' ? name : told.querySelector('button'))?.focus({ preventScroll: true }); } else o.close(); } else if (e.target === line && e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); e.stopPropagation(); submit(); }
  });
  /** What you asked before and does not stand here. */
  function earlier(l, quiet = false) { before.replaceChildren(...l.slice(0, 4).map((r) => h('button', { type: 'button', 'data-agent': r.agent, onclick: () => o.open(r.id) }, r.ask))); before.hidden = !!line.value.trim() || !l.length; grownBefore = before.hidden; if (!quiet) o.grown(); }
  if (o.words) { line.value = o.words; actions(); } const begins = { guess: !o.after && !o.words };
  // Show the leaf first; fill in plan, sources, choices and agents after the first paint.
  startFrame = requestAnimationFrame(() => {
    startFrame = requestAnimationFrame(() => { startFrame = 0; start(); });
  });
  return { el, earlier, name: () => name.textContent, about: () => about, plan: () => plan, focus() { resume(); line.focus({ preventScroll: true }); line.setSelectionRange(line.value.length, line.value.length); grow(!line.value); }, redraw: draw, get typed() { return !!line.value.trim(); }, get busy() { return busy; }, destroy() { dead = true; if (startFrame) { cancelAnimationFrame(startFrame); startFrame = 0; } closeModelPicker(false); back(); if (!busy) keep(); el.remove(); }, sent() { line.value = ''; } };
}
