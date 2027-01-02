/* Concise legend for the Atlas: marks (note, book, sheet, passage), ties (link, mention), and how to take hold.
   Created before hosted() runs so hosted.js's watchLegend() attaches role="dialog", aria-label, inert, and graph.legend. */

const CSS = `
#legend {
  position: fixed;
  right: 20px;
  bottom: calc(var(--foot, 64px) + 12px);
  z-index: 30;
  max-width: min(300px, calc(100vw - 40px));
  max-height: calc(100vh - var(--foot, 64px) - 28px);
  overflow-y: auto;
  padding: 14px 16px;
  background: var(--ground, #f4f0e7);
  color: var(--ink, #1c1a17);
  border: 1px solid color-mix(in srgb, var(--ink, #1c1a17) 20%, transparent);
  font: 400 13px/1.45 var(--label, serif);
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.14);
}
#legend[hidden] { display: none; }
#legend:focus { outline: none; }
#legend:focus-visible { outline: 2px solid var(--accent, currentColor); outline-offset: 2px; }
#legend h2 {
  margin: 0 0 10px;
  font: 500 11px/1.2 var(--label, serif);
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: var(--soft, currentColor);
}
#legend ul {
  list-style: none;
  margin: 0;
  padding: 0;
  display: grid;
  grid-template-columns: auto 1fr;
  gap: 6px 10px;
  align-items: center;
}
#legend li { display: contents; }
#legend .lg-sym {
  width: 22px;
  height: 14px;
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--ink, currentColor);
}
#legend .lg-sym svg { width: 22px; height: 14px; overflow: visible; }
#legend .lg-div {
  grid-column: 1 / -1;
  height: 1px;
  margin: 4px 0;
  background: color-mix(in srgb, var(--ink, #1c1a17) 14%, transparent);
}
#legend .lg-hold {
  margin: 10px 0 0;
  padding-top: 8px;
  border-top: 1px solid color-mix(in srgb, var(--ink, #1c1a17) 14%, transparent);
  color: var(--soft, currentColor);
  font-size: 12px;
  line-height: 1.5;
}
#legend .lg-hold span { display: block; }
`;

const NS = 'http://www.w3.org/2000/svg';
function sym(kind) {
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '0 0 22 14');
  svg.setAttribute('aria-hidden', 'true');
  const add = (tag, attrs) => {
    const el = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
    svg.append(el);
  };
  if (kind === 'note') {
    add('circle', { cx: 11, cy: 7, r: 3.6, fill: 'var(--accent, currentColor)' });
  } else if (kind === 'book') {
    add('rect', { x: 6.5, y: 1.5, width: 9, height: 11, rx: 0.9, fill: 'currentColor', opacity: 0.88 });
    add('rect', { x: 6.5, y: 1.5, width: 2.3, height: 11, fill: 'currentColor' });
    add('line', { x1: 10.2, y1: 4.5, x2: 14, y2: 4.5, stroke: 'var(--ground, #fff)', 'stroke-width': 1 });
    add('line', { x1: 10.2, y1: 6.8, x2: 13.4, y2: 6.8, stroke: 'var(--ground, #fff)', 'stroke-width': 0.8 });
  } else if (kind === 'sheet') {
    add('path', { d: 'M6.5 1.5 H12.5 L15.5 4.5 V12.5 H6.5 Z', fill: 'none', stroke: 'currentColor', 'stroke-width': 1.25 });
    add('path', { d: 'M12.5 1.5 V4.5 H15.5', fill: 'none', stroke: 'currentColor', 'stroke-width': 1 });
  } else if (kind === 'passage') {
    add('circle', { cx: 11, cy: 7, r: 3.8, fill: 'none', stroke: 'currentColor', 'stroke-width': 1.6 });
  } else if (kind === 'link') {
    add('line', { x1: 2, y1: 7, x2: 20, y2: 7, stroke: 'currentColor', 'stroke-width': 1.4 });
  } else if (kind === 'mention') {
    add('line', { x1: 2, y1: 7, x2: 20, y2: 7, stroke: 'currentColor', 'stroke-width': 1.4, 'stroke-dasharray': '2.4 2.4' });
  }
  const wrap = document.createElement('span');
  wrap.className = 'lg-sym';
  wrap.setAttribute('aria-hidden', 'true');
  wrap.append(svg);
  return wrap;
}

export function createLegend() {
  if (!document.getElementById('atlas-legend-style')) {
    const st = document.createElement('style');
    st.id = 'atlas-legend-style';
    st.textContent = CSS;
    document.head.append(st);
  }
  let el = document.getElementById('legend');
  if (!el) {
    el = document.createElement('aside');
    el.id = 'legend';
    el.hidden = true;
    document.body.append(el);
  }
  const head = document.createElement('h2');
  head.textContent = 'Atlas';
  const ul = document.createElement('ul');
  const rows = [
    ['note', 'Note'],
    ['book', 'Book'],
    ['sheet', 'Sheet'],
    ['passage', 'Passage'],
    null,
    ['link', 'Link'],
    ['mention', 'Mention'],
  ];
  for (const row of rows) {
    if (!row) {
      const div = document.createElement('div');
      div.className = 'lg-div';
      div.setAttribute('aria-hidden', 'true');
      ul.append(div);
      continue;
    }
    const li = document.createElement('li');
    const txt = document.createElement('span');
    txt.textContent = row[1];
    li.append(sym(row[0]), txt);
    ul.append(li);
  }
  const hold = document.createElement('div');
  hold.className = 'lg-hold';
  for (const line of ['Drag a note or land', 'Wheel or pinch to zoom', 'Right-click a land']) {
    const s = document.createElement('span');
    s.textContent = line;
    hold.append(s);
  }
  el.replaceChildren(head, ul, hold);

  const toggle = on => {
    const next = on == null ? el.hidden : Boolean(on);
    el.hidden = !next;
    return !el.hidden;
  };
  return { el, toggle, open: () => !el.hidden };
}
