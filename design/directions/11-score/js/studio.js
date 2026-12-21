// C · Studio — her part, being written. The roll at left is what her hand has played before:
// nine committed versions of the chapter, and this sitting.
import { A, el, esc, md, fmt, sv, PARTS, AGENTS, TODAY } from './app.js';
import { ScoreView } from './score.js';
import { Summoner } from './summon.js';

let view, summoner, section, chId = null;
const session = new Map();           // paragraph element → { first, last, words0 }
const t0 = Date.now();
const VX = (i) => 6 + i * 7.2, SESSION_X = 80, SOURCE_X = 98;

// Chapter 7's nine states, after Codex (cx-i-03) and the repository log. Which bars each state touched
// is inferred from Codex's account and her commit messages; the first and last states are in the log.
const CH7_VERSIONS = [
  { hash: '0d8f6b4', date: '2021-02-14', what: 'first full draft, written in one go', bars: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 25, 26] },
  { hash: '—', date: '2021-02-15', what: 'he rules the neat line', bars: [23, 24] },
  { hash: '—', date: '2021-03-06', what: 'a lit lamp, the first time', bars: [4] },
  { hash: '—', date: '2021-09-12', what: 'Wybrow’s precedent: the Red Sea', bars: [9] },
  { hash: '—', date: '2022-07-17', what: 'the father’s map: Kong', bars: [17] },
  { hash: 'e41c9d2', date: '2022-11-03', what: 'retitled: The Blank on the Sheet → The White on the Sheet', bars: [0] },
  { hash: '—', date: '2023-08-20', what: 'the lamp out; Wybrow’s precedent moves to the coast of China', bars: [4, 9] },
  { hash: '—', date: '2025-01-26', what: 'the father’s map: the lake and the elephant', bars: [17] },
  { hash: '7c3b5de', date: '2026-06-02', what: 'he does not light the lamp. Third time I have cut the lamp.', bars: [4] },
];

export async function mount(sec) {
  section = sec;
  view = new ScoreView(sec, {
    rollX: (it) => it.kind === 'version' ? VX(it.v) + 3 : it.kind === 'session' ? SESSION_X : SOURCE_X,
    rollGuides(g, geo, top, bottom) {
      const vs = chId === 'ms-unlit/07' ? CH7_VERSIONS.length : 0;
      for (let i = 0; i < vs; i++) sv('line', { x1: geo.roll.l + VX(i) + 3, x2: geo.roll.l + VX(i) + 3, y1: top, y2: bottom, stroke: 'var(--rule-2)', 'stroke-width': .6, 'stroke-dasharray': '1 4' }, g);
      sv('line', { x1: geo.roll.l + SESSION_X, x2: geo.roll.l + SESSION_X, y1: top, y2: bottom, stroke: 'var(--rule)', 'stroke-width': .8, 'stroke-dasharray': '2 3' }, g);
    },
    bars: () => [...view.column.querySelectorAll('.prose > p')].map((e, i) => ({ el: e, label: String(i + 1) })),
    staffTop: () => { const f = view.column.querySelector('.prose > p'); return f ? f.offsetTop - 24 : 110; },
    staffBottom: () => { const f = view.column.querySelector('.prose'); return view.column.offsetTop + f.offsetTop + f.offsetHeight + 60; },
    afterDraw: (g) => heads(g),
    bracket: 'var(--ines)',
    floorL: () => { const s = view.notesL.querySelector('.msstrip'); return s ? s.offsetTop + s.offsetHeight + 24 : 0; },
  });
  section.classList.add('studio');
  summoner = new Summoner(view, {
    surface: 'studio', getTextId: () => chId,
    onNote: (n) => view.addItem(sourceItem({ id: n.id, date: n.date, kind: 'note', note: n.note, quote: n.quote, label: 'note' })),
  });
  document.querySelectorAll('#dyn button').forEach((b) => b.addEventListener('click', () => { if (section.classList.contains('on')) view.setDyn(b.dataset.dyn); }));
}

