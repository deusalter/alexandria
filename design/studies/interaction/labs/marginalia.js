// A. The marginalia lab — eight commentary architectures over the same leaf of Moby-Dick ch. 42.
import { A, lab, h, esc, md, fmt, sigil, signed, segment, renderSegments, chapterNotes, LEAVES, leafBlocks, stack, relTop, relRect, choice, $, $$, WHO, roman } from '../lab.js';

const { T, notes: ALL } = chapterNotes();
const byId = new Map(ALL.map((n) => [n.id, n]));
const DENS = ['silent', 'marks', 'notes', 'full apparatus'];

/* ---------------------------------------------------------------- the shared model */
function model(state) {
  const leaf = LEAVES.find((l) => l.id === state.leaf) || LEAVES[2];
  const blocks = leafBlocks(T, leaf);
  const ids = new Set(blocks.map((b) => b.id));
  const items = state.density === 0 ? [] : ALL.filter((n) => ids.has(n.target))
    .sort((a, b) => blocks.findIndex((x) => x.id === a.target) - blocks.findIndex((x) => x.id === b.target) || a.start - b.start || (a.who === 'human' ? -1 : 1));
  items.forEach((it, i) => (it.n = i + 1));
  return { leaf, blocks, items, d: state.density };
}
/** what a note says at a density */
function words(it, d) {
  if (d <= 1) return '';
  if (d === 2) return it.short;
  return it.full;
}
const kindWord = { highlight: 'marked', note: 'note', crossref: 'cross-reference', objection: 'objection', question: 'question', gloss: 'gloss' };
function linksHTML(it) {
  if (!it.links?.length) return '';
  return `<span class="lnk">→ ${it.links.map((l) => esc(A.label(l) || l)).join('; ')}</span>`;
}
function noteBody(it, d, { lemma = false, num = true } = {}) {
  const w = words(it, d);
  const bare = !w;
  const lem = lemma ? `<span class="lemma">${esc(it.quote.length > 48 ? it.quote.slice(0, 46) + '…' : it.quote)}]</span> ` : '';
  const n = num ? `<span class="nn ink-${it.who}">${it.n}</span> ` : '';
  const body = bare ? `<span class="bare">${it.who === 'human' ? (it.kind === 'highlight' ? 'marked, without a word' : kindWord[it.kind]) : 'gloss'}</span>` : md(w);
  const conf = d === 3 && it.conf != null ? ` <span class="conf">confidence ${it.conf.toFixed(2)}</span>` : '';
  const lab = d === 3 && it.lab ? ` <span class="labtext" title="Written for this laboratory in the agent’s voice">lab text</span>` : '';
  return `${n}${lem}<span class="say ${it.who === 'human' ? 'hand' : ''}">${body}</span> ${signed(it.who, d === 3 ? it.date : null)}${conf}${lab}${d === 3 ? ' ' + linksHTML(it) : ''}`;
}
const primary = (ids) => {
  const its = ids.map((i) => byId.get(i)).filter(Boolean);
  return (its.find((x) => x.who === 'human') || its[0])?.who;
};

/** paragraphs of one block as HTML strings, with insert hooks at anchor starts/ends */
function blockParas(block, items, o = {}) {
  const out = []; let off = 0;
  for (const ptext of block.text.split('\n\n')) {
    const s = off, e = off + ptext.length;
    const rs = items.filter((it) => it.target === block.id && it.start < e && it.end > s)
      .map((it) => ({ id: it.id, start: Math.max(it.start, s) - s, end: Math.min(it.end, e) - s, it }));
    const em = (block.em || []).filter(([a, b]) => a < e && b > s).map(([a, b]) => [Math.max(a, s) - s, Math.min(b, e) - s]);
    let html = '';
    for (const sg of segment(ptext, rs, em)) {
      if (o.before) for (const r of rs) if (r.start === sg.start) html += o.before(r.it) || '';
      html += renderSegments([sg], o.deco || ((x) => ({ cls: o.underline === false ? '' : 'u-' + primary(x.ids) })));
      if (o.after) for (const r of rs) if (r.end === sg.end) html += o.after(r.it) || '';
    }
    out.push(html); off = e + 2;
  }
  return out;
}
const leafHead = (m) => `<header class="leafhead"><div class="folio">Moby-Dick · chapter 42 · The Whiteness of the Whale</div>
  <div class="leaftitle">${esc(m.leaf.title)} <span class="faint">· ${esc(m.leaf.note)}</span></div></header>`;
const blockLabel = (b) => `<span class="pn">${b.footnote ? '*' : '¶'}${b.footnote ? ' ' + esc(b.label) : b.n}</span>`;

