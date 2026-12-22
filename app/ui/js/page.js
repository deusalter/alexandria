/* The reading page: one column, your notes on the right, the agents on the left.
   Position is identity: no agent word on the right, no word of yours on the left. */
import { A, agentName, date } from './archive.js';
import { h, lead, md } from './dom.js';
import { state } from './state.js';
import { store } from './store.js';
import { slot } from './themes.js';

/** A new page of a kind ('reader', 'studio'). Themes draw around these names: docs/THEMES.md. */
export function readingPage(kind) {
  const page = h('div', { class: 'page reading ' + kind });
  const furniture = h('div', { class: 'furniture', 'aria-hidden': 'true' });
  const left = h('div', { class: 'margin left', 'aria-label': 'The agents' });
  const col = h('div', { class: 'column' });
  const right = h('div', { class: 'margin right', 'aria-label': 'Your notes' });
  const tethers = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  tethers.setAttribute('class', 'tethers');
  const body = h('div', { class: 'reading-body' }, tethers, left, col, right);
  page.append(furniture, body);
  return { page, furniture, left, col, right, body, tethers, items: { left: [], right: [] }, progress: 0, cleanups: [] };
}

/** Undoes everything a page started. */
export function closePage(P) {
  for (const fn of P.cleanups.splice(0)) try { fn(); } catch (e) { console.error(e); }
}

/** Keeps the margins beside their words while fonts load, the window changes and the text grows. */
export function settle(P) {
  const lay = () => { if (P.body.isConnected) layoutMargins(P); };
  const soon = () => requestAnimationFrame(lay);
  soon();
  document.fonts.ready.then(soon);
  const timer = setTimeout(lay, 350);
  const watch = new ResizeObserver(soon);
  watch.observe(P.col);
  addEventListener('resize', soon);
  P.cleanups.push(() => { clearTimeout(timer); watch.disconnect(); removeEventListener('resize', soon); });
}

/** Follows the scroller: the page's progress for its theme, and where you were for next time. */
export function followScroll(P, scroller, id) {
  store.set('last.' + state.route.surface, id);
  const text = A.get(id); if (text && text.workId) store.set('last.' + text.workId, id); // each book is opened again where you left it
  let timer = null;
  scroller.addEventListener('scroll', () => {
    P.progress = scroller.scrollTop / Math.max(1, scroller.scrollHeight - scroller.clientHeight);
    if (P.onProgress) P.onProgress(P.progress);
    clearTimeout(timer);
    timer = setTimeout(() => store.set('scroll.' + id, Math.round(scroller.scrollTop)), 250);
  }, { passive: true });
  P.cleanups.push(() => clearTimeout(timer));
}

