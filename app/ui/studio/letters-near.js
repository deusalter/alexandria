// What the newest letters said of your words, beside the words while you write. Folded to a sign of the proof and its first
// sentence; open, all of it and what you can do about it. What you have settled goes, and what you have rewritten goes with its words.
import { h } from '../js/dom.js';
import { act, KIND, remarkParts, SETTLED, signOf, standsIn } from './letter-words.js';

/** ctx: { api, go, announce, changed(id): what stands beside this manuscript is different now } */
export function lettersNear(ctx) {
  const all = new Map(); // manuscript -> { items, loading, again }

  /** The remarks that are still open, of the newest letter about each chapter. A stranger's account makes none. */
  function of(id) {
    if (!all.has(id)) { all.set(id, { items: [], had: new Map() }); load(id); }
    return all.get(id).items.filter((it) => it.r.state === 'open' || it.stays);
  }
  async function load(id) {
    const mine = all.get(id); if (!mine) return;
    if (mine.loading) { mine.again = true; return; }
    mine.loading = true;
    try {
      const at = `/api/manuscripts/${encodeURIComponent(id)}/letters`, seen = new Set(), from = new Map(), list = (await ctx.api('GET', at)).letters || [];
      for (const l of list) if (l.state === 'done' && !l.cold) for (const n of l.about.chapters) if (!seen.has(n)) { seen.add(n); from.set(l.id, [...(from.get(l.id) || []), n]); }
      // Each is fetched once, and again when something in it is different. A few at a time: there may be one for every chapter.
      const want = list.filter((l) => from.has(l.id)), letters = [];
      for (let i = 0; i < want.length; i += 6) letters.push(...await Promise.all(want.slice(i, i + 6).map(async (l) => { const had = mine.had.get(l.id); return had && had.at === l.at ? had : ctx.api('GET', `${at}/${l.id}`).then((r) => r.letter).catch(() => null); })));
      mine.had = new Map(letters.filter(Boolean).map((l) => [l.id, l]));
      const was = new Map(mine.items.map((it) => [it.id, it])), next = [];
      for (const letter of letters) for (const r of letter?.reading?.remarks || []) {
        if (!from.get(letter.id)?.includes(r.n)) continue;
        const it = was.get(`${letter.id}/${r.id}`) || make(id, letter, r);
        if (it.r !== r) { const changed = it.r.state !== r.state || it.r.says !== r.says; it.r = r; if (changed && !it.meaning) it.draw(); }
        next.push(it);
      }
      mine.items = next; ctx.changed(id);
    } catch { /* nothing stands there; the letters themselves say what is wrong */ } finally { mine.loading = false; if (mine.again) { mine.again = false; load(id); } }
  }

  function make(id, letter, r) {
    const el = h('article', { class: 'lt-r lt-near', 'data-id': r.id, 'data-agent': letter.agent }), it = { id: `${letter.id}/${r.id}`, r, el, agent: letter.agent, n: r.n, quote: r.place.words, open: false, stays: false, meaning: false, sign: () => signOf(it.r.kind), label: `${KIND[r.kind]}: what the letter says here`, fold: false };
    it.find = (text) => standsIn(text, it.r.place.words, it.r.place.at / Math.max(1, text.length));
    // A line leads from it to its words only while it is open: closed, the sign is enough.
    it.tether = () => (it.open ? it._ar : null);
    const moved = () => el.dispatchEvent(new CustomEvent('lt-moved', { bubbles: true }));
    it.show = (on, back = true) => { if (it.open === on) return; it.open = on; if (on) for (const other of all.get(id)?.items || []) if (other !== it && other.open) other.show(false, false); if (!on) { it.meaning = false; if (it.stays) { it.stays = false; it.draw(); ctx.changed(id); return; } } it.draw(); moved(); if (back) el.querySelector('.lt-r-says')?.focus({ preventScroll: true }); };
    const settle = async (state, says) => {
      try {
        const got = await ctx.api('PATCH', `/api/manuscripts/${encodeURIComponent(id)}/letters/${letter.id}/remarks/${r.id}`, { state, ...(says && { says }) });
        it.r = got.letter?.reading?.remarks?.find((x) => x.id === r.id) || { ...it.r, state }; it.stays = state !== 'open'; it.meaning = false; it.said = says || ''; it.draw(); moved(); el.querySelector('.lt-acts button')?.focus({ preventScroll: true });
        ctx.announce?.(SETTLED[state] || 'Open again');
      } catch (e) { ctx.announce?.(e.message); it.problem = e.message; it.draw(); moved(); }
    };
    const answer = () => ctx.go(`#studio/${id}/letters/${letter.id}/${r.id}`);
    it.draw = () => {
      el.dataset.kind = it.r.kind; el.dataset.state = it.r.state; el.classList.toggle('is-open', it.open); el.classList.toggle('held', it.open);   // the one you are working on stays in sight while you write
      const line = it.meaning && h('textarea', { class: 'lt-meant', rows: 1, 'aria-label': 'What is meant', placeholder: 'What is meant?', oninput: moved, onkeydown: (e) => {
        if (e.isComposing) return;
        if (e.key === 'Enter' && !e.shiftKey && !e.ctrlKey && !e.altKey) { e.preventDefault(); e.stopPropagation(); settle('meant', line.value.trim()); }
        else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); it.meaning = false; it.draw(); moved(); el.querySelector('.lt-r-says')?.focus({ preventScroll: true }); }
      } });
      el.replaceChildren(...remarkParts(it.r, { open: it.open, whole: true, press: () => (it.open && el.closest('.desk-dock') ? el.dispatchEvent(new CustomEvent('lt-shut', { bubbles: true })) : it.show(!it.open)) }),
        it.r.state !== 'open' ? h('p', { class: 'lt-r-state' }, it.said || SETTLED[it.r.state]) : '',
        it.problem ? h('p', { class: 'lt-problem', role: 'alert' }, it.problem) : '',
        line ? h('div', { class: 'lt-mean' }, line, h('p', { class: 'lt-acts' }, act('Keep', () => settle('meant', line.value.trim())), act('Cancel', () => { it.meaning = false; it.draw(); moved(); el.querySelector('.lt-r-says')?.focus({ preventScroll: true }); })))
          : h('p', { class: 'lt-acts' }, it.r.state === 'open'
            ? [act('This is meant', () => { it.meaning = true; it.draw(); moved(); el.querySelector('.lt-meant').focus({ preventScroll: true }); }), act('Set aside', () => settle('left')), it.r.kind === 'works' ? null : act('Done', () => settle('done')), act('Answer', answer)]
            : [act('Open again', () => settle('open')), act('Answer', answer)]));
      it.problem = '';
    };
    el.addEventListener('keydown', (e) => { if (e.key === 'Escape' && it.open && !e.defaultPrevented && !el.closest('.desk-dock')) { e.preventDefault(); e.stopPropagation(); it.show(false); } });
    it.draw(); return it;
  }

  return { of, load: (id) => { if (all.has(id)) load(id); } };
}
