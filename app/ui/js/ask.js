/* Ask an agent: the question, the answer beside the words it is about, and what you do with it. */
import { A, AGENTS, agentName, api, refresh } from './archive.js';
import { arrangeOnRedraw, arrangeOpen, closeArrange, shouldArrange, startArrange } from './arrange.js';
import { addressee, blockIn, buildCard, cardButton, closeButton, marginPage, settleCard, standCard, takeCardAway, waiting, withoutHandle } from './card.js';
import { h, lead, md } from './dom.js';
import { ensureOverlay, isOverlayLoaded } from './loader.js';
import { agentGloss } from './page.js';
import { toast } from './pieces.js';
import { go, lastText, placeName } from './router.js';
import { state } from './state.js';
import { store } from './store.js';
import { askServer } from './stream.js';

/* The open card, or null: { state: 'asking' | 'answering' | 'answered' | 'contested' | 'error', about, at, mark,
   agent, prompt, reply, gloss, ctrl }. at is where it stands (card.js), mark the words it is about. */
let open = null;

const firstWords = (text, n) => (text ? lead(String(text).replace(/\s+/g, ' ').trim(), n).lead : '');

// ---------- which agents are installed ----------
let known = null; // { at, map: { id: { installed, version } } }
let asking = null;
const knownAgents = () => (known && Date.now() - known.at < 15000 ? known.map : null);
/** Which agents are on this computer. Fails when the server cannot be reached. */
function findAgents() {
  asking = asking || api('GET', '/api/agents').then(data => {
    const list = Array.isArray(data) ? data : data.agents;
    const map = Object.fromEntries(AGENTS.map(id => [id, list.find(x => x.id === id) || { installed: false }]));
    known = { at: Date.now(), map };
    return map;
  }).finally(() => { asking = null; });
  return asking;
}
const installed = map => AGENTS.filter(id => map && map[id].installed === true);
function usualAgent(map) {
  const have = installed(map), last = store.get('lastAgent', null);
  return have.includes(last) ? last : have[0] || null;
}

