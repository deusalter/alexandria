// B · Reader — the book's part, with Ines and the three agents as one-line staves beside it.
import { A, el, esc, md, emHTML, rangeAt, offsetIn, fmt, yearOf, sv, PARTS, AGENTS, TODAY, go, attacca } from './app.js';
import { ScoreView } from './score.js';
import { Summoner } from './summon.js';

let view, summoner, textId = null, section;
const YEARS = Array.from({ length: 16 }, (_, i) => 2011 + i);
const ROLL0 = 6; const RW = () => Math.max(4, ((view?.roll?.clientWidth || 112) - 10) / 16);
const added = [];                    // notes she writes in this session
const TEXTS = () => A.texts;

export async function mount(sec) {
  section = sec;
  view = new ScoreView(sec, {
    rollX: (it) => ROLL0 + (yearOf(it.date) - 2011) * RW() + 3,
    rollGuides(g, geo, top, bottom) {
      for (const y of YEARS) {
        const x = geo.roll.l + ROLL0 + (y - 2011) * RW() + 3;
        sv('line', { x1: x, x2: x, y1: top, y2: bottom, stroke: 'var(--rule-2)', 'stroke-width': .6, 'stroke-dasharray': '1 5' }, g);
      }
    },
    bars: () => [...view.column.querySelectorAll('[data-n]')].map((e) => ({ el: e, label: e.dataset.n })),
    staffTop: () => { const f = view.column.querySelector('[data-n]'); return f ? f.offsetTop - 24 : 110; },
    staffBottom: () => { const f = view.column.lastElementChild; return f.offsetTop + f.offsetHeight + 120; },
    afterDraw: (g) => heads(g),
  });
  summoner = new Summoner(view, { surface: 'reader', getTextId: () => textId });
  document.querySelectorAll('#dyn button').forEach((b) => b.addEventListener('click', () => { if (section.classList.contains('on')) view.setDyn(b.dataset.dyn); }));
}

function heads(g) {
  const inner = view.parthead.querySelector('.inner');
  inner.innerHTML = '';
  const off = view.parthead.getBoundingClientRect().left - g.sr.left;
  const add = (x, txt, cls = '') => { const s = el('span', 'pn ' + cls, txt); s.style.left = (x - off) + 'px'; inner.appendChild(s); return s; };
  add(g.roll.l + ROLL0 - 18, 'Ines', '').style.cssText += ';color:var(--ines-t);font-family:var(--f-ines);font-style:italic;font-size:14px;top:8px';
  for (const y of YEARS) if (y % 5 === 1 || y === 2026) add(g.roll.l + ROLL0 + (y - 2011) * RW() + 3, '’' + String(y).slice(2), 'v');
  add(g.col.l + 295, 'the book', '').style.cssText += ';font-family:var(--f-book);font-style:italic;font-size:14px;color:var(--ink-2)';
  for (const a of AGENTS) { const s = add(g.staff(a), PARTS[a].short, 'p-' + a); s.style.fontWeight = '600'; }
}

