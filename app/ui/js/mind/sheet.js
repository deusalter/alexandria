/* A page of Markdown you edit where you read it. Everything is drawn except the block under your hands,
   which shows its own source. Only the characters you type change: the rest of the file is kept as it was. */
import { h } from '../dom.js';
import { blocksOf, draw, sourceOffset } from './markdown.js';

/* text: the source. ctx: as in markdown.js, without tick. onChange(text) after every keystroke.
   complete(query) → Promise of [{ label, insert }] for what follows "[[". */
export function sheet({ text, ctx, onChange, complete }) {
  // One kind of line end is put back as it was. A file that mixes them is left alone, but for the block you write in.
  const ends = t => t.includes('\r\n') && !/(^|[^\r])\n/.test(t),
    plain = t => (ends(t) ? t.replaceAll('\r\n', '\n') : t);
  let src = plain(text),
    crlf = ends(text),
    blocks = [],
    open = null;
  const before = [],
    after = [];
  const el = h('div', { class: 'sheet' });
  let told = src; // what onChange last heard
  const words = () => {
    const s = bare() ? open.was : src;
    return crlf ? s.replaceAll('\n', '\r\n') : s;
  };
  const change = () => {
    told = src;
    onChange(words());
  };
  const remember = () => {
    if (before.at(-1) !== src) before.push(src);
    if (before.length > 200) before.shift();
    after.length = 0;
  };
  /** Ticks a box, given where it is in its block. */
  const tick = (d, inBlock, on) => {
    const at = moved(blocks[+d.dataset.i].start) + inBlock;
    close();
    remember();
    src = src.slice(0, at) + (on ? 'x' : ' ') + src.slice(at + 1);
    paint();
    change();
  };

  /* While a press is under way the page stays as it is, so that what was pressed is still there when it is let go. */
  let composing = false; // a word is being put together by a keyboard that needs several keys for it
  el.addEventListener('compositionstart', () => (composing = true));
  for (const over of ['compositionend', 'focusout']) el.addEventListener(over, () => (composing = false));
  /** Some of the words are selected, to copy them. */
  const holds = () => { const s = getSelection(); return !!s && !s.isCollapsed && el.contains(s.anchorNode); };
  let pressing = false,
    stale = false,
    painted = src,
    editedAt = 0;
  const pressed = () => (pressing = true);
  const released = () =>
    pressing &&
    setTimeout(() => {
      pressing = false;
      if (!open) close();
    });
  /** Where a place in the page as drawn is in the source now. */
  const moved = at => (at > editedAt ? at + src.length - painted.length : at);

  function paint() {
    stale = false;
    painted = src;
    blocks = blocksOf(src);
    // A block that reads the same is the same element: a long page keeps its place, and only what changed is drawn.
    const had = new Map();
    for (const d of el.children) if (d.reads) had.set(d.reads, [...(had.get(d.reads) || []), d]);
    const want = blocks.map((b, i) => {
      const reads = b.kind + src.slice(b.start, b.end);
      let d = had.has(reads) && had.get(reads).shift();
      if (!d) {
        d = draw({ ...b, start: 0, end: b.end - b.start }, src.slice(b.start, b.end), { ...ctx, tick: (at, on) => tick(d, at, on) });
        d.classList.add('md-block');
        d.reads = reads;
      }
      d.dataset.i = i;
      return d;
    });
    want.push(end);
    const stays = new Set(want);
    for (const d of [...el.children]) if (!stays.has(d)) d.remove();
    want.forEach((d, i) => el.children[i] !== d && el.insertBefore(d, el.children[i] || null));
    if (el.querySelector('.md-math:not([data-math-done]), pre[data-lang="mermaid"]:not([data-mermaid-done])')) {
      import('./enhance.js').then(m => m.enhance(el)).catch(() => {});
    }
  }
  const end = h('button', {
    type: 'button',
    class: 'sheet-end',
    'aria-label': 'Write at the end',
    onclick: atEnd,
  });
  function atEnd() {
    close();
    const was = src;
    if (src && !src.endsWith('\n\n')) src += src.endsWith('\n') ? '\n' : '\n\n';
    edit({ start: src.length, end: src.length, kind: 'text' }, 0, el.lastChild);
    open.was = was; // nothing written there: nothing changed
  }
  /** Writes for you, so that Ctrl+Z takes it back like anything you typed. */
  function put(box, text, from, to) {
    box.setSelectionRange(from, to);
    if (text || from !== to) document.execCommand(text ? 'insertText' : 'delete', false, text);
  }
  const bare = () => open && open.was != null && open.start === open.end; // the room at the end, with nothing in it
  const shut = () => {
    if (bare()) {
      if (before.at(-1) === src) before.pop();
      src = open.was;
      if (told !== src) change(); // written there and taken out again
    }
    open = null;
    hide();
  };

  /* Opens a stretch of the source for editing in place of `at`. */
  function edit(b, caret, at) {
    const box = h('textarea', {
      class: 'md-edit is-' + b.kind + (b.kind === 'head' ? ' n' + (/^#+/.exec(src.slice(b.start)) || ['#'])[0].length : ''),
      rows: 1,
      spellcheck: 'true',
      'aria-label': 'Your words',
      'data-kept': 'yes',
    });
    box.value = src.slice(b.start, b.end);
    open = { box, start: b.start, end: b.end, first: box.value };
    editedAt = b.start;
    remember();
    if (at.classList.contains('sheet-end')) at.before(box);
    else at.replaceWith(box);
    const fit = () => {
      box.style.height = '0';
      box.style.height = box.scrollHeight + 'px';
    };
    fit();
    box.focus({ preventScroll: true });
    box.setSelectionRange(caret, caret);
    seeCaret(box);
    box.addEventListener('input', () => {
      if (!open || open.box !== box) return;
      src = src.slice(0, open.start) + box.value + src.slice(open.end);
      open.end = open.start + box.value.length;
      fit();
      change();
      suggest(box);
    });
    box.addEventListener('blur', () => {
      if (open && open.box === box && !box.isSameNode(document.activeElement)) {
        shut();
        if (pressing) stale = true;
        else paint();
      }
    });
    box.addEventListener('keydown', keys);
  }
  function close() {
    if (!open) return void (stale && paint());
    shut();
    paint();
  }
  const near = (pos, dir) => (dir < 0 ? blocks.findLastIndex(b => b.end <= pos) : blocks.findIndex(b => b.start >= pos));
  function step(dir) {
    // out of this block into the one above or below it
    const { start, end } = open;
    close();
    const i = near(dir < 0 ? start : end, dir);
    if (i < 0) {
      if (dir > 0) atEnd();
      else ctx.up && ctx.up();
      return;
    }
    const b = blocks[i];
    edit(b, dir < 0 ? b.end - b.start : 0, el.children[i]);
  }
  function keys(e) {
    const box = open && open.box,
      at = box.selectionStart,
      flat = at === box.selectionEnd;
    if (e.isComposing) return;
    if (choosing && pick(e)) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      close();
      el.focus({ preventScroll: true });
    } else if (e.key === 'ArrowUp' && flat && !box.value.slice(0, at).includes('\n') && onEdgeLine(box, at, -1)) {
      e.preventDefault();
      step(-1);
    } else if (e.key === 'ArrowDown' && flat && !box.value.slice(at).includes('\n') && onEdgeLine(box, at, 1)) {
      e.preventDefault();
      step(1);
    } else if (e.key === 'Backspace' && flat && at === 0) {
      // joins this block to the one above it
      const i = blocks.findLastIndex(b => b.end <= open.start);
      if (i < 0) return;
      e.preventDefault();
      const from = blocks[i].end,
        to = open.start;
      close();
      remember();
      src = src.slice(0, from) + src.slice(to);
      change();
      paint();
      const k = blocks.findIndex(b => b.start <= from && b.end >= from);
      if (k >= 0) edit(blocks[k], from - blocks[k].start, el.children[k]);
    } else if (e.key === 'Enter' && flat && !e.shiftKey) {
      // a list goes on; an empty item ends it
      const line = box.value.slice(box.value.lastIndexOf('\n', at - 1) + 1, at),
        rest = /^[^\n]*/.exec(box.value.slice(at))[0],
        m = /^(\s*)([-*+]|(\d+)([.)]))\s+(\[[ xX]\]\s+)?/.exec(line);
      if (!m) return;
      e.preventDefault();
      if (line.length === m[0].length && !rest.trim()) put(box, '', at - line.length, at);
      else put(box, '\n' + m[1] + (m[3] ? +m[3] + 1 + m[4] : m[2]) + ' ' + (m[5] ? '[ ] ' : ''), at, at);
    } else if ((e.ctrlKey || e.metaKey) && /^[bi]$/i.test(e.key) && !e.altKey) {
      e.preventDefault();
      const m = /b/i.test(e.key) ? '**' : '*',
        z = box.selectionEnd;
      put(box, m + box.value.slice(at, z) + m, at, z);
      box.setSelectionRange(at + m.length, z + m.length);
    } else if ((e.ctrlKey || e.metaKey) && /^[zy]$/i.test(e.key) && !e.altKey && box.value === open.first) {
      // nothing left to take back here: on to what was done before it
      const back = /z/i.test(e.key) && !e.shiftKey;
      if (!back) return;
      e.preventDefault();
      close();
      el.focus({ preventScroll: true });
      undo(before, after);
    }
  }
  function undo(from, to) {
    if (!from.length) return;
    let was = from.pop();
    while (was === src && from.length) was = from.pop();
    if (was === src) return;
    to.push(src);
    src = was;
    paint();
    change();
  }

  // Pressing a block opens it with the cursor where you pressed. Links and boxes do their own work.
  el.addEventListener('click', e => {
    if (e.target.closest('a, button, .md-edit') || !getSelection().isCollapsed) return;
    const d = e.target.closest('.md-block');
    if (!d) return;
    const pos = document.caretPositionFromPoint ? document.caretPositionFromPoint(e.clientX, e.clientY) : null;
    let drawn = '';
    if (pos && d.contains(pos.offsetNode) && !d.classList.contains('md-mermaid') && !d.classList.contains('md-math')) {
      const r = document.createRange();
      r.setStart(d, 0);
      r.setEnd(pos.offsetNode, pos.offset);
      drawn = r.toString();
    }
    const start = moved(blocks[+d.dataset.i].start);
    close();
    const i = blocks.findLastIndex(x => x.start <= start),
      b = blocks[i];
    if (b) edit(b, sourceOffset(src.slice(b.start, b.end), drawn), el.children[i]);
  });
  el.addEventListener('pointerdown', pressed);
  addEventListener('pointerup', released);
  addEventListener('pointercancel', released);
  el.tabIndex = -1;
  el.addEventListener('keydown', e => {
    if (open || !(e.ctrlKey || e.metaKey) || e.altKey) return;
    const key = e.key.toLowerCase();
    if (key === 'z' && !e.shiftKey) {
      e.preventDefault();
      undo(before, after);
    } else if (key === 'y' || key === 'z') {
      e.preventDefault();
      undo(after, before);
    }
  });

  // ---------- what may follow "[[" ----------
  let choosing = null,
    asked = 0,
    caret = 0; // where you last wrote: names are only offered there
  function hide() {
    if (choosing) {
      choosing.el.remove();
      choosing = null;
    }
    asked++;
  }
  async function suggest(box) {
    const at = (caret = box.selectionStart),
      m = /\[\[([^\][\n|]{0,60})$/.exec(box.value.slice(0, at));
    if (!m || !complete) return hide();
    if (choosing && choosing.from !== at - m[1].length) hide(); // names for another place
    const turn = ++asked,
      found = await complete(m[1]);
    if (turn !== asked || !open || open.box !== box) return;
    if (box.selectionStart !== at) return hide();
    // The one you had moved to stays chosen when the names for your last letter come after it.
    const moved = choosing && choosing.i ? choosing.found[choosing.i].insert : null,
      on = Math.max(0, moved ? found.findIndex(f => f.insert === moved) : 0);
    if (choosing) choosing.el.remove();
    if (!found.length) {
      choosing = null;
      return;
    }
    const spot = caretSpot(box, at - m[1].length),
      list = h(
        'div',
        {
          class: 'menu-list even sheet-links',
          role: 'listbox',
          style: { left: Math.max(8, Math.min(spot.x, innerWidth - 380)) + 'px', top: spot.y + 'px' },
        },
        found.map((f, i) =>
          h(
            'button',
            {
              type: 'button',
              role: 'option',
              class: i === on ? 'on' : null,
              onmousedown: e => {
                e.preventDefault();
                take(i);
              },
            },
            f.label,
            f.where ? h('i', null, f.where) : null,
          ),
        ),
      );
    document.body.append(list);
    const size = list.getBoundingClientRect();
    if (size.bottom > innerHeight) list.style.top = Math.max(8, spot.y - size.height - 36) + 'px';
    choosing = { el: list, found, i: on, box, from: at - m[1].length, words: m[1] };
  }
  function take(i) {
    const { box, found, from } = choosing;
    const at = caret,
      shut = box.value.startsWith(']]', at) ? 2 : 0;
    hide();
    put(box, found[i].insert + ']]', from, at + shut);
  }
  /** Enter came before the names did: the link holds what you typed until the first name that fits is known. */
  async function takeFirst(box, from, words) {
    const at = from + words.length;
    hide();
    put(box, words + ']]', from, at + (box.value.startsWith(']]', at) ? 2 : 0));
    const [first] = await complete(words);
    if (!first || !open || open.box !== box || box.value.slice(from - 2, at + 2) !== `[[${words}]]`) return;
    const more = first.insert.length - words.length,
      kept = [box.selectionStart, box.selectionEnd].map(x => (x >= at ? x + more : x));
    put(box, first.insert, from, at);
    box.setSelectionRange(...kept);
  }
  function pick(e) {
    if (open.box.selectionStart !== caret || open.box.selectionEnd !== caret) return hide(); // you went elsewhere
    const s = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (s) {
      e.preventDefault();
      const k = choosing.el.children;
      k[choosing.i].classList.remove('on');
      choosing.i = (choosing.i + s + k.length) % k.length;
      k[choosing.i].classList.add('on');
      k[choosing.i].scrollIntoView({ block: 'nearest' });
      return true;
    }
    if (e.key === 'Enter' || e.key === 'Tab') {
      e.preventDefault();
      const { box, from, words, i } = choosing,
        now = box.value.slice(from, box.selectionStart);
      if (now === words || (i && choosing.found[i].label.toLowerCase().includes(now.toLowerCase()))) take(i);
      else takeFirst(box, from, now);
      return true;
    }
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      hide();
      return true;
    }
    return false;
  }

  paint();
  return {
    el,
    close,
    isOpen: () => !!open,
    text: words,
    start() {
      const i = blocks.findIndex(b => b.kind !== 'front');
      if (i < 0) atEnd();
      else edit(blocks[i], blocks[i].end - blocks[i].start, el.children[i]);
    },
    set(t) {
      src = plain(t);
      crlf = ends(t);
      told = src;
      before.length = after.length = 0;
      open = null;
      hide();
      paint();
    },
    /** The same page as it was written elsewhere: only what differs is drawn anew, and your cursor and what you are looking
        at stay where they were. Not while held() says that you are in the middle of something. */
    held: () => pressing || composing || (!open && holds()),
    take(t) {
      const box = open?.box;
      const room = bare(), sel = box && !room && [box.selectionStart, box.selectionEnd].map(x => x + open.start);
      if (room) shut();
      const next = plain(t), least = Math.min(src.length, next.length);
      let head = 0, tail = 0;
      while (head < least && src[head] === next[head]) head++;
      while (tail < least - head && src[src.length - 1 - tail] === next[next.length - 1 - tail]) tail++;
      const same = src.length - tail, by = next.length - src.length, // from here on all is as it was, only further on
        moves = at => (at <= head ? at : at >= same ? at + by : Math.min(at, same + by)),
        place = at => { const i = blocks.findIndex(b => b.end >= at); return i < 0 ? blocks.length - 1 : i; };
      // what holds still: the lines you write in, or the first block in view
      const view = el.closest('.scroller'), edge = view?.getBoundingClientRect().top ?? 0,
        first = [...el.children].findIndex(d => d.getBoundingClientRect().bottom > edge + 1),
        held = box || el.children[first], was = held?.getBoundingClientRect().top,
        stays = box ? null : blocks[first] && moves(blocks[first].start),
        focus = el.contains(document.activeElement);
      src = next;
      crlf = ends(t);
      told = src;
      before.length = after.length = 0; // taking back would take back what was written elsewhere
      open = null;
      hide();
      paint();
      if (room || (sel && !blocks.length)) atEnd();
      else if (sel) {
        const [a, z] = sel.map(moves), i = place(a), b = blocks[i], within = x => Math.max(0, Math.min(x, b.end) - b.start);
        edit(b, within(a), el.children[i]);
        open.box.setSelectionRange(within(a), within(z));
      } else if (focus && !el.contains(document.activeElement)) el.focus({ preventScroll: true });
      const now = open?.box || (held?.isConnected ? held : stays != null && el.children[place(stays)]);
      if (view && now && was != null && (box || was < edge || first > 0)) view.scrollTop += now.getBoundingClientRect().top - was;
    },
    destroy() {
      hide();
      removeEventListener('pointerup', released);
      removeEventListener('pointercancel', released);
    },
  };
}

// ---------- where the cursor is ----------
function mirror(box, upTo) {
  const c = getComputedStyle(box),
    m = h('div', {
      style: {
        position: 'absolute',
        visibility: 'hidden',
        whiteSpace: 'pre-wrap',
        overflowWrap: 'break-word',
        width: box.clientWidth + 'px',
      },
    });
  for (const p of ['font', 'fontSizeAdjust', 'lineHeight', 'letterSpacing', 'padding', 'textIndent', 'tabSize']) m.style[p] = c[p];
  const mark = h('span', null, '\u200b');
  m.append(box.value.slice(0, upTo), mark, box.value.slice(upTo));
  box.parentElement.append(m);
  const y = mark.offsetTop,
    x = mark.offsetLeft,
    line = mark.offsetHeight,
    all = m.scrollHeight;
  m.remove();
  return { x, y, line, all };
}
const caretSpot = (box, at) => {
  const r = box.getBoundingClientRect(),
    m = mirror(box, at);
  return { x: r.left + m.x, y: r.top + m.y + m.line + 6 };
};
const onEdgeLine = (box, at, dir) => {
  const m = mirror(box, at);
  return dir < 0 ? m.y < m.line : m.y + m.line * 1.6 > m.all;
};
function seeCaret(box) {
  const s = box.closest('.scroller');
  if (!s) return;
  const c = caretSpot(box, box.selectionStart),
    v = s.getBoundingClientRect();
  if (c.y > v.bottom - 40) s.scrollTop += c.y - v.bottom + 80;
  else if (c.y < v.top + 60) s.scrollTop -= v.top + 90 - c.y;
}
