/* Zwischenraum — the contact sheet. Space pulls back from whatever plate is up to a photographer's contact
   sheet of the whole atlas: every plate a small frame, her chinagraph on the ones she has decided about.
   It is the map of the application. Click a frame (or arrow + Enter) to go there. */
(function () {
  'use strict';
  const Z = window.Z, A = Z.A, h = Z.h, esc = Z.esc;
  let el = null, open = false, focus = 0;

  /* small drawn interiors for the lettered plates */
  function boxes(list, bg) { const d = h('.img', { style: { background: bg || '#111110' } }); list.forEach(([x, y, w, hh, c]) => d.append(h('i', { style: { position: 'absolute', left: x + '%', top: y + '%', width: w + '%', height: hh + '%', background: c } }))); return d; }
  function imgA() { const r = Z.rng(5), l = []; for (let by = 0; by < 3; by++) for (let bx = 0; bx < 5; bx++) { const x0 = 4 + bx * 19, y0 = 8 + by * 30; l.push([x0, y0, 16, 24, '#1d1c1a']); for (let k = 0; k < 14; k++) l.push([x0 + 1 + r() * 13, y0 + 2 + r() * 19, 1.6 + r() * 1.8, 1.8 + r() * 2, r() < 0.12 ? '#0a0a0a' : r() < 0.45 ? '#cbbf98' : '#bdb8aa']); } return boxes(l, '#070707'); }
  function imgB() { const d = h('.img'); const run = Z.shelf.runs[0].works.slice(0, 9); const sp = Z.plates.spines(run, { k: 0.38, pad: 4, top: 8, shelf: 4, grain: 0.1 }); sp.canvas.style.cssText = 'position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);height:96px;width:auto'; d.append(sp.canvas); return d; }
  function imgC() { const l = []; const r = Z.rng(9); for (let y = 0; y < 8; y++) { l.push([5, 6 + y * 11.5, 90, 8, '#030303']); for (let k = 0; k < 7; k++) if (r() < 0.75) l.push([7 + r() * 84, 7.5 + y * 11.5, 4, 5, r() < 0.2 ? '#a9adaa' : '#d9d4c4']); } return boxes(l, '#121211'); }
  function imgN() { const l = []; const r = Z.rng(3); for (let k = 0; k < 9; k++) { const c = r(); l.push([10 + k * 9.5, 8 + (1 - c) * 60, 13, 14, `rgba(9,10,11,${0.25 + c * 0.75})`]); } l.push([4, 8, 3, 76, 'linear-gradient(#08090a, rgba(8,9,10,.2))']); return boxes(l, 'radial-gradient(#f2f2ee, #cfd0cc)'); }
  function imgT(ms) { const l = [[22, 6, 52, 94, ms ? '#e4d8b8' : '#d5ccb8']]; if (!ms) l.push([25, 9, 46, 91, '#ebe5d6']); for (let k = 0; k < 13; k++) l.push([30, 26 + k * 5.4, 26 + ((k * 7) % 5) * 1.6, 1.4, '#4b4740']); l.push([30, 14, 24, 4, '#1e1c19']); l.push([80, 30, 16, 22, '#000']); if (!ms) l.push([62, 40, 9, 1, '#56554f']); return boxes(l, '#0e0e0d'); }

  function frame(code, title, hash, img, cls, sub) {
    const f = h('a.fr' + (cls ? '.' + cls : ''), { href: '#' + hash, title }, img, h('.cap', h('b', code), h('span', sub || title)));
    f.addEventListener('click', (ev) => { ev.preventDefault(); close(); Z.go(hash); });
    return f;
  }
  function build() {
    el = Z.$('#contact'); el.innerHTML = '';
    const r = Z.state.route || Z.parse(location.hash), cur = r.name;
    const paper = h('.paper');
    paper.append(h('header', h('h2', 'Contact sheet'), h('span.typed', `the atlas, ${Z.rdate(A.meta.today)} · ${A.discoveries.length + 6} plates · red is hers: ringed kept, ? contested, struck dismissed; a blank frame is undeveloped`)));
    const row1 = h('.row', h('span.edge', 'ALEXANDRIA · PROLEGOMENA · A B C N · T'));
    row1.append(
      frame('A', 'Tafel A · the atlas entire', 'graph', imgA(), cur === 'graph' ? 'cur' : '', 'the atlas entire'),
      frame('B', 'Tafel B · the library', 'library', imgB(), cur === 'library' ? 'cur' : '', 'Bibliothek'),
      frame('C', 'Tafel C · her memory', 'human-memory', imgC(), cur === 'human-memory' ? 'cur' : '', 'Mnemosyne'),
      frame('N', 'N · the negative file', 'agent-memory', imgN(), cur === 'agent-memory' ? 'cur' : '', 'the negative file'),
      frame('T¹', 'Tisch · the book', 'reader', imgT(false), cur === 'reader' || cur === 'summon' ? 'cur' : '', 'Moby-Dick 42'),
      frame('T²', 'Tisch · the manuscript', 'studio', imgT(true), cur === 'studio' ? 'cur' : '', 'The Unlit Coast 7'));
    paper.append(row1);
    const ds = A.discoveries; let row = null;
    ds.forEach((d, i) => {
      if (i % 8 === 0) { row = h('.row', h('span.edge', `TAFELN ${i + 1}–${Math.min(ds.length, i + 8)} · PINNED BY THE AGENTS · RE-PINNED BY I.V.`)); paper.append(row); }
      const T = Z.tafel(d), img = h('.img'); img.append(Z.stateThumb(T, T.cur, 150));
      const n = parseInt(d.id.slice(2), 10);
      const f = frame(String(n), `Tafel ${n} · ${d.title} · ${d.status}`, 'discovery/' + d.id, img, 's-' + d.status + (cur === 'discovery' && (r.arg || 'd-01') === d.id ? '.cur' : ''), d.status === 'new' ? 'undeveloped' : d.title);
      Z.$('.cap', f).insertAdjacentHTML('beforeend', `<span class="notch-sign" style="--cloth-under:#070707">${Z.notch(d.agent, 9)}</span>`);
      row.append(f);
    });
    el.append(paper);
  }
  function close(instant) { if (!el || !open) return; open = false; el.classList.remove('on'); if (instant) el.hidden = true; else setTimeout(() => { if (!open) el.hidden = true; }, 260); }
  Z.closeContact = close;
  Z.toggleContact = () => {
    if (open) return close();
    build(); open = true; el.hidden = false; requestAnimationFrame(() => el.classList.add('on'));
    const frs = Z.$$('.fr', el); focus = Math.max(0, frs.findIndex((f) => f.classList.contains('cur'))); frs[focus] && frs[focus].focus({ preventScroll: true });
    Z.setRebate('Contact sheet · every plate in the atlas · click a frame · <b>Space</b> returns');
  };
  window.addEventListener('keydown', (ev) => {
    if (!open) return;
    const frs = Z.$$('.fr', el); let done = true;
    if (ev.key === 'Escape' || ev.key === ' ' || ev.key === ';') { close(); Z.rebate(); const c = Z.current(); if (c && c.inst && c.inst.table) Z.setRebate(c.inst.table.where); }
    else if (ev.key === 'ArrowRight' || ev.key === 'ArrowLeft' || ev.key === 'ArrowDown' || ev.key === 'ArrowUp') { const d = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: 8, ArrowUp: -8 }[ev.key]; focus = Z.clamp(focus + d, 0, frs.length - 1); frs[focus].focus(); }
    else if (ev.key === 'Enter') { frs[focus] && frs[focus].click(); }
    else done = false;
    if (done) { ev.preventDefault(); ev.stopPropagation(); }
  }, true);
})();
