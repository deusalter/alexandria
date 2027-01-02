/* A page of Markdown you edit where you read it. Everything is drawn except the block under your hands,
   which shows its own source. Only the characters you type change: the rest of the file is kept as it was. */
import { h } from '../dom.js';
import { formatBar, textRectsOf, visible } from '../format-bar.js';
import { announce } from '../pieces.js';
import { direct, directionOf, languageOf, speak } from '../script.js';
import { store } from '../store.js';
import { activeFormatsInText, formatKeyKind, toggleFormatInText } from '../../studio/format.js';
import { begun, cellAt, grid, placeIn as placeInTable } from './cells.js';
import { chooser } from './choose.js';
import { deeper } from './indent.js';
import { carry, endsOf, plain, withEnds } from './line-ends.js';
import { readFrontProp, writeFrontProp } from './front-edit.js';
import { blocksOf, draw, headOf, linksByName, sourceOffset } from './markdown.js';
import { samePlace } from './same-place.js';

const calls = d => [d, ...d.querySelectorAll('[data-fold]')].filter(c => c.dataset.fold);
const nameOf = c => c.dataset.fold + c.querySelector('.md-call-name').textContent;
/** Which callouts stand open in what is taken off the page. A field remembers those of the block it stands for. */
const foldsOf = d => d.folds || calls(d).map(c => ({ name: nameOf(c), shut: c.classList.contains('is-folded') }));

/* What a field has said since it was opened, and where in that you are: the browser takes back several letters at once, and does
   not tell when there is no more. left(): whether there is something to take back, though the field says what it said at first. */
function stepsOf(first) {
  let said = [first],
    at = 0,
    asked = false; // it was asked for more, and nothing came of it yet
  return {
    took(now, how) {
      asked = false;
      const before = at ? said.lastIndexOf(now, at - 1) : -1;
      if (how === 'historyUndo') at = before < 0 ? at : before;
      else if (how === 'historyRedo') at = Math.max(at, said.indexOf(now, at + 1));
      else {
        said = [...(at > 999 ? [first, ...said.slice(at - 900, at + 1)] : said.slice(0, at + 1)), now];
        at = said.length - 1;
      }
    },
    /** What it said last, when all of that was taken back. */
    last: () => (at === 0 && said.at(-1) !== first ? said.at(-1) : null),
    left() {
      if (at === 0 || asked) return false;
      return (asked = true);
    },
  };
}

/* text: the source. ctx: as in markdown.js, without tick. onChange(text) after every keystroke.
   complete(query) → Promise of [{ label, insert }] for what follows "[[". */
