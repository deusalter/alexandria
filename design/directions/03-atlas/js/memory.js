/* Zwischenraum — Tafel C, her own memory. A contact sheet: one strip a year, one frame an entry, placed by the
   day it was written. The gaps are the months she wrote nothing. Positive throughout: this is paper, and hers. */
(function () {
  'use strict';
  const Z = window.Z, A = Z.A, h = Z.h, esc = Z.esc;
  const M = A.memories.slice().sort((a, b) => a.date.localeCompare(b.date));
  const Y0 = 2011, Y1 = 2026, MONTHS = 'JFMAMJJASOND';
  const doy = (d) => Math.round((Date.parse(d) - Date.parse(d.slice(0, 4) + '-01-01')) / 864e5);
  const KIND = { journal: 'page', 'reading-log': 'page book', list: 'page list', letter: 'page head', email: 'page head', fragment: 'page frag', 'voice-note': 'wave', dream: 'dream', photo: 'photo', postcard: 'card', 'letter-received': 'page recv', 'email-received': 'page recv head', messages: 'talk', conversation: 'talk' };
  const PHOTO = { 'h-2013-09-14': ['sea', { seed: 14, hut: true, horizon: 0.62 }], 'h-2019-08-31': ['sea', { seed: 31, reef: true, still: true, horizon: 0.55 }], 'h-2023-09-09': ['register', { seed: 9 }] };
  const motifName = (id) => (A.get(id) || { name: id }).name;

  Z.views.memory = (view, r) => {
    let sel = A.get(r.arg) && A.typeOf(r.arg) === 'memory' ? r.arg : 'h-2019-03-17', motif = r.q.motif || null;
    const root = h('.mem'), wrap = h('.boardwrap'), board = h('.board.cloth-bg'), nb = h('.notebook.wide'), foot = h('.states.memfoot');
    wrap.append(board, h('.batten.t'), h('.batten.b')); root.append(wrap, foot, nb); view.append(root);
    const frames = {};

    function build() {
      board.innerHTML = ''; const bw = board.clientWidth, bh = board.clientHeight;
      const x0 = 64, x1 = bw - 22, top = 34, pitch = (bh - top - 14) / (Y1 - Y0 + 1), sh = Math.min(40, pitch - 7), fw = Math.round(sh * 0.96), fh = Math.round(sh * 0.62), ppd = (x1 - x0 - fw - 8) / 366;
      const head = h('.months'); for (let m = 0; m < 12; m++) head.append(h('span.furn', { style: { left: (x0 + 4 + ppd * (m * 30.5)) + 'px' } }, MONTHS[m])); board.append(head);
      for (let y = Y0; y <= Y1; y++) {
        const yy = top + (y - Y0) * pitch, strip = h('.strip', { style: { left: x0 + 'px', top: yy + 'px', width: (x1 - x0) + 'px', height: sh + 'px' } });
        board.append(h('span.typed.yr', { style: { top: (yy + sh / 2 - 7) + 'px' } }, String(y)), strip);
        let px = -99, n = 0;
        M.filter((m) => m.date.startsWith(String(y))).forEach((m) => {
          const x = Math.max(4 + doy(m.date) * ppd, px + fw + 3); px = x; n++;
          const f = h('a.cf.' + KIND[m.kind].split(' ').join('.') + (m.voice === 'correspondent' ? '.recv' : ''), { data: { id: m.id }, title: `${Z.rdate(m.date)} · ${m.title}`, style: { left: x + 'px', top: ((sh - fh) / 2) + 'px', width: fw + 'px', height: fh + 'px' } });
          if (m.kind === 'photo') { const c = Z.plates.get(PHOTO[m.id][0], PHOTO[m.id][1], fw, fh); c.style.width = '100%'; c.style.height = '100%'; f.append(c); }
          else if (m.turns) { m.turns.slice(0, 5).forEach((t) => f.append(h('i.' + (Z.AGENTS[t.who] ? 'neg' : t.who === 'ines' ? 'pos' : 'oth')))); }
          f.append(h('b', String(n)));
          strip.append(f); frames[m.id] = f;
        });
        if (y === Y1) { const tx = 4 + doy(A.meta.today) * ppd + fw + 12; if (tx < x1 - x0 - 44) strip.append(h('span.today.furn', { style: { left: tx + 'px' } }, 'today')); }
      }
      mark();
    }
    const has = (m) => !motif || m.motifs.includes(motif);
    function mark() {
      Z.$$('.revenant', board).forEach((e) => e.remove());
      M.forEach((m) => { const f = frames[m.id]; if (!f) return; f.classList.toggle('sel', m.id === sel); f.classList.toggle('dim', !has(m)); });
      if (motif) { const g = longestGap(); if (g) { const f = frames[g.b.id], s = f.parentElement; s.append(h('span.revenant.chalk', { style: { left: (f.offsetLeft + f.offsetWidth + 7) + 'px' } }, `back after ${g.label}`)); } }
    }
    function longestGap() {
      const ms = M.filter(has); let best = null;
      for (let i = 1; i < ms.length; i++) { const d = (Date.parse(ms[i].date) - Date.parse(ms[i - 1].date)) / 864e5; if (!best || d > best.d) best = { d, a: ms[i - 1], b: ms[i] }; }
      if (!best || best.d < 200) return null;
      best.label = best.d > 600 ? `${Math.round(best.d / 365 * 10) / 10} years` : `${Math.round(best.d / 30.4)} months`; return best;
    }

    function select(id, quiet) {
      sel = id; mark(); drawLeaf(); drawFoot(); const m = A.get(id);
      if (!quiet) history.replaceState(null, '', '#human-memory/' + id + (motif ? '?motif=' + motif : ''));
      Z.setRebate(`Tafel <b>C</b> · her memory · frame <b>${M.indexOf(m) + 1}</b>/${M.length} · ${Z.rdate(m.date)} · ${esc(m.title)}`);
    }
    function drawLeaf() {
      const m = A.get(sel), L = Z.leafOf(sel), corr = m.voice === 'correspondent';
      nb.innerHTML = '';
      nb.append(h('.tnum.tletter', h('span.furn', 'Tafel'), h('span.num', 'C'), h('span.furn.sub', { html: `her own memory<br>${M.length} frames · ${Y0}–${Y1}<br>one strip a year; the gaps are silence` })));
      const leaf = h('article.mleaf.print.' + (corr ? 'letter.corr' : 'bare.ines') + '.k-' + m.kind);
      leaf.innerHTML = `<div class="pinhead"></div><header><span class="typed">${L.over.map(esc).join(' · ')}</span>${L.chap ? `<span class="typed from">${esc(L.chap)}</span>` : ''}<h2>${esc(m.title)}</h2></header><div class="body">${L.body}</div><footer class="typed">${esc(m.source)} · ${m.words} words</footer>`;
      if (m.kind === 'photo') { const c = Z.plates.get(PHOTO[m.id][0], PHOTO[m.id][1], 380, 250); c.classList.add('ph'); Z.$('.body', leaf).prepend(c); }
      nb.append(leaf);
      if (m.motifs.length) { const mo = h('p.typed.motifs'); mo.append('under: '); m.motifs.forEach((id, i) => { const a = h('a' + (id === motif ? '.on' : ''), { data: { m: id } }, motifName(id)); a.addEventListener('click', () => setMotif(id === motif ? null : id)); mo.append(a, i < m.motifs.length - 1 ? ' · ' : ''); }); nb.append(mo); }
      if (m.links && m.links.length) nb.append(h('.nbs', m.links.slice(0, 3).map((id) => { const e = Z.mini(id); e.addEventListener('click', () => { const L2 = Z.leafOf(id); if (L2 && L2.open) Z.go(L2.open); }); return e; })));
      const keys = h('.fkeys'); keys.innerHTML = '<button data-k="-1"><kbd>←</kbd>earlier</button><button data-k="1"><kbd>→</kbd>later</button><button data-k="m"><kbd>M</kbd>follow a motif</button>';
      keys.addEventListener('click', (ev) => { const b = ev.target.closest('button'); if (!b) return; if (b.dataset.k === 'm') cycleMotif(); else step(+b.dataset.k); });
      nb.append(keys); nb.scrollTop = 0;
    }
    function drawFoot() {
      foot.innerHTML = ''; const top = {}; M.forEach((m) => m.motifs.forEach((x) => (top[x] = (top[x] || 0) + 1)));
      const list = Object.entries(top).sort((a, b) => b[1] - a[1]).slice(0, 11).map((e) => e[0]); if (motif && !list.includes(motif)) list.push(motif);
      foot.append(h('.furn.lab', { html: `Nachleben<br><b>${motif ? M.filter(has).length : M.length}</b> frames` }));
      const ml = h('.motiflist.typed'); list.forEach((id) => { const a = h('a' + (id === motif ? '.on' : ''), motifName(id), h('sup', String(top[id]))); a.addEventListener('click', () => setMotif(id === motif ? null : id)); ml.append(a); }); foot.append(ml);
      const g = motif && longestGap();
      foot.append(h('.furn.hint', { html: motif ? (g ? `${esc(motifName(motif))}: dormant from ${Z.rdate(g.a.date)} to ${Z.rdate(g.b.date)}. it returns.` : `${esc(motifName(motif))}: never long away.`) + ' <kbd>Esc</kbd> all frames' : 'a page: journal · grey: a letter received · black bars: an agent answering · choose a motif to see where it sleeps and where it returns' }));
    }
    function setMotif(id) { motif = id; if (motif && !has(A.get(sel))) { const m = M.filter(has); sel = (m.find((x) => x.date >= A.get(sel).date) || m[m.length - 1]).id; } select(sel); }
    function cycleMotif() { const ms = A.get(sel).motifs; if (!ms.length) return; setMotif(ms[(ms.indexOf(motif) + 1) % ms.length]); }
    function step(d) { const ms = M.filter(has), i = ms.findIndex((m) => m.id === sel), n = ms[Z.clamp(i + d, 0, ms.length - 1)]; if (n) select(n.id); }
    function year(d) { const m = A.get(sel), y = +m.date.slice(0, 4) + d, dd = doy(m.date); const c = M.filter((x) => +x.date.slice(0, 4) === y && has(x)); if (!c.length) { if (y >= Y0 && y <= Y1) { sel = sel; const far = M.filter((x) => (d > 0 ? +x.date.slice(0, 4) > y : +x.date.slice(0, 4) < y) && has(x)); if (far.length) select((d > 0 ? far[0] : far[far.length - 1]).id); } return; } select(c.sort((a, b) => Math.abs(doy(a.date) - dd) - Math.abs(doy(b.date) - dd))[0].id); }

    board.addEventListener('click', (ev) => { const f = ev.target.closest('.cf'); if (f) select(f.dataset.id); });
    const keys = (ev) => {
      if (Z.typing(ev) || ev.ctrlKey || ev.metaKey || ev.altKey) return false;
      const k = ev.key;
      if (k === 'ArrowRight') { step(1); return true; } if (k === 'ArrowLeft') { step(-1); return true; }
      if (k === 'ArrowDown') { year(1); return true; } if (k === 'ArrowUp') { year(-1); return true; }
      if (k === 'm') { cycleMotif(); return true; }
      if (k === 'Escape' && motif) { setMotif(null); return true; }
      return false;
    };
    Z.keys.push(keys);
    function lay() {
      const W = view.clientWidth, H = view.clientHeight, nbw = Z.clamp(W * 0.3, 430, 500), left = 34, top = 30, stripH = 92;
      const bw = Math.min(W - nbw - left - 56, (H - top - stripH - 14) * 4 / 3), bh = Math.min(bw * 0.75, H - top - stripH - 14);
      wrap.style.cssText = `left:${left}px;top:${top}px;width:${bw}px;height:${bh}px`;
      foot.style.cssText = `left:${left}px;top:${top + bh + 16}px;width:${bw}px`;
      nb.style.cssText = `left:${left + bw + 40}px;top:${top - 6}px;width:${W - left - bw - 40 - 26}px;height:${H - top}px`;
      build();
    }
    lay(); select(sel, true);
    Z.$$('.strip', board).forEach((e, i) => { e.classList.add('developing'); e.style.animationDelay = (i * 35) + 'ms'; });
    const onR = () => lay(); window.addEventListener('resize', onR);
    return { unmount() { Z.keys = Z.keys.filter((x) => x !== keys); window.removeEventListener('resize', onR); } };
  };
})();
