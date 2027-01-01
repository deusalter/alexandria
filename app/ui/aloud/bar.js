// What is being read aloud, in the bar, wherever its page is not open: its title brings you to the words.
import { h } from '../js/dom.js';

export function makeHeard({ el, voice, go }) {
  function draw() {
    const now = voice.now, yes = !!now?.place && voice.shown !== now.text.key; if (!yes) { if (!el.hidden) { el.hidden = true; el.replaceChildren(); } return; }
    const word = now.on ? 'Pause' : 'Go on', is = [now.text.key, word].join(' '); if (!el.hidden && el.dataset.is === is) return; const held = el.contains(document.activeElement) && [...el.children].indexOf(document.activeElement); el.dataset.is = is; el.hidden = false;
    el.replaceChildren(
      h('button', { type: 'button', class: 'tool heard-name', title: now.text.title, onclick: () => { voice.came = voice.now.text.key; go(voice.now.text.href(voice.now.place)); } }, now.text.title),
      h('button', { type: 'button', class: 'tool', onclick: () => voice.toggle() }, word),
      h('button', { type: 'button', class: 'tool heard-stop', title: 'Stop reading aloud', 'aria-label': 'Stop reading aloud', onclick: () => { voice.stop(); document.getElementById('to-search').focus(); } }, '×')
    ); if (held !== false) el.children[held]?.focus();
  }
  voice.hear((what) => { if (what !== 'word' && what !== 'wish') draw(); }); draw(); return draw;
}