export function sheet({ text, ctx, onChange, complete, label = 'The note', prompt = '', ask = null, tell = () => {} }) {
  let src = plain(text),
    ends = endsOf(text), // what its lines end in in the file, also when that is not the same for all of them
    blocks = [],
    open = null,
    activeProp = null;
  const before = [], // the page as it was: { src, ends }
    after = [];
  /** Other words on the page. Every line that stays keeps its end. */
  const say = next => {
    ends = carry(ends, src, next);
    src = next;
  };
  const el = h('div', { class: 'sheet', role: 'group', 'aria-label': label });
  let told = src; // what onChange last heard
  const liveSrc = () => {
    if (!activeProp) return src;
    const { blockIndex, key, type, initial, input } = activeProp;
    if (input.value === initial) return src;
    const b = blocks[blockIndex];
    if (!b || b.kind !== 'front') return src;
    const front = src.slice(b.start, b.end);
    const updated = writeFrontProp(front, key, input.value, type);
    return updated === front ? src : src.slice(0, b.start) + updated + src.slice(b.end);
  };
  const words = () => {
    if (bare()) return withEnds(open.was, carry(ends, src, open.was));
    const cur = liveSrc();
    return cur === src ? withEnds(src, ends) : withEnds(cur, carry(ends, src, cur));
  };
  const change = () => {
    told = src;
    onChange(words());
  };
  const remember = () => {
    if (before.at(-1)?.src !== src) before.push({ src, ends });
    if (before.length > 200) before.shift();
    after.length = 0;
  };
  /** Ticks a box, given where it is in its block. */
  const tick = (d, inBlock, on) => {
    const at = moved(blocks[+d.dataset.i].start) + inBlock;
    close();
    remember();
    say(src.slice(0, at) + (on ? 'x' : ' ') + src.slice(at + 1));
    const box = [...el.querySelectorAll('.md-box')].indexOf(document.activeElement);
    paint();
    if (box >= 0) el.querySelectorAll('.md-box')[box]?.focus({ preventScroll: true }); // drawn again under your hand
    change();
  };

  /* While a press is under way the page stays as it is, so that what was pressed is still there when it is let go. */
  let composing = false; // a word is being put together by a keyboard that needs several keys for it
  el.addEventListener('compositionstart', () => (composing = true));
  for (const over of ['compositionend', 'focusout']) el.addEventListener(over, () => (composing = false));
  let pressing = false,
    stale = false,
    painted = src,
    editedAt = 0;
  const pressed = () => (pressing = true);
  const released = () =>
    pressing &&
    setTimeout(() => {
      pressing = false;
      if (!open && !activeProp) close();
    });
  /** Where a place in the page as drawn is in the source now. */
  const moved = at => (at > editedAt ? at + src.length - painted.length : at);

  /** What stands on the page in place of the block under your hands: your words, or the table they are in. */
  const held = () => open && (open.cell ? open.cell.td.closest('.md-block') : open.box);
  function paint() {
    stale = false;
    painted = src;
    blocks = blocksOf(src);
    const links = linksByName(src),
      led = JSON.stringify([...links]),
      wordsOf = b => src.slice(b.start, b.end);
    // A block that reads the same is the same element: a long page keeps its place, and only what changed is drawn. Those
    // above what you wrote and those below it are known by where they stand, the others by what they say.
    const fresh = [],
      want = [],
      mine = held(),
      reading = blocks.map(b => b.kind + wordsOf(b) + (links.size && wordsOf(b).includes(']') ? led : '')), // where a link by a name leads stands in another block
      known = new Map(), // the number of a block → the element it was
      kids = [...el.children].filter(d => d !== end);
    let top = 0,
      low = 0;
    while (top < reading.length && kids[top]?.reads === reading[top]) known.set(top, kids[top++]);
    while (low < Math.min(reading.length, kids.length) - top && kids.at(-1 - low).reads === reading.at(-1 - low)) known.set(reading.length - 1 - low, kids.at(-1 - low++));
    const had = new Map();
    for (const d of kids.slice(top, kids.length - low)) if (d.reads) had.set(d.reads, [...(had.get(d.reads) || []), d]);
    blocks.forEach((b, i) => {
      if (open && b.end > open.start && b.start < open.end) return void (mine.dataset.i = i); // under your hands
      if (open && b.start >= open.end && !want.includes(mine)) want.push(mine);
      const reads = reading[i];
      let d = known.get(i) || had.get(reads)?.shift();
      if (!d) {
        d = draw({ ...b, start: 0, end: b.end - b.start }, wordsOf(b), { ...ctx, links, tick: (at, on) => tick(d, at, on) });
        d.classList.add('md-block');
        if (b.kind === 'front') {
          d.append(h('button', {
            type: 'button',
            class: 'md-props-raw',
            title: 'Edit raw properties (F2)',
            onclick: e => {
              e.stopPropagation();
              const idx = +d.dataset.i;
              const fb = blocks[idx];
              if (fb) { close(); edit(fb, 0, el.children[idx]); }
            },
          }, 'Source'));
        }
        d.reads = reads;
        fresh.push(d);
      }
      d.dataset.i = i;
      want.push(d);
    });
    if (open && !want.includes(mine)) want.push(mine);
    direct(want);
    want.push(end);
    const wide = [...el.children].find(d => d.reads === null), // a table you were in
      left = wide?.scrollLeft;
    const stays = new Set(want);
    const gone = [...el.children].filter(d => !stays.has(d));
    // A callout you opened stays open when its block is drawn again, and one you shut stays shut.
    const folds = gone.flatMap(foldsOf);
    for (const c of folds.length ? fresh.flatMap(calls) : []) {
      const k = folds.findIndex(f => f.name === nameOf(c));
      if (k >= 0 && folds.splice(k, 1)[0].shut !== c.classList.contains('is-folded')) c.querySelector('.md-call-toggle').click();
    }
    for (const d of gone) d.remove();
    want.forEach((d, i) => {
      // The block under your hands is never moved itself, since that would take the caret out of it.
      if (d === mine) while (el.children[i] !== d) el.append(el.children[i]);
      else if (el.children[i] !== d) el.insertBefore(d, el.children[i] || null);
    });
    const again = left && el.children[wide.dataset.i];
    if (again) {
      again.style.contentVisibility = 'visible'; // or it has no width yet to move in
      again.scrollLeft = left;
    }
    if (el.querySelector('.md-math:not([data-math-done]), pre[data-lang="mermaid"]:not([data-mermaid-done])')) {
      import('./enhance.js').then(m => m.enhance(el)).catch(() => {});
    }
    el.classList.toggle('is-empty', Boolean(prompt && !blocks.length && !open));
  }
  const end = h('button', {
    type: 'button',
    class: 'sheet-end',
    'aria-label': 'Write at the end',
    ...(prompt ? { 'data-prompt': prompt } : {}),
    onclick: atEnd,
  });
  /** What stands between the words there are and new ones at the end. */
  const gap = s => (!s || s.endsWith('\n\n') ? '' : s.endsWith('\n') ? '\n' : '\n\n');
  function atEnd() {
    close();
    const was = src;
    say(src + gap(src));
    edit({ start: src.length, end: src.length, kind: 'text' }, 0, el.lastChild);
    open.was = was; // nothing written there: nothing changed
    open.gap = src.slice(was.length);
  }
  /** Writes for you, so that Ctrl+Z takes it back like anything you typed. */
  function put(box, text, from, to) {
    box.focus({ preventScroll: true });
    box.setSelectionRange(from, to);
    if (text || from !== to) document.execCommand(text ? 'insertText' : 'delete', false, text);
  }
  // Italic, bold, underline and mark via the shared Studio formatting engine.
  let quietSel = false;
  function formatOpen(box, kind) {
    const wasEmpty = box.selectionStart === box.selectionEnd;
    const res = toggleFormatInText(box.value, box.selectionStart, box.selectionEnd, kind);
    if (!res) return;
    if (wasEmpty) {
      quietSel = true;
      setTimeout(() => { quietSel = false; }, 0);
    }
    if (res.changed) put(box, res.insert, res.editFrom, res.editTo);
    box.setSelectionRange(res.from, res.to);
  }
  function formatChosen(kind) {
    const c = chosen.now();
    if (!c || CODE.has(blocks[c.a]?.kind)) return false;
    const res = toggleFormatInText(src, c.words, c.to, kind);
    if (!res || !res.changed) return false;
    swap(res.editFrom, res.editTo, res.insert);
    chosen.select(res.from, res.to);
    return true;
  }
  const bare = () => open && open.was != null && open.start === open.end; // the room at the end, with nothing in it
  const shut = () => {
    bar?.hide();
    if (bare()) {
      if (before.at(-1)?.src === src) before.pop();
      say(open.was);
      if (told !== src) change(); // written there and taken out again
    }
    open = null;
    hide();
  };

  /** Where the block under your hands stands in the page as it is now elsewhere; null when that cannot be told. */
  function placeIn(now) {
    const size = open.end - open.start,
      most = Math.min(src.length, now.length);
    let same = 0,
      rest = 0;
    while (same < most && src[same] === now[same]) same++;
    while (rest < most - same && src.at(-1 - rest) === now.at(-1 - rest)) rest++;
    let start = -1;
    if (same >= open.end) start = open.start;
    else if (src.length - rest <= open.start) start = open.start + now.length - src.length;
    else {
      // Changed above and below it, or moved: found by its words, where they stand once.
      const block = src.slice(open.start, open.end),
        once = s => (s.indexOf(block) === s.lastIndexOf(block) ? s.indexOf(block) : -1);
      if (block.trim() && once(src) >= 0) start = once(now);
    }
    if (start < 0) return null;
    // It has to be whole blocks there too, or something would stand in the file that the page does not show.
    const cut = at => blocksOf(now).some(b => b.start < at && b.end > at);
    return cut(start) || cut(start + size) ? null : { start, end: start + size };
  }

  /** Before the page is drawn from what was written elsewhere: gives what puts it back to where you were looking. The block
      you write in holds still, or else the first one in view that is still there. */
  function steady(moves) {
    const view = el.closest('.scroller');
    if (!view) return () => {};
    const edge = view.getBoundingClientRect().top, box = open?.box, was = box?.getBoundingClientRect().top, mine = held();
    const seen = [...el.children].flatMap((d, i) => {
      const r = d.getBoundingClientRect();
      return d === end || d === mine || !blocks[i] || r.bottom <= edge + 1 || r.top >= innerHeight ? [] : [{ d, first: i === 0, top: r.top, to: moves(moved(blocks[i].start)) }];
    });
    return () => {
      const x = open ? { d: open.box, top: was } : seen.find(x => x.d.isConnected || x.to !== null);
      if (!x || (x.first && x.top >= edge)) return; // at the very top you see what is new there
      const now = x.d.isConnected ? x.d : el.children[blockAt(x.to)];
      view.scrollTop += now.getBoundingClientRect().top - x.top;
    };
  }
  const blockAt = at => { const i = blocks.findIndex(b => b.end >= at); return i < 0 ? blocks.length - 1 : i; };
  /** The change is in the block under your hands, and all you wrote is saved: it is opened again as it is now, with your
      caret at the word it was at. When that word is gone it is let go: what you type must not land in another. */
  function reopen(now, endsNow, moves) {
    const { box, start, end, cell, kind } = open, at = x => (cell ? placeInTable(src.slice(start, end), cell.r, cell.c, x) : x);
    const [a, z] = [box.selectionStart, box.selectionEnd].map(x => moves(at(x) + start)), back = steady(moves);
    src = told = now;
    ends = endsNow;
    before.length = after.length = 0;
    open = null;
    hide();
    paint();
    if (a !== null && blocks.length) {
      const i = blockAt(a), b = blocks[i], within = x => Math.max(0, Math.min(x, b.end) - b.start);
      if (b.kind === 'table' && kind !== 'table') {
        cells.enter(i, within(a));
        const to = cellAt(src.slice(b.start, b.end), within(z ?? a)), { r, c } = open.cell;
        if (to.r === r && to.c === c && to.n > open.box.selectionStart) open.box.selectionEnd = to.n;
      } else {
        edit(b, within(a), el.children[i]);
        open.box.setSelectionRange(within(a), within(z ?? a));
      }
    } else el.focus({ preventScroll: true });
    back();
  }
  const CODE = new Set(['code', 'math', 'front', 'indented']);
  /** The way what stands above it runs. */
  const over = box => {
    let x = box.previousElementSibling;
    while (x && (!x.dir || x.tagName === 'PRE')) x = x.previousElementSibling;
    return x ? x.dir : 'auto';
  };

  /* Opens a stretch of the source for editing in place of `at`, or one cell of the table there (see cells.js). */
  function edit(b, caret, at, cell) {
    const box = h('textarea', {
      class: 'md-edit is-' + (cell ? 'cell' : b.kind) + (b.kind === 'head' ? ' n' + headOf(b, src).level : ''),
      rows: 1,
      spellcheck: 'true',
      'aria-label': 'Your words',
      ...(prompt && !cell && !src.trim() ? { placeholder: prompt } : {}),
      'data-kept': 'yes',
    });
    el.classList.remove('is-empty');
    box.value = cell ? cell.words : src.slice(b.start, b.end);
    open = { box, start: b.start, end: b.end, first: box.value, kind: cell ? 'cell' : b.kind, cell, block: src.slice(b.start, b.end) };
    open.steps = stepsOf(box.value);
    open.had = new Map([[open.block, ends]]);
    if (!cell) box.folds = foldsOf(at);
    editedAt = b.start;
    remember();
    if (cell) cell.put(box);
    else if (at.classList.contains('sheet-end')) at.before(box);
    else at.replaceWith(box);
    const runs = () => {
      const ways = CODE.has(b.kind) ? ['ltr'] : box.value.split('\n').map(x => directionOf(x)).filter(Boolean);
      box.runs = ways[0]; // so that it keeps it when the page is drawn around it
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
    box.addEventListener('input', e => {
      if (!open || open.box !== box) return;
      open.steps.took(box.value, e.inputType);
      const now = cell ? cell.write(box.value) : box.value;
      say(src.slice(0, open.start) + now + src.slice(open.end));
      if (typeof ends !== 'string') {
        // Words that were in the field before have the ends they had, also when Ctrl+Z brought them back.
        ends = open.had.get(now) || ends;
        if (open.had.size < 2000) open.had.set(now, ends);
      }
      open.end = open.start + now.length;
      runs();
      fit();
      change();
      suggest(box);
    });
    box.addEventListener('blur', e => {
      if (bar?.el.contains(e.relatedTarget) || bar?.el.contains(document.activeElement)) return;
      if (open && open.box === box && !box.isSameNode(document.activeElement)) {
        shut();
        if (pressing) stale = true;
        else paint();
      }
    });
    box.addEventListener('select', () => {
      if (open?.box !== box || quietSel) return;
      if (!bar?.el.hidden) { bar.sync(); bar.move(); }
      else bar?.later();
    });
    box.addEventListener('keydown', keys);
    if (cell) box.addEventListener('paste', e => cells.paste(e) && e.stopPropagation());
  }
  function close() {
    if (activeProp) activeProp.finish(true);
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
    if ((choosing && pick(e)) || shutting(e)) return;
    if (bar?.key(e)) { e.preventDefault(); e.stopPropagation(); return; }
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
      say(src.slice(0, from) + src.slice(to));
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
    } else if (!CODE.has(open.kind) && formatKeyKind(e)) {
      e.preventDefault();
      formatOpen(box, formatKeyKind(e));
      if (!bar?.el.hidden) { bar.sync(); bar.move(); }
    } else if ((e.ctrlKey || e.metaKey) && /^[zy]$/i.test(e.key) && !e.altKey && box.value === open.first) {
      // nothing left to take back here: on to what was done before it
      const back = /z/i.test(e.key) && !e.shiftKey;
      if (!back || open.steps.left()) return; // you wrote in it and took it out again: that comes back first
      e.preventDefault();
      e.stopPropagation(); // the page would hear it too, and take back one more
      const last = open.cell ? null : open.steps.last(), on = last === null ? null : src.slice(0, open.start) + last + src.slice(open.end);
      if (on !== null) after.push({ src: on, ends: carry(ends, src, on) }); // the field goes, and Ctrl+Y still leads to it
      close();
      el.focus({ preventScroll: true });
      undo(before, after);
    }
  }
  function undo(from, to) {
    if (!from.length) return;
    let was = from.pop();
    while (was.src === src && from.length) was = from.pop();
    if (was.src === src) return;
    to.push({ src, ends });
    ({ src, ends } = was);
    paint();
    change();
  }

  /** Only Source can edit values that cannot round-trip through a single line. */
  let pendingPropKey = null;
  function editProp(blockIndex, propEl) {
    const b = blocks[blockIndex];
    if (!b || b.kind !== 'front') return false;
    const key = propEl.dataset.propKey, type = propEl.dataset.propType || 'text';
    const frontSrc = src.slice(b.start, b.end);
    const info = readFrontProp(frontSrc, key, type);
    if (!info) return false;
    close();
    const hadValSpan = !!propEl.querySelector('.md-prop-val');
    const valSpan = propEl.querySelector('.md-prop-val') || propEl.appendChild(h('span', { class: 'md-prop-val' }));
    const oldChildren = [...valSpan.childNodes];
    const restoreVal = () => (hadValSpan ? valSpan.replaceChildren(...oldChildren) : valSpan.remove());
    const input = h('input', {
      type: 'text',
      class: 'md-prop-edit',
      value: info.value,
      'aria-label': key,
      size: Math.max(8, Math.min(48, info.value.length + 2)),
    });
    let done = false;
    const finish = (commit, move = 0, focusSheet = false) => {
      if (done) return;
      done = true;
      if (activeProp?.input === input) activeProp = null;
      const nextRaw = input.value;
      if (commit && nextRaw !== info.value) {
        const curBlock = blocks[blockIndex];
        if (curBlock && curBlock.kind === 'front') {
          const updated = writeFrontProp(src.slice(curBlock.start, curBlock.end), key, nextRaw, type);
          if (updated !== src.slice(curBlock.start, curBlock.end)) swap(curBlock.start, curBlock.end, updated);
          else restoreVal();
        }
      } else {
        restoreVal();
        if (!commit && nextRaw !== info.value) onChange(words());
      }
      if (move) {
        const frontEl = el.children[blockIndex];
        const all = frontEl ? [...frontEl.querySelectorAll('.md-prop')] : [];
        const nextIdx = all.findIndex(p => p.dataset.propKey === key) + move;
        if (all[nextIdx]) editProp(blockIndex, all[nextIdx]);
      } else if (pendingPropKey) {
        const nextKey = pendingPropKey;
        pendingPropKey = null;
        const frontEl = el.children[blockIndex];
        const nextProp = frontEl?.querySelector(`.md-prop[data-prop-key="${CSS.escape(nextKey)}"]`);
        if (nextProp) editProp(blockIndex, nextProp);
      } else if (focusSheet) {
        el.focus({ preventScroll: true });
      }
    };
    activeProp = { blockIndex, key, type, initial: info.value, input, finish };
    input.addEventListener('input', () => {
      input.size = Math.max(8, Math.min(48, input.value.length + 2));
      onChange(words());
    });
    input.addEventListener('keydown', e => {
      if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); finish(true, 0, true); }
      else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); finish(false, 0, true); }
      else if (e.key === 'Tab') { e.preventDefault(); e.stopPropagation(); finish(true, e.shiftKey ? -1 : 1); }
      else if (e.key === 'F2') {
        e.preventDefault(); e.stopPropagation();
        finish(true);
        const fb = blocks[blockIndex];
        if (fb) edit(fb, 0, el.children[blockIndex]);
      }
    });
    input.addEventListener('blur', () => finish(true));
    valSpan.replaceChildren(input);
    input.focus({ preventScroll: true });
    input.select();
    return true;
  }

  // Pressing a block opens it with the cursor where you pressed. Links and boxes do their own work.
  el.addEventListener('click', e => {
    if (e.target.closest('a, button, input, video, .md-film.runs, .md-edit') || !getSelection().isCollapsed) return;
    const d = e.target.closest('.md-block');
    if (!d || (open?.cell && open.cell.td.contains(e.target))) return;
    if (d.classList.contains('md-front')) {
      const propEl = e.target.closest('.md-prop');
      if (propEl && editProp(+d.dataset.i, propEl)) return;
      return; // never dump raw YAML block unless explicitly asked via Source / F2
    }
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
    if (activeProp) {
      const nextProp = e.target.closest?.('.md-prop');
      if (nextProp && nextProp.dataset.propKey && nextProp.dataset.propKey !== activeProp.key && !e.target.closest('a, button, input')) {
        pendingPropKey = nextProp.dataset.propKey;
        e.preventDefault();
        activeProp.finish(true);
        return;
      }
    }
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
    say(src.slice(0, from) + words + src.slice(to));
    paint();
    write(caret);
    if (left != null && open) open.was = left;
    change();
  }
  /** Other words in place of a stretch, as one step to undo. */
  function swap(from, to, words) {
    remember();
    say(src.slice(0, from) + words + src.slice(to));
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
  const barHost = () => el.closest('.page.mind, .desk-beside, .desk-host') || el.closest('.scroller') || el.parentElement;
  const barScroll = () => el.closest('.scroller') || el.parentElement;
  const bar = formatBar({
    root: barHost,
    scrollEl: barScroll,
    contentEl: el,
    enabled: () => store.get('studio.selectionBar', true),
    hasSelection() {
      if (composing) return false;
      if (open) {
        if (CODE.has(open.kind)) return false;
        const { selectionStart: a, selectionEnd: b, value } = open.box;
        return a !== b && !!value.slice(a, b).trim();
      }
      const c = chosen.now();
      return !!(c && !CODE.has(blocks[c.a]?.kind) && src.slice(c.words, c.to).trim());
    },
    editorFocused: () => (open ? document.activeElement === open.box : !!chosen.now()),
    active() {
      if (open) return activeFormatsInText(open.box.value, open.box.selectionStart, open.box.selectionEnd);
      const c = chosen.now();
      return c ? activeFormatsInText(src, c.words, c.to) : {};
    },
    toggle(kind, { fromBar }) {
      if (open) {
        formatOpen(open.box, kind);
        if (!fromBar) open.box.focus({ preventScroll: true });
      } else {
        formatChosen(kind);
        if (!fromBar) el.focus({ preventScroll: true });
      }
    },
    geometry: () => sheetBarGeometry(el, open, barHost(), barScroll()),
    focusBack: () => (open ? open.box : el).focus({ preventScroll: true }),
    ask,
    say: msg => tell(msg),
  });
  bar.el.addEventListener('focusout', e => {
    if (open && !bar.el.contains(e.relatedTarget) && !open.box.isSameNode(e.relatedTarget)) {
      shut();
      if (pressing) stale = true;
      else paint();
    }
  });
  const onSelection = () => {
    if (!el.isConnected || quietSel) return;
    if (open) {
      if (document.activeElement === open.box) {
        if (open.box.selectionStart !== open.box.selectionEnd) {
          if (!bar.el.hidden) { bar.sync(); bar.move(); }
          else bar.later();
        } else {
          bar.hide();
        }
      }
    } else if (chosen.now()) {
      if (!bar.el.hidden) { bar.sync(); bar.move(); }
      else bar.later();
    } else if (!bar.el.hidden) {
      bar.hide();
    }
  };
  document.addEventListener('selectionchange', onSelection);
  const onBarKey = e => {
    if (!el.isConnected) return;
    if (bar.el.contains(e.target) || (!open && chosen.now())) {
      if (bar.key(e)) { e.preventDefault(); e.stopPropagation(); return; }
      const fk = !open && formatKeyKind(e);
      if (fk && chosen.now()) {
        e.preventDefault();
        e.stopPropagation();
        formatChosen(fk);
        if (!bar.el.hidden) { bar.sync(); bar.move(); }
      }
    }
  };
  document.addEventListener('keydown', onBarKey, true);

  el.addEventListener('keydown', e => {
    // In the field of a property the keys are for its words, not for the page around it.
    if (open || activeProp || chosen.key(e) || !(e.ctrlKey || e.metaKey) || e.altKey) return;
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
  // The names are not where your caret is, so the one Enter would take is said, when it is another than before.
  let named = '';
  function sayChosen() {
    const f = choosing?.found[choosing.i];
    if (!f || f.insert === named) return;
    named = f.insert;
    announce(`${f.label}${f.where ? ', ' + f.where : ''}. ${choosing.i + 1} of ${choosing.found.length}.`);
  }
  function hide() {
    named = '';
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
    sayChosen();
  }
  /** The rest of the link the caret is in, when it is closed on its line: how much of the old name is left, and what
      stands behind the name, a heading or words of your own, which stay. */
  const restAt = (value, at) => {
    const [all, name, more] = /^([^\][\n|#\\]*)([^\][\n]*)\]\]/.exec(value.slice(at)) || ['', '', ''];
    return { to: at + all.length, name, more };
  };
  const shaped = (insert, more) => (more ? insert.split('|')[0] : insert) + more + ']]';
  function take(i) {
    const { box, found, from } = choosing;
    const { to, more } = restAt(box.value, caret);
    hide();
    put(box, shaped(found[i].insert, more), from, to);
    closed = closedAt(box, from);
    announce(`Linked to ${found[i].label}.`);
  }
  /** "]]" typed by habit where the link is closed already: behind a name you have just chosen, or at the end of one you
      mended. It is not written twice. */
  let closed = null;
  /** Unless a bracket of yours stands open before the link: then it is that one you close. */
  const closedAt = (box, from) => {
    const before = box.value.slice(box.value.lastIndexOf('\n', from - 1) + 1, from - 2);
    return before.split('[').length > before.split(']').length ? null : { box, value: box.value, at: box.selectionStart, left: 2 };
  };
  function shutting(e) {
    const { box } = open,
      at = box.selectionStart,
      { value } = box,
      sign = e.getModifierState('AltGraph');
    if (e.key !== ']' || at !== box.selectionEnd || (!sign && (e.ctrlKey || e.metaKey))) return void (e.key.length === 1 && (closed = null));
    if (!closed || !closed.left || closed.box !== box || closed.value !== value || closed.at !== at) {
      closed = null;
      if (CODE.has(open.kind) || !value.startsWith(']]', at) || !/\[\[[^\][\n]+$/.test(value.slice(0, at))) return;
      closed = { box, value, at, left: 2, over: true };
    }
    e.preventDefault();
    hide();
    closed.left--;
    if (closed.over) box.setSelectionRange(++closed.at, closed.at);
    return true;
  }
  /** Enter came before the names did: the link holds what you typed until the first name that fits is known. */
  async function takeFirst(box, from, words) {
    const rest = restAt(box.value, from + words.length),
      now = words + rest.name + rest.more + ']]',
      at = from + now.length;
    hide();
    if (rest.to === from + words.length) put(box, ']]', rest.to, rest.to);
    else box.setSelectionRange(at, at);
    closed = closedAt(box, from);
    const [first] = await complete(words);
    if (!first || !open || open.box !== box || box.value.slice(from - 2, at) !== '[[' + now) return;
    const linked = shaped(first.insert, rest.more),
      kept = [box.selectionStart, box.selectionEnd].map(x => (x >= at ? x + linked.length - now.length : x)),
      still = closed?.value === box.value;
    put(box, linked, from, at);
    box.setSelectionRange(...kept);
    if (still) Object.assign(closed, { value: box.value, at: kept[0] });
    announce(`Linked to ${first.label}.`);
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
      sayChosen();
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
        `stay`: you are busy elsewhere, so it is where you begin when you come into the page.
        `again`: the same text with another name in it, which is no step of its own and nothing to save yet. */
    fill(t, at, stay, again) {
      const here = open && el.contains(document.activeElement); // you have come into the page already
      close();
      if (!again) remember();
      src = plain(t);
      ends = endsOf(t);
      paint();
      if (!again) change();
      if (at == null) return;
      const to = plain(t.slice(0, at)).length;
      if (stay && !here) next = { to, src };
      else write(to);
    },
    isOpen: () => !!open || !!activeProp,
    /** While you write, a link there is not drawn. For each list of ways a link is written: on which line of the words under
        your hands the first of them stands, from the top of their field. */
    written(links) {
      if (!open || ['code', 'math', 'comment'].includes(open.kind)) return null;
      const { box, cell } = open,
        blank = s => s.replace(DEAD, (m, link) => link || ' '.repeat(m.length)),
        live = blank(box.value),
        first = way => {
          const raw = way && (cell ? way.replaceAll('\\|', '|') : way), // in a cell the upright line needs no sign
            seen = raw && blank(raw);
          if (!seen?.trim()) return -1;
          for (let at = live.indexOf(seen); at >= 0; at = live.indexOf(seen, at + 1)) if (live[at - 1] !== '!' && box.value.startsWith(raw, at)) return at; // after ! it is shown, not led to
          return -1;
        },
        places = links.map(ways => ways.map(first).filter(at => at >= 0)).map(ats => (ats.length ? Math.min(...ats) : -1)),
        parts = [],
        marks = new Map();
      let from = 0;
      for (const at of [...new Set(places)].filter(at => at >= 0).sort((a, b) => a - b)) {
        marks.set(at, h('span', null, box.value[at]));
        parts.push(box.value.slice(from, at), marks.get(at));
        from = at + 1;
      }
      if (!marks.size) return { box, lines: links.map(() => null) };
      const copy = copyOf(box, el.parentElement, ...parts, box.value.slice(from)),
        lines = places.map(at => (at < 0 ? null : { y: marks.get(at).offsetTop, high: marks.get(at).offsetHeight }));
      copy.remove();
      return { box, lines };
    },
    /** One step back, or on again. */
    undo(on) {
      close();
      undo(...(on ? [after, before] : [before, after]));
    },
    text: words,
    /** Whether nothing you could go back to stands behind what is there. */
    atFirst: () => !open && !before.some(x => x.src !== src),
    /** The words you have chosen, as places in the source, or null. */
    picked() {
      if (open) return open.cell || open.box.selectionStart === open.box.selectionEnd ? null : { from: open.start + open.box.selectionStart, to: open.start + open.box.selectionEnd };
      const c = chosen.now();
      return c && { from: c.words, to: c.to };
    },
    /** Where you are writing, or null; and back to it. */
    get at() {
      return open && !open.cell && !bare() ? open.start + open.box.selectionStart : null;
    },
    back(at) {
      if (at == null || at > src.length) el.focus({ preventScroll: true });
      else write(at);
    },
    /** Where a stretch of the source stands on the page: ranges, none in the block you write in. */
    shown: chosen.shown,
    /** The paragraph at a source offset. A new editing box can stand between
     * painted blocks or after the last one, and it may hold several paragraphs. */
    topAt(at) {
      if (open && at >= open.start && at < open.end) {
        const top = held().getBoundingClientRect().top;
        if (open.cell || !open.box.value.slice(0, at - open.start).includes('\n')) return top;
        return top + mirror(open.box, at - open.start).y;
      }
      const index = blocks.findLastIndex(b => moved(b.start) <= at);
      return el.querySelector(':scope > [data-i="' + index + '"]')?.getBoundingClientRect().top;
    },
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
      ends = endsOf(t);
      told = src;
      before.length = after.length = 0;
      open = null;
      hide();
      paint();
    },
    /** Takes in what was written elsewhere, all you wrote being saved. The block under your hands keeps its place and your
        caret; false when a press is under way, or a word being put together, and nothing was done. */
    follow(t) {
      if (pressing || activeProp) return false;
      const now = plain(t),
        moves = samePlace(bare() ? open.was : src, now);
      let next = now;
      if (bare()) {
        open.was = now;
        open.gap = gap(now);
        next += open.gap;
        open.start = open.end = next.length;
      } else if (open) {
        const mine = placeIn(now);
        if (!mine) return !composing && (reopen(now, endsOf(t), moves), true);
        if (open.was != null) {
          // begun at the end: this is the page again when you take your words out
          const above = now.slice(0, mine.start),
            below = now.slice(mine.end);
          open.was = open.gap && above.endsWith(open.gap) ? above.slice(0, -open.gap.length) + below : above + below.replace(/^\n+/, '');
        }
        open.start = mine.start;
        open.end = mine.end;
      }
      const back = steady(moves);
      src = told = now;
      ends = endsOf(t);
      say(next);
      before.length = after.length = 0; // going back would take away what the other wrote
      if (open) {
        open.had = new Map([[src.slice(open.start, open.end), ends]]);
        editedAt = open.start;
        const was = bare() ? src : src.slice(0, open.start) + open.block + src.slice(open.end);
        before.push({ src: was, ends: carry(ends, src, was) });
      }
      paint();
      back();
      return true;
    },
    destroy() {
      hide();
      bar.destroy();
      document.removeEventListener('selectionchange', onSelection);
      document.removeEventListener('keydown', onBarKey, true);
      chosen.destroy();
      removeEventListener('pointerup', released);
      removeEventListener('pointercancel', released);
    },
  };
}

// ---------- where the cursor is ----------
/** An empty copy of a field, to lay its words out in. */
function twin(box) {
  const c = getComputedStyle(box),
    m = h('div', {
      style: {
        position: 'absolute',
        visibility: 'hidden',
        whiteSpace: 'pre-wrap',
        width: c.width, // to the fraction: a cell is as wide as its words
      },
    });
  for (const p of ['font', 'fontSizeAdjust', 'lineHeight', 'letterSpacing', 'wordSpacing', 'textTransform', 'overflowWrap', 'padding', 'boxSizing', 'textIndent', 'tabSize']) m.style[p] = c[p];
  return m;
}
/** What looks like a link and is none: in code, in a comment, in mathematics, after a backslash. A link itself is passed over whole. */
const DEAD =
  /(\[\[[^\]\n]+\]\]|\[[^\]\n]+\]\([^)\n]+\))|\\[[!`$%\\]|(`+)(?!`)[\s\S]*?(?<!`)\2(?!`)|%%[\s\S]*?%%|\$\$[^$\n]+?\$\$|(?<!\$)\$(?!\s)(?:\\\$|[^$\n])+?(?<!\s|\\)\$(?!\$|\d)/g;
/** The words of a field, laid out as it lays them, so that a place in them can be measured. Whoever asks takes it away. */
function copyOf(box, into, ...words) {
  const m = twin(box);
  m.append(...words);
  into.append(m);
  return m;
}
function mirror(box, upTo) {
  const mark = h('span', null, '\u200b'),
    m = copyOf(box, box.parentElement, box.value.slice(0, upTo), mark, box.value.slice(upTo)),
    y = mark.offsetTop,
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
  // By the middle of the letters: in a large heading they are higher than their line.
  const all = m.getBoundingClientRect(),
    c = getComputedStyle(m),
    line = parseFloat(c.lineHeight) || here.height,
    mid = here.top + here.height / 2,
    off = dir < 0 ? mid - all.top - parseFloat(c.paddingTop) : all.bottom - parseFloat(c.paddingBottom) - mid;
  m.remove();
  return off < line;
};
function seeCaret(box) {
  const s = box.closest('.scroller');
  if (!s) return;
  const c = caretSpot(box, box.selectionStart),
    v = s.getBoundingClientRect();
  if (c.y > v.bottom - 40) s.scrollTop += c.y - v.bottom + 80;
  else if (c.y < v.top + 60) s.scrollTop -= v.top + 90 - c.y;
}

// Measure per-line visual rects of `[from, to]` inside a textarea using its mirrored twin.
function selectionRectsOf(box, from, to) {
  if (from >= to) return [];
  const span = h('span', null, box.value.slice(from, to));
  const m = copyOf(box, box.parentElement, box.value.slice(0, from), span, box.value.slice(to));
  const mr = m.getBoundingClientRect(), br = box.getBoundingClientRect();
  const dx = br.left - mr.left - box.scrollLeft, dy = br.top - mr.top - box.scrollTop;
  const rects = [...span.getClientRects()]
    .filter(r => r.width > 0.5 && r.height > 0.5)
    .map(r => ({ left: r.left + dx, top: r.top + dy, right: r.right + dx, bottom: r.bottom + dy, width: r.width, height: r.height }));
  m.remove();
  return rects;
}

function sheetBarGeometry(el, open, host, sc) {
  if (!host || !sc) return null;
  const hr = host.getBoundingClientRect(), sr = sc.getBoundingClientRect();
  const box = { left: hr.left, right: hr.right, top: Math.max(hr.top, sr.top), bottom: Math.min(hr.bottom, sr.bottom) };
  let rects, activeEdge, col;
  if (open) {
    const b = open.box;
    rects = selectionRectsOf(b, b.selectionStart, b.selectionEnd);
    if (!rects.length) return null;
    activeEdge = b.selectionDirection === 'backward' ? rects[0] : rects.at(-1);
    const br = b.getBoundingClientRect();
    col = { left: br.left, right: br.right };
  } else {
    const s = getSelection();
    if (!s.rangeCount || s.isCollapsed) return null;
    rects = [...s.getRangeAt(0).getClientRects()].filter(r => r.width > 0.5 && r.height > 0.5);
    if (!rects.length) return null;
    activeEdge = rects.at(-1);
    const er = el.getBoundingClientRect();
    col = { left: er.left, right: er.right };
  }
  const lineBlocks = [], textLines = [], headings = [], leftObs = [], rightObs = [];
  for (const child of el.querySelectorAll(':scope > .md-block, :scope > .md-edit')) {
    const r = visible(child);
    if (!r || r.bottom < box.top || r.top > box.bottom) continue;
    lineBlocks.push({ el: child, r });
    if (child.classList.contains('md-edit')) {
      textLines.push({ el: child, r });
    } else {
      const tr = textRectsOf(child, box);
      for (const t of tr) textLines.push({ el: child, r: t });
      if (/^H[1-6]$/.test(child.tagName)) for (const t of (tr.length ? tr : [r])) headings.push(t);
    }
  }
  for (const obs of host.querySelectorAll('.nt-col, .db-date')) {
    const r = visible(obs);
    if (r) leftObs.push(r);
  }
  for (const obs of host.querySelectorAll('.nt-side .mg > *, .nt-side .nearby-note, .nt-side > :not(.mg)')) {
    const r = visible(obs);
    if (r) rightObs.push(r);
  }
  return { rects, activeEdge, col, box, lineBlocks, textLines, headings, leftObs, rightObs };
}

/** Attaches the shared format bar and Ctrl I/B/U + Ctrl Shift H keys to a standalone note textarea (e.g. Today). */
export function attachFormatBar(box, { say = () => {} } = {}) {
  const host = () => box.closest('.page.mind, .desk-beside, .desk-host') || box.closest('.scroller') || box.parentElement;
  const scroll = () => box.closest('.scroller') || box.parentElement;
  let quietSel = false;
  const apply = kind => {
    const wasEmpty = box.selectionStart === box.selectionEnd;
    const res = toggleFormatInText(box.value, box.selectionStart, box.selectionEnd, kind);
    if (!res) return;
    if (wasEmpty) {
      quietSel = true;
      setTimeout(() => { quietSel = false; }, 0);
    }
    if (res.changed) {
      box.focus({ preventScroll: true });
      box.setSelectionRange(res.editFrom, res.editTo);
      document.execCommand(res.insert ? 'insertText' : 'delete', false, res.insert);
    }
    box.setSelectionRange(res.from, res.to);
  };
  const bar = formatBar({
    root: host,
    scrollEl: scroll,
    contentEl: box,
    enabled: () => store.get('studio.selectionBar', true),
    hasSelection: () => box.selectionStart !== box.selectionEnd && !!box.value.slice(box.selectionStart, box.selectionEnd).trim(),
    editorFocused: () => document.activeElement === box,
    active: () => activeFormatsInText(box.value, box.selectionStart, box.selectionEnd),
    toggle(kind, { fromBar }) {
      apply(kind);
      if (!fromBar) box.focus({ preventScroll: true });
    },
    geometry: () => {
      const hEl = host(), sc = scroll();
      if (!hEl || !sc) return null;
      const hr = hEl.getBoundingClientRect(), sr = sc.getBoundingClientRect();
      const vp = { left: hr.left, right: hr.right, top: Math.max(hr.top, sr.top), bottom: Math.min(hr.bottom, sr.bottom) };
      const rects = selectionRectsOf(box, box.selectionStart, box.selectionEnd);
      if (!rects.length) return null;
      const br = box.getBoundingClientRect();
      const leftObs = [...hEl.querySelectorAll('.nt-col, .db-date')].map(visible).filter(Boolean);
      const rightObs = [...hEl.querySelectorAll('.nt-side .mg > *, .nt-side .nearby-note')].map(visible).filter(Boolean);
      return {
        rects,
        activeEdge: box.selectionDirection === 'backward' ? rects[0] : rects.at(-1),
        col: { left: br.left, right: br.right },
        box: vp,
        lineBlocks: [{ el: box, r: br }],
        textLines: [{ el: box, r: br }],
        headings: [],
        leftObs,
        rightObs,
      };
    },
    focusBack: () => box.focus({ preventScroll: true }),
    say,
  });
  const onSel = () => {
    if (quietSel) return;
    if (document.activeElement === box) {
      if (box.selectionStart !== box.selectionEnd) {
        if (!bar.el.hidden) { bar.sync(); bar.move(); }
        else bar.later();
      } else {
        bar.hide();
      }
    }
  };
  const onKey = e => {
    if (!box.isConnected) return;
    if (bar.el.contains(e.target) || document.activeElement === box) {
      if (bar.key(e)) { e.preventDefault(); e.stopPropagation(); return; }
      const fk = formatKeyKind(e);
      if (fk && document.activeElement === box) {
        e.preventDefault();
        e.stopPropagation();
        apply(fk);
        if (!bar.el.hidden) { bar.sync(); bar.move(); }
      }
    }
  };
  box.addEventListener('select', onSel);
  document.addEventListener('selectionchange', onSel);
  document.addEventListener('keydown', onKey, true);
  return {
    hide: bar.hide,
    destroy() {
      bar.destroy();
      box.removeEventListener('select', onSel);
      document.removeEventListener('selectionchange', onSel);
      document.removeEventListener('keydown', onKey, true);
    },
  };
}
