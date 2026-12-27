// Live character & thread strands under the Studio Home panorama.
// Every knot sits at the exact horizontal center of its chapter sheet or folded act spine,
// measured from the rendered columns so threads stay strictly true to the chapters.
import { h, shape } from '../js/dom.js';

const MAX_STRANDS = 5;
const ROW_H = 26;
const PAD_Y = 10;

const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const wholeWord = (name) => {
  const clean = String(name || '').trim();
  if (clean.length < 2) return null;
  try {
    return new RegExp(`(?<!\\p{L})${escRe(clean)}(?!\\p{L})`, 'iu');
  } catch {
    return null;
  }
};

function planTextOf(plan) {
  if (!plan) return '';
  return [plan.plan || '', ...(plan.scenes || []), ...(plan.lines || []), ...(plan.questions || [])].join('\n');
}

/**
 * Selects up to 5 real strands (people, places, threads):
 * those present in the selected chapter first, then the top carriers across the book.
 * Returns [] if no real people/threads exist in the manuscript yet.
 */
export function selectStrands({ people, plansByN, selectedN, chapterNs }) {
  const rawLines = Array.isArray(people?.lines) ? people.lines : [];
  if (!rawLines.length || !chapterNs.length) return [];

  const validNs = new Set(chapterNs);
  const planTexts = new Map();
  for (const n of chapterNs) {
    const t = planTextOf(plansByN.get(n));
    if (t.trim()) planTexts.set(n, t);
  }

  const enriched = [];
  for (const line of rawLines) {
    const proseByN = new Map();
    for (const [k, hits] of Object.entries(line.at || {})) {
      const n = Number(k);
      if (validNs.has(n) && Array.isArray(hits) && hits.length) proseByN.set(n, hits.length);
    }

    const planByN = new Set();
    const names = [line.name, ...(Array.isArray(line.also) ? line.also : [])].filter(Boolean);
    const matchers = names.map(wholeWord).filter(Boolean);
    if (matchers.length) {
      for (const [n, text] of planTexts) {
        if (proseByN.has(n)) continue;
        if (matchers.some((re) => re.test(text))) planByN.add(n);
      }
    }

    const totalChapters = proseByN.size + planByN.size;
    if (totalChapters === 0) continue;

    const inSelected = (proseByN.get(selectedN) || 0) + (planByN.has(selectedN) ? 1 : 0);
    enriched.push({
      name: line.name,
      kind: line.kind || 'people',
      proseByN,
      planByN,
      totalChapters,
      totalHits: Number(line.count) || 0,
      inSelected,
    });
  }

  if (!enriched.length) return [];

  // Those in the selected chapter first (up to 3), then top carriers across the book (up to 5 total).
  const inCh = enriched
    .filter((s) => s.inSelected > 0)
    .sort((a, b) => b.inSelected - a.inSelected || b.totalChapters - a.totalChapters || b.totalHits - a.totalHits);
  const carriers = enriched
    .slice()
    .sort((a, b) => b.totalChapters - a.totalChapters || b.totalHits - a.totalHits);

  const picked = [];
  const seen = new Set();
  for (const s of inCh.slice(0, 3)) {
    picked.push(s);
    seen.add(s.name);
  }
  for (const s of carriers) {
    if (picked.length >= MAX_STRANDS) break;
    if (!seen.has(s.name)) {
      picked.push(s);
      seen.add(s.name);
    }
  }
  return picked;
}

/**
 * Draws aligned strand labels and SVG threads directly beneath the rendered columns.
 * columns: [{ kind: 'chapter'|'act', n?, part?, chapterNs: number[], el: HTMLElement }]
 */
