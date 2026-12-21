// app.js — the sheet: router, slug furniture, plates, trim, keyboard, and the small flights between surfaces.
(function () {
  'use strict';
  const A = window.ALEXANDRIA;
  const PP = (window.PP = { A, surfaces: {}, cur: null });

  PP.state = {
    theme: 'day',
    plates: { k: true, h: true, claude: true, codex: true, antigravity: true },
    // discovery statuses changed in this session (id -> status); memory items written by kept summonses
    disc: {}, kept: {}, userAnns: [], glosses: [], discResp: {},
  };
  // residue survives navigation, and a reload in the same tab
  try { const saved = JSON.parse(sessionStorage.getItem('pp-state') || 'null'); if (saved) for (const k of ['disc', 'kept', 'userAnns', 'glosses', 'discResp']) if (saved[k]) PP.state[k] = saved[k]; } catch (e) { /* private mode */ }
  PP.save = () => { try { const s = PP.state; sessionStorage.setItem('pp-state', JSON.stringify({ disc: s.disc, kept: s.kept, userAnns: s.userAnns, glosses: s.glosses, discResp: s.discResp })); } catch (e) { /* ignore */ } };

  /* ---------- small helpers ---------- */
  PP.esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  PP.md = s => PP.esc(s).replace(/\*([^*]+)\*/g, '<em>$1</em>');
  PP.h = function (tag, attrs, ...kids) {
    const el = document.createElement(tag);
    if (attrs) for (const k in attrs) {
      const v = attrs[k];
      if (v == null || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k === 'html') el.innerHTML = v;
      else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
      else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else el.setAttribute(k, v);
    }
    for (const kid of kids.flat()) if (kid != null && kid !== false) el.append(kid.nodeType ? kid : document.createTextNode(kid));
    return el;
  };
  const MON = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
  PP.bitDate = iso => { const [y, m, d] = iso.slice(0, 10).split('-'); return `${+d} ${MON[+m - 1]} ${y}`; };
  PP.softDate = iso => { const [y, m, d] = iso.slice(0, 10).split('-'); return `${+d} ${MON[+m - 1].toLowerCase()} ${y}`; };
  // grade of Redaction for a confidence: the surer the claim, the finer the type
  PP.grade = c => c >= 0.9 ? '' : c >= 0.78 ? 'g10' : c >= 0.64 ? 'g20' : c >= 0.5 ? 'g35' : c >= 0.28 ? 'g50' : 'g100';
  PP.agentName = { claude: 'CLAUDE', codex: 'CODEX', antigravity: 'ANTIGRAVITY' };
  PP.glyph = { claude: '●', codex: '▤', antigravity: '▒' };
  PP.typing = () => { const e = document.activeElement; return !!e && (e.isContentEditable || /^(INPUT|TEXTAREA)$/.test(e.tagName)); };

  // registration cross as 1-bit SVG; ghost = a second cross in machine ink, off register
  PP.reg = function (size = 17, ghost) {
    const c = size / 2, r = Math.round(size * 0.29) + 0.5, f = Math.floor(c) + 0.5;
    const one = cls => `<g class="${cls}"><circle cx="${f}" cy="${f}" r="${r}"/><path d="M0 ${f}H${size}M${f} 0V${size}"/></g>`;
    return `<svg class="regmark" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">` +
      (ghost ? `<g transform="translate(${ghost[0]} ${ghost[1]})">${one('ghost')}</g>` : '') + one('key') + `</svg>`;
  };

  /* ---------- where any id lives ---------- */
  PP.hrefOf = function (id) {
    const t = A.typeOf(id), e = A.entry(id);
    if (!t) return null;
    switch (t) {
      case 'text': return `#reader/${id}`;
      case 'block': case 'footnote': return `#reader/${e.parent}/${id.split(':')[1]}`;
      case 'work': return `#reader/${id}`;
      case 'passage': return `#reader/${e.parent}/${id}`;
      case 'manuscript': return `#studio/${e.item.chapters[0].id}`;
      case 'chapter': return `#studio/${id}`;
      case 'memory': return `#human-memory/${id}`;
      case 'annotation': return PP.hrefOf(e.item.target);
      case 'understanding': case 'interpretation': case 'hypothesis': case 'research': return `#agent-memory/${e.item.agent}/${id}`;
      case 'agent': return `#agent-memory/${id}`;
      case 'summons': return PP.hrefOf(e.item.anchor.ref);
      case 'discovery': return `#discovery/${id}`;
      default: return `#graph/${id}`;
    }
  };
  PP.open = id => { const h = PP.hrefOf(id); if (h) location.hash = h; };
  PP.go = h => { location.hash = h; };
  PP.shortLabel = function (id) {
    const t = A.typeOf(id), e = A.entry(id);
    let s = A.label(id) || id;
    if (t === 'passage') s = A.get(e.parent).short + ' · ' + e.item.loc.split(/[,(]/)[0].trim();
    else if (t === 'memory') s = e.item.title + ', ' + e.item.date.slice(0, 4);
    else if (t === 'chapter') s = A.get(e.parent).title + ' · ' + e.item.n + ' · ' + e.item.title;
    return s.length > 54 ? s.slice(0, 52).replace(/[\s·,]+\S*$/, '') + '…' : s;
  };
  PP.discStatus = d => PP.state.disc[d.id] || d.status;

  /* ---------- slug furniture ---------- */
  PP.SURF = [['library', 'LIBRARY'], ['reader', 'READER'], ['studio', 'STUDIO'], ['summon', 'SUMMONS'],
    ['human-memory', 'HUMAN MEMORY'], ['agent-memory', 'AGENT MEMORY'], ['discovery', 'DISCOVERY'], ['graph', 'GRAPH']];

  function furniture() {
    const lad = document.getElementById('ladder');
    lad.innerHTML = PP.SURF.map(([id, name], i) =>
      `<a href="#${id}" data-s="${id}" style="--i:${i}" data-st="SIGNATURE ${i + 1} OF 8 · ${name} · KEY ${i + 1}"><i></i><span><b class="lf">${i + 1} ${name}</b><b class="ls">${i + 1} ${name.replace('HUMAN MEMORY', 'HERS').replace('AGENT MEMORY', 'AGENTS')}</b></span></a>`).join('');
    const strip = document.getElementById('strip');
    const ramp = s => [0.15, 0.35, 0.6, 0.85].map(k => `<i data-scr="${s}" data-k="${k}"></i>`).join('');
    strip.innerHTML =
      `<span class="patch" data-p="k" data-st="K · THE BOOK · CONTINUOUS · CLICK TO PULL THIS PLATE"><span class="lbl">K BOOK</span><span class="ramp"><i></i></span></span>` +
      `<span class="patch" data-p="h" data-st="H · THE HAND · INES VARLEY · CONTINUOUS, NEVER SCREENED"><span class="lbl">H HAND</span><span class="ramp"><i></i></span></span>` +
      ['claude', 'codex', 'antigravity'].map(a =>
        `<span class="patch" data-p="${a}" data-st="${PP.agentName[a]} · ${SCR.screenName[SCR.agentScreen[a]]} · DENSITY IS CONFIDENCE · CLICK PULLS THE PLATE · ALT+CLICK OPENS ITS MEMORY"><span class="lbl">${PP.agentName[a]}</span><span class="ramp">${ramp(SCR.agentScreen[a])}</span></span>`).join('') +
      `<span class="sp"></span><span id="strip-res" class="q"></span>` +
      `<button id="b-prog" data-st="P · PROGRESSIVE: STEP THROUGH THE SEPARATIONS OF THIS PAGE">P PROGRESSIVE</button>` +
      `<button id="b-neg" data-st="V · INVERT: POSITIVE (DAY) / NEGATIVE (NIGHT)">V POS</button>` +
      `<button id="b-trim" data-st="T · TRIM THE SHEET: ALL FURNITURE RECEDES">T TRIM</button>` +
      `<button id="b-keys" data-st="1–8 SIGNATURES · 0 SHEET · P PROGRESSIVE · V INVERT · T TRIM · @ SUMMON · ESC OUT">? KEYS</button>`;
    SCR.scan(strip);
    strip.addEventListener('click', e => {
      const p = e.target.closest('.patch');
      if (p) {
        const k = p.dataset.p;
        if (e.altKey && A.agent(k)) return PP.go('#agent-memory/' + k);
        if (e.altKey && k === 'h') return PP.go('#human-memory');
        PP.pull(k);
      }
      if (e.target.id === 'b-neg') PP.invert();
      if (e.target.id === 'b-trim') PP.trim(!document.body.classList.contains('trim'));
      if (e.target.id === 'b-prog') PP.progressive();
      if (e.target.id === 'b-keys') PP.status(e.target.dataset.st, 4000);
    });
    document.getElementById('slug-date').textContent = 'MON ' + PP.bitDate(A.meta.today);
    PP.refreshReg();
  }

  PP.refreshReg = function () {
    const reg = document.getElementById('reg');
    const fresh = A.discoveries.filter(d => PP.discStatus(d) === 'new');
    reg.innerHTML = PP.reg(17, [3, -2]);
    reg.classList.toggle('out', fresh.length > 0);
    reg.dataset.st = fresh.length
      ? `OUT OF REGISTER · ${fresh.length} NEW: ` + fresh.map(d => d.title.toUpperCase()).join(' · ')
      : 'IN REGISTER · NOTHING NEW';
    reg.href = '#discovery' + (fresh.length ? '/' + fresh[fresh.length - 1].id : '');
  };

  // status line: whatever the pointer is over is named in the slug, in the press's face
  let stTimer = 0, stBase = '';
  PP.status = function (text, hold) {
    const el = document.getElementById('slug-st');
    clearTimeout(stTimer);
    if (text) { el.textContent = text; el.classList.add('live'); if (hold) stTimer = setTimeout(() => PP.status(''), hold); }
    else { el.textContent = stBase; el.classList.remove('live'); }
  };
  PP.coords = function (text) { stBase = text || ''; if (!document.getElementById('slug-st').classList.contains('live')) PP.status(''); };

  /* ---------- plates ---------- */
  PP.applyPlates = function () {
    const p = PP.state.plates, b = document.body.classList;
    for (const k in p) {
      b.toggle('pull-' + k, !p[k]);
      const el = document.querySelector(`#strip .patch[data-p="${k}"]`);
      if (el) el.classList.toggle('off', !p[k]);
    }
    const on = Object.keys(p).filter(k => p[k]);
    const name = { k: 'K', h: 'H', claude: 'CL', codex: 'CX', antigravity: 'AG' };
    document.getElementById('strip-res').textContent = 'PLATES ' + (on.map(k => name[k]).join(' ') || 'NONE');
    if (PP.cur && PP.cur.surf.onPlates) PP.cur.surf.onPlates();
  };
  PP.pull = function (k, v) { PP.state.plates[k] = v == null ? !PP.state.plates[k] : v; PP.applyPlates(); };
  const PROG = [
    ['k'], ['k', 'h'], ['k', 'h', 'claude', 'codex', 'antigravity'], ['h'], ['claude', 'codex', 'antigravity'],
  ];
  let progI = 2;
  PP.progressive = function () {
    progI = (progI + 1) % PROG.length;
    for (const k in PP.state.plates) PP.state.plates[k] = PROG[progI].includes(k);
    PP.applyPlates();
    PP.status('PROGRESSIVE ' + (progI + 1) + '/5 · ' + ['KEY ALONE', 'KEY + HAND', 'COMPOSITE', 'THE HAND ALONE', 'THE SCREENS ALONE'][progI], 2200);
  };

  PP.invert = function () {
    const night = !document.body.classList.contains('night');
    document.body.classList.toggle('night', night); document.body.classList.toggle('day', !night);
    PP.state.theme = night ? 'night' : 'day';
    document.getElementById('b-neg').textContent = night ? 'V NEG' : 'V POS';
    SCR.installRules();
    if (PP.cur && PP.cur.surf.onTheme) PP.cur.surf.onTheme();
  };

  /* ---------- trim: the furniture recedes by losing bits ---------- */
  let trimBusy = false;
  PP.trim = async function (on) {
    const b = document.body.classList;
    if (trimBusy || b.contains('trim') === on) return;
    if (on && !(PP.cur && ['reader', 'studio', 'graph'].includes(PP.cur.key))) return;   // trim belongs to the page at 1:1
    trimBusy = true;
    const els = ['slug', 'ladder', 'strip'].map(id => document.getElementById(id));
    const set = k => els.forEach(el => {
      if (k >= 1) { el.style.webkitMaskImage = el.style.maskImage = ''; return; }
      const t = SCR.tile('bayer', k, 2);
      el.style.webkitMaskImage = el.style.maskImage = t.url; el.style.webkitMaskSize = el.style.maskSize = `${t.w}px ${t.h}px`;
    });
    if (on) { await SCR.steps(3, i => set(1 - i / 3.5)); b.add('trim'); set(1); }
    else { set(0.2); b.remove('trim'); await SCR.steps(3, i => set(0.2 + i * 0.8 / 3)); set(1); }
    trimBusy = false;
  };
  window.addEventListener('mousemove', e => {
    if (!document.body.classList.contains('trim')) return;
    if (e.clientY < 26 || e.clientY > innerHeight - 26 || e.clientX < 30) PP.trim(false);
  });

  /* ---------- flights: a thing reduces to one cell and travels ---------- */
  // from, to: DOMRect-like {left, top, width, height}. Resolves when it lands.
  PP.fly = async function (from, to, { ink = 'var(--m)', screen = 'bayer', k = 0.5, frames = 9 } = {}) {
    const host = document.getElementById('fly'), el = document.createElement('i');
    el.style.color = ink; host.appendChild(el);
    const tx = to.left + to.width / 2, ty = to.top + to.height / 2;
    const cut0 = PP.flyCut;
    const cells = [1, 1, 2, 2, 4, 4, 8, 8, 8, 8, 8];
    await SCR.steps(frames, (i, n) => {
      if (PP.flyCut !== cut0) return false;
      const t = i / n, e = t * t * (3 - 2 * t);
      const w = Math.max(8, from.width * Math.pow(1 - t, 2.2)), h = Math.max(8, from.height * Math.pow(1 - t, 1.6));
      const cx = from.left + from.width / 2 + (tx - from.left - from.width / 2) * e;
      const cy = from.top + from.height / 2 + (ty - from.top - from.height / 2) * e;
      el.style.left = Math.round(cx - w / 2) + 'px'; el.style.top = Math.round(cy - h / 2) + 'px';
      el.style.width = Math.round(w) + 'px'; el.style.height = Math.round(h) + 'px';
      if (w <= 8.5 && h <= 8.5) { el.style.webkitMaskImage = el.style.maskImage = 'none'; }
      else SCR.fill(el, screen, Math.min(1, k + t * 0.5), cells[i]);
    });
    el.remove();
  };
  // any key or press cuts a flight short: it lands at once
  const cutFlights = () => { const f = document.getElementById('fly'); if (f && f.firstChild) { f.replaceChildren(); PP.flyCut = (PP.flyCut || 0) + 1; } };
  window.addEventListener('keydown', cutFlights, true); window.addEventListener('pointerdown', cutFlights, true);
  PP.flash = function (el, cls = 'took', ms = 700) { if (!el) return; el.classList.add(cls); setTimeout(() => el.classList.remove(cls), ms); };

  /* ---------- the column: the picture beside the page at 1:1 ---------- */
  // One picture the height of the window at the left edge of the reader and the studio, printed in her
  // ink, with the chapter's numeral above it in bitmap type. Rows above the reading line print at the cell
  // of her knowledge; rows below it at a coarser cell, so the picture resolves as far as she has read.
  PP.column = function (host, o) {
    const h = PP.h, el = h('div', { class: 'rp' }), num = h('canvas', { class: 'rp-n' }), cap = h('div', { class: 'rp-cap bit' }, o.cap), cv = h('canvas', { class: 'rp-cv' });
    el.append(num, cap, cv); host.append(el);
    let split = -1, raf = 0, last = 0;
    const fine = o.cell || 1, coarse = fine + (fine < 3 ? 1 : 2);
    const progress = () => { const sc = o.scroller; if (!sc) return o.progress || 0; return Math.min(1, (sc.scrollTop + sc.clientHeight * 0.35) / Math.max(1, sc.scrollHeight)); };
    function plates(w, hh, sp, cellA, cellB) {
      const asp = w / hh, p = o.plate;
      let world;
      if (p.scene === 'whale') { const cx = 0.70, wh = 1.08; world = [cx - asp * wh / 2, -0.03, cx + asp * wh / 2, 1.05]; }
      else { const x = p.x || 1; world = [x - asp / 2, 0.0, x + asp / 2, 1.0]; }
      const base = { scene: p.scene, A: p.A, screen: 'bayer', ink: PLATES.ink('--h'), world, anchor: [0, 0], anchorSize: [w, hh], gain: p.gain, lift: p.lift };
      const out = [];
      if (sp > 0) out.push(Object.assign({}, base, { rect: [0, 0, w, sp], cell: cellA }));
      if (sp < hh) out.push(Object.assign({}, base, { rect: [0, sp, w, hh - sp], cell: cellB }));
      return out;
    }
    const api = {
      el,
      async draw(develop) {
        const w = el.clientWidth, top = cv.offsetTop, hh = Math.max(40, el.clientHeight - top);
        if (w < 40) return;
        const ink = PLATES.ink('--h');
        const len = String(o.num).length, px = Math.min(w * 0.92 / (0.62 * len + 0.08), 230);
        SCR.letter(num, String(o.num), { px, cell: Math.max(2, Math.round(px / 34)) + (fine > 2 ? 1 : 0), ink, weight: 640, font: 'Newsreader' });
        split = Math.round(progress() * hh / 8) * 8;
        PLATES.size(cv, w, hh);
        await PLATES.ready(o.plate.scene);
        if (!el.isConnected) return;
        if (develop && !SCR.reduced) for (const c of [16, 8, 4]) { if (c <= coarse) break; PLATES.render(cv, plates(w, hh, 0, c, c)); await SCR.wait(1000 / 12); if (!el.isConnected) return; }
        PLATES.render(cv, plates(w, hh, split, fine, coarse));
      },
      scrolled() {
        if (raf) return;
        raf = requestAnimationFrame(() => {
          raf = 0;
          const now = performance.now(); if (now - last < 1000 / 12) { setTimeout(() => api.scrolled(), 1000 / 12); return; }
          const w = el.clientWidth, hh = Math.max(40, el.clientHeight - cv.offsetTop), sp = Math.round(progress() * hh / 8) * 8;
          if (sp === split) return; split = sp; last = now;
          PLATES.render(cv, plates(w, hh, sp, fine, coarse));
        });
      },
    };
    requestAnimationFrame(() => api.draw(true));

    return api;
  };

  /* ---------- router ---------- */
  const wipe = () => document.getElementById('wipe');
  // Legible first: only the outgoing sheet is dissolved (three frames, ~190 ms). The new page arrives
  // at final resolution; its pictures, not its words, develop coarse-to-fine (PLATES.develop).
  async function cover() { const w = wipe(); w.style.display = 'block'; await SCR.steps(3, i => SCR.fill(w, 'bayer', i / 3, 4), 16); }
  async function uncover() { const w = wipe(); w.style.display = 'none'; }

  let routing = false, pending = false;
  async function route() {
    if (routing) { pending = true; return; }
    routing = true;
    const raw = decodeURIComponent(location.hash.slice(1)) || 'sheet';
    const [name, ...rest] = raw.split('/'), arg = rest.join('/');
    const key = name === 'summon' ? 'reader' : name;
    const surf = PP.surfaces[key] || PP.surfaces.sheet;
    const page = document.getElementById('page');
    const same = PP.cur && PP.cur.key === key && PP.cur.name === name && surf.update;
    if (same && surf.update(arg) !== false) { PP.cur.arg = arg; }
    else {
      const first = !PP.cur;
      if (!first) await cover(); else { wipe().style.display = 'block'; SCR.fill(wipe(), 'bayer', 1, 8); }
      if (PP.cur && PP.cur.surf.unmount) PP.cur.surf.unmount();
      if (document.body.classList.contains('trim')) { document.body.classList.remove('trim'); document.querySelectorAll('#slug, #ladder, #strip').forEach(el => { el.style.webkitMaskImage = el.style.maskImage = ''; }); }
      page.innerHTML = ''; page.className = 's-' + key; page.scrollTop = 0;
      document.body.dataset.surface = name;
      PP.status('');
      PP.cur = { key, name, arg, surf };
      try { await surf.mount(page, arg, { route: name }); } catch (err) { console.error(err); }
      SCR.scan(page);
      document.querySelectorAll('#ladder a').forEach(a => a.classList.toggle('on', a.dataset.s === name));
      const i = PP.SURF.findIndex(s => s[0] === name);
      document.getElementById('slug-sig').textContent = i >= 0 ? `SIG.${i + 1}/8 ${PP.SURF[i][1]}` : 'THE SHEET · 8-UP';
      PP.applyPlates();
      if (PP.landing) { const f = PP.landing; PP.landing = null; uncover(); await f(); } else await uncover();
    }
    routing = false;
    if (pending) { pending = false; route(); }
  }
  PP.route = route;

  /* ---------- keys ---------- */
  window.addEventListener('keydown', e => {
    const typing = PP.typing();
    if (e.altKey && /^[0-8]$/.test(e.key)) { e.preventDefault(); return PP.go(e.key === '0' ? '#sheet' : '#' + PP.SURF[+e.key - 1][0]); }
    if (PP.cur && PP.cur.surf.keys && PP.cur.surf.keys(e, typing) === true) { e.preventDefault(); return; }
    if (typing || e.ctrlKey || e.metaKey || e.altKey) return;
    if (/^[1-8]$/.test(e.key)) return PP.go('#' + PP.SURF[+e.key - 1][0]);
    if (e.key === '0' || e.key === '`') return PP.go('#sheet');
    if (e.key === 'v') return PP.invert();
    if (e.key === 't') return PP.trim(!document.body.classList.contains('trim'));
    if (e.key === 'p') return PP.progressive();
    if (e.key === '?') { if (document.body.classList.contains('trim')) PP.trim(false); return PP.keySheet ? PP.keySheet() : PP.status(document.getElementById('b-keys').dataset.st, 5000); }
    if (e.key === 'Escape') { if (document.body.classList.contains('trim')) return PP.trim(false); if (PP.cur && PP.cur.name !== 'sheet') return PP.go('#sheet'); }
  });

  document.addEventListener('mouseover', e => { const t = e.target.closest && e.target.closest('[data-st]'); if (t) PP.status(t.dataset.st); });
  document.addEventListener('mouseout', e => { const t = e.target.closest && e.target.closest('[data-st]'); if (t) PP.status(''); });

  /* ---------- boot ---------- */
  PP.boot = async function () {
    if (/[?&]fast/.test(location.search)) SCR.speed = 6;
    const faces = ['400 20px "Newsreader"', 'italic 400 20px "Newsreader"', '640 120px "Newsreader"', '400 19px "Literata"', 'italic 400 15px "Literata"',
      '400 17px "Redaction"', 'italic 400 17px "Redaction"', '400 17px "Redaction 10"', '400 17px "Redaction 20"', '400 17px "Redaction 35"',
      '400 17px "Redaction 50"', '400 17px "Redaction 70"', '400 17px "Redaction 100"', '700 17px "Redaction 50"', '11px "Departure Mono"'];
    try { await Promise.all(faces.map(f => document.fonts.load(f))); } catch (e) { /* offline fonts are local; ignore */ }
    SCR.installRules();
    PLATES.warm();                       // every scene's program starts compiling now, in parallel
    furniture();
    document.body.classList.remove('booting');
    window.addEventListener('hashchange', route);
    SCR.onDprChange(() => { SCR.installRules(); SCR.scan(document); if (PP.cur && PP.cur.surf.onTheme) PP.cur.surf.onTheme(); });
    await route();
    PP.ready = true;
  };
})();