// ---------- what the question is about ----------
/** The words in el as a range, if they lie in one run of text. */
function rangeOf(el, words) {
  const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  while (words && walk.nextNode()) {
    const at = walk.currentNode.data.indexOf(words);
    if (at < 0) continue;
    const r = document.createRange();
    r.setStart(walk.currentNode, at); r.setEnd(walk.currentNode, at + words.length);
    return r;
  }
  return null;
}
/** The first phrase of a paragraph, to anchor a question to when nothing is selected. */
function openingPhrase(el) {
  const text = el.textContent, stop = text.search(/[.;:!?—–()]/);
  const words = (stop < 0 ? text : text.slice(0, stop + (/[.!?]/.test(text[stop]) ? 1 : 0))).trim().split(/\s+/);
  return (words.length > 16 ? words.slice(0, 12) : words).join(' ').replace(/^[,\s]+|[,\s]+$/g, '');
}
const openTextId = blockId => state.route.arg || lastText(state.route.surface) || (blockId ? blockId.split(/[:#]/)[0] : null);

/** The passage a question is about: { P, range, quote, block, blockId, textId, place }. P is null where
    there is no margin to answer in. */
function passage() {
  const place = state.route.surface, P = marginPage();
  if (!P) return { P: null, range: null, quote: '', block: null, blockId: null, textId: null, place };
  const about = (block, quote, range, textId) => {
    const el = block.closest('[data-block]'), blockId = el ? el.dataset.block : null;
    return { P, range, quote, block: el || block, blockId, textId: textId || openTextId(blockId), place };
  };
  const s = getSelection();
  if (!s.isCollapsed && P.col.contains(s.anchorNode)) {
    const range = s.getRangeAt(0), from = range.startContainer;
    const quote = s.toString().trim(), el = from.nodeType === 1 ? from : from.parentElement;
    if (quote && !el.closest('textarea, input')) return about(el, quote, range);
  }
  // An editor says itself what is selected in it: { el, quote, block, textId }.
  const sel = P.getEditorSelection && P.getEditorSelection();
  if (sel) {
    const el = (sel.el && sel.el.isConnected && sel.el) || blockIn(P.col, sel.block) || P.col.querySelector('.live-editor, [data-block], .text-head') || P.col;
    return { ...about(el, String(sel.quote || '').trim(), null, sel.textId), blockId: sel.block || null };
  }
  // Nothing selected: the paragraph at the top of the window.
  const scroller = P.col.closest('.scroller'), top = scroller ? scroller.getBoundingClientRect().top : 60;
  const blocks = [...P.col.querySelectorAll('[data-block]')], long = blocks.filter(b => b.textContent.trim().length > 20);
  const pool = long.length ? long : blocks, el = pool.find(b => b.getBoundingClientRect().bottom > top + 64) || pool[0];
  if (!el) return about(P.col.querySelector('.text-head') || P.col, '', null);
  const phrase = openingPhrase(el);
  return about(el, phrase, rangeOf(el, phrase));
}

/** Marks the words a card is about, so the eye finds them. Null if they run over more than one element. */
function markWords(range, agent) {
  if (!range) return null;
  const mark = h('span', { class: 'asked', 'data-agent': agent });
  try { range.surroundContents(mark); return mark; } catch (e) { return null; }
}
function unmark(mark) {
  if (!mark || !mark.parentNode) return;
  const parent = mark.parentNode;
  mark.replaceWith(...mark.childNodes);
  parent.normalize();
}

// ---------- closing ----------
export const askOpen = () => !!open || arrangeOpen();

/** Closes the open card, whatever it is doing. What you kept or contested stays in the margin. */
export function closeAsk() {
  closeArrange();
  if (!open) return;
  const o = open; open = null;
  if (o.ctrl) o.ctrl.abort();
  clearTimeout(o.laying);
  takeCardAway(o.at);
  unmark(o.mark);
  settleCard(o.at);
}
/** A place is about to be drawn: its margin goes, and any card in it. */
export function askOnRedraw() {
  arrangeOnRedraw();
  if (!open) return;
  const o = open; open = null;
  if (o.ctrl) o.ctrl.abort();
  clearTimeout(o.laying);
  takeCardAway(o.at);
}

/** Puts a new card where the open one stands. */
function swapCard(o, el, agent) {
  const old = o.el;
  o.el = el;
  if (o.at.dock) { o.at.dock.setAttribute('aria-label', agentName(agent) + ' answer'); o.at.dock.replaceChildren(el); return; }
  old.replaceWith(el);
  o.at.item.el = el; o.at.item.agent = agent;
  if (o.mark) o.mark.dataset.agent = agent;
  settleCard(o.at);
}

// ---------- the question ----------
export function openAsk() {
  const askCssReady = isOverlayLoaded('ask') ? null : ensureOverlay('ask');
  const about = passage();
  closeAsk();
  const mark = markWords(about.range);
  if (mark) getSelection().removeAllRanges();
  document.querySelectorAll('.selbar').forEach(b => { b.hidden = true; });

  let map = knownAgents(), agent = usualAgent(map), failed = false;

  const chooser = h('div', { class: 'ask-agents', role: 'group', 'aria-label': 'Choose an agent' });
  const input = h('input', { type: 'text', class: 'ask-input', 'aria-label': 'Your question', autocomplete: 'off' });
  const send = h('button', { type: 'button', class: 'ask-send', onclick: () => submit() }, 'Ask');
  const notice = h('div', { class: 'ask-notice', role: 'status', 'aria-live': 'polite', hidden: true });
  const el = h('div', { class: 'summon composer' + (about.P ? '' : ' summon-bar') },
    h('div', { class: 'ask-top' },
      h('div', { class: 'label ask-heading' }, about.quote ? 'Ask about “' + firstWords(about.quote, 14) + '”' : 'Ask an agent · ' + placeName(state.route)),
      closeButton(closeAsk)),
    chooser, h('div', { class: 'ask-form-row' }, input, send), notice);

  const o = open = {
    state: 'asking', about, mark, el, agent, prompt: '', reply: '', gloss: '', ctrl: null, laying: 0,
    at: standCard(el, { P: about.P, anchor: mark || about.block, agent, label: 'Ask an agent' }),
  };
  const live = () => open === o && o.state === 'asking';

  function say(text, { wrong = false, retry = false } = {}) {
    notice.hidden = !text;
    notice.className = 'ask-notice' + (wrong ? ' is-err' : '');
    notice.replaceChildren(h('span', null, text || ''), retry ? h('button', { type: 'button', class: 'ask-retry', onclick: load }, 'Retry') : '');
  }
  const addressTo = id => { input.value = '@' + id + ' ' + withoutHandle(input.value).replace(/^@\S*\s*/, ''); };
  const focusEnd = () => { input.focus(); input.setSelectionRange(input.value.length, input.value.length); };
  function choose(id) { agent = id; addressTo(id); say(''); draw(); focusEnd(); }

  function draw() {
    const have = installed(map);
    chooser.replaceChildren(...AGENTS.map(id => {
      const can = have.includes(id), checking = !map && !failed, name = agentName(id);
      return h('button', {
        type: 'button', 'data-agent': id, disabled: !can, 'aria-pressed': can && id === agent ? 'true' : 'false',
        class: 'ask-a mk-name' + (can && id === agent ? ' on' : '') + (checking ? ' is-checking' : can ? '' : ' is-unavailable'),
        title: checking ? 'Checking whether ' + name + ' is installed…' : failed ? 'Could not check whether ' + name + ' is installed.'
          : !can ? name + ' is not installed on this machine.' : name + (map[id].version ? ' (' + map[id].version + ')' : ''),
        onmousedown: e => e.preventDefault(), // the question keeps the focus
        onclick: () => choose(id),
      }, h('span', { class: 'ask-a-name' }, name), map && !can ? h('span', { class: 'ask-unavail' }, 'unavailable') : null);
    }));
    if (agent) el.dataset.agent = agent; else delete el.dataset.agent;
    if (mark && agent) mark.dataset.agent = agent;
    if (o.at.item) o.at.item.agent = agent;
    send.disabled = !have.length;
    input.disabled = failed || (!!map && !have.length);
    input.placeholder = map && !have.length ? 'No agent available' : 'Ask a question…';
    settleCard(o.at);
  }

  async function load() {
    map = null; failed = false; draw(); say('Checking installed agents…');
    try { map = await findAgents(); } catch (e) { failed = true; }
    if (!live()) return;
    if (failed) { agent = null; draw(); say('Offline — could not check agents.', { wrong: true, retry: true }); return; }
    if (!installed(map).includes(agent)) agent = usualAgent(map);
    if (!agent) { draw(); say('No coding agent is installed on this machine.'); return; }
    choose(agent);
  }

  function submit() {
    if (!live() || !map || !agent) return;
    const named = addressee(input.value);
    if (named && !map[named].installed) return say(agentName(named) + ' is not installed on this machine.', { wrong: true });
    const words = withoutHandle(input.value);
    if (!words) { say('Type a question first.', { wrong: true }); input.focus(); return; }
    if (named) agent = named;
    if (!shouldArrange(words, about.place)) return ask(agent, words);
    closeAsk();
    startArrange({ agent, request: words, place: about.place, blockId: about.blockId });
  }

  input.addEventListener('input', () => {
    const named = map && addressee(input.value);
    if (named && !map[named].installed) return say(agentName(named) + ' is not installed on this machine.', { wrong: true });
    say('');
    if (named && named !== agent) { agent = named; draw(); }
  });
  el.addEventListener('keydown', e => {
    if (e.isComposing) return;
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeAsk(); }
    if (e.target !== input) return;
    if (e.key === 'Enter') { e.preventDefault(); submit(); }
    // Tab goes round the installed agents; with one or none it moves on as usual.
    const have = installed(map);
    if (e.key === 'Tab' && !e.shiftKey && have.length > 1) { e.preventDefault(); choose(have[(have.indexOf(agent) + 1) % have.length]); }
  });

  if (askCssReady) {
    el.style.opacity = '0';
    askCssReady.finally(() => { el.style.opacity = ''; if (open === o) settleCard(o.at); });
  }
  if (agent) choose(agent); else { load(); input.focus(); }
}

// ---------- the answer ----------
const setReply = (body, text) => body.replaceChildren(...String(text).split(/\n{2,}/).map(p => p.trim()).filter(Boolean)
  .map(p => h('p', { html: md(p).replace(/\n/g, '<br>') })));
const replyOf = s => [s.response, s.reply, s.text].map(x => (Array.isArray(x) ? x.join('\n\n') : x)).find(x => typeof x === 'string') || '';

function ask(agent, prompt) {
  const o = open, { about } = o;
  store.set('lastAgent', agent);
  Object.assign(o, { state: 'answering', agent, prompt, reply: '', ctrl: new AbortController() });
  const card = buildCard(agent, prompt, 'answering', { onClose: o.at.dock ? closeAsk : null });
  const wait = waiting('waiting for ' + agentName(agent) + '…');
  card.foot.append(wait.el, cardButton('Cancel', closeAsk, 'ans-cancel'));
  swapCard(o, card.el, agent);
  const laySoon = () => { o.laying = o.laying || setTimeout(() => { o.laying = 0; settleCard(o.at); }, 120); };

  const add = text => {
    if (!o.reply) wait.say('streaming…');
    o.reply += text;
    setReply(card.body, o.reply); laySoon();
  };
  const finish = summons => {
    if (!o.reply && summons) { o.reply = replyOf(summons); setReply(card.body, o.reply); }
    if (!o.reply.trim()) return fail('The agent returned an empty reply.');
    o.gloss = (summons && summons.residue && summons.residue.gloss) || firstWords(o.reply, 28);
    answered(o, card);
    const { surface, arg, hash } = state.route;
    store.set('lastAnswer', {
      id: summons ? summons.id : null, agent, prompt, reply: o.reply, gloss: o.gloss, quote: about.quote, target: about.blockId, textId: about.textId, place: about.place,
      hash: about.P ? '#' + surface + '/' + (arg || lastText(surface)) : hash.split('?')[0],
    });
    refresh().catch(e => console.error(e)); // the answer is in the archive now
  };
  const fail = message => {
    o.state = 'error';
    card.status('did not answer');
    card.body.append(h('p', { class: 'live-summon-err' }, String(message)));
    card.foot.replaceChildren(cardButton('Try again', () => ask(agent, prompt)), cardButton('Close (Esc)', closeAsk));
    settleCard(o.at);
  };

  const anchor = about.P ? { textId: about.textId, block: about.blockId, quote: about.quote } : null;
  askServer('/api/summon', { agent, prompt, anchor, place: about.place }, {
    ctrl: o.ctrl, otherwise: 'delta', onFail: fail,
    unfinished: () => (o.reply.trim() ? finish(null) : fail('Connection closed before the agent replied.')),
    onEvent(kind, data) {
      if (kind === 'done') { finish((data && data.summon) || (data && typeof data === 'object' ? data : null)); return true; }
      const text = typeof data === 'string' ? data : data && (data.text || data.delta);
      if (typeof text === 'string' && text) add(text);
    },
  });
}

function answered(o, card) {
  o.state = 'answered';
  card.status('answered');
  card.foot.replaceChildren(...[['K', 'Keep'], ['C', 'Contest'], ['X', 'Dismiss']].map(([k, label]) => {
    const b = cardButton(' ' + label, () => answerVerdict(k));
    b.prepend(h('span', { class: 'k' }, k));
    return b;
  }));
  settleCard(o.at);
}

/** K keeps the open answer, C contests it, X dismisses it. False when no answer is waiting for one. */
export function answerVerdict(k) {
  const o = open;
  if (!o || o.state !== 'answered') return false;
  if (k === 'X') closeAsk();
  if (k === 'C') contest(o);
  if (k === 'K' && o.at.dock) { closeAsk(); toast('Saved in the archive.'); }
  else if (k === 'K') {
    open = null; // it stays in the margin
    swapCard(o, agentGloss(o.agent, { kind: 'kept today', text: o.gloss, fullText: o.reply, foot: 'asked: ' + o.prompt }), o.agent);
    toast('Kept in the margin.');
  }
  return true;
}

function contest(o) {
  const there = o.el.querySelector('.contest input');
  if (there) return there.focus();
  const input = h('input', { type: 'text', class: 'ask-input mk-you', placeholder: 'Your objection — Enter sets it beside the answer', 'aria-label': 'Your objection' });
  const box = h('div', { class: 'contest mk-you' }, h('div', { class: 'label' }, 'your objection'), input);
  input.addEventListener('keydown', e => {
    e.stopPropagation();
    if (e.key === 'Escape') { e.preventDefault(); box.remove(); settleCard(o.at); }
    if (e.key !== 'Enter' || e.isComposing || !input.value.trim()) return;
    e.preventDefault();
    box.replaceChildren(h('div', { class: 'label' }, 'your objection, today · both stand'), h('p', null, input.value.trim()));
    o.state = 'contested';
    o.el.querySelector('.ans-foot').replaceChildren(...(o.at.dock ? [cardButton('Close (Esc)', closeAsk)] : []));
    if (!o.at.dock) open = null; // it stays in the margin
    settleCard(o.at);
  });
  o.el.append(box);
  settleCard(o.at);
  input.focus();
}

// ---------- back to the last answer ----------
/** Opens the last answer again, beside the words it was about if they can be found. */
export async function showLastAnswer() {
  const last = store.get('lastAnswer', null);
  if (!last || !last.agent) return;
  await ensureOverlay('ask');
  const hash = last.hash + (last.target && last.hash.startsWith('#reader') ? '?at=' + last.target : '');
  if (state.route.hash !== hash) go(hash);
  closeAsk();
  for (let i = 0; i < 2 && state.place && state.place.arriving; i++) { // the place or chapter's words are still coming, and the page is drawn again when they are here
    const { route } = state, prev = state.place.arriving;
    await prev;
    if (state.route !== route) return; // you have gone elsewhere
    if (state.place && state.place.arriving === prev) break;
  }
  const saved = (last.id && A.get(last.id)) || {}, reply = replyOf(saved) || last.reply;
  const page = marginPage(), block = page && blockIn(page.col, last.target), P = block ? page : null;
  const about = { P, quote: last.quote, block, blockId: last.target, textId: last.textId, place: last.place };
  const mark = P && markWords(rangeOf(block, last.quote), last.agent);
  const card = buildCard(last.agent, last.prompt, 'answered', { onClose: P ? null : closeAsk });
  setReply(card.body, reply);
  const o = open = {
    state: 'answered', about, mark, el: card.el, agent: last.agent, prompt: last.prompt, reply, gloss: last.gloss || firstWords(reply, 28), ctrl: null, laying: 0,
    at: standCard(card.el, { P, anchor: mark || block, agent: last.agent, label: agentName(last.agent) + ' answer' }),
  };
  answered(o, card);
}