function blockHTML(b) {
  if (b.type === 'para') {
    let h = emHTML(b.text, b.em);
    if (b.fn && b.fn.length) h = h.replace(/\*$/, '<sup class="fnref" data-fn="1">*</sup>');
    const hang = /^[“‘"]/.test(b.text) ? ' hang' : '';
    return `<p class="${b.n === 1 ? 'first' : ''}${hang}" data-block="${b.id}" data-n="${b.n}">${h}</p>`;
  }
  if (b.type === 'speech') return `<p class="speech" data-n="${b.n}"><span class="who">${esc(b.speaker)}.</span><span data-block="${b.id}">${esc(b.text)}</span></p>`;
  if (b.type === 'stanza') {
    const lines = b.lines.map((l) => `<span>${esc(l.text)}</span>`).join('\n');
    return `<div class="stanza" data-block="${b.id}" data-n="${b.n}">${lines}</div>`;
  }
  return '';
}

function render(id) {
  const t = A.get(id); const w = A.get(t.workId);
  textId = id;
  const minutes = Math.round(t.words / 230);
  const tempo = t.words > 3000 ? 'Lento' : t.words > 1800 ? 'Andante' : 'Moderato';
  view.column.innerHTML = `
    <div class="chead">
      <div class="tempo">${tempo}<b>${t.words.toLocaleString('en-GB')} words · about ${minutes} minutes at her pace</b></div>
      <h1>${esc(t.title)}</h1>
      <div class="credit">${esc(w.author)}${t.translator ? ', tr. ' + esc(t.translator) : ''} · <i>${esc(w.short)}</i>, ${esc(w.yearLabel)}</div>
    </div>
    <div class="prose">${t.blocks.map(blockHTML).join('')}</div>
    ${t.footnotes.length ? `<div class="fnotes"><span class="belowline">below the line</span>${t.footnotes.map((f) => `
      <div class="fn" data-n="${t.footnotes.indexOf(f) ? '†' : '*'}"><div class="prose"><div data-block="${f.id}">${f.paragraphs.map((p, i) => `<p class="${i === 0 ? 'first' : ''}">${emHTML(p, f.em?.[i])}</p>`).join('\n\n')}</div></div></div>`).join('')}</div>` : ''}`;
  // the stand: other anchor texts
  view.notesL.querySelector('.stand')?.remove();
  const stand = el('div', 'stand');
  stand.innerHTML = `<div class="label">on the stand</div>` + TEXTS().map((x) => `<a href="#reader?text=${x.id}" class="${x.id === id ? 'on' : ''}"><i>${esc(A.get(x.workId).short)}</i> ${esc(x.label.replace(/^.*?·\s*/, ''))}</a>`).join('');
  view.notesL.appendChild(stand);
  view.foot.innerHTML = `<span><i>${esc(w.short)}</i> · ${esc(t.label)} · ${t.blockCount} bars</span><span><b>1</b> <i>tacet</i> · <b>2</b> <i>reduction</i> · <b>3</b> <i>tutti</i> · <b>J K</b> bars · <b>G</b> to the graph<br>select words, then write a note or <b>@</b>a part · <b>H</b> lights</span>`;
  view.setItems(itemsFor(id));
  summoner.reset();
  requestAnimationFrame(() => view.relayout());
}

const blockEl = (bid) => view.column.querySelector(`[data-block="${CSS.escape(bid)}"]`);
function quoteRange(bid, quote) {
  return () => {
    const e = blockEl(bid); if (!e) return null;
    const i = e.textContent.indexOf(quote); if (i < 0) return null;
    return rangeAt(e, i, i + quote.length);
  };
}
const KIND = { highlight: 'highlight', note: 'note', crossref: 'cross-reference', objection: 'objection', question: 'question' };

function itemsFor(id) {
  const items = [];
  for (const a of [...A.annotationsOn(id), ...added.filter((x) => x.textId === id)]) {
    const links = (a.links || []).map((l) => `<a class="xref" href="${hrefFor(l)}">${esc(A.label(l) || l)}</a>`).join('');
    items.push({
      id: a.id, part: 'ines', kind: a.kind, date: a.date,
      range: quoteRange(a.target, a.quote),
      html: `<div class="when"><span class="kind">${KIND[a.kind]}</span><span>${fmt(a.date)}</span></div>
        <div class="body">${a.note ? md(a.note) : `<span class="qonly">“${esc(a.quote.length > 90 ? a.quote.slice(0, 88) + '…' : a.quote)}”</span>`}</div>${links ? `<div class="links">${links}</div>` : ''}`,
    });
  }
  // agents: readings (block-level) and the residue of summonses (span-level)
  for (const ag of AGENTS) {
    for (const i of A.agent(ag).memory.interpretations) {
      if (!(i.target === id || i.target.startsWith(id + ':'))) continue;
      const bid = i.target === id ? A.get(id).blocks[0].id : i.target;
      items.push({
        id: i.id, part: ag, kind: 'reading', date: i.date, el: null,
        range: () => { const e = blockEl(bid); if (!e) return null; const r = document.createRange(); r.selectNodeContents(e); return r; },
        html: `<div class="when"><span class="kind p-${ag}">${PARTS[ag].short} · reading</span><span>${fmt(i.date)}</span><span>conf. ${i.confidence.toFixed(2)}</span></div>
          <div class="body"><span class="title">${esc(i.title)}</span>${md(clip(i.text, 46))}</div>`,
      });
    }
  }
  for (const s of A.summons) {
    if (!(s.anchor.ref === id || s.anchor.ref.startsWith(id + ':'))) continue;
    if (summoner.isLive(s.id)) continue;
    items.push(glossItem(s));
  }
  for (const k of (window.TACET_KEPT || []).filter((k) => k.textId === id)) items.push(k.item());
  return items;
}

export function glossItem(s) {
  const g = s.residue.gloss.replace(/\s+—\s+\w[\w ]*$/, '');
  return {
    id: s.id, part: s.agent, kind: 'cue', date: s.date,
    range: quoteRange(s.anchor.ref, s.anchor.quote),
    html: `<div class="when"><span class="kind p-${s.agent}">${PARTS[s.agent].short} · cue</span><span>${fmt(s.date)}</span></div>
      <div class="body"><span class="quote">${esc(s.prompt)}</span>${md(g)}</div><span class="sig p-${s.agent}">— ${PARTS[s.agent].name}, kept</span>`,
  };
}

function clip(t, n) { const w = t.split(/\s+/); return w.length <= n ? t : w.slice(0, n).join(' ') + ' …'; }
function hrefFor(id) {
  const tp = A.typeOf(id);
  if (tp === 'memory') return `#human-memory?id=${id}`;
  if (tp === 'chapter') return `#studio?ch=${id}`;
  if (tp === 'block' || tp === 'text' || tp === 'footnote') return `#reader?text=${id.split(':')[0]}&at=${id}`;
  if (tp === 'discovery') return `#discovery?id=${id}`;
  return '#library';
}

export function addHerNote(note) { added.push(note); }

export async function show(q) {
  const id = q.text && A.get(q.text) ? q.text : (textId || 't-moby-dick-42');
  if (id !== textId) render(id);
  else if (view.dirty) view.relayout();
  if (q.dyn) view.setDyn(q.dyn);
  else view.setDyn(view.dyn);
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  view.relayout();
  if (q.at) { const e = blockEl(q.at); if (e) view.scrollToY(e.getBoundingClientRect().top - view.score.getBoundingClientRect().top + 30); }
  if (q.route === 'summon') await summoner.demo(q);
  else if (q.at || q.text) summoner.reset();
  else if (!q.at && !q.keep) view.scroll.scrollTop = 0;
}
export function hide() { summoner.close?.(); }

export function wantsKey(k) { return k === 'g' || k === 'G'; }
// G: the bar at the cue leaves the page and becomes one note in the whole score.
function toGraph() {
  const cue = view.scroll.getBoundingClientRect().top + view.scroll.clientHeight * 0.38;
  const bars = [...view.column.querySelectorAll('[data-block]')];
  const b = bars.find((e) => { const r = e.getBoundingClientRect(); return r.top <= cue && r.bottom >= cue; }) || bars.find((e) => e.getBoundingClientRect().top > cue) || bars[0];
  if (!b) return go('graph');
  const r = b.getBoundingClientRect(); const W = window.innerWidth, H = window.innerHeight;
  b.classList.add('leaving');
  attacca({ left: r.left, top: r.top, width: r.width, height: r.height }, 'color-mix(in srgb, var(--ink) 18%, transparent)', () => { b.classList.remove('leaving'); go('graph', { focus: b.dataset.block }); },
    { left: W / 2 + 134, top: 52 + (H - 52) / 2 - 6, width: 12, height: 12 });
}
export function key(e) {
  const k = e.key;
  if (k === '1') view.setDyn('tacet'); else if (k === '2') view.setDyn('reduction'); else if (k === '3') view.setDyn('tutti');
  else if (k === 'j' || k === 'J' || k === 'k' || k === 'K') stepBar(k.toLowerCase() === 'j' ? 1 : -1);
  else if (k === 'Escape') summoner.cancel();
  else if (k === 'g' || k === 'G') toGraph();
  else summoner.key?.(e);
}
function stepBar(d) {
  const cue = view.scroll.scrollTop + view.scroll.clientHeight * 0.38;
  const ys = [...view.column.querySelectorAll('[data-n]')].map((e) => e.getBoundingClientRect().top - view.score.getBoundingClientRect().top + 30);
  const next = d > 0 ? ys.find((y) => y > cue + 4) : [...ys].reverse().find((y) => y < cue - 4);
  if (next != null) view.scrollToY(next, true);
}
export { view as readerView };
