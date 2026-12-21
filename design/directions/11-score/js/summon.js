// The cue: select words, write an entry at their height, and an agent answers in its own staff.
import { A, el, esc, md, fmt, sv, articulation, PARTS, AGENTS, TODAY, inkVar, inkText , reducedMotion } from './app.js';

window.TACET_KEPT = window.TACET_KEPT || [];
const WPS = 26;   // words a second: a fast reading pace, so an answer can be followed as it arrives

export class Summoner {
  constructor(view, opts) {
    this.view = view; this.opts = opts;
    this.live = new Set();
    this.hl = null;
    view.column.addEventListener('mouseup', () => setTimeout(() => this.fromSelection(), 0));
    view.column.addEventListener('keyup', (e) => { if (e.key === '@') this.fromSelection(); });
  }
  isLive(id) { return this.live.has(id); }
  reset() { this.cancel(); for (const a of [...this.view.answers]) a.remove(); this.live.clear(); }

  // --- 1. the entry: her composer, at the height of the selection ---
  fromSelection(forced) {
    const sel = window.getSelection();
    let range = forced;
    if (!range) {
      if (!sel.rangeCount || sel.isCollapsed) return;
      range = sel.getRangeAt(0);
      if (!this.view.column.contains(range.commonAncestorContainer)) return;
    }
    const blk = (range.startContainer.nodeType === 1 ? range.startContainer : range.startContainer.parentElement).closest('[data-block]');
    if (!blk) return;
    const quote = range.toString().replace(/\s+/g, ' ').trim();
    if (quote.length < 2) return;
    this.anchor = { block: blk.dataset.block, quote, range: range.cloneRange() };
    try { CSS.highlights.set('summon', new Highlight(this.anchor.range)); } catch {}
    this.openComposer();
  }

