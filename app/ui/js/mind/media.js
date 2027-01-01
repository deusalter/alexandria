/* Sound, film and lists of values kept among your notes, in a note and on a page of their own. Nothing is fetched before
   you press Play. */
import { h } from '../dom.js';
import { b } from './folders.js';

export const SOUND = /\.(mp3|wav|ogg|oga|opus|m4a|aac|flac|3gp)$/i;
export const FILM = /\.(mp4|webm|ogv|mov|mkv)$/i;
export const VALUES = /\.(csv|tsv)$/i;

const clock = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

const SPEEDS = [1, 1.25, 1.5, 2, 0.75];
/** A line that is drawn by the page: how far it is filled stands in --at. */
const line = (name, more) => {
  const el = h('input', { type: 'range', min: 0, max: 1, step: 'any', 'aria-label': name, ...more });
  el.fill = () => el.style.setProperty('--at', (100 * (el.value - el.min)) / (el.max - el.min || 1) + '%');
  el.addEventListener('input', el.fill);
  return el;
};

/** A sound or a film from `url`. stop: what is done when you leave the page. */
export function player(url, name, stop) {
  const film = FILM.test(name),
    media = h(film ? 'video' : 'audio', { preload: 'none', hidden: true, playsinline: true }),
    turn = () => (media.paused ? play() : media.pause()),
    press = b('Play', turn, 'md-play'),
    first = film && b('Play', turn, 'main'), // it stands in the middle until there is a picture
    place = line('Place', { class: 'md-place', value: 0, disabled: true }),
    time = h('span', { class: 'md-time' }),
    el = h('div', { class: film ? 'md-film' : 'md-sound' }, media, film ? first : [press, place, time]);
  let mine = null, held = false;
  const lost = () => {
    small();
    media.hidden = true;
    el.classList.remove('runs');
    el.replaceChildren(h('p', { class: 'md-embed-lost' }, `This ${film ? 'film' : 'sound'} could not be played.`));
  };
  async function play() {
    if (!mine) {
      (first || press).disabled = true;
      try {
        const got = await fetch(url);
        if (!got.ok) throw new Error();
        mine = URL.createObjectURL(await got.blob());
      } catch {
        return lost();
      }
      if (!el.isConnected) return leave();
      press.disabled = false;
      media.src = mine;
      if (film) {
        media.hidden = false;
        const had = document.activeElement === first || document.activeElement === document.body;
        first.replaceWith(running());
        el.classList.add('runs');
        if (had) press.focus({ preventScroll: true });
      }
      await measured();
    }
    media.play().catch(() => {});
  }
  /** How long it is. A recording often does not say so: then its end is looked for before it begins. */
  const measured = () =>
    new Promise(done => {
      const end = () => {
        if (media.duration === Infinity) return;
        media.removeEventListener('durationchange', end);
        media.currentTime = 0;
        done();
      };
      const known = () => {
        if (film && !media.videoWidth) el.classList.add('no-picture'); // a sound in the shape of a film
        if (media.duration !== Infinity) return done();
        media.addEventListener('durationchange', end);
        media.currentTime = 1e7;
      };
      media.addEventListener('loadedmetadata', known, { once: true });
      media.addEventListener('error', done, { once: true });
      setTimeout(done, 3000);
      media.preload = 'auto';
    });
  /** What stands under a film that has begun. */
  function running() {
    const speed = b('1×', () => {
        media.playbackRate = SPEEDS[(SPEEDS.indexOf(media.playbackRate) + 1) % SPEEDS.length];
        speed.textContent = media.playbackRate + '×';
        speed.setAttribute('aria-label', `Speed ${media.playbackRate}`);
      }, 'md-word'),
      loud = line('Volume', { class: 'md-loud', value: 1 }),
      full = b('Full screen', wide, 'md-word md-full');
    speed.setAttribute('aria-label', 'Speed 1');
    loud.fill();
    loud.addEventListener('input', () => (media.volume = loud.value));
    media.addEventListener('volumechange', () => ((loud.value = media.volume), loud.fill()));
    // The keyboard goes to its marks and not to the note around it, so that the keys go on working and the film stays as large as it is.
    el.addEventListener('mousedown', e => {
      if (e.target.closest('button, input')) return;
      e.preventDefault();
      press.focus({ preventScroll: true });
    });
    media.addEventListener('click', turn);
    media.addEventListener('dblclick', wide);
    // As on every player: the arrows go five seconds on or back, up and down make it louder or lower.
    el.addEventListener('keydown', e => {
      if (e.key === 'Escape' && el.matches('.wide')) return e.preventDefault(), e.stopPropagation(), small();
      if (e.target === loud || e.ctrlKey || e.altKey || e.metaKey || e.shiftKey) return;
      const by = { ArrowRight: 5, ArrowLeft: -5 }[e.key], up = { ArrowUp: 0.1, ArrowDown: -0.1 }[e.key];
      if (by && Number.isFinite(media.duration)) media.currentTime = Math.min(media.duration, Math.max(0, media.currentTime + by));
      else if (up) media.volume = Math.min(1, Math.max(0, media.volume + up));
      else return;
      e.preventDefault();
      e.stopPropagation();
    });
    // Over the whole screen only the film is seen, until you move.
    let still = 0;
    const seen = () => {
      el.classList.remove('still');
      clearTimeout(still);
      if (el.matches('.wide') && !media.paused) still = setTimeout(() => el.classList.add('still'), 2500);
    };
    for (const n of ['pointermove', 'pointerdown', 'keydown', 'focusin']) el.addEventListener(n, seen);
    for (const n of ['play', 'pause']) media.addEventListener(n, seen);
    sized = is => {
      el.classList.toggle('wide', is);
      full.textContent = is ? 'Smaller' : 'Full screen';
      seen();
    };
    el.addEventListener('fullscreenchange', () => sized(document.fullscreenElement === el));
    el.addEventListener('focusout', e => e.relatedTarget && !el.contains(e.relatedTarget) && small());
    return h('div', { class: 'md-run', role: 'group', 'aria-label': 'Film' }, place, press, time, speed, loud, full);
  }
  let sized = () => {};
  // Where the whole screen is not to be had, as in the desktop app, it fills the window.
  const inWindow = () => {
    if (el.matches('.wide') || !el.isConnected) return;
    el.popover = 'manual';
    el.showPopover();
    sized(true);
  };
  function small() {
    if (document.fullscreenElement === el) return void document.exitFullscreen().catch(() => {});
    if (!el.popover) return;
    el.removeAttribute('popover');
    sized(false);
  }
  function wide() {
    if (el.matches('.wide')) return small();
    const late = setTimeout(inWindow, 600); // one that refuses may not say so
    el.requestFullscreen().then(() => clearTimeout(late), () => (clearTimeout(late), inWindow()));
  }
  const told = () => {
    const long = media.duration;
    if (!Number.isFinite(long)) return;
    place.disabled = false;
    place.max = long;
    if (document.activeElement !== place || !held) place.value = media.currentTime;
    place.fill();
    place.setAttribute('aria-valuetext', `${clock(media.currentTime)} of ${clock(long)}`);
    time.textContent = `${clock(media.currentTime)} / ${clock(long)}`;
  };
  place.addEventListener('pointerdown', () => (held = true));
  place.addEventListener('change', () => (held = false));
  place.addEventListener('input', () => (media.currentTime = place.value));
  for (const [n, says] of [['play', 'Pause'], ['pause', 'Play'], ['ended', 'Play']]) media.addEventListener(n, () => (press.textContent = says));
  for (const n of ['loadedmetadata', 'durationchange', 'timeupdate', 'seeked']) media.addEventListener(n, () => (el.isConnected ? told() : media.pause()));
  media.addEventListener('error', () => mine && lost());
  const leave = () => {
    media.pause();
    if (mine) URL.revokeObjectURL(mine);
    mine = null;
  };
  stop?.push(leave);
  return el;
}

