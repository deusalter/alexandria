// Lucubration — summoning: an answer is light arriving in the margin, in the agent's own kind.
// Claude: reflected (lines fade up). Codex: transmitted (a hard slit reveals each word).
// Antigravity: phosphorescent (grains brighten, then settle).
import { A, h, $, $$, md, fmt, seal, sleep, AGENTS, esc } from './core.js';

const WHITE = /\bwhit(?:e|es|er|est|eness|ened|ens|ening|ish)\b/gi;
const count = (s, re) => (s.match(re) || []).length;

function whiteCount() {
  const t = A.get('t-moby-dick-42');
  const per = t.blocks.map(b => ({ n: b.n, c: count(b.text, WHITE), words: b.text.split(/\s+/).length }));
  const fn = t.footnotes.reduce((s, f) => s + f.paragraphs.reduce((x, p) => x + count(p, WHITE), 0), 0);
  const total = per.reduce((s, p) => s + p.c, 0);
  const forms = {}; t.blocks.forEach(b => (b.text.match(WHITE) || []).forEach(w => { const k = w.toLowerCase(); forms[k] = (forms[k] || 0) + 1; }));
  const top = [...per].sort((a, b) => b.c - a.c)[0];
  const withIt = per.filter(p => p.c).length;
  const p3 = per.find(p => p.n === 3);
  const ch7 = A.get('ms-unlit/07'); const ch7c = ch7.text.reduce((s, p) => s + count(p, WHITE), 0);
  const ch7w = ch7.text.join(' ').split(/\s+/).length;
  const formList = Object.entries(forms).sort((a, b) => b[1] - a[1]).map(([k, v]) => `“${k}” ${v}`).join(', ');
  const per1k = (total / t.words * 1000).toFixed(1), per1k7 = (ch7c / ch7w * 1000).toFixed(1);
  return [
    `${total} in the body of the chapter, ${t.words.toLocaleString('en-GB')} words, and ${fn} more in the two footnotes. By form: ${formList}. That is ${per1k} per thousand words.`,
    `It occurs in ${withIt} of the ${t.blocks.length} paragraphs. The densest is ¶${top.n}, with ${top.c}${top.n === 3 ? `: it is a single sentence of ${p3.words} words` : `; ¶3, the single sentence of ${p3.words} words, has ${p3.c}`}.`,
    `Your chapter 7, “The White on the Sheet”, ${ch7w.toLocaleString('en-GB')} words at HEAD: ${ch7c}, or ${per1k7} per thousand. I have not counted “blank”, “pale” or “colourless”, which you use instead. Say if you want them in.`,
    `These are counts of the strings in the files you have. They are not a reading.`
  ];
}

