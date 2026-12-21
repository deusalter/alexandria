// F. Discovery — how an agent's found connection is put in front of her, and how she answers it.
// Four presentations of the same real discoveries: aligned synopsis, triptych, an interval whose gap
// she writes in before the agent's reading is shown, and a trail she can contest hop by hop.
// Each shows the archive's own evidence (shared words, shared motifs, direct links), so an
// over-reaching discovery looks thin before anyone says so.
import { A, SPEED, esc, md, fmt, h, $, $$, lab, WHO, sigil, signed, stream } from '../lab.js';

const IDS = ['d-28', 'd-30', 'd-01', 'd-16', 'd-17'];
const DISC = IDS.map((id) => A.get(id));
const NOTE = { 'd-28': 'new yesterday', 'd-30': 'new this morning', 'd-01': 'kept, 2025', 'd-16': 'contested, 2025', 'd-17': 'dismissed: an over-reach' };

/* ------------------------------------------------------------------ evidence from the archive itself */
const STOP = new Set('the and that this with from have they them their there which what when were been into upon only than then thus very such some more most over said says will would could should about after before because while where your yours mine ours ever even also each other those these being does done like just much many itself himself herself nothing anything something every whole same once here what whom whose whether though although'.split(' '));
const content = (s) => (String(s).toLowerCase().match(/[a-z’']{4,}/g) || []).map((w) => w.replace(/’s$|'s$/, '')).filter((w) => !STOP.has(w));
function nodeCtx(n) {
  const t = String(A.textOf(n.ref) || '').replace(/\*/g, '');
  const q = n.quote.replace(/\*/g, '');
  const i = Math.max(0, t.indexOf(q));
  const cut = (s, left) => { const w = s.split(/\s+/); return left ? (w.length > 46 ? '… ' + w.slice(-46).join(' ') : s) : (w.length > 46 ? w.slice(0, 46).join(' ') + ' …' : s); };
  const prov = A.provenanceOf(n.ref);
  return { ...n, before: cut(t.slice(0, i), true), q, after: cut(t.slice(i + q.length), false), label: A.label(n.ref), date: A.dateOf(n.ref), prov, voice: prov === 'human' ? 'human' : prov === 'correspondent' ? 'correspondent' : 'book' };
}
function motifsOf(ref) {
  const it = A.get(ref) || {};
  const m = new Set(it.motifs || []);
  A.annotations.forEach((a) => { if (a.target === ref) (a.motifs || []).forEach((x) => m.add(x)); });
  return m;
}
const parentOf = (ref) => (A.entry(ref) || {}).parent;
function linked(a, b) {
  const tos = (x) => new Set(A.refsFrom(x).filter((r) => r.rel !== 'motif').map((r) => r.to));
  const ta = tos(a), tb = tos(b);
  return ta.has(b) || tb.has(a) || ta.has(parentOf(b)) || tb.has(parentOf(a));
}
function hop(a, b) {
  const wa = new Set(content(a.q + ' ' + a.before.slice(-240) + ' ' + a.after.slice(0, 240)));
  const wb = new Set(content(b.q + ' ' + b.before.slice(-240) + ' ' + b.after.slice(0, 240)));
  const words = [...wa].filter((w) => wb.has(w));
  const ma = motifsOf(a.ref), mb = motifsOf(b.ref);
  const motifs = [...ma].filter((m) => mb.has(m));
  const link = linked(a.ref, b.ref);
  const score = Math.min(1, Math.min(3, words.length) * 0.1 + motifs.length * 0.25 + (link ? 0.35 : 0));
  return { words, motifs, link, score };
}
const motifName = (id) => (A.get(id) || {}).name || id.replace(/^m-/, '');
const NODES = Object.fromEntries(DISC.map((d) => [d.id, d.nodes.map(nodeCtx)]));
const HOPS = Object.fromEntries(DISC.map((d) => [d.id, NODES[d.id].slice(1).map((n, i) => hop(NODES[d.id][i], n))]));
/** her own writing: journals and letters, her notes, her manuscripts */
const HERS = [
  ...A.memories.map((m) => [].concat(m.text).join(' ') + ' ' + m.title),
  ...A.annotations.map((a) => a.note || ''),
  ...A.manuscripts.flatMap((m) => m.chapters.map((c) => { const x = A.get(c.id) || c; return [].concat(x.text || []).join(' ') + ' ' + (x.summary || ''); })),
].join('\n');
const STOPN = new Set('The A An It In I He She They This That Each Every One Two Three Against Up What When Where Who Her His Both'.split(' '));
/** the proper names a claim rests on, and how often she has written each */
function grounding(d) {
  const names = new Set();
  [d.title, d.thesis].forEach((s) => (s.match(/[^.?!]+[.?!]?/g) || []).forEach((sent) => { const w = sent.trim().match(/\b[A-Z][a-zé’']{2,}\b/g) || []; w.slice(sent.trim().match(/^[A-Z]/) ? 1 : 0).forEach((x) => { const n = x.replace(/’s$|'s$/, ''); if (!STOPN.has(n)) names.add(n); }); }));
  return [...names].map((n) => ({ name: n, count: (HERS.match(new RegExp('\\b' + n + '\\b', 'g')) || []).length }));
}
const GROUND = Object.fromEntries(DISC.map((d) => [d.id, grounding(d)]));
function support(id) {
  const hopMean = HOPS[id].reduce((s, x) => s + x.score, 0) / HOPS[id].length;
  const un = GROUND[id].filter((g) => g.count === 0).length;
  const level = un >= 2 || (un >= 1 && hopMean < 0.2) ? 'lo' : un === 1 || hopMean < 0.2 ? 'mid' : 'hi';
  return { level, hopMean, un };
}
const SUPPORT = Object.fromEntries(DISC.map((d) => [d.id, support(d.id)]));
const sharedAcross = (id) => { const c = {}; NODES[id].forEach((n) => new Set(content(n.q)).forEach((w) => (c[w] = (c[w] || 0) + 1))); return new Set(Object.keys(c).filter((w) => c[w] >= 2)); };
const supportWord = (s) => ({ hi: 'well grounded', mid: 'partly grounded', lo: 'thinly grounded' }[s.level]);