  openComposer(prefill = '') {
    this.cancelComposer();
    const r = this.anchor.range.getBoundingClientRect();
    const y = r.top - this.view.score.getBoundingClientRect().top - 6;
    const c = el('div', 'composer');
    c.innerHTML = `<div class="lab"><span>${fmt(TODAY)}</span><span>her entry</span></div>
      <input type="text" spellcheck="false" placeholder="a note, or @claude…" value="${esc(prefill)}">
      <div class="hint"><b>Enter</b> keeps it as your note<br>or call a part in: ${AGENTS.map((a) => `<button class="p-${a}" data-h="${PARTS[a].handle}">${PARTS[a].handle}</button>`).join(' ')} · <b>Esc</b></div>`;
    c.style.top = y + 'px';
    this.view.notesL.appendChild(c);
    this.composer = c; this.view.section.classList.add('composing');
    if (+this.view.section.dataset.answering) this.view.morph();   // her margin returns while she writes
    const inp = c.querySelector('input');
    c.querySelectorAll('[data-h]').forEach((b) => b.addEventListener('mousedown', (e) => { e.preventDefault(); inp.value = (inp.value.replace(/@\w*$/, '') + ' ' + b.dataset.h + ' ').trimStart(); inp.focus(); }));
    inp.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); this.submit(inp.value.trim()); }
      if (e.key === 'Escape') { e.preventDefault(); this.cancel(); }
      e.stopPropagation();
    });
    setTimeout(() => inp.focus({ preventScroll: true }), 0);
  }
  cancelComposer() {
    const was = !!this.composer;
    this.composer?.remove(); this.composer = null; this.view.section.classList.remove('composing');
    if (was && +this.view.section.dataset.answering) this.view.morph();
  }
  cancel() { this.cancelComposer(); try { CSS.highlights.delete('summon'); } catch {} }

  submit(text) {
    if (!text) return this.cancel();
    const handles = [...text.matchAll(/@(claude|codex|antigravity)\b/gi)].map((m) => m[1].toLowerCase());
    const anchor = this.anchor;
    this.cancelComposer();
    if (!handles.length) {           // her own note: a legato bar in this year's column
      const note = { id: 'a-new-' + Date.now(), date: TODAY, kind: this.contesting ? 'objection' : 'note', target: anchor.block, quote: anchor.quote, note: text, links: [], textId: this.opts.getTextId() };
      this.contesting = null;
      this.opts.onNote ? this.opts.onNote(note) : import('./reader.js').then((m) => { m.addHerNote(note); this.view.addItem(this.herItem(note)); });
      try { CSS.highlights.delete('summon'); } catch {}
      return;
    }
    const uniq = [...new Set(handles)].slice(0, 2);
    // divisi: both parts enter on the same beat and play at once, side by side
    uniq.forEach((ag) => new Answer(this, ag, anchor, text, respond(ag, anchor, text, this.opts), { divisi: uniq.length > 1 }));
    this.view.setAnswering();
    // bring the entry up the page so both parts can be read as they play
    const ay = anchor.range.getBoundingClientRect().top - this.view.score.getBoundingClientRect().top;
    this.view.scroll.scrollTo({ top: Math.max(0, ay - this.view.scroll.clientHeight * 0.16), behavior: reducedMotion() ? 'auto' : 'smooth' });
    try { CSS.highlights.delete('summon'); } catch {}
  }

  herItem(n) {
    return {
      id: n.id, part: 'ines', kind: n.kind, date: n.date,
      range: () => { const e = this.view.column.querySelector(`[data-block="${CSS.escape(n.target)}"]`); if (!e) return null; const i = e.textContent.indexOf(n.quote); if (i < 0) return null; const r = document.createRange(); return rangeFrom(e, i, i + n.quote.length) || r; },
      html: `<div class="when"><span class="kind">${n.kind === 'objection' ? 'contest' : 'note'}</span><span>${fmt(n.date)}</span><span>now</span></div><div class="body">${md(n.note)}</div>`,
    };
  }

  // --- #summon: a cue already given, the answer arriving ---
  async demo(q) {
    const s = A.get(q.s || 's-01');
    if (!s) return;
    this.reset();
    const blk = this.view.column.querySelector(`[data-block="${CSS.escape(s.anchor.ref)}"]`);
    if (!blk) return;
    const i = blk.textContent.indexOf(s.anchor.quote);
    const range = rangeFrom(blk, i, i + s.anchor.quote.length);
    const y = range.getBoundingClientRect().top - this.view.score.getBoundingClientRect().top;
    this.view.scrollToY(y + 40);
    this.anchor = { block: s.anchor.ref, quote: s.anchor.quote, range };
    try { CSS.highlights.set('summon', new Highlight(range)); } catch {}
    this.live.add(s.id);
    this.view.setItems(this.view.items.filter((it) => it.id !== s.id));
    this.view.relayout();
    const ans = new Answer(this, s.agent, this.anchor, s.prompt, fromSummons(s), {});
    ans.skipTo(q.done ? 1 : +(q.at || 0.55));
    this.view.setAnswering();
  }
  key(e) {
    const a = [...this.view.answers].find((x) => x.done && !x.folded);
    if (!a) return;
    if (e.key === 'k' && e.shiftKey) return;
    if (e.key === 'Enter') a.keep();
  }
}

function rangeFrom(root, s, e) {
  const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT); let pos = 0, n; const r = document.createRange(); let ok = false;
  while ((n = w.nextNode())) { const L = n.nodeValue.length; if (!ok && s <= pos + L) { r.setStart(n, s - pos); ok = true; } if (ok && e <= pos + L) { r.setEnd(n, e - pos); return r; } pos += L; }
  return ok ? r : null;
}

