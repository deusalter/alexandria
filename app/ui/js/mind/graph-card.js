/* What the app writes around a graph: Find, at its foot, and the card of the thing or the link you chose.
   The drawing itself is a page of its own; ui/graphs/hosted.js says what they tell each other. */
import { A, agentName, api, chapterOf, isChapter, provLabel } from '../archive.js';
import { h } from '../dom.js';
import { inlineMarkdownHtml, plainLine } from '../plain-markdown.js';
import { announce } from '../pieces.js';
import { timelineOf } from '../places/graph.js';
import { hrefFor, openTarget } from '../router.js';
import { capitals } from '../script.js';
import { join, readFor } from './join.js';

const THING = {
  work: 'book',
  author: 'author',
  passage: 'passage',
  note: 'note',
  memory: 'memory',
  scene: 'chapter',
  character: 'character',
  motif: 'motif',
  hypothesis: 'hypothesis',
  discovery: 'discovery',
};
const TIE = {
  annotates: 'note',
  wrote: 'author',
  contains: 'in',
  echoes: 'echoes',
  cites: 'cites',
  recalls: 'recalls',
  drafts: 'drafts',
  links: 'links',
  mentions: 'mentions',
  inferred: 'related',
  bridges: 'echoes',
};
const FEW = 7;
const AGENTS = ['claude', 'codex', 'antigravity'];
const GUESSED = ['inferred', 'bridges', 'echoes'];

/** Where a thing in the graph opens, if there is anything behind its name. */
export function addressOf(id) {
  const type = id && A.typeOf(id);
  if (id && id.startsWith('note:')) return hrefFor(id);
  if (isChapter(id) || chapterOf(id) || type === 'passage') return hrefFor(id); // its words may not be here yet
  if (!type || !A.get(id)) return null;
  return ['work', 'character'].includes(type) ? openTarget(id) : hrefFor(id);
}
/* It, what it stands in, and the book of that. A chapter not read yet goes by an id made from its book's. */
const within = id => {
  const all = [];
  for (let x = A.get(id) || A.works.find(w => id.startsWith('t-' + w.id.slice(2) + '-')); x && all.length < 4; x = A.get(x.workId || x.textId || x.manuscriptId)) all.push(x);
  return all;
};
/* The colour of the binding it is in. */
const cloth = id => (id.startsWith('note:') ? 'var(--p-you)' : within(id).find(x => x.spineColor)?.spineColor || null);
/* Its year as the book says it, "c. 370 BC", else in figures. */
const yearOf = n => within(n.id).find(x => x.yearLabel && x.year === n.year)?.yearLabel || (n.year < 0 ? `${-n.year} BC` : n.year);
/* A chapter goes by "Its book · Its name": the book is said small, above. */
const split = n => {
  const raw = plainLine(n.title, { ellipsis: false });
  const at = raw.indexOf(' · ');
  return at > 0 && A.typeOf(n.id) !== 'work' ? [raw.slice(0, at), raw.slice(at + 3)] : [null, raw];
};
const folderOf = n => {
  if (n.kind !== 'note') return null;
  if (n.folder) return String(n.folder).replaceAll('/', ' › ');
  if (typeof n.id === 'string' && n.id.startsWith('note:')) {
    const parts = n.id.slice(5).split('/');
    if (parts.length > 1) return parts.slice(0, -1).join(' › ');
  }
  return null;
};
const kindOf = n =>
  [isChapter(n.id) ? 'chapter' : THING[n.kind] || n.kind, n.by === 'book' ? null : provLabel(n.by), yearOf(n)].filter(Boolean).join(' · ');
const above = n => {
  if (split(n)[0]) return [split(n)[0], yearOf(n)].filter(Boolean).join(' · ');
  const folder = folderOf(n);
  if (folder) return [folder, n.by === 'book' ? null : provLabel(n.by), yearOf(n)].filter(Boolean).join(' · ');
  return kindOf(n);
};
/* Why two things are tied. An agent's words look like that agent's and carry its name. */
const said = (why, by, kind) =>
  AGENTS.includes(by)
    ? [
        h('div', { class: 'th-say mk-agent' + (GUESSED.includes(kind) ? ' mk-inferred' : ''), 'data-agent': by }, h('p', { html: inlineMarkdownHtml(why, { ellipsis: false }) })),
        h('div', { class: 'th-by' }, h('span', { class: 'mk-name', 'data-agent': by }, agentName(by))),
      ]
    : h('p', { html: inlineMarkdownHtml(why, { ellipsis: false }) });

