// The newest letter about your book, on the page the Studio opens with. It says who read what, and how the letter begins.
import { api, agentName } from '../js/archive.js';
import { on } from '../js/bus.js';
import { h } from '../js/dom.js';
import { go } from '../js/router.js';
import { aboutOf, doing, drawn, nameOf, whenOf } from './letter-words.js';

const SHOWN = new Set(['works', 'fails', 'more', 'less', 'open']);
/** What is still to be thought about, for the strip of sentences: of each chapter the newest letter's. */
export function marksOf(letters, colour = (l) => `var(--v-${l.agent}, var(--p-${l.agent}))`) {
  const told = new Set(), out = [];
  for (const l of letters) for (const n of l.about.chapters) {
    if (told.has(n) || l.cold || l.state !== 'done') continue;
    told.add(n);
    for (const r of l.remarks) if (r.n === n && SHOWN.has(r.kind) && r.kind !== 'works') out.push({ n, at: r.at, colour: colour(l), id: r.id, letter: l.id });
  }
  return out;
}

/** el: the place at the right of your page. Answers { has, marks, unmount }; without a letter nothing is drawn. onHas: the first one has come, or the last one is gone. */
export async function mountLetterCard(el, { id, chapters, chapter = null, onMarks = null, onHas = null }) {
  const address = `/api/manuscripts/${encodeURIComponent(id)}/letters`, agents = { nameOf: agentName };
  let dead = false, off = null, timer = 0, was = '', last = null, size = '';
  const read = async () => (await api('GET', address)).letters || [];
  const first = await read().catch(() => []);
  let has = first.length > 0;
  const draw = (letters) => {
    last = letters;
    const l = letters[0], is = JSON.stringify([l.id, l.state, l.step, l.seen, l.begins, l.problem]);
    if (is === was) return; was = is;
    const name = nameOf(l, agents), to = `#studio/${id}/letters/${l.id}`, about = aboutOf(l, chapters), busy = l.state === 'running';
    const words = busy ? [h('p', { class: 'lt-doing' }, doing(l, name))] : l.state === 'stopped' ? [h('p', null, l.problem || 'It was stopped.')] : drawn(l.begins);
    el.dataset.agent = l.cold ? 'stranger' : l.agent;
    el.classList.add('lt-card');
    el.replaceChildren(
      h('p', { class: 'lt-who' }, !l.seen && l.state === 'done' ? h('i', { class: 'lt-new', role: 'img', 'aria-label': 'New' }) : null, busy ? `${name}\u00a0· ${about}` : `${name} read ${about}\u00a0· ${whenOf(l.ended || l.date)}`),
      h('div', { class: 'lt-begins' }, words),
      h('p', { class: 'lt-ways' },
        h('button', { type: 'button', class: 'lt-read', onclick: () => go(to) }, busy ? 'Look on' : l.state === 'stopped' ? 'Open it' : 'Read the letter'),
        busy ? null : h('button', { type: 'button', class: 'lt-again', onclick: () => go(`#studio/${id}/letters?ask=${chapter?.n || ''}`) }, 'Have it read again')));
    fit();
  };
  // The beginning goes as far as there is room, and ends with a sentence.
  const fit = () => {
    const box = el.querySelector('.lt-begins'); if (!box || !el.clientHeight) return;
    for (let i = 0; i < 40 && el.scrollHeight > el.clientHeight + 1; i++) {
      const p = box.lastElementChild; if (!p) return;
      const ends = [...p.textContent.matchAll(/[.!?…]["”’)]?\s+(?=[\p{Lu}“"‘(])/gu)], cut = ends.at(-1);
      if (!cut) { if (box.children.length < 2) return; p.remove(); continue; }
      let left = cut.index + cut[0].trimEnd().length;
      for (const n of [...p.childNodes]) { const len = n.textContent.length; if (left <= 0) n.remove(); else if (len > left) n.textContent = n.textContent.slice(0, left); left -= len; }
    }
  };
  if (has) draw(first);
  const again = async () => { clearTimeout(timer); const now = await read().catch(() => null); if (dead || !now) return;
    const had = has; has = now.length > 0;
    if (has) { was = ''; draw(now); } else { last = null; was = ''; el.classList.remove('lt-card'); el.replaceChildren(); }
    if (has !== had) onHas?.(has);
    onMarks?.(marksOf(now)); if (now[0]?.state === 'running') timer = setTimeout(again, 5000); };
  off = on('elsewhere', ({ changes }) => { if (!changes || changes.some((c) => c.kind === 'letters' && c.id === id)) again(); });
  if (first[0]?.state === 'running') timer = setTimeout(again, 5000);
  const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(() => { const now = `${el.clientWidth} ${el.clientHeight}`; if (dead || !last || now === size) return; size = now; was = ''; draw(last); }) : null;
  ro?.observe(el);
  return { get has() { return has; }, marks: marksOf(first), unmount() { dead = true; clearTimeout(timer); off?.(); ro?.disconnect(); el.classList.remove('lt-card'); el.replaceChildren(); } };
}
