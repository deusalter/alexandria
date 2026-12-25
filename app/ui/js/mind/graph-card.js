/* What the app writes around a graph: Find, at its foot, and the card of the thing or the link you chose.
   The drawing itself is a page of its own; ui/graphs/hosted.js says what they tell each other. */
import { A, agentName, chapterOf, isChapter, provLabel } from '../archive.js';
import { h } from '../dom.js';
import { announce } from '../pieces.js';
import { go, hrefFor, openTarget } from '../router.js';
import { join, readFor, wholeOf } from './join.js';
import { called } from '../byline.js';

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
  inferred: 'related',
  bridges: 'echoes',
};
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
  const at = n.title.indexOf(' · ');
  return at > 0 && A.typeOf(n.id) !== 'work' ? [n.title.slice(0, at), n.title.slice(at + 3)] : [null, n.title];
};
const kindOf = n =>
  [isChapter(n.id) ? 'chapter' : THING[n.kind] || n.kind, n.by === 'book' ? null : provLabel(n.by), yearOf(n)].filter(Boolean).join(' · ');
const above = n => (split(n)[0] ? [split(n)[0], yearOf(n)].filter(Boolean).join(' · ') : kindOf(n));
/* Why two things are tied. An agent's words look like that agent's and carry its name, as in Discoveries. */
const said = (why, by, kind) =>
  AGENTS.includes(by)
    ? [
        h('div', { class: 'th-say mk-agent' + (GUESSED.includes(kind) ? ' mk-inferred' : ''), 'data-agent': by }, h('p', null, why)),
        h('div', { class: 'th-by' }, h('span', { class: 'mk-name', 'data-agent': by }, agentName(by))),
      ]
    : h('p', null, why);

/** What a link stands on, as the drawing writes it beside the line: the two sentences of a discovery, the one of its source
    first, each with its book and chapter; or the reason, with the names of both. { words, of } of each. */
