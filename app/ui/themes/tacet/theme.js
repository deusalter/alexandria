/* TACET — theme manifest, graph registration, and slots. Ported from design/directions/11-score. */
import * as kit from '../../js/theme-kit.js';

const NS = 'http://www.w3.org/2000/svg';

function svg(tag, attrs, parent) {
  const e = document.createElementNS(NS, tag);
  if (attrs) for (const k in attrs) e.setAttribute(k, attrs[k]);
  if (parent) parent.appendChild(e);
  return e;
}


function agentInkVar(a) {
  return a === 'codex' ? 'var(--p-codex)' : a === 'antigravity' ? 'var(--p-antigravity)' : 'var(--p-claude)';
}

function drawRibbonArt(parent, agent, x, y0, y1) {
  const h = Math.max(10, y1 - y0);
  const col = agentInkVar(agent);
  if (agent === 'claude') {
    const bow = Math.min(5, 2.5 + h * 0.02);
    svg('path', {
      d: `M${x - 1.5} ${y0} C ${x + bow} ${y0 + h * 0.22}, ${x + bow} ${y1 - h * 0.22}, ${x - 1.5} ${y1}`,
      fill: 'none', stroke: col, 'stroke-width': '1.8', 'stroke-linecap': 'round',
    }, parent);
  } else if (agent === 'codex') {
    const step = 6;
    const n = Math.max(1, Math.floor(h / step));
    for (let i = 0; i <= n; i++) {
      svg('circle', { cx: x, cy: y0 + Math.min(h, i * step), r: '1.6', fill: col }, parent);
    }
  } else {
    let d = `M${x} ${y0}`;
    const per = 10;
    for (let y = y0; y <= y0 + h; y += 2) {
      const wx = x + Math.sin(((y - y0) / per) * Math.PI * 2) * 2.4;
      d += ` L${wx.toFixed(1)} ${y.toFixed(1)}`;
    }
    svg('path', { d, fill: 'none', stroke: col, 'stroke-width': '1.6', 'stroke-linecap': 'round' }, parent);
  }
}

/** A book as a note on the staff that row() draws: the same five lines, a gap apart. */
function note(w, W, H) {
  const gap = H * .13, mid = H / 2, x = W / 2, year = Number.isFinite(w.year) ? w.year : null, step = year == null ? 4 : [1000, 1600, 1750, 1830, 1870, 1920, 1970, 2000].filter(y => year >= y).length;
  const y = mid + (4 - step) * gap / 2, pages = w.pages || 260, far = Math.max(0, Math.min(1, w.progress || 0)), down = step >= 4, reading = /reading/i.test(w.status || ''), g = svg('svg', { class: 't-note', width: W, height: H, 'aria-hidden': 'true' });
  const rx = gap * .72, ry = gap * .5, stem = gap * (step === 3 ? 2.9 : 3.3), sx = down ? x - rx * .93 : x + rx * .93, end = down ? y + stem : y - stem;
  if (pages <= 900) svg('line', { class: 'stem', x1: sx, x2: sx, y1: y + (down ? 1 : -1) * gap * .1, y2: end }, g);
  if (pages < 160 && far >= .97) svg('path', { class: 'flag', d: `M${sx} ${end}c${gap * .1} ${(down ? -1 : 1) * gap * .9} ${gap * 1.1} ${(down ? -1 : 1) * gap} ${gap * .7} ${(down ? -1 : 1) * gap * 2.1}c${gap * .1} ${(down ? 1 : -1) * gap * .8} ${-gap * .4} ${(down ? 1 : -1) * gap * 1.1} ${-gap * .7} ${(down ? 1 : -1) * gap * 1.2}z` }, g);
  const turn = `rotate(-22 ${x} ${y})`; svg('ellipse', { class: 'head', cx: x, cy: y, rx, ry, transform: turn }, g);
  if (far >= .97) svg('ellipse', { class: 'full', cx: x, cy: y, rx, ry, transform: turn }, g); else svg('ellipse', { class: 'hollow', cx: x, cy: y, rx: rx * .74, ry: ry * .5, transform: `rotate(-38 ${x} ${y})` }, g);
  if (reading && far < .97) svg('circle', { class: 'now', cx: x, cy: y, r: gap * .17 }, g);
  const n = w.annotationCount || 0; if (n) { const s = Math.min(1, Math.sqrt(n / 140)), half = W * (.1 + .24 * s), t = H - gap * .55, k = gap * (.14 + .34 * s); svg('path', { class: 'swell', d: `M${x - half} ${t}Q${x} ${t - 2 * k} ${x + half} ${t}Q${x} ${t + 2 * k} ${x - half} ${t}Z` }, g); }
  const top = Math.max(gap * 1.04, Math.min(y - ry, down ? y : end) - gap * .9); // inside its cell, also in the first row
  svg('path', { class: 'hold', d: `M${x - gap * 1.1} ${top}a${gap * 1.1} ${gap} 0 0 1 ${gap * 2.2} 0a${gap * 1.1} ${gap * .8} 0 0 0 ${-gap * 2.2} 0z` }, g); svg('circle', { class: 'hold', cx: x, cy: top - gap * .12, r: gap * .17 }, g);
  return g;
}