function heads(g) {
  const inner = view.parthead.querySelector('.inner'); inner.innerHTML = '';
  const off = view.parthead.getBoundingClientRect().left - g.sr.left;
  const add = (x, txt, cls = '', css = '') => { const s = el('span', 'pn ' + cls, txt); s.style.left = (x - off) + 'px'; s.style.cssText += css; inner.appendChild(s); return s; };
  if (chId === 'ms-unlit/07') add(g.roll.l + VX(4), 'nine states', '', 'font-family:var(--f-eng);font-style:italic;font-size:13px');
  add(g.roll.l + SESSION_X, 'now', '', 'color:var(--ines-t);font-family:var(--f-eng);font-style:italic;font-size:13px');
  add(g.col.l + 295, 'Ines Varley — her part', '', 'font-family:var(--f-ines);font-style:italic;font-size:15px;color:var(--ines-t)');
  for (const a of AGENTS) { const s = add(g.staff(a), PARTS[a].short, 'p-' + a); s.style.fontWeight = '600'; }
}

function chapterText(c) {
  if (c.text) return { paras: c.text, kind: 'complete' };
  if (c.opening) return { paras: c.opening, kind: 'opening' };
  return { paras: null, kind: 'none' };
}

function render(id) {
  chId = id; session.clear();
  const c = A.get(id), m = A.get(c.manuscriptId);
  const t = chapterText(c);
  const part = m.parts?.find((p) => p.n === c.part);
  view.column.innerHTML = `
    <div class="chead">
      <div class="tempo">${c.status === 'stalled' ? 'Fermata' : c.status === 'revised' ? 'Tempo giusto' : 'Rubato'}<b>${c.words.toLocaleString('en-GB')} words · ${esc(c.status)} · last touched ${fmt(c.lastEdited)}</b></div>
      <h1>${esc(c.title)}</h1>
      <div class="credit">${esc(m.title)}${part ? ` · Part ${['One', 'Two', 'Three'][part.n - 1]}, <i>${esc(part.title)}</i>` : ''} · chapter ${c.n}${c.formerTitle ? ` · <i>formerly “${esc(c.formerTitle)}”</i>` : ''}</div>
    </div>
    ${t.paras ? `<div class="prose ms" contenteditable="true" spellcheck="false">${t.paras.map((p, i) => `<p class="${i === 0 || /^—/.test(p) ? 'first' : ''}">${md(p)}</p>`).join('')}</div>
      ${t.kind === 'opening' ? `<p class="tacetnote">The archive holds only the opening of this chapter (${c.words.toLocaleString('en-GB')} words in all). What follows is <i>tacet</i> here: ${md(c.summary)}</p>` : ''}`
      : `<div class="prose ms" contenteditable="true" spellcheck="false"><p class="first"></p></div><p class="tacetnote"><i>Tacet.</i> No text of this chapter is in the archive. Her summary: ${md(c.summary)}</p>`}`;
  // the manuscript strip: every chapter, its length its duration
  view.notesL.querySelector('.msstrip')?.remove();
  const strip = el('div', 'msstrip');
  const total = Math.max(...A.manuscripts.map((x) => x.words));
  strip.innerHTML = `<div class="mss">${A.manuscripts.map((x) => `<button data-ms="${x.id}" class="${x.id === m.id ? 'on' : ''}">${esc(x.title)}</button>`).join('')}</div>
    <div class="chs">${m.chapters.map((ch) => {
      const h = Math.max(15, ch.words / total * 300);   // never shorter than its number
      const has = ch.text || ch.opening;
      return `<a href="#studio?ch=${ch.id}" class="ch s-${ch.status}${ch.id === id ? ' on' : ''}${has ? ' has' : ''}" title="${esc(ch.title)} — ${ch.words} words, ${ch.status}" style="height:${h}px"><span class="n">${ch.n}</span><span class="bar"></span>${ch.id === id ? `<span class="t">${esc(ch.title)}</span>` : ''}</a>`;
    }).join('')}</div>`;
  strip.querySelectorAll('[data-ms]').forEach((b) => b.addEventListener('click', () => {
    const mm = A.get(b.dataset.ms); const first = mm.chapters.find((x) => x.text) || mm.chapters[0]; location.hash = 'studio?ch=' + first.id;
  }));
  view.notesL.appendChild(strip);
  const prose = view.column.querySelector('.prose');
  prose.addEventListener('input', onInput);
  prose.addEventListener('keydown', onKey);
  view.setItems(itemsFor(id));
  footer();
  requestAnimationFrame(() => view.relayout());
}