export function standsOn(l) {
  const found = l.discovery && (A.discoveries || []).find(d => d.id === l.discovery),
    two = (found?.nodes || []).filter(n => n.quote).slice(0, 2);
  if (two.length < 2) return l.why ? [{ words: l.why, of: `${split(l.source)[1]} · ${split(l.target)[1]}` }] : [];
  const bookOf = id => wholeOf(id)?.id || id,
    fits = (n, end) => (n.ref === end.id ? 2 : bookOf(n.ref) === bookOf(end.id) ? 1 : 0);
  if (fits(two[1], l.source) + fits(two[0], l.target) > fits(two[0], l.source) + fits(two[1], l.target)) two.reverse();
  return two.map(n => {
    const whole = wholeOf(n.ref), chapter = A.get(String(n.ref).split(/[:#]/)[0]);
    const names = [whole && called(whole), chapter && chapter !== whole && chapter.title].filter(Boolean);
    return { words: `“${n.quote}”`, of: (names.length ? names : [n.title || '']).filter((x, i, all) => all.indexOf(x) === i).join(' · ') };
  });
}

/** stage: where to stand. tell(message): speaks to the drawing. */
export function graphCard(stage, tell, opts = {}) {
  const card = h('div', { class: 'gc even', hidden: true });
  stage.append(card);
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
    cur = null,  // { type: 'node', id, node } | { type: 'link', link, from } | null
    trail = [],  // node ids walked through, for ArrowLeft back-stepping
    walking = false; // whether the next selection came from a keyboard walk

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
    return box ? [...box.querySelectorAll('button:not([disabled]), a[href]')].filter(el => el.getClientRects().length) : [];
  };

  /* parts, what Enter does next if you are not somewhere else, as in the drawing or in Ask, and what this is in words.
     The words name the group the focus goes into, so they are said once and before the button; if the focus stays
     where it is, they are announced. first: a moment to wait, when something else is about to stand here instead. */
  const show = (parts, next, words, whole = words, first = null) => {
    const ae = document.activeElement;
    const here = walking || !ae || ae === document.body || ae.id === 'main' || card.contains(ae) || (over && over.contains(ae)) || ae.closest?.('.gfoot') != null;
    walking = false;
    if (over) over.remove();
    over = null;
    card.replaceChildren(h('div', { class: 'gc-in', role: 'group', 'aria-label': words }, parts));
    card.hidden = false;
    card.scrollTop = 0;
    fit();
    if (!here) return void announce(whole);
    const el = card.querySelector(next) || focusables()[0];
    if (!first) return void el?.focus({ preventScroll: true });
    Promise.race([first, new Promise(r => setTimeout(r, 300))]).then(() => el.isConnected && !card.hidden && lost() && el.focus({ preventScroll: true }));
  };
  const lost = () => { const a = document.activeElement; return !a || a === document.body || a.id === 'main'; };
  const open = id => {
    const hash = addressOf(id);
    return hash && h('button', { type: 'button', class: 'mbt main', onclick: () => go(hash) }, 'Open');
  };
  const end = n =>
    h(
      'button',
      { type: 'button', class: 'gc-end', 'data-id': n.id, style: { '--cloth': cloth(n.id) || 'transparent' }, onclick: () => visitNode(n.id, { record: false, key: true }) },
      h('span', { class: 'gc-kind' }, above(n)),
      h('span', { class: 'gc-name' }, split(n)[1]),
    );

  /* What it is tied to: other books first, then what stands inside it, in its own order. The word for
     a tie is said once, as in an index. A thing it holds or lies in is simply gone to; any other tie is shown whole. */
  function tiesOf(n) {
    const inside = t => t.kind === 'contains';
    const at = new Map(n.ties.map(t => [t, addressOf(t.to.id) || '']));
    const ties = [
      ...n.ties.filter(t => !inside(t)).sort((a, b) => Object.keys(TIE).indexOf(a.kind) - Object.keys(TIE).indexOf(b.kind)),
      ...n.ties.filter(inside).sort((a, b) => at.get(a).localeCompare(at.get(b), 'en', { numeric: true })),
    ];
    const book = (split(n)[0] || n.title) + ' · ';
    const short = title => (title.startsWith(book) ? title.slice(book.length) : title);
    const word = t => (!inside(t) ? TIE[t.kind] || t.kind : n.kind === 'work' || n.kind === 'author' ? 'holds' : 'in');
    let last = '';
    const more = n.tied > ties.length ? `and ${n.tied - ties.length} more` : null;
    const row = (t, i) => {
      const w = word(t),
        first = w !== last;
      last = w;
      const toShort = short(t.to.title);
      // where the keys are, or the pointer rests, the drawing shows what the tie stands on
      const told = inside(t) ? [] : standsOn({ ...t, source: n, target: t.to }),
        shows = on => () => told.length && tell({ op: 'rest', id: on ? t.id : null });
      return h(
        'li',
        { class: first ? 'first' : null },
        h(
          'button',
          {
            type: 'button',
            'aria-label': `${w}: ${toShort}`,
            // the line below the last cannot take the focus
            'aria-description': [...told.map(s => [s.words, s.of].join(' ')), i === ties.length - 1 && more].filter(Boolean).join('. ') || null,
            'data-tie-id': t.id,
            'data-to-id': t.to.id,
            'data-inside': inside(t) ? '1' : '',
            onfocus: shows(true),
            onblur: shows(false),
            onmouseenter: shows(true),
            onmouseleave: shows(false),
            onclick: () => (inside(t) ? visitNode(t.to.id, { key: true }) : visitLink(t.id, { key: true })),
          },
          h('span', { class: 'gc-tie' + (first ? '' : ' same'), 'aria-hidden': 'true' }, w),
          h('span', { class: 'gc-to', 'aria-hidden': 'true' }, toShort),
        ),
      );
    };
    return h(
      'ul',
      { class: 'gc-ties' },
      ties.map(row),
      more && h('li', { class: 'gc-kind' }, more),
    );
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
    /** How much of the drawing it covers, from the right, in pixels. */
    room() {
      const s = getComputedStyle(card);
      return Math.round(parseFloat(s.width) + 2 * parseFloat(s.right)) || 0;
    },
    close() {
      const was = !card.hidden || !!over;
      const hadFocus = card.contains(document.activeElement) || (over && over.contains(document.activeElement));
      if (over) over.remove();
      over = null;
      cur = null;
      trail = [];
      walking = false;
      card.hidden = true;
      if (was && hadFocus && typeof opts.onCloseFocus === 'function') opts.onCloseFocus();
      return was;
    },
    node(n) {
      from = n.id;
      cur = { type: 'node', id: n.id, node: n };
      const head = h('header', { class: 'gc-head' }, h('span', { class: 'gc-kind' }, above(n)), h('h2', null, split(n)[1]), open(n.id));
      card.style.setProperty('--cloth', cloth(n.id) || 'transparent');
      const tied = n.tied || (n.ties || []).length;
      show([head, tiesOf(n)], '.main', [split(n)[1], above(n), tied ? `${tied} ${tied === 1 ? 'tie' : 'ties'}` : 'no ties'].join(', '));
    },
    /** A link: both ends, and why. One that is a discovery is shown as Discoveries shows it. */
    link(l) {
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
      show([end(top), why, end(foot)], '.gc-why + .gc-end', l.why ? who + l.why : tie, `${endName(top)} ${tie} ${endName(foot)}.${l.why ? ` ${who}${l.why}` : ''}`, pages);
      if (!found) return;
      // Its two pages may have to be brought first; meanwhile the card says why.
      pages.then(() => {
        if (!why.isConnected || card.hidden) return;
        const open = h('a', { class: 'mbt main', href: '#discovery/' + found.id }, 'Open');
        const here = lost() || card.contains(document.activeElement);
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
  };
}

/** Find: opens at the foot of the graph. What you type lights up in the drawing and is listed above. */
export function graphFind(foot, tell) {
  let q = '',
    rows = [];
  const list = h('ul', { class: 'gfoot-hits', hidden: true });
  const box = h('input', {
    type: 'search',
    class: 'gfoot-find',
    placeholder: 'Find',
    'aria-label': 'Find in the graph',
    autocomplete: 'off',
    spellcheck: 'false',
  });
  const ask = () => tell({ op: 'find', text: q });
  box.addEventListener('input', () => {
    q = box.value.trim();
    ask();
    if (!q) list.hidden = true;
  });
  // Into the drawing: the list goes, what it lit stays lit. Back in the field, the list is there again.
  box.addEventListener('blur', () => setTimeout(() => (list.hidden ||= document.activeElement.tagName === 'IFRAME')));
  box.addEventListener('focus', () => (list.hidden = !q || !list.children.length));
  const choose = n => {
    list.hidden = true;
    q = box.value = '';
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
  const find = {
    focus: () => box.focus(),
    found(m) {
      if (m.text !== q || !q) return;
      const had = rows.length || list.hidden,
        at = rows[[...list.querySelectorAll('button')].indexOf(document.activeElement)]; // the keyboard is on it already
      rows = m.nodes;
      const shown = rows.slice(0, 9);
      if (had && !shown.length) announce('Nothing by that name');
      list.replaceChildren(
        ...(shown.length
          ? shown.map(n =>
              h(
                'li',
                null,
                h(
                  'button',
                  { type: 'button', onclick: () => choose(n) },
                  h('span', { class: 'gc-to' }, n.title),
                  h('span', { class: 'gc-kind' }, kindOf(n)),
                ),
              ),
            )
          : [h('li', { class: 'gc-kind' }, 'Nothing by that name')]),
      );
      list.hidden = false;
      if (at) (list.querySelectorAll('button')[shown.findIndex(n => n.id === at.id)] || box).focus();
    },
    /** Puts the drawing back as it was. True if there was anything to put back. */
    close() {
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
