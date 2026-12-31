// Tacet's left bar face: engraved musical score system bracket framing the five places with five faint
// staff lines strictly between each place name and any right-hand continuation label, clean barline dividers,
// and a gliding vermilion notehead + legato slur.
const NS = 'http://www.w3.org/2000/svg';

const el = (tag, attrs = {}, ...kids) => {
  const n = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v != null) n.setAttribute(k, String(v));
  n.append(...kids);
  return n;
};

const tok = (cs, name, fb) => cs.getPropertyValue(name).trim() || fb;

function measurePlaceRows() {
  const head = document.getElementById('head');
  if (!head) return [];
  const hr = head.getBoundingClientRect();
  return [...document.querySelectorAll('#places :is(.rail-morning, .place)')]
    .filter((p) => !p.hidden && p.getBoundingClientRect().height > 0)
    .map((p) => {
    const r = p.getBoundingClientRect();
    const rg = document.createRange();
    rg.selectNodeContents(p);
    const tr = rg.getBoundingClientRect();
    let resumeLeft = null;
    const nxt = p.nextElementSibling;
    if (nxt && nxt.classList?.contains('rail-resume') && !nxt.hidden) {
      const lbl = nxt.firstElementChild || nxt;
      if (lbl.textContent?.trim()) {
        const nr = lbl.getBoundingClientRect();
        if (nr.width > 0 && nr.height > 0) {
          const rgr = document.createRange();
          rgr.selectNodeContents(lbl);
          const rr = rgr.getBoundingClientRect();
          resumeLeft = Math.round((rr.width > 0 ? Math.max(nr.left, rr.left) : nr.left) - hr.left);
        }
      }
    }
    return {
      mid: Math.round((r.top + r.bottom) / 2 - hr.top),
      textRight: tr.width > 0 ? Math.round(tr.right - hr.left) : Math.round(r.left - hr.left + 80),
      resumeLeft,
    };
  });
}

function buildActive(w, u, active, pal) {
  const g = el('g', { class: 'tc-bar-active' });
  if (!active) return g;
  const rx = w - Math.round(10 * u);
  const maxRight = active.resumeLeft != null ? Math.min(rx - 4, active.resumeLeft - 8) : rx - 4;
  const nx = Math.max(active.textRight + Math.round(14 * u), Math.min(Math.round(112 * u), maxRight - 18));
  const slurEnd = maxRight;
  if (slurEnd > nx + 16) {
    g.append(
      el('ellipse', { cx: nx, cy: 0, rx: 4.3, ry: 3.0, transform: `rotate(-22 ${nx} 0)`, fill: pal.vermilion }),
      el('path', {
        d: `M ${nx + 6} -1 Q ${(nx + slurEnd) / 2} -6.2 ${slurEnd} -1`,
        fill: 'none', stroke: pal.vermilion, 'stroke-width': '1.3', 'stroke-linecap': 'round',
      }),
      el('circle', { cx: (nx + slurEnd) / 2, cy: -1.8, r: 1.1, fill: pal.vermilion, opacity: '0.72' }),
    );
  } else if (maxRight > active.textRight + 14) {
    const cx = Math.min(maxRight - 4, active.textRight + 10);
    g.append(el('ellipse', { cx, cy: 0, rx: 4, ry: 2.8, transform: `rotate(-22 ${cx} 0)`, fill: pal.vermilion }));
  }
  return g;
}

function positionActive(svg, ctx, pal) {
  const { w, u, active, reducedMotion } = ctx;
  const g = svg.querySelector('.tc-bar-active');
  if (!g) return;
  if (!active) { g.style.opacity = '0'; return; }
  const next = buildActive(w, u, active, pal);
  g.replaceChildren(...next.childNodes);
  g.classList.toggle('tc-bar-glide', !reducedMotion);
  g.style.opacity = '1';
  g.style.transform = `translate3d(0, ${active.mid}px, 0)`;
}

