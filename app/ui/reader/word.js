// A word looked up: what the dictionaries say of it, and where else it stands in your own books. Of a name in the book it
// shows where you have met it so far, and nothing of what comes later. It opens in the shared leaf (js/leaf.js) right beside
// the word itself: pronunciation, kind, the sense that fits, and at most one more line; "More" opens the whole entry with
// "Elsewhere" in the same leaf. Everything in it comes from a dictionary or from your archive, so it is all set as text.
import { h } from './set.js';
import { altKey, isMac, keyed } from '../js/commands.js';
import { openLeaf } from '../js/leaf.js';
import { announce } from '../js/pieces.js';

const line = (cls, ...kids) => h('p', { class: cls }, ...kids);
const blank = (s) => !s || !String(s).trim();
export const cleanWord = (w) => String(w || '').replace(/\s+/g, ' ').trim().replace(/^[^\p{L}\p{N}'’]+|[^\p{L}\p{M}\p{N}'’.]+$/gu, '').replace(/\.$/, '');
const tagLabel = (tag) => (tag === 'dated' ? 'old' : tag);
const tagNode = (tag, year = null) => (tag ? h('span', { class: 'lw-tag' }, ` · ${tagLabel(tag)}${year ? ` (${year})` : ''}`) : (year ? h('span', { class: 'lw-tag' }, ` · ${year}`) : null));
const articlePos = (pos) => (/^[aeiou]/i.test(pos) ? `an ${pos}` : `a ${pos}`);

/** Short source label for the compact leaf foot; the full name stands in the expanded entry. */
export const shortSource = (src) => {
  if (!src) return '';
  if (/^Open English WordNet\b/i.test(src)) return 'WordNet';
  if (/^Webster/i.test(src)) return 'Webster 1913';
  return src;
};

/** Wraps plain alphabetic words inside a meaning in quiet clickable spans so any word can be looked up in turn. */
function wrapWords(text) {
  if (!text) return [];
  const out = [];
  const re = /\p{L}[\p{L}’'-]*\p{L}|\p{L}{2,}/gu;
  let at = 0;
  for (const m of String(text).matchAll(re)) {
    if (m.index > at) out.push(text.slice(at, m.index));
    out.push(h('span', { class: 'lw-w', 'data-w': m[0] }, m[0]));
    at = m.index + m[0].length;
  }
  if (at < text.length) out.push(text.slice(at));
  return out;
}

/** Turns verified cross-reference headwords ("See An't", "contr. of Over", "Same as ...") into quiet inline buttons,
 *  and makes every other word inside a meaning clickable to look up in turn. */
function linkRefs(text, refs, onRef, interactive = false) {
  if (!text) return [];
  if (!refs?.length || !onRef) return interactive ? wrapWords(text) : [text];
  const escaped = refs.map((r) => r.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
  const re = new RegExp(`(\\b(?:See|Same as|contr\\.?\\s+of|abbreviation\\s+of|(?:archaic\\s+|obs\\.?\\s*)?(?:imp|p\\.\\s*p|pl|obs\\.?\\s*form)\\.?(?:\\s*&\\s*p\\.\\s*p\\.?)?\\s+of)\\s+)(${escaped})(?![A-Za-z'])`, 'g');
  const out = [];
  let at = 0;
  for (const m of text.matchAll(re)) {
    const start = m.index + m[1].length;
    if (start > at) out.push(...(interactive ? wrapWords(text.slice(at, start)) : [text.slice(at, start)]));
    const target = m[2];
    const btn = h('button', { type: 'button', class: 'word lw-ref', 'data-w': target, onclick: (e) => onRef(target, e.currentTarget) }, target);
    const after = text.slice(start + target.length);
    const punct = /^[,.;:!?)”’\]]+/.exec(after)?.[0] || '';
    if (punct) {
      out.push(h('span', { class: 'lw-keep' }, btn, punct));
      at = start + target.length + punct.length;
    } else {
      out.push(btn);
      at = start + target.length;
    }
  }
  if (at < text.length) out.push(...(interactive ? wrapWords(text.slice(at)) : [text.slice(at)]));
  return out.length ? out : (interactive ? wrapWords(text) : [text]);
}

// Open English WordNet: one part-of-speech group with its numbered senses, examples, synonyms, and any explicit register tag.
const renderGroup = (g, onRef = null) => [
  line('lw-pos', g.pos),
  h('ol', null, g.senses.map((s) => h('li', null,
    ...linkRefs(s.definition, s.refs, onRef, Boolean(onRef)),
    tagNode(s.tag, s.year),
    s.examples.map((x) => h('span', { class: 'lw-ex' }, '“', ...linkRefs(x, null, onRef, Boolean(onRef)), '”')),
    s.synonyms.length ? h('span', { class: 'lw-also' }, ...linkRefs(s.synonyms.join(', '), null, onRef, Boolean(onRef))) : null))),
];