const paraOf = (n) => view.column.querySelectorAll('.prose > p')[n - 1];
function quoteRange(quote) {
  return () => {
    for (const p of view.column.querySelectorAll('.prose > p')) {
      const i = p.textContent.indexOf(quote);
      if (i >= 0) { const w = document.createTreeWalker(p, NodeFilter.SHOW_TEXT); let pos = 0, n; const r = document.createRange(); let ok = false; while ((n = w.nextNode())) { const L = n.nodeValue.length; if (!ok && i <= pos + L) { r.setStart(n, i - pos); ok = true; } if (ok && i + quote.length <= pos + L) { r.setEnd(n, i + quote.length - pos); return r; } pos += L; } }
    }
    return null;
  };
}
const paraRange = (n) => () => { const p = paraOf(n); if (!p) return null; const r = document.createRange(); r.selectNodeContents(p); return r; };

function sourceItem(s) {
  return {
    id: s.id, part: 'ines', kind: s.kind || 'source', date: s.date,
    range: s.quote ? quoteRange(s.quote) : paraRange(s.para),
    html: `<div class="when"><span class="kind">${esc(s.label)}</span><span>${fmt(s.date)}</span></div><div class="body">${md(s.note)}</div>${s.href ? `<div class="links"><a class="xref" href="${s.href}">${esc(s.link)}</a></div>` : ''}`,
  };
}

function itemsFor(id) {
  const items = [];
  if (id === 'ms-unlit/07') {
    CH7_VERSIONS.forEach((v, i) => {
      for (const b of v.bars) if (b > 0) items.push({ id: `v${i}-${b}`, part: 'ines', kind: 'version', v: i, date: v.date, range: paraRange(b) });
    });
    const mem = (mid, para, label, quote) => { const m = A.get(mid); return sourceItem({ id: mid, date: m.date, para, label, note: quote ? `“${quote}”` : m.text[0], href: `#human-memory?id=${mid}`, link: A.label(mid) }); };
    items.push(mem('h-2021-02-14', 1, 'the morning it was written', 'Wrote chapter 7 between eight and one without getting up. Garrow and the sheet.'));
    items.push(mem('h-2013-01-13', 19, 'source · a list at the map desk', 'four kinds of white'));
    items.push(mem('h-2019-03-17', 20, 'source · two years before', 'It did not feel empty. That’s the thing. It felt like too much.'));
    items.push(mem('h-2021-02-15', 23, 'the next day', 'Added the part where he rules the neat line. It makes it worse; the blank becomes part of the picture.'));
    // agents' readings
    const rd = (iid, para, whole) => { const i = A.get(iid); return { id: iid, part: i.agent, kind: 'reading', date: i.date, range: whole ? () => { const p = view.column.querySelector('.prose'); const r = document.createRange(); r.selectNodeContents(p); return r; } : paraRange(para), html: `<div class="when"><span class="kind p-${i.agent}">${PARTS[i.agent].short} · reading</span><span>${fmt(i.date)}</span><span>conf. ${i.confidence.toFixed(2)}</span></div><div class="body"><span class="title">${esc(i.title)}</span>${md(i.text)}</div>` }; };
    items.push(rd('cx-i-03', 0, true));
    items.push(rd('ag-i-03', 19));
    items.push(rd('cl-i-06', 26));
    const s = A.get('s-07');
    items.push({ id: s.id, part: s.agent, kind: 'cue', date: s.date, range: quoteRange(s.anchor.quote), html: `<div class="when"><span class="kind p-claude">Cl · cue</span><span>${fmt(s.date)}</span></div><div class="body"><span class="quote">${esc(s.prompt)}</span>${md(s.residue.gloss.replace(/\s+—\s+Claude$/, ''))}</div><span class="sig p-claude">— Claude Code, kept</span>` });
  } else {
    for (const ag of AGENTS) for (const i of A.agent(ag).memory.interpretations) if (i.target === id) items.push({ id: i.id, part: ag, kind: 'reading', date: i.date, range: () => { const p = view.column.querySelector('.prose'); const r = document.createRange(); r.selectNodeContents(p); return r; }, html: `<div class="when"><span class="kind p-${ag}">${PARTS[ag].short} · reading</span><span>${fmt(i.date)}</span></div><div class="body"><span class="title">${esc(i.title)}</span>${md(i.text)}</div>` });
    for (const s of A.summons) if (s.anchor.ref === id) items.push({ id: s.id, part: s.agent, kind: 'cue', date: s.date, range: quoteRange(s.anchor.quote.replace(/\*/g, '')), html: `<div class="when"><span class="kind p-${s.agent}">${PARTS[s.agent].short} · cue</span><span>${fmt(s.date)}</span></div><div class="body"><span class="quote">${esc(s.prompt)}</span>${md(s.residue.gloss.replace(/\s+—\s+\w[\w ]*$/, ''))}</div>` });
  }
  return items;
}

