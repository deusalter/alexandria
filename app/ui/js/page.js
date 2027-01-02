/* Beside a page of words: what agents said about them, and what a theme draws around the page. The pages themselves are
   ui/reader and ui/studio. Position is identity: no agent word on the right, no word of yours on the left. */
import { A, agentName } from './archive.js';
import { glossOf } from './ask.js';
import { h, md } from './dom.js';
import { state } from './state.js';
import { coming, slot } from './themes.js';

/** Lays the margins out again: what stands in them has grown or shrunk. */
export const layoutMargins = P => P.lay?.();

/** Asks the theme to draw around the page. */
export function drawFurniture(P) {
  P.furniture.innerHTML = ''; P.onProgress = null;   // the last theme's marks went with it
  const wait = coming('furniture');
  if (wait) {
    const theme = state.theme, surface = state.route.surface;
    wait.then(() => { if (P.furniture.isConnected && state.theme === theme && state.route.surface === surface) drawFurniture(P); }, () => {});
    return;
  }
  slot('furniture', P.furniture, { surface: state.route.surface, page: P, items: P.items, progress: P.progress, title: P.title, light: state.light });
}

/** Asks the theme to draw the opening of a chapter, behind its title and its first letter. Nothing in it takes room, so nothing moves:
    it is drawn once the page is set, and again only when what it was drawn around is another. All places are from the head's corner. */
export function drawOpening(P, work = null, part = null, waited = false) {
  const head = P.col.querySelector(':scope > .text-head'), el = head?.querySelector(':scope > .opens'); if (!el) return;
  const at = head.getBoundingClientRect(), first = P.col.querySelector('.first'), book = head.querySelector(':scope > .book-title'), title = book || head.querySelector('.text-title'), line = parseFloat(getComputedStyle(P.page).getPropertyValue('--line')) || 0;
  // The words the title stands over, whatever they are: a verse, a date, the first of a list. On another page than it they are not under it.
  let next = head.nextElementSibling; while (next && !next.getClientRects().length) next = next.nextElementSibling;
  const under = next?.getClientRects()[0], body = under && under.top >= at.top && under.left > at.left - 9 && under.left < at.right ? under : null;
  // The large letter, as wide as it keeps the lines beside it away. On another page than its title it is no longer the title's.
  let initial = null;
  if (first?.matches('.drop')) { const b = first.getClientRects()[0], n = Math.round(parseFloat(getComputedStyle(first, '::first-letter').initialLetter)) || 0, i = first._text?.search(/\p{L}/u) ?? 0, s = second(first); if (b && n && s && Math.abs(b.left - at.left) < 9) initial = { x: b.left - at.left, y: b.top - at.top, w: s.left - b.left, h: n * line, n, letter: first._text[i] }; }
  // What already stands in the left margin beside the first lines has the room there.
  const low = initial ? initial.y + initial.h : (body ? body.bottom - at.top : at.height) + line * 3, beside = Math.min(...[...P.left.children].map((e) => e.getBoundingClientRect()).filter((r) => r.width && r.bottom > at.top && r.top - at.top < low + line * 2).map((r) => at.left - r.right));
  // On the first page of a book its name is drawn, down to where the chapter's begins.
  const then = book && head.querySelector(':scope > :is(.chap:not(.book-by), .text-title)').getBoundingClientRect(), stage = then ? { width: at.width, height: then.top - at.top, left: at.left, top: at.top } : at;
  open(P, el, title, stage, { seed: P.id, part, initial, beside, rest: wordsIn(head.querySelector(':scope > .book-rest')), text: then || body, label: wordsIn(head.querySelector(':scope > .chap')), words: () => P.chapter.blocks.map((b) => b.text || '').join(' ') }, work, waited ? null : () => drawOpening(P, work, part, true));
}
/** The same in the Studio, behind a name as it is written: at is its corner, text where the words after it begin. */
export const drawOpeningAt = (P, { el, title, at, seed, part, text, label, words, work = null, turned = null }) => open(P, el, title, at, { seed, part, initial: null, text, label, words, turned }, work, null);