/** stage: where to stand. tell(message): speaks to the drawing. */
export function graphCard(stage, tell, opts = {}) {
  const card = h('div', { class: 'gc even', hidden: true });
  stage.append(card);
  setTimeout(() => import('../morning.js'), 1200); // the first words of a note are found there
  new ResizeObserver(() => over && over.settle()).observe(stage);
  // A title is as large as its longest word lets it be: measured as it is drawn, and again when its face has come.
  const fit = () => {
    for (const t of card.querySelectorAll('.gc-head h2, .gc-name'))
      for (const size of ['', 'long', 'longer']) {
        t.dataset.size = size;
        if (t.scrollWidth <= t.clientWidth) break;
      }
    if (document.fonts.status === 'loading') document.fonts.ready.then(fit);
  };
  new ResizeObserver(fit).observe(card);
  let over = null,
    from = null, // the thing you came to a link from: it stands on top
    cur = null,  // { type: 'node', id, node } | { type: 'link', link, from } | { type: 'strait', strait } | { type: 'orphans', nodes, total } | null
    trail = [],  // node ids walked through, for ArrowLeft back-stepping
    walking = false, // whether the next selection came from a keyboard walk
    seq = 0, // guards async card opens so an older note fetch never overwrites a newer selection
    localTarget = null, // { id, depth: 1|2 } when Atlas local graph is active
    side = 'right'; // 'right' by default, flips to 'left' so the card never opens over a pressed spot

  const setSide = next => {
    if (next === side) return;
    side = next;
    card.classList.toggle('gc-left', side === 'left');
    opts.onSide?.(side);
  };
  const placeBeside = at => {
    if (!at || !Number.isFinite(at.x) || !Number.isFinite(at.y)) {
      setSide('right');
      return;
    }
    card.classList.remove('gc-left');
    const sr = stage.getBoundingClientRect();
    const cr = card.getBoundingClientRect();
    const pad = 18;
    const coversRight =
      cr.width > 0 &&
      at.x >= cr.left - sr.left - pad &&
      at.x <= cr.right - sr.left + pad &&
      at.y >= cr.top - sr.top - pad &&
      at.y <= cr.bottom - sr.top + pad;
    const nextSide = coversRight ? 'left' : 'right';
    card.classList.toggle('gc-left', nextSide === 'left');
    if (nextSide !== side) {
      side = nextSide;
      opts.onSide?.(side);
    }
  };

  const listIndex = () => (typeof opts.index === 'function' ? opts.index() : []) || [];
  const pushTrail = id => { if (id && trail.at(-1) !== id) trail.push(id); if (trail.length > 40) trail.shift(); };
  const visitNode = (id, { record = true, key = false } = {}) => {
    if (!id) return false;
    if (record && cur?.type === 'node' && cur.id !== id) pushTrail(cur.id);
    if (key) walking = true;
    tell({ op: 'go', id });
    return true;
  };
  const visitLink = (linkId, { key = false } = {}) => {
    if (linkId == null) return false;
    if (cur?.type === 'node') pushTrail(cur.id);
    if (key) walking = true;
    tell({ op: 'link', id: linkId });
    return true;
  };
  const stepHub = dir => {
    const hubs = listIndex();
    if (!hubs.length) return false;
    const atId = cur?.type === 'node' ? cur.id : cur?.type === 'link' ? from : null;
    const i = hubs.findIndex(x => x.id === atId);
    const next = i < 0 ? (dir < 0 ? hubs.length - 1 : 0) : (i + dir + hubs.length) % hubs.length;
    trail = [];
    return visitNode(hubs[next].id, { record: false, key: true });
  };
  const surface = () => (!card.hidden ? card : over);
  const focusables = () => {
    const box = surface();
    return box ? [...box.querySelectorAll('button:not([disabled]), a[href], [tabindex="0"]')].filter(el => el.getClientRects().length) : [];
  };
  const atFoot = a => a?.closest?.('.gfoot') != null;

  /* parts, what Enter does next if you are not somewhere else, as in the drawing or in Ask, and what this is in words.
     The words name the group the focus goes into, so they are said once and before the button; if the focus stays
     where it is, they are announced. first: a moment to wait, when something else is about to stand here instead. */
  const show = (parts, next, words, whole = words, first = null, { refresh = false, at = null } = {}) => {
    const ae = document.activeElement;
    const here = refresh
      ? card.contains(ae) || (over && over.contains(ae))
      : walking || !ae || ae === document.body || ae.id === 'main' || ae === stage || card.contains(ae) || (over && over.contains(ae)) || atFoot(ae);
    // On a live refresh, remember scroll inside .gc-ties, expanded groups, and the exact focused control.
    let saved = null;
    if (refresh && !card.hidden) {
      const tiesEl = card.querySelector('.gc-ties');
      const expandedWords = new Set();
      const expandedGroups = new Set();
      if (tiesEl) {
        const hadWordAll = new Set([...tiesEl.querySelectorAll('li[hidden][data-word]')].map(x => x.dataset.word));
        for (const li of tiesEl.querySelectorAll('li[data-word]:not([hidden])')) {
          if (!hadWordAll.has(li.dataset.word)) expandedWords.add(li.dataset.word);
        }
        const hadGroupAll = new Set([...tiesEl.querySelectorAll('li[hidden][data-group]')].map(x => x.dataset.group));
        for (const li of tiesEl.querySelectorAll('li[data-group]:not([hidden])')) {
          if (!hadGroupAll.has(li.dataset.group)) expandedGroups.add(li.dataset.group);
        }
      }
      let focusKey = null;
      if (card.contains(ae)) {
        if (ae.matches('.main')) focusKey = { kind: 'main' };
        else if (ae.matches('.gc-end')) focusKey = { kind: 'end', id: ae.dataset.id || '', idx: [...card.querySelectorAll('.gc-end')].indexOf(ae) };
        else if (ae.closest?.('.gc-ties')) {
          const allTies = [...card.querySelectorAll('.gc-ties button')];
          focusKey = {
            kind: 'tie',
            tieId: ae.dataset.tieId || '',
            toId: ae.dataset.toId || '',
            text: ae.textContent.trim(),
            idx: allTies.indexOf(ae),
          };
        } else {
          focusKey = { kind: 'idx', idx: focusables().indexOf(ae) };
        }
      }
      saved = {
        cardScroll: card.scrollTop,
        tiesScroll: tiesEl ? tiesEl.scrollTop : 0,
        expandedWords,
        expandedGroups,
        focusKey,
      };
    }
    walking = false;
    if (over) over.remove();
    over = null;
    card.replaceChildren(h('div', { class: 'gc-in', role: 'group', 'aria-label': words }, parts));
    card.hidden = false;
    if (saved) {
      const nextTies = card.querySelector('.gc-ties');
      if (nextTies) {
        for (const w of saved.expandedWords) {
          const hidden = [...nextTies.querySelectorAll('li[hidden][data-word]')].filter(x => x.dataset.word === w);
          if (hidden.length) {
            for (const x of hidden) x.hidden = false;
            const last = hidden[hidden.length - 1];
            if (last?.nextElementSibling?.classList.contains('gc-all')) last.nextElementSibling.remove();
          }
        }
        for (const g of saved.expandedGroups) {
          const hidden = [...nextTies.querySelectorAll('li[hidden][data-group]')].filter(x => x.dataset.group === g);
          if (hidden.length) {
            for (const x of hidden) x.hidden = false;
            const last = hidden[hidden.length - 1];
            if (last?.nextElementSibling?.classList.contains('gc-all')) last.nextElementSibling.remove();
          }
        }
      }
      fit();
      card.scrollTop = saved.cardScroll;
      if (nextTies) nextTies.scrollTop = saved.tiesScroll;
    } else {
      card.scrollTop = 0;
      fit();
      placeBeside(at);
    }
    if (!here) return void (refresh || announce(whole));
    let el = null;
    if (saved?.focusKey) {
      const fk = saved.focusKey;
      if (fk.kind === 'main') el = card.querySelector('.main');
      else if (fk.kind === 'end') {
        const ends = [...card.querySelectorAll('.gc-end')];
        el = ends.find(b => fk.id && b.dataset.id === fk.id) || ends[Math.min(Math.max(0, fk.idx), ends.length - 1)] || null;
      } else if (fk.kind === 'tie') {
        const btns = [...card.querySelectorAll('.gc-ties button')];
        el =
          (fk.tieId && btns.find(b => b.dataset.tieId === fk.tieId)) ||
          (fk.toId && btns.find(b => b.dataset.toId === fk.toId)) ||
          (fk.text && btns.find(b => b.textContent.trim() === fk.text)) ||
          btns[Math.min(Math.max(0, fk.idx), btns.length - 1)] ||
          null;
      } else if (fk.kind === 'idx') {
        const items = focusables();
        el = items[Math.min(Math.max(0, fk.idx), items.length - 1)] || null;
      }
    }
    el ||= card.querySelector(next) || focusables()[0];
    if (!first) return void el?.focus({ preventScroll: true });
    Promise.race([first, new Promise(r => setTimeout(r, 300))]).then(() => el.isConnected && !card.hidden && (lost() || atFoot(document.activeElement)) && el.focus({ preventScroll: true }));
  };
  const lost = () => { const a = document.activeElement; return !a || a === document.body || a.id === 'main' || a === stage; };
  const open = n => {
    // An archived connection still opens its two passages here in the graph.
    if (n.kind === 'discovery' && n.ties?.length) return h('button', { type: 'button', class: 'mbt main', onclick: () => visitLink(n.ties[0].id, { key: true }) }, 'Open');
    const hash = addressOf(n.id);
    return hash && h('button', { type: 'button', class: 'mbt main', onclick: () => opts.openNode(hash, n.id) }, 'Open');
  };
  const end = n =>
    h(
      'button',
      { type: 'button', class: 'gc-end', 'data-id': n.id, style: { '--cloth': cloth(n.id) || 'transparent' }, onclick: () => visitNode(n.id, { record: false, key: true }) },
      h('span', { class: 'gc-kind' }, above(n)),
      h('span', { class: 'gc-name', ...capitals(split(n)[1]) }, split(n)[1]),
    );

  /* What it is tied to: other books first, then what stands inside it, in its own order. The word for
     a tie is said once, as in an index. A thing it holds or lies in is simply gone to; any other tie is shown whole. */
  function tiesOf(n) {
    const inside = t => t.kind === 'contains' && !t.marked;
    const at = new Map(n.ties.map(t => [t, addressOf(t.to.id) || '']));
    const ties = [
      ...n.ties.filter(t => !inside(t) && !t.marked).sort((a, b) => Object.keys(TIE).indexOf(a.kind) - Object.keys(TIE).indexOf(b.kind) || !!a.named - !!b.named),
      ...n.ties.filter(t => t.marked).sort((a, b) => at.get(a).localeCompare(at.get(b), 'en', { numeric: true })),
      ...n.ties.filter(inside).sort((a, b) => at.get(a).localeCompare(at.get(b), 'en', { numeric: true })),
    ];
    const book = (split(n)[0] || plainLine(n.title, { ellipsis: false })) + ' · ';
    const short = title => {
      const clean = plainLine(title, { ellipsis: false });
      return clean.startsWith(book) ? clean.slice(book.length) : clean;
    };
    const word = t => (t.marked ? 'marked' : t.named ? 'named in' : !inside(t) ? TIE[t.kind] || t.kind : n.kind === 'work' || n.kind === 'author' ? 'holds' : 'in');
    let last = '';
    const many = new Map(); // how many of each word: of a long list only the first are shown until you ask
    for (const t of ties) many.set(word(t), (many.get(word(t)) || 0) + 1);
    const named = new Map(); // two of one name say which file each is
    for (const t of ties) named.set(word(t) + short(t.to.title), (named.get(word(t) + short(t.to.title)) || 0) + 1);
    let nth = 0;
    const all = (w, count) =>
      h('li', { class: 'gc-all' }, h('button', {
        type: 'button',
        onclick: e => {
          const li = e.currentTarget.parentElement, list = [...li.parentElement.querySelectorAll('li[hidden]')].filter(x => x.dataset.word === w);
          for (const x of list) x.hidden = false;
          list[0]?.querySelector('button').focus({ preventScroll: true });
          li.remove();
        },
      }, h('span', { class: 'gc-tie same', 'aria-hidden': 'true' }), h('span', { class: 'gc-kind' }, `${count} more`)));
    const more = n.tied > ties.length ? `and ${n.tied - ties.length} more` : null;
    const row = (t, i) => {
      const w = word(t),
        first = w !== last;
      last = w;
      nth = first ? 1 : nth + 1;
      const toShort = short(t.to.title), long = many.get(w) > FEW * 1.5, where = named.get(w + toShort) > 1 && t.to.id.startsWith('note:') && t.to.id.slice(5).replace(/\.md$/i, '').split('/').slice(-2).join(' › ');
      const li = h(
        'li',
        { class: first ? 'first' : null, hidden: long && nth > FEW, 'data-word': w },
        h(
          'button',
          {
            type: 'button',
            'aria-label': `${w}: ${toShort}${where ? ', ' + where : ''}`,
            'aria-description': i === ties.length - 1 ? more : null, // the line below it cannot take the focus
            'data-tie-id': t.id,
            'data-discovery': t.discovery || null,
            'data-to-id': t.to.id,
            'data-inside': inside(t) ? '1' : '',
            onclick: () => (inside(t) || t.marked ? visitNode(t.to.id, { key: true }) : visitLink(t.id, { key: true })),
          },
          h('span', { class: 'gc-tie' + (first ? '' : ' same'), 'aria-hidden': 'true' }, w),
          h('span', { class: 'gc-to', 'aria-hidden': 'true' }, toShort, where && h('span', { class: 'gc-where' }, where)),
        ),
      );
      return long && nth === many.get(w) ? [li, all(w, nth - FEW)] : li;
    };
    return h(
      'ul',
      { class: 'gc-ties' },
      ties.map(row),
      more && h('li', { class: 'gc-kind' }, more),
    );
  }

  /** Fetch the first passage of a note cleanly (returns plain text or null). */
  async function fetchBegins(n) {
    if (!n.id.startsWith('note:')) return null;
    try {
      const [got, { passageIn }] = await Promise.all([
        api('GET', '/api/notes/file?path=' + encodeURIComponent(n.id.slice(5))).catch(() => null),
        import('../morning.js'),
      ]);
      const words = got?.note?.content && passageIn(got.note.content);
      return words ? plainLine(words, { maxWords: 36, maxChars: 240 }) : null;
    } catch {
      return null;
    }
  }

  function stepKey(key) {
    if (key === 'PageDown') return stepHub(1);
    if (key === 'PageUp') return stepHub(-1);
    const box = surface();
    if (!box || !cur) {
      if (key === 'ArrowDown' || key === 'ArrowRight') return stepHub(1);
      if (key === 'ArrowUp' || key === 'ArrowLeft') return stepHub(-1);
      return false;
    }
    const items = focusables();
    const ae = document.activeElement;
    const idx = items.indexOf(ae);
    if (key === 'ArrowDown' || key === 'ArrowUp') {
      if (!items.length) return false;
      const dir = key === 'ArrowDown' ? 1 : -1;
      const next = idx < 0 ? (dir > 0 ? 0 : items.length - 1) : (idx + dir + items.length) % items.length;
      items[next].focus();
      items[next].scrollIntoView({ block: 'nearest' });
      return true;
    }
    if (key === 'ArrowRight') {
      if (cur.type === 'node') {
        const tieBtn = ae && ae.closest?.('.gc-ties button');
        if (tieBtn) {
          tieBtn.click();
          return true;
        }
        const firstTie = card.querySelector('.gc-ties button');
        if (firstTie) {
          firstTie.focus();
          firstTie.scrollIntoView({ block: 'nearest' });
          return true;
        }
        if (items.length && idx < 0) {
          items[0].focus();
          return true;
        }
        return stepHub(1);
      }
      if (cur.type === 'strait' || cur.type === 'orphans') {
        const btn = ae && ae.closest?.('.gc-ties button');
        if (btn) {
          btn.click();
          return true;
        }
        const first = card.querySelector('.gc-ties button');
        if (first) {
          first.focus();
          first.scrollIntoView({ block: 'nearest' });
          return true;
        }
        return false;
      }
      if (cur.type === 'link') {
        const endBtn = ae && ae.closest?.('.gc-end');
        if (endBtn) {
          endBtn.click();
          return true;
        }
        if (cur.to) return visitNode(cur.to, { record: false, key: true });
      }
      return false;
    }
    if (key === 'ArrowLeft') {
      if (cur.type === 'strait' || cur.type === 'orphans') {
        const btn = ae && ae.closest?.('.gc-ties button');
        if (btn) {
          btn.click();
          return true;
        }
        const first = card.querySelector('.gc-ties button');
        if (first) {
          first.focus();
          first.scrollIntoView({ block: 'nearest' });
          return true;
        }
        return false;
      }
      if (cur.type === 'link') {
        const prev = trail.pop() || cur.from || from;
        if (prev) return visitNode(prev, { record: false, key: true });
      }
      if (cur.type === 'node') {
        const tieBtn = ae && ae.closest?.('.gc-ties button');
        const mainBtn = card.querySelector('.gc-head .main');
        if (tieBtn && mainBtn) {
          mainBtn.focus({ preventScroll: true });
          return true;
        }
        const prev = trail.pop();
        if (prev) return visitNode(prev, { record: false, key: true });
        return stepHub(-1);
      }
      return false;
    }
    return false;
  }

  return {
    stepKey,
    /** How much of the drawing it covers, from its side, in pixels. */
    room() {
      const s = getComputedStyle(card);
      const inset = card.classList.contains('gc-left') ? parseFloat(s.left) : parseFloat(s.right);
      return Math.round(parseFloat(s.width) + 2 * (Number.isFinite(inset) ? inset : 24)) || 0;
    },
    side: () => side,
    close() {
      seq++;
      const was = !card.hidden || !!over;
      const hadFocus = card.contains(document.activeElement) || (over && over.contains(document.activeElement));
      if (over) over.remove();
      over = null;
      cur = null;
      trail = [];
      walking = false;
      localTarget = null;
      card.hidden = true;
      setSide('right');
      if (was && hadFocus && typeof opts.onCloseFocus === 'function') opts.onCloseFocus();
      return was;
    },
    node(n, { refresh = false, at = null, localDepth = 0 } = {}) {
      const token = ++seq;
      from = n.id;
      cur = { type: 'node', id: n.id, node: n };
      if (!refresh) localTarget = localDepth > 0 ? { id: n.id, depth: localDepth } : (localTarget?.id === n.id ? localTarget : null);
      const tied = n.tied || (n.ties || []).length;
      const words = [split(n)[1], above(n), tied ? `${tied} ${tied === 1 ? 'tie' : 'ties'}` : 'no ties'].join(', ');
      const localActs = () => {
        if (!opts.canLocal?.() || !tied || n.kind === 'discovery') return [];
        const activeDepth = localTarget?.id === n.id ? localTarget.depth : 0;
        if (!activeDepth) {
          return [h('button', {
            type: 'button',
            class: 'mbt gc-around',
            onclick: () => tell({ op: 'local', id: n.id, depth: 1 }),
          }, 'Around')];
        }
        return [1, 2].map(d =>
          h('button', {
            type: 'button',
            class: 'mbt gc-step' + (activeDepth === d ? ' on' : ''),
            'data-depth': String(d),
            'aria-pressed': String(activeDepth === d),
            onclick: () => tell({ op: 'local', id: n.id, depth: activeDepth === d ? 0 : d }),
          }, d === 1 ? '1 step' : '2 steps'),
        );
      };
      const openNow = (firstWords, slot = null) => {
        if (token !== seq) return;
        const openBtn = open(n);
        const aroundBtns = localActs();
        const acts = openBtn || aroundBtns.length ? h('div', { class: 'gc-acts' }, openBtn, ...aroundBtns) : null;
        const head = h(
          'header',
          { class: 'gc-head' },
          h('span', { class: 'gc-kind' }, above(n)),
          h('h2', capitals(split(n)[1]), split(n)[1]),
          slot || (firstWords ? h('p', { class: 'gc-words' }, firstWords) : null),
          acts,
        );
        card.style.setProperty('--cloth', n.id.startsWith('note:') ? 'transparent' : cloth(n.id) || 'transparent');
        show([head, tiesOf(n)], '.main', words, words, null, { refresh, at });
      };
      if (!n.id.startsWith('note:')) return void openNow(null);
      // Ask for the note's first words at once; wait up to 250 ms before showing the card.
      // If slower, reserve a fixed four-line room and fade the words in there so nothing below moves.
      const wordsP = fetchBegins(n);
      Promise.race([
        wordsP.then(text => ({ ready: true, text })),
        new Promise(r => setTimeout(() => r({ ready: false, text: null }), 250)),
      ]).then(({ ready, text }) => {
        if (token !== seq) return;
        if (ready) return void openNow(text);
        const slot = h('p', { class: 'gc-words gc-words-hold', 'aria-hidden': 'true' });
        openNow(null, slot);
        wordsP.then(late => {
          if (token !== seq || !slot.isConnected || !late) return;
          slot.textContent = late;
          slot.removeAttribute('aria-hidden');
          slot.classList.add('arrived');
        });
      });
    },
    /** A link: both ends, and why. One that is a discovery is shown with both passages. */
    link(l, { refresh = false } = {}) {
      seq++;
      const found = l.discovery && (A.discoveries || []).find(d => d.id === l.discovery);
      card.style.setProperty('--cloth', 'transparent');
      const [top, foot] = l.target.id === from ? [l.target, l.source] : [l.source, l.target];
      cur = { type: 'link', link: l, from: top.id, to: foot.id };
      const why = h(
        'div',
        { class: 'gc-why', 'data-tie': l.kind, 'data-agent': AGENTS.includes(l.by) ? l.by : null },
        said(l.why || TIE[l.kind] || l.kind, l.by, l.kind),
      );
      const endName = n => {
        const [book, title] = split(n);
        return book ? `${title} (${book})` : title;
      };
      const who = AGENTS.includes(l.by) ? agentName(l.by) + ': ' : '';
      const tie = TIE[l.kind] || l.kind;
      const pages = found && readFor(found.nodes);
      // Coming from one end you have heard it, and the button says the other: what is new is why.
      show([end(top), why, end(foot)], '.gc-why + .gc-end', l.why ? who + l.why : tie, `${endName(top)} ${tie} ${endName(foot)}.${l.why ? ` ${who}${l.why}` : ''}`, pages, { refresh });
      if (!found) return;
      // Its two pages may have to be brought first; meanwhile the card says why.
      pages.then(() => {
        if (!why.isConnected || card.hidden) return;
        const footHref = addressOf(foot.id);
        const href = footHref || addressOf(top.id);
        const openId = footHref ? foot.id : top.id;
        const open = href ? h('a', {
          class: 'mbt main',
          href,
          onclick: (e) => {
            if (e.button || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey || typeof opts.openNode !== 'function') return;
            e.preventDefault();
            opts.openNode(href, openId);
          },
        }, 'Open') : h('span', { tabindex: -1 }, found.title);
        const here = lost() || card.contains(document.activeElement) || atFoot(document.activeElement);
        over = join(found, { below: [h('div', { class: 'th-acts' }, open)] });
        over.classList.add('gc-over');
        over.setAttribute('role', 'group');
        over.setAttribute('aria-label', [found.title, `${agentName(found.agent)}: ${found.thesis}`].filter(Boolean).join('. '));
        over.querySelector('.th-title')?.setAttribute('aria-level', '2');
        // Its two passages, each with its book and chapter, cannot take the focus either: they are heard with the way to them,
        // first the one you came from and last the one that → leads to.
        const place = i => (found.nodes[i].ref === foot.id ? 1 : found.nodes[i].ref === top.id ? -1 : 0);
        const passages = [...over.querySelectorAll('.leaf')]
          .map((l, i) => ({ at: place(i), said: [`“${l.words.textContent.trim()}”`, ...['.lf-book', '.lf-chapter'].map(c => l.querySelector(c).textContent)].filter(Boolean).join(', ') }))
          .sort((a, b) => a.at - b.at);
        open.setAttribute('aria-description', passages.map(p => p.said).join('. '));
        card.hidden = true;
        stage.append(over);
        over.settle();
        if (here) open.focus({ preventScroll: true });
      });
    },
    /** What connects two lands: the notes that tie them, and the ties between them. */
    strait(s, { refresh = false } = {}) {
      seq++;
      from = null;
      cur = { type: 'strait', strait: s };
      card.style.setProperty('--cloth', 'transparent');
      const tieWords = `${s.edgeCount} ${s.edgeCount === 1 ? 'tie' : 'ties'}`;
      const noteWords = `${s.nodeCount} ${s.nodeCount === 1 ? 'note' : 'notes'}`;
      const title = `${s.a.name}\u00A0— ${s.b.name}`;
      const head = h(
        'header',
        { class: 'gc-head' },
        h('span', { class: 'gc-kind' }, `${tieWords} · ${noteWords}`),
        h('h2', capitals(title), title),
      );
      const expandGroup = (group, count) =>
        h('li', { class: 'gc-all' }, h('button', {
          type: 'button',
          onclick: e => {
            const li = e.currentTarget.parentElement, list = [...li.parentElement.querySelectorAll('li[hidden]')].filter(x => x.dataset.group === group);
            for (const x of list) x.hidden = false;
            list[0]?.querySelector('button').focus({ preventScroll: true });
            li.remove();
          },
        }, h('span', { class: 'gc-tie same', 'aria-hidden': 'true' }), h('span', { class: 'gc-kind' }, `${count} more`)));
      const rows = [];
      const noteList = s.nodes || [];
      const longNotes = noteList.length > FEW * 1.5;
      noteList.forEach((n, idx) => {
        const countLabel = `${n.cross} ${n.cross === 1 ? 'tie' : 'ties'}`;
        const label = split(n)[1];
        rows.push(
          h(
            'li',
            { class: idx === 0 ? 'first' : null, hidden: longNotes && idx >= FEW, 'data-group': 'notes' },
            h(
              'button',
              {
                type: 'button',
                'aria-label': `${label}, ${n.landName}, ${countLabel}`,
                'data-to-id': n.id,
                onclick: () => visitNode(n.id, { record: false, key: true }),
              },
              h('span', { class: 'gc-tie', 'aria-hidden': 'true' }, countLabel),
              h('span', { class: 'gc-to', 'aria-hidden': 'true' }, label, h('span', { class: 'gc-where' }, n.landName)),
            ),
          ),
        );
        if (longNotes && idx === noteList.length - 1) rows.push(expandGroup('notes', noteList.length - FEW));
      });
      const tieList = s.ties || [];
      const longTies = tieList.length > FEW * 1.5;
      let lastWord = '';
      tieList.forEach((t, idx) => {
        const w = TIE[t.kind] || t.kind;
        const first = w !== lastWord;
        lastWord = w;
        const text = `${split(t.source)[1]} — ${split(t.target)[1]}`;
        rows.push(
          h(
            'li',
            { class: idx === 0 || first ? 'first' : null, hidden: longTies && idx >= FEW, 'data-group': 'ties' },
            h(
              'button',
              {
                type: 'button',
                'aria-label': `${w}: ${text}`,
                'data-tie-id': t.id,
                onclick: () => visitLink(t.id, { key: true }),
              },
              h('span', { class: 'gc-tie' + (first || idx === 0 ? '' : ' same'), 'aria-hidden': 'true' }, w),
              h('span', { class: 'gc-to', 'aria-hidden': 'true' }, text),
            ),
          ),
        );
        if (longTies && idx === tieList.length - 1) rows.push(expandGroup('ties', tieList.length - FEW));
      });
      const words = `${title}, ${tieWords}, ${noteWords}`;
      show([head, h('ul', { class: 'gc-ties' }, rows)], '.gc-ties button', words, words, null, { refresh });
    },
    /** Notes with no links or mentions: clickable list to jump straight to any standalone note. */
    orphans(list, total, { refresh = false } = {}) {
      seq++;
      from = null;
      localTarget = null;
      cur = { type: 'orphans', nodes: list, total };
      card.style.setProperty('--cloth', 'transparent');
      const count = total ?? list.length;
      const countWords = count === 0 ? 'none' : `${count} ${count === 1 ? 'note' : 'notes'}`;
      const head = h(
        'header',
        { class: 'gc-head' },
        h('span', { class: 'gc-kind' }, countWords),
        h('h2', capitals('Standing alone'), 'Standing alone'),
      );
      const rows = list.length
        ? list.map((n, idx) =>
            h(
              'li',
              { class: idx === 0 ? 'first' : null },
              h(
                'button',
                {
                  type: 'button',
                  'data-to-id': n.id,
                  onclick: () => visitNode(n.id, { record: false, key: true }),
                },
                h('span', { class: 'gc-tie', 'aria-hidden': 'true' }, idx === 0 ? 'alone' : ''),
                h(
                  'span',
                  { class: 'gc-to', 'aria-hidden': 'true' },
                  split(n)[1],
                  folderOf(n) && h('span', { class: 'gc-where' }, folderOf(n)),
                ),
              ),
            ),
          )
        : [h('li', { class: 'gc-kind' }, 'Every note is tied to something')];
      const more = count > list.length ? h('li', { class: 'gc-kind' }, `and ${count - list.length} more`) : null;
      const words = `Standing alone, ${countWords}`;
      show([head, h('ul', { class: 'gc-ties' }, rows, more)], '.gc-ties button', words, words, null, { refresh });
    },
    setLocalDepth(id, depth) {
      localTarget = id && depth > 0 ? { id, depth } : null;
      if (cur?.type !== 'node' || card.hidden) return;
      const head = card.querySelector('.gc-head');
      const acts = head?.querySelector('.gc-acts');
      if (!acts || (id && cur.id !== id)) return;
      const n = cur.node;
      const tied = n.tied || (n.ties || []).length;
      if (!opts.canLocal?.() || !tied || n.kind === 'discovery') return;
      const activeDepth = localTarget?.id === n.id ? localTarget.depth : 0;
      const prevAe = document.activeElement;
      const wasStep = prevAe?.matches?.('.gc-around, .gc-step');
      const prevDepth = prevAe?.dataset?.depth || '';
      acts.querySelectorAll('.gc-around, .gc-step').forEach(el => el.remove());
      if (!activeDepth) {
        const btn = h('button', {
          type: 'button',
          class: 'mbt gc-around',
          onclick: () => tell({ op: 'local', id: n.id, depth: 1 }),
        }, 'Around');
        acts.append(btn);
        if (wasStep) btn.focus({ preventScroll: true });
      } else {
        const btns = [1, 2].map(d =>
          h('button', {
            type: 'button',
            class: 'mbt gc-step' + (activeDepth === d ? ' on' : ''),
            'data-depth': String(d),
            'aria-pressed': String(activeDepth === d),
            onclick: () => tell({ op: 'local', id: n.id, depth: activeDepth === d ? 0 : d }),
          }, d === 1 ? '1 step' : '2 steps'),
        );
        acts.append(...btns);
        if (wasStep) {
          const target = btns.find(b => b.dataset.depth === (prevDepth || String(activeDepth))) || btns[0];
          target?.focus({ preventScroll: true });
        }
      }
    },
  };
}

