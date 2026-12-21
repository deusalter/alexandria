// labels.js — the lettering of the sheet: one occupancy grid for names, spot heights, passes, records, ports and the margin.
// Every label reads the ground beneath it (a small read-back of the land) and takes ink or light, whichever stands
// further from that ground; if neither reaches 4.5:1 everywhere under it, it is given a halo of the other.
const LUM = (r, g, b) => { const f = (c) => { c /= 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
const L_INK = LUM(30, 20, 14), L_LIGHT = LUM(250, 244, 230);
const ratio = (a, b) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);

export function createLabels(host, S) {
  const shown = new Map();   // id -> { el, item, place: [dx, dy], w, h }
  const reserved = new Map(); // name -> element
  const measure = new Map();
  const pool = [];
  // an element goes back to the pool once, after its fade, unless it has been taken up again meanwhile
  const release = (e, now) => { e.style.opacity = '0'; const g = (e._gen = (e._gen || 0) + 1); const put = () => { if (e._gen === g && !pool.includes(e)) pool.push(e); }; if (now) put(); else setTimeout(put, 400); };
  let lastAccepted = [];
  const stats = { n: 0, minRatio: 99, haloed: 0 };

  function el(item) {
    const e = pool.pop() || document.createElement('div'); e._gen = (e._gen || 0) + 1;
    e.className = 'lb ' + item.kind + (item.prov !== undefined ? ' p' + item.prov : '') + (item.real === 0 ? ' gen' : '') + (item.focus ? ' focus' : '');
    if (item.kind === 'massif') e.innerHTML = `<div class="nm" style="font-size:${item.fs}px">${item.html[0]}</div><div class="sh">${item.html[1]}</div>`;
    else if (item.kind === 'summit') e.innerHTML = `<span class="nm">${item.html[0]}</span><span class="sh">${item.html[1]}</span>`;
    else if (item.kind === 'pass') e.innerHTML = `<span class="ps">)(</span><span class="sh">${item.html[0]}</span>`;
    else if (item.kind === 'port') e.innerHTML = `<span class="ar"></span><span class="nm">${item.html[0]}</span><span class="sh">${item.html[1]}</span>`;
    else if (item.kind === 'record') e.innerHTML = `<div class="nm">${item.html[0]}</div>` + (item.html[1] ? `<div class="sn">${item.html[1]}</div>` : '');
    else e.innerHTML = `<span class="nm">${item.html[0]}</span>`;
    if (item.kind === 'port') e.dataset.side = item.side;
    e.style.opacity = '0';
    if (!e.parentNode) host.appendChild(e);
    return e;
  }
  function size(item, e) {
    const key = item.id + '|' + item.html.join('|') + '|' + (item.fs || '') + (item.focus ? 'f' : '');
    let m = measure.get(key);
    if (!m) {
      e.style.transform = 'none';
      if (item.kind === 'massif') { const nm = e.firstChild, sh = e.lastChild; m = { w: e.offsetWidth, h: e.offsetHeight, nw: nm.offsetWidth, nh: nm.offsetHeight, sw: sh.offsetWidth, shh: sh.offsetHeight }; }
      else m = { w: e.offsetWidth, h: e.offsetHeight };
      measure.set(key, m);
    }
    return m;
  }
  // candidate placements relative to the anchor; returns [dx, dy] of the element's top-left (before any rotation)
  function placements(item, m) {
    const gap = 8;
    switch (item.kind) {
      case 'massif': return [[-m.nw / 2, -m.nh - 7, 'a'], [-m.nw / 2, 10, 'b'], [13, -m.nh / 2 - 2, 'r'], [-m.nw - 13, -m.nh / 2 - 2, 'l']];
      case 'summit': return [[gap, -m.h / 2], [-m.w - gap, -m.h / 2], [-m.w / 2, -m.h - 7], [-m.w / 2, 8]];
      case 'record': { const r = item.focus ? 13 : 9; if (item.rot) return [[r, -9], [-m.w - r, -9], [r, -m.h + 9], [-m.w - r, -m.h + 9]]; return [[r, -m.h / 2], [-m.w - r, -m.h / 2], [-m.w / 2, -m.h - r + 2], [-m.w / 2, r - 2]]; }
      case 'pass': return [[-m.w / 2, -m.h / 2]];
      case 'area': return [[-m.w / 2, -m.h / 2], [-m.w / 2, -m.h * 2.2], [-m.w / 2, m.h * 1.2], [-m.w / 2, -m.h * 4]];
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

  function place(list, toScreen, linePts = [], probe = null) {
    const X0 = S.vl + 3, Y0 = S.vt + 3, X1 = S.vr - 3, Y1 = S.vb - 3;
    const occ = [];
    const CELL = 24, gw = Math.ceil(S.W / CELL) + 2, lg = new Map();
    for (let k = 0; k < linePts.length; k += 2) { const key = Math.floor(linePts[k] / CELL) + 1 + gw * (Math.floor(linePts[k + 1] / CELL) + 1); let a = lg.get(key); if (!a) lg.set(key, (a = [])); a.push(linePts[k], linePts[k + 1]); }
    const lineHits = (r) => { let n = 0; for (let cy = Math.floor(r[1] / CELL) + 1; cy <= Math.floor(r[3] / CELL) + 1; cy++) for (let cx = Math.floor(r[0] / CELL) + 1; cx <= Math.floor(r[2] / CELL) + 1; cx++) { const a = lg.get(cx + gw * cy); if (!a) continue; for (let q = 0; q < a.length; q += 2) if (a[q] > r[0] && a[q] < r[2] && a[q + 1] > r[1] && a[q + 1] < r[3]) n++; } return n; };
    const hit = (r) => { for (const o of occ) if (r[0] < o[2] && r[2] > o[0] && r[1] < o[3] && r[3] > o[1]) return true; return false; };
    for (const [, e] of reserved) { if (!e || e.hidden) continue; const b = e.getBoundingClientRect(); if (b.width && b.height && getComputedStyle(e).opacity !== '0') occ.push([b.left - 6, b.top - 6, b.right + 6, b.bottom + 6]); }
    for (const it of list) if (it.kind === 'summit' && it.peak && it.alpha > 0.2) { const [sx, sy] = toScreen(it.x, it.y, it.e); occ.push([sx - 6, sy - 6, sx + 6, sy + 6]); }
    const sorted = list.filter((it) => it.alpha > 0.04).sort((a, b) => (b.pri * (shown.has(b.id) ? 1.25 : 1)) - (a.pri * (shown.has(a.id) ? 1.25 : 1)));
    const accepted = new Map();
    stats.n = 0; stats.minRatio = 99; stats.haloed = 0;
    for (const it of sorted) {
      if (accepted.size >= 150) break;
      const [sx, sy] = it.sx !== undefined ? [it.sx, it.sy] : toScreen(it.x, it.y, it.e);
      if (sx < X0 - 20 || sy < Y0 - 20 || sx > X1 + 20 || sy > Y1 + 20) continue;
      let rec = shown.get(it.id);
      if (rec && rec.key !== it.html.join('|')) { release(rec.el); shown.delete(it.id); rec = null; }
      const e = rec ? rec.el : el(it);
      const m = size(it, e);
      const cands = placements(it, m);
      if (rec && rec.place && it.kind !== 'port') cands.unshift(rec.place);
      let ok = null;
      for (const [dx, dy, tag] of cands) {
        let r = it.kind === 'massif' ? massifRect(sx, sy, dx, dy, m) : box(sx, sy, dx, dy, m.w, m.h, it.rot || 0);
        r = [r[0] - 3, r[1] - 2, r[2] + 3, r[3] + 2];
        if (r[0] < X0 || r[1] < Y0 || r[2] > X1 || r[3] > Y1) continue;
        if (hit(r)) continue;
        let pen = it.kind === 'record' || it.kind === 'pass' || it.kind === 'port' ? 0 : lineHits(r);
        // a place where neither ink nor light reaches 4.5:1 is worse than one that crosses a road
        const g = it.kind === 'port' ? null : groundUnder(r, probe), j = g ? judge(g) : null;
        if (j && j[1] < 4.5) pen += 3 + (4.5 - j[1]);
        if (!ok || pen < ok[4]) ok = [dx, dy, r, tag, pen, g, j];
        if (pen === 0) break;
      }
      if (!ok) { if (!rec) release(e, true); continue; }
      occ.push(ok[2]);
      if (!rec) { rec = { el: e }; shown.set(it.id, rec); }
      rec.item = it; rec.place = [ok[0], ok[1], ok[3]]; rec.key = it.html.join('|');
      if (it.kind === 'massif') { e.classList.toggle('below', ok[3] === 'b'); e.classList.toggle('side-r', ok[3] === 'r'); e.classList.toggle('side-l', ok[3] === 'l'); }
      // ink or light, measured against the ground under the label
      if (ok[6]) {
        const [light, best] = ok[6], halo = best < 4.5;
        if (rec.light !== light || rec.halo !== halo) { e.classList.toggle('light', light); e.classList.toggle('ink', !light); e.classList.toggle('halo', halo); rec.light = light; rec.halo = halo; }
        rec.g = ok[5]; rec.ratio = best;
        stats.n++; if (halo) stats.haloed++; else stats.minRatio = Math.min(stats.minRatio, best);
      }
      accepted.set(it.id, rec);
    }
    for (const [id, rec] of shown) if (!accepted.has(id)) { release(rec.el); shown.delete(id); }
    for (const [, rec] of accepted) rec.el.style.opacity = String(Math.min(1, rec.item.alpha));
    lastAccepted = [...accepted.keys()];
  }
  function massifRect(sx, sy, dx, dy, m) {
    if (dx > 0) return [sx + 8, sy + dy - 1, sx + dx + Math.max(m.nw, m.sw) + 2, sy + dy + m.nh + m.shh + 1];
    if (dx < -m.nw / 2 - 4) return [sx + dx - Math.max(0, m.sw - m.nw) - 2, sy + dy - 1, sx - 8, sy + dy + m.nh + m.shh + 1];
    const x0 = Math.min(sx - m.nw / 2, sx - 8) - 2, x1 = Math.max(sx + m.nw / 2, sx + 13 + m.sw) + 2;
    return dy < 0 ? [x0, sy + dy - 1, x1, sy + 10] : [x0, sy - 10, x1, sy + dy + m.nh + 1];
  }
  function position(toScreen) {
    for (const [, rec] of shown) {
      const it = rec.item; const [sx, sy] = it.sx !== undefined ? [it.sx, it.sy] : toScreen(it.x, it.y, it.e);
      const rot = it.rot || 0;
      rec.el.style.transform = rot ? `translate3d(${sx.toFixed(1)}px, ${sy.toFixed(1)}px, 0) rotate(${rot.toFixed(3)}rad) translate(${rec.place[0].toFixed(1)}px, ${rec.place[1].toFixed(1)}px)`
        : `translate3d(${(sx + rec.place[0]).toFixed(1)}px, ${(sy + rec.place[1]).toFixed(1)}px, 0)`;
    }
  }
  return {
    place, position, count: () => shown.size, stats, shown,
    reserve(name, e) { if (e) reserved.set(name, e); else reserved.delete(name); },
    shownIds: () => lastAccepted,
  };
}