// Place margin items at the height of their anchors, without overlap; draw tethers.
// The page must fit the window: nothing in the reader is ever cut at an edge. A theme sets --margin-w,
// --measure and --gutter for its own widths; when the three columns are wider than the page, the margins
// narrow first (to 150 px), then the gutters (to 20 px), then the measure. Set on the page, so the
// theme's own rules (which use the same variables) follow.
const zoomOf = el => parseFloat(getComputedStyle(el).zoom) || 1;
function fitReading(P) {
  const b = P.body; if (!b.isConnected) return;
  ['--margin-w', '--measure', '--gutter'].forEach(v => b.style.removeProperty(v));
  const avail = (b.parentElement ? b.parentElement.clientWidth : innerWidth) / zoomOf(b) - 32;
  const cols = getComputedStyle(b).gridTemplateColumns.split(' ').map(parseFloat).filter(x => !isNaN(x));
  if (cols.length !== 3) return;
  let [m, c] = [Math.max(cols[0], cols[2]), cols[1]], g = parseFloat(getComputedStyle(b).columnGap) || 0;
  if (2 * m + c + 2 * g <= avail) return;
  m = Math.max(150, (avail - c - 2 * g) / 2);
  if (2 * m + c + 2 * g > avail) g = Math.max(20, (avail - c - 2 * m) / 2);
  if (2 * m + c + 2 * g > avail) c = Math.max(360, avail - 2 * m - 2 * g);
  b.style.setProperty('--margin-w', Math.floor(m) + 'px'); b.style.setProperty('--measure', Math.floor(c) + 'px'); b.style.setProperty('--gutter', Math.floor(g) + 'px');
}
export function layoutMargins(P) {
  if (P.lay) return P.lay(); // a page that lays out its own margins
  fitReading(P);
  // On a large monitor the page is drawn at --ax-scale (CSS zoom on .reading-body); rects come back scaled,
  // so every measure here is divided by it to work in the page's own units.
  const z = zoomOf(P.body);
  const rt = el => { const r = el.getBoundingClientRect(); return { top: r.top / z, left: r.left / z, right: r.right / z, bottom: r.bottom / z, width: r.width / z, height: r.height / z }; };
  const bodyTop = rt(P.body).top;
  const colR = rt(P.col);
  // _top is in reading-body coordinates; the element's own top is relative to its margin.
  const place = (items, side) => {
    const off = rt(side === 'left' ? P.left : P.right).top - bodyTop;
    let floor = -1e9;
    items.map(it => {
      const a = it.anchor && it.anchor.isConnected ? it.anchor : null;
      const ar = a ? rt(a) : null;
      return { it, y: ar ? ar.top - bodyTop - 4 : off, ar };
    }).sort((x, y) => x.y - y.y).forEach(({ it, y, ar }) => {
      const top = Math.max(y, floor);
      it.el.style.top = (top - off) + 'px';
      floor = top + rt(it.el).height + 14;
      it._y = y; it._top = top; it._ar = ar;
    });
  };
  place(P.items.left, 'left'); place(P.items.right, 'right');
  P.body.style.minHeight = Math.max(rt(P.col).height, ...[...P.items.left, ...P.items.right].map(i => (i._top || 0) + rt(i.el).height)) + 40 + 'px';
  // tethers
  const svg = P.tethers; svg.innerHTML = '';
  const bR = rt(P.body);
  svg.setAttribute('width', bR.width); svg.setAttribute('height', bR.height);
  const NS = 'http://www.w3.org/2000/svg';
  const line = (x1, y1, x2, y2, cls) => { const p = document.createElementNS(NS, 'path'); const mx = (x1 + x2) / 2; p.setAttribute('d', `M${x1},${y1} C${mx},${y1} ${mx},${y2} ${x2},${y2}`); p.setAttribute('class', 'tether ' + cls); svg.append(p); };
  for (const it of P.items.right) if (it._ar && !it.el.hidden && !it.noTether) {
    const lineY = it._ar.top - bR.top + 12;
    const x1 = Math.min(it._ar.right, colR.right) - bR.left + 3, x2 = rt(it.el).left - bR.left - 6;
    if (x2 > x1) line(colR.right - bR.left + 6, lineY, x2, it._top + 10, 'you');
  }
  for (const it of P.items.left) if (it._ar && !it.el.hidden) {
    let y1 = it._top + 12, y2 = it._ar.top - bR.top + 12;
    const x1 = rt(it.el).right - bR.left + 6;
    let x2 = colR.left - bR.left - 6;
    const blk = it.anchor && it.anchor.closest ? it.anchor.closest('[data-block]') : null;
    const pnEl = blk && blk.querySelector('.pn');
    let routedAroundPn = false;
    if (pnEl) {
      const pcs = getComputedStyle(pnEl);
      const pnR = rt(pnEl);
      if (pcs.display !== 'none' && pcs.visibility !== 'hidden' && pnR.width > 0) {
        const pnL = pnR.left - bR.left, pnT = pnR.top - bR.top, pnB = pnR.bottom - bR.top;
        if (pnL - 5 >= x1 + 8) {
          // Room to the left of the paragraph-number band: stop short of the number.
          x2 = pnL - 5;
        } else {
          // Narrow gutter (e.g. 1024 px): route cleanly below (or above) the paragraph number.
          const elBot = rt(it.el).bottom - bR.top - 8;
          const blkBot = it._ar.bottom - bR.top - 4;
          const below = pnB + 6, above = pnT - 5;
          if (blkBot >= below) {
            y2 = below;
            if (y1 >= pnT - 3 && y1 <= pnB + 4) y1 = elBot >= below ? below : above;
          } else {
            y2 = above;
            if (y1 >= pnT - 3 && y1 <= pnB + 4) y1 = above;
          }
          routedAroundPn = true;
        }
      }
    }
    if (x2 > x1) {
      if (routedAroundPn && Math.abs(y2 - y1) > 16) {
        // Travel vertically along the gloss edge (left of right-aligned digits), then turn into the paragraph below the number.
        const p = document.createElementNS(NS, 'path');
        p.setAttribute('d', `M${x1},${y1} C${x1},${y2} ${x1},${y2} ${x2},${y2}`);
        p.setAttribute('class', 'tether agent a-' + (it.agent || ''));
        svg.append(p);
      } else {
        line(x1, y1, x2, y2, 'agent a-' + (it.agent || ''));
      }
    }
  }
  drawFurniture(P);
}

