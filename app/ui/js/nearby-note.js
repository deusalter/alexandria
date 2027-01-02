// A private reading aid. Never add the result to the editor, its selection or a request to an agent.
import { altKey, keyed } from './commands.js';
import { emit, on } from './bus.js';
import { dotted, fold, SIGNS } from './match.js';
import { h } from './dom.js';
import { pushBeside, releaseBeside } from './router.js';

const PAUSE = 3200, GAP = 12;
const WIKI_TEXT = /!?\[\[(?:[^\[\]\n|]*\|)?([^\[\]\n|]+)\]\]/g;
const plainWiki = (text) => String(text || '').replace(WIKI_TEXT, (_, label) => label.slice(label.split('#')[0].lastIndexOf('/') + 1).replace(/#\^[\w-]+$/, ''));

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

// Work in offsets into the original text. The search excerpt can start or end mid-sentence.
const sentences = new Intl.Segmenter(undefined, { granularity: 'sentence' });
const termOf = word => dotted(fold(word.normalize('NFC')).replace(SIGNS, ''));
function closest(parts, terms) {
  const shared = new Set(terms.map(termOf));
  let best, score = -1;
  for (const { segment, index } of parts) {
    const hits = new Set();
    for (const [word] of segment.matchAll(/[\p{L}\p{M}]+/gu)) {
      const term = termOf(word);
      if (shared.has(term)) hits.add(term);
    }
    if (hits.size > score) {
      best = { from: index + segment.length - segment.trimStart().length };
      score = hits.size;
    }
  }
  return best;
}

function* paragraphs(text) {
  const start = /^---\n(?:[^\n]*\n)*?(?:---|\.\.\.)[ \t]*(?:\n|$)/.exec(text)?.[0].length || 0;
  for (const m of text.slice(start).matchAll(/[^\r\n]+/g)) {
    if (m[0].trim()) yield { segment: m[0], index: start + m.index };
  }
}

function followed({ excerpt, terms }, text = excerpt, offset = 0) {
  const part = closest(sentences.segment(excerpt), terms);
  const at = offset + part.from;
  const start = Math.max(text.lastIndexOf('\n', at), text.lastIndexOf('\r', at)) + 1;
  const end = text.slice(at).search(/[\r\n]/);
  const line = text.slice(start, end < 0 ? undefined : at + end);
  const { segment, index } = sentences.segment(line).containing(at - start);
  return { from: start + index + segment.length - segment.trimStart().length, to: start + index + segment.trimEnd().length };
}

// The few words nearest the strongest cluster, cut only at word boundaries.
export function shortMatch({ excerpt, terms }) {
  const { from, to } = followed({ excerpt, terms });
  const plain = plainWiki(excerpt.slice(from, to)).replace(/\s+/g, ' ').trim(), parts = plain.split(' ');
  if (parts.length <= 17) return plain;
  const shared = new Set(terms.map(termOf)), hits = parts.map(s => shared.has(termOf(s.replace(/[^\p{L}\p{M}]/gu, ''))));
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
    if (page) { reading = false; releaseBeside(); }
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
    const origin = room.host.getBoundingClientRect();
    Object.assign(el.style, { left: (room.left - origin.left) + 'px', width: Math.min(room.width, 308) + 'px' });
    el.hidden = false;
    const needed = page ? 120 : el.offsetHeight;
    // Leave existing lines in place. Try just below them, or just above if the foot of the page is full.
    const occupied = [...room.taken].filter(other => other?.isConnected && !other.hidden)
      .map(other => other.getBoundingClientRect()).filter(r => r.height).sort((a, b) => a.top - b.top);
    const reach = Math.max(150, (room.end - room.start) / 3);
    let start = room.start, best;
    for (const r of [...occupied, { top: room.end + GAP, bottom: room.end }]) {
      const stop = Math.min(room.end, r.top - GAP);
      if (stop - start >= needed) {
        const top = Math.max(start, Math.min(room.top, stop - needed));
        if (Math.abs(top - room.top) <= reach) best = { top, start, stop };
        if (top >= room.top) break;
      }
      start = Math.max(start, r.bottom + GAP);
      if (start >= room.end) break;
    }
    if (!best) return hide();
    const { top, stop } = best;
    if (page) el.style.maxHeight = Math.min(stop - best.start, Math.max(280, stop - top)) + 'px';
    el.style.top = (Math.min(top, stop - el.offsetHeight) - origin.top) + 'px';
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
      const paragraph = here.ref.startsWith('note:') ? closest(paragraphs(here.text.slice(0, 32768)), item.terms)?.from : null;
      if (paragraph === undefined) return;
      current = { item, source: { ...here, paragraph }, ...pair };
      const see = keyed('Alt W', 'Open beside the page'), away = keyed('Alt Shift W', 'Put away');
      button = h('button', { type: 'button', class: 'nearby-note', title: see.title + ' · ' + away.title, 'aria-keyshortcuts': see['aria-keyshortcuts'] + ' ' + away['aria-keyshortcuts'], onclick: open },
        h('span', { class: 'nearby-title' }, item.title), h('span', { class: 'nearby-words' }, shortMatch(item)));
      if (room.watch) {
        margin = new MutationObserver(records => {
          if (records.some(r => !r.target.closest?.('.nearby-note, svg'))) move();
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
      const { from, to } = followed(item, note.content, where);
      page = h('article', { class: 'nearby-note nearby-open', tabindex: '0', 'aria-label': item.title },
        h('span', { class: 'nearby-title' }, item.title), plainWiki(note.content.slice(0, from).replace(/^---\r?\n[^]*?\r?\n---\r?\n/, '')), h('mark', null, plainWiki(note.content.slice(from, to))), plainWiki(note.content.slice(to)));
      button.hidden = true; button.after(page); place();
      if (page.hidden) return close();
      // Back closes just this reading, preserving the editor, its undo history, and Forward entries ahead.
      reading = true;
      pushBeside();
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
