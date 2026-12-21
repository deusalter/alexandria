/* studio.js — Sheet 4, The Fair Sheet.
   Her own survey, in her ink. The gutter holds the manuscript as a section (chapter lengths as soundings),
   a tide gauge keeps the rhythm of the sitting, and the repository's commits are the sheet's small corrections. */
(function () {
  'use strict';
  const A = FS.A, { h, s } = E;
  const TODAY = A.meta.today;
  let root, scroll, plan, sea, titleEl, textEl, gutter, margin, lines, side, secBox, tideBox;
  let MS = null, CH = null, items = [], live = [], hidden = new Set();
  let buckets = [], lastLen = 0, tideT = 0, layT = 0, curPara = 1, here = [0, 1], fracs = [];
  const BUCKET = 3000;

  const chText = c => c.text || c.opening || [];
  const countWords = () => A.wordCount(textEl.innerText || '');

  // ── title block ───────────────────────────────────────────────────────────
  function renderTitle() {
    const part = MS.parts ? MS.parts.find(p => p.n === CH.part) : null;
    const rc = MS.repo, kind = MS.kind === 'essays' ? 'Essay' : 'Chapter';
    titleEl.innerHTML = '';
    titleEl.append(
      h('div', { class: 'tb-work caps', text: MS.title }),
      h('div', { class: 'tb-auth ital', html: `${MS.kind === 'essays' ? 'essays, ' + E.esc(MS.status.split(' — ')[0]) : 'a novel in progress'}${part ? ` · Part ${['One', 'Two', 'Three'][part.n - 1] || part.n}, ${E.esc(part.title)} · ${E.esc(part.span)}` : ''}` }),
      h('div', { class: 'tb-rule' }),
      h('div', { class: 'tb-label', text: `${kind} ${CH.n}` }),
      h('h1', { class: 'tb-title', text: CH.title }),
      CH.formerTitle ? h('div', { class: 'tb-former', html: `formerly <s>${E.esc(CH.formerTitle)}</s>` }) : '',
      h('p', { class: 'notes', html:
        `<b>Fair copy</b><span id="st-words">${CH.words.toLocaleString()}</span> words, ${CH.status}${CH.lastEdited ? '; last worked ' + A.formatDate(CH.lastEdited) : ''}. ${CH.hasFullText ? 'Held complete.' : chText(CH).length ? 'The opening only is held on this sheet.' : 'Not yet on the sheet.'}<br>` +
        `<b>Repository</b>${rc.name}, branch <i>${rc.branch}</i>, ${rc.commits} corrections since ${A.formatDate(rc.firstCommit)}; head <i>${rc.head}</i>.<br>` +
        `<b>Lights</b>type <i>@</i> at any sentence to show one. Nothing of theirs enters the copy.` }));
    const others = h('p', { class: 'notes tb-plans', html: '<b>Other sheets</b>' });
    const list = [];
    A.manuscripts.forEach(m => m.chapters.filter(c => c.hasFullText && c.id !== CH.id).forEach(c => list.push([c.id, `${m.title}, ${c.n}`])));
    [['ms-unlit/21', 'The Unlit Coast, 21 (stalled)']].forEach(x => { if (x[0] !== CH.id) list.push(x); });
    list.forEach((x, i) => others.append(h('button', { class: 'lnk', text: x[1], onclick: () => FS.go('#studio/' + x[0]) }), i < list.length - 1 ? ' · ' : ''));
    titleEl.append(others);
  }

  // ── the copy ──────────────────────────────────────────────────────────────
  function renderText() {
    const paras = chText(CH);
    const marks = [];   // quotes that carry an agent's line: residue of past summonses
    A.summons.filter(x => x.anchor.ref === CH.id && !hidden.has(x.id)).forEach(x => marks.push({ q: x.anchor.quote, id: x.id, cls: 'ul-' + x.agent }));
    textEl.innerHTML = paras.map((p, i) => {
      let html = E.md(p);
      marks.forEach(m => { const q = E.md(m.q); if (html.includes(q)) html = html.replace(q, `<span class="${m.cls}" data-ids="${m.id}">${q}</span>`); });
      return `<p data-n="${i + 1}"${/^[“‘"—]/.test(p) ? ' class="dlg"' : ''}>${html}</p>`;
    }).join('') || '<p data-n="1"><br></p>';
    textEl.classList.toggle('partial', !CH.hasFullText);
    const more = plan.querySelector('.unsurveyed');
    more.hidden = CH.hasFullText;
    if (!CH.hasFullText) {
      const held = A.wordCount(paras.join(' '));
      more.innerHTML = paras.length
        ? `<span class="caps">Limit of the copy held</span><span class="ital">${held.toLocaleString()} of ${CH.words.toLocaleString()} words are on this sheet; the rest is in the repository and is not drawn here.</span><p class="hers">${E.md(CH.summary)}</p>`
        : `<span class="caps">Unsurveyed</span><span class="ital">${CH.words ? CH.words.toLocaleString() + ' words in the repository; none on this sheet.' : 'Nothing has been written.'}</span><p class="hers">${E.md(CH.summary)}</p>`;
    }
    lastLen = (textEl.innerText || '').length;
  }

  // ── the margin ────────────────────────────────────────────────────────────
  function buildMargin() {
    margin.innerHTML = ''; items = [];
    // small corrections: where a chart prints its Notices to Mariners, the sheet prints its commits
    const rc = MS.repo, tag = new RegExp('^ch\\s?' + CH.n + '\\b', 'i');
    const mineC = rc.recentCommits.filter(c => tag.test(c.message)), rest = rc.recentCommits.filter(c => !tag.test(c.message));
    const rows = mineC.concat(rest).slice(0, 5);
    const sc = h('div', { class: 'corrections', style: { top: (titleEl.offsetTop + 2) + 'px' } });
    sc.append(h('div', { class: 'caps', text: 'Small corrections' }), h('div', { class: 'ital', text: `${rc.name} · ${rc.branch} · ${rc.commits} to date` }));
    rows.forEach(c => sc.append(h('div', { class: 'corr' + (tag.test(c.message) ? ' on' : ''), html: `<span class="yr">${c.date.slice(0, 4)}</span><span class="hash">${c.hash}</span>${E.snd(c.date)}<span class="hers">${E.esc(c.message)}</span>` })));
    margin.append(sc);

    A.summons.filter(x => x.anchor.ref === CH.id && !hidden.has(x.id)).forEach(x => {
      const c = new FS.Summons({ anchor: x.anchor, agent: x.agent, script: FS.scriptFor(x.anchor.ref, x.anchor.quote, x.agent), date: x.date, state: 'charted', onLayout: askLayout });
      c.id = x.id; margin.append(c.el); items.push({ kind: 'summons', id: x.id, anchor: x.id, el: c.el, date: x.date, agent: x.agent });
    });
    live.forEach(c => { if (c.state === 'cancelled') return; margin.append(c.el); items.push({ kind: 'summons', id: c.id, anchor: c.id, el: c.el, date: TODAY, agent: c.agent, comp: c, live: true }); });
    A.agents.forEach(ag => ag.memory.interpretations.filter(it => it.target === CH.id).forEach(it => {
      const L = E.lights[it.agent];
      const el = h('div', { class: 'rep', 'data-agent': it.agent, 'data-id': it.id });
      const head = h('button', { class: 'rep-h', html: `${E.flare()}<span class="grade">Rep. ${it.date.slice(0, 4)}</span><span class="rep-t agent-voice">${E.esc(it.title)}</span><span class="conf">${it.confidence.toFixed(2)}</span>` });
      head.addEventListener('click', () => { el.classList.toggle('open'); layout(); });
      const body = h('div', { class: 'rep-b' }, h('span', { class: 'rule-v' }), h('div', { class: 'light-name', html: `<b>${L.name}</b> · ${L.code} · reported ${A.formatDate(it.date)}` }), h('p', { class: 'agent-voice', html: E.md(it.text) }), h('div', { class: 'xrefs' }, FS.brg(it.id, 'on its own sheet')));
      el.append(head, body); margin.append(el);
      items.push({ kind: 'report', id: it.id, el, date: it.date, agent: it.agent, first: true });
    }));
    // what has taken a bearing on this chapter: her own notes and entries
    const back = A.backlinks(CH.id).filter(b => ['annotation', 'memory'].includes(A.typeOf(b.from))).slice(0, 6);
    if (back.length) {
      const el = h('div', { class: 'note backs' }, h('div', { class: 'note-h', html: `<span class="dt" style="margin-left:0">bearings taken on this chapter</span>` }));
      const x = h('div', { class: 'xrefs' }); back.forEach(b => x.append(FS.brg(b.from))); el.append(x);
      margin.append(el); items.push({ kind: 'note', id: 'backs', el, date: '0', first: true, after: true });
    }
  }

  function anchorY(it) {
    const pr = plan.getBoundingClientRect();
    const node = it.anchor ? textEl.querySelector(`[data-ids~="${it.anchor}"]`) : null;
    let r = node ? node.getClientRects()[0] : null;
    if (!r) { const p = textEl.querySelector('p'); if (!p) return null; const rg = document.createRange(); rg.selectNodeContents(p); r = rg.getClientRects()[0] || p.getBoundingClientRect(); }
    return { y: r.top - pr.top, h: r.height };
  }
  function layout() {
    if (!CH || !root.classList.contains('on')) return;
    const lh = parseFloat(getComputedStyle(textEl).lineHeight) || 32;
    items.forEach(it => { const a = anchorY(it); it.y = a ? a.y : 0; });
    const order = { summons: 0, report: 1, note: 2 };
    const col = items.slice().sort((a, b) => a.y - b.y || order[a.kind] - order[b.kind]);
    const sc = margin.querySelector('.corrections');
    let floor = sc.offsetTop + sc.offsetHeight + 34;
    col.forEach(it => { const top = Math.max(it.y + 3, floor); it.el.style.top = top + 'px'; floor = top + it.el.offsetHeight + (it.kind === 'report' && !it.el.classList.contains('open') ? 5 : 16); });
    // flares in the gutter
    gutter.innerHTML = '';
    items.filter(i => i.agent && i.kind === 'summons').forEach(it => { const struck = it.comp && it.comp.state === 'struck'; gutter.append(h('div', { class: 'grow', style: { top: it.y + 'px', height: lh + 'px' }, html: `<span class="sd fl" data-agent="${it.agent}">${E.flare(struck ? 'struck' : '')}</span>` })); });
    const total = plan.scrollHeight; fracs = [...textEl.children].map(p => p.offsetTop / total);
    drawSea();
    onScroll(true);
  }
  // her fair sheet lies in a sound: a coast down the outer edge, pushed out into headlands wherever a light has
  // reported on her pages; where she stopped writing the land gives out and the paper goes on, clean.
  let seaKey = '';
  function drawSea() {
    const W = plan.clientWidth, H = plan.scrollHeight;
    const ys = items.filter(i => i.agent).map(i => i.y + 12);
    const key = [CH.id, W, H, ys.length, document.documentElement.dataset.cond].join('|'); if (key === seaKey) return; seaKey = key;
    const mr = margin.offsetLeft + margin.offsetWidth, room = W - mr;
    const nz = E.noise(E.hash(CH.id) + 3), wrote = textEl.offsetTop + textEl.offsetHeight;
    const promo = y => { let v = 0; for (const yy of ys) { const d = (y - yy) / 70; if (d > -4 && d < 4) v += Math.exp(-d * d / 2); } return Math.min(1.2, v); };
    const land = (x, y) => {
      const reach = Math.max(20, room - 90);
      const rx = W - 18 - (nz(4.4, y / 300) - .45) * 90 - promo(y) * reach * .8;
      const right = (x - rx) / 40 - (y > wrote ? (y - wrote) / 120 : 0);           // past her last line the coast is not yet drawn
      const top = .9 - Math.hypot((W - x) / 260, y / 120);
      return Math.max(right, top) + (nz(x / 80, y / 80) - .5) * 1.1 + (nz(x / 22 + 5, y / 22, 2) - .5) * .4 - 3 * E.clamp((mr + 70 - x) / 50, 0, 1);
    };
    sea.setAttribute('width', W); sea.setAttribute('height', H); sea.setAttribute('viewBox', `0 0 ${W} ${H}`);
    sea.innerHTML = '<g class="coastg">' + E.coast(W, H, land, { cell: 6, seed: E.hash(CH.id), tints: [-1.05, -.5], lines: 2 }) + '</g>';
  }
  function askLayout() { cancelAnimationFrame(layT); layT = requestAnimationFrame(layout); }

  // ── the section of the manuscript ─────────────────────────────────────────
  function drawSection() {
    const W = side.clientWidth - 8, rh = 18.5, x0 = 30, maxW = Math.max(...MS.chapters.map(c => c.words), 1), span = W - x0 - 34;
    let y = 30, o = '', pts = [], rowsY = {};
    const parts = MS.parts && MS.parts.length ? MS.parts : [{ n: null }];
    parts.forEach(p => {
      const chs = MS.chapters.filter(c => p.n == null || c.part === p.n);
      if (p.n != null) { o += `<text class="pt" x="${x0 + 8}" y="${y + 3}">${['I', 'II', 'III'][p.n - 1]} · ${E.esc(p.title)}</text>`; y += 15; }
      chs.forEach(c => {
        const cy = y + rh / 2, x = x0 + (c.words / maxW) * span, cur = c.id === CH.id;
        rowsY[c.id] = [x, cy];
        o += `<g class="row${cur ? ' cur' : ''}${c.words ? '' : ' blank'}" data-id="${c.id}"><rect x="0" y="${y}" width="${W}" height="${rh}" fill="transparent"/>` +
          `<text class="n" x="${x0 - 9}" y="${cy + 3.5}" text-anchor="end">${c.n}</text>` +
          (c.words ? `<line class="cast" x1="${x0}" y1="${cy}" x2="${E.f1(x)}" y2="${cy}"/><circle cx="${E.f1(x)}" cy="${cy}" r="${cur ? 2.3 : 1.4}"/><text class="sv" x="${E.f1(x + 6)}" y="${cy + 3.5}">${Math.round(c.words / 100)}${c.status === 'stalled' ? '<tspan class="stq" dx="3">st.</tspan>' : ''}</text>` : `<text class="sv blank" x="${x0 + 8}" y="${cy + 3.5}">unwritten</text>`) +
          (cur ? `<circle class="fixc" cx="${x0}" cy="${cy}" r="4"/>` : '') + `<title>${c.n} · ${E.esc(c.title)} — ${c.words.toLocaleString()} words, ${c.status}</title></g>`;
        if (c.words) pts.push({ p: [x, cy], st: c.status }); else pts.push(null);
        y += rh;
      });
      y += 7;
    });
    // the bed: firm where written; hachured where revised (surveyed in detail)
    let run = [];
    const flush = () => { if (run.length > 1) { o += `<path class="bed" d="${E.curveD(run.map(r => r.p), .5)}"/>`; const sm = E.chaikin(run.map(r => r.p), false, 3); let acc = 0;
        for (let i = 1; i < sm.length; i++) { const a = sm[i - 1], b = sm[i]; acc += Math.hypot(b[0] - a[0], b[1] - a[1]); if (acc > 4.2) { acc = 0; const k = Math.min(run.length - 1, Math.round(i / sm.length * (run.length - 1))); if (run[k].st === 'revised') o += `<line class="hch" x1="${E.f1(b[0])}" y1="${E.f1(b[1])}" x2="${E.f1(b[0] + 5)}" y2="${E.f1(b[1] + 2.4)}"/>`; } } } run = []; };
    pts.forEach(p => { if (p) run.push(p); else flush(); }); flush();
    // an agent's inferred pattern across chapters, overprinted in its own line
    let n = 0;
    A.discoveries.forEach(d => {
      if (d.status === 'dismissed' || n >= 2) return;
      const ids = [...new Set(d.nodes.map(x => x.ref))].filter(r => rowsY[r]);
      if (ids.length < 3 || ids.length !== new Set(d.nodes.map(x => x.ref)).size) return;
      n++;
      const dash = { claude: '6 4', codex: '1.5 3.5', antigravity: '7 3 1.5 3' }[d.agent];
      const P = ids.map(r => [rowsY[r][0] + 26, rowsY[r][1]]);
      o += `<g class="infer" data-d="${d.id}"><path d="${E.pathD(P)}" stroke-dasharray="${dash}"/>` +
        `<text x="${E.f1(P[1][0] + 8)}" y="${E.f1(P[1][1] + 3.5)}">${d.status === 'contested' ? 'P.D.' : d.status === 'new' ? 'Rep.' : 'P.A.'}</text><title>${E.esc(d.title)} — ${E.lights[d.agent].name}. ${E.esc(d.thesis)}</title></g>`;
    });
    o = `<line class="surf" x1="${x0}" y1="24" x2="${x0}" y2="${y - 4}"/>` + o;
    const svg = s('svg', { class: 'ms-section', width: W, height: y + 4, viewBox: `0 0 ${W} ${y + 4}` }); svg.innerHTML = o;
    svg.addEventListener('click', e => { const inf = e.target.closest('.infer'); if (inf) { FS.course(inf.dataset.d); return; } const g = e.target.closest('.row'); if (g) FS.go('#studio/' + g.dataset.id); });
    const cap = h('div', { class: 'sec-cap' }, h('div', { class: 'caps', text: 'Section of the manuscript' }), h('div', { class: 'ital', id: 'sec-hover', text: 'soundings in hundreds of words' }));
    svg.addEventListener('mouseover', e => { const g = e.target.closest('.row'); if (g) { const c = A.get(g.dataset.id); document.getElementById('sec-hover').textContent = `${c.n} · ${c.title}`; } });
    svg.addEventListener('mouseleave', () => { document.getElementById('sec-hover').textContent = 'soundings in hundreds of words'; });
    secBox.innerHTML = ''; secBox.append(cap, svg);
  }

  // ── tides: the months' work from the repository, and the present sitting from the keys ─
  function monthSeries() {
    const m = new Map();
    MS.chapters.forEach(c => { if (!c.lastEdited) return; const k = c.lastEdited.slice(0, 7); m.set(k, (m.get(k) || 0) + c.words); });
    const out = []; let [y, mo] = [2025, 7];
    while (y < 2026 || mo <= 12) { const k = y + '-' + String(mo).padStart(2, '0'); out.push({ k, v: m.get(k) || 0, mo, y }); mo++; if (mo > 12) { mo = 1; y++; } if (y > 2026) break; }
    return out;
  }
  function drawTide() {
    const W = side.clientWidth - 8, H = 96, x0 = 30, ser = monthSeries(), max = Math.max(...ser.map(x => x.v), 1);
    const sm = E.smoothSeries(ser.map(x => x.v), 1), X = i => x0 + i / (ser.length - 1) * (W - x0 - 6), Y = v => 44 - v / max * 34;
    let o = `<line class="surf" x1="${x0}" y1="44" x2="${W - 6}" y2="44"/>`;
    ser.forEach((x, i) => { o += `<line class="tk" x1="${X(i)}" y1="44" x2="${X(i)}" y2="${x.mo === 1 ? 50 : 47}"/>`; if (x.mo === 1 || i === 0 || i === ser.length - 1) o += `<text class="ax" x="${X(i)}" y="58" text-anchor="${i === 0 ? 'start' : i === ser.length - 1 ? 'end' : 'middle'}">${x.mo === 1 ? x.y : ['', 'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][x.mo]}</text>`; });
    o += `<path class="tide" d="${E.curveD(sm.map((v, i) => [X(i), Y(v)]), .5)}"/>`;
    const hi = sm.indexOf(Math.max(...sm)); o += `<text class="hw" x="${X(hi)}" y="${Y(sm[hi]) - 4}" text-anchor="middle">H.W. ${Math.round(ser[hi].v / 100)}</text>`;
    // the sitting: characters per three seconds, last three minutes, in pencil
    const n = 60, bs = buckets.slice(-n), bm = Math.max(12, ...bs);
    const sb = E.smoothSeries(bs.length ? bs : [0], 2);
    o += `<line class="surf2" x1="${x0}" y1="${H - 8}" x2="${W - 6}" y2="${H - 8}"/>`;
    if (bs.length > 1) o += `<path class="sit" d="${E.curveD(sb.map((v, i) => [x0 + (n - bs.length + i) / (n - 1) * (W - x0 - 6), H - 8 - v / bm * 22]), .5)}"/>`;
    const svg = s('svg', { class: 'tide-svg', width: W, height: H, viewBox: `0 0 ${W} ${H}` }); svg.innerHTML = o;
    tideBox.innerHTML = '';
    tideBox.append(h('div', { class: 'caps', text: 'Tides' }), h('div', { class: 'ital', text: 'words last worked, by month (hundreds)' }), svg, h('div', { class: 'ital sit-cap', text: bs.length > 1 ? 'this sitting: keys per three seconds' : 'this sitting: slack water' }));
  }
  function onInput() {
    FS.quiet();
    const len = (textEl.innerText || '').length, d = Math.abs(len - lastLen) || 1; lastLen = len;
    const now = Date.now(), slot = Math.floor(now / BUCKET);
    if (!buckets.slot) buckets.slot = slot;
    while (buckets.slot < slot) { buckets.push(0); buckets.slot++; }
    if (!buckets.length) buckets.push(0);
    buckets[buckets.length - 1] += d;
    const w = document.getElementById('st-words'); if (w) w.textContent = countWords().toLocaleString();
    askLayout();
    clearTimeout(tideT); tideT = setTimeout(drawTide, 250);
  }

  // ── @ at a sentence ───────────────────────────────────────────────────────
  function sentenceAtCaret() {
    const sel = getSelection(); if (!sel.rangeCount) return null;
    let rg = sel.getRangeAt(0); if (!textEl.contains(rg.commonAncestorContainer)) return null;
    const node = rg.startContainer.nodeType === 1 ? rg.startContainer : rg.startContainer.parentElement, p = node.closest('p'); if (!p) return null;
    if (!sel.isCollapsed) return { range: rg.cloneRange(), quote: sel.toString().replace(/\s+/g, ' ').trim() };
    // expand to the sentence around the caret. Works on the paragraph's whole text, so a caret after a space,
    // at the end of a line or between two marks still finds its sentence; if the caret sits after a full stop,
    // the sentence just finished is the one meant.
    const pre = document.createRange(); pre.selectNodeContents(p); pre.setEnd(rg.startContainer, rg.startOffset);
    const T = p.textContent; let at = Math.min(pre.toString().length, T.length);
    while (at > 0 && /\s/.test(T[at - 1])) at--;                       // caret after spaces: step back over them
    let a = at, z = at;
    while (a > 0 && !/[.!?\u201d"]\s$/.test(T.slice(Math.max(0, a - 2), a)) && !(/[.!?]/.test(T[a - 1]) && a < at)) a--;
    while (z < T.length && !/[.!?]/.test(T[z - 1] || '')) z++;
    if (z <= a) return null;
    const pos = k => { const w = document.createTreeWalker(p, NodeFilter.SHOW_TEXT); let n, c = 0, last = null;
      while ((n = w.nextNode())) { last = n; if (c + n.nodeValue.length >= k) return [n, k - c]; c += n.nodeValue.length; }
      return last ? [last, last.nodeValue.length] : [p, 0]; };
    while (a < z && /\s/.test(T[a])) a++;
    const r2 = document.createRange(); r2.setStart(...pos(a)); r2.setEnd(...pos(z));
    const q = r2.toString().replace(/\s+/g, ' ').trim();
    return q ? { range: r2, quote: q } : null;
  }
  function showLight(preset, forced) {
    const sn = forced || sentenceAtCaret(); if (!sn || !sn.quote) return null;
    const id = 'live-' + (live.length + 1) + '-' + Date.now() % 10000;
    let span = null;
    try { span = document.createElement('span'); span.className = 'ul-pending'; span.dataset.ids = id; sn.range.surroundContents(span); } catch (e) { span = null; }
    const rect = (span || sn.range).getBoundingClientRect();
    const c = new FS.Summons({ anchor: { ref: CH.id, quote: sn.quote }, surface: 'studio', onLayout: askLayout,
      onState: (st, agent, comp) => {
        const sp = textEl.querySelector(`[data-ids~="${comp.id}"]`);
        if (sp) { if (st === 'cancelled' || st === 'struck') { sp.replaceWith(...sp.childNodes); textEl.normalize(); } else sp.className = agent ? 'ul-' + agent : 'ul-pending'; }
        const it = items.find(i => i.id === comp.id); if (it) it.agent = agent;
        if (st === 'cancelled') { live = live.filter(x => x !== comp); buildMargin(); layout(); } else askLayout();
        if (st === 'reporting' || st === 'reported') requestAnimationFrame(() => FS.bringIntoView(comp.el, scroll));
      } });
    c.id = id; live.push(c);
    buildMargin(); layout();
    c.openAsk(preset || '@');
    requestAnimationFrame(() => { const er = c.el.getBoundingClientRect(); FS.fly.rule([rect.right + 2, rect.bottom - 4], [er.left - 4, er.top + 12], 'pencil', 380, 1300); });
    return c;
  }

  function onScroll(force) {
    const total = scroll.scrollHeight; here = [scroll.scrollTop / total, (scroll.scrollTop + scroll.clientHeight) / total];
    const mid = (scroll.scrollTop + scroll.clientHeight * .35) / total; let p = 1; for (let i = 0; i < fracs.length; i++) if (fracs[i] <= mid) p = i + 1;
    const moved = p !== curPara; curPara = p;
    if (FS.cur === view) { FS.border(); if (moved || force) document.getElementById('mg-pos').innerHTML = view.pos(); }
  }

  function load(id) {
    const c = A.get(id); if (!c) return;
    CH = c; MS = A.get(c.manuscriptId || FS.parentId(id));
    live.forEach(x => clearTimeout(x.timer)); live = []; buckets = [];
    renderTitle(); renderText(); buildMargin(); drawSection(); drawTide();
    scroll.scrollTop = 0; layout();
  }

  const view = {
    init(el) {
      root = el;
      side = h('div', { class: 'ms-side' }, secBox = h('div', { class: 'sec-box' }), tideBox = h('div', { class: 'tide-box' }));
      scroll = h('div', { class: 'scroll' });
      plan = h('div', { class: 'plan fair' });
      plan.append(
        sea = s('svg', { class: 'sea', 'aria-hidden': 'true' }),
        titleEl = h('header', { class: 'title-block' }),
        gutter = h('div', { class: 'gutter' }),
        textEl = h('article', { class: 'text hand', contenteditable: 'true', spellcheck: 'false' }),
        h('div', { class: 'unsurveyed', hidden: '' }),
        margin = h('aside', { class: 'margin' }),
        lines = s('svg', { class: 'leaders' }),
        h('footer', { class: 'colophon ital', html: 'Surveyed by I. Varley. Not corrected from reports.' }));
      scroll.append(plan); el.append(scroll, side);
      scroll.addEventListener('scroll', () => { FS.quiet(); requestAnimationFrame(() => onScroll()); }, { passive: true });
      textEl.addEventListener('input', onInput);
      textEl.addEventListener('keydown', e => {
        if (e.key === '@' && !e.ctrlKey && !e.metaKey) {
          // the @ is never written into her manuscript: it opens a summons, or (with no sentence to hang it on) says so
          e.preventDefault(); e.stopPropagation();
          let c = null; try { c = showLight('@'); } catch (err) { c = null; }
          if (!c) FS.say && FS.say('No sentence here to show a light on. Put the caret in one.');
        }
      });
      textEl.addEventListener('paste', e => { e.preventDefault(); document.execCommand('insertText', false, (e.clipboardData || window.clipboardData).getData('text/plain')); });
    },
    show(arg) {
      const parts = (arg || '').split('/');
      let id = arg && A.get(arg) ? arg : (parts.length >= 2 && A.get(parts[0] + '/' + parts[1]) ? parts[0] + '/' + parts[1] : null);
      const t = id ? A.typeOf(id) : null;
      if (t === 'manuscript') id = A.get(id).chapters.find(c => c.hasFullText).id;
      if (t === 'character') id = null;
      if (!id) id = CH ? CH.id : 'ms-unlit/07';
      if (!CH || CH.id !== id) load(id); else layout();
    },
    settled() { layout(); },
    recolor() { requestAnimationFrame(layout); },
    resize() { if (CH) { drawSection(); drawTide(); layout(); } },
    title() { return CH ? `${MS.title}, ${CH.n}` : 'studio'; },
    short() { return CH ? `${MS.title.replace(/^The /, '')} ${CH.n}` : 'The Fair Sheet'; },
    pos() { return CH ? `¶ ${curPara} of ${textEl.children.length} · ${countWords().toLocaleString()} words` : ''; },
    border() { if (!fracs.length) return {}; return { left: { div: [0].concat(fracs.slice(1), [1]), here } }; },
    key(e) {
      const lv = live.find(c => c.state === 'reported' || c.state === 'reporting');
      if (lv && lv.key(e)) return true;
      return false;
    },
    // for the tour: a summons at the sentence the record says she asked about
    demo(agent) {
      const x = A.summons.find(q => q.anchor.ref === CH.id && (!agent || q.agent === agent)); if (!x) return;
      hidden = new Set([x.id]); renderText(); buildMargin(); layout();
      const p = [...textEl.children].find(pp => pp.textContent.includes(x.anchor.quote)); if (!p) return;
      scroll.scrollTop = p.offsetTop - 260;
      const tw = document.createTreeWalker(p, NodeFilter.SHOW_TEXT); let n, rg = null;
      while ((n = tw.nextNode())) { const i = n.nodeValue.indexOf(x.anchor.quote); if (i >= 0) { rg = document.createRange(); rg.setStart(n, i); rg.setEnd(n, i + x.anchor.quote.length); break; } }
      if (!rg) return;
      const c = showLight(x.prompt, { range: rg, quote: x.anchor.quote });
      c.agent = x.agent; c.el.dataset.agent = x.agent; c.script = FS.scriptFor(CH.id, x.anchor.quote, x.agent);
      return c;
    },
  };
  FS.view('studio', view);
  FS.studio = view;
})();
