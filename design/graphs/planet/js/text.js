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
const HAND_LIVE = ['from a book', 'your own', 'Claude’s', 'Codex’s', 'Antigravity’s'];
const HAND_SHORT_LIVE = ['book', 'yours', 'Claude', 'Codex', 'Antigravity'];
const TYPE_WORD = { work: 'a work', author: 'an author', passage: 'a passage', note: 'a note', memory: 'a memory', scene: 'a scene', character: 'a character', motif: 'a motif', hypothesis: 'a hypothesis', discovery: 'a discovery' };
const REF_TYPE_WORD = { work: 'a work', text: 'a chapter', passage: 'a passage', block: 'a passage', footnote: 'a footnote', manuscript: 'a manuscript', chapter: 'a manuscript chapter', character: 'a character', annotation: 'a note', memory: 'a memory', motif: 'a motif', hypothesis: 'a hypothesis', discovery: 'a discovery', interpretation: 'an interpretation', research: 'a research note', understanding: 'an agent note', summons: 'a summon' };
const BOILERPLATE_RE = /project gutenberg|gutenberg\.org|gutenberg-tm|pglaf|distributed proofreading/i;
export const fmtYear = (y) => (typeof y === 'number' && isFinite(y) ? (y < 0 ? `${Math.abs(y)} BC` : String(y)) : '');

export function fieldBook(W, i, rels, { fmt, hosted = false }) {
  const n = W.g.nodes[i], ref = n.ref, A = W.A;
  const isLive = !!W.isLive;
  const pv = W.prov[i], h = W.heads[W.headIndex[W.head[i]]], massif = W.massifs[W.cl[i]];
  const onSlopes = W.head[i] === i ? `a summit of ${escH(massif.name)} (${fmt(h.count)} records on its slopes)` : `on the slopes of ${escH(short(W.g.nodes[h.node].label, 40))}, ${escH(massif.name)}`;
  let body;
  if (ref) body = realText(A, ref, isLive);
  else body = `<p class="gen">A generated survey point. Its name is plausible, not true: it was grown around the real records to give the land its true density, and no text stands behind it.</p>`;
  const handArr = isLive ? HAND_LIVE : HAND;
  const handShort = isLive ? HAND_SHORT_LIVE : HAND_SHORT;
  const refType = isLive && ref ? A.typeOf(ref) : null;
  const typeWord = (isLive && refType && REF_TYPE_WORD[refType]) || TYPE_WORD[TYPE_NAMES[W.type[i]]];
  const yrStr = fmtYear(n.year);
  const kindMeta = isLive
    ? `${typeWord}, ${handArr[pv]}${yrStr ? ` · ${pv === 0 ? yrStr : 'entered ' + yrStr}` : ''}`
    : `${typeWord}, ${handArr[pv]} · entered ${n.year} · ${W.real[i] ? 'a real record' : 'generated'}`;
  const openBtn = hosted && isLive && (n.ref || n.id)
    ? `<div class="actions"><button type="button" class="open-btn" data-open>Open in archive →</button></div>`
    : '';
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
      const edgeObj = W.g.edges[e];
      const showWhy = isLive && edgeObj && edgeObj.why && (W.cl[j] !== W.cl[i] || ep !== 0 || (k !== KIND.contains && !/^Sequential chapters in /.test(edgeObj.why)));
      const whyHtml = showWhy ? `<div class="why">${escH(edgeObj.why)}</div>` : '';
      rel += `<li data-j="${j}">${markSample(W.type[j], W.real[j], W.prov[j])}<span class="dir">${out ? '→' : '←'}</span> <span class="nm p${W.prov[j]}${W.real[j] ? '' : ' gen'}">${escH(short(other.label, 58))}</span>${away}<span class="how"> · ${handShort[ep]}${conf}</span>${whyHtml}</li>`;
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
  const closeHint = hosted && isLive ? 'Enter opens in archive · Esc closes · a line walks you there' : 'Esc closes the book · a line walks you there';
  return `<div class="leaf">
    <div class="hd">Survey point ${fmt(i + 1)} · ${onSlopes}</div>
    <h2 class="p${pv}${W.real[i] ? '' : ' gen'}">${escH(n.label)}</h2>
    <div class="kind">${markSample(W.type[i], W.real[i], pv)} ${kindMeta}</div>
    ${openBtn}
    <div class="body">${body}</div>
    <div class="rel"><div class="rh">Relations · ${fmt(rels.length)}${rels.length > 40 ? ' · forty drawn on the land' : ''}</div>${rel || '<p class="rest">None.</p>'}</div>
    <div class="close">${closeHint}</div>
  </div>`;
}
const short = (s, n) => (s.length > n ? s.slice(0, n - 1).replace(/[\s,·—-]+\S*$/, '') + '…' : s);
const trunc = (s, n = 900) => { s = String(s || ''); return s.length > n ? s.slice(0, n).replace(/\s+\S*$/, '') + ' …' : s; };