// --- 2. the answer: written into the agent's staff, its mark growing as it writes ---
class Answer {
  constructor(sm, agent, anchor, prompt, resp, o) {
    this.sm = sm; this.view = sm.view; this.agent = agent; this.anchor = anchor; this.resp = resp; this.o = o;
    this.words = resp.paragraphs.map((p) => p.split(/(\s+)/));
    this.total = this.words.reduce((n, p) => n + p.filter((w) => w.trim()).length, 0);
    this.shown = 0; this.done = false; this.folded = false;
    const e = el('div', `answer ${agent}`);
    e.innerHTML = `<div class="partname p-${agent}">${PARTS[agent].name}${o.divisi ? ' <i>div.</i>' : ''}</div><div class="cuehead"><span class="cue p-${agent}">cue · ${PARTS[agent].name}${o.divisi ? ' · <i>divisi</i>' : ''}</span><span>${fmt(resp.date || TODAY)}</span></div>
      <p class="prompt">${esc(prompt)}</p><div class="txt"></div><div class="fus"></div><div class="acts" hidden></div>`;
    this.el = e;
    this.view.notesR.appendChild(e);
    this.view.answers.add(this);
    this.g = sv('g', { class: 'live' }, this.view.svg);
    this.reposition();
    this.t0 = performance.now(); this.base = 0;
    this.tick = this.tick.bind(this);
    requestAnimationFrame(this.tick);
  }
  reposition() {
    if (!this.view.svg.contains(this.g)) this.view.svg.appendChild(this.g);
    const r = this.anchor.range.getBoundingClientRect();
    let y = r.top - this.view.score.getBoundingClientRect().top - 4;
    this.y0 = y; this.el.style.top = y + 'px';
    this.h = this.el.offsetHeight;
    this.drawMark();
  }
  skipTo(f) { this.base = Math.floor(this.total * f); this.t0 = performance.now(); }
  drawMark() {
    this.g.innerHTML = '';
    const g = this.view.geom();
    const h = this.el.offsetHeight;
    articulation(this.g, this.agent, g.staff(this.agent), this.y0 + 4, this.y0 + Math.max(12, h - 6), { sw: 2 });
    // the entry sign: a short horizontal stroke from the staff toward the words
    sv('line', { x1: g.col.r + 8, x2: g.staff(this.agent) - 4, y1: this.y0 + 6, y2: this.y0 + 6, stroke: inkVar(this.agent), 'stroke-width': 1, 'stroke-dasharray': '2 3' }, this.g);
  }
  tick(now) {
    if (!this.el.isConnected) return;
    const target = Math.min(this.total, this.base + Math.floor((now - this.t0) / 1000 * WPS));
    if (target !== this.shown) { this.shown = target; this.renderText(); }
    if (this.shown < this.total) requestAnimationFrame(this.tick);
    else this.finish();
  }
  renderText() {
    let left = this.shown, html = '';
    for (const p of this.words) {
      if (left <= 0) break;
      let out = '';
      for (const w of p) { if (w.trim()) { if (left <= 0) break; left--; } out += w; }
      html += `<p>${md(out)}</p>`;
    }
    if (this.shown < this.total) html = html.replace(/<\/p>$/, '<span class="caret"></span></p>');
    this.el.querySelector('.txt').innerHTML = html;
    this.h = this.el.offsetHeight;
    for (const a of this.view.answers) a.reposition();
    this.view.update();
  }
  finish() {
    if (this.done) return; this.done = true;
    const fus = this.el.querySelector('.fus');
    fus.innerHTML = (this.resp.followups || []).map((f) => f.who === 'ines' ? `<p class="fu ines">${md(f.text)}</p>` : `<p class="fu">${md(f.text)}</p>`).join('');
    const acts = this.el.querySelector('.acts');
    acts.hidden = false;
    acts.innerHTML = `<button data-a="keep">keep<kbd>↵</kbd></button><button data-a="contest">contest</button><button data-a="tacet">tacet</button><span class="wc">${this.total} words</span>`;
    acts.querySelector('[data-a=keep]').onclick = () => this.keep();
    acts.querySelector('[data-a=contest]').onclick = () => this.contest();
    acts.querySelector('[data-a=tacet]').onclick = () => this.tacet();
    this.h = this.el.offsetHeight; for (const a of this.view.answers) a.reposition(); this.view.update();
  }
  remove() { this.el.remove(); this.g.remove(); this.view.answers.delete(this); this.view.setAnswering(); this.view.update(true); }