/* ------------------------------------------------------------------ her judgement (shared store) */
const STORE = 'alx-disc-v1';
const judged = () => { try { return JSON.parse(sessionStorage.getItem(STORE) || '{}'); } catch { return {}; } };
function setJudged(id, v) { const j = judged(); j[id] = v; sessionStorage.setItem(STORE, JSON.stringify(j)); }
const STANCE = { keep: 'kept', contest: 'contested', dismiss: 'dismissed' };
/** a compact, typeset judgement: three verbs, a written answer, her earlier answer if the corpus has one */
function Judge(ctx, host, d, { onJudge, label = 'Your answer' } = {}) {
  const el = h(`<div class="judge"></div>`); host.appendChild(el);
  let writing = null;
  function draw() {
    const j = judged()[d.id];
    const prior = d.response;
    el.innerHTML = `<div class="jg-row"><span class="sc faint">${esc(label)}</span>
      ${['keep', 'contest', 'dismiss'].map((s) => `<button class="verb ${j && j.stance === s ? 'on' : ''}" data-s="${s}"><i class="jk">${s[0]}</i>${s}</button>`).join(' ')}
      <button class="verb" data-w><i class="jk">r</i>write back</button></div>
      ${writing ? `<div class="jg-write"><textarea rows="3" placeholder="${writing === 'dismiss' ? 'why not, in a line' : writing === 'contest' ? 'which part, and why' : 'in your own words'}">${esc((j && j.text) || '')}</textarea><div class="faint jg-hint"><kbd>⏎</kbd> keeps the answer · <kbd>Esc</kbd> leaves it</div></div>` : ''}
      ${j ? `<div class="jg-said"><span class="ink-human">${sigil('human')} ${STANCE[j.stance] || 'answered'}</span>${j.text ? ` <span class="ink-human jg-t">“${esc(j.text)}”</span>` : ''} <span class="date">today</span></div>` : ''}
      ${prior && !j ? `<div class="jg-prior"><span class="ink-human">${sigil('human')} she ${esc(prior.stance)}</span> <span class="jg-t ink-human">“${esc(prior.text)}”</span> <span class="date">${fmt(prior.date)}</span>${prior.reason ? `<div class="faint jg-reason">recorded reason: ${esc(prior.reason)}</div>` : ''}</div>` : ''}`;
    if (writing) { const ta = $('textarea', el); ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length); }
  }
  function judge(s, text) { const j = judged()[d.id] || {}; setJudged(d.id, { stance: s || j.stance || 'answered', text: text ?? j.text ?? '' }); onJudge && onJudge(); draw(); ctx.status(`${STANCE[s] ? STANCE[s][0].toUpperCase() + STANCE[s].slice(1) : 'Answered'}: “${d.title}”. The agent will see your words, not only the verdict.`); }
  el.addEventListener('click', (e) => {
    const b = e.target.closest('[data-s]'); if (b) { judge(b.dataset.s); if (b.dataset.s !== 'keep') { writing = b.dataset.s; draw(); } }
    if (e.target.closest('[data-w]')) { writing = writing ? null : 'write'; draw(); }
  });
  el.addEventListener('keydown', (e) => {
    if (!e.target.matches('textarea')) return;
    e.stopPropagation();
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); const v = e.target.value.trim(); writing = null; judge(null, v); }
    if (e.key === 'Escape') { e.preventDefault(); writing = null; draw(); }
  });
  draw();
  return {
    el, draw,
    key(e) {
      if (e.key === 'k') { judge('keep'); return true; }
      if (e.key === 'c') { judge('contest'); writing = 'contest'; draw(); return true; }
      if (e.key === 'd') { judge('dismiss'); writing = 'dismiss'; draw(); return true; }
      if (e.key === 'r') { writing = 'write'; draw(); return true; }
      return false;
    },
  };
}

