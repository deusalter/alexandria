// Lines of the Studio's page as they break: is the sign of a note, or a stop, ever at the beginning of one, away from its word?
// Tries the page at many widths. Answers [how many signs were seen, what was apart].
export const signsApart = (page, { from = 300, to = 640, step = 4 } = {}) => page.evaluate(async ([from, to, step]) => {
  const view = window.v || AX.state.page.view, on = view.dom.closest('.writing-page'), apart = []; let seen = 0;
  for (let W = from; W <= to; W += step) {
    on.style.setProperty('--measure', W + 'px'); view.requestMeasure(); await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    for (const line of view.contentDOM.querySelectorAll('.cm-line.ed-p')) {
      if (line.scrollWidth > line.clientWidth + 1) apart.push(W + ': runs out');
      const walk = document.createTreeWalker(line, NodeFilter.SHOW_TEXT); let was = null, node;
      while ((node = walk.nextNode())) for (let i = 0; i < node.data.length; i++) {
        const r = document.createRange(); r.setStart(node, i); r.setEnd(node, i + 1);
        const b = r.getBoundingClientRect(), c = node.data[i], sign = !!node.parentElement.closest('.ed-ref, .cite-no'), y = b.top + b.height / 2; if (sign) seen++;
        if (was && y - was.y > 16 && /\S/.test(was.c) && (sign || /[.,;”]/.test(c))) apart.push(`${W}: ${was.c} | ${c}`);
        was = { c, y };
      }
    }
  }
  return [seen, apart];
}, [from, to, step]);