/** hover/focus linking between notes [data-note] and anchors [data-ids] inside root */
function linkHover(ctx, root) {
  const light = (id, on) => {
    const it = byId.get(id); if (!it) return;
    $$(`[data-ids~="${id}"]`, root).forEach((a) => a.classList.toggle('lit-' + it.who, on));
    $$(`[data-note="${id}"]`, root).forEach((a) => a.classList.toggle('lit', on));
  };
  const find = (t) => t.closest?.('[data-note],[data-ids]');
  const ids = (el) => (el.dataset.note ? [el.dataset.note] : (el.dataset.ids || '').split(' ').filter(Boolean));
  let cur = [];
  const set = (el) => { cur.forEach((i) => light(i, false)); cur = el ? ids(el) : []; cur.forEach((i) => light(i, true)); };
  ctx.listen(root, 'mouseover', (e) => set(find(e.target)));
  ctx.listen(root, 'mouseleave', () => set(null));
  ctx.listen(root, 'focusin', (e) => set(find(e.target)));
  return set;
}
/** J/K stepping through notes in order; Enter expands where the architecture supports it */
function stepper(ctx, root, set, scroller) {
  let i = -1;
  ctx.keys((e, ed) => {
    if (ed) return;
    const list = $$('[data-note]', root).filter((n) => n.offsetParent && !n.classList.contains('dup'));
    if (!list.length) return;
    if (e.key === 'j' || e.key === 'k') {
      i = e.key === 'j' ? Math.min(list.length - 1, i + 1) : Math.max(0, i - 1);
      const el = list[i]; el.focus({ preventScroll: true }); set(el);
      const a = $(`[data-ids~="${el.dataset.note}"]`, root) || el;
      if (scroller) { const y = relTop(a, scroller); if (y < scroller.scrollTop + 60 || y > scroller.scrollTop + scroller.clientHeight - 120) scroller.scrollTo({ top: y - scroller.clientHeight / 3, behavior: 'smooth' }); }
      e.preventDefault();
    }
  });
}
function standard(ctx, build) {
  const run = () => { build(model(ctx.state)); };
  ctx.onState((k) => { if (k === 'leaf' || k === 'density') run(); });
  run();
}
const countNote = (m) => {
  const by = {}; m.items.forEach((x) => (by[x.who] = (by[x.who] || 0) + 1));
  return ['human', 'claude', 'codex', 'antigravity'].filter((w) => by[w]).map((w) => `${sigil(w)} ${by[w]}`).join('  ');
};

/* ================================================================ 1. keyed sidenotes */
function keyed(ctx) {
  ctx.el.innerHTML = `<div class="v-scroll"><div class="sheet keyed"><div class="col-text reading"></div><div class="col-margin"></div></div></div>`;
  const sc = $('.v-scroll', ctx.el), sheet = $('.sheet', ctx.el), tx = $('.col-text', ctx.el), mg = $('.col-margin', ctx.el);
  let m;
  const set = linkHover(ctx, sheet); stepper(ctx, sheet, set, sc);
  standard(ctx, (mm) => {
    m = mm;
    tx.innerHTML = leafHead(m) + m.blocks.map((b) => `<section class="blk ${b.footnote ? 'fn' : ''}" data-b="${b.id}">${blockLabel(b)}${blockParas(b, m.items, {
      after: (it) => `<sup class="key ink-${it.who}" data-key="${it.id}">${it.n}</sup>`,
    }).map((p) => `<p>${p}</p>`).join('')}</section>`).join('');
    mg.innerHTML = m.d >= 2 ? m.items.map((it) => `<div class="mnote w-${it.who}" data-note="${it.id}" tabindex="0">${noteBody(it, m.d)}</div>`).join('') : '';
    layout();
  });
  function layout() {
    if (!m) return;
    const items = $$('.mnote', mg).map((el) => {
      const k = $(`[data-key="${el.dataset.note}"]`, tx);
      return { el, want: k ? relTop(k, sheet) - 3 : 0 };
    });
    stack(items, { gap: 12, top: 0 });
  }
  ctx.observe(sheet, layout);
  ctx.status('Numerals on the page, words in the margin. J / K steps through the notes.');
}