export function composeAnswer(agent, block, quote, prompt) {
  const s = A.summons.find(x => x.agent === agent && x.anchor.ref === block && (quote.includes(x.anchor.quote.slice(0, 30)) || x.anchor.quote.includes(quote.slice(0, 30))));
  if (s) {
    const mem = s.residue.memory.map(id => A.get(id)).find(m => m && m.confidence != null);
    return { id: s.id, date: s.date, paras: s.response, followups: s.followups, conf: mem ? mem.confidence : .6, residue: s.residue };
  }
  if (agent === 'codex' && /white|how many|count|say it/i.test(prompt + quote)) {
    return { date: A.meta.today, paras: whiteCount(), followups: [], conf: .97, residue: { gloss: 'Counts only. See the paragraph table in my memory. — Codex', crossrefs: [], memory: [] } };
  }
  const blk = A.get(block);
  const marks = A.annotations.filter(a => a.target === block);
  const interp = A.agent(agent).memory.interpretations.find(i => i.target === block);
  const label = A.label(block);
  if (agent === 'codex') {
    const words = quote.split(/\s+/).length;
    const key = (quote.match(/[\p{L}’]{5,}/gu) || []).sort((a, b) => b.length - a.length)[0] || quote.split(' ')[0];
    const re = new RegExp('\\b' + key.replace(/[^\p{L}]/gu, '.') + '\\b', 'giu');
    let inTexts = 0; A.texts.forEach(t => t.blocks.forEach(b => { inTexts += count(b.text || (b.lines || []).map(l => l.text).join(' '), re); }));
    let inMs = 0; A.manuscripts.forEach(m => m.chapters.forEach(c => (c.text || c.opening || []).forEach(p => inMs += count(p, re))));
    return { date: A.meta.today, conf: .95, followups: [], residue: { gloss: `“${key}”: ${inTexts} in the six texts, ${inMs} in your drafts. — Codex`, crossrefs: [], memory: [] }, paras: [
      `The selection is ${words} words from ${label}. You have marked this ${blk && blk.type ? 'paragraph' : 'place'} ${marks.length} time${marks.length === 1 ? '' : 's'}${marks.length ? ', first on ' + fmt(marks[0].date) : ''}.`,
      `“${key}” occurs ${inTexts} times across the six texts on your desk and ${inMs} times in the drafts I can see (full chapters and openings only).`,
      interp ? `I have a standing note on this ${'paragraph'}: “${interp.title}”. It is in my memory, dated ${fmt(interp.date)}.` : `I have nothing else on it. I can only count what is in the files.`] };
  }
  const name = AGENTS[agent].name;
  if (interp) {
    return { date: A.meta.today, conf: interp.confidence, followups: [], residue: { gloss: `${interp.title}. — ${name}`, crossrefs: [], memory: [interp.id] }, paras: [
      `I have read this before, on ${fmt(interp.date)}, and I wrote it down under “${interp.title}”. I would still say this:`, interp.text,
      agent === 'claude' ? `My confidence in that is ${interp.confidence.toFixed(2)}. Ask me something narrower about these words and I will look again rather than repeat myself.` : `Half of what I bring back does not survive. This one has, so far (${interp.confidence.toFixed(2)}).`] };
  }
  return { date: A.meta.today, conf: .3, followups: [], residue: { gloss: '', crossrefs: [], memory: [] }, paras: [
    agent === 'claude' ? `I would rather not answer from nothing. What I can see: these are ${quote.split(/\s+/).length} words from ${label}, and you have marked this place ${marks.length} time${marks.length === 1 ? '' : 's'}.` : `Nothing in my notes has this shape yet. I will look sideways (instruments, charts, the physiology of seeing) and come back with what holds.`,
    marks.length ? `Your note${marks.length > 1 ? 's' : ''}: ${marks.filter(m => m.note).map(m => '“' + m.note + '” (' + fmt(m.date) + ')').join('; ') || 'highlight only'}.` : `Tell me what you want to know about it: what it is doing, where it comes from, or whether it is true.`] };
}

/* words, with *italic* runs carried across */
function tokens(text) {
  const out = []; let it = false;
  for (const w of text.split(/\s+/)) {
    let x = w, open = it;
    if (x.startsWith('*')) { open = true; x = x.slice(1); }
    let close = false;
    if (/\*[^\p{L}]*$/u.test(x)) { close = true; x = x.replace(/\*([^\p{L}]*)$/u, '$1'); }
    out.push({ w: x, em: open || it }); it = (open || it) && !close;
  }
  return out;
}

async function streamPara(p, text, agent, instant) {
  const toks = tokens(text);
  if (instant) { p.innerHTML = md(text); return; }
  const base = agent === 'codex' ? 26 : agent === 'claude' ? 40 : 34;
  for (const t of toks) {
    const s = document.createElement('span'); s.className = 'w w-' + AGENTS[agent].cls;
    s.innerHTML = (t.em ? `<em>${esc(t.w)}</em>` : esc(t.w)) + ' ';
    p.append(s);
    await sleep(base + Math.random() * base * .8 + (/[.;:]$/.test(t.w) ? 140 : 0));
  }
}

