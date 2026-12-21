// text.js — what a survey point actually is: its real text, its relations, and the samples of the map's own marks.
import { KIND_NAMES, TYPE_NAMES, KIND } from './layout.js';

export const PROV_COL = [[0.17, 0.12, 0.085], [0.80, 0.24, 0.09], [0.66, 0.47, 0.02], [0.15, 0.31, 0.68], [0.46, 0.20, 0.60]];
const css = (c) => `rgb(${c.map((v) => Math.round(v * 255)).join(',')})`;
const escH = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const md = (s) => escH(s).replace(/\*(.+?)\*/g, '<em>$1</em>');

export function lineSample(kind, pv, w = 54) {
  const col = css(PROV_COL[pv]);
  const agent = pv >= 2;
  const dash = { 0: '', 1: '', 2: '4.4 2.8', 3: '0.1 4.8', 4: '6 2 1 2', 5: '11 4', 6: '6 2 1 2 1 2', 7: '0.1 7', 8: '' }[kind];
  const cap = kind === 3 || kind === 7 ? 'round' : 'butt';
  const x1 = 3, x2 = w - 3;
  let s = `<svg class="ls" width="${w}" height="14" viewBox="0 0 ${w} 14"><line x1="${x1}" y1="7" x2="${x2}" y2="7" stroke="#f3eedb" stroke-width="6" stroke-linecap="round" opacity=".85"/>`;
  if (kind === 1 && !agent) s += `<line x1="${x1}" y1="5" x2="${x2}" y2="5" stroke="${col}" stroke-width="0.9"/><line x1="${x1}" y1="9" x2="${x2}" y2="9" stroke="${col}" stroke-width="0.9"/>`;
  else if (kind === 7) s += `<line x1="${x1}" y1="7" x2="${x2}" y2="7" stroke="${col}" stroke-width="4" stroke-dasharray="${dash}" stroke-linecap="round"/><line x1="${x1}" y1="7" x2="${x2}" y2="7" stroke="#f3eedb" stroke-width="2" stroke-dasharray="${dash}" stroke-linecap="round"/>`;
  else if (kind === 8) { s += `<line x1="${x1}" y1="7" x2="${x2}" y2="7" stroke="${col}" stroke-width="2"/>`; for (let x = 7; x < x2; x += 9) s += `<line x1="${x}" y1="2" x2="${x}" y2="12" stroke="${col}" stroke-width="1.2"/>`; }
  else if (agent) s += `<line x1="${x1}" y1="7" x2="${x2}" y2="7" stroke="${col}" stroke-width="3.4" stroke-dasharray="${dash}" stroke-linecap="${cap}"/><line x1="${x1}" y1="7" x2="${x2}" y2="7" stroke="#f3eedb" stroke-width="1.3" stroke-dasharray="${dash}" stroke-linecap="${cap}"/>`;
  else s += `<line x1="${x1}" y1="7" x2="${x2}" y2="7" stroke="${col}" stroke-width="${kind === 3 ? 2.8 : 1.8}" stroke-dasharray="${dash}" stroke-linecap="${cap}"/>`;
  return s + '</svg>';
}
export function markSample(k, real, pv = 0) {
  const P = { 0: '<rect x="3" y="3" width="8" height="8"/>', 1: '<path d="M7 2v10M2 7h10" stroke-width="2.4"/>', 2: '<circle cx="7" cy="7" r="4.2"/>', 3: '<path d="M7 1.8L12.2 7 7 12.2 1.8 7z"/>', 4: '<path d="M2 3h10L7 12z"/>', 5: '<path d="M2 11h10L7 2z"/>', 6: '<path d="M3 3l8 8M11 3l-8 8" stroke-width="2.2"/>', 7: '<path d="M7 1.5l1.6 3.6 3.9.4-2.9 2.6.9 3.8L7 9.9l-3.4 2 .9-3.8-2.9-2.6 3.9-.4z"/>', 8: '<path d="M7 2l4.6 2.6v5L7 12.2 2.4 9.6v-5z"/>', 9: '<path d="M7 1v12M1 7h12M2.8 2.8l8.4 8.4M11.2 2.8l-8.4 8.4" stroke-width="1.6"/>' }[k];
  return `<svg class="ms" width="14" height="14" viewBox="0 0 14 14"><g fill="${real ? '#f4eedc' : 'none'}" stroke="${css(PROV_COL[pv])}" stroke-width="1.15">${P}</g></svg>`;
}

const HAND = ['from a book', 'in her own hand', 'Claude’s', 'Codex’s', 'Antigravity’s'];
const HAND_SHORT = ['book', 'her hand', 'Claude', 'Codex', 'Antigravity'];
const TYPE_WORD = { work: 'a work', author: 'an author', passage: 'a passage', note: 'a note', memory: 'a memory', scene: 'a scene', character: 'a character', motif: 'a motif', hypothesis: 'a hypothesis', discovery: 'a discovery' };