/* ================================================================ 2. sign, lemma, scholion */
const SIGN = { highlight: '>', note: '>', objection: '÷', crossref: '※', question: '?', gloss: '>' };
const SIGN_NAME = { '>': 'diple: noteworthy', '÷': 'obelos: doubted', '※': 'asteriskos: elsewhere too', '?': 'asked' };
function signs(ctx) {
  ctx.el.innerHTML = `<div class="v-scroll"><div class="sheet signs"><div class="gutter"></div><div class="col-text reading"></div><div class="scholia"></div></div></div>`;
  const sc = $('.v-scroll', ctx.el), sheet = $('.sheet', ctx.el), gut = $('.gutter', ctx.el), tx = $('.col-text', ctx.el), sch = $('.scholia', ctx.el);
  let m;
  const set = linkHover(ctx, sheet); stepper(ctx, sheet, set, sc);
  standard(ctx, (mm) => {
    m = mm;
    tx.innerHTML = leafHead(m) + m.blocks.map((b) => `<section class="blk ${b.footnote ? 'fn' : ''}">${blockLabel(b)}${blockParas(b, m.items, {
      deco: (sg) => ({ cls: 'quiet' }), before: (it) => `<span class="sgn-at" data-at="${it.id}"></span>`,
    }).map((p) => `<p>${p}</p>`).join('')}</section>`).join('');
    sch.innerHTML = m.d >= 2 ? `<div class="sch-head sc">Scholia</div>` + m.items.map((it) =>
      `<div class="schol w-${it.who}" data-note="${it.id}" tabindex="0"><span class="sg ink-${it.who}">${SIGN[it.kind]}</span> ${noteBody(it, m.d, { lemma: true, num: false })}</div>`).join('') : '';
    layout();
  });
  function layout() {
    if (!m) return;
    gut.innerHTML = '';
    const rows = new Map();
    for (const it of m.items) {
      const at = $(`[data-at="${it.id}"]`, tx); if (!at) continue;
      const r = at.getClientRects()[0] || at.getBoundingClientRect();
      const y = Math.round(r.top - sheet.getBoundingClientRect().top);
      const key = [...rows.keys()].find((k) => Math.abs(k - y) < 8) ?? y;
      if (!rows.has(key)) rows.set(key, []);
      rows.get(key).push(it);
    }
    for (const [y, its] of rows) {
      const row = h(`<div class="sgnrow" style="top:${y}px"></div>`);
      its.forEach((it) => row.appendChild(h(`<button class="sgn ink-${it.who} ${it.who !== 'human' ? 'agent' : ''}" data-note="${it.id}" title="${esc(SIGN_NAME[SIGN[it.kind]])} · ${esc(WHO[it.who].short)}">${SIGN[it.kind]}${it.who !== 'human' ? `<i>${sigil(it.who, 6)}</i>` : ''}</button>`)));
      gut.appendChild(row);
    }
  }
  ctx.observe(sheet, layout);
  ctx.listen(gut, 'click', (e) => {
    const b = e.target.closest('.sgn'); if (!b) return;
    const s = $(`.schol[data-note="${b.dataset.note}"]`, sch); if (s) { s.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); s.focus({ preventScroll: true }); }
  });
  ctx.status('While reading only the signs show: > noteworthy · ÷ doubted · ※ elsewhere too · ? asked. Agent signs carry their seal.');
}

/* ================================================================ 3. nested frame */
function frame(ctx) {
  ctx.el.innerHTML = `<div class="v-scroll"><div class="sheet frame">
    <div class="ring r-hum-top"></div>
    <div class="ring r-claude"></div><div class="island reading"></div><div class="ring r-codex"></div>
    <div class="ring r-anti"></div><div class="ring r-hum-bot"></div></div></div>`;
  const sc = $('.v-scroll', ctx.el), sheet = $('.sheet', ctx.el), isl = $('.island', ctx.el);
  const set = linkHover(ctx, sheet); stepper(ctx, sheet, set, sc);
  const ringLabel = { human: 'Ines · the outer frame', claude: 'Claude · inner left', codex: 'Codex · inner right', antigravity: 'Antigravity · beneath' };
  standard(ctx, (m) => {
    sheet.dataset.d = m.d;
    isl.innerHTML = leafHead(m) + m.blocks.map((b) => `<section class="blk ${b.footnote ? 'fn' : ''}">${blockLabel(b)}${blockParas(b, m.items, {
      after: (it) => `<sup class="key ink-${it.who}" data-key="${it.id}">${it.n}</sup>`,
    }).map((p) => `<p>${p}</p>`).join('')}</section>`).join('');
    const fill = (sel, who, list) => {
      const el = $(sel, sheet);
      if (!m.d) { el.innerHTML = ''; return; }
      el.innerHTML = `<div class="ringname sc ink-${who}">${sigil(who)} ${ringLabel[who]}</div>` + (m.d === 1
        ? `<div class="keys-only">${list.map((it) => `<span class="ink-${who}" data-note="${it.id}" tabindex="0">${it.n}</span>`).join(' · ') || '<span class="faint">—</span>'}</div>`
        : list.map((it) => `<div class="fnote" data-note="${it.id}" tabindex="0">${noteBody(it, m.d)}</div>`).join('') || `<div class="faint empty">nothing on this leaf</div>`);
    };
    const hum = m.items.filter((x) => x.who === 'human');
    const half = Math.ceil(hum.length / 2);
    fill('.r-hum-top', 'human', hum.slice(0, half));
    fill('.r-hum-bot', 'human', hum.slice(half));
    $('.r-hum-bot .ringname', sheet)?.remove();
    fill('.r-claude', 'claude', m.items.filter((x) => x.who === 'claude'));
    fill('.r-codex', 'codex', m.items.filter((x) => x.who === 'codex'));
    fill('.r-anti', 'antigravity', m.items.filter((x) => x.who === 'antigravity'));
  });
  ctx.status('Position is identity: the place on the page says who is speaking. Each ring belongs to one reader and is never shared.');
}