// Open English WordNet: when sentence context is sure, other parts of speech fold quietly behind "also a verb" (etc.).
function senses(entry, onRef = null, onResize = null) {
  if (entry.surePos && entry.groups.length > 1) {
    const [primary, ...rest] = entry.groups;
    const label = `also ${rest.map((g) => articlePos(g.pos)).join(', ')}`;
    const extra = h('div', { class: 'lw-other', hidden: true }, ...rest.flatMap((g) => renderGroup(g, onRef)));
    const toggle = h('button', {
      type: 'button',
      class: 'word lw-also-pos',
      'aria-expanded': 'false',
      onclick() {
        const open = extra.hidden;
        extra.hidden = !open;
        toggle.setAttribute('aria-expanded', String(open));
        onResize?.();
      },
    }, label);
    return [...renderGroup(primary, onRef), toggle, extra];
  }
  return entry.groups.flatMap((g) => renderGroup(g, onRef));
}

// Webster's and your own: paragraphs and lines as they are kept. Webster's quotations stand in under their sense,
// and its grammar and derivation, which it puts first, wait until after the meanings.
function textParts(entry) {
  const webster = /^Webster/.test(entry.source);
  return entry.texts.flatMap((text) => {
    let parts = text.split(/\n{2,}/).filter((p) => !blank(p));
    if (webster && parts.length > 1 && /Etym:|^(v|n|a|adv|prep|conj|interj|pron)\.\s/.test(parts[0])) parts = [...parts.slice(1), parts[0]];
    return parts;
  });
}

function texts(entry, onRef = null) {
  const webster = /^Webster/.test(entry.source);
  return textParts(entry).map((p) => line('lw-text', p.split('\n').map((l, i) => h('span', { class: webster && i ? 'lw-quote' : 'lw-line' }, ...linkRefs(l, entry.refs, onRef, Boolean(onRef))))));
}

/** First IPA string on the entry's selected primary part-of-speech group, if any. */
const ipaOf = (entry) => entry?.groups?.[0]?.ipa?.[0]?.value || '';

const capWord = (w) => (w ? w[0].toUpperCase() + w.slice(1) : w);

/** Head element for one entry: optional "form → ", word, IPA, and unambiguous plain pronunciation. */
function headOf(entry, fallbackWord = '') {
  if (!entry) return h('h3', { class: 'lw-head' }, fallbackWord);
  const said = ipaOf(entry);
  const plain = entry.plain || '';
  const word = entry.contraction ? capWord(entry.word) : entry.word;
  const pron = (said || plain)
    ? h('span', { class: 'lw-pron' },
        said ? h('span', { class: 'lw-ipa' }, '/' + said + '/') : null,
        plain ? h('span', { class: 'lw-plain' }, h('span', { class: 'lw-dot' }, ' · '), plain) : null)
    : null;
  return h('h3', { class: 'lw-head' },
    entry.form && !entry.contraction && entry.form.toLowerCase() !== entry.word.toLowerCase() ? h('span', { class: 'lw-of' }, entry.form + ' → ') : null,
    h('span', { class: 'lw-term' }, word),
    pron ? ' ' : null,
    pron);
}

/** First entry for each distinct headword (case- and diacritic-insensitive), keeping the dictionary's order. */
function distinctParts(entries, limit = 3) {
  const seen = new Set();
  const out = [];
  for (const e of entries) {
    const k = e.word.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(e);
    if (out.length >= limit) break;
  }
  return out;
}

/** What one dictionary says of a word. bare: without the word, where that stands there already. */
export function meaning(entry, bare = false, onRef = null, onResize = null) {
  const body = h('div', { class: 'lw-body' }, entry.groups ? senses(entry, onRef, onResize) : texts(entry, onRef));
  const leadSrc = entry.groups?.[0]?.senses?.[0]?.source;
  const srcText = leadSrc && leadSrc !== entry.source ? `${leadSrc} · ${entry.source}` : entry.source;
  return h('article', { class: 'lw-entry' }, bare ? null : headOf(entry), body, h('div', { class: 'lw-foot' }, h('span', { class: 'lw-src' }, srcText)));
}