/** Asks the theme to draw around the page. */
export function drawFurniture(P) {
  P.furniture.innerHTML = '';
  slot('furniture', P.furniture, { surface: state.route.surface, page: P, items: P.items, progress: P.progress, title: P.title, light: state.light });
}

/** An agent's words in the left margin: { kind, title, text, fullText, foot, inferred }. */
export function agentGloss(agent, opts) {
  const gx = h('div', { class: 'gx', html: md(opts.text) });
  let toggle = null;
  if (opts.fullText && opts.fullText !== opts.text) {
    let open = false;
    toggle = h('button', {
      type: 'button',
      class: 'gloss-toggle',
      'aria-expanded': 'false',
      onclick: () => {
        open = !open;
        gx.innerHTML = md(open ? opts.fullText : opts.text);
        toggle.textContent = open ? 'Show less' : 'Read the rest';
        toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
        if (state.page) layoutMargins(state.page);
      },
    }, 'Read the rest');
  }
  const el = h('div', { class: 'gloss mk-agent' + (opts.inferred !== false ? ' mk-inferred' : ''), 'data-agent': agent },
    h('div', { class: 'who label' }, h('b', { class: 'mk-name' }, agentName(agent)), ' · ' + (opts.kind || 'reading')), // its confidence is shown with a meter in its memory, not as a bare number here
    opts.title ? h('div', { class: 'gt' }, opts.title) : null,
    gx,
    toggle,
    opts.foot ? h('div', { class: 'gf label' }, opts.foot) : null);
  return el;
}

/** The buttons that stand over what is selected: [key, label, onclick] each. Returns { at(x, y), hide() },
    in the page's own coordinates. */
export function selectionBar(P, buttons) {
  const bar = h('div', { class: 'selbar', hidden: true }, buttons.map(([key, label, onclick]) => h('button', {
    type: 'button', onmousedown: e => e.preventDefault(), onclick, // pressing it keeps the selection
  }, h('span', { class: 'k' }, key), ' ' + label)));
  P.page.append(bar);
  return {
    el: bar,
    hide() { bar.hidden = true; },
    at(x, y) {
      bar.hidden = false;
      bar.style.left = Math.max(80, Math.min(P.page.getBoundingClientRect().width - 80, x)) + 'px';
      bar.style.top = Math.max(6, y) + 'px';
    },
  };
}
/** Stands something of yours beside its words: in the right margin, or under its paragraph when notes are
    set inline. Returns a function that takes it away. */
export function standNote(P, el, anchor, { id = null, inline = false } = {}) {
  const item = { el, anchor, kind: 'you', id };
  if (inline) { el.classList.add('inline'); (anchor.closest('[data-block]') || anchor).after(el); } else { P.right.append(el); P.items.right.push(item); }
  return () => {
    el.remove();
    const at = P.items.right.indexOf(item);
    if (at >= 0) P.items.right.splice(at, 1);
    if (P.body.isConnected) layoutMargins(P);
  };
}
/** The answers agents gave about any of these texts or blocks, as { agent, id, target, el } for the left margin.
    find(anchor) returns the block one belongs to, or null. */
export function answersFor(find) {
  return A.summons.map(s => ({ s, target: s.anchor && find(s.anchor) })).filter(x => x.target).map(({ s, target }) => {
    const reply = (Array.isArray(s.response) ? s.response.join('\n\n') : s.response || s.reply || '').trim();
    const short = (s.residue && s.residue.gloss) || lead(reply, 36).lead;
    const asked = String(s.prompt || '').replace(/^@\w+\s*/, '').trim();
    return { agent: s.agent, id: s.id, target, el: agentGloss(s.agent, {
      kind: s.date ? date(s.date) : 'answer', text: short, fullText: reply && reply !== short.trim() ? reply : null,
      foot: asked ? h('i', null, asked) : null,
    }) };
  });
}
