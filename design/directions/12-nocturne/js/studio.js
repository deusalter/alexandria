// Lucubration — the Studio. Her own words are their own light: nothing here is lit by a lamp
// except the agents' latent readings. The text field is still; the caret is a small flame.
import { A, h, $, $$, md, fmt, seal, afterglow, clamp, AGENTS, bus, sleep } from './core.js';
import { summon, composeAnswer } from './summon.js';
import { glossEl } from './reader.js';

const MSS = ['ms-unlit', 'ms-datum', 'ms-doubtful'];
const S = { ms: 'ms-unlit', ch: 'ms-unlit/07', hyper: false };
let R;

function geometry(W, H) {
  const fs = W >= 2200 ? 22 : 20;
  const colW = Math.round(fs * 33.5);
  const marginW = Math.round(clamp(W * .22, 290, 440));
  const gap = Math.round(clamp(W * .04, 48, 96));
  const left = Math.round(Math.max(300, (W - colW - gap - marginW) / 2 + 70));
  return { fs, colW, marginW, gap, left };
}

const studio = {
  id: 'studio', pos: [0, 1], title: 'Writing studio',
  build(el) {
    R = el;
    el.append(
      h('nav', { class: 'st-wicks' }),
      h('div', { class: 'st-scroll' }, h('div', { class: 'st-sheet' },
        h('div', { class: 'st-colwrap' }, h('header', { class: 'st-head' }), h('article', { class: 'st-col v-ines', contenteditable: 'true', spellcheck: 'false', lang: 'en' })),
        h('aside', { class: 'st-margin' }))),
      h('footer', { class: 'st-status sc' }));
    const col = $('.st-col', el);
    col.addEventListener('input', () => { clearTimeout(S.t); S.t = setTimeout(status, 250); S.heat = Math.min(1, (S.heat || 0) + .09); feed(); });
    col.addEventListener('keydown', onKey);
    $('.st-scroll', el).addEventListener('scroll', () => caretPara(), { passive: true });
    document.addEventListener('selectionchange', () => { if (R.classList.contains('on')) caretPara(); });
    bus.on('day', () => status());
    studio.open('ms-unlit/07');
  },
  enter(opts) { if (opts.ch && opts.ch !== S.ch) studio.open(opts.ch); setTimeout(() => { const c = $('.st-col', R); if (!opts.nofocus) placeCaretEnd($$('p', c)[2]); }, 400); },
  umbra(W, H) { const g = geometry(W, H); return [[g.left - 46, -200, g.colW + 92, H + 400, 120]]; },
  // To write by this light: there is no lamp in the studio. The only light is her own flame, standing at the
  // paragraph the caret is in; writing feeds it (the faster she writes, the further it reaches), and it gutters
  // down when she stops. The words already written are lit by nothing but themselves.
  lights(W, H) {
    const g = geometry(W, H), y = clamp(S.flameY ?? H * .42, H * .22, H * .72), heat = S.heat || 0;
    return [{ x: g.left - 92, y, rx: 520 + 260 * heat, ry: 420 + 200 * heat, i: 1.25 + .7 * heat, kind: 'flame' },
      { x: g.left + g.colW + g.gap + g.marginW * .5, y: H * 1.05, rx: g.marginW * 1.4, ry: H * .55, i: .35, kind: 'lamp' }];
  },
  resize() { layout(); },
  here() { return S.ch; },
  onKey(e, typing) {
    if ((e.ctrlKey || e.metaKey) && e.key === '.') { S.hyper = !S.hyper; R.classList.toggle('hyper', S.hyper); caretPara(); e.preventDefault(); return true; }
    if (!typing && (e.key === 'f' || e.key === 'F')) { S.hyper = !S.hyper; R.classList.toggle('hyper', S.hyper); caretPara(); return true; }
    const open = $('.answer.open', R);
    if (open && !typing && /^[kog]$/.test(e.key)) { const b = $$('.ans-acts button', open)['kog'.indexOf(e.key)]; if (b) b.click(); return true; }
    if (open && e.key === 'Escape') { open.classList.remove('open'); open.classList.add('folded'); $('.st-margin', R).classList.remove('quiet'); layout(); return true; }
    return false;
  },
  open(id) {
    const c = A.get(id); S.ch = id; S.ms = c.manuscriptId;
    renderWicks(); render(c); layout(); status();
  }
};
export default studio;

