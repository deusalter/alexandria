// A private reading aid. Never add the result to the editor, its selection or a request to an agent.
import { altKey, keyed } from './commands.js';
import { emit, on } from './bus.js';
import { h } from './dom.js';

const PAUSE = 3200, GAP = 12;

// Remember only the pair. A paragraph can move in its chapter, and a note can grow.
async function digest(text) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(bytes), n => n.toString(16).padStart(2, '0')).join('');
}
async function mark({ ref, text }, other, store) {
  const id = 'aside.' + await digest(JSON.stringify([ref, other])), old = store.get(id, null);
  if (ref.startsWith('note:')) return { id, old, hidden: !!old, next: true };
  // Compare the paragraph by its words, as for books beside the draft. Keep no draft text.
  const words = [...new Set(text.normalize('NFC').toLowerCase().match(/[\p{L}\p{N}]+/gu) || [])].slice(0, 128);
  const bits = await Promise.all(words.map(async w => (await digest(id + w)).slice(0, 12)));
  const saved = Array.isArray(old) ? old : [];
  const hidden = saved.some(row => bits.filter(w => row.includes(w)).length >= .7 * Math.max(bits.length, row.length));
  return { id, old, hidden, next: [...saved, bits] };
}

// The few words nearest the strongest cluster, cut only at word boundaries.
export function shortMatch({ excerpt, terms }) {
  const plain = excerpt.replace(/\s+/g, ' ').trim(), parts = plain.split(' ');
  if (parts.length <= 17) return plain;
  const shared = new Set(terms), hits = parts.map(s => shared.has(s.toLowerCase().normalize('NFD').replace(/[^\p{L}]/gu, '')));
  for (const sentence of plain.split(/(?<=[.!?]) +/)) {
    const words = sentence.split(' ');
    if (words.length <= 17 && words.filter(s => shared.has(s.toLowerCase().normalize('NFD').replace(/[^\p{L}]/gu, ''))).length >= shared.size) return sentence;
  }
  let at = 0, best = -1;
  for (let i = 0; i <= Math.max(0, parts.length - 13); i++) {
    const count = hits.slice(i, i + 13).filter(Boolean).length;
    if (count > best) { at = i; best = count; }
  }
  let end = at + 13;
  while (end > at + 8 && /^(?:the|a|an|of|to|on|in|and|or|with|for)$/i.test(parts[end - 1])) end--;
  return (at ? '… ' : '') + parts.slice(at, end).join(' ') + (end < parts.length ? ' …' : '');
}

