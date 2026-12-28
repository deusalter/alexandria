import { h } from './set.js';
import { inSight } from './in-sight.js';

function duration(words, rate) {
  const minutes = Math.ceil(words / rate);
  if (minutes < 1) return '';
  if (minutes < 60) return minutes + ' min';
  return Math.floor(minutes / 60) + ' h' + (minutes % 60 ? ' ' + minutes % 60 + ' min' : '');
}

export function readingTime({ ctx, book, flow, root, sight, place, blocked, choosing, aside }) {
  if (ctx.quote || book.work.guide || !ctx.api) return null;
  const id = book.work.id, key = 'reading.left';
  const history = h('a', { class: 'read-year', href: '#your-reading', 'aria-label': 'Your reading' });
  let mode = ctx.store.get(key, 'chapter'), rate, shown, sent, dead, timer, skip, off, sending = Promise.resolve();
  const button = h('button', { class: 'read-time', type: 'button', onclick() {
    const order = ['chapter', 'book', 'page'].filter(k => left(k));
    mode = order[(order.indexOf(mode) + 1) % order.length] || 'chapter';
    ctx.store.set(key, mode);
    draw();
  } });
  function left(which) {
    if (!shown || !rate || shown.kind !== 'read') return '';
    let words = shown.length - shown.from;
    if (which === 'page') words = (shown.to - shown.from) + (shown.also ? shown.also.to - shown.also.from : 0);
    if (which === 'book') {
      const after = book.chapters.slice(book.chapters.findIndex(c => c.id === shown.chapter) + 1);
      for (const c of after) {
        const n = ctx.A.get(c.id)?.words;
        if (!Number.isFinite(n)) return '';
        words += n;
      }
    }
    const time = duration(words, rate);
    return time && time + (which === 'page' ? ' left on this page' : ' left in this ' + which);
  }
  function draw() {
    const text = mode !== 'off' && (left(mode) || left('chapter'));
    if (!text) { button.remove(); history.remove(); return; }
    if (button.textContent !== text) button.textContent = text;
    if (button.parentNode !== place) place.append(button, history);
  }
  function tell(event, view) {
    // In order even across a very short visit to another window. No text, no keystrokes.
    sending = sending.then(() => ctx.api('POST', '/api/reading/clock', { event, view }, { keepalive: true }))
      .then(answer => {
        if (dead) return;
        if (event === 'blur') flow.active?.end?.refreshTime?.();
        if (answer.off || answer.paused) { sent = null; off = answer.off; rate = null; }
        else if (answer.pace) rate = answer.pace;
        draw();
      }).catch(() => { sent = null; });
  }
  let moving = 0;
  function pause(keep) {
    clearTimeout(timer);
    timer = null;
    if (sent) tell('blur');
    sent = null;
    if (keep !== true) shown = null;
    draw();
  }
  function sample(pulse = false) {
    if (dead || off || moving || !flow.active) return;
    if (!document.hasFocus() || document.hidden || root.closest('[inert]') || !root.getClientRects().length || blocked()) return pause();
    if (choosing()) return pause(true);
    const voice = ctx.voice?.now, speaking = voice?.on && voice.text.key === id ? voice : null;
    const part = inSight(flow, sight(), speaking);
    if (!part) return pause();
    const kind = speaking ? 'listen' : aside() ? 'aside' : 'read';
    shown = { book: id, ...part, kind, ...(part.also ? { also: { book: id, ...part.also, kind } } : {}) };
    const sameAlso = (!sent?.also && !shown.also) || (sent?.also?.chapter === shown.also?.chapter && sent?.also?.from === shown.also?.from && sent?.also?.to === shown.also?.to);
    const changed = !sent || sent.from !== shown.from || sent.to !== shown.to || sent.chapter !== shown.chapter || sent.kind !== shown.kind || !sameAlso;
    const endChapter = sent?.also || sent;
    if (!skip && endChapter && endChapter.chapter !== shown.chapter && endChapter.to === endChapter.length && !shown.from && flow.near(endChapter.chapter, 1) === shown.chapter) {
      tell('end');
      sent = null;
    }
    if (changed || pulse || skip) {
      tell(!sent ? 'focus' : skip ? 'jump' : changed ? 'move' : 'pulse', shown);
      skip = false;
      sent = shown;
    }
    draw();
  }
  function moved(jump = false) {
    if (dead) return;
    if (jump === true) skip = true;
    clearTimeout(timer);
    timer = setTimeout(() => { timer = null; sample(); }, flow.type.turned ? 260 : 180);
    draw();
  }
  const wake = () => { off = false; sample(true); };
  const visibility = () => document.hidden ? pause() : wake();
  const events = new AbortController(), options = { signal: events.signal };
  for (const name of ['blur', 'pagehide', 'alexandria:closing']) window.addEventListener(name, pause, options);
  window.addEventListener('focus', wake, options);
  document.addEventListener('visibilitychange', visibility, options);
  for (const name of ['click', 'keyup', 'focusin']) document.addEventListener(name, moved, options);
  const unhear = ctx.voice?.hear(what => { if (what === 'state' || what === 'sentence') moved(); });
  root.addEventListener('scroll', moved, { ...options, capture: true });
  const timerId = setInterval(() => { if (!timer) sample(true); }, 5000);
  moved();
  return {
    moved,
    leaving() {
      // Contents, search, chapter keys and returns may wait for the next chapter.
      // Close the old view now. A pulse cannot restart it while the book is loading.
      moving++;
      pause();
      return () => { moving--; moved(); };
    },
    choice: () => h('button', { type: 'button', class: 'one', 'data-k': 'time', 'aria-pressed': String(mode !== 'off'), onclick(e) {
      mode = mode === 'off' ? 'chapter' : 'off';
      e.currentTarget.setAttribute('aria-pressed', String(mode !== 'off'));
      ctx.store.set(key, mode);
      draw();
    } }, 'Time left'),
    destroy() { dead = true; pause(); clearInterval(timerId); unhear?.(); events.abort(); },
  };
}