/* ================================================================ 4. the iceberg */
function iceberg(ctx) {
  ctx.el.innerHTML = `<div class="berg"><div class="above"><div class="reading article"></div></div>
    <div class="waterline"><span class="sc">Remarks</span><span class="wl-count"></span></div>
    <div class="below"><div class="rcol rc-h"><div class="rhead sc">${sigil('human')} Ines’s remarks</div><div class="rlist"></div></div>
    <div class="rcol rc-a"><div class="rhead sc">${sigil('claude')} ${sigil('codex')} ${sigil('antigravity')} The agents’ remarks</div><div class="rlist"></div></div></div></div>`;
  const berg = $('.berg', ctx.el), above = $('.above', ctx.el), art = $('.article', ctx.el), lh = $('.rc-h .rlist', ctx.el), la = $('.rc-a .rlist', ctx.el);
  const L = (n) => { let s = ''; n--; do { s = String.fromCharCode(65 + (n % 26)) + s; n = Math.floor(n / 26) - 1; } while (n >= 0); return s; };
  const set = linkHover(ctx, berg);
  let m;
  standard(ctx, (mm) => {
    m = mm;
    berg.style.setProperty('--above', ['100%', '62%', '36%', '24%'][m.d]);
    art.innerHTML = leafHead(m) + m.blocks.map((b) => `<section class="blk ${b.footnote ? 'fn' : ''}">${blockLabel(b)}${blockParas(b, m.items, {
      after: (it) => `<a class="rk ink-${it.who}" href="#" data-key="${it.id}">(${L(it.n)})</a>`,
    }).map((p) => `<p>${p}</p>`).join('')}</section>`).join('');
    const rem = (it) => `<div class="remark" data-note="${it.id}" tabindex="0"><span class="rl ink-${it.who}">(${L(it.n)})</span> ${noteBody(it, Math.max(2, m.d), { num: false, lemma: true })}</div>`;
    lh.innerHTML = m.items.filter((x) => x.who === 'human').map(rem).join('');
    la.innerHTML = m.items.filter((x) => x.who !== 'human').map(rem).join('');
    $('.wl-count', ctx.el).innerHTML = m.d ? ` ${countNote(m)}` : '';
  });
  // the remarks follow the article: whichever key is first in view brings its remark up
  let syncing = false;
  ctx.listen(above, 'scroll', () => {
    if (syncing || !m || !m.d) return;
    const top = above.getBoundingClientRect().top;
    const k = $$('.rk', art).find((a) => a.getBoundingClientRect().top > top + 30);
    if (!k) return;
    for (const list of [lh, la]) {
      const it = byId.get(k.dataset.key);
      const first = $$('.remark', list).find((r) => byId.get(r.dataset.note).n >= it.n);
      if (first) list.scrollTo({ top: first.offsetTop - list.offsetTop - 4, behavior: 'smooth' });
    }
  });
  ctx.listen(art, 'click', (e) => {
    const k = e.target.closest('.rk'); if (!k) return; e.preventDefault();
    const r = $(`.remark[data-note="${k.dataset.key}"]`, berg); if (r) { r.parentElement.scrollTo({ top: r.offsetTop - r.parentElement.offsetTop - 4, behavior: 'smooth' }); r.focus({ preventScroll: true }); set(r); }
  });
  ctx.keys((e, ed) => {
    if (ed) return;
    const d = ctx.state.density;
    if (e.key === 'ArrowDown' && e.shiftKey) { e.preventDefault(); ctx.state.__set('density', Math.min(3, d + 1)); }
    if (e.key === 'ArrowUp' && e.shiftKey) { e.preventDefault(); ctx.state.__set('density', Math.max(0, d - 1)); }
  });
  ctx.status('The rule is a waterline: the book above, readings below, one column per kind of reader. Density raises the water.');
}

/* ================================================================ 5. interlinear with eyebrow */
function interlinear(ctx) {
  ctx.el.innerHTML = `<div class="v-scroll"><div class="sheet inter"><div class="col-text reading"></div></div></div>`;
  const sc = $('.v-scroll', ctx.el), sheet = $('.sheet', ctx.el), tx = $('.col-text', ctx.el);
  const set = linkHover(ctx, sheet); stepper(ctx, sheet, set, sc);
  const open = new Set();
  let m;
  const draw = () => {
    tx.innerHTML = leafHead(m) + m.blocks.map((b) => {
      const hum = m.items.filter((x) => x.target === b.id && x.who === 'human');
      const brow = m.d === 0 || !hum.length ? '' : m.d === 1
        ? `<div class="eyebrow marks">${hum.map((it) => `<span class="ink-human" data-note="${it.id}" tabindex="0">${sigil('human')}</span>`).join(' ')}</div>`
        : `<div class="eyebrow">${hum.map((it) => `<span class="brow" data-note="${it.id}" tabindex="0">${noteBody(it, m.d, { lemma: true, num: false })}</span>`).join('')}</div>`;
      return `<section class="blk ${b.footnote ? 'fn' : ''}">${blockLabel(b)}${brow}${blockParas(b, m.items, {
        after: (it) => {
          if (it.who === 'human') return '';
          const expanded = m.d >= 2 || open.has(it.id);
          return expanded
            ? `<span class="split w-${it.who}" data-note="${it.id}" tabindex="0"><span class="sp-in">${md(words(it, Math.max(2, m.d)))} ${signed(it.who)}</span></span>`
            : `<button class="split-mark ink-${it.who}" data-open="${it.id}" data-note="${it.id}" aria-label="open ${esc(WHO[it.who].short)}’s gloss">〔${sigil(it.who, 7)}〕</button>`;
        },
      }).map((p) => `<p>${p}</p>`).join('')}</section>`;
    }).join('');
  };
  standard(ctx, (mm) => { m = mm; open.clear(); draw(); });
  ctx.listen(tx, 'click', (e) => { const b = e.target.closest('[data-open]'); if (!b) return; open.add(b.dataset.open); draw(); const s = $(`.split[data-note="${b.dataset.open}"]`, tx); s?.focus({ preventScroll: true }); });
  ctx.status('Agent glosses are set half-size in a split column inside the line they answer; her remarks ride in the eyebrow above each paragraph.');
}