/** Compact view of the primary entry: kind of word, the sense that fits, and at most one more line. */
function brief(entry, withHead = false, onRef = null) {
  const head = withHead ? headOf(entry) : null;
  if (entry.groups?.length) {
    const g = entry.groups[0], s = g.senses[0];
    const leadIsHistorical = Boolean(s?.year && entry.historical?.definition === s.definition);
    // Show a distinct 1913 sense when present (unless already promoted as line 1); else if multiple senses exist and
    // the sentence didn't uniquely pin sense 1 (or line 1 is a promoted old sense), show sense 2 right below plainly;
    // otherwise show an example or synonyms.
    const second = (!leadIsHistorical && entry.historical?.definition)
      ? h('p', { class: 'lw-hist' }, h('span', { class: 'lw-year' }, `${entry.historical.year}: `), ...linkRefs(entry.historical.definition, entry.historical.refs, onRef, Boolean(onRef)), tagNode(entry.historical.tag || 'dated'))
      : ((leadIsHistorical || !entry.matchedSense) && g.senses[1])
        ? h('p', { class: 'lw-def lw-two' }, ...linkRefs(g.senses[1].definition, g.senses[1].refs, onRef, Boolean(onRef)), tagNode(g.senses[1].tag))
        : s?.examples?.[0]
          ? h('p', { class: 'lw-ex lw-one' }, '“', ...linkRefs(s.examples[0], null, onRef, Boolean(onRef)), '”')
          : s?.synonyms?.length
            ? h('p', { class: 'lw-also lw-one' }, ...linkRefs(s.synonyms.slice(0, 4).join(', '), null, onRef, Boolean(onRef)))
            : g.senses[1]
              ? h('p', { class: 'lw-def lw-two' }, ...linkRefs(g.senses[1].definition, g.senses[1].refs, onRef, Boolean(onRef)), tagNode(g.senses[1].tag))
              : null;
    return h('article', { class: 'lw-entry lw-brief' },
      head,
      line('lw-pos', g.pos, tagNode(s?.tag || entry.tag, s?.year)),
      s ? line('lw-def', ...linkRefs(s.definition, s.refs, onRef, Boolean(onRef))) : null,
      second);
  }
  const parts = textParts(entry);
  const first = entry.brief || (parts[0] || '').split('\n')[0] || parts[0] || '';
  const posLine = (entry.pos || entry.tag) ? line('lw-pos', entry.pos || '', entry.pos ? tagNode(entry.tag) : tagLabel(entry.tag || '')) : null;
  return h('article', { class: 'lw-entry lw-brief' },
    head,
    posLine,
    line('lw-text lw-clip', ...linkRefs(first, entry.refs, onRef, Boolean(onRef))));
}

/** Whether there is more in the full view than the compact leaf shows. */
function hasMore(answer, places, yours) {
  if (places?.length || yours) return true;
  if ((answer.entries?.length || 0) > 1) return true;
  const [first] = answer.entries || [];
  if (!first) return false;
  if (first.groups) {
    if (first.groups.length > 1 || first.historical) return true;
    const s = first.groups[0]?.senses || [];
    if (s.length > 1) return true;
    if ((s[0]?.examples?.length || 0) > 1) return true;
    if (s[0]?.examples?.length && s[0]?.synonyms?.length) return true;
    return false;
  }
  const parts = textParts(first);
  return parts.length > 1 || (parts[0] || '').includes('\n') || (parts[0] || '').length > 180;
}

/** A long entry shows its beginning; the rest is one press away. turned: when it has been pressed. */
export function fold(article, turned = null) {
  const body = article.querySelector('.lw-body');
  if (!body || body.scrollHeight <= body.clientHeight + 4) return;
  body.classList.add('cut');
  const more = h('button', { type: 'button', class: 'word lw-more', 'aria-expanded': 'false', onclick() {
    const all = body.classList.toggle('open');
    more.textContent = all ? 'Less' : 'More'; more.setAttribute('aria-expanded', String(all)); turned?.();
  } }, 'More');
  article.querySelector('.lw-foot').prepend(more);
}

// Track whether the latest interaction came from keyboard or pointer so mouse lookups do not show a focus frame.
let lastInputKey = false;
const quietLeaves = new Set();
if (typeof document !== 'undefined') {
  document.addEventListener('pointerdown', () => {
    lastInputKey = false;
    for (const el of quietLeaves) el.classList.add('lw-quiet-focus');
  }, true);
  document.addEventListener('keydown', (e) => {
    if (!e.metaKey && !e.ctrlKey && !['Shift', 'Alt', 'Control', 'Meta'].includes(e.key)) {
      lastInputKey = true;
      for (const el of quietLeaves) el.classList.remove('lw-quiet-focus');
    }
  }, true);
}