/* ------------------------------------------------------------------ pieces */
const voiceMark = (v) => (v === 'human' ? sigil('human') + ' ' : '');
function head(d, { thesis = true } = {}) {
  const s = SUPPORT[d.id];
  const g = GROUND[d.id];
  return `<header class="dh"><div class="dh-meta">${signed(d.agent, d.date)} <span class="faint">· ${esc(d.kind)} · the agent’s own confidence ${Math.round(d.strength * 100)}%</span> <span class="dh-sup sup-${s.level}">the archive’s support: ${supportWord(s)}</span></div>
    <div class="dh-ground faint">${g.length ? `names the claim rests on, as often as she has written them: ${g.map((x) => x.count ? `${esc(x.name)} <span class="fig">${x.count}</span>` : `<span class="ev-no">${esc(x.name)}: never</span>`).join(' · ')}` : 'the claim names nothing; it rests on its quotations'}</div>
    <h2 class="dh-title ink-${d.agent}">${esc(d.title)}</h2>${thesis ? `<p class="dh-thesis">${md(d.thesis)}</p>` : ''}</header>`;
}
function hopHTML(x, { full = false } = {}) {
  const bits = [];
  bits.push(x.link ? '<span class="ev ev-link">linked in the archive</span>' : '<span class="ev ev-no">no link in the archive</span>');
  bits.push(x.motifs.length ? `<span class="ev">shares ${x.motifs.map(motifName).map(esc).join(', ')}</span>` : '<span class="ev ev-no">no motif in common</span>');
  bits.push(x.words.length ? `<span class="ev">words: ${x.words.slice(0, full ? 8 : 4).map((w) => `<i>${esc(w)}</i>`).join(', ')}</span>` : '<span class="ev ev-no">no words in common</span>');
  return bits.join('<span class="ev-sep"> · </span>');
}
function quoteHTML(n, shared) {
  const mark = (s) => esc(s).replace(/[A-Za-z’']{4,}/g, (w) => (shared && shared.has(w.toLowerCase().replace(/’s$|'s$/, '')) ? `<span class="sh">${w}</span>` : w));
  return `<span class="ctx">${mark(n.before)}</span> <mark class="q q-${n.voice}">${mark(n.q)}</mark> <span class="ctx">${mark(n.after)}</span>`;
}
function picker(ctx, cur, onPick) {
  const el = h(`<nav class="dpick">${DISC.map((d, i) => `<button class="verb ${d.id === cur ? 'on' : ''}" data-d="${d.id}"><span class="fig dp-n">${i + 1}</span> <span class="ink-${d.agent}">${sigil(d.agent)}</span> ${esc(d.title)} <span class="faint dp-note">${esc(NOTE[d.id])}</span></button>`).join('')}</nav>`);
  el.addEventListener('click', (e) => { const b = e.target.closest('[data-d]'); if (b) onPick(b.dataset.d); });
  return el;
}
/** common mount: a picker of discoveries, a body redrawn per discovery, the judgement keys */
function frame(ctx, cls, render) {
  const root = h(`<div class="dstage ${cls}"><div class="dbody v-scroll"></div></div>`);
  ctx.el.appendChild(root);
  const body = $('.dbody', root);
  let cur = ctx.state.disc || 'd-28', judge = null, extraKeys = null;
  function draw() {
    body.innerHTML = '';
    body.appendChild(picker(ctx, cur, (id) => { cur = id; ctx.state.disc = id; draw(); }));
    const d = A.get(cur);
    const r = render(body, d) || {};
    judge = r.judge; extraKeys = r.keys;
    ctx.status(`${d.title}: ${NOTE[d.id]}. k keep · c contest · d dismiss · r write back · 1–5 another discovery`);
  }
  ctx.keys((e, ed) => {
    if (ed || e.ctrlKey || e.metaKey) return;
    if (/^[1-5]$/.test(e.key)) { e.preventDefault(); cur = IDS[+e.key - 1]; ctx.state.disc = cur; draw(); return; }
    if (extraKeys && extraKeys(e)) { e.preventDefault(); return; }
    if (judge && judge.key(e)) e.preventDefault();
  });
  draw();
  return { redraw: draw };
}

