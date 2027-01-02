/* Quiet in-note Find line (Ctrl+F): highlights matches with CSS Custom Highlight API,
   steps next/previous with Enter / Shift+Enter, and leaves you where you were on Escape. */
import { keyLabel } from '../commands.js';
import { h } from '../dom.js';
import { closeButton } from '../overlay.js';
import { pattern } from '../../reader/book.js';

const SKIP_SEL = '.md-props-raw, .md-comment-cue, .sr-only, [hidden]';
const MAX_HITS = 2000;

function collectMatches(root, query) {
  const re = pattern(query);
  if (!re || !root) return [];
  const matches = [];
  const blocks = [...root.querySelectorAll(':scope > .md-block')];
  for (const block of blocks) {
    if (block.hidden || block.classList.contains('is-name')) continue;
    const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        if (!node.nodeValue) return NodeFilter.FILTER_REJECT;
        const parent = node.parentElement;
        if (!parent || parent.closest(SKIP_SEL)) return NodeFilter.FILTER_REJECT;
        return NodeFilter.FILTER_ACCEPT;
      },
    });
    const segs = [];
    let text = '';
    for (let node; (node = walker.nextNode()); ) {
      const start = text.length;
      text += node.nodeValue;
      segs.push({ node, start, end: text.length });
    }
    if (!segs.length) continue;
    re.lastIndex = 0;
    let segIdx = 0;
    for (let m; (m = re.exec(text)); ) {
      if (!m[0].length) {
        re.lastIndex++;
        continue;
      }
      const from = m.index;
      const to = from + m[0].length;
      while (segIdx < segs.length - 1 && segs[segIdx].end <= from) segIdx++;
      const s = segs[segIdx];
      let endIdx = segIdx;
      while (endIdx < segs.length - 1 && segs[endIdx].end < to) endIdx++;
      const e = segs[endIdx];
      const range = document.createRange();
      range.setStart(s.node, Math.max(0, from - s.start));
      range.setEnd(e.node, Math.min(e.node.nodeValue.length, to - e.start));
      matches.push({ range, block });
      if (matches.length >= MAX_HITS) return matches;
    }
  }
  return matches;
}

function setHighlights(matches, activeIdx) {
  if (typeof CSS === 'undefined' || !CSS.highlights || typeof Highlight === 'undefined') return;
  if (!matches.length) {
    CSS.highlights.delete('note-find');
    CSS.highlights.delete('note-find-here');
    return;
  }
  const others = [];
  let here = null;
  for (let i = 0; i < matches.length; i++) {
    if (i === activeIdx) here = matches[i].range;
    else others.push(matches[i].range);
  }
  if (others.length) CSS.highlights.set('note-find', new Highlight(...others));
  else CSS.highlights.delete('note-find');
  if (here) CSS.highlights.set('note-find-here', new Highlight(here));
  else CSS.highlights.delete('note-find-here');
}

function clearHighlights() {
  if (typeof CSS === 'undefined' || !CSS.highlights) return;
  CSS.highlights.delete('note-find');
  CSS.highlights.delete('note-find-here');
}

function pickedText(bodyEl) {
  const active = document.activeElement;
  if (active && active.matches?.('.md-edit') && bodyEl.contains(active)) {
    const t = active.value.slice(active.selectionStart, active.selectionEnd).trim();
    if (t && t.length < 80 && !t.includes('\n')) return t;
  }
  const sel = getSelection();
  if (sel && !sel.isCollapsed && sel.anchorNode && bodyEl.contains(sel.anchorNode)) {
    const t = sel.toString().trim();
    if (t && t.length < 80 && !t.includes('\n')) return t;
  }
  return '';
}

