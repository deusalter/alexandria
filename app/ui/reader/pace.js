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
  if (!Number.isFinite(words) || !Number.isFinite(rate) || words <= 0 || rate <= 0) return '';
  const minutes = Math.ceil(words / rate);
  if (!Number.isFinite(minutes) || minutes < 1) return '';
  if (minutes < 60) return minutes + ' min';
  return Math.floor(minutes / 60) + ' h' + (minutes % 60 ? ' ' + minutes % 60 + ' min' : '');
}

const SVG_NS = 'http://www.w3.org/2000/svg';
function svgEl(tag, attrs) {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  return el;
}

export function readingTime({ ctx, book, flow, root, sight, place, tail = place, blocked, choosing, aside, onDraw }) {
  if (ctx.quote || ctx.trial || book.work.guide || !ctx.api) return null;
  const id = book.work.id, key = 'reading.left';
  const door = h('span', { class: 'read-door' });
  const history = h('a', { class: 'read-year', href: '#your-reading', 'aria-label': 'Your reading', title: 'Your reading' });
  const historyLabel = h('span', { class: 'read-year-label' }, 'Your reading');
  const mountHistory = () => {
    // Append leaf nodes top-down into the live DOM so Blink never takes the subtree-insertion :has() invalidation path across ancestors.
    history.replaceChildren();
    door.append(history);
    const mark = svgEl('svg', { class: 'read-year-mark', viewBox: '0 0 12 16', 'aria-hidden': 'true' });
    history.append(mark);
    mark.append(svgEl('path', { d: 'M6 1.2C7.8 4.4 10.2 6.8 10.2 9.9C10.2 12.2 8.35 13.8 6 13.8C3.65 13.8 1.8 12.2 1.8 9.9C1.8 6.8 4.2 4.4 6 1.2Z', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.25', 'stroke-linejoin': 'round' }));
    mark.append(svgEl('path', { d: 'M6 6.8C6.95 8.5 7.7 9.6 7.7 10.8C7.7 11.75 6.95 12.4 6 12.4C5.05 12.4 4.3 11.75 4.3 10.8C4.3 9.6 5.05 8.5 6 6.8Z', fill: 'currentColor', opacity: '0.55' }));
    mark.append(svgEl('line', { x1: '6', y1: '13.8', x2: '6', y2: '15.3', stroke: 'currentColor', 'stroke-width': '1.15', 'stroke-linecap': 'round' }));
    history.append(historyLabel);
  };
  let mode = ctx.store.get(key, 'chapter'), rate, hasAny = false, shown, sent, dead, suspended = false, timer, skip, off = false, answered = false, idle = false, lastSign = Date.now(), sending = Promise.resolve();
  const end = book.chapters[endsWith(book.chapters)]?.id;
  const last = lastView(end, () => sample(), () => ctx.readThrough?.(book.work));
  const button = h('button', { class: 'read-time', type: 'button', onclick() {
    const order = ['chapter', 'book', 'page'].filter(k => left(k));
    const cur = left(mode) ? mode : order[0];
    mode = order[(order.indexOf(cur) + 1) % order.length] || 'chapter';
    ctx.store.set(key, mode);
    draw({ cycling: true });
  } });
  function left(which) {
    if (!shown || !rate || shown.kind !== 'read') return '';
    const hasFound = Boolean(book.headings?.length);
    if (which === 'chapter' && !hasFound && book.chapter?.(shown.chapter)?.range) return '';
    let words = shown.length - shown.from;
    if (which === 'chapter' && hasFound) {
      let beforeChapter = 0;
      for (const c of book.chapters) {
        if (c.id === shown.chapter) break;
        const n = ctx.A.get(c.id)?.words;
        if (!Number.isFinite(n)) return '';
        beforeChapter += n;
      }
      const curWord = beforeChapter + (shown.from || 0);
      const curPlace = flow.place?.();
      let hi = curPlace ? book.headingIndexAt(curPlace) : -1;
      if (hi < 0) {
        for (let i = 0; i < book.headings.length; i++) {
          if (book.headings[i].wordOffset <= curWord) hi = i;
          else break;
        }
      }
      if (hi < 0) return '';
      const hd = book.headings[hi];
      const nextHd = hi + 1 < book.headings.length ? book.headings[hi + 1] : null;
      if (hd.trailingText) {
        // A trailing named text stands as its own whole chapter: remaining words come directly from the active chapter.
        words = Math.max(0, shown.length - shown.from);
      } else if (nextHd?.trailingText) {
        // The last found chapter ends where the first trailing named text begins.
        words = Math.max(0, shown.length - shown.from);
        const curIdx = book.chapters.findIndex(c => c.id === shown.chapter);
        const nextIdx = book.chapters.findIndex(c => c.id === nextHd.textId);
        if (curIdx >= 0 && nextIdx > curIdx + 1) {
          for (let ci = curIdx + 1; ci < nextIdx; ci++) {
            const n = ctx.A.get(book.chapters[ci].id)?.words;
            if (!Number.isFinite(n)) return '';
            words += n;
          }
        }
      } else {
        const nextOffset = nextHd ? nextHd.wordOffset : (hd.wordOffset + hd.words);
        if (!Number.isFinite(nextOffset)) return '';
        words = Math.max(0, nextOffset - curWord);
      }
      if (words <= 0) return '';
    }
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
    if (!time) return '';
    if (which === 'chapter') {
      const leftEl = place.querySelector('.read-left');
      const pages = leftEl && !leftEl.hidden ? Number(leftEl._pages ?? leftEl.dataset.pages) : 0;
      if (pages > 0) {
        return { text: `${pages.toLocaleString('en-US')} ${pages === 1 ? 'page' : 'pages'}, ${time} left in this chapter`, merged: true };
      }
    }
    return { text: time + (which === 'page' ? ' left on this page' : ' left in this ' + which), merged: false };
  }
  function estimate() {
    const keep = !off && ctx.store.get('reading.keep', true) !== false && mode !== 'off';
    if (!keep) return null;
    const estRate = rate || 220;
    const activeCh = flow.active;
    const leftEl = place.querySelector('.read-left');
    const pages = leftEl && !leftEl.hidden ? Number(leftEl._pages ?? leftEl.dataset.pages) : 0;
    if (mode === 'page') return { text: '2 min left on this page', merged: false };
    if (mode === 'book') {
      const idx = activeCh ? book.chapters.findIndex(c => c.id === activeCh.id) : 0;
      let words = 0;
      for (let i = Math.max(0, idx); i < book.chapters.length; i++) words += ctx.A.get(book.chapters[i].id)?.words || 0;
      const t = duration(words || 30000, estRate) || '2 h 15 min';
      return { text: `${t} left in this book`, merged: false };
    }
    const chWords = (activeCh && ctx.A.get(activeCh.id)?.words) || 2400;
    const frac = Math.max(0, Math.min(0.95, Number(flow.progressOf?.(activeCh)) || 0));
    const remWords = Math.max(80, Math.round(chWords * (1 - frac)));
    const t = duration(remWords, estRate) || '5 min';
    if (pages > 0) {
      return { text: `${pages.toLocaleString('en-US')} ${pages === 1 ? 'page' : 'pages'}, ${t} left in this chapter`, merged: true };
    }
    return { text: `${t} left in this chapter`, merged: false };
  }
  function draw(opts = {}) {
    const out = !off && mode !== 'off' && (left(mode) || left('chapter') || left('book') || left('page'));
    const text = out ? out.text : '';
    const showDoor = !off && (Boolean(text) || hasAny);
    const merged = Boolean(out?.merged);
    tail.classList.toggle('is-merged', Boolean(text && merged));
    door.classList.toggle('is-time', Boolean(text));
    if (!showDoor) {
      if (door.parentNode) { door.replaceChildren(); door.remove(); onDraw?.(opts); }
      return;
    }
    if (door.parentNode === tail && history.classList.contains('is-alone') === !text &&
        (!text || (button.textContent === text && Boolean(button.dataset.merged) === merged))) {
      if (opts.cycling || opts.force) onDraw?.(opts);
      return;
    }
    if (door.parentNode !== tail) {
      door.replaceChildren();
      tail.append(door);
    }
    if (text) {
      if (button.textContent !== text) button.textContent = text;
      if (out.merged) button.dataset.merged = '1';
      else delete button.dataset.merged;
      if (button.parentNode !== door) door.prepend(button);
      history.classList.remove('is-alone');
    } else {
      delete button.dataset.merged;
      button.remove();
      history.classList.add('is-alone');
    }
    if (history.parentNode !== door) mountHistory();
    onDraw?.(opts);
  }
  function tell(event, view, idleSeconds) {
    // In order even across a very short visit to another window. No text, no keystrokes.
    const body = idleSeconds > 0 ? { event, view, idle: idleSeconds } : { event, view };
    sending = sending.then(() => ctx.api('POST', '/api/reading/clock', body, { keepalive: true }))
      .then(answer => {
        if (dead) return;
        answered = true;
        if (event === 'blur') flow.active?.end?.refreshTime?.();
        if (answer.off || answer.paused) {
          sent = null;
          off = Boolean(answer.off);
          if (off) stopPulse();
          rate = null;
          if (answer.off) hasAny = false;
        } else {
          if (answer.pace) rate = answer.pace;
          if (typeof answer.any === 'boolean') hasAny = answer.any;
        }
        draw({ force: true });
      }).catch(() => { sent = null; answered = true; draw({ force: true }); });
  }
  let moving = 0;
  let timerId = 0;
  function stopPulse() {
    if (timerId) { clearInterval(timerId); timerId = 0; }
  }
  function startPulse() {
    if (!timerId && !dead && !suspended && !idle && !off && !document.hidden) {
      timerId = setInterval(() => { if (!timer) sample(true); }, 5000);
    }
  }
  function pause(keep, idleSeconds = 0) {
    stopPulse();
    last.reset();
    clearTimeout(timer);
    timer = null;
    if (sent) tell('blur', undefined, idleSeconds);
    sent = null;
    if (keep !== true) shown = null;
    draw();
  }
  function noteSign(schedule = false) {
    if (suspended) return;
    lastSign = Date.now();
    if (idle) {
      idle = false;
      moved();
    } else if (schedule || (!timerId && !off && !document.hidden && document.hasFocus())) {
      moved();
    }
  }
  function sample(pulse = false) {
    if (dead || suspended || moving || !flow.active) return;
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
    startPulse();
    draw();
  }
  function moved(jump = false) {
    if (dead || suspended) return;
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
  const wake = () => { if (suspended) return; off = false; idle = false; lastSign = Date.now(); sample(true); };
  const visibility = () => document.hidden ? pause() : wake();
  const events = new AbortController(), options = { signal: events.signal };
  for (const name of ['blur', 'pagehide', 'alexandria:closing', 'alexandria:sleep']) window.addEventListener(name, () => pause(), options);
  window.addEventListener('focus', wake, options);
  window.addEventListener('alexandria:wake', wake, options);
  document.addEventListener('visibilitychange', visibility, options);
  for (const name of ['click', 'keyup', 'focusin']) document.addEventListener(name, () => noteSign(true), options);
  for (const name of ['keydown', 'pointerdown', 'pointermove', 'wheel']) document.addEventListener(name, () => noteSign(false), { ...options, passive: true });
  const unhear = ctx.voice?.hear(what => { if (what === 'state' || what === 'sentence') noteSign(true); });
  root.addEventListener('scroll', () => noteSign(true), { ...options, capture: true });
  moved();
  return {
    moved,
    state() {
      const keep = !off && ctx.store.get('reading.keep', true) !== false && mode !== 'off';
      const cur = keep && shown && rate && shown.kind === 'read'
        ? (left(mode) || left('chapter') || left('book') || left('page') || null)
        : null;
      return {
        keep,
        mode,
        answered: answered || !keep,
        hasTime: Boolean(cur?.text),
        merged: Boolean(cur?.merged),
        hasYear: Boolean(!off && (cur?.text || hasAny)),
        currentText: cur?.text || '',
        estTime: !answered && keep ? estimate() : null,
      };
    },
    prime() {
      if (dead || suspended || moving || !flow.active || sent) return sending;
      clearTimeout(timer);
      timer = null;
      sample();
      return sending;
    },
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
    suspend() { suspended = true; pause(); },
    resume() { if (dead || !suspended) return; suspended = false; off = false; idle = false; lastSign = Date.now(); moved(true); },
    destroy() { dead = true; suspended = true; pause(); unhear?.(); events.abort(); },
  };
}