export function drawStrands({
  bandEl,
  namesEl,
  svgEl,
  trackEl,
  columns,
  strands,
  selectedN,
  activeStrand,
  onSelectStrand,
}) {
  if (!strands.length || !columns.length) {
    bandEl.hidden = true;
    namesEl.replaceChildren();
    svgEl.replaceChildren();
    return;
  }

  bandEl.hidden = false;
  const height = PAD_Y * 2 + strands.length * ROW_H;
  bandEl.style.setProperty('--sh-strands-h', height + 'px');

  // Render sticky strand name labels on the left
  namesEl.replaceChildren(
    ...strands.map((s) =>
      h(
        'button',
        {
          type: 'button',
          class: 'sh-strand-name' + (activeStrand === s.name ? ' is-on' : '') + (s.inSelected ? ' is-here' : ''),
          style: { height: ROW_H + 'px' },
          'aria-pressed': String(activeStrand === s.name),
          onclick: () => onSelectStrand?.(activeStrand === s.name ? null : s.name),
        },
        s.name
      )
    )
  );

  const trackRect = trackEl.getBoundingClientRect();
  const scrollLeft = trackEl.scrollLeft || 0;
  const totalWidth = Math.max(trackEl.scrollWidth, trackEl.clientWidth, 1);

  const centers = columns.map((col) => {
    const r = col.el.getBoundingClientRect();
    return {
      ...col,
      cx: r.left - trackRect.left + scrollLeft + r.width / 2,
    };
  });

  svgEl.setAttribute('width', String(Math.ceil(totalWidth)));
  svgEl.setAttribute('height', String(height));
  svgEl.setAttribute('viewBox', `0 0 ${Math.ceil(totalWidth)} ${height}`);
  svgEl.style.width = Math.ceil(totalWidth) + 'px';
  svgEl.style.height = height + 'px';

  const frag = document.createDocumentFragment();

  // Subtle vertical guide tick down from the selected chapter sheet
  const selCol = centers.find((c) => c.kind === 'chapter' && c.n === selectedN);
  if (selCol) {
    frag.append(
      shape('line', {
        class: 'sh-strand-guide',
        x1: selCol.cx.toFixed(1),
        y1: '0',
        x2: selCol.cx.toFixed(1),
        y2: String(height),
      })
    );
  }

  strands.forEach((strand, ri) => {
    const y = PAD_Y + ri * ROW_H + ROW_H / 2;
    const isFocused = activeStrand === strand.name;
    const isDimmed = activeStrand && !isFocused;
    const g = shape('g', {
      class:
        'sh-strand-row' +
        (isFocused ? ' is-on' : '') +
        (isDimmed ? ' is-dim' : '') +
        (strand.inSelected ? ' is-here' : ''),
      'data-strand': strand.name,
    });

    // Subtle full-span baseline guide
    if (centers.length > 1) {
      g.append(
        shape('line', {
          class: 'sh-strand-base',
          x1: centers[0].cx.toFixed(1),
          y1: y.toFixed(1),
          x2: centers[centers.length - 1].cx.toFixed(1),
          y2: y.toFixed(1),
        })
      );
    }

    const knots = [];
    for (const col of centers) {
      let proseHits = 0;
      let planChapters = 0;
      let proseChapters = 0;
      for (const n of col.chapterNs) {
        const hits = strand.proseByN.get(n) || 0;
        if (hits > 0) {
          proseHits += hits;
          proseChapters++;
        } else if (strand.planByN.has(n)) {
          planChapters++;
        }
      }
      if (proseHits > 0 || planChapters > 0) {
        knots.push({ col, proseHits, proseChapters, planChapters });
      }
    }

    if (knots.length >= 2) {
      g.append(
        shape('line', {
          class: 'sh-strand-line',
          x1: knots[0].col.cx.toFixed(1),
          y1: y.toFixed(1),
          x2: knots[knots.length - 1].col.cx.toFixed(1),
          y2: y.toFixed(1),
        })
      );
    }

    for (const k of knots) {
      const cx = k.col.cx.toFixed(1);
      const cy = y.toFixed(1);
      const isSelected = k.col.kind === 'chapter' && k.col.n === selectedN;

      if (k.col.kind === 'act') {
        // Folded act spine: woven ring + core showing thread passes through the closed act
        g.append(
          shape('circle', {
            class: 'sh-knot sh-knot-act-ring',
            cx,
            cy,
            r: '6',
          }),
          shape('circle', {
            class: 'sh-knot sh-knot-act-core' + (k.proseHits > 0 ? '' : ' is-plan'),
            cx,
            cy,
            r: '2.8',
          })
        );
      } else {
        const radius = k.proseHits > 0
          ? Math.min(5.6, 3.3 + Math.log2(k.proseHits + 1) * 0.72)
          : 3.8;
        if (isSelected) {
          g.append(
            shape('circle', {
              class: 'sh-knot-halo',
              cx,
              cy,
              r: (radius + 3.2).toFixed(1),
            })
          );
        }
        g.append(
          shape('circle', {
            class: 'sh-knot' + (k.proseHits > 0 ? ' is-prose' : ' is-plan') + (isSelected ? ' is-selected' : ''),
            cx,
            cy,
            r: radius.toFixed(1),
            'data-n': String(k.col.n),
          })
        );
      }
    }

    frag.append(g);
  });

  svgEl.replaceChildren(frag);
}