/* ------------------------------------------------------------------ I. aligned synopsis */
function mountSynopsis(ctx) {
  frame(ctx, 'synopsis', (body, d) => {
    const ns = NODES[d.id], shared = sharedAcross(d.id);
    const wrap = h(`<div class="syn">${head(d)}
      <div class="syn-cols" style="--n:${ns.length}">${ns.map((n, i) => `<section class="syn-col"><div class="syn-h"><span class="sc faint">${esc(n.role)}</span><div class="syn-l">${voiceMark(n.voice)}${esc(n.label)}</div>${n.date ? `<div class="date">${fmt(n.date)}</div>` : '<div class="date">&nbsp;</div>'}</div><div class="syn-pad"></div><p class="syn-t">${quoteHTML(n, shared)}</p></section>`).join('')}</div>
      <div class="syn-hops" style="--n:${ns.length}">${HOPS[d.id].map((x) => `<div class="syn-hop sup-${x.score >= 0.55 ? 'hi' : x.score >= 0.3 ? 'mid' : 'lo'}">${hopHTML(x)}</div>`).join('')}</div>
      <div class="syn-foot"><div class="syn-conc"><span class="sc faint">words the quotations share</span> ${shared.size ? [...shared].map((w) => `<span class="sh">${esc(w)}</span>`).join(' ') : '<i class="faint">none: the passages share no words of their own</i>'}</div>
      <p class="syn-expl">${md(d.explanation)}</p></div></div>`);
    body.appendChild(wrap);
    const judge = Judge(ctx, $('.syn-foot', wrap), d);
    // align the quotations on one line across the columns
    const align = () => {
      const cols = $$('.syn-col', wrap); cols.forEach((c) => ($('.syn-pad', c).style.height = '0px'));
      const tops = cols.map((c) => $('mark.q', c).getBoundingClientRect().top);
      const max = Math.max(...tops);
      cols.forEach((c, i) => ($('.syn-pad', c).style.height = max - tops[i] + 'px'));
    };
    ctx.raf(align); ctx.observe(wrap, align);
    return { judge };
  });
}

