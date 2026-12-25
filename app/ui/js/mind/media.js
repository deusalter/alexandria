/* Sound, film and lists of values kept among your notes, in a note and on a page of their own. Nothing is fetched before
   you press Play. */
import { h } from '../dom.js';
import { b } from './folders.js';

export const SOUND = /\.(mp3|wav|ogg|oga|opus|m4a|aac|flac|3gp)$/i;
export const FILM = /\.(mp4|webm|ogv|mov|mkv)$/i;
export const VALUES = /\.(csv|tsv)$/i;

const clock = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

/** A sound or a film from `url`. stop: what is done when you leave the page. */
export function player(url, name, stop) {
  const film = FILM.test(name),
    media = h(film ? 'video' : 'audio', { preload: 'none', hidden: true, playsinline: true }),
    press = b('Play', () => (media.paused ? play() : media.pause()), film ? 'main' : 'md-play'),
    place = h('input', { type: 'range', min: 0, max: 1, step: 'any', value: 0, disabled: true, 'aria-label': 'Place' }),
    time = h('span', { class: 'md-time' }),
    el = h('div', { class: film ? 'md-film' : 'md-sound' }, media, press, film ? null : [place, time]);
  let mine = null;
  const lost = () => {
    media.hidden = true;
    el.replaceChildren(h('p', { class: 'md-embed-lost' }, `This ${film ? 'film' : 'sound'} could not be played.`));
  };
  async function play() {
    if (!mine) {
      press.disabled = true;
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
        media.controls = true;
        press.remove();
        media.focus({ preventScroll: true });
      }
    }
    media.play().catch(() => {});
  }
  const told = () => {
    const long = media.duration;
    if (!Number.isFinite(long)) return;
    place.disabled = false;
    place.max = long;
    if (document.activeElement !== place || !held) place.value = media.currentTime;
    place.setAttribute('aria-valuetext', `${clock(media.currentTime)} of ${clock(long)}`);
    time.textContent = `${clock(media.currentTime)} / ${clock(long)}`;
  };
  let held = false;
  place.addEventListener('pointerdown', () => (held = true));
  place.addEventListener('change', () => (held = false));
  place.addEventListener('input', () => (media.currentTime = place.value));
  for (const [n, says] of [['play', 'Pause'], ['pause', 'Play'], ['ended', 'Play']]) media.addEventListener(n, () => (press.textContent = says));
  for (const n of ['loadedmetadata', 'durationchange', 'timeupdate']) media.addEventListener(n, () => (el.isConnected ? told() : media.pause()));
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
export function tableOf(text, name) {
  const rows = valuesOf(text, /\.tsv$/i.test(name) ? '\t' : null);
  if (!rows.length) return h('p', { class: 'md-embed-lost' }, 'There is nothing in it to read.');
  const cols = rows.reduce((n, r) => Math.max(n, r.length), 0),
    number = i => rows.slice(1, MANY + 1).every(r => !r[i]?.trim() || /^[-+]?[\d.,\s]+%?$/.test(r[i])),
    right = Array.from({ length: cols }, (_, i) => rows.length > 1 && number(i)),
    row = (tag, r) => h('tr', null, right.map((is, i) => h(tag, { class: is ? 'num' : null }, r[i] ?? ''))),
    body = h('tbody', null, rows.slice(1, MANY + 1).map(r => row('td', r))),
    more = rows.length > MANY + 1 && h('button', { type: 'button', class: 'md-more', onclick: () => (body.append(...rows.slice(MANY + 1).map(r => row('td', r))), more.remove()) }, `${rows.length - 1 - MANY} more`);
  return h('div', { class: 'md-table md-values', tabindex: '0', role: 'region', 'aria-label': name }, h('table', null, h('thead', null, row('th', rows[0])), body), more || null);
}
