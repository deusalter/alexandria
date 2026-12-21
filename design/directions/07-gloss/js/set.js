// set.js — the compositor.
// Breaks paragraphs into lines over an arbitrary sequence of line slots (so text can run
// round an island, down an L, across columns), with Knuth–Plass total-fit breaking, Liang
// hyphenation, and protruding punctuation. Lines are real, selectable DOM text.
//
//   const lines = Typeset.flow(paras, slots, { base:'f-book', mode:'kp', align:'justify' });
//   Typeset.paint(container, lines);   Typeset.justify(container);
//
// para  = { id, runs:[{ t, c, a, o, atom }], indent, cls, hang:{t,c}, gap, align }
//         run.t text · run.c css classes · run.a data-attributes · run.o source offset of t[0]
//         run.atom = never broken, never hyphenated (reference marks)
// slot  = { x, y, w }  one line of space; slots are consumed in order.
(function () {
  'use strict';
  const INF = 1e7;
  const cache = new Map();          // key (base|cls) → Map(text → width px)
  let host = null;

  function keyOf(base, c) { return base + '|' + (c || ''); }
  function need(pending, key, text) {
    let m = cache.get(key);
    if (!m) { m = new Map(); cache.set(key, m); }
    if (!m.has(text)) {
      let p = pending.get(key);
      if (!p) { p = new Set(); pending.set(key, p); }
      p.add(text);
    }
  }
  function flush(pending) {
    if (!pending.size) return;
    if (!host) {
      host = document.createElement('div');
      host.id = 'ts-measure';
      host.setAttribute('aria-hidden', 'true');
      document.body.appendChild(host);
    }
    const frag = document.createDocumentFragment();
    const spans = [];
    for (const [key, set] of pending) {
      const bar = key.indexOf('|');
      const row = document.createElement('div');
      row.className = 'ts-row ' + key.slice(0, bar);
      const c = key.slice(bar + 1);
      for (const t of set) {
        const s = document.createElement('span');
        if (c) s.className = c;
        s.textContent = t;
        row.appendChild(s);
        spans.push(key, t, s);
      }
      frag.appendChild(row);
    }
    host.appendChild(frag);
    for (const row of host.children) { const b = row.className.slice(7).split(' ')[0]; if (!emOf.has(b)) emOf.set(b, parseFloat(getComputedStyle(row).fontSize) || 16); }
    for (let i = 0; i < spans.length; i += 3) {
      cache.get(spans[i]).set(spans[i + 1], spans[i + 2].getBoundingClientRect().width);
    }
    host.textContent = '';
    pending.clear();
  }
  function widthOf(key, text) { return cache.get(key).get(text); }
  const emOf = new Map();           // base → font size px
  function invalidate() { cache.clear(); emOf.clear(); }

  // ── tokenising ────────────────────────────────────────────────────────────────────
  // items: box {k:0,r,s,e,w} · glue {k:1,r,s,e,w,st,sh} · penalty {k:2,r,w,pen,fl,hy}
  const TOKEN = /(\s+)|([^\s]+)/g;
  function tokenize(para, o, pending) {
    const items = [];
    const runs = para.runs;
    for (let ri = 0; ri < runs.length; ri++) {
      const run = runs[ri];
      const key = keyOf(o.base, run.c);
      if (!run.t) continue;
      if (run.atom) {
        need(pending, key, run.t);
        items.push({ k: 0, r: ri, s: 0, e: run.t.length, key, w: 0 });
        continue;
      }
      TOKEN.lastIndex = 0;
      let m;
      while ((m = TOKEN.exec(run.t))) {
        const s = m.index, e = s + m[0].length;
        if (m[1]) {
          need(pending, key, ' ');
          items.push({ k: 1, r: ri, s, e, key, w: 0, st: 0, sh: 0 });
          continue;
        }
        const tok = m[2];
        // explicit break opportunities: after an em/en dash, after a hyphen between letters
        const cuts = [0];
        for (let i = 0; i < tok.length - 1; i++) {
          const ch = tok[i];
          if (ch === '—' || ch === '–') cuts.push(i + 1);
          else if (ch === '-' && i > 1 && /[A-Za-z]/.test(tok[i + 1])) cuts.push(-(i + 1));
        }
        cuts.push(tok.length);
        const explicit = cuts.length > 2;
        for (let ci = 0; ci < cuts.length - 1; ci++) {
          const a = Math.abs(cuts[ci]), b = Math.abs(cuts[ci + 1]);
          if (ci > 0) items.push({ k: 2, r: ri, key, w: 0, pen: cuts[ci] < 0 ? 40 : 10, fl: cuts[ci] < 0 ? 1 : 0, hy: false });
          const chunk = tok.slice(a, b);
          const hp = (o.hyphenate && !explicit && !run.nohy) ? Hyph.breaks(chunk) : null;
          if (!hp) {
            need(pending, key, chunk);
            items.push({ k: 0, r: ri, s: s + a, e: s + b, key, w: 0 });
          } else {
            let prev = 0;
            for (let h = 0; h <= hp.length; h++) {
              const cut = h < hp.length ? hp[h] : chunk.length;
              const piece = chunk.slice(prev, cut);
              need(pending, key, piece);
              items.push({ k: 0, r: ri, s: s + a + prev, e: s + a + cut, key, w: 0 });
              if (h < hp.length) {
                need(pending, key, '-');
                items.push({ k: 2, r: ri, key, w: 0, pen: o.hyphenPenalty, fl: 1, hy: true });
              }
              prev = cut;
            }
          }
        }
      }
    }
    // tie a short last word to the one before it (no runts)
    for (let i = items.length - 1, seen = 0; i >= 0; i--) {
      const it = items[i];
      if (it.k === 0) seen += it.e - it.s;
      else if (it.k === 1) { if (seen <= 4 && items.length > 6) it.tie = true; break; }
      else break;
    }
    items.push({ k: 1, r: -1, w: 0, st: INF, sh: 0, fin: true });
    items.push({ k: 2, r: -1, w: 0, pen: -INF, fl: 1, hy: false });
    return items;
  }
  function fillWidths(items, runs, o) {
    for (const it of items) {
      if (it.r < 0) continue;
      if (it.k === 0) it.w = widthOf(it.key, runs[it.r].atom ? runs[it.r].t : runs[it.r].t.slice(it.s, it.e));
      else if (it.k === 1) {
        const w = widthOf(it.key, ' ');
        const em = emOf.get(o.base) || w * 4;
        it.w = w;
        if (o.strict) { it.st = em * (0.10 + 0.03); it.sh = em * 0.03; }
        else { it.st = w * o.stretch; it.sh = w * o.shrink; }
      } else if (it.hy) it.w = widthOf(it.key, '-');
    }
  }

  // ── Knuth–Plass ───────────────────────────────────────────────────────────────────
  function sums(items) {
    const n = items.length;
    const sw = new Float64Array(n + 1), ss = new Float64Array(n + 1), sk = new Float64Array(n + 1);
    for (let i = 0; i < n; i++) {
      const it = items[i];
      sw[i + 1] = sw[i] + (it.k !== 2 ? it.w : 0);
      ss[i + 1] = ss[i] + (it.k === 1 ? it.st : 0);
      sk[i + 1] = sk[i] + (it.k === 1 ? it.sh : 0);
    }
    return { sw, ss, sk };
  }
  function nextStart(items, i) {
    let j = i + 1;
    while (j < items.length && items[j].k !== 0) {
      if (items[j].k === 2 && items[j].pen <= -INF) break;
      j++;
    }
    return j;
  }
  function breakKP(items, widthAt, o, tol) {
    const n = items.length;
    const { sw, ss, sk } = sums(items);
    let active = [{ i: -1, start: 0, line: 0, fit: 1, dem: 0, prev: null, hy: false, r: 0 }];
    for (let b = 0; b < n; b++) {
      const it = items[b];
      let legal = false;
      if (it.k === 1) legal = b > 0 && items[b - 1].k === 0 && !it.tie;
      else if (it.k === 2) legal = it.pen < INF;
      if (!legal) continue;
      const forced = it.k === 2 && it.pen <= -INF;
      const best = new Map();
      const keep = [];
      let lastGone = null;
      for (const a of active) {
        const L = sw[b] - sw[a.start] + (it.k === 2 ? it.w : 0);
        const W = widthAt(a.line);
        let r;
        if (L < W) { const Y = ss[b] - ss[a.start]; r = Y > 0 ? (W - L) / Y : INF; }
        else if (L > W) { const Z = sk[b] - sk[a.start]; r = Z > 0 ? (W - L) / Z : -INF; }
        else r = 0;
        if (r < -1 || forced) { if (!lastGone || a.dem < lastGone.dem) lastGone = a; }
        else keep.push(a);
        const hyHere = it.k === 2 && !!it.fl && it.hy;
        if (hyHere && (a.hc || 0) >= 2) { continue; }
        if (r >= -1 && r <= tol) {
          const bad = 100 * Math.pow(Math.abs(r), 3);
          const pen = it.k === 2 ? it.pen : 0;
          let d = (o.linePenalty + bad) * (o.linePenalty + bad);
          if (pen >= 0) d += pen * pen; else if (pen > -INF) d -= pen * pen;
          if (it.k === 2 && it.fl && a.hy) d += o.doubleHyphen;
          const fit = r < -0.5 ? 0 : r <= 0.5 ? 1 : r <= 1 ? 2 : 3;
          if (Math.abs(fit - a.fit) > 1) d += o.fitDemerit;
          const hc = hyHere ? (a.hc || 0) + 1 : 0;
          const key = ((a.line + 1) * 4 + fit) * 3 + hc;
          const cur = best.get(key);
          if (!cur || a.dem + d < cur.dem) {
            best.set(key, { i: b, start: 0, line: a.line + 1, fit, dem: a.dem + d, prev: a, hy: hyHere, hc, r });
          }
        }
      }
      active = keep;
      if (best.size) {
        const st = nextStart(items, b);
        for (const nd of best.values()) { nd.start = st; active.push(nd); }
      } else if (!active.length) {
        if (!o.emergency) return null;
        // nothing fits: take the least bad overfull line and go on
        const a = lastGone;
        active.push({ i: b, start: nextStart(items, b), line: a.line + 1, fit: 1, dem: a.dem + 1e6, prev: a, hy: false, r: -1 });
      }
      if (forced) break;
    }
    let end = null;
    for (const a of active) if (a.i === n - 1 && (!end || a.dem < end.dem)) end = a;
    if (!end) return null;
    const out = [];
    for (let a = end; a.prev; a = a.prev) out.push({ b: a.i, start: a.prev.start, r: a.r });
    return out.reverse();
  }
  function breakGreedy(items, widthAt) {
    const { sw } = sums(items);
    const out = [];
    let start = 0, line = 0, lastOk = -1;
    for (let b = 0; b < items.length; b++) {
      const it = items[b];
      const legal = (it.k === 1 && b > 0 && items[b - 1].k === 0 && !it.tie) || (it.k === 2 && it.pen < INF);
      if (!legal) continue;
      const forced = it.k === 2 && it.pen <= -INF;
      const L = sw[b] - sw[start] + (it.k === 2 ? it.w : 0);
      if (L > widthAt(line) && !(forced && lastOk < 0)) {
        const at = lastOk >= 0 ? lastOk : b;
        out.push({ b: at, start, r: 0 });
        start = nextStart(items, at); line++; lastOk = -1;
        b = start - 1;
        continue;
      }
      if (forced) { out.push({ b, start, r: 0 }); break; }
      lastOk = b;
    }
    return out;
  }

  // ── flow ──────────────────────────────────────────────────────────────────────────
  const DEFAULTS = {
    base: 'f-book', mode: 'kp', align: 'justify', hyphenate: true, hyphenPenalty: 50,
    linePenalty: 10, doubleHyphen: 3000, fitDemerit: 100, stretch: 0.5, shrink: 0.33,
    tol: 1.6, start: 0, emergency: false
  };
  function flow(paras, slots, opts) {
    const o = Object.assign({}, DEFAULTS, opts);
    const slotAt = typeof slots === 'function' ? slots : (k) => slots[k] || null;
    const pending = new Map();
    const all = paras.map(p => tokenize(p, o, pending));
    flush(pending);
    const lines = [];
    let k = o.start;
    let overflow = false;
    paras.forEach((para, pi) => {
      const items = all[pi];
      fillWidths(items, para.runs, o);
      if (para.gap) k += para.gap;
      const k0 = k;
      const indent = para.indent || 0, rest = para.rest || 0;
      let lastW = 200;
      const widthAt = (l) => {
        const s = slotAt(k0 + l);
        if (s) lastW = s.w;
        return (s ? s.w : lastW) - (l === 0 ? indent : rest);
      };
      const align = para.align || o.align;
      let br = null;
      if (o.mode === 'kp' && align === 'justify') {
        const oo = Object.assign({}, o);
        for (const tol of (o.strict ? [1, 1.4, 2.2, 4] : [o.tol, o.tol * 2, o.tol * 4, 16])) {
          br = breakKP(items, widthAt, oo, tol);
          if (br) break;
        }
        if (!br) { oo.emergency = true; br = breakKP(items, widthAt, oo, 1e4); }
      }
      if (!br) br = breakGreedy(items, widthAt);
      br.forEach((ln, li) => {
        const slot = slotAt(k0 + li);
        if (!slot) overflow = true;
        const s = slot || { x: 0, y: 0, w: lastW, lost: true };
        const end = items[ln.b];
        // text range
        const parts = [];
        let gaps = 0, o0 = -1, o1 = -1;
        for (let i = ln.start; i < ln.b; i++) {
          const it = items[i];
          if (it.r < 0) continue;
          if (it.k === 2) continue;
          const run = para.runs[it.r];
          if (it.k === 1) gaps++;
          const last = parts[parts.length - 1];
          if (last && last.r === it.r) last.e = it.e;
          else parts.push({ r: it.r, s: it.s, e: it.e });
          if (run.o != null && !run.atom) { if (o0 < 0) o0 = run.o + it.s; o1 = run.o + it.e; }
        }
        const last = li === br.length - 1;
        lines.push({
          p: para, pi, li, k: k0 + li, x: s.x + (li === 0 ? indent : rest), y: s.y, w: s.w - (li === 0 ? indent : rest),
          lost: !!s.lost, parts, gaps, hy: end.k === 2 && end.hy, last, first: li === 0, r: ln.r,
          o0, o1, just: align === 'justify' && !last, strict: !!o.strict, align, base: o.base, col: s.col
        });
      });
      k = k0 + br.length;
    });
    lines.used = k;
    lines.overflow = overflow;
    return lines;
  }

  // ── paint ─────────────────────────────────────────────────────────────────────────
  const HANG_R = { '-': 0.72, '.': 0.75, ',': 0.75, '’': 0.6, '”': 0.6, ';': 0.3, ':': 0.3, '—': 0.18, '–': 0.3, '!': 0.15, '?': 0.15 };
  const HANG_L = { '“': 0.8, '‘': 0.8, '—': 0.12 };
  function lineEl(ln, o) {
    const el = document.createElement('div');
    el.className = 'ln ' + ln.base + (ln.p.cls ? ' ' + ln.p.cls : '') + (ln.first ? ' ln-first' : '') + (ln.last ? ' ln-last' : '');
    if (ln.p.id) el.dataset.b = ln.p.id;
    let firstCh = '', lastCh = '', nch = 0;
    ln.parts.forEach((pt, i) => {
      const run = ln.p.runs[pt.r];
      const sp = document.createElement('span');
      if (run.c) sp.className = run.c;
      if (run.a) for (const k in run.a) sp.dataset[k] = run.a[k];
      const text = run.atom ? run.t : run.t.slice(pt.s, pt.e);
      if (run.o != null && !run.atom) sp.dataset.o = run.o + pt.s;
      sp.textContent = text;
      if (!run.atom && text) { if (!firstCh) firstCh = text[0]; lastCh = text[text.length - 1]; }
      nch += text.length;
      el.appendChild(sp);
    });
    if (ln.hy) {
      const h = document.createElement('span');
      h.className = 'hy' + (el.lastChild && el.lastChild.className ? ' ' + el.lastChild.className : '');
      h.textContent = '-';
      el.appendChild(h);
      lastCh = '-';
    }
    if (ln.first && ln.p.hang) {
      const h = document.createElement('span');
      h.className = 'hang ' + (ln.p.hang.c || '');
      if (ln.p.hang.a) for (const k in ln.p.hang.a) h.dataset[k] = ln.p.hang.a[k];
      h.textContent = ln.p.hang.t;
      el.insertBefore(h, el.firstChild);
    }
    let x = ln.x, w = ln.w;
    if (o.protrude !== false) {
      const fs = o.fontSize || 16;
      if (HANG_L[firstCh]) { const d = HANG_L[firstCh] * fs * 0.42; x -= d; w += d; }
      if (ln.just && HANG_R[lastCh]) w += HANG_R[lastCh] * fs * (lastCh === '-' ? 0.33 : lastCh === '—' ? 1 : 0.26);
    }
    el.style.left = x + 'px';
    el.style.top = ln.y + 'px';
    if (ln.just) { el.dataset.j = w.toFixed(2); el.dataset.g = ln.gaps; el.dataset.n = nch; if (ln.strict) el.dataset.st = 1; }
    else if (ln.align === 'right') { el.style.width = w + 'px'; el.style.textAlign = 'right'; }
    else if (ln.align === 'center') { el.style.width = w + 'px'; el.style.textAlign = 'center'; }
    ln.el = el;
    return el;
  }
  function paint(container, lines, opts) {
    const o = opts || {};
    const frag = document.createDocumentFragment();
    for (const ln of lines) if (!ln.lost) frag.appendChild(lineEl(ln, o));
    container.appendChild(frag);
  }
  // second pass: read each justified line's true natural width, then space it out exactly
  function justify(container) {
    const els = container.querySelectorAll('.ln[data-j]');
    const nat = new Array(els.length);
    for (let i = 0; i < els.length; i++) nat[i] = els[i].getBoundingClientRect().width;
    for (let i = 0; i < els.length; i++) {
      const el = els[i];
      const target = +el.dataset.j, gaps = +el.dataset.g, n = +el.dataset.n;
      el.removeAttribute('data-j');
      let extra = target - nat[i];
      if (!gaps) continue;
      const fs = parseFloat(getComputedStyle(el).fontSize) || 16;
      let ws = extra / gaps;
      if (el.dataset.st) {
        // the book's limits: word space −0.03…+0.10 em, tracking at most ±0.01 em.
        // A line that cannot be set inside them is set ragged — honest white at its end.
        const wmax = fs * 0.10, wmin = -fs * 0.03, lmax = fs * 0.01;
        let ls = 0;
        if (ws > wmax) { ls = Math.min(lmax, (extra - wmax * gaps) / Math.max(1, n)); ws = (extra - ls * n) / gaps; }
        else if (ws < wmin) { ls = Math.max(-lmax / 2, (extra - wmin * gaps) / Math.max(1, n)); ws = (extra - ls * n) / gaps; }
        if (ws > wmax * 1.4) { ws = wmax * 1.4; el.classList.add("ragged"); } else if (ws > wmax) el.classList.add("loose");
        if (ws < wmin) ws = wmin;
        if (ls) el.style.letterSpacing = ls.toFixed(3) + 'px';
        el.style.wordSpacing = ws.toFixed(3) + 'px';
        continue;
      }
      const cap = fs * 0.42;
      if (ws > cap) {
        // too loose: let the letters take a little of it (micro-tracking, at most 3%)
        const ls = Math.min(fs * 0.03, (extra - cap * gaps) / Math.max(1, n));
        el.style.letterSpacing = ls.toFixed(3) + 'px';
        extra -= ls * n;
        ws = extra / gaps;
        if (ws > fs * 0.9) { el.style.letterSpacing = ''; continue; }   // hopeless: leave it ragged
      }
      el.style.wordSpacing = ws.toFixed(3) + 'px';
    }
  }

  // columns helper: slots for a rectangle of n lines
  function column(x, y, w, n, lead, col) {
    const out = [];
    for (let i = 0; i < n; i++) out.push({ x, y: y + i * lead, w, col });
    return out;
  }

  window.Typeset = { flow, paint, justify, column, invalidate, INF };
})();