function renderWicks() {
  const ms = A.get(S.ms), nav = $('.st-wicks', R);
  nav.innerHTML = '';
  nav.append(h('div', { class: 'st-mss' }, MSS.map(id => { const m = A.get(id); return h('button', { class: 'st-ms' + (id === S.ms ? ' here' : ''), onclick: () => { const first = m.chapters.find(c => c.text) || m.chapters.find(c => c.opening); studio.open(first.id); } }, m.title); })));
  const list = h('ol', { class: 'st-chs' });
  let part = null;
  for (const c of ms.chapters) {
    if (ms.parts.length && c.part !== part) { part = c.part; const p = ms.parts.find(x => x.n === part); list.append(h('li', { class: 'st-part sc' }, p ? `${['', 'I', 'II', 'III', 'IV'][p.n]} · ${p.title}` : '')); }
    const can = c.text || c.opening;
    const mark = c.status === 'unwritten' ? 'unlit' : c.status === 'stalled' ? 'ember' : c.status === 'drafted' ? 'low' : 'lit';
    list.append(h('li', { class: `st-ch w-${mark}${c.id === S.ch ? ' here' : ''}${can ? ' can' : ''}`, title: `${c.status} · ${c.words.toLocaleString('en-GB')} words · ${c.summary}`, onclick: () => can && studio.open(c.id) },
      h('span', { class: 'wick' }), h('span', { class: 'n num' }, c.n), h('span', { class: 'tt' }, c.title)));
  }
  nav.append(list, h('div', { class: 'st-key sc' }, h('span', { class: 'wick w-lit' }), 'revised ', h('span', { class: 'wick w-low' }), 'drafted ', h('span', { class: 'wick w-ember' }), 'stalled ', h('span', { class: 'wick w-unlit' }), 'unwritten'));
}

function render(c) {
  const ms = A.get(c.manuscriptId);
  const head = $('.st-head', R), col = $('.st-col', R), margin = $('.st-margin', R);
  const part = ms.parts.find(p => p.n === c.part);
  head.innerHTML = '';
  head.append(
    h('div', { class: 'sc' }, `${ms.title}${part ? ' · part ' + ['', 'one', 'two', 'three'][part.n] + ', ' + part.title : ''}`),
    h('div', { class: 'sc st-chn' }, `${ms.kind === 'essays' ? 'essay' : 'chapter'} ${c.n}${c.formerTitle ? ' · formerly “' + c.formerTitle + '”' : ''}`),
    h('h1', { class: 'st-title v-ines' }, c.title));
  const paras = c.text || c.opening || [];
  col.innerHTML = paras.map((p, i) => `<p class="${/^—/.test(p) ? 'dlg' : ''}${i === 0 ? ' first' : ''}">${md(p)}</p>`).join('') + (!c.text ? `<p class="st-cont">${md('*(the draft continues in the repository; only the opening is ingested)*')}</p>` : '');
  margin.innerHTML = '';
  for (const ag of A.agents) for (const it of ag.memory.interpretations) if (it.target === c.id) {
    const g = glossEl(ag.id, it.confidence, it.title, it.text, it.date, c.id, it.id);
    g.dataset.p = String(Math.min(paras.length - 1, { claude: 25, codex: 0, antigravity: 18 }[ag.id] ?? 0));
    margin.append(g);
  }
  const repo = ms.repo;
  margin.append(h('div', { class: 'st-repo', 'data-p': '1' },
    h('div', { class: 'sc' }, `${repo.name} · ${repo.branch} · head `, h('span', { class: 'num' }, repo.head)),
    h('ol', { class: 'st-commits' }, repo.recentCommits.slice(0, 5).map(k => h('li', {}, h('span', { class: 'sc num', glow: k.date }, `${k.hash} · ${fmt(k.date)}`), h('span', { class: 'v-ines' }, k.message)))),
    h('div', { class: 'sc st-repo-f' }, `${repo.commits.toLocaleString('en-GB')} commits since ${fmt(repo.firstCommit)} · branches: ${repo.branches.join(', ')}`)));
  $$('.mn', margin).forEach(n => { n.addEventListener('mouseenter', () => n.classList.add('lit')); n.addEventListener('mouseleave', () => n.classList.remove('lit')); });
}

function layout() {
  if (!R) return;
  const g = geometry(innerWidth, innerHeight);
  R.style.setProperty('--fs', g.fs + 'px');
  const sheet = $('.st-sheet', R);
  Object.assign(sheet.style, { marginLeft: g.left + 'px', gridTemplateColumns: `${g.colW}px ${g.marginW}px`, columnGap: g.gap + 'px' });
  $('.st-wicks', R).style.left = Math.max(34, g.left - 300) + 'px';
  $('.st-wicks', R).style.width = Math.min(230, g.left - 80) + 'px';
  R.style.setProperty('--ml', (g.left + g.colW + g.gap) + 'px');
  const margin = $('.st-margin', R), mTop = margin.getBoundingClientRect().top, ps = $$('.st-col p', R);
  let bottom = -1e9;
  const items = $$(':scope > .mn, :scope > .st-repo', margin).map(n => { const p = ps[+n.dataset.p]; return { n, y: p ? p.getBoundingClientRect().top - mTop : 0 }; }).sort((a, b) => a.y - b.y);
  for (const it of items) { const y = Math.max(it.y, bottom + 26); it.n.style.top = y + 'px'; bottom = y + it.n.offsetHeight; }
}

