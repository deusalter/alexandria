/* The card an agent's reply comes in: in the left margin beside the words it was asked about,
   or floating at the foot of a place that has no margin. */
import { AGENTS, agentName } from './archive.js';
import { keyed } from './commands.js';
import { h, twin } from './dom.js';
import { layoutMargins } from './page.js';
import { state } from './state.js';

// ---------- @handles ----------
const HANDLE = /^\s*@([a-zA-Z]+)\s*/;
/** The agent a line is addressed to ("@cl what is this" is Claude), among those allowed, or null. */
export function addressee(line, allowed = AGENTS) {
  const m = HANDLE.exec(line), name = m && m[1].toLowerCase(), pool = Array.isArray(allowed) ? allowed : AGENTS;
  return (m && pool.find(id => id === name || (name.length >= 2 && id.startsWith(name)))) || null;
}
/** The line without the handle at its start. A name that is no allowed agent's stays: it is part of the words. */
export const withoutHandle = (line, allowed = AGENTS) => (addressee(line, allowed) ? line.replace(HANDLE, '') : line).trim();

// ---------- where it stands ----------
/** The open page, if it has a left margin to stand something in. */
export function marginPage() {
  const P = state.page;
  return P && P.col.isConnected && P.left.isConnected ? P : null;
}
export const blockIn = (root, id) => (id && [...root.querySelectorAll('[data-block]')].find(b => b.dataset.block === id)) || null;

/** Stands el in the page's margin beside anchor, or in a floating dock when there is no page. Returns the
    place it took: { P, item, dock }. */
export function standCard(el, { P, anchor, agent, label, role = 'dialog', dockClass = '' }) {
  if (P) {
    const item = { el, anchor, agent };
    P.left.append(el); P.items.left.push(item);
    return { P, item, dock: null };
  }
  const dock = h('div', { class: 'live-summon-dock ' + dockClass, role, 'aria-live': role === 'status' ? 'polite' : null, 'aria-label': label }, el);
  document.body.append(dock);
  return { P: null, item: null, dock };
}
/** What the card leaves in the margin folds like the rest when there is much, and opens again by hand and by keyboard. */
export function unfolds({ P, item }) {
  const { el } = item;
  item.open = false;
  item.rise = undefined;
  const unfold = e => {
    if (item.el !== el || !el.classList.contains('folded') || (e.key && (e.target !== el || !['Enter', ' '].includes(e.key)))) return;
    item.open = true;
    e.stopPropagation(); if (e.key) e.preventDefault();
    layoutMargins(P);
  };
  el.addEventListener('click', unfold); el.addEventListener('keydown', unfold);
}
export function takeCardAway({ P, item, dock }) {
  if (dock) dock.remove();
  if (!item) return;
  item.el?.remove();
  const at = P.items.left.indexOf(item);
  if (at >= 0) P.items.left.splice(at, 1);
}
// ---------- the keyboard ----------
/** Where the keyboard is, to be given back once what now opens has closed. A button pressed with the pointer is not
    a place to be: Space would press it again. */
export function cameFrom() {
  const at = document.activeElement;
  return at && at !== document.body && at.id !== 'main' && !at.closest?.('#finder') && (!at.matches('button, a') || at.matches(':focus-visible')) ? at : null;
}
/** Puts the keyboard back there, or on the page you read or write on. Only if closing left it nowhere. */
export function giveBack(from) {
  const lost = () => !document.activeElement || document.activeElement === document.body;
  if (!lost()) return;
  const was = twin(from), page = was?.checkVisibility() ? was : state.place?.focus?.();
  if (page && (page === was || !page.matches('button, a'))) page.focus({ preventScroll: true });
  if (lost()) document.getElementById('main').focus({ preventScroll: true });
}

/** Lays the margin out again, if the card stands in one that is still on screen. */
export const settleCard = ({ P }) => { if (P && P.col.isConnected) layoutMargins(P); };

// ---------- the card itself ----------
export const closeButton = onclick => h('button', { type: 'button', class: 'ask-close ans-close', 'aria-label': 'Close', ...keyed('Esc', 'Close'), onclick }, '×');
export const cardButton = (label, onclick, cls = '') => h('button', { type: 'button', class: ('vb ' + cls).trim(), onclick }, label);

/** { el, body, foot, status(text) }: the agent's name, what you asked, a body and a foot for buttons. */
export function buildCard(agent, asked, status, { onClose, cls = '' } = {}) {
  const says = h('span', { class: 'ans-status' }, ' · ' + status);
  const body = h('div', { class: 'ans-body' }), foot = h('div', { class: 'ans-foot label' });
  const el = h('div', { class: ('summon answer mk-agent mk-inferred ' + cls).trim(), 'data-agent': agent },
    h('div', { class: 'who label' },
      h('span', { class: 'ans-who-text' }, h('b', { class: 'mk-name' }, agentName(agent)), says),
      onClose ? closeButton(onClose) : null),
    h('div', { class: 'asked-q mk-you' }, h('span', { class: 'label' }, 'asked '), asked),
    body, foot);
  return { el, body, foot, status: text => { says.textContent = ' · ' + text; } };
}
/** The line that shows an agent is at work. Returns { el, say(text) }. */
export function waiting(text) {
  const words = h('span', { class: 'arr-status-msg' }, text);
  return { el: h('span', { class: 'ans-wait' }, h('span', { class: 'ans-pulse', 'aria-hidden': 'true' }), words), say: t => { words.textContent = t; } };
}