export function summon(field, { agent, prompt, ans, instant, onRelayout, onAct, onFold }) {
  const body = h('div', { class: 'ans-flow' });
  const verdictLine = h('div', { class: 'ans-verdict' });
  const acts = h('div', { class: 'ans-acts' },
    h('button', { class: 'sc', onclick: () => onAct('kept') }, h('span', { html: seal('human', 1, 10) }), ' keep', h('span', { class: 'k' }, 'k')),
    h('button', { class: 'sc', onclick: () => onAct('contested') }, h('span', { class: 'occ' }), ' contest', h('span', { class: 'k' }, 'o')),
    h('button', { class: 'sc', onclick: () => onAct('dismissed') }, 'let it go dark', h('span', { class: 'k' }, 'g')),
    h('button', { class: 'sc', onclick: () => onFold() }, 'fold to gloss', h('span', { class: 'k' }, 'esc')));
  field.append(body, verdictLine, acts);
  const gloss = h('div', { class: 'ans-gloss' });
  field.append(gloss);

  async function voice(agent, prompt, ans, instant, isTurn) {
    const a = AGENTS[agent];
    const blk = h('div', { class: `ans-voice av-${a.cls}` });
    blk.append(
      h('div', { class: 'ans-prompt' }, h('span', { class: 'c-ines', html: seal('human', 1, 11) }), h('span', { class: 'v-ines', html: md(prompt) })),
      h('div', { class: 'ans-head' }, h('span', { class: 'c-' + a.cls, html: seal(agent, ans.conf, 16) }), h('span', { class: 'sc an' }, a.name), h('span', { class: 'sc' }, a.light + ' light'), h('span', { class: 'sc num conf' }, ans.conf.toFixed(2)), h('span', { class: 'sc num ad' }, fmt(ans.date))));
    const txt = h('div', { class: `ans-body v-${a.cls}` });
    blk.append(txt); body.append(blk);
    { const g0 = (ans.residue && ans.residue.gloss) || ((ans.paras[0] || '').match(/^[^.?!]+[.?!]/) || [''])[0] + ' — ' + a.name;
      gloss.append(h('div', { class: `gl-line v-${a.cls}` }, h('span', { class: 'c-' + a.cls, html: seal(agent, ans.conf, 12) }), h('span', { html: md(g0) }))); }
    field.classList.add('streaming'); field.dataset.streaming = agent;
    for (const para of ans.paras) { const p = h('p'); txt.append(p); await streamPara(p, para, agent, instant); onRelayout(); }
    for (const f of ans.followups || []) {
      if (!instant) await sleep(600);
      const isHer = f.who === 'ines';
      const fa = isHer ? null : AGENTS[f.who];
      blk.append(h('div', { class: 'ans-fu ' + (isHer ? 'fu-ines' : 'fu-' + fa.cls) }, h('span', { class: isHer ? 'c-ines' : 'c-' + fa.cls, html: seal(isHer ? 'human' : f.who, ans.conf, 11) }), h('span', { class: isHer ? 'v-ines' : 'v-' + fa.cls, html: md(f.text) })));
      onRelayout();
    }
    field.classList.remove('streaming'); delete field.dataset.streaming;
    const r = ans.residue || {};
    const left = [];
    if (r.gloss) left.push('a gloss');
    if (r.crossrefs?.length) left.push(`${r.crossrefs.length} ray${r.crossrefs.length > 1 ? 's' : ''}: ` + r.crossrefs.map(c => c.label).join(', '));
    if (r.memory?.length) left.push(`${r.memory.length} item${r.memory.length > 1 ? 's' : ''} carried to its memory (${r.memory.join(', ')})`);
    if (r.hypothesis) left.push(`hypothesis ${r.hypothesis.id}: ${r.hypothesis.from} → ${r.hypothesis.to}`);
    if (left.length) blk.append(h('div', { class: 'ans-res sc' }, 'leaves: ' + left.join(' · ')));
    onRelayout();
  }
  voice(agent, prompt, ans, instant);
  return {
    async turn(agent2, prompt2) {
      const block = field.closest('.rd-sheet') ? 't-moby-dick-42:fn1' : '';
      const ans2 = composeAnswer(agent2, block, '', prompt2);
      field.classList.add('two');
      await voice(agent2, prompt2, ans2, false, true);
    }
  };
}