function status() {
  const c = A.get(S.ch), col = $('.st-col', R);
  const words = (col.textContent.match(/[\p{L}’'-]+/gu) || []).length;
  const delta = c.text ? words - c.words : 0;
  const cpl = (() => { const p = $$('p', col).slice(1, 6); let ch = 0, ln = 0; p.forEach(x => { const lh = parseFloat(getComputedStyle(x).lineHeight); ln += Math.round(x.getBoundingClientRect().height / lh); ch += x.textContent.length; }); return ln ? Math.round(ch / ln) : 0; })();
  $('.st-status', R).innerHTML = `<span class="num">${words.toLocaleString('en-GB')}</span> words${delta ? ` · <span class="num" style="color:var(--flame)">${delta > 0 ? '+' : '−'}${Math.abs(delta)}</span> today` : ''} · ${c.status} · last lit <span style="color:${afterglow(c.lastEdited)}">${fmt(c.lastEdited)}</span> · ${cpl} a line · ${S.mention ? `<span class="st-sum c-${AGENTS[S.mention].cls}">${seal(S.mention, 1, 11)} <span class="k">enter</span> summons ${AGENTS[S.mention].name} to this paragraph</span>` : '<span class="k">@agent</span> summons'} · <span class="k">ctrl .</span> focus`;
}

function caretPara() {
  const sel = getSelection(); if (!sel.rangeCount) return;
  const n = sel.anchorNode; const p = n && (n.nodeType === 1 ? n : n.parentElement).closest('.st-col p');
  $$('.st-col p.cur', R).forEach(x => x !== p && x.classList.remove('cur'));
  if (p) p.classList.add('cur');
  if (p) { const r = p.getBoundingClientRect(), y = r.top + Math.min(r.height / 2, 60); if (Math.abs((S.flameY ?? -999) - y) > 12) { S.flameY = y; bus.emit('relight'); } }
  const m = p && p.textContent.match(/@(claude|codex|antigravity)\b[^@]*$/i), who = m ? m[1].toLowerCase() : null;
  if (who !== S.mention) { S.mention = who; status(); }
}
// writing feeds the flame; it gutters down over a few seconds when she stops
function feed() {
  if (S.feeding) return; S.feeding = true;
  (function tick() { S.heat = Math.max(0, (S.heat || 0) - .035); if (R.classList.contains('on')) bus.emit('relight'); if (S.heat > 0) setTimeout(tick, 320); else S.feeding = false; })();
}
function placeCaretEnd(p) {
  if (!p) return; const r = document.createRange(); r.selectNodeContents(p); r.collapse(false);
  const s = getSelection(); s.removeAllRanges(); s.addRange(r); $('.st-col', R).focus({ preventScroll: true }); caretPara();
}

/* typing @agent … then Enter summons from the line; the mention is lifted out of the manuscript */
function onKey(e) {
  if (e.key !== 'Enter') return;
  const sel = getSelection(); const n = sel.anchorNode; const p = n && (n.nodeType === 1 ? n : n.parentElement).closest('.st-col p'); if (!p) return;
  const txt = p.textContent; const m = txt.match(/@(claude|codex|antigravity)\b([^@]*)$/i);
  if (!m) return;
  e.preventDefault();
  const agent = m[1].toLowerCase(), prompt = '@' + agent + m[2].replace(/\s+$/, '');
  // remove the mention from the manuscript
  const body = txt.slice(0, m.index).replace(/\s+$/, '');
  p.innerHTML = md(body); S.mention = null;
  const sentences = body.match(/[^.!?]+[.!?]+/g) || [body];
  const quote = sentences.slice(0, 2).join('').trim();
  // hold the anchor sentence to the light
  const tn = [...p.childNodes].find(x => x.nodeType === 3 && x.textContent.includes(quote.slice(0, 20)));
  let span = p;
  if (tn) { const i = tn.textContent.indexOf(quote.slice(0, 20)); const r = document.createRange(); r.setStart(tn, i); r.setEnd(tn, Math.min(tn.textContent.length, i + quote.length)); span = document.createElement('span'); span.className = 'held h-' + AGENTS[agent].cls; r.surroundContents(span); }
  const ans = composeAnswer(agent, S.ch, quote, prompt);
  const margin = $('.st-margin', R); margin.classList.add('quiet'); p.closest('.st-col').blur();
  const field = h('div', { class: `answer open a-${AGENTS[agent].cls}`, 'data-agent': agent });
  field.style.top = Math.max(0, span.getBoundingClientRect().top - margin.getBoundingClientRect().top - 12) + 'px';
  margin.append(field);
  field.addEventListener('click', () => { if (field.classList.contains('folded')) { field.classList.remove('folded'); field.classList.add('open'); margin.classList.add('quiet'); } });
  summon(field, { agent, prompt, ans, onRelayout: () => { }, onAct: v => { field.classList.add('v-' + v); $('.ans-verdict', field).innerHTML = `<span class="sc">${v} by Ines · ${fmt(A.meta.today)}</span>`; if (v === 'kept') bus.emit('carry', { from: 'studio', to: 'agents', who: agent }); setTimeout(() => { field.classList.remove('open'); field.classList.add('folded'); margin.classList.remove('quiet'); }, 1200); }, onFold: () => { field.classList.remove('open'); field.classList.add('folded'); margin.classList.remove('quiet'); } });
  status();
}