export function attachNoteFind(scroll, body) {
  let open = false;
  let matches = [];
  let current = -1;
  let jumped = false;
  let was = null;
  let wait = 0;
  let pad = 0;

  const field = h('input', {
    type: 'text',
    class: 'pp-find ns-find-input',
    placeholder: 'Find',
    'aria-label': 'Find in this note',
    autocomplete: 'off',
    spellcheck: 'false',
  });
  const count = h('span', { class: 'ns-find-count', role: 'status', 'aria-live': 'polite' });
  const prevBtn = h(
    'button',
    {
      type: 'button',
      class: 'ns-find-step',
      'aria-label': 'Previous match',
      title: `Previous (${keyLabel('Shift Enter')})`,
      disabled: true,
      onclick: () => step(-1),
    },
    '‹',
  );
  const nextBtn = h(
    'button',
    {
      type: 'button',
      class: 'ns-find-step',
      'aria-label': 'Next match',
      title: 'Next (Enter)',
      disabled: true,
      onclick: () => step(1),
    },
    '›',
  );
  const closeBtn = closeButton(() => close(), { label: 'Close', compact: true });
  const barInner = h('div', { class: 'ns-find-bar' }, h('div', { class: 'ns-find-in' }, field, count, prevBtn, nextBtn, closeBtn));
  const bar = h(
    'div',
    { class: 'ns-find', role: 'search', 'aria-label': 'Find in this note', hidden: true },
    barInner,
  );
  (scroll.parentElement || scroll).prepend(bar);

  function updateCount() {
    const q = field.value.trim();
    const has = matches.length > 0;
    prevBtn.disabled = !has;
    nextBtn.disabled = !has;
    if (!q) {
      count.textContent = '';
    } else if (!has) {
      count.textContent = 'Not in it';
    } else {
      count.textContent = `${current + 1} of ${matches.length}${matches.length >= MAX_HITS ? '+' : ''}`;
    }
  }

  function reveal(idx) {
    const hit = matches[idx];
    if (!hit) return;
    const from = hit.range.startContainer.nodeType === 1 ? hit.range.startContainer : hit.range.startContainer.parentElement;
    for (let c = from || hit.block; (c = c?.closest(':is(.md-call, .md-details).is-folded')); c = c.parentElement) {
      c.querySelector('.md-call-toggle')?.click();
    }
    const sr = scroll.getBoundingClientRect();
    const barH = bar.hidden ? 0 : barInner.getBoundingClientRect().height;
    const viewTop = sr.top + barH + 12;
    const viewBot = sr.bottom - 24;
    let rect = hit.range.getBoundingClientRect();
    if (!rect.height && !rect.width) {
      hit.block.scrollIntoView({ block: 'center', behavior: 'instant' });
      rect = hit.range.getBoundingClientRect();
    }
    if (rect.top < viewTop || rect.bottom > viewBot) {
      const targetMid = viewTop + (viewBot - viewTop) * 0.36;
      scroll.scrollTop = Math.max(0, scroll.scrollTop + (rect.top - targetMid));
    }
  }

  function run({ jump = true } = {}) {
    clearTimeout(wait);
    if (!open) return;
    const q = field.value.trim();
    if (!q) {
      matches = [];
      current = -1;
      clearHighlights();
      updateCount();
      return;
    }
    if (body.isOpen()) body.close();
    matches = collectMatches(body.el, q);
    if (!matches.length) {
      current = -1;
      clearHighlights();
      updateCount();
      return;
    }
    const sr = scroll.getBoundingClientRect();
    const barH = bar.hidden ? 0 : barInner.getBoundingClientRect().height;
    const topEdge = sr.top + barH;
    let firstInView = matches.findIndex(m => {
      const r = m.range.getBoundingClientRect();
      return (r.height > 0 || r.width > 0) && r.bottom >= topEdge;
    });
    if (firstInView < 0) firstInView = 0;
    current = firstInView;
    setHighlights(matches, current);
    updateCount();
    if (jump) {
      jumped = true;
      reveal(current);
    }
  }

  function step(dir) {
    if (!open) return;
    clearTimeout(wait);
    if (field.value.trim() && !matches.length) {
      run({ jump: true });
      return;
    }
    if (!matches.length) return;
    current = (current + dir + matches.length) % matches.length;
    jumped = true;
    setHighlights(matches, current);
    updateCount();
    reveal(current);
  }

  function show() {
    const picked = pickedText(body.el);
    if (!open) {
      const topBefore = scroll.scrollTop;
      const atTop = topBefore <= 2;
      was = {
        scrollTop: topBefore,
        caret: body.at,
        active: document.activeElement,
      };
      jumped = false;
      open = true;
      bar.hidden = false;
      pad = Math.ceil(barInner.getBoundingClientRect().height);
      if (atTop) {
        scroll.classList.remove('no-find-slide');
        scroll.style.setProperty('--ns-find-h', `${pad}px`);
      } else {
        scroll.classList.add('no-find-slide');
        scroll.style.setProperty('--ns-find-h', `${pad}px`);
        void scroll.offsetHeight;
        scroll.scrollTop = topBefore + pad;
        requestAnimationFrame(() => scroll.classList.remove('no-find-slide'));
      }
    }
    if (picked) field.value = picked;
    field.focus({ preventScroll: true });
    field.select();
    if (field.value.trim()) run({ jump: true });
    else updateCount();
  }

  function close() {
    if (!open) return;
    clearTimeout(wait);
    open = false;
    bar.hidden = true;
    matches = [];
    current = -1;
    clearHighlights();
    const prevPad = pad;
    pad = 0;
    const keepTop = scroll.scrollTop;
    const prev = was;
    const stayedPut = !jumped;
    const endAtTop = stayedPut && prev ? prev.scrollTop <= 2 : keepTop <= 2;
    was = null;
    jumped = false;
    if (endAtTop && keepTop <= 2) {
      scroll.classList.remove('no-find-slide');
      scroll.style.setProperty('--ns-find-h', '0px');
    } else {
      scroll.classList.add('no-find-slide');
      scroll.style.setProperty('--ns-find-h', '0px');
      void scroll.offsetHeight;
      requestAnimationFrame(() => scroll.classList.remove('no-find-slide'));
    }
    if (stayedPut && prev) {
      if (prev.caret != null) body.back(prev.caret);
      else if (prev.active && prev.active.isConnected && prev.active !== document.body) prev.active.focus({ preventScroll: true });
      else body.el.focus({ preventScroll: true });
      scroll.scrollTop = prev.scrollTop;
    } else {
      body.el.focus({ preventScroll: true });
      scroll.scrollTop = keepTop <= 2 ? 0 : Math.max(0, keepTop - prevPad);
    }
  }

  field.addEventListener('input', () => {
    clearTimeout(wait);
    wait = setTimeout(() => run({ jump: true }), 45);
  });

  bar.addEventListener('keydown', e => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      close();
    } else if (e.key === 'Enter' && e.target === field) {
      e.preventDefault();
      e.stopPropagation();
      step(e.shiftKey ? -1 : 1);
    } else if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'f') {
      e.preventDefault();
      e.stopPropagation();
      field.focus({ preventScroll: true });
      field.select();
    }
  });

  return {
    open: show,
    close,
    step,
    get isOpen() {
      return open;
    },
    destroy() {
      clearTimeout(wait);
      if (open) clearHighlights();
      open = false;
      pad = 0;
      scroll.style.removeProperty('--ns-find-h');
      scroll.classList.remove('no-find-slide');
      bar.remove();
    },
  };
}
