import { h } from '../js/dom.js';

// Word adds chapter numbers to headings. Use just the author’s titles for navigation.
export function namedPages(info, ms, format) {
  if (format !== 'docx') return info;
  const chapters = ms.chapters || [];
  const authored = new Set(chapters.map(c => c.title));
  const byFile = new Map(chapters.map(c => [c.file, c.title]));
  const starts = info.starts.map(s => {
    if (!s.title) return s;
    const file = s.files?.[0];
    if (s.title === ms.title || (file ? byFile.get(file) === s.title : authored.has(s.title))) return s;
    return { ...s, title: s.title.replace(/^Chapter \d+ — /, '') };
  });
  return { ...info, starts };
}

// A spread can have a blank verso, two chapters, or an unnumbered title.
// Page indices still drive the slider. The line below reads the sheets themselves.
export function spread(info, open, title) {
  const { folios, starts } = info;
  const sheets = open.filter(n => folios?.[n - 1] !== null);
  const chapters = new Set(sheets.map(n => starts.findLast(s => s.page <= n)).filter(Boolean));
  const names = [...chapters].map(c => c.title).filter(t => t && t !== title);
  const numbers = folios ? sheets.map(n => folios[n - 1]).filter(Boolean) : sheets;
  const last = folios?.findLast(n => /^\d+$/.test(n));
  const count = !numbers.length ? '' : numbers.join('–') + (!folios || (last && /^\d+$/.test(numbers[0])) ? ' of ' + (last || info.count) : '');
  return { names, where: names.join(' · '), count };
}

// The chapter stops together take one Tab. Arrows visit names, Enter opens the chapter.
export function chapterStops(track, turn) {
  const hint = h('span', { class: 'press-hint', hidden: true, 'aria-hidden': 'true' });
  const stops = h('div', { class: 'press-stops', role: 'group', 'aria-label': 'Chapters' });
  const rail = h('div', { class: 'press-rail' }, track, stops, hint);
  let hover = null, focus = null, tab = null;
  function show() {
    const dot = hover || (focus?.matches(':focus-visible') && focus);
    hint.hidden = !dot;
    if (!dot) return;
    hint.textContent = dot.getAttribute('aria-label');
    const x = dot.offsetLeft + (dot.offsetWidth - hint.offsetWidth) / 2;
    hint.style.left = Math.max(0, Math.min(rail.clientWidth - hint.offsetWidth, x)) + 'px';
  }
  function enterAt(dot) {
    if (tab) tab.tabIndex = -1;
    tab = dot;
    if (tab) tab.tabIndex = 0;
  }
  function draw(starts) {
    const was = focus?.dataset.page;
    hover = focus = null;
    show();
    stops.replaceChildren(...starts.map(({ title, page, f }) => {
      const dot = h('button', { class: 'press-tick', type: 'button', 'aria-label': title, 'data-page': page, tabindex: -1, style: { left: f * 100 + '%' },
        onpointerenter() { hover = dot; show(); }, onpointerleave() { hover = null; show(); },
        onfocus() { hover = null; focus = dot; enterAt(dot); show(); }, onblur() { focus = null; show(); },
        onclick() { turn(page); },
      });
      return dot;
    }));
    if (was) stops.querySelector('[data-page="' + was + '"]')?.focus({ preventScroll: true });
  }
  stops.addEventListener('keydown', e => {
    const next = { ArrowRight: e.target.nextElementSibling, ArrowLeft: e.target.previousElementSibling, Home: stops.firstChild, End: stops.lastChild };
    if (!Object.hasOwn(next, e.key)) return;
    e.preventDefault(); e.stopPropagation();
    next[e.key]?.focus({ preventScroll: true });
  });
  return { rail, draw, current(i) { if (!focus) enterAt(stops.children[Math.max(0, i)]); } };
}
