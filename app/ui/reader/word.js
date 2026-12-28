// A word looked up: what the dictionaries say of it, and where else it stands in your own books. Of a name in the book it
// shows where you have met it so far, and nothing of what comes later. It stands where the contents do, over the left
// margin, and covers none of the text. Everything in it comes from a dictionary or from your archive, so it is all set as text.
import { h } from './set.js';
import { altKey, keyed } from '../js/commands.js';
import { announce } from '../js/pieces.js';

const line = (cls, ...kids) => h('p', { class: cls }, ...kids);
const blank = (s) => !s || !String(s).trim();
export const cleanWord = (w) => String(w || '').replace(/\s+/g, ' ').trim().replace(/^[^\p{L}\p{N}'’]+|[^\p{L}\p{M}\p{N}'’.]+$/gu, '').replace(/\.$/, '');

// Open English WordNet: by part of speech, each meaning with its examples and the other words for it.
const senses = (entry) => entry.groups.flatMap((g) => [line('lw-pos', g.pos), h('ol', null, g.senses.map((s) => h('li', null, s.definition,
  s.examples.map((x) => h('span', { class: 'lw-ex' }, '“' + x + '”')),
  s.synonyms.length ? h('span', { class: 'lw-also' }, s.synonyms.join(', ')) : null)))]);

// Webster's and your own: paragraphs and lines as they are kept. Webster's quotations stand in under their sense,
// and its grammar and derivation, which it puts first, wait until after the meanings.
function texts(entry) {
  const webster = /^Webster/.test(entry.source);
  return entry.texts.flatMap((text) => {
    let parts = text.split(/\n{2,}/).filter((p) => !blank(p));
    if (webster && parts.length > 1 && /Etym:|^(v|n|a|adv|prep|conj|interj|pron)\.\s/.test(parts[0])) parts = [...parts.slice(1), parts[0]];
    return parts.map((p) => line('lw-text', p.split('\n').map((l, i) => h('span', { class: webster && i ? 'lw-quote' : 'lw-line' }, l))));
  });
}

/** What one dictionary says of a word. bare: without the word, where that stands there already. */
export function meaning(entry, bare = false) {
  const said = entry.groups?.flatMap((g) => g.ipa || [])[0]?.value;
  const body = h('div', { class: 'lw-body' }, entry.groups ? senses(entry) : texts(entry));
  const head = h('h3', { class: 'lw-head' },
    entry.form && entry.form.toLowerCase() !== entry.word.toLowerCase() ? h('span', { class: 'lw-of' }, entry.form + ' → ') : null,
    entry.word, said ? h('span', { class: 'lw-ipa' }, ' /' + said + '/') : null);
  return h('article', { class: 'lw-entry' }, bare ? null : head, body, h('div', { class: 'lw-foot' }, h('span', { class: 'lw-src' }, entry.source)));
}

/** A long entry shows its beginning; the rest is one press away. turned: when it has been pressed. */
export function fold(article, turned = null) {
  const body = article.querySelector('.lw-body');
  if (body.scrollHeight <= body.clientHeight + 4) return;
  body.classList.add('cut');
  const more = h('button', { type: 'button', class: 'word lw-more', 'aria-expanded': 'false', onclick() {
    const all = body.classList.toggle('open');
    more.textContent = all ? 'Less' : 'More'; more.setAttribute('aria-expanded', String(all)); turned?.();
  } }, 'More');
  article.querySelector('.lw-foot').prepend(more);
}