kit.registerTheme({
  id: 'tacet',
  name: 'TACET',
  short: 'TACET',
  origin: '11-score',
  tagline: 'Score paper, bar numbers and articulation marks.',
  conditions: ['day', 'night'],
  conditionNames: { day: 'house lights up', night: 'house lights down' },
  epithets: {
    library: 'Repertoire',
    reader: 'Score',
    studio: 'Your part',
    'human-memory': 'Line',
    'agent-memory': 'Parts',
    discovery: 'Ties',
    graph: 'Full score',
  },
  outlines: true,
  swatch: { ground: '#DDE2E3', leaf: '#DDE2E3', ink: '#121419', accent: '#D23417', chips: ['#DDE2E3', '#121419', '#D23417'] },
  graph: 'murmuration',
  reading: 'In the Library every book is a note: higher the later it was written, filled when you have read it, with a dot in it while you are reading, and with a swell under it for your notes. On the reading page, Newsreader prose sits inside boxed Bodoni Moda bar numbers and system brackets; your notes stand on the right in vermilion Alegreya with a legato bar; agents stand on the left under coloured articulation bands — cadmium slur for Claude Code (Source Serif 4), ultramarine staccato dots for Codex (IBM Plex Mono), viridian glissando wave for Antigravity (Bricolage Grotesque) — with dotted brackets and crescendo hairpins for inferences.',
  slots: {
    // The score: every book is a note, higher the later it was written and longer the more pages it has. It is filled
    // when you have read it and has a dot in it while you are reading; the swell below it is your notes, and its title is what is sung.
    shelf(el, ctx) {
      const { h } = kit, words = 62;
      kit.grid(el, ctx, {
        spine: { font: 'italic 500 "Bodoni Moda"' },
        least: 124, most: 620, across: 6, down: 14, tall: w => 92 + (w - 124) * .5 + words,
        title: w => ({ wide: w - 10, high: 45, leading: 1.14, lines: 2 }),
        draw(w, b, { u, size, name: nameOf }) {
          const name = nameOf(w), H = b.h - words * u;
          return [w.offered ? h('i', { class: 't-rest', style: { top: H / 2 + 'px' } }) : note(w, b.w, H), h('span', { class: 't-word', style: { top: H + 2 * u + 'px', fontSize: size(w) + 'px' } }, name)];
        },
        row(at, { u, floor, top, width, runs, last }) {
          const g = svg('svg', { class: 't-staff', width, height: floor, 'aria-hidden': 'true' }, at), high = floor - top - words * u, gap = high * .13, mid = top + high / 2;
          for (let i = -2; i <= 2; i++) svg('line', { x1: 0, x2: width, y1: mid + i * gap, y2: mid + i * gap }, g);
          const bar = (x, w) => svg('rect', { x, y: mid - 2 * gap, width: w, height: 4 * gap }, g);
          bar(0, 1.4); for (const x of [9, 16]) svg('rect', { x: x * u, y: mid - gap, width: 3.4 * u, height: 2 * gap }, g); // a clef without a pitch
          runs.slice(1).forEach(r => bar(r.x - 4, 1.4)); if (last) { bar(width - 9, 1.4); bar(width - 4, 4); } else bar(width - 1.4, 1.4);
        },
      });
    },

    // Ornament: subtle engraved left margin double-barline on reading pages when wide enough.
    // Never drawn on graph, library (which carries its own score frame), or split-list views where it would cross list rows.
    ornament(el, ctx) {
      if (ctx.surface !== 'reader' && ctx.surface !== 'studio') return;
      const W = window.innerWidth;
      const H = window.innerHeight;
      if (W < 1400) return;
      const s = svg('svg', { class: 't-orn', width: W, height: H, viewBox: `0 0 ${W} ${H}` }, el);
      const top = 66;
      const bot = H - 16;
      const op = ctx.light === 'night' ? '0.2' : '0.18';
      const stroke = 'var(--ink)';

      // Left silent outer score margin double-stave barline (right edge is owned by the playhead rail)
      const xOut = 10, xIn = 14, dir = 1;
      svg('line', { x1: xOut, y1: top, x2: xOut, y2: bot, stroke, 'stroke-width': '1.2', opacity: op }, s);
      svg('line', { x1: xIn, y1: top, x2: xIn, y2: bot, stroke, 'stroke-width': '0.6', opacity: op }, s);
      svg('line', { x1: xOut, y1: top, x2: xOut + dir * 10, y2: top, stroke, 'stroke-width': '1.2', opacity: op }, s);
      svg('line', { x1: xOut, y1: bot, x2: xOut + dir * 10, y2: bot, stroke, 'stroke-width': '1.2', opacity: op }, s);
      for (let y = top + 120; y < bot - 60; y += 140) {
        svg('line', { x1: xOut, y1: y, x2: xOut + dir * 6, y2: y, stroke, 'stroke-width': '0.9', opacity: op }, s);
      }
    },

    // Furniture: SVG orchestral system brackets & boxed Bodoni Moda bar numbers framing blocks,
    // vertical Cl/Cx/Ag (left) and yours (right) part-activity ribbons, and a vermilion conductor playhead.
    furniture(el, ctx) {
      const P = ctx.page;
      if (!P || !P.col) return;
      const pageR = P.page.getBoundingClientRect();
      const colR = P.col.getBoundingClientRect();
      const leftR = P.left.getBoundingClientRect();
      const rightR = P.right.getBoundingClientRect();
      const bodyR = P.body.getBoundingClientRect();
      if (!pageR.width || !colR.width) return;

      const z = parseFloat(getComputedStyle(P.body).zoom) || 1;
      const isStudio = ctx.surface === 'studio';
      const totalH = Math.max(bodyR.height + (bodyR.top - pageR.top) + 60 * z, pageR.height);
      const g = svg('svg', { class: 't-furn', width: pageR.width, height: totalH }, el);

      const blocks = [...P.col.querySelectorAll('[data-block]')];
      const brStroke = isStudio ? 'var(--p-you)' : 'var(--ink)';
      const boxFill = isStudio ? 'var(--t-studio-leaf)' : 'var(--leaf)';
      const boxText = isStudio ? 'var(--ink-you)' : 'var(--ink)';
      const colLeft = colR.left - pageR.left;
      const leftEdge = leftR.right - pageR.left;
      const gutterW = Math.max(12, colR.left - leftR.right);

      let firstBlockY = bodyR.top - pageR.top + 80 * z;
      let lastBlockY = bodyR.top - pageR.top + bodyR.height;

      const blockFracs = [];
      if (blocks.length) {
        const r0 = blocks[0].getBoundingClientRect();
        const rN = blocks[blocks.length - 1].getBoundingClientRect();
        firstBlockY = r0.top - pageR.top - 10 * z;
        lastBlockY = Math.max(rN.bottom - pageR.top + 20 * z, firstBlockY + 120 * z);
      }

      // 1. Orchestral system brackets + boxed Bodoni Moda bar numbers (scaled with zoom, clamped inside gutter)
      let fnIdx = 0;
      const firstBlkL = blocks.length ? (blocks[0].getBoundingClientRect().left - pageR.left) : colLeft;
      const colPadL = Math.max(0, firstBlkL - colLeft);
      const wantBx = isStudio ? 9 * z : 12 * z;
      let bx = colLeft - Math.min(wantBx, Math.max(5, gutterW * 0.28));
      // When a narrow viewport compresses the gutter in Studio, ease the bracket into Studio's left leaf padding
      // (keeping clear of the prose) so boxed bar numbers retain full width and clear the left margin.
      if (isStudio && colPadL >= 12 * z && (bx - leftEdge) < 35 * z) {
        const shift = Math.min(35 * z - (bx - leftEdge), colPadL - 12 * z);
        if (shift > 0) bx += shift;
      }
      const brGap = Math.min(4 * z, Math.max(3, (bx - leftEdge) * 0.11));
      const maxBoxW = Math.max(16, (bx - leftEdge) - brGap - 8);
      const bx0 = bx;
      blocks.forEach((blk, idx) => {
        // Turned pages: only what stands on the open page, and beside its own page.
        const br = P.seen ? P.seen(blk) : blk.getBoundingClientRect();
        if (!br || br.height < 4 || blk.classList.contains('shut')) return; // a folded paragraph is only a line
        const bx = bx0 + (P.seen ? br.pageLeft - colR.left : 0);
        const y0 = br.top - pageR.top;
        const y1 = br.bottom - pageR.top;
        blockFracs.push((y0 - firstBlockY) / Math.max(1, lastBlockY - firstBlockY));

        const isFn = blk.classList.contains('footnote');
        let numStr = blk.querySelector('.pn')?.textContent?.trim();
        if (!numStr) {
          if (isFn) numStr = fnIdx++ === 0 ? '*' : '†';
          else numStr = String(idx + 1);
        }

        const boxW = Math.min((numStr.length > 2 ? 26 : 22) * z, maxBoxW);
        const boxH = 20 * z;
        const boxX = Math.max((bx === bx0 ? leftEdge : 0) + 4, bx - boxW - brGap);
        const boxY = y0 + 2 * z;
        const barFont = Math.max(10.5, Math.min(12 * z, boxW * 0.62));

        // a leader from the margin ends at the number
        svg('rect', { x: boxX - 2, y: boxY - 1, width: Math.max(boxW, br.left - pageR.left - boxX - 2), height: boxH + 2, fill: boxFill }, g);
        svg('rect', {
          x: boxX, y: boxY, width: boxW, height: boxH,
          fill: boxFill, stroke: brStroke, 'stroke-width': Math.sqrt(z).toFixed(2), 'stroke-opacity': '.5',
        }, g);
        const txt = svg('text', {
          x: boxX + boxW / 2, y: boxY + boxH * 0.72,
          'text-anchor': 'middle', class: 't-barnum', fill: boxText,
          style: `font-size:${barFont.toFixed(1)}px`,
        }, g);
        txt.textContent = numStr;

        // the system bracket, a hairline beside the paragraph: seen when it is looked for
        const by0 = Math.min(y0 + 22 * z, y0 + 6 * z);
        const by1 = Math.max(y1 - 3 * z, by0 + 10 * z);
        const arm = Math.max(3 * z, Math.min(6 * z, (isStudio ? firstBlkL - 4 * z : colLeft - 1) - bx0));
        svg('path', {
          d: `M${bx + arm} ${by0 - 2 * z} L${bx} ${by0 + 2 * z} L${bx} ${by1 - 2 * z} L${bx + arm} ${by1 + 2 * z}`,
          class: 't-brace', fill: 'none', stroke: brStroke, 'stroke-width': (1.3 * Math.sqrt(z)).toFixed(2), 'stroke-linejoin': 'miter',
        }, g);
      });

      // Helper: live screen-space anchor range matching pageR coordinates at any CSS zoom
      const itemSpan = (it, fallbackH) => {
        const anchorEl = it.anchor && it.anchor.isConnected ? it.anchor : null;
        if (anchorEl) {
          const ar = anchorEl.getBoundingClientRect();
          return [ar.top - pageR.top, ar.bottom - pageR.top];
        }
        if (it.el && it.el.isConnected) {
          const er = it.el.getBoundingClientRect();
          return [er.top - pageR.top, er.top - pageR.top + Math.min(fallbackH * z, er.height)];
        }
        const y0 = bodyR.top - pageR.top + (it._top || 0) * z;
        return [y0, y0 + fallbackH * z];
      };

      // 2. Vertical part-activity ribbons beside the margins (only when viewport has safe room)
      const ribTop = Math.max(bodyR.top - pageR.top + 8 * z, firstBlockY - 12 * z);
      const ribH = Math.max(120 * z, lastBlockY - ribTop);

      // Left: Cl / Cx / Ag part ribbons outside .margin.left
      const leftSpace = leftR.left - pageR.left;
      if (leftSpace >= 42 * z) {
        const pitch = (leftSpace >= 58 * z ? 14 : 12) * z;
        const rwL = 8 * z;
        const rx0 = Math.max(16 * z, leftSpace - pitch * 3 - 8 * z);
        // a part has a ribbon when it plays: an empty stave says nothing
        const plays = new Set((P.items?.left || []).map(it => it.agent));
        const agList = [
          ['claude', 'Cl', 0],
          ['codex', 'Cx', pitch],
          ['antigravity', 'Ag', pitch * 2],
        ].filter(([aid]) => plays.has(aid));
        const agX = {};
        agList.forEach(([aid, short, dx]) => {
          const x = rx0 + dx;
          agX[aid] = x + rwL / 2;
          const col = agentInkVar(aid);
          svg('rect', { x, y: ribTop, width: rwL, height: ribH, fill: col, 'fill-opacity': '0.13' }, g);
          svg('rect', { x, y: ribTop - 3 * z, width: rwL, height: 3.5 * z, fill: col }, g);
          // Named on hover only: two-letter labels at this size read as noise.
          svg('title', {}, g.lastChild).textContent = kit.A.agent(aid)?.name || short;
        });

        (P.items?.left || []).forEach(it => {
          if (!it.agent || !agX[it.agent]) return;
          const [y0, y1] = itemSpan(it, 40);
          drawRibbonArt(g, it.agent, agX[it.agent], y0, Math.max(y1, y0 + 16 * z));
        });
      }

      // Right: your vermilion part ribbon outside .margin.right (Reader only, where your notes live)
      const rightStart = rightR.right - pageR.left + 14 * z;
      if (!isStudio && pageR.width - rightStart >= 48 * z) {
        const rw = 16 * z;
        svg('rect', { x: rightStart, y: ribTop, width: rw, height: ribH, fill: 'var(--p-you)', 'fill-opacity': '0.08' }, g);
        svg('rect', { x: rightStart, y: ribTop - 3 * z, width: rw, height: 3.5 * z, fill: 'var(--p-you)' }, g);
        svg('rect', { x: rightStart, y: ribTop, width: 1.8 * z, height: ribH, fill: 'var(--p-you)', 'fill-opacity': '0.52' }, g);
        const lbl = svg('text', {
          x: rightStart + rw / 2, y: ribTop - 8 * z, 'text-anchor': 'middle',
          class: 't-part-lbl is-you', fill: 'var(--ink-you)',
          style: `font-size:${(12 * z).toFixed(1)}px`,
        }, g);
        lbl.textContent = 'You';

        (P.items?.right || []).forEach(it => {
          if (it.kind !== 'you') return;
          const [y0, y1] = itemSpan(it, 28);
          const h = Math.max(14 * z, y1 - y0);
          const cx = rightStart + rw / 2 + 1;
          svg('rect', { x: cx - 1.75 * z, y: y0, width: 3.5 * z, height: h, fill: 'var(--p-you)' }, g);
          svg('rect', { x: cx - 5 * z, y: y0, width: 10 * z, height: 1.8 * z, fill: 'var(--p-you)' }, g);
        });
      }

      // 3. Fixed fine horizontal vermilion conductor playhead line along the right viewport edge (only when clear of right margin)
      if (pageR.width - (rightR.right - pageR.left) >= 26) {
        const rail = document.createElement('div');
        rail.className = 't-playhead-rail';
        const railSvg = svg('svg', { width: '18', height: '100%', style: 'position:absolute;inset:0;width:100%;height:100%' }, rail);
        svg('line', { x1: '11', y1: '0', x2: '11', y2: '100%', stroke: 'var(--rule)', 'stroke-width': '1' }, railSvg);
        blockFracs.forEach(f => {
          const pct = Math.max(0, Math.min(100, f * 100)).toFixed(1) + '%';
          svg('line', { x1: '7', y1: pct, x2: '15', y2: pct, stroke: brStroke, 'stroke-width': '1', opacity: '0.45' }, railSvg);
        });
        const line = document.createElement('div');
        line.className = 't-playhead-line';
        const setProg = p => {
          const clamped = Math.max(0, Math.min(1, Number(p) || 0));
          line.style.top = (clamped * 100).toFixed(2) + '%';
        };
        setProg(ctx.progress || P.progress || 0);
        rail.appendChild(line);
        el.appendChild(rail);
        P.onProgress = setProg;
      }
    },
  },
});