  keep() {
    if (this.folded) return; this.folded = true;
    const box = this.el.getBoundingClientRect();
    // the full answer travels right, into the agent's memory
    const fly = this.el.cloneNode(true);
    fly.classList.add('flyer'); fly.querySelector('.acts')?.remove();
    Object.assign(fly.style, { left: box.left + 'px', top: box.top + 'px', width: box.width + 'px', margin: 0, color: 'var(--ink)' });
    document.getElementById('attacca').appendChild(fly);
    const tag = el('div', 'flytag', `→ ${PARTS[this.agent].name}’s memory`);
    tag.style.cssText = `position:fixed;right:22px;top:${box.top + 4}px;font:italic 400 13px/1 var(--f-eng);color:${inkText(this.agent)};opacity:0;transition:opacity .3s`;
    document.getElementById('attacca').appendChild(tag);
    requestAnimationFrame(() => { tag.style.opacity = 1; });
    fly.animate([
      { transform: 'translate(0,0) scale(1)', opacity: 1 },
      { transform: `translate(${window.innerWidth - box.left - 40}px, 0) scale(.06, .5)`, opacity: 0 },
    ], { duration: 900, easing: 'cubic-bezier(.6,0,.3,1)', fill: 'forwards' }).onfinish = () => { fly.remove(); setTimeout(() => tag.remove(), 500); };
    // what stays: the residue gloss, signed, in the staff
    const gloss = this.resp.gloss;
    const anchor = this.anchor, agent = this.agent, date = TODAY, prompt = this.el.querySelector('.prompt').textContent;
    const textId = this.sm.opts.getTextId();
    const kept = {
      textId, agent, date, gloss, prompt, quote: anchor.quote,
      item: () => ({
        id: 'kept-' + date + agent + anchor.quote.slice(0, 12), part: agent, kind: 'cue', date,
        range: () => { const e = document.querySelector(`.surface.on [data-block="${CSS.escape(anchor.block)}"]`); if (!e) return null; const i = e.textContent.indexOf(anchor.quote); return i < 0 ? null : rangeFrom(e, i, i + anchor.quote.length); },
        html: `<div class="when"><span class="kind p-${agent}">${PARTS[agent].short} · cue</span><span>${fmt(date)}</span></div><div class="body"><span class="quote">${esc(prompt)}</span>${md(gloss)}</div><span class="sig p-${agent}">— ${PARTS[agent].name}, kept today</span>`,
      }),
    };
    window.TACET_KEPT.push(kept);
    setTimeout(() => { this.remove(); this.view.addItem(kept.item()); }, 380);
  }
  contest() {
    this.sm.anchor = this.anchor;
    this.sm.contesting = this;
    this.el.querySelector('.acts').innerHTML = `<span class="p-ines" style="font-style:italic">contested — write why, at left</span>`;
    this.sm.openComposer('');
    const inp = this.sm.composer.querySelector('input'); inp.placeholder = 'why you disagree…';
    this.sm.composer.querySelector('.lab span:last-child').textContent = `against ${PARTS[this.agent].name}`;
  }
  tacet() {
    const agent = this.agent, date = TODAY, anchor = this.anchor;
    this.remove();
    this.view.addItem({
      id: 'rest-' + Date.now(), part: agent, kind: 'rest', date,
      range: () => { const r = document.createRange(); try { r.setStart(anchor.range.startContainer, anchor.range.startOffset); r.setEnd(anchor.range.startContainer, Math.min(anchor.range.startContainer.length || 0, anchor.range.startOffset + 1)); } catch { return null; } return r; },
      html: `<div class="when"><span class="kind p-${agent}">${PARTS[agent].short} · <i>tacet</i></span><span>${fmt(date)}</span></div><div class="body" style="color:var(--mute)">a cue given and declined; nothing kept.</div>`,
    });
  }
}

// --- 3. what each agent says ---
function fromSummons(s) {
  return { id: s.id, date: s.date, paragraphs: s.response, followups: s.followups, gloss: s.residue.gloss };
}