/** Takes away what is drawn, and calls off what a theme still had coming for it (el._off). The first letter is the page's again:
    a theme that draws it itself, or lays colour under it, says so (ctx.letter('own-letter'), 'on-colour'), and only for as long as that stands there. It is
    said on its paragraph: said on the head, every word of the chapter would be styled again. */
const letterOf = (el) => el.closest('.column')?.querySelector(':scope > .drop');
export function clearOpening(el) {
  el._off?.(); el._off = null; el._key = null; el._sizes = null; el._want = null;
  for (const c of el.querySelectorAll('canvas')) { c.width = 0; c.height = 0; }
  el.replaceChildren();
  letterOf(el)?.classList.remove('own-letter', 'on-colour');
}
/** When an opening is, or comes, within half a window of being seen. Of a long book only the openings you come to are drawn. */
const NEAR = .5, close = (r) => r.bottom > -NEAR * innerHeight && r.top < (1 + NEAR) * innerHeight && r.right > -NEAR * innerWidth && r.left < (1 + NEAR) * innerWidth;
const near = (el) => new Promise((ok) => { (el._near = new IntersectionObserver((all, o) => { if (!all.at(-1).isIntersecting) return; o.disconnect(); el._near = null; ok(); }, { rootMargin: NEAR * 100 + '%', scrollMargin: NEAR * 100 + '%' })).observe(el); });