/* ------------------------------------------------------------------ II. triptych */
function mountTriptych(ctx) {
  let open = true;
  const f = frame(ctx, 'triptych', (body, d) => {
    const ns = NODES[d.id];
    const L = ns[0], R = ns[ns.length - 1], rest = ns.slice(1, -1);
    const wing = (n, side) => `<section class="wing wing-${side}"><div class="wing-in"><div class="w-face"><span class="sc faint">${esc(n.role)}</span><div class="w-l">${voiceMark(n.voice)}${esc(n.label)}</div><p class="w-t">${quoteHTML(n)}</p></div><div class="w-back">${side === "l" ? `<div class="w-back-t ink-${d.agent}">${esc(d.title)}</div><div class="faint">${esc(WHO[d.agent].short)} · ${fmt(d.date)}</div>` : `<p class="w-back-claim">${md(d.thesis)}</p><div class="faint w-back-k">w opens it on its evidence</div>`}</div></div></section>`;
    const wrap = h(`<div class="tri ${open ? 'open' : 'shut'}">
      <div class="tri-row">${wing(L, 'l')}
        <section class="tri-c">${head(d)}<p class="tri-expl">${md(d.explanation)}</p><div class="tri-j"></div></section>
        ${wing(R, 'r')}</div>
      <div class="predella">${rest.map((n, i) => `<div class="pd"><span class="sc faint">${esc(n.role)}</span><div class="pd-l">${voiceMark(n.voice)}${esc(n.label)}</div><p class="pd-q">“${esc(n.q)}”</p><div class="pd-ev">${hopHTML(HOPS[d.id][i])}</div></div>`).join('')}</div>
      <p class="tri-hint faint"><kbd>w</kbd> ${open ? 'closes the wings: the claim alone, then open them to see what it stands on' : 'opens the wings'}</p></div>`);
    body.appendChild(wrap);
    const judge = Judge(ctx, $('.tri-j', wrap), d);
    return { judge, keys: (e) => { if (e.key === 'w') { open = !open; wrap.classList.toggle('open', open); wrap.classList.toggle('shut', !open); $('.tri-hint', wrap).innerHTML = `<kbd>w</kbd> ${open ? 'closes the wings' : 'opens the wings'}`; return true; } return false; } };
  });
}