// space() gives the margin, the line of the text and everything already beside the page.
// The note lives outside the scrolling text. Only it moves when space becomes scarce.
export function nearbyNote({ api, store, toast }, root, source, space) {
  let timer, pending, current, button, page, frame, before, margin, left = false, reading = false;
  const events = new AbortController(), listen = (el, name, fn, capture = false) => el.addEventListener(name, fn, { capture, signal: events.signal });
  function release() {
    if (page && history.state?.besideNote) history.back();
    page?.remove(); page = null;
  }
  function clear() {
    release();
    clearTimeout(timer);
    pending?.abort(); pending = null;
    button?.remove(); button = current = null;
    margin?.disconnect();
    cancelAnimationFrame(frame); frame = 0;
  }
  function wait() {
    clear();
    if (!left && store.get('type.studio', {}).near !== false) timer = setTimeout(look, PAUSE);
  }
  function place() {
    frame = 0;
    if (!button) return;
    const el = page || button, room = space(current.source);
    const hide = () => { el.hidden = true; };
    if (!room || room.width < 165 || room.top < room.start - 8 || room.top >= room.end) return hide();
    let start = room.start, stop = room.end;
    for (const other of room.taken) {
      if (!other?.isConnected || other.hidden) continue;
      const r = other.getBoundingClientRect();
      if (!r.height) continue;
      if (r.bottom + GAP <= room.top) start = Math.max(start, r.bottom + GAP);
      else if (r.top - GAP > room.top) stop = Math.min(stop, r.top - GAP);
      else return hide();
    }
    if (stop - start < (page ? 120 : 44)) return hide();
    const origin = room.host.getBoundingClientRect();
    Object.assign(el.style, { left: (room.left - origin.left) + 'px', width: Math.min(room.width, 308) + 'px',
      maxHeight: page ? Math.min(stop - start, Math.max(280, stop - room.top)) + 'px' : '' });
    el.hidden = false;
    const top = Math.min(Math.max(start, room.top), stop - el.offsetHeight);
    if (top < start || (!page && top < room.top - 75)) return hide();
    el.style.top = (top - origin.top) + 'px';
  }
  const move = () => { if (button && !frame) frame = requestAnimationFrame(place); };
  async function look() {
    const here = source();
    if (!here?.text?.trim() || !here.ref || document.hidden) return;
    const room = space(here);
    if (!room || room.width < 165) return;
    const ac = pending = new AbortController();
    try {
      const { item } = await api('POST', '/api/connections/nearby-note', { ref: here.ref, text: here.text.slice(0, 32768) }, { signal: ac.signal });
      if (!item || ac.signal.aborted) return;
      const pair = await mark(here, item.ref, store);
      if (ac.signal.aborted || pair.hidden || !room.host.isConnected) return;
      before = document.activeElement;
      current = { item, source: here, ...pair };
      const see = keyed('Alt W', 'Open beside the page'), away = keyed('Alt Shift W', 'Put away');
      button = h('button', { type: 'button', class: 'nearby-note', title: see.title + ' · ' + away.title, 'aria-keyshortcuts': see['aria-keyshortcuts'] + ' ' + away['aria-keyshortcuts'], onclick: open },
        h('span', { class: 'nearby-title' }, item.title), h('span', { class: 'nearby-words' }, shortMatch(item)));
      if (room.watch) {
        margin = new MutationObserver(records => {
          if (records.some(r => !r.target.closest?.('.nearby-note'))) move();
        });
        margin.observe(room.watch, { childList: true, attributes: true, subtree: true });
      }
      room.host.append(button);
      place();
    } catch { /* A missing match leaves a quiet margin. */ }
  }
  async function open() {
    if (page || !current || button.hidden) return;
    const was = current, { item } = was;
    try {
      const { item: note } = await api('POST', '/api/connections/nearby-note', {
        text: was.source.text.slice(0, 32768), ref: was.source.ref, open: item.ref,
      }, { signal: pending.signal });
      if (was !== current || page || button.hidden) return;
      if (!note || note.title !== item.title || note.excerpt !== item.excerpt) return clear();
      const where = note.content.indexOf(item.excerpt);
      if (where < 0) return wait();
      page = h('article', { class: 'nearby-note nearby-open', tabindex: '0', 'aria-label': item.title },
        h('span', { class: 'nearby-title' }, item.title), note.content.slice(0, where).replace(/^---\r?\n[^]*?\r?\n---\r?\n/, ''), h('mark', null, item.excerpt), note.content.slice(where + item.excerpt.length));
      button.hidden = true; button.after(page); place();
      if (page.hidden) return close();
      // Back closes just this reading, preserving the editor and its undo history.
      reading = true;
      history.pushState({ ...history.state, besideNote: true }, '', location.href);
      emit('address');
      page.focus({ preventScroll: true });
      page.scrollTop = Math.max(0, page.querySelector('mark').offsetTop - 50);
    } catch { if (was === current) wait(); }
  }
  function close() {
    const held = page?.contains(document.activeElement) || document.activeElement?.id === 'back' || document.activeElement === document.body;
    release();
    place();
    if (held && button?.isConnected) (before?.isConnected ? before : button).focus({ preventScroll: true });
  }
  function dismiss() {
    const { id, old, next } = current, focus = before;
    store.set(id, next, { immediate: true });
    const held = (page || button).contains(document.activeElement);
    clear();
    if (held && before?.isConnected) before.focus({ preventScroll: true });
    toast('Put away', 9000, { label: 'Step back', run() {
      store.set(id, old, { immediate: true });
      if (left) return;
      if (focus?.isConnected) focus.focus({ preventScroll: true });
      wait();
    } });
  }
  function key(e) {
    if (!current || (page || button).hidden || e.defaultPrevented || e.isComposing) return;
    const inside = (page || button).contains(e.target);
    if (!inside && !root.contains(e.target) && e.target !== document.body) return;
    const shortcut = altKey(e) === 'w';
    if (!shortcut && (e.metaKey || e.ctrlKey || e.altKey)) return;
    let act;
    if ((shortcut && e.shiftKey) || (inside && e.key === 'Delete')) act = dismiss;
    else if (shortcut) act = page ? close : open;
    else if (e.key === 'Escape' && inside) act = page ? close : clear;
    if (act) { e.preventDefault(); e.stopImmediatePropagation(); act(); }
  }
  const changed = on('archive:changed', wait), elsewhere = on('elsewhere', ({ changes }) => {
    if (!changes || changes.some(c => ['note-file', 'note-doc', 'rules', 'asked'].includes(c.kind))) wait();
  });
  listen(window, 'popstate', () => { if (reading && !history.state?.besideNote) { reading = false; if (page) close(); emit('address'); } });
  listen(window, 'keydown', key, true);
  listen(root, 'scroll', move, true);
  listen(window, 'resize', move);
  listen(root, 'input', wait);
  wait();
  return { get reading() { return !!page; }, get visible() { return !!button && !(page || button).hidden; }, wait, move, clear, destroy() { left = true; changed(); elsewhere(); events.abort(); clear(); } };
}