const wordsIn = (el) => { if (!el) return null; const r = document.createRange(); r.selectNodeContents(el); return r.getBoundingClientRect(); };
let pencil = null;
function open(P, el, title, at, { seed, part, initial, text, label, rest, words, beside = Infinity, turned: turnedOpt = null }, work, redraw) {
  const theme = document.documentElement.dataset.theme;
  if (el._theme !== theme) clearOpening(el);
  el._near?.disconnect();
  const token = (el._wait = (el._wait || 0) + 1);
  if (redraw) {
    const ready = () => {
      const all = [coming('opening'), document.fonts.status === 'loading' && document.fonts.ready].filter(Boolean);
      return all.length ? Promise.all(all) : null;
    };
    const go = () => { if (el._wait !== token || !el.isConnected) return; redraw(); };
    if (!close(title.getBoundingClientRect())) {
      near(el).then(() => { if (el._wait !== token || !el.isConnected) return; const p = ready(); if (p) p.then(go); else go(); });
      return;
    }
    const p = ready();
    if (p) { p.then(go); return; }
  }
  const from = r => ({ x: r.left - at.left, y: r.top - at.top, w: r.width, h: r.height }), css = getComputedStyle(P.page), px = name => parseFloat(css.getPropertyValue(name)) || 0;
  const r = document.createRange(), walk = document.createTreeWalker(title, NodeFilter.SHOW_TEXT), lines = []; let apart = true;
  for (let n; (n = walk.nextNode());) { for (const { 0: word, index } of n.data.matchAll(/\S+/g)) {
    // A word that goes over the end of a line is taken letter by letter.
    const boxOf = (a, b) => { r.setStart(n, a); r.setEnd(n, b); return [...r.getClientRects()].filter((q) => q.width); }, all = boxOf(index, index + word.length); if (index) apart = true;
    const parts = all.some((q) => Math.abs(q.top - all[0].top) > q.height / 2) ? [...word].map((c, i, w) => { const a = index + w.slice(0, i).join('').length; return [c, boxOf(a, a + c.length)[0]]; }) : [[word, all[0]]];
    for (const [text, box] of parts) { if (!box) { if (lines.length) lines.at(-1).text += parts.length > 1 ? text : ''; continue; } const l = from(box), last = lines.at(-1); if (last && Math.abs(last.y - l.y) < l.h / 2) { const end = Math.max(last.x + last.w, l.x + l.w); last.x = Math.min(last.x, l.x); last.w = end - last.x; last.text += (apart ? ' ' : '') + text; } else lines.push({ ...l, text }); apart = false; }
  } if (/\s$/.test(n.data)) apart = true; }
  // What a canvas needs to set the same words over them: the size they are drawn in (font-size-adjust changes it) and where they stand.
  const face = getComputedStyle(title), pen = pencil ??= document.createElement('canvas').getContext('2d'), size = parseFloat(face.fontSize);
  for (const l of lines) { let m; l.used = size; for (let i = 0; i < 3; i++) { pen.font = `${face.fontStyle} ${face.fontWeight} ${l.used}px ${face.fontFamily}`; pen.letterSpacing = (parseFloat(face.letterSpacing) * l.used / size || 0) + 'px'; m = pen.measureText(l.text); l.used *= l.w / m.width || 1; }   // a face may be narrower the larger it is
    l.base = l.y + l.h * m.fontBoundingBoxAscent / (m.fontBoundingBoxAscent + m.fontBoundingBoxDescent); }
  const page = P.page.getBoundingClientRect(), turned = turnedOpt ?? P.page.classList.contains('turned');
  const ctx = { surface: state.route.surface, light: state.light, seed, part, title: { lines, text: title.textContent, size, face: { fontStyle: face.fontStyle, fontWeight: face.fontWeight, fontFamily: face.fontFamily, letterSpacing: face.letterSpacing } }, head: { w: at.width, h: at.height }, initial, text: text && from(text), label: label ? from(label) : null, rest: rest ? from(rest) : null, words, letter: (is) => letterOf(el)?.classList.add(is),
    line: px('--line'), measure: px('--measure'), turned, narrow: P.page.classList.contains('narrow'),
    // How far it may reach to either side: to the edge of the window, but on a turned page not out of the page.
    room: turned ? { left: 0, right: at.width } : { left: at.left - page.left, right: page.right - at.left } }; ctx.beside = Math.min(beside, ctx.room.left);
  // Half a point more or less is the same.
  if (!initial) letterOf(el)?.classList.remove('own-letter', 'on-colour');
  const sizes = [], key = JSON.stringify([theme, ctx], (k, v) => typeof v === 'number' ? (sizes.push(v), 0) : v);
  const sameAs = (k, s) => k === key && s?.length === sizes.length && s.every((x, i) => Math.abs(x - sizes[i]) < .5);
  if (sameAs(el._key, el._sizes) || (el._key != null && sameAs(el._want?.key, el._want?.sizes))) return;
  el._want = { key, sizes };
  // It is drawn once, when you are near it, and the theme's drawing and the faces are here: what they measure would be another size a moment later.
  const draw = () => { if (el._want?.sizes !== sizes) return; if (!el.isConnected) { el._key = null; el._want = null; return; } clearOpening(el); el._theme = theme; slot('opening', el, { ...ctx, work }); el._key = key; el._sizes = sizes; el._want = { key, sizes }; };
  const late = () => { const all = [coming('opening'), document.fonts.status === 'loading' && document.fonts.ready].filter(Boolean); return all.length ? Promise.all(all).then(draw) : requestAnimationFrame(draw); };
  if (close(title.getBoundingClientRect())) late(); else near(el).then(late);
}
const second = el => { const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT); let seen = false; for (let n; (n = walk.nextNode());) { if (n.parentElement.closest('[data-x]')) continue; for (let i = 0; i < n.length; i++) { if (!/[\p{L}\p{N}]/u.test(n.data[i])) continue; if (seen) { const r = document.createRange(); r.setStart(n, i); r.setEnd(n, i + 1); return r.getClientRects()[0]; } seen = true; } } };