// o: { host, api(method, url), go(hit, met), light(word), met(word, chosen), found(), yours(), onClose(from, info) }
export function makeWord(o) {
  let leaf = null, asked = 0, passage = {}, from = null, came = '', chosen = '', current = '', typedMode = false, expanded = false;
  let name = null, lastAnswer = null, placesData = null, morePlaces = false, placesAll = false, loadingPlaces = false, history = [];
  let walkEl = null, walkGoalX = null, walkSayTimer = 0, pendingRestore = null;

  const field = h('input', { type: 'text', class: 'pp-find lw-word', 'aria-label': 'Word to look up', placeholder: 'A word', maxlength: '80', autocomplete: 'off', spellcheck: 'false' });
  const language = h('span', { class: 'pp-count lw-lang', role: 'status' });
  const walkLive = h('span', { class: 'lw-walk-live', 'aria-live': 'polite', 'aria-atomic': 'true' });

  function sayWalk(text) {
    clearTimeout(walkSayTimer);
    const msg = String(text || '').trim();
    if (!msg) { walkLive.textContent = ''; return; }
    if (walkLive.textContent === msg) {
      walkLive.textContent = '';
      walkSayTimer = setTimeout(() => { walkLive.textContent = msg; }, 20);
    } else {
      walkLive.textContent = msg;
    }
  }

  function walkableWords() {
    if (!leaf) return [];
    return [...leaf.bodyEl.querySelectorAll('.lw-w, .lw-ref')].filter((el) => {
      if (el.closest('[hidden]')) return false;
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height) return false;
      const clip = el.closest('.lw-one, .lw-two, .lw-hist, .lw-clip');
      if (clip) {
        const cr = clip.getBoundingClientRect();
        if (r.top >= cr.bottom - 1) return false;
      }
      return true;
    });
  }

  function clearWalk({ keepLive = false } = {}) {
    if (walkEl) walkEl.classList.remove('is-walk');
    walkEl = null;
    walkGoalX = null;
    leaf?.el.classList.remove('is-walking');
    if (!keepLive) sayWalk('');
  }

  function setWalk(el, { speak = true, updateX = true } = {}) {
    if (!el || !leaf?.bodyEl.contains(el)) { clearWalk(); return false; }
    if (walkEl && walkEl !== el) walkEl.classList.remove('is-walk');
    walkEl = el;
    walkEl.classList.add('is-walk');
    leaf.el.classList.add('is-walking');
    walkEl.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    if (updateX) {
      const r = walkEl.getBoundingClientRect();
      walkGoalX = r.left + r.width / 2;
    }
    if (speak) sayWalk(cleanWord(walkEl.dataset.w || walkEl.textContent || ''));
    return true;
  }

  function findWalkTarget(words, index, word) {
    if (!words.length) return null;
    const want = cleanWord(word).toLowerCase();
    if (index >= 0 && index < words.length) {
      const at = words[index];
      if (!want || cleanWord(at.dataset.w || at.textContent || '').toLowerCase() === want) return at;
    }
    if (want) {
      const match = words.find((el) => cleanWord(el.dataset.w || el.textContent || '').toLowerCase() === want);
      if (match) return match;
    }
    return index >= 0 ? words[Math.min(index, words.length - 1)] : null;
  }

  function stepWalk(key) {
    const words = walkableWords();
    if (!words.length) return false;
    if (!walkEl || !leaf.bodyEl.contains(walkEl)) {
      const first = (key === 'ArrowLeft' || key === 'ArrowUp' || key === 'End') ? words[words.length - 1] : words[0];
      return setWalk(first);
    }
    const idx = words.indexOf(walkEl);
    if (idx < 0) return setWalk(words[0]);
    if (key === 'ArrowRight') return setWalk(words[Math.min(words.length - 1, idx + 1)]);
    if (key === 'ArrowLeft') return setWalk(words[Math.max(0, idx - 1)]);
    if (key === 'Home') return setWalk(words[0]);
    if (key === 'End') return setWalk(words[words.length - 1]);
    if (key === 'ArrowDown' || key === 'ArrowUp') {
      const rects = words.map((el) => {
        const r = el.getBoundingClientRect();
        return { el, r, cx: r.left + r.width / 2, cy: r.top + r.height / 2 };
      });
      const cur = rects[idx];
      const goalX = walkGoalX ?? cur.cx;
      const tol = Math.max(4, cur.r.height * 0.45);
      const cands = rects.filter((item) => (key === 'ArrowDown' ? item.cy > cur.cy + tol : item.cy < cur.cy - tol));
      if (!cands.length) return true;
      const targetY = key === 'ArrowDown'
        ? Math.min(...cands.map((c) => c.cy))
        : Math.max(...cands.map((c) => c.cy));
      const onLine = cands.filter((c) => Math.abs(c.cy - targetY) <= Math.max(4, c.r.height * 0.5));
      let best = onLine[0];
      let bestDist = Math.abs(best.cx - goalX);
      for (let i = 1; i < onLine.length; i++) {
        const d = Math.abs(onLine[i].cx - goalX);
        if (d < bestDist) { best = onLine[i]; bestDist = d; }
      }
      return setWalk(best.el, { speak: true, updateX: false });
    }
    return false;
  }

  // The words as they stand at the place are lit when you get there: "whale" may have been met as "whales".
  const place = (hit) => h('button', {
    type: 'button',
    class: 'pp-row words',
    onclick: () => {
      const met = hit.snippet?.find(([, match]) => match)?.[0] || current;
      close(true);
      o.go(hit, met.trim());
    },
  },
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
    const { name: langName, code } = answer.language;
    if (!answer.dictionary) return [line('lw-none', `No ${langName} dictionary.`), code ? folder(code) : null];
    if (answer.found) return [];
    if (answer.properName) return [line('lw-none', 'A name.')];
    return [line('lw-none', langName === 'English' ? 'Not in the dictionary.' : `Not in your ${langName} dictionaries.`)];
  }

  // A name, up to where you are in the book.
  function soFar(all = false) {
    if (!name.before.length) return [line('lw-none', (chosen && o.inBook !== false) || name.here ? 'First met here.' : 'Not met yet.')];
    const rows = all ? name.before : name.few;
    return [h('h3', { class: 'pp-head lw-elsewhere' }, 'So far'), ...rows.map(place), rows.length < name.before.length ? h('button', { type: 'button', class: 'word lw-all', onclick(e) {
      const part = e.target.parentNode; part.replaceChildren(...soFar(true)); leaf?.place(); part.querySelectorAll('.pp-row')[1]?.focus({ preventScroll: true });
    } }, `All ${name.before.length}`) : null].filter(Boolean);
  }

  const followRef = (target, meta = null) => {
    const clean = cleanWord(target);
    if (!clean || clean.toLowerCase() === current) return;
    let walkIndex = -1;
    if (meta && typeof meta === 'object' && 'walkIndex' in meta) walkIndex = meta.walkIndex;
    else if (meta && typeof meta.getBoundingClientRect === 'function') walkIndex = walkableWords().indexOf(meta);
    else if (walkEl && leaf?.bodyEl.contains(walkEl)) walkIndex = walkableWords().indexOf(walkEl);
    if (current) {
      history.push({
        word: chosen || current,
        passage: { ...passage },
        expanded,
        scrollTop: leaf?.bodyEl.scrollTop || 0,
        followedWord: clean,
        followedIndex: walkIndex,
      });
    }
    passage = Object.fromEntries(Object.entries(passage).filter(([k]) => k !== 'before' && k !== 'after'));
    field.value = clean;
    ask(clean, { fromRef: true });
  };

  const stepBack = ({ fromKeys = false } = {}) => {
    const prev = history.pop();
    if (!prev) return;
    passage = prev.passage;
    field.value = prev.word;
    ask(prev.word, { fromRef: true, restoreExpanded: prev.expanded, restore: { ...prev, markWalk: fromKeys } });
  };

  // The first meaning and how many there are, and of a name where it was met first; the whole of it is in the leaf.
  const told = (answer) => [name && !answer.entries.length ? '' : meant(answer), name && metAt()].filter(Boolean).join(' ');
  function metAt() {
    const [first] = name.few; if (!first) return leaf?.bodyEl.querySelector('.lw-far .lw-none')?.textContent;
    return `${name.name}, ${name.before.length === 1 ? 'one place' : `${name.before.length} places`} so far. ${first.title}: ${first.snippet.map(([text]) => text).join('')}`;
  }
  function meant(answer) {
    const [first] = answer.entries, meanings = answer.entries.flatMap((e) => (e.groups ? e.groups.flatMap((g) => g.senses) : e.texts));
    if (!first) return [...(leaf?.bodyEl.querySelectorAll('.lw-none, .lw-how') || [])].map((x) => x.textContent).join(' ');
    if (first.contraction) {
      const parts = distinctParts(answer.entries, 3);
      if (parts.length > 1) return `${chosen || current || first.form}: ${parts.map((e) => capWord(e.word)).join(', ')}.${meanings.length > parts.length ? ` ${meanings.length} meanings.` : ''}`;
    }
    const what = first.groups ? `${first.groups[0].pos}, ${first.groups[0].senses[0].definition}` : (first.brief || leaf?.bodyEl.querySelector('.lw-text')?.textContent);
    const short = what?.length > 160 ? what.slice(0, 160).replace(/\s+\S*$/, '') + ' …' : String(what || '').replace(/\.$/, '') + '.';
    return `${first.word}, ${short}${meanings.length > 1 ? ` ${meanings.length} meanings.` : ''}`;
  }

  function syncPronWrap() {
    if (!leaf) return;
    for (const pron of leaf.el.querySelectorAll('.lw-pron')) {
      const ipa = pron.querySelector('.lw-ipa');
      const plain = pron.querySelector('.lw-plain');
      if (!ipa || !plain) { pron.classList.remove('is-stacked'); continue; }
      pron.classList.remove('is-stacked');
      const ir = ipa.getBoundingClientRect();
      const pr = plain.getBoundingClientRect();
      pron.classList.toggle('is-stacked', pr.top > ir.top + 2);
    }
  }

  function renderHead(answer) {
    if (!leaf) return;
    const langText = !answer || answer.language.name === 'English' || (name && !answer.entries.length) ? '' : answer.language.name;
    language.textContent = langText;
    if (typedMode) {
      leaf.setHead(field, language);
      return;
    }
    const [first] = answer?.entries || [];
    if (first?.compound || first?.contraction) {
      leaf.setHead(headOf(null, chosen || current), language);
      return;
    }
    leaf.setHead(headOf(first, chosen || current), language);
  }

  function render({ announceNow = false, focusAll = false } = {}) {
    if (!leaf || !lastAnswer) return;
    const answer = lastAnswer;
    renderHead(answer);

    const list = leaf.bodyEl;
    const prevWalk = walkEl && list.contains(walkEl)
      ? { index: walkableWords().indexOf(walkEl), word: cleanWord(walkEl.dataset.w || walkEl.textContent || ''), scrollTop: list.scrollTop }
      : null;
    const held = focusAll || prevWalk ? list.scrollTop : 0;
    const entries = answer.entries || [];
    const places = placesData || [];
    const skipped = (answer.skipped || []).map((s) => line('lw-how', `${s.file}: ${s.reason}`));
    const yours = o.yours() ? h('a', { class: 'word lw-yours', href: '#human-memory/words' }, 'Your words') : null;
    const backBtn = history.length ? h('button', { type: 'button', class: 'word lw-back', ...keyed(isMac ? 'Ctrl [' : 'Alt ←', 'Back'), onclick: stepBack }, `← ${history.at(-1).word}`) : null;
    const askBtn = typeof o.ask === 'function' && (chosen || current) ? h('button', {
      type: 'button',
      class: 'word lw-ask',
      onclick: () => { const w = chosen || current; close(true); o.ask(w); },
    }, 'Ask') : null;

    // A character name with no dictionary entry shows "So far" directly, plus any other books/notes under Elsewhere.
    const nameOnly = Boolean(name && !entries.length);
    const showFull = expanded || nameOnly;

    if (!showFull) {
      let primaryNodes = [];
      if (entries.length && entries[0].compound) {
        // An unlisted hyphenated compound split into its parts: say so plainly and show each distinct part.
        const partEntries = distinctParts(entries, 3);
        primaryNodes = [line('lw-how lw-parts-note', 'Not listed as one word — its parts:'), ...partEntries.map((e) => brief(e, true, followRef))];
      } else if (entries.length && entries[0].contraction) {
        // A two-word contraction ("warn’t", "don’t", "’tis"): show each half in the compact leaf so neither is hidden behind More.
        const partEntries = distinctParts(entries, 3);
        primaryNodes = partEntries.map((e) => brief(e, true, followRef));
      } else if (entries.length) {
        primaryNodes = [brief(entries[0], typedMode, followRef)];
      }
      const far = name ? h('div', { class: 'lw-far' }, soFar()) : null;
      const bodyNodes = [
        ...(entries.length ? primaryNodes : none(answer)),
        far,
        ...skipped,
      ].filter(Boolean);
      leaf.setBody(...bodyNodes);

      const canExpand = hasMore(answer, places, Boolean(yours)) || (entries.length > 0 && loadingPlaces);
      const moreBtn = canExpand ? h('button', {
        type: 'button',
        class: 'word lw-more',
        'aria-expanded': 'false',
        onclick: () => toggleExpand(true),
      }, 'More') : null;
      const leadSrc = entries[0]?.groups?.[0]?.senses?.[0]?.source;
      const fullSrc = leadSrc && leadSrc !== entries[0].source ? `${leadSrc} · ${entries[0].source}` : entries[0]?.source;
      const shortSrc = leadSrc && leadSrc !== entries[0].source ? `${shortSource(leadSrc)} · ${shortSource(entries[0].source)}` : shortSource(entries[0]?.source);
      const src = entries[0] ? h('span', { class: 'lw-src', title: fullSrc }, shortSrc) : null;
      leaf.setFoot(...[backBtn, moreBtn, askBtn, src].filter(Boolean));
    } else {
      const renderedEntries = [
        ...(entries[0]?.compound ? [line('lw-how lw-parts-note', 'Not listed as one word — its parts:')] : []),
        ...entries.map((e, i) => meaning(e, !typedMode && i === 0 && !e.compound && !e.contraction, followRef, () => leaf?.place())),
      ];
      const elsewhere = places.length ? [
        h('h3', { class: 'pp-head lw-elsewhere' }, 'Elsewhere'),
        ...places.map(place),
        !morePlaces ? null : placesAll
          ? line('lw-how', 'There are more.')
          : h('button', { type: 'button', class: 'word lw-all', onclick: () => fetchPlaces(asked, true) }, 'All places'),
      ] : [];
      const far = name && ((focusAll && list.querySelector('.lw-far')) || h('div', { class: 'lw-far' }, soFar()));
      const bodyNodes = [
        ...(far ? [...(answer.properName && !entries.length ? [line('lw-none', 'A name.')] : []), ...renderedEntries, far] : [...none(answer), ...renderedEntries]),
        ...skipped,
        ...elsewhere,
        ...(nameOnly ? [yours] : []),
      ].filter(Boolean);
      leaf.setBody(...bodyNodes);

      if (nameOnly) {
        leaf.setFoot(...[backBtn, askBtn].filter(Boolean));
      } else {
        const lessBtn = h('button', {
          type: 'button',
          class: 'word lw-more',
          'aria-expanded': 'true',
          onclick: () => toggleExpand(false),
        }, 'Less');
        leaf.setFoot(...[backBtn, lessBtn, askBtn, yours].filter(Boolean));
      }
    }

    list.scrollTop = held;
    leaf.place();
    syncPronWrap();
    if (pendingRestore) {
      const restore = pendingRestore;
      pendingRestore = null;
      if (restore.scrollTop) list.scrollTop = restore.scrollTop;
      if (restore.markWalk) {
        const target = findWalkTarget(walkableWords(), restore.followedIndex, restore.followedWord);
        if (target) setWalk(target, { speak: true });
        else clearWalk();
      } else {
        clearWalk();
      }
    } else if (prevWalk) {
      const target = findWalkTarget(walkableWords(), prevWalk.index, prevWalk.word);
      if (target) setWalk(target, { speak: false, updateX: false });
      else clearWalk();
    } else {
      clearWalk({ keepLive: true });
    }
    if (focusAll) list.querySelectorAll(':scope > .pp-row')[5]?.focus({ preventScroll: true });
    else if (announceNow) {
      if (leaf.el.isConnected && (!document.activeElement || document.activeElement === document.body)) {
        leaf.bodyEl.focus({ preventScroll: true });
      }
      announce(told(answer));
    }
  }

  function toggleExpand(yes) {
    if (!leaf) return;
    expanded = yes;
    leaf.expand(yes);
    render();
    const btn = leaf.footEl.querySelector('.lw-more');
    if (yes) leaf.bodyEl.focus({ preventScroll: true });
    else btn?.focus({ preventScroll: true });
  }

  async function fetchPlaces(turn, all = false, { paint = true } = {}) {
    const word = name?.name || current;
    if (!word) return;
    loadingPlaces = true;
    try {
      const basePassage = Object.fromEntries(Object.entries(passage).filter(([k]) => k !== 'before' && k !== 'after'));
      const query = new URLSearchParams({
        word,
        ...basePassage,
        ...(name && { outside: passage.workId }),
        ...(all && { places: 'all' }),
      });
      const answer = await o.api('GET', '/api/dictionary/lookup?' + query);
      if (turn !== asked || !leaf) return;
      placesData = answer.places || [];
      morePlaces = Boolean(answer.more);
      placesAll = all;
      loadingPlaces = false;
      if (paint) render({ focusAll: all });
    } catch {
      if (turn === asked && leaf) { loadingPlaces = false; if (paint) render(); }
    }
  }

  async function ask(rawWord, { fromRef = false, restoreExpanded = false, restore = null, focusBody = false } = {}) {
    const word = cleanWord(rawWord);
    const turn = ++asked;
    current = word.toLowerCase();
    language.textContent = '';
    name = null; lastAnswer = null; placesData = null; morePlaces = false; placesAll = false; expanded = Boolean(restoreExpanded); loadingPlaces = false;
    pendingRestore = restore || null;
    clearWalk();
    if (word !== chosen) chosen = '';
    if (!fromRef && typedMode) {
      passage = Object.fromEntries(Object.entries(passage).filter(([k]) => k !== 'before' && k !== 'after'));
      history = [];
    }
    o.light(word);
    if (!leaf) return;
    const hadFocusInBody = focusBody || (fromRef && leaf.el.contains(document.activeElement) && document.activeElement !== field);
    leaf.expand(expanded);
    leaf.setBody();
    leaf.setFoot();
    renderHead(null);
    if (hadFocusInBody) leaf.bodyEl.focus({ preventScroll: true });
    if (!word) { leaf.place(); return; }

    const slow = setTimeout(() => { if (turn === asked && leaf) language.replaceChildren(h('span', { 'aria-hidden': 'true' }, '…')); }, 300);
    // Start character-name lookup in parallel with the fast dictionary lookup (places=0) so ordinary words render in <60ms.
    const mightBeName = Boolean(!fromRef && (/\p{Lu}/u.test(word) || !chosen) && o.met);
    const maybeName = mightBeName
      ? Promise.resolve(o.met(word, word === chosen)).catch(() => null)
      : Promise.resolve(null);

    try {
      const fastQuery = new URLSearchParams({ word, ...passage, places: '0' });
      const answer = await o.api('GET', '/api/dictionary/lookup?' + fastQuery);
      if (turn !== asked || !leaf) return;
      lastAnswer = answer;
      loadingPlaces = true;
      if (answer.found && came && word === came) { came = ''; o.found(); }
      // For a found word, draw immediately (<60ms). For an unknown word that may be a character name, wait for So far first.
      if (answer.found || !mightBeName) render({ announceNow: true });

      const it = await maybeName;
      if (turn !== asked || !leaf) return;
      if (it) {
        name = it;
        o.light(name.name);
        if (!lastAnswer.properName && name.name.toLowerCase() !== word.toLowerCase()) {
          const namedAnswer = await o.api('GET', '/api/dictionary/lookup?' + new URLSearchParams({ word: name.name, ...passage, places: '0' })).catch(() => null);
          if (turn !== asked || !leaf) return;
          if (namedAnswer) lastAnswer = namedAnswer;
        }
        // For a pure character name (no dictionary entry), gather Elsewhere beside So far before painting so both arrive together.
        if (!lastAnswer.found) {
          await fetchPlaces(turn, false, { paint: false });
          if (turn !== asked || !leaf) return;
          render({ announceNow: true });
          return;
        }
        render({ announceNow: true });
      } else if (!answer.found && mightBeName) {
        render({ announceNow: true });
      }

      // Fetch archive places asynchronously so the meaning never waits on SQLite FTS.
      fetchPlaces(turn, false);
    } catch (e) {
      if (turn === asked && leaf) {
        language.textContent = '';
        leaf.setBody(line('lw-none', e.message));
        leaf.setFoot();
        leaf.place();
        announce(e.message);
      }
    } finally {
      clearTimeout(slow);
    }
  }

  /** word: as selected, or '' to type one. where: { workId, textId, blockId, before?, after? }. origin: anchor rect/fn. bounds: page bounds rect/fn. */
  function show(word, where, back, origin = null, bounds = null) {
    if (leaf) { quietLeaves.delete(leaf.el); leaf.destroy(); leaf = null; }
    clearWalk();
    pendingRestore = null;
    from = back || document.activeElement;
    passage = Object.fromEntries(Object.entries(where).filter(([, v]) => v));
    history = [];
    const cleaned = cleanWord(word);
    typedMode = !cleaned;
    came = chosen = cleaned;
    current = cleaned.toLowerCase();
    field.value = cleaned;

    leaf = openLeaf({
      host: o.host,
      anchor: origin,
      bounds,
      preferMargin: Boolean(o.preferMargin),
      preferFacing: Boolean(o.preferFacing),
      nearAnchor: true,
      marginRects: o.marginRects || null,
      label: 'Look up',
      className: 'word-panel word-leaf',
      snapSelector: '.lw-entry',
      head: typedMode ? [field, language] : [headOf(null, cleaned), language],
      focus: typedMode ? field : true,
      from,
      coexist: typeof o.coexist === 'function' ? Boolean(o.coexist()) : Boolean(o.coexist),
      ignoreOutside: (target) => Boolean(target.closest?.('.selbar')),
      onKey: (e) => {
        const alt = altKey(e);
        if (alt === 'w') { e.preventDefault(); e.stopPropagation(); close(); return true; }
        const inInput = e.target === field || e.target?.matches?.('input, textarea, [contenteditable]');
        const backPress = (isMac && e.metaKey && !e.ctrlKey && !e.altKey && e.key === '[')
          || (!inInput && ((e.altKey && e.key === 'ArrowLeft') || e.key === 'Backspace'));
        if (history.length && backPress) {
          e.preventDefault(); e.stopPropagation(); stepBack({ fromKeys: true }); return true;
        }
        if (!e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'w' && e.target !== field) {
          e.preventDefault(); e.stopPropagation(); close(); return true;
        }
        if (e.key === 'Enter' && e.target === field) { e.preventDefault(); e.stopPropagation(); ask(field.value, { focusBody: true }); return true; }
        if (document.activeElement === leaf?.bodyEl) {
          if (e.key === 'Escape' && walkEl) {
            e.preventDefault(); e.stopPropagation(); clearWalk(); return true;
          }
          if (!e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey) {
            if (e.key === 'ArrowLeft' || e.key === 'ArrowRight' || e.key === 'ArrowUp' || e.key === 'ArrowDown' || (walkEl && (e.key === 'Home' || e.key === 'End'))) {
              if (stepWalk(e.key)) { e.preventDefault(); e.stopPropagation(); return true; }
            }
            if (e.key === 'Enter' && walkEl) {
              e.preventDefault(); e.stopPropagation();
              const target = cleanWord(walkEl.dataset.w || walkEl.textContent || '');
              const idx = walkableWords().indexOf(walkEl);
              if (target && target.length >= 2 && target.toLowerCase() !== current) followRef(target, { walkIndex: idx });
              return true;
            }
          }
        }
        return false;
      },
      onClose: ({ outside, leaving, from: backEl }) => {
        if (leaf) quietLeaves.delete(leaf.el);
        clearWalk();
        pendingRestore = null;
        leaf = null;
        asked++;
        current = '';
        history = [];
        o.light('');
        o.onClose(leaving ? null : backEl, { outside });
      },
    });
    quietLeaves.add(leaf.el);
    leaf.el.classList.toggle('lw-quiet-focus', !lastInputKey);
    leaf.el.append(walkLive);
    leaf.bodyEl.classList.add('lw-list');
    leaf.bodyEl.setAttribute('tabindex', '0');
    leaf.bodyEl.setAttribute('role', 'group');
    leaf.bodyEl.setAttribute('aria-label', 'Meanings');
    leaf.bodyEl.addEventListener('pointerdown', () => { if (walkEl) clearWalk(); });
    leaf.bodyEl.addEventListener('blur', () => { if (walkEl) clearWalk(); });
    leaf.bodyEl.addEventListener('click', (e) => {
      const wEl = e.target.closest?.('.lw-w');
      if (wEl) {
        const sel = getSelection();
        if (e.detail && sel?.toString().trim() && leaf.bodyEl.contains(sel.anchorNode)) return;
        const target = cleanWord(wEl.dataset.w || wEl.textContent || '');
        if (target && target.length >= 2 && target.toLowerCase() !== current) followRef(target, { walkIndex: walkableWords().indexOf(wEl) });
        return;
      }
      if (e.target.closest?.('button, a')) return;
    });

    if (cleaned) ask(cleaned);
    else leaf.place();
  }

  function close(leaving = false) {
    if (!leaf) return;
    leaf.close({ reason: 'api', leaving });
  }

  return {
    get el() { return leaf?.el || null; },
    show,
    close,
    get open() { return Boolean(leaf?.open); },
    get word() { return current; },
    resize() { leaf?.place({ refit: true }); syncPronWrap(); },
    destroy() { leaf?.destroy(); leaf = null; },
  };
}