/* ------------------------------------------------------------------ III. the interval, with a gap she writes in */
function mountInterval(ctx) {
  const pairIx = {};
  const mine = {};
  const shown = {};
  const f = frame(ctx, 'interval', (body, d) => {
    const ns = NODES[d.id];
    // the default pair: the two nodes furthest apart in the archive (by date where known, else by kind)
    const pairs = []; for (let i = 0; i < ns.length; i++) for (let j = i + 1; j < ns.length; j++) pairs.push([i, j]);
    const yr = (n) => (n.date ? +n.date.slice(0, 4) : n.voice === 'book' ? 1850 : 2000);
    pairs.sort((a, b) => Math.abs(yr(ns[b[1]]) - yr(ns[b[0]])) - Math.abs(yr(ns[a[1]]) - yr(ns[a[0]])) || 0);
    const pi = (pairIx[d.id] ?? 0) % pairs.length;
    const [a, b] = [ns[pairs[pi][0]], ns[pairs[pi][1]]];
    const x = hop(a, b);
    const gapYears = a.date && b.date ? Math.abs(yr(a) - yr(b)) : null;
    const key = d.id + ':' + pi;
    const wrap = h(`<div class="itv">
      <div class="itv-top"><span class="sc faint">${esc(WHO[d.agent].short)} has found something between these two. Before you see what, say what you see.</span> <span class="faint">pair ${pi + 1} of ${pairs.length} · <kbd>Tab</kbd> another pair</span></div>
      <div class="itv-row">
        <section class="itv-end"><span class="sc faint">${esc(a.role)}</span><div class="itv-l">${voiceMark(a.voice)}${esc(a.label)}</div><p>${quoteHTML(a)}</p></section>
        <section class="itv-gap">
          <div class="itv-ruler"><span>${gapYears != null ? `${gapYears} year${gapYears === 1 ? '' : 's'} apart` : a.voice === 'book' && b.voice === 'book' ? 'two books' : 'a book and her own hand'}</span></div>
          <div class="itv-ev">${hopHTML(x, { full: true })}</div>
          <textarea class="itv-write" rows="5" placeholder="What joins them? Write it here, in the gap.">${esc(mine[key] || '')}</textarea>
          <div class="faint itv-hint"><kbd>⏎</kbd> ${shown[d.id] ? 'keeps your reading' : 'keeps your reading and shows the agent’s'} · or <kbd>v</kbd> to see it without writing</div>
          <div class="itv-reveal" ${shown[d.id] ? '' : 'hidden'}>${head(d)}<p class="itv-expl">${md(d.explanation)}</p><div class="itv-j"></div></div>
        </section>
        <section class="itv-end"><span class="sc faint">${esc(b.role)}</span><div class="itv-l">${voiceMark(b.voice)}${esc(b.label)}</div><p>${quoteHTML(b)}</p></section>
      </div></div>`);
    body.appendChild(wrap);
    const ta = $('.itv-write', wrap);
    let judge = null;
    const reveal = () => {
      shown[d.id] = true; $('.itv-reveal', wrap).hidden = false;
      if (!judge) judge = Judge(ctx, $('.itv-j', wrap), d, { label: mine[key] ? 'Having written yours' : 'Your answer' });
      ctx.status(mine[key] ? 'Your reading is kept beside the agent’s. Where they differ is the interesting part.' : 'Shown without your reading. Compare, then answer.');
      $('.itv-reveal', wrap).scrollIntoView({ block: 'nearest' });
    };
    if (shown[d.id]) { judge = Judge(ctx, $('.itv-j', wrap), d, { label: mine[key] ? 'Having written yours' : 'Your answer' }); }
    ta.addEventListener('input', () => (mine[key] = ta.value));
    ta.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); mine[key] = ta.value.trim(); ta.blur(); wrap.classList.add('written'); reveal(); }
      if (e.key === 'Escape') { e.preventDefault(); ta.blur(); }
    });
    if (mine[key]) wrap.classList.add('written');
    const api = {
      key(e) { if (judge) return judge.key(e); return false; },
    };
    return {
      judge: api,
      keys: (e) => {
        if (e.key === 'Tab') { pairIx[d.id] = pi + 1; f.redraw(); return true; }
        if (e.key === 'v' && !shown[d.id]) { reveal(); return true; }
        if ((e.key === 'Enter' || e.key === 'e') && !shown[d.id]) { ta.focus(); return true; }
        return false;
      },
    };
  });
}