// o: { host, api(method, url), width(), go(hit), light(word), met(word, chosen) where you have met it when it is a name (book.js), chosen being whether it is the one you chose on the page, found() when a meaning is shown of the word you came with, yours() whether you have words of your own, onClose(from, { outside }?) }
export function makeWord(o) {
  let open = false, asked = 0, passage = {}, from = null, came = '', chosen = '', current = '', name = null, swallowClick = 0;
  const field = h('input', { type: 'text', class: 'pp-find lw-word', 'aria-label': 'Word to look up', placeholder: 'A word', maxlength: '80', autocomplete: 'off', spellcheck: 'false' });
  const language = h('span', { class: 'pp-count', role: 'status' });
  const shut = h('button', { type: 'button', class: 'pp-close', 'aria-label': 'Close', ...keyed('Esc', 'Close'), onclick: () => close() }, '×');
  const list = h('div', { class: 'pp-list lw-list', tabindex: '-1', role: 'group', 'aria-label': 'Meanings' });
  const el = h('aside', { class: 'page-panel even word-panel', 'aria-label': 'Look up', hidden: true, inert: true }, h('div', { class: 'pp-top lw-top' }, field, language, shut), list); o.host.append(el);

  // The words as they stand at the place are lit when you get there: "whale" may have been met as "whales".
  const place = (hit) => h('button', { type: 'button', class: 'pp-row words', onclick: () => { const met = hit.snippet?.find(([, match]) => match)?.[0] || field.value; close(true); o.go(hit, met.trim()); } },
    h('span', { class: 'pp-line' }, (hit.snippet || []).map(([text, match]) => (match ? h('b', null, text) : text))),
    h('span', { class: 'lw-where' }, hit.title || ''));

  // The folder's name opens it, so that no path has to be typed. Where nothing can open it, the whole path is said.
  function folder(code) {
    const link = h('button', { type: 'button', class: 'word lw-folder', onclick: async () => {
      try {
        const at = await o.api('POST', '/api/dictionary/folder', { language: code });
        if (!at.opened) link.textContent = at.path;
      } catch (e) { link.after(' ' + e.message); }
    } }, `dictionaries/${code}`);
    return line('lw-how', 'Put one in ', link, ' in your archive.');
  }

  function none(answer) {
    const { name, code } = answer.language;
    if (!answer.dictionary) return [line('lw-none', `No ${name} dictionary.`), code ? folder(code) : null];
    return answer.found ? [] : [line('lw-none', name === 'English' ? 'Not in the dictionary.' : `Not in your ${name} dictionaries.`)];
  }

  // A name, up to where you are in the book.
  function soFar(all = false) {
    if (!name.before.length) return [line('lw-none', chosen || name.here ? 'First met here.' : 'Not met yet.')];
    const rows = all ? name.before : name.few;
    return [h('h3', { class: 'pp-head lw-elsewhere' }, 'So far'), ...rows.map(place), rows.length < name.before.length ? h('button', { type: 'button', class: 'word lw-all', onclick(e) {
      const part = e.target.parentNode; part.replaceChildren(...soFar(true)); part.querySelectorAll('.pp-row')[1].focus({ preventScroll: true });
    } }, `All ${name.before.length}`) : null].filter(Boolean);
  }

  function draw(answer, all) {
    language.textContent = answer.language.name === 'English' || (name && !answer.entries.length) ? '' : answer.language.name;
    const entries = answer.entries.map(meaning), places = answer.places || [];
    const skipped = (answer.skipped || []).map((s) => line('lw-how', `${s.file}: ${s.reason}`));
    const elsewhere = places.length ? [h('h3', { class: 'pp-head lw-elsewhere' }, 'Elsewhere'), ...places.map(place),
      !answer.more ? null : all ? line('lw-how', 'There are more.') : h('button', { type: 'button', class: 'word lw-all', onclick: () => ask(true) }, 'All places')] : [];
    const held = all ? list.scrollTop : 0, far = name && ((all && list.querySelector('.lw-far')) || h('div', { class: 'lw-far' }, soFar()));
    const yours = o.yours() ? h('a', { class: 'word lw-yours', href: '#human-memory/words' }, 'Your words') : null;
    list.replaceChildren(...[...(far ? [...entries, far] : [...none(answer), ...entries]), ...skipped, ...elsewhere, yours].filter(Boolean));
    if (answer.found && came && field.value.trim() === came) { came = ''; o.found(); }
    for (const article of entries) fold(article);
    list.scrollTop = held;
    if (all) list.querySelectorAll(':scope > .pp-row')[5]?.focus({ preventScroll: true });
    else announce(told(answer));
  }

  // The first meaning and how many there are, and of a name where it was met first; the whole of it is in the panel.
  const told = (answer) => [name && !answer.entries.length ? '' : meant(answer), name && metAt()].filter(Boolean).join(' ');
  function metAt() {
    const [first] = name.few; if (!first) return list.querySelector('.lw-far .lw-none')?.textContent;
    return `${name.name}, ${name.before.length === 1 ? 'one place' : `${name.before.length} places`} so far. ${first.title}: ${first.snippet.map(([text]) => text).join('')}`;
  }
  function meant(answer) {
    const [first] = answer.entries, meanings = answer.entries.flatMap((e) => (e.groups ? e.groups.flatMap((g) => g.senses) : e.texts));
    if (!first) return [...list.querySelectorAll('.lw-none, .lw-how')].map((x) => x.textContent).join(' ');
    const what = first.groups ? `${first.groups[0].pos}, ${first.groups[0].senses[0].definition}` : list.querySelector('.lw-text')?.textContent;
    const short = what?.length > 160 ? what.slice(0, 160).replace(/\s+\S*$/, '') + ' …' : String(what || '').replace(/\.$/, '') + '.';
    return `${first.word}, ${short}${meanings.length > 1 ? ` ${meanings.length} meanings.` : ''}`;
  }

  async function ask(all = false) {
    const word = field.value.trim(), turn = ++asked;
    if (!all) { current = cleanWord(word).toLowerCase(); language.textContent = ''; list.replaceChildren(); o.light(word); name = null; if (word !== chosen) chosen = ''; }
    if (!word) return;
    const slow = setTimeout(() => { if (turn === asked) language.replaceChildren(h('span', { 'aria-hidden': 'true' }, '…')); }, 300);
    try {
      if (!all) { const it = await Promise.resolve(o.met?.(word, word === chosen)).catch(() => null); if (turn !== asked || !open) return; name = it; if (name) o.light(name.name); }
      const query = new URLSearchParams({ word: name?.name || word, ...passage, ...(name && { outside: passage.workId }), ...(all && { places: 'all' }) });
      const answer = await o.api('GET', '/api/dictionary/lookup?' + query);
      if (turn === asked && open) draw(answer, all);
    } catch (e) {
      if (turn === asked && open) { language.textContent = ''; list.replaceChildren(line('lw-none', e.message)); announce(e.message); }
    } finally {
      clearTimeout(slow);
    }
  }

  el.addEventListener('keydown', (e) => {
    const alt = altKey(e);
    if (e.key === 'Escape' || alt === 'w') { e.preventDefault(); close(); }
    else if (!e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'w' && e.target !== field) { e.preventDefault(); close(); }
    else if (e.key === 'Enter' && e.target === field) { e.preventDefault(); ask(); }
    else return;
    e.stopPropagation();
  });

  // A press beside the panel closes it without starting a margin note or stealing focus from what was clicked.
  const onOutside = (e) => {
    if (!open || el.contains(e.target)) return;
    if (e.target.closest?.('.selbar')) return;
    if (e.target.closest?.('.read-foot button')) return;
    if (e.target.classList?.contains('margin')) swallowClick = performance.now();
    close(true, true);
  };
  const onClickAfter = (e) => {
    if (!swallowClick) return;
    const recent = performance.now() - swallowClick < 500;
    swallowClick = 0;
    if (recent && e.target.classList?.contains('margin')) { e.preventDefault(); e.stopPropagation(); }
  };
  document.addEventListener('pointerdown', onOutside, true);
  document.addEventListener('click', onClickAfter, true);

  function setOrigin(origin, width) {
    const hostRect = o.host.getBoundingClientRect();
    if (origin && (origin.width || origin.height) && hostRect.height > 0) {
      const midY = (origin.top + origin.bottom) / 2;
      const relY = Math.max(0.08, Math.min(0.92, (midY - hostRect.top) / hostRect.height));
      const rightOfPanel = origin.left >= hostRect.left + width * 0.5;
      el.style.setProperty('--lw-ox', rightOfPanel ? '100%' : '0%');
      el.style.setProperty('--lw-oy', (relY * 100).toFixed(1) + '%');
      el.style.setProperty('--lw-from-x', rightOfPanel ? '14px' : '-14px');
      el.style.setProperty('--lw-from-y', '0px');
    } else {
      el.style.setProperty('--lw-ox', '0%');
      el.style.setProperty('--lw-oy', '50%');
      el.style.setProperty('--lw-from-x', '-12px');
      el.style.setProperty('--lw-from-y', '0px');
    }
  }

  /** word: as selected, or '' to type one. where: { workId, textId, blockId } of the passage, whose language it is read in. origin: viewport rect of the word, if any. */
  function show(word, where, back, origin = null) {
    from = back || document.activeElement;
    passage = Object.fromEntries(Object.entries(where).filter(([, v]) => v));
    const width = o.width();
    el.style.width = width + 'px';
    setOrigin(origin, width);
    open = true; el.inert = false; el.hidden = false;
    field.value = cleanWord(word);
    came = chosen = field.value;
    current = came.toLowerCase();
    // With a word, the keyboard is at what is said of it (arrows scroll, Escape closes); without one, at the line to type in.
    (field.value ? list : field).focus({ preventScroll: true });
    ask();
  }
  function close(leaving = false, outside = false) {
    if (!open) return;
    open = false; asked++; current = ''; el.hidden = true; el.inert = true;
    if (el.contains(document.activeElement)) document.activeElement.blur();
    o.light('');
    o.onClose(leaving ? null : from, { outside });
  }

  return { el, show, close, get open() { return open; }, get word() { return current; }, resize() { if (open) el.style.width = o.width() + 'px'; }, destroy() { document.removeEventListener('pointerdown', onOutside, true); document.removeEventListener('click', onClickAfter, true); el.remove(); } };
}
