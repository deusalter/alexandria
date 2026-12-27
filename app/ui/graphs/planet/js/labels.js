// labels.js (from relief, adapted) — the lettering of the sheet: one occupancy grid for names, spot heights, passes, records, ports and the margin.
// Every label reads the ground beneath it (a small read-back of the land) and takes ink or light, whichever stands
// further from that ground; if neither reaches 4.5:1 everywhere under it, it is given a halo, and the colour most of the
// names around it have.
const LUM = (r, g, b) => { const f = (c) => { c /= 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
const L_INK = LUM(30, 20, 14), L_LIGHT = LUM(250, 244, 230);
const ratio = (a, b) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);

export function createLabels(host, S) {
  const shown = new Map();   // id -> { el, item, place: [dx, dy], w, h }
  const exiting = new Map(); // id -> fading-out element (prevents doubled ghost labels)
  const reserved = new Map(); // name -> element
  const measure = new Map();
  const pool = [];
  // an element goes back to the pool once, after its fade, unless it has been taken up again meanwhile
  const release = (e, now, id) => {
    const g = (e._gen = (e._gen || 0) + 1);
    const put = () => {
      if (e._gen !== g) return;
      if (id !== undefined && exiting.get(id) === e) exiting.delete(id);
      e.style.visibility = 'hidden';
      e.style.opacity = '0';
      if (!pool.includes(e)) pool.push(e);
    };
    if (now) {
      e.style.transition = 'none';
      put();
    } else {
      if (id !== undefined) {
        const prev = exiting.get(id);
        if (prev && prev !== e) release(prev, true);
        exiting.set(id, e);
      }
      e.style.opacity = '0';
      setTimeout(put, 380);
    }
  };
  let lastAccepted = [];
  let lastMode = null;
  let stood = null;          // after looking back: id -> place, where each name stood before
  const stats = { n: 0, minRatio: 99, haloed: 0 };

  function el(item) {
    // if an older instance of the same label id is still fading out, hide it immediately so it never doubles
    const ghost = exiting.get(item.id);
    if (ghost) { exiting.delete(item.id); release(ghost, true); }
    const e = pool.pop() || document.createElement('div'); e._gen = (e._gen || 0) + 1;
    e.style.transition = '';
    e.style.visibility = 'visible';
    e.className = 'lb ' + item.kind + (item.own ? ' own' : '') + (item.sub ? ' s-' + item.sub : '') + (item.agent ? ' ag-' + item.agent : '') + (item.prov !== undefined ? ' p' + item.prov : '') + (item.real === 0 ? ' gen' : '') + (item.focus ? ' focus' : '');
    if (item.kind === 'massif') e.innerHTML = `<div class="nm" style="font-size:${item.fs}px">${item.html[0]}</div>` + (item.html[1] ? `<div class="sh">${item.html[1]}</div>` : '');
    else if (item.kind === 'summit') e.innerHTML = `<span class="nm">${item.html[0]}</span>` + (item.html[1] ? `<span class="sh">${item.html[1]}</span>` : '');
    else if (item.kind === 'pass') e.innerHTML = `<span class="ps">)(</span>` + (item.html[0] ? `<span class="sh">${item.html[0]}</span>` : '');
    else if (item.kind === 'port') e.innerHTML = `<span class="ar"></span><span class="nm">${item.html[0]}</span><span class="sh">${item.html[1]}</span>`;
    else if (item.kind === 'record') e.innerHTML = `<div class="nm">${item.html[0]}${item.countHtml ? `<span class="sh">${item.countHtml}</span>` : ''}</div>` + (item.html[1] ? `<div class="sn">${item.html[1]}</div>` : '');
    else if (item.kind === 'aname' || item.kind === 'anote') e.innerHTML = `<span class="lz">${item.html[1]}</span><span class="nm">${item.html[0]}</span>`;
    else e.innerHTML = `<span class="nm">${item.html[0]}</span>`;
    if (item.kind === 'port') e.dataset.side = item.side;
    e.style.opacity = '0';
    if (!e.parentNode) host.appendChild(e);
    return e;
  }
  function size(item, e) {
    const sc = (S.uiScale || 1).toFixed(2);
    const key = item.id + '|' + item.html.join('|') + '|' + (item.countHtml || '') + '|' + (item.fs || '') + '|' + sc + (item.focus ? 'f' : '');
    let m = measure.get(key);
    if (!m) {
      e.style.transform = 'none';
      if (item.kind === 'massif') { const nm = e.firstChild, sh = e.children[1]; m = { w: e.offsetWidth, h: e.offsetHeight, nw: nm.offsetWidth, nh: nm.offsetHeight, sw: sh ? sh.offsetWidth : 0, shh: sh ? sh.offsetHeight : 0 }; }
      else m = { w: e.offsetWidth, h: e.offsetHeight };
      measure.set(key, m);
    }
    return m;
  }
  // candidate placements relative to the anchor; returns [dx, dy, tag] of the element's top-left (before any rotation)
  function placements(item, m) {
    const gap = 8;
    switch (item.kind) {
      case 'massif': return [
        [-m.nw / 2, -m.nh - 8, 'a'], [-m.nw / 2, 11, 'b'],
        [13, -m.nh / 2 - 2, 'r'], [-m.nw - 13, -m.nh / 2 - 2, 'l'],
        [12, -m.nh - 6, 'tr'], [-m.nw - 12, -m.nh - 6, 'tl'],
        [12, 9, 'br'], [-m.nw - 12, 9, 'bl'],
        // wider and shifted offsets so a name moves clear of rivers/routes radiating from a summit
        [-m.nw * 0.16, -m.nh - 12, 'ar'], [-m.nw * 0.84, -m.nh - 12, 'al'],
        [-m.nw * 0.16, 14, 'brs'], [-m.nw * 0.84, 14, 'bls'],
        [24, -m.nh / 2 - 2, 'r2'], [-m.nw - 24, -m.nh / 2 - 2, 'l2'],
        [-m.nw / 2, -m.nh - 22, 'a2'], [-m.nw / 2, 24, 'b2'],
        [22, -m.nh - 18, 'tr2'], [-m.nw - 22, -m.nh - 18, 'tl2'],
        [22, 20, 'br2'], [-m.nw - 22, 20, 'bl2'],
        [36, -m.nh / 2 - 2, 'r3'], [-m.nw - 36, -m.nh / 2 - 2, 'l3'],
        [30, 28, 'br3'], [-m.nw - 30, 28, 'bl3'],
        [30, -m.nh - 28, 'tr3'], [-m.nw - 30, -m.nh - 28, 'tl3'],
      ];
      case 'summit': return [
        [gap, -m.h / 2, 'r'], [-m.w - gap, -m.h / 2, 'l'],
        [-m.w / 2, -m.h - 8, 'a'], [-m.w / 2, 9, 'b'],
        [gap + 1, -m.h - 6, 'tr'], [-m.w - gap - 1, -m.h - 6, 'tl'],
        [gap + 1, 8, 'br'], [-m.w - gap - 1, 8, 'bl'],
        [-m.w * 0.16, -m.h - 11, 'ar'], [-m.w * 0.84, -m.h - 11, 'al'],
        [-m.w * 0.16, 12, 'brs'], [-m.w * 0.84, 12, 'bls'],
        [gap + 14, -m.h / 2, 'r2'], [-m.w - gap - 14, -m.h / 2, 'l2'],
        [-m.w / 2, -m.h - 19, 'a2'], [-m.w / 2, 19, 'b2'],
      ];
      case 'record': {
        const r = item.focus ? 13 : 9;
        if (item.rot) return [[r, -9], [-m.w - r, -9], [r, -m.h + 9], [-m.w - r, -m.h + 9]];
        return [
          [r, -m.h / 2], [-m.w - r, -m.h / 2],
          [-m.w / 2, -m.h - r + 2], [-m.w / 2, r - 2],
          [-m.w + r, -m.h - r + 2], [-m.w + r, r - 2],
          [-r, -m.h - r + 2], [-r, r - 2],
        ];
      }
      case 'pass': return [[-m.w / 2, -m.h / 2]];
      case 'aname':
        if (item.sub === 'sea') return [[-m.w / 2, -m.h / 2], [-m.w * 0.64, -m.h / 2], [-m.w * 0.36, -m.h / 2], [-m.w / 2, -m.h * 0.9], [-m.w / 2, -m.h * 0.1]];
        if (item.sub === 'range') return [[-m.w / 2, 22, 'b'], [-m.w / 2, -m.h - 22, 'a'], [18, -m.h / 2, 'r'], [-m.w - 18, -m.h / 2, 'l'], [-m.w / 2, 42, 'b2'], [-m.w / 2, -m.h - 42, 'a2'], [18, 22, 'br'], [-m.w - 18, 22, 'bl'], [18, -m.h - 20, 'tr'], [-m.w - 18, -m.h - 20, 'tl']];
        if (item.sub === 'ink' && item.rn) {
          const [nx, ny, tx, ty] = item.rn;
          const out = [];
          const d1 = 18 + m.h * 0.65, d2 = 34 + m.h * 0.65;
          for (const [dOff, dTag] of [[d1, '1'], [d2, '2']]) {
            for (const sgn of [1, -1]) {
              for (const tOff of [0, 56, -56, 112, -112]) {
                const cx = nx * dOff * sgn + tx * tOff;
                const cy = ny * dOff * sgn + ty * tOff;
                // anchor box beside the route point (either centered, left-aligned, or right-aligned along normal)
                const ax = nx * sgn > 0.35 ? 0 : nx * sgn < -0.35 ? -m.w : -m.w / 2;
                out.push([cx + ax, cy - m.h / 2, `${sgn > 0 ? 'p' : 'm'}${dTag}_${tOff}`]);
              }
            }
          }
          out.push([18, -m.h / 2, 'r'], [-m.w - 18, -m.h / 2, 'l'], [-m.w / 2, -m.h - 20, 'a'], [-m.w / 2, 20, 'b']);
          return out;
        }
        return [[-m.w / 2, 16, 'b'], [-m.w / 2, -m.h - 16, 'a'], [16, -m.h / 2, 'r'], [-m.w - 16, -m.h / 2, 'l']];
      case 'anote': return [[14, -m.h / 2, 'r'], [-m.w - 14, -m.h / 2, 'l'], [-m.w / 2, -m.h - 14, 'a'], [-m.w / 2, 14, 'b']];
      case 'area': return [
        [-m.w / 2, -m.h / 2, 'c'], [-m.w / 2, -m.h * 2.1, 'a'], [-m.w / 2, m.h * 1.2, 'b'],
        [-m.w / 2 + 52, -m.h / 2, 'r'], [-m.w / 2 - 52, -m.h / 2, 'l'],
        [-m.w / 2 + 44, -m.h * 1.9, 'tr'], [-m.w / 2 - 44, -m.h * 1.9, 'tl'],
        [-m.w / 2 + 44, m.h * 1.1, 'br'], [-m.w / 2 - 44, m.h * 1.1, 'bl'],
        [-m.w / 2, -m.h * 3.6, 'a2'], [-m.w / 2, m.h * 2.6, 'b2'],
      ];
      case 'port': { const s = item.side; return s === 'r' ? [[-m.w, -m.h / 2]] : s === 'l' ? [[0, -m.h / 2]] : s === 't' ? [[-m.w / 2, 0], [-m.w, 0], [0, 0]] : [[-m.w / 2, -m.h], [-m.w, -m.h], [0, -m.h]]; }
      default: return [[-m.w / 2, -m.h / 2]];
    }
  }
  // the axis-aligned box of a (possibly rotated) label
  function box(sx, sy, dx, dy, w, h, rot) {
    if (!rot) return [sx + dx, sy + dy, sx + dx + w, sy + dy + h];
    const c = Math.cos(rot), s = Math.sin(rot); let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const [px, py] of [[dx, dy], [dx + w, dy], [dx, dy + h], [dx + w, dy + h]]) { const X = sx + px * c - py * s, Y = sy + px * s + py * c; x0 = Math.min(x0, X); y0 = Math.min(y0, Y); x1 = Math.max(x1, X); y1 = Math.max(y1, Y); }
    return [x0, y0, x1, y1];
  }
  // the ground under a box: luminances on a 9x4 grid from the read-back, sorted; the 1st and 9th tenths stand
  // for the darkest and lightest ground the letters touch (a hair-thin form line under one glyph is not the ground)
  function groundUnder(r, pr) {
    if (!pr) return null;
    const k = pr.k, w = pr.w, h = pr.h, a = [];
    const nx = 8, ny = 3;
    for (let j = 0; j <= ny; j++) for (let i = 0; i <= nx; i++) {
      const x = Math.floor((r[0] + (r[2] - r[0]) * i / nx) * k), y = Math.floor((r[1] + (r[3] - r[1]) * j / ny) * k);
      if (x < 0 || y < 0 || x >= w || y >= h) continue;
      const o = ((h - 1 - y) * w + x) * 4; a.push(LUM(pr.px[o], pr.px[o + 1], pr.px[o + 2]));
    }
    if (a.length < 4) return null;
    a.sort((p, q) => p - q);
    return [a[Math.floor(a.length * 0.1)], a[Math.min(a.length - 1, Math.floor(a.length * 0.9))]];
  }
  // the better of ink or light over that ground, and its worst-case ratio
  function judge(g) {
    const cInk = (g[0] + 0.05) / (L_INK + 0.05), cLight = (L_LIGHT + 0.05) / (g[1] + 0.05);
    return cLight > cInk ? [true, cLight] : [false, cInk];
  }

  function place(list, toScreen, linePts = [], probe = null, maxNew = 28, moving = false) {
    const modeChanged = lastMode !== null && lastMode !== S.mode;
    lastMode = S.mode;
    let made = 0;
    const padB = S.portolanBorder ? 16 : 3;
    const f = S.free;
    const X0 = (f ? Math.max(S.vl, f.x) : S.vl) + padB, Y0 = (f ? Math.max(S.vt, f.y) : S.vt) + padB;
    const X1 = (f ? Math.min(S.vr, f.x + f.w) : S.vr) - padB, Y1 = (f ? Math.min(S.vb, f.y + f.h) : S.vb) - padB;
    const occ = [...(S.ringed || [])]; // your folders' names go round in front of the land
    const CELL = 24, gw = Math.ceil(S.W / CELL) + 2, lg = new Map();
    for (let k = 0; k < linePts.length; k += 2) { const key = Math.floor(linePts[k] / CELL) + 1 + gw * (Math.floor(linePts[k + 1] / CELL) + 1); let a = lg.get(key); if (!a) lg.set(key, (a = [])); a.push(linePts[k], linePts[k + 1]); }
    const lineHits = (r) => { let n = 0; for (let cy = Math.floor(r[1] / CELL) + 1; cy <= Math.floor(r[3] / CELL) + 1; cy++) for (let cx = Math.floor(r[0] / CELL) + 1; cx <= Math.floor(r[2] / CELL) + 1; cx++) { const a = lg.get(cx + gw * cy); if (!a) continue; for (let q = 0; q < a.length; q += 2) if (a[q] > r[0] && a[q] < r[2] && a[q + 1] > r[1] && a[q + 1] < r[3]) n++; } return n; };
    const hit = (r, id) => { for (const o of occ) if (o.of !== id && r[0] < o[2] && r[2] > o[0] && r[1] < o[3] && r[3] > o[1]) return true; return false; };
    // a name lies on nobody else's mark either
    for (const it of list) if (it.kind === 'massif' && it.alpha > 0.2) { const [sx, sy] = it.sx !== undefined ? [it.sx, it.sy] : toScreen(it.x, it.y, it.e); occ.push(Object.assign([sx - 7, sy - 7, sx + 7, sy + 7], { of: it.id })); }
    for (const [, e] of reserved) { if (e && !e.nodeType) { occ.push([e.left - 6, e.top - 6, e.right + 6, e.bottom + 6]); continue; } if (!e || e.hidden || (e.id === 'caption' && !e.classList.contains('on'))) continue; let b = e.getBoundingClientRect(); if (e.matches('#legend, #errata')) b = { left: e.offsetLeft, top: e.offsetTop, right: e.offsetLeft + b.width, bottom: e.offsetTop + b.height, width: b.width, height: b.height }; /* a leaf still coming in has its place already */ else if (getComputedStyle(e).opacity === '0') continue; if (b.width && b.height) occ.push([b.left - 6, b.top - 6, b.right + 6, b.bottom + 6]); }
    for (const it of list) if (((it.kind === 'summit' && it.peak) || it.isSummit) && it.alpha > 0.2) { const [sx, sy] = toScreen(it.x, it.y, it.e); occ.push([sx - 8, sy - 8, sx + 8, sy + 8]); }
    const had = stood || shown;
    const under = moving ? null : S.nameUnder;   // the name under the pointer stays where it is: you are about to press it
    const rank = (it) => (it.id === under && had.has(it.id) ? Infinity : it.pri * (had.has(it.id) ? 1.25 : 1));
    const sorted = list.filter((it) => it.alpha > 0.04).sort((a, b) => (rank(a) === rank(b) ? 0 : rank(b) - rank(a)));
    const accepted = new Map();
    const ink = (rec, light, best, halo) => {
      if (rec.light !== light || rec.halo !== halo) { rec.el.classList.toggle('light', light); rec.el.classList.toggle('ink', !light); rec.el.classList.toggle('halo', halo); rec.light = light; rec.halo = halo; }
      rec.ratio = best; stats.n++; if (halo) stats.haloed++; else stats.minRatio = Math.min(stats.minRatio, best);
    };
    stats.n = 0; stats.minRatio = 99; stats.haloed = 0;
    const nowMs = performance.now();
    const cap = S.mode === 'ground' ? 80 : 40;
    for (const it of sorted) {
      if (accepted.size >= cap) break;
      const [sx, sy] = it.sx !== undefined ? [it.sx, it.sy] : toScreen(it.x, it.y, it.e);
      if (sx < X0 - 20 || sy < Y0 - 20 || sx > X1 + 20 || sy > Y1 + 20) continue;
      let rec = shown.get(it.id);
      const key = it.html.join('|') + '|' + (it.countHtml || '');
      if (rec && rec.key !== key) { release(rec.el, true, it.id); shown.delete(it.id); rec = null; }
      if (!rec && made >= maxNew) continue;
      if (!rec) made++;
      const e = rec ? rec.el : el(it);
      const m = size(it, e);
      const cands = placements(it, m);
      const before = stood ? stood.get(it.id) : rec && rec.place;
      const prevPlace = before && it.kind !== 'port' && it.sub !== 'sea' ? before : null;
      const prevTag = prevPlace ? prevPlace[2] : undefined;
      const rots = it.sub === 'sea' && it.rot ? [it.rot, 0] : [it.rot || 0];
      let ok = null;
      const padX = it.kind === 'aname' && (it.sub === 'range' || it.sub === 'ink') ? 8 : 3;
      const padY = it.kind === 'aname' && (it.sub === 'range' || it.sub === 'ink') ? 6 : 2;
      const checkLines = it.kind !== 'record' && it.kind !== 'pass' && it.kind !== 'port';
      const recentSwitch = rec && rec.switchedAt && (nowMs - rec.switchedAt < 700);
      const briefCross = moving && (!rec || !rec.crossSince || (nowMs - rec.crossSince < 350));
      for (const tryRot of rots) {
        for (let ci = 0; ci < cands.length; ci++) {
          const [dx, dy, tag] = cands[ci];
          let r = it.kind === 'massif' ? massifRect(sx, sy, dx, dy, m) : box(sx, sy, dx, dy, m.w, m.h, tryRot);
          r = [r[0] - padX, r[1] - padY, r[2] + padX, r[3] + padY];
          if (r[0] < X0 || r[1] < Y0 || r[2] > X1 || r[3] > Y1) continue;
          if (it.valid && !it.valid(sx, sy, dx, dy, m.w, m.h, tryRot)) continue;
          if (hit(r, it.id)) continue;
          // test route/expedition overlap with a 6 px clearance around the letters (covers road bone casing too)
          const rLine = it.kind === 'massif'
            ? [sx + dx - 6, sy + dy - 5, sx + dx + Math.max(m.nw, m.sw) + 6, sy + dy + m.nh + m.shh + 5]
            : [r[0] - 6, r[1] - 5, r[2] + 6, r[3] + 5];
          const hits = checkLines ? lineHits(rLine) : 0;
          // A continent/region name never sits across a river/route: move aside to a clear candidate, or stay away.
          const strictClear = checkLines && !it.focus && it.id !== under && (it.kind === 'massif' || it.kind === 'area');
          if (strictClear && hits > 0) continue;
          let pen = (hits > 0 ? 72 + Math.min(hits, 4) * 6 : 0) + ci * 0.35;
          const g = it.kind === 'port' ? null : groundUnder(r, probe), j = g ? judge(g) : null;
          if (j && j[1] < 4.5) pen += 2 + (4.5 - j[1]);
          if (tryRot !== (it.rot || 0)) pen += 0.5;
          const isPrev = prevPlace && ((tag !== undefined && tag === prevTag) || (tag === undefined && Math.abs(dx - prevPlace[0]) < 1.5 && Math.abs(dy - prevPlace[1]) < 1.5));
          if (isPrev) {
            pen -= 24;
            if (recentSwitch || briefCross || it.id === under) pen -= 90;
          }
          if (!ok || pen < ok[4]) ok = [dx, dy, r, tag, pen, g, j, tryRot, hits, isPrev];
          if (hits === 0 && isPrev && (!j || j[1] >= 4.5)) break;
        }
        if (ok && ok[8] === 0 && ok[9]) break;
      }
      if (!ok) { if (!rec) release(e, true, it.id); continue; }
      occ.push(ok[2]);
      if (!rec) { rec = { el: e }; shown.set(it.id, rec); }
      const changedSide = rec.place && !ok[9];
      if (changedSide) { rec.switchedAt = nowMs; rec.crossSince = 0; }
      else { rec.crossSince = ok[8] > 0 ? (rec.crossSince || nowMs) : 0; }
      rec.item = it; rec.place = [ok[0], ok[1], ok[3]]; rec.key = key; rec.rot = ok[7] || 0; rec.m = m; rec.hits = ok[8];
      if (it.kind === 'massif') {
        const tg = ok[3] || '';
        e.classList.toggle('below', tg.startsWith('b') && !tg.startsWith('br') && !tg.startsWith('bl'));
        e.classList.toggle('side-r', tg === 'r' || tg === 'r2' || tg === 'r3' || tg.startsWith('tr') || tg.startsWith('br'));
        e.classList.toggle('side-l', tg === 'l' || tg === 'l2' || tg === 'l3' || tg.startsWith('tl') || tg.startsWith('bl'));
      }
      // ink or light, measured against the ground under the label
      if (ok[6]) {
        let [light, best] = ok[6], halo = best < 4.5;
        if (S.portolanInk) {
          // Portolan: always dark iron-gall ink (#1a110a); apply a thin opaque parchment knockout
          // whenever bare ground contrast would dip below 5.5:1 (guarantees >= 4.5:1 everywhere).
          const cDirect = (ok[5][0] + 0.05) / (0.00655 + 0.05);
          light = false;
          halo = cDirect < 5.5;
          best = halo ? (0.775 + 0.05) / (0.00655 + 0.05) : cDirect;
        }
        rec.g = ok[5]; rec.leans = light; rec.edged = halo && !S.portolanInk;
        if (!S.oneInk && !rec.edged) ink(rec, light, best, halo);
      }
      accepted.set(it.id, rec);
    }
    // on a picture an agent composed all names are light or all are dark, whichever most of them can be read in; the others get a halo.
    // Elsewhere only those that need one anyway go with the rest, or a dark name in a light edge stands among light ones like a label stuck on
    const measured = [...accepted.values()].filter((rec) => rec.g), rest = S.oneInk ? measured : measured.filter((rec) => rec.edged);
    if (rest.length) {
      const plain = S.oneInk ? [] : measured.filter((rec) => !rec.edged), by = plain.length ? plain : measured;
      const light = 2 * by.filter((rec) => rec.leans).length >= by.length;
      for (const rec of rest) { const best = light ? (L_LIGHT + 0.05) / (rec.g[1] + 0.05) : (rec.g[0] + 0.05) / (L_INK + 0.05); ink(rec, light, best, best < 4.5); }
    }
    if (moving || modeChanged) { for (const [id, el0] of [...exiting]) { exiting.delete(id); release(el0, true); } }
    for (const [id, rec] of shown) if (!accepted.has(id)) { release(rec.el, moving || modeChanged, id); shown.delete(id); }
    for (const [, rec] of accepted) {
      const op = String(Math.min(1, rec.item.alpha));
      if (rec.op !== op) { rec.el.style.opacity = op; rec.op = op; }
    }
    lastAccepted = [...accepted.keys()];
    if (made < maxNew) stood = null;
  }
  function massifRect(sx, sy, dx, dy, m) {
    const w = Math.max(m.nw, m.sw);
    return [sx + dx - 2, sy + dy - 1, sx + dx + w + 2, sy + dy + m.nh + m.shh + 1];
  }
  /** still: nothing moves, so a name stands on whole pixels, where its letters are sharp. */
  function position(toScreen, still = false) {
    const fine = window.devicePixelRatio || 1, px = (v) => (still ? Math.round(v * fine) / fine : v).toFixed(2);
    for (const [, rec] of shown) {
      const it = rec.item; const [sx, sy] = it.sx !== undefined ? [it.sx, it.sy] : toScreen(it.x, it.y, it.e);
      const rot = rec.rot ?? it.rot ?? 0;
      rec.sx = sx; rec.sy = sy;
      const tr = rot ? `translate3d(${sx.toFixed(1)}px, ${sy.toFixed(1)}px, 0) rotate(${rot.toFixed(3)}rad) translate(${rec.place[0].toFixed(1)}px, ${rec.place[1].toFixed(1)}px)`
        : `translate3d(${px(sx + rec.place[0])}px, ${px(sy + rec.place[1])}px, 0)`;
      if (rec.tr !== tr) { rec.el.style.transform = tr; rec.tr = tr; }
    }
  }
  // tight glyph boxes in CSS px for engraved route knockouts (breaks routes cleanly under letters where no side is clear)
  const maskBuf = new Float32Array(48 * 4);
  function knockoutBoxes() {
    let n = 0;
    // prioritize labels that actually had route hits, then remaining visible text labels so turning never exposes a crossing
    for (let pass = 0; pass < 2 && n < 48; pass++) {
      for (const [, rec] of shown) {
        if (n >= 48) break;
        const it = rec.item, m = rec.m;
        if (!it || !m || it.kind === 'pass' || it.kind === 'port') continue;
        if (pass === 0 ? !(rec.hits > 0) : (rec.hits > 0)) continue;
        const sx = rec.sx, sy = rec.sy;
        if (sx === undefined || sx < -500 || sy < -500) continue;
        const dx = rec.place[0], dy = rec.place[1], rot = rec.rot ?? it.rot ?? 0;
        let x0, y0, x1, y1;
        if (it.kind === 'massif') {
          const w = Math.max(m.nw, m.sw), h = m.nh + m.shh;
          x0 = sx + dx - 3; y0 = sy + dy - 1.5; x1 = sx + dx + w + 3; y1 = sy + dy + h + 1.5;
        } else {
          const b = box(sx, sy, dx, dy, m.w, m.h, rot);
          x0 = b[0] - 3; y0 = b[1] - 1.5; x1 = b[2] + 3; y1 = b[3] + 1.5;
        }
        const o = n * 4;
        maskBuf[o] = x0; maskBuf[o + 1] = y0; maskBuf[o + 2] = x1; maskBuf[o + 3] = y1;
        n++;
      }
    }
    return { arr: maskBuf, n };
  }
  return {
    place, position, knockoutBoxes, count: () => shown.size, stats, shown,
    reserve(name, e) { if (e) reserved.set(name, e); else reserved.delete(name); },
    shownIds: () => lastAccepted,
    /** The name under a point of the window, and what it names: the letters, with a little room about them. */
    at(x, y) {
      for (const id of lastAccepted) {
        const rec = shown.get(id), it = rec?.item, m = rec?.m;
        if (!m || rec.sx === undefined || (it.node === undefined && it.c === undefined) || it.alpha < 0.5) continue;
        const [dx, dy] = rec.place, c = Math.cos(-rec.rot), s = Math.sin(-rec.rot), px = (x - rec.sx) * c - (y - rec.sy) * s - dx, py = (x - rec.sx) * s + (y - rec.sy) * c - dy;
        if (px >= -3 && py >= -4 && px <= (m.nw || m.w) + 3 && py <= (m.nh || m.h) + 4) return it;
      }
      return null;
    },
    /** Where the names stand, to give back later: they then return to exactly these places if they can. */
    places: () => new Map([...shown].map(([id, rec]) => [id, rec.place])),
    putBack: (places) => { stood = places; },
  };
}