/* ================================================================ 6. drifting columns */
function drift(ctx) {
  ctx.el.innerHTML = `<div class="v-scroll"><div class="sheet drift"><div class="dhead"><div class="sc dl">${sigil('human')} Ines</div><div></div><div class="sc dr">the agents ${sigil('claude')} ${sigil('codex')} ${sigil('antigravity')}</div></div><div class="rows"></div></div></div>`;
  const sc = $('.v-scroll', ctx.el), sheet = $('.sheet', ctx.el), rows = $('.rows', ctx.el);
  const set = linkHover(ctx, sheet); stepper(ctx, sheet, set, sc);
  standard(ctx, (m) => {
    $('.dhead', sheet).insertAdjacentHTML('afterbegin', '');
    rows.innerHTML = `<div class="drow head"><div></div><div class="dtext reading">${leafHead(m)}</div><div></div></div>` + m.blocks.map((b) => {
      const its = m.items.filter((x) => x.target === b.id);
      const hw = its.filter((x) => x.who === 'human').reduce((s, x) => s + 1 + (m.d >= 2 ? (words(x, m.d).length / 120) : 0), 0);
      const aw = its.filter((x) => x.who !== 'human').reduce((s, x) => s + 1 + (m.d >= 2 ? (words(x, m.d).length / 120) : 0), 0);
      const pull = m.d === 0 ? 0 : Math.max(-1, Math.min(1, (aw - hw) / 3));
      const note = (it) => `<div class="dnote w-${it.who}" data-note="${it.id}" tabindex="0">${m.d === 1 ? `<span class="nn ink-${it.who}">${it.n}</span> ${signed(it.who)}` : noteBody(it, m.d)}</div>`;
      return `<div class="drow" style="--pull:${pull.toFixed(3)}">
        <div class="dside left">${m.d ? its.filter((x) => x.who === 'human').map(note).join('') : ''}</div>
        <div class="dtext reading"><div class="dmove">${blockLabel(b)}${blockParas(b, m.items, { after: (it) => `<sup class="key ink-${it.who}">${it.n}</sup>` }).map((p) => `<p>${p}</p>`).join('')}
          ${m.d && Math.abs(pull) > .05 ? `<div class="pullnote">${pull < 0 ? '← pulled toward Ines' : 'pulled toward the agents →'}</div>` : ''}</div></div>
        <div class="dside right">${m.d ? its.filter((x) => x.who !== 'human').map(note).join('') : ''}</div></div>`;
    }).join('');
  });
  ctx.status('The left column is always hers, the right always the agents’. The text drifts toward whoever is pulling at that paragraph: the meander is a portrait of the argument.');
}