/** The rows of a list of values. What stands between two quotes is one value, also over several lines. */
export function valuesOf(text, sign) {
  const src = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n'),
    first = /^(?:"(?:[^"]|"")*"|[^"\n])*/.exec(src)[0].replace(/"(?:[^"]|"")*"/g, ''),
    by = sign || [',', ';', '\t'].map(c => [c, first.split(c).length]).sort((a, z) => z[1] - a[1])[0][0],
    rows = [[]];
  let at = 0;
  while (at < src.length) {
    let value;
    if (src[at] === '"') {
      const m = /"((?:[^"]|"")*)"?/y;
      m.lastIndex = at;
      const got = m.exec(src);
      value = got[1].replaceAll('""', '"');
      at += got[0].length;
    } else value = '';
    const from = at;
    while (at < src.length && src[at] !== by && src[at] !== '\n') at++;
    rows.at(-1).push(value + src.slice(from, at));
    if (src[at] === by) {
      at++;
      if (at === src.length || src[at] === '\n') rows.at(-1).push('');
      if (src[at] !== '\n') continue;
    }
    if (src[at] === '\n' && ++at < src.length) rows.push([]);
  }
  return rows.filter(r => r.length > 1 || r[0]);
}

const MANY = 300;
/** The same as a table; the first row names the others. */
export function tableOf(text, name, { all = false } = {}) {
  const rows = valuesOf(text, /\.tsv$/i.test(name) ? '\t' : null);
  if (!rows.length) return h('p', { class: 'md-embed-lost' }, 'There is nothing in it to read.');
  const cols = rows.reduce((n, r) => Math.max(n, r.length), 0),
    number = i => rows.slice(1, MANY + 1).every(r => !r[i]?.trim() || /^[-+]?[\d.,\s]+%?$/.test(r[i])),
    right = Array.from({ length: cols }, (_, i) => rows.length > 1 && number(i)),
    row = (tag, r) => h('tr', null, right.map((is, i) => h(tag, { class: is ? 'num' : null }, r[i] ?? ''))),
    shownRows = all ? rows.slice(1) : rows.slice(1, MANY + 1),
    body = h('tbody', null, shownRows.map(r => row('td', r))),
    wrap = h('div', { class: 'md-table md-values', tabindex: '0', role: 'region', 'aria-label': name, ...(all && rows.length > MANY + 1 ? { 'data-all': '1' } : {}) }, h('table', null, h('thead', null, row('th', rows[0])), body));
  if (!all && rows.length > MANY + 1) {
    const more = h('button', {
      type: 'button',
      class: 'md-more',
      onclick: () => {
        const hadFocus = document.activeElement === more;
        wrap.dataset.all = '1';
        body.append(...rows.slice(MANY + 1).map(r => row('td', r)));
        more.remove();
        if (hadFocus) wrap.focus({ preventScroll: true });
      },
    }, `${rows.length - 1 - MANY} more`);
    wrap.append(more);
  }
  return wrap;
}
