// Lines of the Studio's page as they break: is the sign of a note, a number or a stop ever at the beginning of one, away from its word? words: does one end in the middle of a word, or behind an opening quotation mark? (A word longer than the line does.)
// Tries the page at many widths. Answers [how many signs were seen, what was apart].
export const signsApart = (page, { from = 300, to = 640, step = 4, words = false } = {}) => page.evaluate(async ([from, to, step, words]) => {
  const view = window.v || AX.state.page.view, on = view.dom.closest('.writing-page'), apart = []; let seen = 0;
  for (let W = from; W <= to; W += step) {
    on.style.setProperty('--measure', W + 'px'); view.requestMeasure(); await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    for (const line of view.contentDOM.querySelectorAll('.cm-line.ed-p')) {
      if (line.scrollWidth > line.clientWidth + 1) apart.push(W + ': runs out');
      const walk = document.createTreeWalker(line, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT); let was = null, node;
      const next = (b, c, sign) => {
        const y = b.top + b.height / 2; if (sign) seen++;
        if (was && y - was.y > 16 && /\S/.test(was.c) && (sign || /[.,;”]/.test(c) || (words && (/[“(]/.test(was.c) || (/\p{L}/u.test(c) && /\p{L}/u.test(was.c)))))) apart.push(`${W}: ${was.c} | ${c}`);
        was = { c, y };
      };
      while ((node = walk.nextNode())) {
        if (node.nodeType === 1) { if (node.matches('.ed-mark')) next(node.getBoundingClientRect(), '◆', true); continue; }
        for (let i = 0; i < node.data.length; i++) { const r = document.createRange(); r.setStart(node, i); r.setEnd(node, i + 1); next(r.getBoundingClientRect(), node.data[i], !!node.parentElement.closest('.ed-ref, .cite-no')); }
      }
    }
  }
  return [seen, apart];
}, [from, to, step, words]);