/* ------------------------------------------------------------------ IV. the trail */
function mountTrail(ctx) {
  const at = {}, weak = {};
  const f = frame(ctx, 'trail', (body, d) => {
    const ns = NODES[d.id], hops = HOPS[d.id];
    const i = Math.min(at[d.id] ?? 0, ns.length);
    const w = weak[d.id] || (weak[d.id] = new Set());
    // the agent's explanation cut at the node it is talking about: a sentence per step where one can be found
    const sents = d.explanation.replace(/\*/g, '').split(/(?<=[.?!”])\s+(?=[A-Z“])/);
    const said = ns.map((n) => { const ws = content(n.q).concat(content(n.label)); return sents.find((s) => ws.some((x) => s.toLowerCase().includes(x))) || ''; });
    const wrap = h(`<div class="trl">${head(d, { thesis: i >= ns.length })}
      <ol class="trl-steps">${ns.map((n, k) => {
        const past = k < i, cur = k === i;
        const hp = k > 0 ? hops[k - 1] : null;
        return `${hp ? `<li class="trl-hop ${k <= i ? 'seen' : ''} sup-${hp.score >= 0.55 ? 'hi' : hp.score >= 0.3 ? 'mid' : 'lo'} ${w.has(k - 1) ? 'weak' : ''}" data-h="${k - 1}"><div class="hop-line"></div><div class="hop-ev">${k <= i ? hopHTML(hp) + (w.has(k - 1) ? ' <span class="hop-weak ink-human">· you: this step does not hold</span>' : '') : ''}</div></li>` : ''}
        <li class="trl-st ${past ? 'past' : ''} ${cur ? 'cur' : ''} ${k > i ? 'ahead' : ''}"><div class="st-dot"></div><div class="st-body"><span class="sc faint">${esc(n.role)}</span> <span class="st-l">${voiceMark(n.voice)}${esc(n.label)}</span>${n.date ? ` <span class="date">${fmt(n.date)}</span>` : ''}
          ${cur || past ? `<p class="st-q">${cur ? quoteHTML(n) : `“${esc(n.q)}”`}</p>` : ''}${cur && said[k] ? `<p class="st-said ink-${d.agent}">${sigil(d.agent)} ${md(said[k])}</p>` : ''}</div></li>`;
      }).join('')}
      <li class="trl-end ${i >= ns.length ? 'cur' : 'ahead'}"><div class="st-dot"></div><div class="st-body">${i >= ns.length ? `<p class="dh-thesis">${md(d.thesis)}</p><div class="trl-j"></div>` : `<span class="faint">the claim, at the end of the trail</span>`}</div></li></ol>
      <p class="trl-hint faint"><kbd>→</kbd> walk on · <kbd>←</kbd> back · <kbd>x</kbd> the step you just took does not hold · <kbd>End</kbd> to the claim</p></div>`);
    body.appendChild(wrap);
    let judge = null;
    if (i >= ns.length) {
      judge = Judge(ctx, $('.trl-j', wrap), d, { label: w.size ? `${w.size} step${w.size > 1 ? 's' : ''} marked weak · your answer` : 'Your answer' });
      if (w.size && !judged()[d.id]) ctx.status('You marked a step weak: contest will send the agent that step, not the whole claim.');
    }
    const cur = $('.trl-st.cur, .trl-end.cur', wrap); if (cur) ctx.raf(() => cur.scrollIntoView({ block: 'nearest' }));
    return {
      judge: judge || { key: () => false },
      keys: (e) => {
        if (e.key === 'ArrowRight' || e.key === 'ArrowDown' || e.key === ' ') { at[d.id] = Math.min(ns.length, i + 1); f.redraw(); return true; }
        if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') { at[d.id] = Math.max(0, i - 1); f.redraw(); return true; }
        if (e.key === 'End') { at[d.id] = ns.length; f.redraw(); return true; }
        if (e.key === 'x' && i > 0 && i <= ns.length) { const hk = Math.min(i, ns.length - 1) - 1; if (hk >= 0) { w.has(hk) ? w.delete(hk) : w.add(hk); f.redraw(); } return true; }
        return false;
      },
    };
  });
}