function excerptFromBlocks(blocks, maxChars = 480) {
  if (!Array.isArray(blocks) || !blocks.length) return [];
  const out = [];
  let total = 0;
  for (let i = 0; i < blocks.length && out.length < 2 && total < maxChars; i++) {
    const b = blocks[i];
    const raw = (b.lines ? b.lines.map((l) => l.text).join('\n') : (b.text || '')).trim();
    if (!raw || raw.length < 24 || BOILERPLATE_RE.test(raw)) continue;
    const clipped = trunc(raw, Math.max(180, maxChars - total));
    out.push(clipped);
    total += clipped.length;
  }
  return out;
}

function realText(A, ref, isLive = false) {
  const type = A.typeOf(ref), it = A.get(ref);
  if (!it) return `<p class="src">${escH(A.label(ref) || ref)}</p>`;
  const P = (s) => (s ? `<p>${md(s)}</p>` : '');
  const yrOf = (x) => (x && x.yearLabel) || (x && typeof x.year === 'number' ? fmtYear(x.year) : (x && x.year ? String(x.year) : ''));
  let h = '';
  try {
    if (type === 'work') {
      const yStr = yrOf(it);
      const chCount = isLive && Array.isArray(A.texts) ? A.texts.filter((t) => t.workId === it.id).length : 0;
      const meta = [it.author, yStr, it.translator ? 'tr. ' + it.translator : '', it.status, chCount ? `${chCount} ${chCount === 1 ? 'chapter' : 'chapters'}` : ''].filter(Boolean).map(escH).join(' · ');
      h += (meta ? `<p class="src">${meta}</p>` : '') + (it.note ? `<p class="hand">${md(it.note)}</p>` : '');
      if (it.passages && it.passages[0]) {
        h += `<blockquote>${md(trunc(it.passages[0].text, 420))}</blockquote>`;
      } else if (isLive && Array.isArray(A.texts)) {
        const firstCh = A.texts.find((t) => t.workId === it.id && t.blocks && t.blocks.length);
        const ex = firstCh ? excerptFromBlocks(firstCh.blocks, 420) : [];
        if (ex.length) h += ex.map((p) => `<blockquote>${md(p)}</blockquote>`).join('');
      }
    } else if (type === 'text') {
      const w = it.workId ? A.get(it.workId) : null;
      const yStr = w ? yrOf(w) : '';
      const meta = [w && w.author, w && (w.short || w.title), yStr, it.words ? `${it.words.toLocaleString('en-GB')} words` : ''].filter(Boolean).map(escH).join(' · ');
      if (meta) h += `<p class="src">${meta}</p>`;
      const ex = excerptFromBlocks(it.blocks, 640);
      if (ex.length) h += ex.map((p) => `<blockquote>${md(p)}</blockquote>`).join('');
      else { const t = A.textOf(ref); if (t) h += trunc(t, 640).split(/\n\n+/).slice(0, 2).map((p) => `<blockquote>${md(p)}</blockquote>`).join(''); }
    } else if (type === 'manuscript') {
      h += (it.premise ? `<p class="hand">${md(it.premise)}</p>` : '') + `<p class="src">${[it.kind, it.status, it.words ? `${it.words.toLocaleString('en-GB')} words` : ''].filter(Boolean).map(escH).join(' · ')}</p>`;
    } else if (type === 'motif') {
      h += (it.gloss ? `<p class="hand">${md(it.gloss)}</p>` : '') + `<p class="src">${isLive ? 'in your notes since' : 'in her notes since'} ${escH(it.since)}</p>`;
    } else if (type === 'annotation') {
      h += (it.quote ? `<blockquote>${md(it.quote)}</blockquote>` : '') + (it.note ? `<p class="hand">${md(it.note)}</p>` : '') + `<p class="src">${escH(it.kind || 'note')}${it.target ? ' on ' + escH(A.label(it.target) || '') : ''}${it.date ? ', ' + A.formatDate(it.date) : ''}</p>`;
    } else if (type === 'hypothesis') {
      const c = it.history && it.history.length ? it.history[it.history.length - 1].confidence : it.confidence;
      h += P(it.claim) + `<p class="src">${escH(it.status || 'hypothesis')}${c != null ? `, confidence ${(+c).toFixed(2)}` : ''}</p>` + (it.human ? `<p class="hand">${isLive ? 'Your reply:' : 'Her reply:'} ${md(it.human.text)}</p>` : '');
    } else if (type === 'discovery') {
      h += (it.thesis ? `<p><em>${md(it.thesis)}</em></p>` : '') + P(trunc(it.explanation, 600)) + `<p class="src">${[it.kind, it.status, it.strength != null ? `strength ${(+it.strength).toFixed(2)}` : ''].filter(Boolean).map(escH).join(' · ')}</p>` + (it.response ? `<p class="hand">${isLive ? 'Your answer:' : 'Her answer:'} ${md(it.response.text)}</p>` : '');
    } else if (type === 'chapter') {
      h += P(it.summary) + (it.opening && it.opening[0] ? `<blockquote>${md(trunc(it.opening[0], 420))}</blockquote>` : it.text && it.text[0] ? `<blockquote>${md(trunc(it.text[0], 420))}</blockquote>` : '') + `<p class="src">${[it.status, it.words ? `${it.words.toLocaleString('en-GB')} words` : ''].filter(Boolean).map(escH).join(', ')}</p>`;
    } else if (type === 'character') {
      h += P(it.note || it.role || '');
    } else if (type === 'memory') {
      h += (it.text || []).slice(0, 3).map((p) => P(trunc(p, 420))).join('') + `<p class="src">${[it.kind, it.date ? A.formatDate(it.date) : '', it.source].filter(Boolean).map(escH).join(' · ')}</p>`;
    } else if (type === 'interpretation') {
      h += P(trunc(it.text, 700)) + (it.confidence != null ? `<p class="src">confidence ${(+it.confidence).toFixed(2)}</p>` : '');
    } else {
      const t = A.textOf(ref);
      if (t) h += trunc(t, 900).split(/\n\n+/).map((p) => `<blockquote>${md(p)}</blockquote>`).join('');
      h += `<p class="src">${escH(A.label(ref) || ref)}</p>`;
    }
  } catch (err) { h = `<p class="src">${escH(ref)}</p>`; }
  return h || `<p class="src">${escH(A.label(ref) || ref)}</p>`;
}