/* ================================================================ 7. accreting slips */
function slips(ctx) {
  ctx.el.innerHTML = `<div class="v-scroll"><div class="sheet slips"><div class="col-text reading"></div><div class="col-margin"></div></div></div>`;
  const sc = $('.v-scroll', ctx.el), sheet = $('.sheet', ctx.el), tx = $('.col-text', ctx.el), mg = $('.col-margin', ctx.el);
  const set = linkHover(ctx, sheet);
  const fanned = new Set();
  let m;
  const confirms = { 'cx-g-fn1': 'a-006', 'cl-g-15': 'a-011', 'cl-i-01': 'a-005' };
  standard(ctx, (mm) => {
    m = mm; fanned.clear();
    if (m.d === 3) m.blocks.forEach((b) => fanned.add(b.id));
    tx.innerHTML = leafHead(m) + m.blocks.map((b) => `<section class="blk ${b.footnote ? 'fn' : ''}" data-b="${b.id}">${blockLabel(b)}${blockParas(b, m.items, {
      after: (it) => `<sup class="key ink-${it.who}" data-key="${it.id}">${it.n}</sup>`,
    }).map((p) => `<p>${p}</p>`).join('')}</section>`).join('');
    draw();
  });
  function draw() {
    if (!m) return;
    mg.innerHTML = m.blocks.map((b) => {
      const its = m.items.filter((x) => x.target === b.id);
      if (!its.length) return '';
      const hum = its.filter((x) => x.who === 'human');
      const ag = its.filter((x) => x.who !== 'human').sort((a, b2) => a.date.localeCompare(b2.date));
      const label = hum.length ? `<div class="label-fixed" data-for="${b.id}">${hum.map((it) => `<div class="lab-line" data-note="${it.id}" tabindex="0">${m.d === 1 ? `<span class="nn ink-human">${it.n}</span> <span class="date">${fmt(it.date)}</span>` : noteBody(it, Math.max(2, m.d))}${m.d === 3 ? '' : ''}</div>`).join('')}<div class="fixed-tag sc">her label · fixed</div></div>` : '';
      const pile = ag.length ? `<div class="pile ${fanned.has(b.id) ? 'fan' : ''}" data-pile="${b.id}" tabindex="0" role="button" aria-expanded="${fanned.has(b.id)}">${ag.map((it, i) => {
        const conf = confirms[it.id];
        return `<div class="slip w-${it.who}" style="--i:${i};--k:${ag.length - 1 - i}" data-note="${it.id}">
        <div class="slip-head"><span class="sc ink-${it.who}">${sigil(it.who)} ${conf ? 'conf. !' : 'det.'} ${esc(WHO[it.who].short)}</span> <span class="date">${fmt(it.date)}</span></div>
        ${m.d >= 2 ? `<div class="slip-body">${md(words(it, m.d))}${conf ? ` <span class="conf-on">agrees with her note ${byId.get(conf)?.n ?? ''}</span>` : ''}</div>` : ''}</div>`;
      }).join('')}<p class="pile-hint">${fanned.has(b.id) ? 'restack' : `${ag.length} slip${ag.length > 1 ? 's' : ''} · lift`}</p></div>` : '';
      return `<div class="slipgroup" data-group="${b.id}">${label}${pile}</div>`;
    }).join('');
    layout();
  }
  function layout() {
    if (!m) return;
    const items = $$('.slipgroup', mg).map((el) => {
      const first = m.items.find((x) => x.target === el.dataset.group);
      const k = first && $(`[data-key="${first.id}"]`, tx);
      return { el, want: k ? relTop(k, sheet) - 16 : 0 };
    });
    stack(items, { gap: 18 });
  }
  ctx.observe(sheet, layout);
  const toggle = (id) => { fanned.has(id) ? fanned.delete(id) : fanned.add(id); draw(); $(`[data-pile="${id}"]`, mg)?.focus({ preventScroll: true }); };
  ctx.listen(mg, 'click', (e) => { const p = e.target.closest('[data-pile]'); if (p) toggle(p.dataset.pile); });
  ctx.keys((e, ed) => {
    if (ed) return;
    const p = document.activeElement?.closest?.('[data-pile]');
    if ((e.key === 'Enter' || e.key === ' ') && p) { e.preventDefault(); toggle(p.dataset.pile); }
    if (e.key === 'Escape' && fanned.size) { fanned.clear(); draw(); }
    if (e.key === 'j' || e.key === 'k') {
      const piles = $$('[data-pile]', mg); if (!piles.length) return;
      let i = piles.indexOf(document.activeElement); i = e.key === 'j' ? Math.min(piles.length - 1, i + 1) : Math.max(0, i - 1);
      piles[i].focus({ preventScroll: true }); piles[i].scrollIntoView({ block: 'center', behavior: 'smooth' });
    }
  });
  ctx.status('Every reading is a dated, signed slip glued at one edge. Slips overlap each other, never the text, never her label. Click a pile (or Enter) to lift it.');
}

