// 12 — Annotation: selection → underline → anchor → leader → note; then notes negotiate the margin.
import { el, svg, split, rectIn, put, op, fonts, INK, clamp, lerp, drawPath } from '../lib/kit.js';
import { E as EASE } from '../lib/ease.js';

const T = { sel: 700, selDur: 760, cond: 1600, condDur: 360, dot: 1820, lead: 1950, leadDur: 520, room: 2100, type: 2600, cps: 18, stamp: 0, ag: 6100, crowd: 7100, crowdDur: 560, reset: 8600, resetDur: 500 };
const COL = { x: 330, w: 560 }, MX = 960, MW = 230, GAP = 16, SPRING = 520;

export default {
  id: 'annotation', n: '12', title: 'Annotation',
  question: 'How does a marginal note get made, and how do notes share a crowded margin?',
  answer: 'Each step changes kind rather than position. The selection wash condenses into an underline in her ink, and the underline’s end becomes an anchor point. From the anchor a leader is drawn, and the note is typed at the leader’s end. The notes already in the margin make room on a critically damped spring and re-route their leaders. When the margin is full, the oldest note folds down to a manicule and its date, which can be opened again.',
  ground: 'paper', duration: 9200, poster: 4700,
  frames: [1100, 1700, 2200, 2700, 4200, 6000, 6450, 7900],
  phases: [{ at: 0, name: 'reading' }, { at: T.sel, name: 'select' }, { at: T.cond, name: 'anchor' }, { at: T.lead, name: 'leader' }, { at: T.type, name: 'note' }, { at: T.ag, name: '2025: a gloss arrives' }, { at: T.crowd, name: 'crowding' }, { at: T.reset, name: 'reset' }],
  spec: [
    { name: 'Selection follows the hand', at: T.sel, dur: T.selDur, ease: 'ink', voice: 'human' },
    { name: 'Wash condenses to an underline', at: T.cond, dur: T.condDur, ease: 'lift', voice: 'human', note: 'scaleY to 1.5 px at the baseline; the colour deepens from wash to ink' },
    { name: 'Anchor point', at: T.dot, dur: 300, ease: 'crit', voice: 'human' },
    { name: 'Leader draws to the margin', at: T.lead, dur: T.leadDur, ease: 'ink', voice: 'human', note: 'under the line, then out through the gutter: never across a word' },
    { name: 'Margin makes room', at: T.room, dur: SPRING, ease: 'crit', stagger: { each: 50, count: 2 }, note: 'every height change (each new typed line) re-springs the notes below; leaders follow' },
    { name: 'Her note is typed', at: T.type, dur: 2880, ease: 'linear', voice: 'human', note: `${T.cps} ms a character` },
    { name: 'A later gloss needs the top of the margin', at: T.ag, dur: SPRING, ease: 'crit', voice: 'antigravity', note: 'Antigravity, 2025, on the first line: everything below re-springs' },
    { name: 'Oldest note folds to a manicule', at: T.crowd, dur: T.crowdDur, ease: 'crit', voice: 'human', note: 'the text fades in 180 ms, then the box closes to a ☞ and its date' },
  ],
  css: `
  [data-study=annotation] .bk { position:absolute; left:${COL.x}px; top:130px; width:${COL.w}px; font:400 18.5px/1.66 "Literata"; color:#2b2823; font-variant-numeric:oldstyle-nums; }
  [data-study=annotation] .rh { position:absolute; left:${COL.x}px; top:80px; font:400 14px "EB Garamond"; letter-spacing:.1em; font-variant-caps:all-small-caps; color:#7a7265; }
  [data-study=annotation] .bk .hlo { background:rgba(154,59,31,.10); }
  [data-study=annotation] .wash { position:absolute; left:0; top:0; background:rgba(154,59,31,.18); transform-origin:0 100%; }
  [data-study=annotation] .dot { position:absolute; width:7px; height:7px; border-radius:50%; background:${INK.human}; margin:-3.5px 0 0 -3.5px; }
  [data-study=annotation] .ibeam { position:absolute; width:1px; height:26px; background:#2b2823; }
  [data-study=annotation] .ibeam::before, [data-study=annotation] .ibeam::after { content:""; position:absolute; left:-3px; width:7px; height:1px; background:#2b2823; }
  [data-study=annotation] .ibeam::before { top:0; } [data-study=annotation] .ibeam::after { bottom:0; }
  [data-study=annotation] .note { position:absolute; left:${MX}px; top:0; width:${MW}px; overflow:hidden; }
  [data-study=annotation] .note .in { padding:0 0 0 0; }
  [data-study=annotation] .note small { display:block; font:400 9.5px "Departure Mono"; letter-spacing:.08em; text-transform:uppercase; margin-bottom:3px; opacity:.8; }
  [data-study=annotation] .note.human { font:italic 400 16.5px/1.34 "Alegreya"; color:${INK.human}; }
  [data-study=annotation] .note.antigravity { font:400 14px/1.42 "Bricolage Grotesque"; color:${INK.antigravity}; }
  [data-study=annotation] .stub { position:absolute; left:0; top:0; font:400 10px "Departure Mono"; letter-spacing:.08em; color:${INK.human}; white-space:nowrap; }
  [data-study=annotation] .stub span { font:400 19px/1 "Noto Sans Symbols 2", "Noto Sans Symbols"; vertical-align:-3px; margin-right:6px; letter-spacing:0; }
  [data-study=annotation] svg.ld { position:absolute; left:0; top:0; overflow:visible; }
  [data-study=annotation] svg.ld path { fill:none; stroke-width:1; }
  [data-study=annotation] .tc { opacity:0; }
  `,
  async mount(stage, ctx) {
    await fonts(['400 18.5px Literata', 'italic 400 16.5px Alegreya', '400 14px "Bricolage Grotesque"', '400 10px "Departure Mono"', '400 14px "EB Garamond"', '400 19px "Noto Sans Symbols 2"']);
    const A = ctx.A; const id = 't-urn-burial-5:6';
    const txt = A.textOf(id);
    const NEW = A.get('a-046'), OLD = A.get('a-048'), HL = A.get('a-045'), S9 = A.get('s-09');
    el(stage, 'div', 'rh', 'Sir Thomas Browne · Hydriotaphia, Urn-Burial · v');
    const bk = el(stage, 'div', 'bk');
    const mark = (q, cls) => ({ q, cls, s: txt.indexOf(q) });
    const ms = [mark(HL.quote, 'hlo a-045'), mark(S9.anchor.quote.slice(HL.quote.length), 'ag'), mark(OLD.quote, 'old'), mark(NEW.quote, 'new')].filter((m) => m.s >= 0).sort((a, b) => a.s - b.s);
    let html = '', p = 0; ms.forEach((m) => { if (m.s < p) return; html += txt.slice(p, m.s) + `<span class="${m.cls}">${m.q}</span>`; p = m.s + m.q.length; }); html += txt.slice(p);
    bk.innerHTML = html;
    const newSpan = bk.querySelector('.new'), oldSpan = bk.querySelector('.old'), agSpan = bk.querySelector('.hlo');
    oldSpan.style.boxShadow = `inset 0 -1.5px 0 ${INK.human}`;
    const nr = [...newSpan.getClientRects()].map((r) => { const s = stage.getBoundingClientRect(); const k = s.width / 1600; return { x: (r.left - s.left) / k, y: (r.top - s.top) / k, w: r.width / k, h: r.height / k }; });
    const washes = nr.map((r) => el(stage, 'div', 'wash', null, { left: r.x + 'px', top: r.y + 3 + 'px', width: r.w + 'px', height: r.h - 4 + 'px' }));
    const lastR = nr[nr.length - 1];
    const dot = el(stage, 'div', 'dot', null, { left: lastR.x + lastR.w + 3 + 'px', top: lastR.y + lastR.h - 5 + 'px' });
    const ibeam = el(stage, 'div', 'ibeam');
    // notes
    const ld = svg(stage, 'svg', { class: 'ld', width: 1600, height: 1000 });
    const mk = (who, html2, anc, date) => { const n = el(stage, 'div', 'note ' + who); const inn = el(n, 'div', 'in'); inn.innerHTML = html2; return { n, inn, who, anc, date }; };
    const ag = mk('antigravity', `<small>Antigravity · ${A.formatDate(S9.date)}</small>${S9.residue.gloss.replace(' — Antigravity', '')}`, rectIn(agSpan, stage));
    const old = mk('human', `<small>11 Mar 2011 · note</small>${OLD.note}`, rectIn(oldSpan, stage));
    const nw = mk('human', `<span class="body">${NEW.note}</span><small class="dt" style="margin:4px 0 0">14 May 2017 · note</small>`, { x: lastR.x, y: lastR.y, w: lastR.w, h: lastR.h });
    const body = nw.inn.querySelector('.body'); const dt = nw.inn.querySelector('.dt');
    const chars = split(body, 'char', 'tc');
    // measure the typed note: height after n characters
    const lineTops = chars.map((c) => rectIn(c, stage).y);
    const lh = 16.5 * 1.34, headH = 0, dtH = dt.offsetHeight + 4;
    const linesAt = (n) => { if (!n) return 1; const set = new Set(lineTops.slice(0, n).map((y) => Math.round(y))); return set.size; };
    const stub = el(stage, 'div', 'stub'); stub.innerHTML = '<span>☞</span>11 Mar 2011 · thesis, ch. 2';
    const notes = [ag, old, nw];
    notes.forEach((o) => (o.full = o.n.offsetHeight));
    const STUB_H = 24;
    // a chronology of heights: events at which the layout changes
    const typeEnd = T.type + chars.length * T.cps;
    const ev = [{ t: -1, h: [0, old.full, 0] }, { t: T.room, h: [0, old.full, headH + lh] }];
    let prevL = 1; for (let i = 1; i <= chars.length; i++) { const L = linesAt(i); if (L !== prevL) { ev.push({ t: T.type + i * T.cps, h: [0, old.full, headH + L * lh] }); prevL = L; } }
    const fin = headH + prevL * lh + dtH;
    ev.push({ t: typeEnd + 150, h: [0, old.full, fin] });
    ev.push({ t: T.ag, h: [ag.full, old.full, fin] });
    ev.push({ t: T.crowd, h: [ag.full, STUB_H, fin] });
    const layout = (h) => {
      const order = [0, 1, 2].sort((a, b) => notes[a].anc.y - notes[b].anc.y);
      const y = [0, 0, 0]; let bottom = 0;
      order.forEach((i) => { y[i] = Math.max(notes[i].anc.y - 4, bottom); if (h[i] > 0) bottom = y[i] + h[i] + GAP; });
      return y;
    };
    const lays = ev.map((e) => layout(e.h));
    const crit = EASE.crit;
    const posAt = (t, i) => {
      let y = lays[0][i];
      for (let k = 1; k < ev.length; k++) { if (t < ev[k].t) break; const d = lays[k][i] - lays[k - 1][i]; y += d * (ctx.reduced ? 1 : crit(clamp((t - ev[k].t - i * 50) / SPRING))); }
      return y;
    };
    const heightAt = (t, i) => {
      let h = ev[0].h[i];
      for (let k = 1; k < ev.length; k++) { if (t < ev[k].t) break; const d = ev[k].h[i] - ev[k - 1].h[i]; h += d * (ctx.reduced ? 1 : crit(clamp((t - ev[k].t) / SPRING))); }
      return h;
    };
    const leaders = notes.map((o) => svg(ld, 'path', { stroke: o.who === 'human' ? INK.human : INK.antigravity, opacity: o.who === 'human' ? 0.6 : 0.55, pathLength: 1 }));
    const P = ctx.p, O = ctx.o;
    const route = (o, ny) => {
      const a = o.anc; const bx = COL.x + COL.w + 8; const by = a.y + a.h - 3;
      const sx = o === nw ? lastR.x + lastR.w + 3 : bx;
      return `M${sx},${by} L${bx},${by} C${bx + 30},${by} ${MX - 34},${ny + 12} ${MX - 8},${ny + 12}`;
    };
    return {
      render(t) {
        const rs = O(t, T.reset, T.resetDur);
        // selection
        const s = P(t, T.sel, T.selDur, 'ink');
        const total = nr.reduce((q, r) => q + r.w, 0); let acc = 0; let bx = nr[0].x, by = nr[0].y;
        const cond = P(t, T.cond, T.condDur, 'lift');
        nr.forEach((r, i) => {
          const share = r.w / total; const k = clamp((s - acc) / share); acc += share;
          if (k > 0) { bx = r.x + r.w * k; by = r.y; }
          washes[i].style.transform = `scale(${k.toFixed(4)}, ${lerp(1, 1.5 / (r.h - 4), cond).toFixed(4)})`;
          washes[i].style.background = cond > 0 ? `rgba(154,59,31,${lerp(0.18, 0.95, cond).toFixed(3)})` : '';
          op(washes[i], (k > 0 ? 1 : 0) * (1 - rs));
        });
        put(ibeam, bx, by + 1, 1, t >= T.sel - 300 && t < T.cond + 100 ? 1 : 0);
        const dp = P(t, T.dot, 300, 'crit');
        dot.style.transform = `scale(${dp.toFixed(3)})`; op(dot, (dp > 0.01 ? 1 : 0) * (1 - rs));
        // notes
        notes.forEach((o, i) => {
          const y = posAt(t, i); const h = heightAt(t, i);
          o.n.style.transform = `translate3d(0,${y.toFixed(2)}px,0)`;
          o.n.style.height = Math.max(0, h) + 'px';
          o.y = y;
        });
        // the new note: typed
        const typed = Math.floor(clamp((t - T.type) / T.cps, 0, chars.length));
        chars.forEach((c, i) => { const v = i < typed ? '1' : '0'; if (c._v !== v) { c.style.opacity = v; c._v = v; } });
        op(nw.n, (t >= T.room ? 1 : 0) * (1 - rs)); op(dt, O(t, typeEnd + 200, 400));
        op(ag.n, O(t, T.ag + 80, 320) * (1 - rs)); ag.n.style.transform += ` translateX(${(8 * (1 - P(t, T.ag + 80, 600, 'settle'))).toFixed(2)}px)`;
        // the oldest folds to a manicule
        op(old.inn, 1 - O(t, T.crowd, 180) + rs);
        put(stub, MX, old.y + 4, 1, O(t, T.crowd + 280, 300) * (1 - rs));
        // leaders follow their notes
        notes.forEach((o, i) => {
          leaders[i].setAttribute('d', route(o, o.y + (o === old && t >= T.crowd + 280 ? -4 : 0)));
          if (o === nw) drawPath(leaders[i], P(t, T.lead, T.leadDur, 'ink') * (1 - rs)); else if (o === ag) drawPath(leaders[i], P(t, T.ag + 200, 500, 'ink') * (1 - rs)); else drawPath(leaders[i], 1);
        });
      },
    };
  },
};
