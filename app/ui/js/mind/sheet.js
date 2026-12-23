/* A page of Markdown you edit where you read it. Everything is drawn except the block under your hands,
   which shows its own source. Only the characters you type change: the rest of the file is kept as it was. */
import { h } from '../dom.js';
import { direct, directionOf, languageOf, speak } from '../script.js';
import { begun, grid } from './cells.js';
import { chooser } from './choose.js';
import { deeper } from './indent.js';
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
    direct(want);
    want.push(end);
    const wide = [...el.children].find(d => d.reads === null), // a table you were in
      left = wide?.scrollLeft;
    const stays = new Set(want);
    for (const d of [...el.children]) if (!stays.has(d)) d.remove();
    want.forEach((d, i) => el.children[i] !== d && el.insertBefore(d, el.children[i] || null));
    const again = left && el.children[wide.dataset.i];
    if (again) {
      again.style.contentVisibility = 'visible'; // or it has no width yet to move in
      again.scrollLeft = left;
    }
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

  const CODE = new Set(['code', 'math', 'front']);
  /** The way what stands above it runs. */
  const over = box => {
    let x = box.previousElementSibling;
    while (x && (!x.dir || x.tagName === 'PRE')) x = x.previousElementSibling;
    return x ? x.dir : 'auto';
  };

  /* Opens a stretch of the source for editing in place of `at`, or one cell of the table there (see cells.js). */
  function edit(b, caret, at, cell) {
    const box = h('textarea', {
      class: 'md-edit is-' + (cell ? 'cell' : b.kind) + (b.kind === 'head' ? ' n' + (/^#+/.exec(src.slice(b.start)) || ['#'])[0].length : ''),
      rows: 1,
      spellcheck: 'true',
      'aria-label': 'Your words',
      'data-kept': 'yes',
    });
    box.value = cell ? cell.words : src.slice(b.start, b.end);
    open = { box, start: b.start, end: b.end, first: box.value, kind: cell ? 'cell' : b.kind, cell };
    editedAt = b.start;
    remember();
    if (cell) cell.put(box);
    else if (at.classList.contains('sheet-end')) at.before(box);
    else at.replaceWith(box);
    const runs = () => {
      const ways = CODE.has(b.kind) ? ['ltr'] : box.value.split(b.kind === 'text' || b.kind === 'quote' ? /\n[>\s]*\n/ : '\n').map(x => directionOf(x)).filter(Boolean);
      box.dir = ways[0] || (cell ? 'auto' : over(box));
      speak(box, !CODE.has(b.kind) && languageOf(box.value));
      box.classList.toggle('both', new Set(ways).size > 1);
    };
    const fit = () => {
      if (cell) return cell.fit(box);
      box.style.height = '0';
      box.style.height = box.scrollHeight + 'px';
    };
    runs();
    fit();
    box.focus({ preventScroll: true });
    box.setSelectionRange(caret, caret);
    seeCaret(box);
    box.addEventListener('input', () => {
      if (!open || open.box !== box) return;
      const now = cell ? cell.write(box.value) : box.value;
      src = src.slice(0, open.start) + now + src.slice(open.end);
      open.end = open.start + now.length;
      runs();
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
    if (cell) box.addEventListener('paste', e => cells.paste(e) && e.stopPropagation());
  }
  function close() {
    if (!open) return void (stale && paint());
    shut();
    paint();
  }
  const near = (pos, dir) => (dir < 0 ? blocks.findLastIndex(b => b.end <= pos) : blocks.findIndex(b => b.start >= pos));
  /** Out of this block into the one above or below it. */
  function step(dir) {
    const { start, end, box } = open,
      x = caretSpot(box, box.selectionStart).x;
    close();
    const i = near(dir < 0 ? start : end, dir);
    if (i < 0) {
      if (dir > 0) atEnd();
      else ctx.up && ctx.up();
      return;
    }
    const b = blocks[i];
    enter(i, dir < 0 ? b.end - b.start : 0, x);
  }
  /** Opens a block with the caret at a place in it; in a table, under x on the page. */
  function enter(i, at, x) {
    if (blocks[i].kind === 'table') cells.enter(i, at, x);
    else edit(blocks[i], at, el.children[i]);
  }
  function keys(e) {
    const box = open && open.box,
      at = box.selectionStart,
      flat = at === box.selectionEnd;
    if (e.isComposing) return;
    if (choosing && pick(e)) return;
    if (chosen.beyond(e) || (open.cell && cells.key(e))) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      close();
      el.focus({ preventScroll: true });
    } else if (e.key === 'ArrowUp' && flat && !e.shiftKey && !box.value.slice(0, at).includes('\n') && onEdgeLine(box, at, -1)) {
      e.preventDefault();
      step(-1);
    } else if (e.key === 'ArrowDown' && flat && !e.shiftKey && !box.value.slice(at).includes('\n') && onEdgeLine(box, at, 1)) {
      e.preventDefault();
      if (src.trim() || !ctx.down?.()) step(1); // an empty page may have something lying under it
    } else if (e.key === 'Backspace' && flat && at === 0) {
      // joins this block to the one above it
      const i = blocks.findLastIndex(b => b.end <= open.start);
      if (i < 0) return;
      e.preventDefault();
      if (blocks[i].kind === 'table') return step(-1); // it would be words of its last line
      const from = blocks[i].end,
        to = open.start;
      close();
      remember();
      src = src.slice(0, from) + src.slice(to);
      change();
      paint();
      const k = blocks.findIndex(b => b.start <= from && b.end >= from);
      if (k >= 0) edit(blocks[k], from - blocks[k].start, el.children[k]);
    } else if (e.key === 'F2' && open.kind === 'table') {
      e.preventDefault();
      cells.leaveSigns();
    } else if (e.key === 'Enter' && flat && !e.shiftKey && at === box.value.length && begun(box.value)) {
      // | a | b | is the head of a table
      e.preventDefault();
      const { start, end } = open,
        table = begun(box.value);
      close();
      swap(start, end, table);
      enter(
        blocks.findIndex(b => b.start === start),
        table.lastIndexOf('\n') + 2,
      );
    } else if (e.key === 'Enter' && flat && !e.shiftKey) {
      // a list goes on; an empty item ends it
      const line = box.value.slice(box.value.lastIndexOf('\n', at - 1) + 1, at),
        rest = /^[^\n]*/.exec(box.value.slice(at))[0],
        m = /^(\s*)([-*+]|(\d+)([.)]))\s+(\[[ xX]\]\s+)?/.exec(line);
      if (!m) return;
      e.preventDefault();
      if (line.length === m[0].length && !rest.trim()) put(box, '', at - line.length, at);
      else put(box, '\n' + m[1] + (m[3] ? +m[3] + 1 + m[4] : m[2]) + ' ' + (m[5] ? '[ ] ' : ''), at, at);
    } else if (e.key === 'Tab' && !e.ctrlKey && !e.altKey && !e.metaKey && !CODE.has(open.kind)) {
      // in a list it sets the item in or out; Escape and then Tab leaves the page
      const to = deeper(box.value, at, box.selectionEnd, e.shiftKey);
      if (!to) return;
      e.preventDefault();
      if (to.words === box.value.slice(to.from, to.to)) return;
      put(box, to.words, to.from, to.to);
      box.setSelectionRange(to.a, to.b);
    } else if ((e.ctrlKey || e.metaKey) && /^[bi]$/i.test(e.key) && !e.altKey && !(e.ctrlKey && e.metaKey)) {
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
      e.stopPropagation(); // the page would hear it too, and take back one more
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
    if (!d || (open?.cell && open.cell.td.contains(e.target))) return;
    const pos = document.caretPositionFromPoint ? document.caretPositionFromPoint(e.clientX, e.clientY) : null;
    let drawn = '';
    if (pos && d.contains(pos.offsetNode) && !d.classList.contains('md-mermaid') && !d.classList.contains('md-math')) {
      const r = document.createRange();
      r.setStart(d, 0);
      r.setEnd(pos.offsetNode, pos.offset);
      drawn = r.toString();
    }
    const b0 = blocks[+d.dataset.i],
      start = moved(b0.start),
      cell = b0.kind === 'table' && cells.press(e, d, pos);
    close();
    const i = blocks.findLastIndex(x => x.start <= start),
      b = blocks[i];
    if (cell && b?.kind === 'table') cell(i);
    else if (b) edit(b, sourceOffset(src.slice(b.start, b.end), drawn), el.children[i]);
  });
  el.addEventListener('mousedown', e => {
    // beside the words in the cell you write in
    if (open?.cell && e.target !== open.box && open.cell.td.contains(e.target)) e.preventDefault();
  });
  el.addEventListener('pointerdown', pressed);
  addEventListener('pointerup', released);
  addEventListener('pointercancel', released);
  el.tabIndex = -1;
  /** Puts words in place of a stretch, and the caret after them. `left`: what the page is when nothing more is written there. */
  function replace(from, to, words, caret, left) {
    close();
    remember();
    src = src.slice(0, from) + words + src.slice(to);
    paint();
    write(caret);
    if (left != null && open) open.was = left;
    change();
  }
  /** Other words in place of a stretch, as one step to undo. */
  function swap(from, to, words) {
    remember();
    src = src.slice(0, from) + words + src.slice(to);
    paint();
    change();
  }
  const cells = grid({
    el,
    edit,
    close,
    swap,
    step,
    replace,
    onEdgeLine,
    write: at => write(at),
    get src() {
      return src;
    },
    get blocks() {
      return blocks;
    },
    get open() {
      return open;
    },
  });
  const chosen = chooser({
    el,
    close,
    replace,
    write: at => write(at),
    paint: () => stale && paint(),
    get src() {
      return src;
    },
    get blocks() {
      return blocks;
    },
    get open() {
      return open;
    },
    moved,
    onEdgeLine,
    draws: () => el.querySelectorAll(':scope > .md-block'),
  });
  el.addEventListener('keydown', e => {
    if (open || chosen.key(e) || !(e.ctrlKey || e.metaKey) || e.altKey) return;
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

  /** Opens the page for writing at a place in its source. */
  function write(at) {
    const i = blocks.findLastIndex(b => b.start <= at),
      b = blocks[i];
    if (b && at <= b.end) return enter(i, at - b.start);
    if (b && !src.slice(b.end, at).includes('\n')) return edit({ ...b, end: at }, at - b.start, el.children[i]);
    const room = h('div'); // a place of its own, between two blocks
    el.insertBefore(room, el.children[i + 1] || null);
    edit({ start: at, end: at, kind: 'text' }, 0, room);
  }

  let next = null; // where to begin in a page that was written for you, while it is as it was written

  paint();
  return {
    el,
    close,
    /** Writes a whole text in for you, so that Ctrl+Z takes it back; the cursor at `at`, or nowhere.
        `stay`: you are busy elsewhere, so it is where you begin when you come into the page. */
    fill(t, at, stay) {
      close();
      remember();
      src = plain(t);
      crlf = ends(t);
      paint();
      change();
      if (at == null) return;
      const to = plain(t.slice(0, at)).length;
      if (stay) next = { to, src };
      else write(to);
    },
    isOpen: () => !!open,
    text: words,
    start() {
      const begin = next?.src === src ? next.to : null;
      next = null;
      if (begin != null) return write(begin);
      const i = blocks.findIndex(b => b.kind !== 'front');
      if (i < 0) atEnd();
      else enter(i, blocks[i].end - blocks[i].start);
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
    destroy() {
      hide();
      chosen.destroy();
      removeEventListener('pointerup', released);
      removeEventListener('pointercancel', released);
    },
  };
}

// ---------- where the cursor is ----------
function twin(box) {
  const c = getComputedStyle(box),
    m = h('div', {
      style: {
        position: 'absolute',
        visibility: 'hidden',
        whiteSpace: 'pre-wrap',
        overflowWrap: 'break-word',
        width: c.width, // to the fraction: a cell is as wide as its words
      },
    });
  for (const p of ['font', 'fontSizeAdjust', 'lineHeight', 'letterSpacing', 'padding', 'boxSizing', 'textIndent', 'tabSize']) m.style[p] = c[p];
  return m;
}
function mirror(box, upTo) {
  const m = twin(box),
    mark = h('span', null, '\u200b');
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
/* The words stay in one piece here: a mark between two letters would make a word wider than the cell it fits in. */
const onEdgeLine = (box, at, dir) => {
  const m = twin(box),
    r = document.createRange();
  m.append(box.value + '\u200b');
  box.parentElement.append(m);
  let here;
  for (const i of [at, at - 1]) {
    // a line's end has no place of its own everywhere: the letter before it has
    if (i < 0 || here?.height) continue;
    r.setStart(m.firstChild, i);
    r.setEnd(m.firstChild, i + 1);
    here = r.getBoundingClientRect();
  }
  const all = m.getBoundingClientRect();
  m.remove();
  return dir < 0 ? here.top - all.top < here.height : here.top - all.top + here.height * 1.6 > all.height;
};
function seeCaret(box) {
  const s = box.closest('.scroller');
  if (!s) return;
  const c = caretSpot(box, box.selectionStart),
    v = s.getBoundingClientRect();
  if (c.y > v.bottom - 40) s.scrollTop += c.y - v.bottom + 80;
  else if (c.y < v.top + 60) s.scrollTop -= v.top + 90 - c.y;
}
