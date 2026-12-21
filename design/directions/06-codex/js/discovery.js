/* Legenda — discovery.js : Book VI, Of Grafts.
 * A discovery is a graft: three to six passages from different places in the archive, each a scion
 * cut from the specimen of its motif, bound onto one stock. The plate is drawn in graphite outline;
 * a scion is coloured in only when she has examined it, and its caption resolves from the agent's
 * hand into the passage it quotes. When every scion has been read, the thesis resolves.
 * Kept, the graft is named and numbered and bound into Book VI. Contested, her determination slip is
 * pasted across the caption. Dismissed, the colour crumbles off the plate and it is filed under errata.
 */
(function () {
  'use strict';
  const LG = window.LG, A = LG.A, el = LG.el, P = LG.Pencil;
  const NAMES = { claude: 'Claude', codex: 'Codex', antigravity: 'Antigravity' };
  const GROUPS = [['new', 'Undeciphered leaves'], ['kept', 'Bound into the book'], ['contested', 'Under determination'], ['dismissed', 'Errata']];
  const PW = 720, PH = 760;

  LG.state.examined = LG.state.examined || {};

  /* which motif each scion is cut from */
  function scionMotifs(d) {
    const used = new Set();
    return d.nodes.map((n, i) => {
      const it = A.get(n.ref), e = A.entry(n.ref);
      let ms = (it && it.motifs) || [];
      if (!ms.length && e && e.parent) { const w = e.parent.workId ? A.get(e.parent.workId) : e.parent; ms = (w && w.motifs) || []; }
      ms = ms.concat(d.motifs || []).filter((m) => LG.Spec.MAP[m]);
      const pick = ms.find((m) => !used.has(m) && !used.has(LG.Spec.MAP[m][0])) || ms.find((m) => !used.has(m)) || d.motifs[i % d.motifs.length] || 'm-blank';
      used.add(pick); used.add(LG.Spec.MAP[pick] ? LG.Spec.MAP[pick][0] : pick);
      return pick;
    });
  }

  /* geometry of the plate: a stock, its branches, and the scions on them */
  function layout(d) {
    const n = d.nodes.length, cx = PW / 2;
    const fork = [cx, 560], base = [cx, PH - 40];
    const sc = d.nodes.map((nd, i) => {
      const a = Math.PI * (0.86 - (0.72 * i) / Math.max(1, n - 1));
      const rx = 272, ry = n > 4 ? 250 : 230;
      const x = cx + Math.cos(a) * rx, y = 360 - Math.sin(a) * ry + (n > 4 && i % 2 ? 70 : 0);
      return { x, y, s: n > 4 ? 74 : 86, a };
    });
    return { fork, base, sc };
  }

  function drawPlate(d, motifs, seen, opts) {
    opts = opts || {};
    const c = document.createElement('canvas');
    const sh = P.sheet(c, PW, PH);
    const C = P.pig(), L = layout(d), parts = [];
    const dead = opts.dead;
    const F = (color, angle, alpha, gap) => ({ color, angle, gap: gap || 2, w: 1.8, alpha: alpha == null ? 0.6 : alpha });
    // roots: one for each motif of the graft
    const nr = (d.motifs || []).length + 2;
    for (let i = 0; i < nr; i++) {
      const t = i / (nr - 1) - 0.5, ex = L.base[0] + t * 190, ey = L.base[1] + 26 + Math.abs(t) * -20;
      parts.push({ pts: [[L.base[0] + t * 20, L.base[1] - 6], [L.base[0] + t * 90, L.base[1] + 10], [ex, ey]], closed: false, erase: false, line: { w: 1 } });
    }
    parts.push({ pts: [[L.base[0] - 230, L.base[1]], [L.base[0] + 230, L.base[1] + 1]], closed: false, smooth: false, erase: false, line: { w: 1.3 } });
    // the stock: a trunk, its bark hatched, cut flat at the fork where everything is bound on
    const tw = (y) => 18 - ((L.base[1] - y) / (L.base[1] - L.fork[1])) * 6;
    const trunk = [[L.base[0] - tw(L.base[1]) - 4, L.base[1]], [L.fork[0] - tw(L.fork[1]), L.fork[1]], [L.fork[0] + tw(L.fork[1]), L.fork[1]], [L.base[0] + tw(L.base[1]) + 4, L.base[1]]];
    parts.push({ pts: trunk, smooth: false, fills: dead ? null : [F(C.sepia, 1.45, 0.6), F(C.lilac, 0.3, 0.35)], line: { w: 1.2 } });
    for (let k = 0; k < 7; k++) { const y = L.fork[1] + 20 + k * 26; parts.push({ pts: [[L.fork[0] - tw(y) + 3, y], [L.fork[0] - 2, y + 4], [L.fork[0] + tw(y) - 4, y - 2]], closed: false, erase: false, line: { w: 0.5, alpha: 0.6 } }); }
    // branches to each scion, each with its union bound in tape
    L.sc.forEach((s, i) => {
      const end = [s.x, s.y + s.s * 1.16];
      const ctl = [L.fork[0] + (s.x - L.fork[0]) * 0.95, L.fork[1] - 30];
      const pts = []; for (let k = 0; k <= 14; k++) { const t = k / 14, u = 1 - t; pts.push([u * u * L.fork[0] + 2 * u * t * ctl[0] + t * t * end[0], u * u * (L.fork[1] + 4) + 2 * u * t * ctl[1] + t * t * end[1]]); }
      const wl = (t) => 9 - t * 5;
      const left = pts.map((p, k) => { const q = pts[Math.min(14, k + 1)], r = pts[Math.max(0, k - 1)], dx = q[0] - r[0], dy = q[1] - r[1], l = Math.hypot(dx, dy) || 1; return [p[0] - (dy / l) * wl(k / 14), p[1] + (dx / l) * wl(k / 14)]; });
      const right = pts.map((p, k) => { const q = pts[Math.min(14, k + 1)], r = pts[Math.max(0, k - 1)], dx = q[0] - r[0], dy = q[1] - r[1], l = Math.hypot(dx, dy) || 1; return [p[0] + (dy / l) * wl(k / 14), p[1] - (dx / l) * wl(k / 14)]; });
      parts.push({ pts: [...left, ...right.reverse()], smooth: true, fills: dead ? null : [F(C.sepia, 0.8, 0.45)], line: { w: 1 } });
      // the union: a whip-and-tongue cut, bound with tape
      const u = pts[10], v = pts[12], dx = v[0] - u[0], dy = v[1] - u[1], l = Math.hypot(dx, dy) || 1, nx = -dy / l, ny = dx / l;
      for (let k = 0; k < 5; k++) {
        const t = k / 5, p = [u[0] + dx * t * 1.4, u[1] + dy * t * 1.4], w = 8.5;
        parts.push({ pts: [[p[0] + nx * w, p[1] + ny * w], [p[0] + nx * w + dx / l * 5, p[1] + ny * w + dy / l * 5], [p[0] - nx * w + dx / l * 9, p[1] - ny * w + dy / l * 9], [p[0] - nx * w + dx / l * 4, p[1] - ny * w + dy / l * 4]], smooth: false, fills: dead ? null : [F(seen.has(i) ? C.yolk : C.lilac, 0.2, 0.85, 1.4)], line: { w: 0.7 } });
      }
    });
    // the scions themselves: specimens of their motifs, in outline until examined
    const kits = L.sc.map((s, i) => LG.Spec.motifKit(motifs[i], s.x, s.y, s.s, { outline: dead || !seen.has(i) }));
    kits.forEach((K) => K.parts.forEach((p) => { if (p.line !== false && p.pts) { p.line = Object.assign({}, p.line); p.line.w = (p.line.w || 1) * 0.85; } parts.push(p); }));
    sh.render(parts, { seed: LG.hash(d.id), tooth: 0.6 });
    // lettering: a, b, c on each scion, the stock lettered last
    sh.layer((x) => {
      x.textBaseline = 'middle'; x.textAlign = 'center';
      L.sc.forEach((s, i) => {
        const lx = s.x + Math.cos(s.a) * (s.s * 1.25), ly = s.y - Math.sin(s.a) * s.s * 0.9 - s.s * 0.4;
        x.strokeStyle = C.graphite; x.globalAlpha = 0.8; x.lineWidth = 0.6;
        x.beginPath(); x.moveTo(s.x + Math.cos(s.a) * s.s * 0.6, s.y - s.s * 0.25); x.lineTo(lx - Math.cos(s.a) * 9, ly + 6); x.stroke();
        x.globalAlpha = 1; x.fillStyle = seen.has(i) ? C.ink : C.graphite; x.font = 'italic 400 21px "Bodoni Moda"';
        x.fillText(String.fromCharCode(97 + i), lx, ly);
      });
      const st = String.fromCharCode(97 + L.sc.length);
      x.strokeStyle = C.graphite; x.globalAlpha = 0.8; x.beginPath(); x.moveTo(L.base[0] + 16, L.base[1] - 90); x.lineTo(L.base[0] + 82, L.base[1] - 120); x.stroke();
      x.globalAlpha = 1; x.fillStyle = C.ink; x.font = 'italic 400 21px "Bodoni Moda"'; x.fillText(st, L.base[0] + 94, L.base[1] - 126);
    }, { tooth: 0.05, mode: 'source-over' });
    c.className = 'graftcv';
    return c;
  }

  LG.surfaces.discovery = {
    mount(root, args) {
      const d = (args[0] && A.typeOf(args[0]) === 'discovery') ? A.get(args[0]) : A.get('d-01');
      const motifs = scionMotifs(d);
      const status = () => LG.discoveryStatus(d);
      const wasUnread = !LG.isRead(d.id);
      const seen = LG.state.examined[d.id] || (LG.state.examined[d.id] = new Set(wasUnread ? [] : d.nodes.map((_, i) => i)));
      const surface = el('div', { class: 'surface plate grafts ' + d.agent });
      root.append(surface);
      const L = layout(d);

      /* ---- the index of Book VI, in four states */
      const idx = el('nav', { class: 'gindex', 'aria-label': 'Book VI' });
      idx.append(el('div', { class: 'caps', text: 'Book VI · ' + A.discoveries.length + ' grafts' }));
      let bound = 0;
      GROUPS.forEach(([st, name]) => {
        const ds = A.discoveries.filter((x) => LG.discoveryStatus(x) === st);
        if (!ds.length) return;
        const g = el('div', { class: 'gg g-' + st });
        g.append(el('div', { class: 'gh', html: '<span>' + name + '</span><i>' + ds.length + '</i>' }));
        ds.forEach((x) => {
          const a = el('a', { class: 'gi ' + x.agent + (x.id === d.id ? ' on' : ''), href: '#discovery/' + x.id });
          if (st === 'kept') a.append(LG.Asemic.numeral(++bound, 10));
          else a.append(el('span', { class: 'dot ' + x.agent }));
          const unread = st === 'new' && !LG.isRead(x.id);
          if (unread) { const s = LG.Asemic.svgLine(x.agent, x.title, 12, { maxWidth: 170 }); a.append(s); a.title = 'unread, from ' + NAMES[x.agent]; }
          else a.append(el('span', { class: 't', text: (LG.state.verdicts[x.id] && LG.state.verdicts[x.id].name) || x.title }));
          g.append(a);
        });
        idx.append(g);
      });
      surface.append(idx);

      /* ---- the plate */
      const plate = el('figure', { class: 'gplate' });
      const stage = el('div', { class: 'stage', style: { width: PW + 'px', height: PH + 'px' } });
      let cv = drawPlate(d, motifs, seen, { dead: status() === 'dismissed' });
      stage.append(cv);
      const hits = L.sc.map((s, i) => { const h = el('button', { class: 'hit', 'aria-label': 'examine scion ' + String.fromCharCode(97 + i), style: { left: s.x - s.s * 1.05 + 'px', top: s.y - s.s * 1.1 + 'px', width: s.s * 2.1 + 'px', height: s.s * 2.4 + 'px' } }); h.addEventListener('mouseenter', () => examine(i)); h.addEventListener('click', () => examine(i)); stage.append(h); return h; });
      plate.append(stage);
      const kept = status() === 'kept';
      const plateNo = kept ? A.discoveries.filter((x) => LG.discoveryStatus(x) === 'kept').indexOf(d) + 1 : null;
      const fc = el('figcaption', { class: 'gcap' });
      const fcTop = el('div', { class: 'caps' });
      fcTop.append('Plate VI', plateNo ? el('span', { class: 'sep', text: '·' }) : '', plateNo ? LG.Asemic.numeral(plateNo, 11) : '', plateNo ? ' ' + plateNo : '  · unbound');
      fc.append(fcTop, el('div', { class: 'cap', text: d.nodes.length + ' scions on a stock of ' + A.get(d.motifs[0]).name.toLowerCase() + '; ' + String.fromCharCode(97 + d.nodes.length) + ', the stock, with ' + ((d.motifs || []).length + 2) + ' roots, one for each of its figures and two for the agent’s confidence (' + d.strength.toFixed(2) + '). ' + (d.status === 'dismissed' ? 'The graft did not take: the unions are unbound and nothing is coloured. It stays in the book as an erratum.' : 'Each union whip-and-tongued and bound. Scions are coloured in as she examines them.') }));
      plate.append(fc);
      surface.append(plate);

      /* ---- the facing leaf */
      const face = el('section', { class: 'gface' });
      const over = el('div', { class: 'caps' });
      over.append('A graft proposed by ' + NAMES[d.agent] + ' · ' + LG.fmtDate(d.date) + ' · ' + d.kind + ' · strength ' + d.strength.toFixed(2));
      const sig = el('div', { class: 'gsig' }); sig.append(LG.Margin.siglum(d.agent, 26));
      const vname = LG.state.verdicts[d.id] && LG.state.verdicts[d.id].name;
      const title = el('h2', { class: 'gtitle tx', text: vname || d.title });
      const thesis = el('p', { class: 'thesis tx', text: d.thesis });
      face.append(sig, over, title, thesis);
      const legend = el('ol', { class: 'organs' });
      const caps = d.nodes.map((n, i) => {
        const li = el('li', { class: 'organ' + (seen.has(i) ? ' seen' : ''), 'data-i': i });
        const prov = A.provenanceOf(n.ref);
        li.append(el('span', { class: 'lt', text: String.fromCharCode(97 + i) }));
        const b = el('div');
        b.append(el('div', { class: 'role tx', text: n.role }));
        b.append(el('div', { class: 'q q-' + prov, text: '“' + n.quote + '”' }));
        b.append(el('a', { class: 'src', text: A.label(n.ref) + ' · ' + A.get(motifs[i]).name.toLowerCase(), onclick: () => LG.follow(n.ref) }));
        li.append(b);
        li.addEventListener('mouseenter', () => examine(i));
        legend.append(li);
        return li;
      });
      face.append(legend);
      const expl = el('p', { class: 'expl tx', text: d.explanation });
      face.append(expl);
      const verdict = el('div', { class: 'gverdict' });
      face.append(verdict);
      surface.append(face);

      /* sealing: what she has not read is in the agent's hand */
      if (wasUnread) {
        requestAnimationFrame(() => {
          [title, thesis, expl].forEach((n) => LG.Asemic.veil(n, d.agent));
          caps.forEach((li, i) => { if (!seen.has(i)) LG.$$('.role, .q', li).forEach((n) => LG.Asemic.veil(n, d.agent)); });
        });
      }

      let painting = false, queue = [];
      function examine(i) {
        if (seen.has(i) || status() === 'dismissed') return;
        seen.add(i);
        caps[i].classList.add('seen');
        LG.$$('.role, .q', caps[i]).forEach((n) => LG.Asemic.resolve(n, { rate: 30 }));
        repaint(L.sc[i]);
        if (seen.size === d.nodes.length) {
          setTimeout(async () => { await LG.Asemic.resolve(title, { rate: 14 }); await LG.Asemic.resolve(thesis, { rate: 30 }); LG.Asemic.resolve(expl, { rate: 60 }); }, 500);
          if (LG.markRead(d.id)) renderVerdict();
        }
      }
      function repaint(at) {
        if (painting) { queue.push(at); return; }
        painting = true;
        const nc = drawPlate(d, motifs, seen, { dead: status() === 'dismissed' });
        nc.classList.add('wipe');
        nc.style.setProperty('--wx', at ? at.x + 'px' : '50%'); nc.style.setProperty('--wy', at ? at.y + 'px' : '50%');
        stage.insertBefore(nc, cv.nextSibling);
        setTimeout(() => { cv.remove(); cv = nc; nc.classList.remove('wipe'); painting = false; if (queue.length) { queue = []; repaint(null); } }, LG.reduced() ? 0 : 820);
      }

      /* ---- her verdict */
      function renderVerdict() {
        verdict.innerHTML = '';
        const st = status(), v = LG.state.verdicts[d.id], r = (v && v.text != null) ? v : d.response;
        if (st !== 'new' && r) {
          const slip = el('div', { class: 'det det-' + st });
          slip.append(el('div', { class: 'caps', text: (st === 'kept' ? 'kept' : st === 'contested' ? 'determination slip · contested' : 'errata · dismissed') + ' · ' + LG.fmtDate(r.date || A.meta.today) + ' · in her hand' }));
          if (v && v.name) slip.append(el('div', { class: 'nm', text: 'named “' + v.name + '”' }));
          if (r.text) slip.append(el('div', { class: 'hand', text: r.text }));
          if (r.reason) slip.append(el('div', { class: 'hand reason', text: r.reason }));
          verdict.append(slip);
          if (st === 'dismissed') verdict.append(el('p', { class: 'cap', text: 'Dismissed grafts are not destroyed. They are filed as errata, where the agents can see what did not hold.' }));
        }
        if (st === 'new' && seen.size < d.nodes.length) { verdict.append(el('p', { class: 'cap hint', text: 'Pass over each scion, or its caption, to read it. ' + (d.nodes.length - seen.size) + ' still in ' + NAMES[d.agent] + '’s hand.' })); return; }
        const acts = el('div', { class: 'gacts' });
        const mk = (label, key, fn) => { const b = el('button', { html: label + '<kbd>' + key + '</kbd>', onclick: fn }); return b; };
        acts.append(mk(st === 'kept' ? 'rename' : 'keep and name', 'k', () => ask('kept')), mk('contest', 'c', () => ask('contested')), mk('dismiss', 'x', () => ask('dismissed')));
        verdict.append(acts);
      }
      function ask(how) {
        LG.$$('.ink-in', verdict).forEach((n) => n.remove());
        const ph = how === 'kept' ? 'name it, as a species is named' : how === 'contested' ? 'what is wrong with it, on a slip' : 'one line: why it does not hold';
        const box = el('div', { class: 'ink-in hand', contenteditable: 'plaintext-only', 'data-ph': ph });
        verdict.append(box); box.focus();
        box.addEventListener('keydown', (e) => {
          e.stopPropagation();
          if (e.key === 'Escape') { box.remove(); return; }
          if (e.key !== 'Enter') return;
          e.preventDefault();
          const t = box.textContent.trim(); if (!t) { box.remove(); return; }
          settle(how, t);
        });
      }
      function settle(how, t) {
        const v = { status: how, date: A.meta.today };
        if (how === 'kept') { v.name = t; v.text = (d.response && d.response.text) || ''; }
        else if (how === 'contested') v.text = t;
        else { v.text = ''; v.reason = t; }
        LG.state.verdicts[d.id] = v;
        LG.markRead(d.id); LG.refreshEdge();
        if (how === 'kept') { title.textContent = t; title.classList.add('named'); }
        if (how === 'dismissed') crumble();
        else if (cv.classList.contains('dead')) repaint(null);
        renderVerdict();
        LG.$$('.gi', idx).forEach((a) => { if (a.getAttribute('href') === '#discovery/' + d.id) { const g = LG.$('.g-' + how, idx); if (g) g.append(a); } });
      }
      function crumble() {
        const dust = el('div', { class: 'dust' });
        const r = LG.rng(LG.hash(d.id));
        for (let i = 0; i < 90; i++) dust.append(el('i', { style: { left: 120 + r() * 480 + 'px', top: 120 + r() * 520 + 'px', '--dy': 60 + r() * 220 + 'px', '--dx': (r() - 0.5) * 50 + 'px', animationDelay: r() * 500 + 'ms', background: [LG.css('--sepia'), LG.css('--lilac'), LG.css('--yolk'), LG.css('--graphite')][i % 4] } }));
        stage.append(dust);
        cv.classList.add('crumbling');
        setTimeout(() => { const nc = drawPlate(d, motifs, seen, { dead: true }); nc.classList.add('dead'); stage.insertBefore(nc, cv); cv.remove(); cv = nc; }, 900);
        setTimeout(() => dust.remove(), 2400);
      }
      renderVerdict();

      const onKey = (e) => {
        const t = e.target; if (t && (t.isContentEditable || /^(INPUT|TEXTAREA)$/.test(t.tagName))) return;
        if (e.metaKey || e.ctrlKey || e.altKey || LG.over.classList.contains('open')) return;
        const i = A.discoveries.indexOf(d);
        if (e.key === 'j' || e.key === ']') LG.go('discovery/' + A.discoveries[(i + 1) % A.discoveries.length].id);
        else if (e.key === 'k' && seen.size === d.nodes.length && status() !== 'new' && false) ask('kept');
        else if (e.key === '[') LG.go('discovery/' + A.discoveries[(i + A.discoveries.length - 1) % A.discoveries.length].id);
        else if (/^[a-f]$/.test(e.key) && e.key.charCodeAt(0) - 97 < d.nodes.length && e.shiftKey === false && !LG.$('.gacts', verdict)) examine(e.key.charCodeAt(0) - 97);
        else if (LG.$('.gacts', verdict) && (e.key === 'k' || e.key === 'c' || e.key === 'x')) { e.preventDefault(); ask(e.key === 'k' ? 'kept' : e.key === 'c' ? 'contested' : 'dismissed'); }
        else if (e.key === 'g') { if (LG.toGraph) LG.toGraph(d.id, stage); }
      };
      document.addEventListener('keydown', onKey);
      LG.setHead({ book: 'discovery', sub: 'connections, as specimens', guide: [d.title.toLowerCase(), NAMES[d.agent].toLowerCase()], where: d.nodes.length + ' scions', folio: A.discoveries.indexOf(d) + 1 });
      return () => document.removeEventListener('keydown', onKey);
    },
  };
})();