export function fieldBook(W, i, rels, { fmt }) {
  const n = W.g.nodes[i], ref = n.ref, A = W.A;
  const pv = W.prov[i], h = W.heads[W.headIndex[W.head[i]]], massif = W.massifs[W.cl[i]];
  const onSlopes = W.head[i] === i ? `a summit of ${escH(massif.name)} (${fmt(h.count)} records on its slopes)` : `on the slopes of ${escH(short(W.g.nodes[h.node].label, 40))}, ${escH(massif.name)}`;
  let body;
  if (ref) body = realText(A, ref);
  else body = `<p class="gen">A generated survey point. Its name is plausible, not true: it was grown around the real records to give the land its true density, and no text stands behind it.</p>`;
  // relations: the drawn forty grouped by kind, the rest counted by kind and destination
  const drawn = rels.slice(0, 40), rest = rels.slice(40);
  const byKind = new Map();
  for (const [j, e] of drawn) { const k = W.ek[e]; if (!byKind.has(k)) byKind.set(k, []); byKind.get(k).push([j, e]); }
  let rel = '';
  for (const k of [...byKind.keys()].sort((a, b) => (b === KIND.bridges) - (a === KIND.bridges) || byKind.get(b).length - byKind.get(a).length)) {
    const items = byKind.get(k);
    rel += `<div class="kg">${lineSample(k, k === KIND.inferred ? W.ep[items[0][1]] : W.ep[items[0][1]] , 40)}<span class="kn">${KIND_NAMES[k]}</span> <span class="kc">${items.length}</span></div><ul>`;
    for (const [j, e] of items) {
      const out = W.src[e] === i; const other = W.g.nodes[j]; const ep = W.ep[e];
      const away = W.cl[j] !== W.cl[i] ? ` <span class="away" data-m="${W.cl[j]}">${escH(W.massifs[W.cl[j]].name)}</span>` : '';
      const conf = k === KIND.inferred ? `, confidence ${W.conf[e].toFixed(2)}` : '';
      rel += `<li data-j="${j}">${markSample(W.type[j], W.real[j], W.prov[j])}<span class="dir">${out ? '→' : '←'}</span> <span class="nm p${W.prov[j]}${W.real[j] ? '' : ' gen'}">${escH(short(other.label, 58))}</span>${away}<span class="how"> · ${HAND_SHORT[ep]}${conf}</span></li>`;
    }
    rel += '</ul>';
  }
  if (rest.length) {
    const agg = new Map();
    for (const [j, e] of rest) { const key = W.ek[e] + ':' + W.cl[j]; agg.set(key, (agg.get(key) || 0) + 1); }
    const parts = [...agg.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([key, c]) => { const [k, cl] = key.split(':').map(Number); return `${fmt(c)} ${KIND_NAMES[k]} ${cl === W.cl[i] ? 'within ' + escH(massif.name) : 'to ' + escH(W.massifs[cl].name)}`; });
    const more = agg.size > 8 ? ', and a few more' : '';
    rel += `<p class="rest">Not drawn, to keep the land readable: ${fmt(rest.length)} more — ${parts.join('; ')}${more}.</p>`;
  }
  return `<div class="leaf">
    <div class="hd">Survey point ${fmt(i + 1)} · ${onSlopes}</div>
    <h2 class="p${pv}${W.real[i] ? '' : ' gen'}">${escH(n.label)}</h2>
    <div class="kind">${markSample(W.type[i], W.real[i], pv)} ${TYPE_WORD[TYPE_NAMES[W.type[i]]]}, ${HAND[pv]} · entered ${n.year} · ${W.real[i] ? 'a real record' : 'generated'}</div>
    <div class="body">${body}</div>
    <div class="rel"><div class="rh">Relations · ${fmt(rels.length)}${rels.length > 40 ? ' · forty drawn on the land' : ''}</div>${rel || '<p class="rest">None.</p>'}</div>
    <div class="close">Esc closes the book · a line walks you there</div>
  </div>`;
}
const short = (s, n) => (s.length > n ? s.slice(0, n - 1).replace(/[\s,·—-]+\S*$/, '') + '…' : s);
const trunc = (s, n = 900) => (s.length > n ? s.slice(0, n).replace(/\s+\S*$/, '') + ' …' : s);