/** Find: opens at the foot of the graph. What you type lights up in the drawing and is listed above. */
const RECENT_DAYS = {
  today: 1,
  yesterday: 2,
  'last week': 7,
  'this week': 7,
  'past week': 7,
  recent: 7,
  '7 days': 7,
  'last month': 30,
  'this month': 30,
  'past month': 30,
  '30 days': 30,
};
const ALONE_PHRASE = /^(?:alone|standing alone|stand alone|unlinked|orphans?|isolated|no links?|no ties?)$/;
const normQuery = s =>
  String(s || '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();

function recentIdsFrom(timeline, days) {
  const allDays = timeline?.timeline?.days || [];
  if (!allDays.length) return [];
  const today = new Date().toISOString().slice(0, 10);
  const latest = allDays[allDays.length - 1];
  const anchorStr = latest > today ? latest : today;
  const anchor = new Date(`${anchorStr}T00:00:00Z`);
  anchor.setUTCDate(anchor.getUTCDate() - Math.max(0, days - 1));
  const cutoff = anchor.toISOString().slice(0, 10);
  const nodeDay = new Map();
  const nodeOwn = new Map();
  const isOwn = n => n && (n.type === 'note' || n.type === 'memory' || n.type === 'scene');
  for (const n of timeline.nodes || []) {
    if (n.day && n.day >= cutoff) {
      nodeDay.set(n.id, n.day);
      nodeOwn.set(n.id, isOwn(n) ? 1 : 0);
    }
  }
  const nodes = timeline.nodes || [];
  for (const e of timeline.edges || []) {
    if (!e.day || e.day < cutoff) continue;
    for (const idx of [e.source, e.target]) {
      const n = nodes[idx];
      if (!n?.id) continue;
      const prev = nodeDay.get(n.id);
      if (!prev || e.day > prev) nodeDay.set(n.id, e.day);
      if (!nodeOwn.has(n.id)) nodeOwn.set(n.id, isOwn(n) ? 1 : 0);
    }
  }
  return [...nodeDay.entries()]
    .sort((a, b) => (nodeOwn.get(b[0]) || 0) - (nodeOwn.get(a[0]) || 0) || (b[1] > a[1] ? 1 : b[1] < a[1] ? -1 : 0))
    .map(([id]) => id);
}

export function graphFind(foot, tell) {
  let q = '',
    rows = [],
    lastTotal = 0,
    expanded = false,
    expandFocusIdx = -1,
    lastExtraIds = null,
    reqSeq = 0,
    bodyTimer = null,
    pendingAsync = false,
    announcedEmpty = false,
    timelineCache = null;
  const list = h('ul', { class: 'gfoot-hits', hidden: true });
  const box = h('input', {
    type: 'search',
    class: 'gfoot-find',
    placeholder: 'Find',
    'aria-label': 'Find in the graph',
    autocomplete: 'off',
    spellcheck: 'false',
  });
  const cancelAsync = () => {
    reqSeq++;
    pendingAsync = false;
    if (bodyTimer) {
      clearTimeout(bodyTimer);
      bodyTimer = null;
    }
  };
  const ask = (extraIds = null, limit = 0) => {
    const msg = { op: 'find', text: q };
    if (extraIds) msg.extraIds = extraIds;
    if (limit > 0) msg.limit = limit;
    tell(msg);
  };
  const runQuery = () => {
    cancelAsync();
    q = box.value.trim();
    expanded = false;
    expandFocusIdx = -1;
    lastExtraIds = null;
    if (!q) {
      announcedEmpty = false;
      ask();
      list.hidden = true;
      return;
    }
    const norm = normQuery(q);
    const windowDays = RECENT_DAYS[norm] || 0;
    if (windowDays > 0) {
      if (timelineCache) {
        lastExtraIds = recentIdsFrom(timelineCache, windowDays);
        ask(lastExtraIds);
      } else {
        const mySeq = ++reqSeq;
        pendingAsync = true;
        api('GET', timelineOf())
          .then(data => {
            timelineCache = data;
            if (mySeq !== reqSeq || q !== box.value.trim()) return;
            pendingAsync = false;
            lastExtraIds = recentIdsFrom(data, windowDays);
            ask(lastExtraIds);
          })
          .catch(() => {
            if (mySeq !== reqSeq) return;
            pendingAsync = false;
            ask();
          });
      }
      return;
    }
    ask();
    if (norm.length >= 3 && !ALONE_PHRASE.test(norm)) {
      const mySeq = ++reqSeq;
      pendingAsync = true;
      const runBody = (sync = false) => {
        api('GET', `/api/notes/list?limit=30&finder=notes${sync ? '&sync=1' : ''}&q=${encodeURIComponent(q)}`)
          .then(res => {
            if (mySeq !== reqSeq || q !== box.value.trim()) return;
            const ids = (res?.notes || []).filter(n => n?.path).map(n => `note:${n.path}`);
            if (ids.length) {
              pendingAsync = false;
              lastExtraIds = ids;
              ask(ids, expanded ? Math.max(lastTotal, rows.length) : 0);
            } else if (!sync && !rows.length) {
              // On a newly written archive whose watcher debounce hasn't flushed yet, one synced retry surfaces body hits.
              runBody(true);
            } else {
              pendingAsync = false;
              if (!rows.length && !list.hidden && !announcedEmpty) {
                announcedEmpty = true;
                announce('Nothing by that name');
              }
            }
          })
          .catch(() => {
            if (mySeq !== reqSeq) return;
            pendingAsync = false;
          });
      };
      bodyTimer = setTimeout(() => {
        bodyTimer = null;
        runBody(false);
      }, 150);
    }
  };
  box.addEventListener('input', runQuery);
  // Into the drawing: the list goes, what it lit stays lit. Back in the field, the list is there again.
  box.addEventListener('blur', () => setTimeout(() => (list.hidden ||= document.activeElement.tagName === 'IFRAME')));
  box.addEventListener('focus', () => (list.hidden = !q || !list.children.length));
  const choose = n => {
    cancelAsync();
    list.hidden = true;
    q = box.value = '';
    expanded = false;
    expandFocusIdx = -1;
    lastExtraIds = null;
    ask();
    tell({ op: 'go', id: n.id });
    box.blur();
  };
  const move = (e, from) => {
    const all = [...list.querySelectorAll('button')],
      step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (!step || !all.length) return;
    e.preventDefault();
    // The list stands above the box: up goes into it.
    const next = all[from < 0 ? (step < 0 ? all.length - 1 : 0) : from + step];
    (next || box).focus();
  };
  box.addEventListener('keydown', e => {
    move(e, -1);
    if (e.key === 'Enter' && rows[0]) {
      e.preventDefault();
      choose(rows[0]);
    }
  });
  list.addEventListener('keydown', e => move(e, [...list.querySelectorAll('button')].indexOf(document.activeElement)));
  const finding = h('div', { class: 'gfoot-finding' }, list, box);
  // Esc empties a search field without a word to anyone, and the app only leaves the field: here it closes Find.
  finding.addEventListener('keydown', e => {
    if (e.key !== 'Escape') return;
    e.preventDefault();
    find.close();
  });
  foot.prepend(finding);
  const subLabel = n => (n.kind === 'note' && n.folder ? n.folder.replaceAll('/', ' · ') : kindOf(n));
  const titleOf = n => {
    const clean = plainLine(n.title, { ellipsis: false });
    const at = n.kind === 'folder' ? clean.indexOf(' · ') : -1;
    if (at > 0) return h('span', { class: 'gc-to' }, h('span', { class: 'gc-pre' }, clean.slice(0, at + 3)), clean.slice(at + 3));
    return h('span', { class: 'gc-to' }, clean);
  };
  const renderList = (total, at = null) => {
    const shown = expanded ? rows : rows.slice(0, 9);
    const remaining = Math.max(0, total - shown.length);
    const openMore = () => {
      expanded = true;
      expandFocusIdx = shown.length;
      if (rows.length >= total) {
        renderList(total);
      } else {
        ask(lastExtraIds, total);
      }
    };
    const more = remaining > 0
      ? h('li', null, h('button', { type: 'button', class: 'gfoot-more', onclick: openMore }, `and ${remaining} more`))
      : null;
    list.replaceChildren(
      ...(shown.length
        ? [
            ...shown.map(n =>
              h(
                'li',
                null,
                h(
                  'button',
                  { type: 'button', onclick: () => choose(n) },
                  titleOf(n),
                  h('span', { class: 'gc-kind' }, subLabel(n)),
                ),
              ),
            ),
            ...(more ? [more] : []),
          ]
        : [h('li', { class: 'gc-kind' }, 'Nothing by that name')]),
    );
    list.hidden = false;
    if (expandFocusIdx >= 0) {
      const target = list.querySelectorAll('button')[expandFocusIdx];
      expandFocusIdx = -1;
      if (target) {
        target.focus({ preventScroll: true });
        target.scrollIntoView({ block: 'nearest' });
      }
    } else if (at) {
      (list.querySelectorAll('button')[shown.findIndex(n => n.id === at.id)] || box).focus();
    }
  };
  const find = {
    focus: () => box.focus(),
    replay() {
      if (!q) return;
      announcedEmpty = false;
      runQuery();
    },
    found(m) {
      if (m.text !== q || !q) return;
      const had = rows.length || list.hidden,
        activeIdx = [...list.querySelectorAll('button')].indexOf(document.activeElement),
        at = activeIdx >= 0 && activeIdx < rows.length ? rows[activeIdx] : null;
      rows = m.nodes;
      lastTotal = m.total;
      if (rows.length) announcedEmpty = false;
      else if (had && !pendingAsync && !announcedEmpty) {
        announcedEmpty = true;
        announce('Nothing by that name');
      }
      renderList(m.total, at);
    },
    /** Puts the drawing back as it was. True if there was anything to put back. */
    close() {
      cancelAsync();
      announcedEmpty = false;
      timelineCache = null;
      expanded = false;
      expandFocusIdx = -1;
      lastExtraIds = null;
      const was = !!q || !list.hidden || document.activeElement === box;
      list.hidden = true;
      box.value = '';
      if (q) {
        q = '';
        ask();
      }
      if (was) document.activeElement.blur();
      return was;
    },
  };
  return find;
}