export function bar(host, ctx) {
  const { w, h, u, night, places, tools, sameTheme } = ctx;
  const cs = getComputedStyle(document.documentElement);
  const pal = {
    ink: tok(cs, '--ink', night ? '#E3DFD3' : '#121419'),
    vermilion: tok(cs, '--p-you', night ? '#F06A4B' : '#D23417'),
  };
  const rows = measurePlaceRows();
  const rowsSig = rows.map(r => `${r.mid}:${r.textRight}:${r.resumeLeft ?? ''}`).join(',');
  const staticKey = `${w}|${h}|${u.toFixed(2)}|${night ? 1 : 0}|${places.bottom}|${tools.top}|${rowsSig}`;
  const existing = sameTheme ? host.querySelector('svg.tc-bar-svg') : null;
  if (existing && existing.dataset.key === staticKey) {
    positionActive(existing, ctx, pal);
    return;
  }

  const svg = el('svg', { class: 'tc-bar-svg', width: w, height: h, viewBox: `0 0 ${w} ${h}`, 'aria-hidden': 'true' });
  svg.dataset.key = staticKey;
  const rx = w - Math.round(10 * u);

  // 1. Engraved score system bracket framing the five places + five whisper-faint staff lines
  //    ending at least 8 px before any flush-right continuation label so no word is ever crossed.
  if (rows.length >= 2) {
    const y0 = rows[0].mid;
    const y4 = rows.at(-1).mid;
    svg.append(
      el('path', {
        d: `M 13 ${y0 - 10} C 9.5 ${y0 - 8} 7 ${y0 - 5.5} 6.5 ${y0 - 2} L 6.5 ${y4 + 2} C 7 ${y4 + 5.5} 9.5 ${y4 + 8} 13 ${y4 + 10}`,
        fill: 'none', stroke: pal.ink, 'stroke-width': '2.2', 'stroke-linecap': 'round',
      }),
      el('line', { x1: 10.5, y1: y0 - 4, x2: 10.5, y2: y4 + 4, stroke: pal.ink, 'stroke-width': '0.9', opacity: '0.62' }),
    );
    for (const row of rows) {
      const xStart = row.textRight + Math.round(10 * u);
      const xEnd = row.resumeLeft != null ? Math.min(rx, row.resumeLeft - 8) : rx;
      if (xEnd > xStart + 6) {
        svg.append(el('line', {
          x1: xStart, y1: row.mid, x2: xEnd, y2: row.mid,
          stroke: pal.ink, 'stroke-width': '0.75', opacity: night ? '0.2' : '0.17',
        }));
      }
    }
    svg.append(
      el('line', { x1: rx, y1: y0, x2: rx, y2: y4, stroke: pal.ink, 'stroke-width': '0.75', opacity: night ? '0.28' : '0.24' }),
      el('line', { x1: rx + 3, y1: y0, x2: rx + 3, y2: y4, stroke: pal.ink, 'stroke-width': '1.6', opacity: night ? '0.32' : '0.28' }),
    );
  }

  // 2. Clean engraved barline section dividers (no tiny marks above Settings)
  svg.append(
    el('line', { x1: Math.round(18 * u), y1: places.bottom, x2: rx, y2: places.bottom, stroke: pal.ink, 'stroke-width': '0.75', opacity: '0.28' }),
    el('line', { x1: Math.round(18 * u), y1: tools.top, x2: rx, y2: tools.top, stroke: pal.ink, 'stroke-width': '0.75', opacity: '0.28' }),
  );

  const activeG = el('g', { class: 'tc-bar-active' });
  svg.append(activeG);
  positionActive(svg, { ...ctx, reducedMotion: true }, pal);
  host.replaceChildren(svg);
  if (!ctx.reducedMotion) {
    requestAnimationFrame(() => activeG.classList.add('tc-bar-glide'));
  }
}