/* ================================================================ 8. positional dots */
const CORNER = { claude: 'tl', codex: 'tr', antigravity: 'br', human: 'bl' };
function dots(ctx) {
  ctx.el.innerHTML = `<div class="dotwrap"><div class="v-scroll dscroll"><div class="sheet dots"><div class="col-text reading"></div>
    <aside class="dot-key"><div class="sc faint">the one scheme</div><div class="dk-word"><span class="dk tl"></span><span class="dk tr"></span><span class="dk bl"></span><span class="dk br"></span>word</div>
    <div class="dk-l tl">Claude</div><div class="dk-l tr">Codex</div><div class="dk-l bl">Ines</div><div class="dk-l br">Antigravity</div>
    <p class="hint">No colour, no words: the corner alone says who has touched a word. Hover or Tab to a dot to read it in the footline.</p></aside></div></div>
    <div class="footline"><span class="fl-empty faint">The footline: the note of the dot in focus appears here, below the page, never over it.</span></div></div>`;
  const sheet = $('.sheet', ctx.el), tx = $('.col-text', ctx.el), foot = $('.footline', ctx.el), sc = $('.dscroll', ctx.el);
  let m;
  standard(ctx, (mm) => {
    m = mm;
    tx.innerHTML = leafHead(m) + m.blocks.map((b) => `<section class="blk ${b.footnote ? 'fn' : ''}">${blockLabel(b)}${blockParas(b, m.items, {
      underline: false,
      deco: () => ({ cls: 'dotted' }),
      before: (it) => (CORNER[it.who][1] === 'l' ? `<span class="okt ${CORNER[it.who]}" data-note="${it.id}" tabindex="0"></span>` : ''),
      after: (it) => (CORNER[it.who][1] === 'r' ? `<span class="okt ${CORNER[it.who]}" data-note="${it.id}" tabindex="0"></span>` : ''),
    }).map((p) => `<p>${p}</p>`).join('')}${m.d === 3 ? apparatus(b) : ''}</section>`).join('');
    showFoot(null);
  });
  function apparatus(b) {
    const its = m.items.filter((x) => x.target === b.id); if (!its.length) return '';
    return `<div class="app">${its.map((it) => `<div class="app-l"><span class="okt-mini ${CORNER[it.who]}"></span> ${noteBody(it, 3, { lemma: true, num: false })}</div>`).join('')}</div>`;
  }
  function showFoot(id) {
    $$('.okt.on', tx).forEach((x) => x.classList.remove('on'));
    $$('.anc.lit', tx).forEach((x) => x.classList.remove('lit'));
    if (!id || !m.d) { foot.innerHTML = `<span class="fl-empty faint">${m.d ? 'The footline: the note of the dot in focus appears here, below the page, never over it.' : 'Silent: no dots.'}</span>`; return; }
    const it = byId.get(id);
    $$(`.okt[data-note="${id}"]`, tx).forEach((x) => x.classList.add('on'));
    $$(`[data-ids~="${id}"]`, tx).forEach((x) => x.classList.add('lit'));
    foot.innerHTML = `<span class="okt-mini ${CORNER[it.who]}"></span> ${m.d === 1 ? `<span class="lemma">${esc(it.quote)}]</span> ${signed(it.who, it.date)} <span class="faint">— raise the density to read it</span>` : noteBody(it, Math.max(2, m.d), { lemma: true, num: false })}`;
  }
  ctx.listen(tx, 'mouseover', (e) => { const d = e.target.closest('.okt'); if (d) showFoot(d.dataset.note); });
  ctx.listen(tx, 'focusin', (e) => { const d = e.target.closest('.okt'); if (d) showFoot(d.dataset.note); });
  ctx.keys((e, ed) => {
    if (ed || (e.key !== 'j' && e.key !== 'k')) return;
    const list = $$('.okt', tx); if (!list.length) return;
    let i = list.indexOf(document.activeElement); i = e.key === 'j' ? Math.min(list.length - 1, i + 1) : Math.max(0, i - 1);
    list[i].focus({ preventScroll: true }); list[i].scrollIntoView({ block: 'center', behavior: 'smooth' }); e.preventDefault();
  });
  ctx.status('Okototen: one fixed scheme of corner dots. J / K moves from dot to dot.');
}