function respond(agent, anchor, prompt, opts) {
  const hit = A.summons.find((s) => s.agent === agent && s.anchor.ref === anchor.block && (s.anchor.quote.includes(anchor.quote) || anchor.quote.includes(s.anchor.quote.slice(0, 24))));
  if (hit) return fromSummons(hit);
  const block = A.get(anchor.block) || {};
  const textId = anchor.block.split(':')[0].split('/')[0] === 'ms-unlit' ? anchor.block : anchor.block.split(':')[0];
  const marks = A.annotationsOn(anchor.block) || [];
  const where = A.label(anchor.block) || anchor.block;
  const q = anchor.quote.length > 70 ? anchor.quote.slice(0, 68) + '…' : anchor.quote;
  if (agent === 'codex') {
    const words = (anchor.quote.toLowerCase().match(/[a-z’']{4,}/g) || []).sort((a, b) => b.length - a.length);
    const w = words[0] || anchor.quote.toLowerCase();
    const re = new RegExp('\\b' + w.replace(/[^a-z’']/g, '') + '\\w*', 'gi');
    const count = (t) => (String(t || '').match(re) || []).length;
    const t = A.get(textId);
    let inText = 0, paras = [];
    if (t && t.blocks) for (const b of t.blocks) { const n = count(A.textOf(b.id)); if (n) { inText += n; paras.push(b.n); } }
    else inText = count(A.textOf(anchor.block));
    let onStand = 0; for (const x of A.texts) if (x.id !== textId) onStand += count(A.textOf(x.id));
    let mine = 0, mineIn = []; for (const m of A.manuscripts) for (const c of m.chapters) { const n = count((c.text || c.opening || []).join(' ')); if (n) { mine += n; mineIn.push(`${m.title.replace(/^The /, '')} ${c.n}`); } }
    let mem = 0; for (const m of A.memories) mem += count(m.text.join(' '));
    const sel = anchor.quote.split(/\s+/).length;
    return {
      date: TODAY, paragraphs: [
        `Selection: ${sel} words, ${where}. Counting “${w}” and its inflections.`,
        `In this ${t && t.blocks ? 'text' : 'passage'}: ${inText}${paras.length ? ` (bars ${paras.slice(0, 9).join(', ')}${paras.length > 9 ? ', …' : ''})` : ''}. In the other texts on the stand: ${onStand}. In your manuscripts (complete chapters and openings only): ${mine}${mineIn.length ? ` — ${mineIn.slice(0, 4).join('; ')}` : ''}. In your memory entries: ${mem}.`,
        marks.length ? `Your marks on this bar: ${marks.length}, first ${fmt(marks[0].date)}, latest ${fmt(marks[marks.length - 1].date)}.` : `You have not marked this bar before.`,
        `These are counts. I have not interpreted them, and where I stopped counting is a choice: I did not look in the 43 books I hold no text for.`,
      ], followups: [], gloss: `“${w}”: ${inText} here, ${onStand} elsewhere on the stand, ${mine} in her manuscripts, ${mem} in her memory. Counts only. — Codex`,
    };
  }
  if (agent === 'antigravity') {
    const work = A.get(block.workId || (A.get(textId) || {}).workId) || {};
    const motifs = [...new Set([...marks.flatMap((m) => m.motifs || []), ...(work.motifs || [])])];
    const m = A.get(motifs[0] || 'm-whiteness');
    const by = A.byMotif(m.id);
    const ps = (by.passages || []).filter((p) => p.workId !== work.id).slice(0, 2);
    const para = ps.map((p) => { const w = A.get(p.workId); const t = p.text.replace(/\n/g, ' / '); return `${w.author}, *${w.short}* (${p.loc}): “${t.length > 150 ? t.slice(0, 148) + '…' : t}”`; });
    return {
      date: TODAY, paragraphs: [
        `Sideways, then. “${q}” is ${m.name.toLowerCase()} again — your gloss for it: ${m.gloss}`,
        ...para,
        `I would put these next to each other and not join them yet. Half of what I bring you does not survive; I will note which half when you have decided.`,
      ], followups: [], gloss: `${m.name}: ${ps.map((p) => A.get(p.workId).short).join(' and ') || 'nothing on the shelf yet'} stand beside this, unjoined. — Antigravity`,
    };
  }
  // claude
  const mine = A.agent('claude').memory.interpretations.find((i) => i.target === anchor.block);
  const last = marks[marks.length - 1];
  const sentences = anchor.quote.split(/[;:,]/).length;
  return {
    date: TODAY, paragraphs: [
      mine ? `I read this bar on ${fmt(mine.date)} and called it “${mine.title}”. ${mine.text.split(/(?<=\.)\s/)[0]}` : `I would rather read it twice before I say what it is doing, so here is only what I can check against the page.`,
      `The words you chose — “${q}” — fall into ${sentences} ${sentences === 1 ? 'piece' : 'pieces'} at their punctuation; ${sentences > 2 ? 'the sentence is accumulating rather than arguing, and the weight lands at the end.' : 'it is a single movement, and it is short enough to be a claim rather than a description.'}`,
      last ? `You have marked this bar ${marks.length} ${marks.length === 1 ? 'time' : 'times'}; the latest, ${fmt(last.date)}: “${last.note || last.quote}”. If that is what you want it for, I would start there, not with me.` : `You have not marked this bar before. If you tell me what you want it for, I will answer that instead.`,
    ], followups: [], gloss: mine ? `${mine.title}: ${mine.text.split(/(?<=\.)\s/)[0]} — Claude` : `Read twice; no reading yet beyond the page: ${sentences} pieces, weight at the end. — Claude`,
  };
}