/** All that a card in the margin says, also what it shows only once it is opened: two that say the same are the same. */
export const said = (...words) => words.map(x => String(x ?? '').replace(/\s+/g, ' ').trim()).join('\n');
/** An agent's words in the left margin: { kind, asked, title, text, fullText, foot, inferred, expandable }. */
export function agentGloss(agent, opts) {
  const full = opts.fullText || opts.text || '';
  const shortHtml = opts.html ?? md(opts.text ?? full);
  const fullHtml = opts.fullText && opts.fullText !== opts.text ? md(opts.fullText) : null;
  const gx = h('div', { class: 'gx', html: shortHtml });
  const expandable = Boolean(opts.expandable || fullHtml);
  let toggle = null;
  let open = false;
  const setOpen = (next) => {
    open = next;
    el.classList.toggle('is-expanded', open);
    if (fullHtml) gx.innerHTML = open ? fullHtml : shortHtml;
    if (toggle) {
      toggle.textContent = open ? 'Show less' : 'Read the rest';
      toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
      if (open) toggle.hidden = false;
    }
    const P = state.page;
    if (P?.lay) P.lay();
    else if (P) layoutMargins(P);
    if (!open && el.isConnected) {
      const m = el.parentElement;
      const sc = m?.classList.contains('brim') ? m : !P?.page?.classList.contains('turned') ? el.closest('.scroller, .page-run') : null;
      if (sc) {
        const z = sc === m ? (m.currentCSSZoom || 1) : 1;
        const sr = sc.getBoundingClientRect();
        const er = el.getBoundingClientRect();
        const pad = 24;
        if (er.top < sr.top + pad || er.bottom > sr.bottom - pad) {
          sc.scrollTop = Math.max(0, sc.scrollTop + (er.top - (sr.top + pad)) / z);
        }
      }
    }
  };
  if (expandable) {
    toggle = h('button', {
      type: 'button',
      class: 'gloss-toggle',
      'aria-expanded': 'false',
      hidden: !fullHtml,
      onclick: (e) => {
        e.stopPropagation();
        setOpen(!open);
      },
    }, 'Read the rest');
    toggle._expandable = true;
    toggle._alwaysHasRest = Boolean(fullHtml);
  }
  const el = h('div', { class: 'gloss mk-agent' + (opts.inferred !== false ? ' mk-inferred' : '') + (opts.asked ? ' has-q' : ''), 'data-agent': agent },
    opts.asked ? h('div', { class: 'gq' }, opts.asked) : null,
    h('div', { class: 'who label' }, h('b', { class: 'mk-name' }, agentName(agent)), opts.kind === '' ? null : ' · ' + (opts.kind || 'reading')),
    opts.title ? h('div', { class: 'gt' }, opts.title) : null,
    gx,
    toggle,
    opts.foot ? h('div', { class: 'gf label' }, opts.foot) : null);
  if (expandable) {
    el.addEventListener('click', (e) => {
      if (e.target.closest('button, a')) return;
      if (!open && toggle?.hidden) return;
      const sel = getSelection();
      if (sel && !sel.isCollapsed && el.contains(sel.anchorNode)) return;
      e.stopPropagation();
      setOpen(!open);
    });
    el.addEventListener('keydown', (e) => {
      if (e.target !== el || !['Enter', ' '].includes(e.key)) return;
      if (!open && toggle?.hidden) return;
      e.preventDefault();
      e.stopPropagation();
      setOpen(!open);
    });
  }
  el.says = said(agent, opts.title, full);
  return el;
}

/** The conversations about any of these texts or blocks, as { agent, id, target, quote, el } for the left margin.
    find(anchor) returns the block one belongs to, or null. */
export function answersFor(find) {
  return A.summons.map(s => ({ s, target: s.anchor && find(s.anchor) })).filter(x => x.target)
    .map(({ s, target }) => ({ agent: s.agent, id: s.id, target, quote: s.anchor.quote, ...(Number.isInteger(s.anchor?.start) ? { start: s.anchor.start } : {}), el: glossOf(s) }));
}