/* ================================================================ the lab */
const L = lab({
  letter: 'A', id: 'marginalia', title: 'The marginalia lab',
  question: 'Twenty-one of her notes over fifteen years and eleven agent glosses on one chapter of Moby-Dick: how should four hands live around a text that must still be read for hours? Same leaf, same notes, same provenances — eight architectures.',
  state: { leaf: 'III', density: 2 },
  bar(bar, s) {
    s.state.__set = (k, v) => { s.set(k, v); setD(v); };
    choice(bar, 'Leaf', LEAVES.map((l) => ({ value: l.id, label: l.id, html: `${l.id}` })), s.state.leaf, (v) => s.set('leaf', v));
    const g = h(`<span class="grp"><span class="lbl">Density</span><input type="range" min="0" max="3" step="1" value="${s.state.density}" aria-label="Density"><span class="dname"></span></span>`);
    bar.appendChild(g);
    const r = $('input', g), dn = $('.dname', g);
    const setD = (v) => { r.value = v; dn.textContent = DENS[v]; };
    setD(s.state.density);
    r.addEventListener('input', () => { s.set('density', +r.value); setD(+r.value); });
    bar.appendChild(h(`<span class="grp hint"><kbd>J</kbd> <kbd>K</kbd> step · <kbd>,</kbd> <kbd>.</kbd> density · <kbd>1</kbd>–<kbd>4</kbd> leaf</span>`));
    window.addEventListener('keydown', (e) => {
      if (e.altKey || e.ctrlKey || e.metaKey) return;
      if (/^(INPUT|TEXTAREA)$/.test(document.activeElement?.tagName) && document.activeElement.type !== 'range') return;
      if (e.key === ',' || e.key === '.') { const v = Math.max(0, Math.min(3, s.state.density + (e.key === '.' ? 1 : -1))); s.set('density', v); setD(v); }
      if (/^[1-4]$/.test(e.key)) { const l = LEAVES[+e.key - 1]; s.set('leaf', l.id); $$('[data-val]', bar).forEach((b) => b.setAttribute('aria-pressed', b.dataset.val === l.id)); }
    });
  },
  verdictNote: 'All eight read the same population: her verbatim annotations from the corpus, the agents’ corpus interpretations on the chapter, and five glosses written for this lab in the agents’ voices (flagged “lab text” at full density). Codex’s counts are computed live from the text.',
  variants: [
    { id: 'keyed', title: 'Keyed sidenotes', mount: keyed,
      good: 'The calmest page that still says something: a numeral is cheap to skip and exact to follow.',
      bad: 'One margin for four voices; provenance rests entirely on ink and signature, and dense leaves push notes far from their numerals.',
      strengths: 'Low noise; exact pointers; notes stay in reading order; trivially reflows.', weaknesses: 'All hands share one margin — position says nothing about who. Collisions displace notes downward on dense leaves (¶26).', best: 'The default Reader with notes at “sparse”.', breaks: 'More than ~6 notes per paragraph; long agent glosses push their neighbours off their lines.' },
    { id: 'signs', title: 'Sign, lemma, scholion', mount: signs,
      good: 'The hyperfocus pattern: while reading only small signs show, and the sign says what kind of attention a line got.',
      bad: 'A vocabulary to learn, and the scholia are not beside their lines: you read by lemma, not by position.',
      strengths: 'Quietest page with real information (kind + hand) at a glance; the scholia column reads as a commentary in its own right.', weaknesses: 'Signs must be learned; overlapping anchors stack several signs on one line; lemmas repeat words.', best: 'Hours of reading with the apparatus kept to one side; study sessions that read the scholia straight through.', breaks: 'If the sign set grows beyond five or six, or agents invent their own signs.' },
    { id: 'frame', title: 'The nested frame', mount: frame,
      good: 'Provenance is pure position: Claude always inner-left, Codex inner-right, Antigravity beneath, Ines in the outer frame.',
      bad: 'Rings eat width; on a 1440 screen the island must narrow or the rings must thin, and notes are far from their anchors.',
      strengths: 'Unmistakable authorship even in greyscale; each voice reads as a continuous commentary.', weaknesses: 'Spatially distant from anchors; uneven voices leave empty rings; collapses badly below 1300px.', best: 'Study mode on a big monitor; comparing what each agent said about one leaf.', breaks: 'When one ring is empty and another overflows (the ring sizes are fixed by identity, not by need).' },
    { id: 'iceberg', title: 'The iceberg', mount: iceberg,
      good: 'Examination: a few lines of text over a sea of lettered remarks that follow you as you scroll.',
      bad: 'Hostile to sustained reading; at full density the book is reduced to a window.',
      strengths: 'Two parallel columns (hers / theirs) read as an argument; the waterline is an honest density control.', weaknesses: 'Text loses the page; synced scrolling can surprise.', best: 'Examining a discovery or a contested passage; the agents’ dossier on one paragraph.', breaks: 'For reading a whole chapter — nobody reads Bayle straight through.' },
    { id: 'interlinear', title: 'Interlinear & eyebrow', mount: interlinear,
      good: 'Agent glosses sit inside the line they answer, at half size, so nothing has to be looked up.',
      bad: 'It breaks the line: the eye must step over every gloss, so it is the noisiest page here.',
      strengths: 'Zero distance between word and gloss; her remarks have a reserved place (the eyebrow) that agents can never enter.', weaknesses: 'Destroys the measure and the rhythm of the paragraph; collapsed brackets help but still interrupt.', best: 'Close study of a single difficult sentence (¶3); philology with Codex.', breaks: 'At any density above “marks” for ordinary reading.' },
    { id: 'drift', title: 'Drifting columns', mount: drift,
      good: 'The page shape is a portrait of the argument: you see who is pulling at which paragraph before reading a word.',
      bad: 'A moving text column is tiring and anti-typographic; only for workshop sessions.',
      strengths: 'Hers left, theirs right, always; the meander is honest data (net weight of notes per paragraph).', weaknesses: 'Shifting left edge costs the reader the return sweep; long notes stretch rows.', best: 'Writing Studio workshop mode — seeing where agents crowd a draft.', breaks: 'When notes outnumber the text: rows become note-length and the text floats.' },
    { id: 'slips', title: 'Accreting slips', mount: slips,
      good: 'History is visible as a pile: her label fixed, agent determinations dated and signed above it, liftable, never covering text.',
      bad: 'A pile hides content by design; reading every slip takes clicks.',
      strengths: 'Chronology and agreement (“conf. !”) without a thread; her words are never displaced by a machine’s.', weaknesses: 'Requires interaction to read; piles grow tall on old passages.', best: 'Passages with a long interpretive history; agent hypotheses about a passage.', breaks: 'When agents produce many small slips (noise accretes as fast as sense).' },
    { id: 'dots', title: 'Positional dots', mount: dots,
      good: 'The lightest possible trace: four corners, one scheme, readable without colour.',
      bad: 'Says who, never what; every reading of content needs a focus action, and the scheme must never grow.',
      strengths: 'Nearly invisible; survives greyscale and every colour deficiency; no margin needed at all.', weaknesses: 'Tiny targets; overlapping anchors crowd one corner; meaning by kind is impossible.', best: 'A narrow-window or mobile reader; “has anyone touched this?” at a glance.', breaks: 'If anyone adds a fifth meaning (Heian Japan had two hundred schemes).' },
  ],
});