/* ------------------------------------------------------------------ the lab */
lab({
  letter: 'F', id: 'discovery', title: 'Discovery',
  question: 'When an agent finds a connection across her archive, how is it put in front of her so that she can judge it, and answer it in words, rather than merely accept it?',
  verdictNote: 'Five real discoveries: two new (No bottom, yesterday; Instruments of deletion, this morning), one she kept, one she corrected, and one she dismissed as an over-reach (Trosay is Thule). The support shown is computed from the archive itself, not from the agent’s confidence: whether consecutive passages share words, motifs or links, and whether the names the claim rests on appear anywhere in her own writing. Trosay is Thule rests on Thule and Pytheas, which she has never written; that is visible before anyone says so.',
  extraCols: [{ key: 'overreach', label: 'Does the over-reach show?' }, { key: 'anchoring', label: 'Does it lead her?' }],
  state: { disc: 'd-28' },
  variants: [
    { id: 'synopsis', title: 'Aligned synopsis', mount: mountSynopsis,
      good: 'The evidence first and side by side, quotations aligned on one line, shared words marked.',
      bad: 'Wide: five columns are the limit, and the claim reads as a caption.',
      strengths: 'Every node is seen in its context, not as a snippet, so she can check the agent’s reading against the passage. Shared words are visible without being asserted. Comparison is the eye’s natural work across aligned columns.',
      weaknesses: 'Columns flatten order: a discovery that is an argument (A, therefore B) loses its direction. Long contexts make the columns ragged; the alignment line helps but costs scrolling.',
      best: 'Symbolic and literary discoveries, where the claim is that things echo.', breaks: 'Past five or six nodes, or on a narrow screen.',
      extra: { overreach: 'Yes, plainly: Trosay is Thule shares no words and the hop rule reads “no link” three times.', anchoring: 'Little: the thesis is above, but the eye goes to the columns.' } },
    { id: 'triptych', title: 'Triptych', mount: mountTriptych,
      good: 'The claim is central and the strongest evidence flanks it; closing the wings tests the claim alone.',
      bad: 'Privileges two nodes as wings; the rest go to the predella and are under-read.',
      strengths: 'A strong hierarchy: claim, chief witnesses, lesser witnesses. Closing the wings (w) is a real test: does the claim stand without its quotations? The form is dignified enough for a discovery she keeps.',
      weaknesses: 'Which nodes become wings is an editorial act by the agent. A weak claim is dressed in the same frame as a strong one; the form flatters.',
      best: 'Presenting a kept discovery back to her; the “sheet” for a discovery worth keeping.', breaks: 'For a contested discovery, where the evidence matters more than the claim.',
      extra: { overreach: 'Partly: the predella shows the thin hops, but the frame lends authority.', anchoring: 'Most of all four: the claim is in the middle, in large type.' } },
    { id: 'interval', title: 'The interval', mount: mountInterval,
      good: 'Two passages far apart and a blank between them for her to write in first. The agent’s reading comes second.',
      bad: 'Slower, and a pair is not the whole discovery.',
      strengths: 'The only model that protects her own reading from the agent’s: she writes in the gap before she is told. Her answer is then compared, not given. The gap states its own width (years, kinds), and the archive’s evidence sits in it.',
      weaknesses: 'Pairs only; a five-node discovery becomes ten pairs. Some days she will want to be told. The writing step can feel like homework.',
      best: 'New discoveries about her own work, where being led would cost her the thought.', breaks: 'When she is triaging thirty discoveries in an evening.',
      extra: { overreach: 'Yes: the gap between Pym and her chapter 1 says “no link in the archive” and she has nothing to write.', anchoring: 'None until she chooses; that is the point.' } },
    { id: 'trail', title: 'The trail', mount: mountTrail,
      good: 'The discovery walked one step at a time, each hop with its evidence; she can say which step fails.',
      bad: 'Linear and slow; the whole is only seen at the end.',
      strengths: 'Contest becomes precise: “this step does not hold” is sent back instead of a blanket rejection, so the agent learns which link was weak. The agent’s explanation is cut at the node it speaks of, so its prose is checked against the passage at each step.',
      weaknesses: 'Imposes an order on discoveries that are really constellations. The claim at the end can feel like a conclusion it has not earned.',
      best: 'Argued discoveries (biographical, structural); contesting one link of five.', breaks: 'For a simple echo between two passages, where the walk is ceremony.',
      extra: { overreach: 'Yes, step by step: every hop of Trosay is Thule reads “no link, no motif, no words”.', anchoring: 'Moderate: the agent speaks at each step, but after the passage.' } },
  ],
  bar(bar) {
    bar.insertAdjacentHTML('beforeend', `<span class="grp hint"><kbd>1</kbd>–<kbd>5</kbd> another discovery · <kbd>k</kbd> keep <kbd>c</kbd> contest <kbd>d</kbd> dismiss <kbd>r</kbd> write back</span>`);
  },
});
