import { h } from './set.js';
import { inSight } from './in-sight.js';
import { lastView } from './last-view.js';
import { endsWith } from '../js/how-far.js';

const IDLE_FLOOR = 120_000, IDLE_CEIL = 1200_000;

/** Milliseconds without a sign before pulses pause. Scales with words in view at the reader's own pace, never under two minutes. */
export function idleLimit(words, rate, kind = 'read') {
  if (kind === 'listen') return Infinity;
  const n = Math.max(0, Number(words) || 0);
  const wpm = Math.max(50, Number.isFinite(rate) && rate > 0 ? rate : 150);
  const scaled = (n / wpm) * 60_000 * 1.5;
  return Math.min(IDLE_CEIL, Math.max(IDLE_FLOOR, Math.round(scaled)));
}

function duration(words, rate) {
  const minutes = Math.ceil(words / rate);
  if (minutes < 1) return '';
  if (minutes < 60) return minutes + ' min';
  return Math.floor(minutes / 60) + ' h' + (minutes % 60 ? ' ' + minutes % 60 + ' min' : '');
}

export function readingTime({ ctx, book, flow, root, sight, place, blocked, choosing, aside, onDraw }) {
  if (ctx.quote || book.work.guide || !ctx.api) return null;
  const id = book.work.id, key = 'reading.left';
  const end = book.chapters[endsWith(book.chapters)]?.id;
  const last = lastView(end, () => sample(), () => ctx.readThrough?.(book.work));
  const history = h('a', { class: 'read-year', href: '#your-reading', 'aria-label': 'Your reading' });
  let mode = ctx.store.get(key, 'chapter'), rate, shown, sent, dead, timer, skip, off, idle = false, lastSign = Date.now(), sending = Promise.resolve();
  const button = h('button', { class: 'read-time', type: 'button', onclick() {
    const order = ['chapter', 'book', 'page'].filter(k => left(k));
    mode = order[(order.indexOf(mode) + 1) % order.length] || 'chapter';
    ctx.store.set(key, mode);
    draw();
  } });
  function left(which) {
    if (!shown || !rate || shown.kind !== 'read' || book.chapter?.(shown.chapter)?.range) return '';
    let words = shown.length - shown.from;
    if (which === 'page') words = shown.to - shown.from;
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
    if (!text) { if (button.parentNode) { button.remove(); history.remove(); onDraw?.(); } return; }
    if (button.textContent === text && button.parentNode === place) return;
    if (button.textContent !== text) button.textContent = text;
    if (button.parentNode !== place) place.append(button, history);
    onDraw?.();
  }
  function tell(event, view, idleSeconds) {
    // In order even across a very short visit to another window. No text, no keystrokes.
    const body = idleSeconds > 0 ? { event, view, idle: idleSeconds } : { event, view };
    sending = sending.then(() => ctx.api('POST', '/api/reading/clock', body, { keepalive: true }))
      .then(answer => {
        if (dead) return;
        if (event === 'blur') flow.active?.end?.refreshTime?.();
        if (answer.off || answer.paused) { sent = null; off = answer.off; rate = null; }
        else if (answer.pace) rate = answer.pace;
        draw();
      }).catch(() => { sent = null; });
  }
  let moving = 0;
  function pause(keep, idleSeconds = 0) {
    last.reset();
    clearTimeout(timer);
    timer = null;
    if (sent) tell('blur', undefined, idleSeconds);
    sent = null;
    if (keep !== true) shown = null;
    draw();
  }
  function noteSign(schedule = false) {
    lastSign = Date.now();
    if (idle) {
      idle = false;
      moved();
    } else if (schedule) {
      moved();
    }
  }
  function sample(pulse = false) {
    if (dead || moving || !flow.active) return;
    if (off && flow.active.id !== end) return last.reset();
    if (!document.hasFocus() || document.hidden || root.closest('[inert]') || !root.getClientRects().length || blocked()) return pause();
    if (choosing()) return pause(true);
    const voice = ctx.voice?.now, speaking = voice?.on && voice.text.key === id ? voice : null;
    if (speaking) {
      lastSign = Date.now();
      idle = false;
    } else if (pulse && idle) {
      return;
    }
    const part = inSight(flow, sight(), speaking);
    if (!part) return pause();
    const next = { book: id, ...part, kind: speaking ? 'listen' : aside() ? 'aside' : 'read' };
    if (root.querySelector('.at-leaf:not([hidden])')) last.reset(); else last.see(next, rate);
    if (off) return; // The place in a book is local even with reading history turned off.
    const viewChanged = !shown || shown.from !== next.from || shown.to !== next.to || shown.chapter !== next.chapter || shown.kind !== next.kind;
    if (viewChanged || skip) {
      lastSign = Date.now();
      idle = false;
    } else if (idle) {
      return;
    }
    const changed = !sent || sent.from !== next.from || sent.to !== next.to || sent.chapter !== next.chapter || sent.kind !== next.kind;
    if (pulse && !changed && !skip && !speaking) {
      const away = Date.now() - lastSign;
      if (away >= idleLimit(next.to - next.from, rate, next.kind)) {
        idle = true;
        return pause(true, Math.round(away / 1000));
      }
    }
    shown = next;
    if (!skip && sent && sent.chapter !== shown.chapter && sent.to === sent.length && !shown.from && flow.near(sent.chapter, 1) === shown.chapter) {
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
    if (jump === true) {
      last.reset();
      lastSign = Date.now();
      idle = false;
      skip = true;
    }
    clearTimeout(timer);
    timer = setTimeout(() => { timer = null; sample(); }, flow.type.turned ? 260 : 180);
    draw();
  }
  const wake = () => { off = false; idle = false; lastSign = Date.now(); sample(true); };
  const visibility = () => document.hidden ? pause() : wake();
  const events = new AbortController(), options = { signal: events.signal };
  for (const name of ['blur', 'pagehide', 'alexandria:closing']) window.addEventListener(name, () => pause(), options);
  window.addEventListener('focus', wake, options);
  document.addEventListener('visibilitychange', visibility, options);
  for (const name of ['click', 'keyup', 'focusin']) document.addEventListener(name, () => noteSign(true), options);
  for (const name of ['keydown', 'pointerdown', 'pointermove', 'wheel']) document.addEventListener(name, () => noteSign(false), { ...options, passive: true });
  const unhear = ctx.voice?.hear(what => { if (what === 'state' || what === 'sentence') noteSign(true); });
  root.addEventListener('scroll', () => noteSign(true), { ...options, capture: true });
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
