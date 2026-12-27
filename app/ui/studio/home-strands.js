// Sewn bookbinding threads under the Studio Home panorama.
// Each thread stitches across the fold of the gatherings it touches, runs slightly loose
// between them, ends in a loose tail with a fine drawn needle at its last chapter, and stays
// completely quiet where that person is absent.
import { h, shape } from '../js/dom.js';

const MAX_STRANDS = 5;
const ROW_H = 28;
const PAD_Y = 12;
const THREAD_VARS = [
  'var(--accent)',
  'var(--v-claude, var(--p-claude))',
  'var(--v-codex, var(--p-codex))',
  'var(--v-antigravity, var(--p-antigravity))',
  'var(--p-correspondent)',
];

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

function seedOf(str) {
  let n = 17;
  for (const ch of String(str || '')) n = (n * 31 + ch.codePointAt(0)) % 997;
  return n;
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
 * Draws sewn threads beneath the rendered chapter gatherings and folded act spines.
 * namesEl lives in a transparent left rail outside trackEl so it shares the page's exact paper.
 */
export function drawStrands({
  namesEl,
  svgWrapEl,
  svgEl,
  trackEl,
  columns,
  strands,
  selectedN,
  activeStrand,
  onSelectStrand,
}) {
  if (!strands.length || !columns.length) {
    namesEl.hidden = true;
    svgWrapEl.hidden = true;
    namesEl.replaceChildren();
    svgEl.replaceChildren();
    return;
  }

  namesEl.hidden = false;
  svgWrapEl.hidden = false;
  const height = PAD_Y * 2 + strands.length * ROW_H;
  svgWrapEl.style.height = height + 'px';
  namesEl.style.height = height + 'px';
  // Align thread names vertically pixel-for-pixel with the sewn SVG beneath the strip
  namesEl.style.marginTop = svgWrapEl.offsetTop + 'px';

  namesEl.replaceChildren(
    ...strands.map((s, ri) =>
      h(
        'button',
        {
          type: 'button',
          class:
            'sh-strand-name' +
            (activeStrand === s.name ? ' is-on' : '') +
            (s.inSelected ? ' is-here' : ''),
          style: {
            height: ROW_H + 'px',
            '--thread-ink': THREAD_VARS[ri % THREAD_VARS.length],
          },
          'aria-pressed': String(activeStrand === s.name),
          onclick: () => onSelectStrand?.(activeStrand === s.name ? null : s.name),
        },
        h('span', { class: 'sh-strand-swatch', 'aria-hidden': 'true' }),
        h('span', { class: 'sh-strand-label' }, s.name)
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

  // Whisper-quiet vertical alignment tick from selected chapter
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
    const seed = seedOf(strand.name);
    const isFocused = activeStrand === strand.name;
    const isDimmed = activeStrand && !isFocused;
    const color = THREAD_VARS[ri % THREAD_VARS.length];

    const g = shape('g', {
      class:
        'sh-strand-row' +
        (isFocused ? ' is-on' : '') +
        (isDimmed ? ' is-dim' : '') +
        (strand.inSelected ? ' is-here' : ''),
      'data-strand': strand.name,
      style: `color: ${color}`,
    });

    const stops = [];
    for (const col of centers) {
      let proseHits = 0;
      let planChapters = 0;
      for (const n of col.chapterNs) {
        const hits = strand.proseByN.get(n) || 0;
        if (hits > 0) proseHits += hits;
        else if (strand.planByN.has(n)) planChapters++;
      }
      if (proseHits > 0 || planChapters > 0) {
        stops.push({ col, proseHits, planChapters });
      }
    }

    if (!stops.length) {
      frag.append(g);
      return;
    }

    const halfStitch = (k) => (k.col.kind === 'act' ? 11 : k.proseHits > 0 ? 10 : 8);

    // 1. Loose sagging thread runs UNDER the gatherings between consecutive stitched stops
    for (let i = 0; i < stops.length - 1; i++) {
      const a = stops[i];
      const b = stops[i + 1];
      const x1 = a.col.cx + halfStitch(a);
      const x2 = b.col.cx - halfStitch(b);
      if (x2 <= x1) continue;
      const midX = (x1 + x2) / 2;
      const span = x2 - x1;
      const sag = Math.min(5.2, 2.0 + Math.sqrt(span) * 0.14) * (((seed + i) % 2 === 0) ? 1 : 0.78);
      g.append(
        shape('path', {
          class: 'sh-thread-under',
          d: `M${x1.toFixed(1)},${y.toFixed(1)} Q${midX.toFixed(1)},${(y + sag).toFixed(1)} ${x2.toFixed(1)},${y.toFixed(1)}`,
        })
      );
    }

    // 2. Bright stitches OVER the fold of each present gathering (or double stitch over a folded act spine)
    for (const k of stops) {
      const cx = k.col.cx;
      const hs = halfStitch(k);
      const isSelected = k.col.kind === 'chapter' && k.col.n === selectedN;
      const xL = cx - hs;
      const xR = cx + hs;

      // Tiny fold entry/exit punctures
      g.append(
        shape('circle', { class: 'sh-stitch-hole', cx: xL.toFixed(1), cy: y.toFixed(1), r: '1.1' }),
        shape('circle', { class: 'sh-stitch-hole', cx: xR.toFixed(1), cy: y.toFixed(1), r: '1.1' })
      );

      if (k.col.kind === 'act') {
        // Woven double stitch across the folded act spine
        g.append(
          shape('line', {
            class: 'sh-stitch sh-stitch-act',
            x1: xL.toFixed(1),
            y1: (y - 1.7).toFixed(1),
            x2: xR.toFixed(1),
            y2: (y - 1.7).toFixed(1),
            'data-cx': cx.toFixed(1),
          }),
          shape('line', {
            class: 'sh-stitch sh-stitch-act',
            x1: xL.toFixed(1),
            y1: (y + 1.7).toFixed(1),
            x2: xR.toFixed(1),
            y2: (y + 1.7).toFixed(1),
          })
        );
      } else {
        const thick = k.proseHits > 0 ? Math.min(3.4, 2.2 + Math.log2(k.proseHits + 1) * 0.35) : 1.9;
        g.append(
          shape('path', {
            class:
              'sh-stitch' +
              (k.proseHits > 0 ? ' is-prose' : ' is-plan') +
              (isSelected ? ' is-selected' : ''),
            d: `M${xL.toFixed(1)},${y.toFixed(1)} Q${cx.toFixed(1)},${(y - 1.3).toFixed(1)} ${xR.toFixed(1)},${y.toFixed(1)}`,
            'stroke-width': thick.toFixed(2),
            'data-cx': cx.toFixed(1),
            'data-n': String(k.col.n),
          })
        );
      }
    }

    // 3. Loose trailing thread + fine sewing needle at the last stop where this person appears
    const last = stops.at(-1);
    const tailStart = last.col.cx + halfStitch(last);
    const tailEndX = Math.min(totalWidth - 22, tailStart + 18);
    const tailEndY = y + (((seed % 3) - 1) * 2.2 + 1.4);
    const tailCtrlX = (tailStart + tailEndX) / 2;
    const tailCtrlY = y + 3.4;

    g.append(
      shape('path', {
        class: 'sh-thread-tail',
        d: `M${tailStart.toFixed(1)},${y.toFixed(1)} Q${tailCtrlX.toFixed(1)},${tailCtrlY.toFixed(1)} ${tailEndX.toFixed(1)},${tailEndY.toFixed(1)}`,
      })
    );

    // Fine sewing needle resting at the end of the loose thread (eye at tailEnd, tapered point slightly angled)
    const nx1 = tailEndX + 1.5;
    const ny1 = tailEndY;
    const nx2 = tailEndX + 15.5;
    const ny2 = tailEndY - 3.6;
    g.append(
      shape('ellipse', {
        class: 'sh-needle-eye',
        cx: nx1.toFixed(1),
        cy: ny1.toFixed(1),
        rx: '2.1',
        ry: '1.05',
        transform: `rotate(-14 ${nx1.toFixed(1)} ${ny1.toFixed(1)})`,
      }),
      shape('line', {
        class: 'sh-needle-shaft',
        x1: (nx1 + 1.8).toFixed(1),
        y1: (ny1 - 0.45).toFixed(1),
        x2: nx2.toFixed(1),
        y2: ny2.toFixed(1),
      })
    );

    frag.append(g);
  });

  svgEl.replaceChildren(frag);
}