// a quiet sentence from a real record, for the ambient captions
export function quoteFor(A, ref) {
  if (!ref) return null;
  const type = A.typeOf(ref), it = A.get(ref); if (!it) return null;
  const isLive = Boolean(A && A.meta && A.meta.live);
  let text = '', who = '';
  if (type === 'motif') { text = it.gloss; who = `${isLive ? 'your' : 'her'} gloss on ${it.name}`; }
  else if (type === 'annotation') { text = it.note || it.quote; who = it.note ? `${isLive ? 'your' : 'her'} note in the margin, ${A.formatDate(it.date)}` : A.label(it.target); }
  else if (type === 'memory') { text = (it.text || [])[0] || ''; who = `${it.kind}, ${A.formatDate(it.date)}${it.title ? ' — ' + it.title : ''}`; }
  else if (type === 'discovery') { text = it.thesis; who = `discovery by ${it.agent}, ${A.formatDate(it.date)} (${it.status})`; }
  else if (type === 'hypothesis') { text = it.claim; who = `${it.agent || A.provenanceOf(ref)}’s hypothesis, ${it.status}`; }
  else if (type === 'work') { text = it.note || ''; who = `${isLive ? 'your' : 'her'} note on ${it.short || it.title}`; }
  else if (type === 'chapter') { text = it.summary || (it.text && it.text[0]) || (it.opening && it.opening[0]) || ''; who = A.label(ref); }
  else if (type === 'text') { const ex = excerptFromBlocks(it.blocks, 240); text = ex[0] || ''; who = A.label(ref); }
  else if (type === 'passage' || type === 'block') { text = A.textOf(ref) || ''; who = A.label(ref); }
  else return null;
  text = String(text).replace(/\s+/g, ' ').trim();
  if (!text || text.length < 24) return null;
  if (text.length > 240) { const cut = text.slice(0, 240); const m = cut.match(/^(.{90,}?[.;:!?])\s/); text = m ? m[1] : cut.replace(/\s+\S*$/, '') + ' …'; }
  return { text: md(text), who };
}