function realText(A, ref) {
  const type = A.typeOf(ref), it = A.get(ref);
  const P = (s) => `<p>${md(s)}</p>`;
  let h = '';
  try {
    if (type === 'work') h += `<p class="src">${escH(it.author)}, ${escH(it.yearLabel || it.year)}${it.translator ? ', tr. ' + escH(it.translator) : ''}${it.status ? ' · ' + escH(it.status) : ''}</p>` + (it.note ? `<p class="hand">${md(it.note)}</p>` : '') + (it.passages && it.passages[0] ? `<blockquote>${md(trunc(it.passages[0].text, 420))}</blockquote>` : '');
    else if (type === 'manuscript') h += `<p class="hand">${md(it.premise)}</p><p class="src">${escH(it.kind)} · ${escH(it.status)} · ${(it.words || 0).toLocaleString('en-GB')} words</p>`;
    else if (type === 'motif') h += `<p class="hand">${md(it.gloss)}</p><p class="src">in her notes since ${it.since}</p>`;
    else if (type === 'annotation') h += `<blockquote>${md(it.quote)}</blockquote>` + (it.note ? `<p class="hand">${md(it.note)}</p>` : '') + `<p class="src">${escH(it.kind)} on ${escH(A.label(it.target) || '')}, ${A.formatDate(it.date)}</p>`;
    else if (type === 'hypothesis') { const c = it.history && it.history.length ? it.history[it.history.length - 1].confidence : it.confidence; h += P(it.claim) + `<p class="src">${escH(it.status)}, confidence ${(+c).toFixed(2)}</p>` + (it.human ? `<p class="hand">Her reply: ${md(it.human.text)}</p>` : ''); }
    else if (type === 'discovery') h += `<p><em>${md(it.thesis)}</em></p>` + P(trunc(it.explanation, 600)) + `<p class="src">${escH(it.kind)} · ${escH(it.status)} · strength ${(+it.strength).toFixed(2)}</p>` + (it.response ? `<p class="hand">Her answer: ${md(it.response.text)}</p>` : '');
    else if (type === 'chapter') h += P(it.summary) + (it.opening ? `<blockquote>${md(trunc(it.opening[0], 420))}</blockquote>` : it.text ? `<blockquote>${md(trunc(it.text[0], 420))}</blockquote>` : '') + `<p class="src">${escH(it.status)}, ${(it.words || 0).toLocaleString('en-GB')} words</p>`;
    else if (type === 'character') h += P(it.note || it.role || '');
    else if (type === 'memory') h += (it.text || []).slice(0, 3).map((p) => P(trunc(p, 420))).join('') + `<p class="src">${escH(it.kind)}, ${A.formatDate(it.date)}${it.source ? ' · ' + escH(it.source) : ''}</p>`;
    else if (type === 'interpretation') h += P(trunc(it.text, 700)) + `<p class="src">confidence ${(+it.confidence).toFixed(2)}</p>`;
    else { const t = A.textOf(ref); if (t) h += trunc(t, 900).split(/\n\n+/).map((p) => `<blockquote>${md(p)}</blockquote>`).join(''); h += `<p class="src">${escH(A.label(ref) || ref)}</p>`; }
  } catch (err) { h = `<p class="src">${escH(ref)}</p>`; }
  return h || `<p class="src">${escH(A.label(ref) || ref)}</p>`;
}

// a quiet sentence from a real record, for the ambient captions
export function quoteFor(A, ref) {
  if (!ref) return null;
  const type = A.typeOf(ref), it = A.get(ref); if (!it) return null;
  let text = '', who = '';
  if (type === 'motif') { text = it.gloss; who = `her gloss on ${it.name}`; }
  else if (type === 'annotation') { text = it.note || it.quote; who = it.note ? `her note in the margin, ${A.formatDate(it.date)}` : A.label(it.target); }
  else if (type === 'memory') { text = (it.text || [])[0] || ''; who = `${it.kind}, ${A.formatDate(it.date)}${it.title ? ' — ' + it.title : ''}`; }
  else if (type === 'discovery') { text = it.thesis; who = `discovery by ${it.agent}, ${A.formatDate(it.date)} (${it.status})`; }
  else if (type === 'hypothesis') { text = it.claim; who = `${it.agent || A.provenanceOf(ref)}’s hypothesis, ${it.status}`; }
  else if (type === 'work') { text = it.note || ''; who = `her note on ${it.short || it.title}`; }
  else if (type === 'chapter') { text = it.summary; who = A.label(ref); }
  else if (type === 'passage' || type === 'block') { text = A.textOf(ref) || ''; who = A.label(ref); }
  else return null;
  text = String(text).replace(/\s+/g, ' ').trim();
  if (!text || text.length < 24) return null;
  if (text.length > 240) { const cut = text.slice(0, 240); const m = cut.match(/^(.{90,}?[.;:!?])\s/); text = m ? m[1] : cut.replace(/\s+\S*$/, '') + ' …'; }
  return { text: md(text), who };
}