// --- this sitting: the hand playing now ---
let relayT = 0;
function onInput() {
  const sel = getSelection();
  const p = sel.focusNode && (sel.focusNode.nodeType === 1 ? sel.focusNode : sel.focusNode.parentElement).closest('.prose > p');
  if (p) {
    const now = Date.now();
    let s = session.get(p);
    if (!s) {
      s = { first: now, last: now, words0: p.textContent.split(/\s+/).filter(Boolean).length };
      session.set(p, s);
      const pref = p;
      view.items.push({ id: 'sess-' + now, part: 'ines', kind: 'session', date: TODAY, el: pref, order: view.items.length, side: 'l' });
    }
    s.last = now;
  }
  footer();
  clearTimeout(relayT); relayT = setTimeout(() => view.relayout(), 120);
}
function onKey(e) {
  if (e.key === '@') {          // calling a part in from the line she is writing
    e.preventDefault();
    const sel = getSelection(); if (!sel.rangeCount) return;
    const p = (sel.focusNode.nodeType === 1 ? sel.focusNode : sel.focusNode.parentElement).closest('.prose > p'); if (!p) return;
    const txt = p.textContent; const off = (() => { const r = document.createRange(); r.selectNodeContents(p); r.setEnd(sel.focusNode, sel.focusOffset); return r.toString().length; })();
    let s = txt.lastIndexOf('.', off - 2) + 1; while (txt[s] === ' ') s++;
    let e2 = txt.indexOf('.', off); e2 = e2 < 0 ? txt.length : e2 + 1;
    const range = quoteRange(txt.slice(s, e2))();
    if (range) { sel.removeAllRanges(); sel.addRange(range); summoner.fromSelection(range); const inp = summoner.composer?.querySelector('input'); if (inp) { inp.value = '@'; } }
  }
  if (e.key === 'Escape') e.target.blur();
  e.stopPropagation();
}
function footer() {
  const prose = view.column.querySelector('.prose');
  const words = prose ? prose.textContent.split(/\s+/).filter(Boolean).length : 0;
  let added = 0; for (const [p, s] of session) added += p.textContent.split(/\s+/).filter(Boolean).length - s.words0;
  const mins = Math.max(0, Math.round((Date.now() - t0) / 60000));
  const c = A.get(chId), m = A.get(c.manuscriptId);
  view.foot.innerHTML = `<span><i>${esc(m.title)}</i> · ch. ${c.n} · ${words.toLocaleString('en-GB')} words on the stand · this sitting: ${mins} min, ${added >= 0 ? '+' : ''}${added} words · repo <b>${esc(m.repo.name)}</b> @ ${esc(m.repo.head)}</span><span>type anywhere in the chapter · <b>@</b> calls a part in at the line you are writing · <b>1 2 3</b> dynamics · <b>Esc</b> leaves the page</span>`;
}

export async function show(q) {
  const id = q.ch && A.get(q.ch) ? q.ch : (chId || 'ms-unlit/07');
  if (id !== chId) render(id);
  view.setDyn(q.dyn || view.dyn);
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  view.relayout();
  if (q.at) { const p = paraOf(+q.at); if (p) view.scrollToY(p.getBoundingClientRect().top - view.score.getBoundingClientRect().top + 20); }
  if (q.type) {                  // demonstrate: she continues the last paragraph
    const ps = view.column.querySelectorAll('.prose > p'); const p = ps[ps.length - 1];
    view.scrollToY(p.getBoundingClientRect().top - view.score.getBoundingClientRect().top + 40);
  }
}
export function key(e) {
  const k = e.key;
  if (k === '1') view.setDyn('tacet'); else if (k === '2') view.setDyn('reduction'); else if (k === '3') view.setDyn('tutti');
  else if (k === 'Escape') summoner.cancel();
}
export function hide() {}
