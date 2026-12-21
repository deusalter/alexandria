// B. The summoning lab — six ways to call an agent to a place in a text and receive its answer
// without a chat panel. Every scene replays a recorded summons from the corpus, end to end.
import { A, lab, h, esc, md, fmt, sigil, signed, stream, stack, relTop, relRect, $, $$, WHO, AGENTS, SPEED, choice, isEditable } from '../lab.js';

const S = (id) => A.get(id);
const TODAY = A.meta.today;
const HEDGE = /\b(I think|I suspect|I doubt|I would (?:say|put it|look at|add)|I am (?:fairly|less|not) (?:sure|confident)[^.;,]*|I hold (?:that|this)[^.;]*|perhaps|probably|possibly|may well|may be|might|at about even odds|one reader’s ear|weak evidence|cannot establish|I cannot establish|not verifiable|Not verifiable)\b/g;
const hedge = (html) => html.replace(HEDGE, '<span class="hedge" title="the agent’s own hedge">$1</span>');
const stripHandles = (p) => p.replace(/@(claude|codex|antigravity)\s*/g, '').trim();
const FALLBACK = {
  claude: 'I would only be guessing beyond what I said above, and I have marked where I was guessing. If you want me to look further, tell me where.',
  codex: 'That is outside what I can count from the text. I have recorded the question against this passage, open.',
  antigravity: 'Nothing I would stand behind yet. The question is on my list; if something turns up I will leave it here, dated.',
};

/* ----------------------------------------------------------------- the composer: typed in place, with a ghost completion */
/**
 * Composer: text typed where it will live (in a sentence, in the margin). '@' starts an address; the best
 * completion appears as ghost text in the line itself, Tab accepts, ↓/↑ cycle alternatives in place.
 */
function Composer(ctx, host, o = {}) {
  const sink = h(`<textarea class="sink" aria-label="${esc(o.label || 'compose')}" autocomplete="off" spellcheck="false"></textarea>`);
  document.body.appendChild(sink); ctx.cleanup(() => sink.remove());
  let text = o.initial || '', alt = 0, active = false;
  const parse = () => {
    const m = text.match(/(^|\s)@([a-z]*)$/);
    const addrs = [...text.matchAll(/(^|\s)@(claude|codex|antigravity)(?=\s)/g)].map((x) => x[2]);
    if (m) {
      const pre = m[2]; const cands = AGENTS.filter((a) => a.startsWith(pre));
      return { composing: true, pre, cands, addrs };
    }
    return { composing: false, addrs };
  };
  function render() {
    const p = parse();
    let html = '';
    // colour accepted addresses in their ink
    let rest = esc(text).replace(/(^|\s)@(claude|codex|antigravity)(?=\s)/g, (all, sp, a) => `${sp}<span class="addr ink-${a}">${sigil(a)}@${a}</span>`);
    if (p.composing) {
      const cut = rest.lastIndexOf('@');
      const before = rest.slice(0, cut);
      const typed = rest.slice(cut);
      const c = p.cands[alt % Math.max(1, p.cands.length)];
      html = `${before}<span class="addr pending">${typed}</span><span class="c-caret"></span>`;
      if (c) {
        html += `<span class="ghost ink-${c}">${esc(c.slice(p.pre.length))}<span class="ghost-t"> — ${esc(WHO[c].temper)}</span></span>`;
        if (p.cands.length > 1) html += `<span class="alts">${p.cands.filter((x) => x !== c).map((x) => `<span class="ink-${x}">@${x}</span>`).join(' ')}<span class="alts-k"> ↓</span></span>`;
      } else html += `<span class="ghost faint"> nobody by that name</span>`;
    } else {
      html = rest + (active ? '<span class="c-caret"></span>' : '');
      if (!text && o.placeholder) html += `<span class="ph">${o.placeholder}</span>`;
    }
    host.innerHTML = html;
    host.classList.toggle('composing', p.composing);
    o.onChange && o.onChange(text, p);
  }
  ctx.listen(sink, 'keydown', (e) => {
    const p = parse();
    if (e.key === 'Tab') {
      e.preventDefault();
      if (p.composing && p.cands.length) { const c = p.cands[alt % p.cands.length]; text = text.replace(/@[a-z]*$/, '@' + c + ' '); alt = 0; }
      else if (o.onTab) o.onTab(e.shiftKey);
    } else if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && p.composing) { e.preventDefault(); alt = (alt + (e.key === 'ArrowDown' ? 1 : p.cands.length - 1)) % Math.max(1, p.cands.length); }
    else if (e.key === 'Enter') { e.preventDefault(); if (p.composing && p.cands.length) { const c = p.cands[alt % p.cands.length]; text = text.replace(/@[a-z]*$/, '@' + c + ' '); alt = 0; } else o.onSend && o.onSend(text, parse()); }
    else if (e.key === 'Escape') { e.preventDefault(); if (p.composing) text = text.replace(/@[a-z]*$/, ''); else o.onCancel && o.onCancel(); }
    else if (e.key === 'Backspace') { e.preventDefault(); text = text.slice(0, -1); alt = 0; }
    else if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) { e.preventDefault(); text += e.key; alt = 0; }
    else return;
    render();
  });
  ctx.listen(sink, 'focus', () => { active = true; host.classList.add('focused'); render(); });
  ctx.listen(sink, 'blur', () => { active = false; host.classList.remove('focused'); render(); });
  render();
  const api = {
    focus() { sink.focus({ preventScroll: true }); },
    blur() { sink.blur(); },
    get text() { return text; },
    set(t) { text = t; render(); },
    parse,
    /** type a string with a writer's cadence (for "type it for me") */
    typeOut(str, done) {
      api.focus(); let i = 0;
      const tick = () => {
        if (i >= str.length) return done && done();
        const ch = str[i++];
        if (ch === '\t') { sink.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true })); }
        else { text += ch; render(); }
        ctx.timeout(tick, (ch === ' ' ? 70 : 38 + (i * 37 % 40)) / SPEED);
      };
      tick();
    },
  };
  return api;
}

/* ----------------------------------------------------------------- the residue: a gloss that can be judged in place */
function Residue(ctx, host, r) {
  const who = r.who;
  const el = h(`<div class="res w-${who}" tabindex="0" data-res="${r.id}">
    <div class="res-head"><span class="sig ink-${who}">${sigil(who)} ${esc(WHO[who].short)}</span> <span class="date">${esc(fmt(r.date))}</span> <span class="res-where faint">${esc(r.where || '')}</span></div>
    <p class="res-gloss">${hedge(md(r.gloss.replace(/\s+—\s+\w+\s*$/, '')))}</p>
    ${r.conf != null ? `<div class="res-conf"><span class="conf-rule"><i style="width:${Math.round(r.conf * 100)}%"></i></span> <span class="faint">its confidence ${r.conf.toFixed(2)}</span></div>` : ''}
    ${r.crossrefs?.length ? `<div class="res-x">${r.crossrefs.map((x) => `<span>→ ${esc(x.label)} <span class="faint">(${esc(A.label(x.to) || x.to)})</span></span>`).join('')}</div>` : ''}
    <div class="res-full" hidden></div>
    <div class="res-trail"></div>
    <div class="res-field" hidden><input class="field" autocomplete="off"></div>
    <div class="res-verbs"><button class="verb" data-a="keep">keep</button> · <button class="verb" data-a="contest">contest</button> · <button class="verb" data-a="dismiss">dismiss</button> · <button class="verb" data-a="reply">reply</button>${r.full ? ' · <button class="verb" data-a="open">whole answer</button>' : ''}</div>
  </div>`);
  host.appendChild(el);
  const trail = $('.res-trail', el), field = $('.res-field', el), input = $('input', field), full = $('.res-full', el);
  if (r.full) full.innerHTML = r.full.map((p) => `<p>${hedge(md(p))}</p>`).join('');
  let mode = null;
  const human = (html, cls = '') => trail.appendChild(h(`<div class="tr-h ${cls}"><span class="sig ink-human">${sigil('human')} Ines</span> ${html}</div>`));
  const ask = (m, ph, pre = '') => { mode = m; field.hidden = false; input.value = pre; input.placeholder = ph; input.focus(); };
  function act(a) {
    if (a === 'keep') { el.classList.remove('contested'); el.classList.add('kept'); human(`kept <span class="date">${fmt(TODAY)}</span>`, 'seal'); r.onJudge && r.onJudge('kept'); }
    if (a === 'contest') ask('contest', 'your objection, in your own ink — it stays beside the gloss', r.contestText || '');
    if (a === 'dismiss') ask('dismiss', 'one line on why (optional) — Enter to dismiss', r.dismissText || '');
    if (a === 'reply') ask('reply', 'write beside it; address it with @ if you want an answer', r.replyText || '');
    if (a === 'open') { full.hidden = !full.hidden; $('[data-a=open]', el).textContent = full.hidden ? 'whole answer' : 'fold'; }
    if (a === 'restore') { el.classList.remove('dismissed'); $('.res-dis', el)?.remove(); }
  }
  ctx.listen(el, 'click', (e) => { const b = e.target.closest('[data-a]'); if (b) { e.stopPropagation(); act(b.dataset.a); } });
  ctx.listen(input, 'keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Escape') { field.hidden = true; mode = null; el.focus(); return; }
    if (e.key !== 'Enter') return;
    const v = input.value.trim(); field.hidden = true;
    if (mode === 'contest') { el.classList.add('contested'); human(`contests: <span class="hand">${esc(v || '(no reason given)')}</span>`); r.onJudge && r.onJudge('contested'); }
    if (mode === 'dismiss') {
      el.classList.add('dismissed');
      el.insertBefore(h(`<div class="res-dis"><span class="sig ink-${who}">${sigil(who)}</span> <s>${esc(WHO[who].short)}’s gloss</s> — dismissed by Ines, ${fmt(TODAY)}${v ? `: <span class="hand">${esc(v)}</span>` : ''} · <button class="verb" data-a="restore">restore</button></div>`), el.firstChild);
      r.onJudge && r.onJudge('dismissed');
    }
    if (mode === 'reply') {
      if (!v) return;
      const to = (v.match(/@(claude|codex|antigravity)/) || [])[1];
      human(`<span class="hand">${md(v).replace(/@(claude|codex|antigravity)/g, '<b class="ink-$1">@$1</b>')}</span>`);
      if (to) {
        const line = h(`<div class="tr-a"><span class="sig ink-${to}">${sigil(to)} ${esc(WHO[to].short)}</span> <span class="tr-body"></span></div>`);
        trail.appendChild(line);
        const reply = (r.followAgent && r.followAgent[to]) || FALLBACK[to];
        stream($('.tr-body', line), [reply], { ctx, latency: 700 }).done.then(() => { $$('p', line).forEach((p) => (p.innerHTML = hedge(p.innerHTML))); });
      }
    }
    mode = null; el.focus();
  });
  ctx.listen(el, 'keydown', (e) => {
    if (e.target !== el) return;
    const k = { k: 'keep', c: 'contest', d: 'dismiss', r: 'reply', o: 'open' }[e.key];
    if (k) { e.preventDefault(); act(k); }
  });
  return { el, act, focus: () => el.focus({ preventScroll: true }) };
}

/* ----------------------------------------------------------------- scene scaffolding */
function scene(ctx, cls, folio, pageHTML) {
  ctx.el.innerHTML = `<div class="v-scroll"><div class="scene ${cls}">
    <div class="page"><div class="folio">${folio}</div>${pageHTML}</div>
    <div class="margin"></div></div></div>`;
  return { sc: $('.v-scroll', ctx.el), sceneEl: $('.scene', ctx.el), page: $('.page', ctx.el), margin: $('.margin', ctx.el) };
}
function answerSheet(who, title) {
  return h(`<div class="ans w-${who}"><div class="ans-head"><span class="sig ink-${who}">${sigil(who)} ${esc(WHO[who].short)}</span> <span class="faint">${esc(title)}</span></div><div class="ans-body"></div><div class="ans-foot"></div></div>`);
}
const mdq = (s) => md(s);
const para = (t, attrs = '') => `<p${attrs}>${mdq(t)}</p>`;
/** wrap the first occurrence of quote inside element el's text in a span */
function wrapQuote(root, quote, cls, attrs = {}) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let full = '', nodes = [];
  while (walker.nextNode()) { nodes.push({ n: walker.currentNode, s: full.length }); full += walker.currentNode.nodeValue; }
  const i = full.indexOf(quote); if (i < 0) return null;
  const range = document.createRange();
  const at = (off) => { const x = nodes.findLast((x) => x.s <= off); return [x.n, off - x.s]; };
  range.setStart(...at(i)); range.setEnd(...at(i + quote.length));
  const span = document.createElement('span'); span.className = cls; Object.entries(attrs).forEach(([k, v]) => span.setAttribute(k, v));
  try { range.surroundContents(span); } catch { span.appendChild(range.extractContents()); range.insertNode(span); }
  return span;
}

/* ================================================================ 1. inline @mention in the manuscript */
function inline(ctx) {
  const s = S('s-07'); const ch = A.get('ms-unlit/07');
  const idx = ch.text.findIndex((p) => p.includes(s.anchor.quote));
  const show = [idx - 2, idx - 1, idx, idx + 1, idx + 2].filter((i) => i >= 0 && i < ch.text.length);
  const { sc, sceneEl, page, margin } = scene(ctx, 'sc-inline', `The Unlit Coast · chapter 7 · The White on the Sheet · draft at 7c3b5de`,
    `<div class="ms">${show.map((i) => `<p data-i="${i}">${i === idx ? '<span class="pn">¶' + (i + 1) + '</span>' : ''}${mdq(ch.text[i])}${i === idx ? '<span class="cmp"></span>' : ''}</p>`).join('')}</div>`);
  const host = $('.cmp', page), target = $(`p[data-i="${idx}"]`, page);
  const prompt = stripHandles(s.prompt);
  const hint = h(`<div class="mhint"><p>Your caret is at the end of ¶${idx + 1}. Type <kbd>@</kbd> to call someone into the sentence: the name completes in the line itself (<kbd>Tab</kbd> accepts, <kbd>↓</kbd> offers the others), then write the question and press <kbd>Enter</kbd>.</p>
    <p><button class="verb" data-type>type her question for me</button></p></div>`);
  margin.appendChild(hint);
  const reg = h(`<div class="register" hidden></div>`); margin.appendChild(reg);
  const place = () => { const y = relTop(target, margin); hint.style.marginTop = Math.max(0, y - 40) + 'px'; };
  ctx.observe(sceneEl, place); place();
  let sent = false;
  const comp = Composer(ctx, host, {
    label: 'write in the manuscript',
    onChange(text, p) {
      reg.hidden = !p.composing;
      if (p.composing) reg.innerHTML = `<div class="sc faint">who can be called here</div>` + AGENTS.map((a) => `<div class="${p.cands.includes(a) ? '' : 'out'}"><span class="ink-${a}">${sigil(a)} @${a}</span> <span class="faint">— ${esc(WHO[a].temper)}</span></div>`).join('');
      const ready = p.addrs.length && /\S/.test(text.replace(/(^|\s)@\w+/g, ''));
      hint.querySelector('p').innerHTML = p.addrs.length ? (ready ? `<span class="ink-${p.addrs[0]}">${WHO[p.addrs[0]].short} will read ¶${idx + 1} and the two paragraphs round it.</span> <kbd>Enter</kbd> sends; the question will leave your sentence.` : `Now the question, in your own words.`) : hint.querySelector('p').innerHTML;
    },
    onSend(text, p) {
      if (sent || !p.addrs.length) return;
      sent = true; const who = p.addrs[0];
      const q = text.replace(/(^|\s)@(claude|codex|antigravity)\s*/, ' ').trim();
      comp.set(''); comp.blur();
      hint.remove(); reg.remove();
      // the question is lifted out of the manuscript into the margin
      target.insertAdjacentHTML('afterbegin', `<span class="call-mark ink-${who}" title="summoned here">${sigil(who)}</span>`);
      const box = h(`<div class="lifted"><div class="q"><span class="sig ink-human">${sigil('human')} Ines</span> <span class="date">${fmt(s.date)}</span><p class="hand">${esc(q)}</p></div></div>`);
      margin.appendChild(box); box.style.marginTop = Math.max(0, relTop(target, margin) - 10) + 'px';
      const ans = answerSheet(who, `reading ¶${idx + 1}, with ¶${idx} and ¶${idx + 2}`); box.appendChild(ans);
      ctx.status('The question left the sentence: your manuscript stays prose. The answer is composed in the margin, beside the paragraph it reads.');
      const st = stream($('.ans-body', ans), s.response, { ctx, reading: 'reading the paragraph and the five revisions behind it' });
      ctx.keys((e, ed) => { if (!ed && e.key === 'Escape' && !st.finished) st.finish(); });
      st.done.then(() => {
        $$('.ans-body p', ans).forEach((p) => (p.innerHTML = hedge(p.innerHTML)));
        const f = $('.ans-foot', ans);
        f.innerHTML = `<button class="verb" data-fold>fold to its gloss</button> <span class="faint">· Enter</span>`;
        const fold = () => {
          ans.remove();
          const res = Residue(ctx, box, { id: s.id, who, date: s.date, gloss: s.residue.gloss, full: s.response, crossrefs: s.residue.crossrefs, where: `on ¶${idx + 1}`,
            replyText: s.followups[0]?.text, dismissText: '', contestText: '' });
          res.focus();
          wrapQuote(target, 'plainly', 'u-claude-hl');
          ctx.status('Residue: a signed gloss beside ¶' + (idx + 1) + ' and a seal in the gutter. Keep (K), contest (C), dismiss (D), reply (R), whole answer (O).');
        };
        $('[data-fold]', f).addEventListener('click', fold);
        ctx.keys((e, ed) => { if (!ed && e.key === 'Enter' && ans.isConnected) { e.preventDefault(); fold(); } });
      });
    },
  });
  comp.focus();
  ctx.listen(page, 'click', () => comp.focus());
  ctx.listen(hint, 'click', (e) => { if (e.target.closest('[data-type]')) comp.typeOut(' @cl\t' + prompt, () => {}); });
  ctx.status('Inline @mention: the call is typed in the manuscript sentence and completes in place — no menu, no avatars.');
}

/* ================================================================ 2. select a passage, then call */
function select(ctx) {
  const s = S('s-01'); const T = A.get('t-moby-dick-42'); const fn = T.footnotes[0];
  const { sc, sceneEl, page, margin } = scene(ctx, 'sc-select', 'Moby-Dick · chapter 42 · ¶4 and its footnote',
    `<div class="reading-p">${para(T.blocks[3].text.replace(/\*$/, '') + '*')}</div><div class="foot"><div class="foot-rule"></div><div class="fn-text">${fn.paragraphs.map((p, i) => `<p>${i === 0 ? '<span class="fnm">*</span>' : ''}${mdq(p)}</p>`).join('')}</div><div class="fn-new"></div></div>`);
  const fnText = $('.fn-text', page), fnNew = $('.fn-new', page);
  const hint = h(`<div class="mhint"><p>Select words in the footnote with the pointer (or press <kbd>S</kbd> to select the opening sentence). Then simply type <kbd>@</kbd>: the call is written in the margin beside your selection.</p></div>`);
  margin.appendChild(hint);
  let range = null, call = null, comp = null, sent = false;
  const HL = window.Highlight ? new Highlight() : null;
  if (HL) CSS.highlights.set('lab-call', HL);
  ctx.cleanup(() => CSS.highlights?.delete('lab-call'));
  function take(r) {
    if (!r || r.collapsed || !page.contains(r.commonAncestorContainer)) return;
    range = r.cloneRange(); HL && (HL.clear(), HL.add(range));
    const y = range.getBoundingClientRect().top - margin.getBoundingClientRect().top;
    hint.style.marginTop = Math.max(0, y - 6) + 'px';
    hint.querySelector('p').innerHTML = `<span class="faint">“${esc(range.toString().slice(0, 70))}${range.toString().length > 70 ? '…' : ''}”</span><br>Type <kbd>@</kbd> to call someone to these words, or <kbd>Esc</kbd> to let go.`;
  }
  ctx.listen(page, 'mouseup', () => { const sel = getSelection(); if (sel.rangeCount && !sel.isCollapsed) take(sel.getRangeAt(0)); });
  function selectAnchor() {
    const tw = document.createTreeWalker(fnText, NodeFilter.SHOW_TEXT); tw.nextNode(); tw.nextNode();
    const node = tw.currentNode; const i = node.nodeValue.indexOf(s.anchor.quote.slice(0, 30));
    const r = document.createRange(); r.setStart(node, Math.max(0, i)); r.setEnd(node, Math.max(0, i) + s.anchor.quote.length);
    getSelection().removeAllRanges(); getSelection().addRange(r); take(r);
  }
  ctx.keys((e, ed) => {
    if (ed || sent) return;
    if (e.key === 's' && !call) { e.preventDefault(); selectAnchor(); }
    if (e.key === 'Escape' && range && !call) { range = null; HL && HL.clear(); getSelection().removeAllRanges(); }
    if (e.key === '@' && range && !call) {
      e.preventDefault(); getSelection().removeAllRanges();
      call = h(`<div class="callline"><span class="c-host"></span></div>`);
      hint.after(call); call.style.marginTop = '6px';
      hint.querySelector('p').innerHTML = `<span class="faint">“${esc(range.toString().slice(0, 70))}…”</span>`;
      comp = Composer(ctx, $('.c-host', call), { initial: '@', onSend: send, onCancel() { call.remove(); call = null; } });
      comp.focus();
      call.insertAdjacentHTML('beforeend', `<div class="faint small">Tab completes the name in place · Enter sends · <button class="verb" data-type>type her question</button></div>`);
      $('[data-type]', call).addEventListener('click', () => comp.typeOut('cl\t' + stripHandles(s.prompt)));
    }
  });
  function send(text, p) {
    if (!p.addrs.length || sent) return; sent = true;
    const who = p.addrs[0]; const q = text.replace(/@\w+\s*/, '').trim();
    comp.blur();
    call.innerHTML = `<div class="q"><span class="sig ink-human">${sigil('human')} Ines</span> <span class="date">${fmt(s.date)}</span> <span class="faint">to</span> <span class="sig ink-${who}">${sigil(who)} ${WHO[who].short}</span><p class="hand">${esc(q)}</p></div>`;
    // the answer arrives below the line: a footnote to the footnote
    const key = document.createElement('sup'); key.className = `key ink-${who}`; key.textContent = '†';
    const r2 = range.cloneRange(); r2.collapse(false); r2.insertNode(key);
    const sheet = h(`<div class="fn-agent w-${who}"><span class="fnm ink-${who}">†</span> <span class="sig ink-${who}">${sigil(who)} ${WHO[who].short}</span> <span class="date">${fmt(s.date)}</span><div class="ans-body"></div></div>`);
    fnNew.appendChild(sheet);
    sheet.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    ctx.status('The answer is set below the line, as a note to the note: the reader’s apparatus grows a footnote in Claude’s ink.');
    const st = stream($('.ans-body', sheet), s.response, { ctx, reading: 'reading the note, ¶4, and her objection of 2017' });
    ctx.keys((e, ed) => { if (!ed && e.key === 'Escape' && !st.finished) st.finish(); });
    st.done.then(() => {
      $$('.ans-body p', sheet).forEach((p2) => (p2.innerHTML = hedge(p2.innerHTML)));
      sheet.appendChild(h(`<div class="ans-foot"><button class="verb" data-fold>fold the note to its gloss</button> <span class="faint">· Enter</span></div>`));
      const fold = () => {
        sheet.remove();
        const res = Residue(ctx, call, { id: s.id, who, date: s.date, gloss: s.residue.gloss, full: s.response, crossrefs: s.residue.crossrefs, where: 'on the footnote',
          replyText: '@claude ' + s.followups[0].text, followAgent: { claude: s.followups[1].text } });
        res.focus(); ctx.status('Residue: a keyed sidenote (†) beside the selection. Reply with @claude to ask again — the reply hangs from the gloss, not from a thread.');
      };
      $('[data-fold]', sheet).addEventListener('click', fold);
      ctx.keys((e, ed) => { if (!ed && e.key === 'Enter' && sheet.isConnected) { e.preventDefault(); fold(); } });
    });
  }
  ctx.status('Select, then type @. The selection is the address; there is no toolbar and no button.');
}

/* ================================================================ 3. the margin call */
function marginCall(ctx) {
  const s = S('s-06'); const C = A.get('t-confessions-10');
  const { sc, sceneEl, page, margin } = scene(ctx, 'sc-margin', 'Augustine · Confessions X · viii (Pusey) · ¶4',
    `<div class="reading-p">${para(C.blocks[3].text)}</div><div class="reading-p muted-p">${para(C.blocks[4].text.slice(0, 420) + '…')}</div>`);
  const p4 = $('.reading-p p', page);
  const hint = h(`<div class="mhint"><p>Click in the margin beside any line (or press <kbd>M</kbd>) and write. A margin note is yours and goes nowhere — until you address it. <kbd>Tab</kbd> cycles who it is addressed to; <kbd>Enter</kbd> pins it.</p></div>`);
  margin.appendChild(hint);
  let note = null, comp = null, to = null, done = false;
  const order = [null, 'antigravity', 'claude', 'codex'];
  function open(y) {
    if (note) return;
    hint.remove();
    note = h(`<div class="mnote-w"><div class="pencil"><span class="c-host"></span></div><div class="addr-line"></div></div>`);
    margin.appendChild(note); note.style.marginTop = Math.max(0, y) + 'px';
    const setAddr = () => {
      $('.addr-line', note).innerHTML = to ? `<span class="arrow ink-${to}">⟶</span> addressed to <span class="sig ink-${to}">${sigil(to)} ${WHO[to].short}</span> <span class="faint">· Tab to change · Enter to send</span>`
        : `<span class="faint">a note, addressed to nobody · Tab to address it · Enter to pin it</span>`;
      note.classList.toggle('addressed', !!to); note.dataset.to = to || '';
    };
    comp = Composer(ctx, $('.c-host', note), {
      placeholder: 'write in the margin…',
      onTab(back) { const i = order.indexOf(to); to = order[(i + (back ? order.length - 1 : 1)) % order.length]; setAddr(); },
      onChange(text, p) { if (p.addrs.length && p.addrs[0] !== to) { to = p.addrs[0]; setAddr(); } },
      onSend: send,
    });
    setAddr(); comp.focus();
    note.appendChild(h(`<div class="small faint"><button class="verb" data-type>write her note for me</button></div>`));
    $('[data-type]', note).addEventListener('click', () => { comp.typeOut(stripHandles(s.prompt), () => { to = 'antigravity'; setAddr(); }); });
  }
  ctx.listen(margin, 'click', (e) => { if (!note && !e.target.closest('button')) open(e.clientY - margin.getBoundingClientRect().top - 12); });
  ctx.keys((e, ed) => { if (!ed && e.key === 'm' && !note) { e.preventDefault(); const q = wrapQuote(p4, s.anchor.quote, 'probe'); const y = relTop(q, margin); q.replaceWith(...q.childNodes); open(y - 4); } });
  function send(text) {
    if (done || !text.trim()) return;
    done = true; comp.blur();
    const words = text.replace(/@\w+\s*/g, '').trim();
    $('.pencil', note).innerHTML = `<span class="hand">${esc(words)}</span>`;
    $('.small', note)?.remove();
    if (!to) { $('.addr-line', note).innerHTML = `<span class="sig ink-human">${sigil('human')} Ines</span> <span class="date">${fmt(TODAY)}</span> <span class="faint">· pinned; nobody was asked</span>`; ctx.status('An unaddressed margin note is simply hers. It summons nobody.'); return; }
    $('.addr-line', note).innerHTML = `<span class="sig ink-human">${sigil('human')} Ines</span> <span class="date">${fmt(s.date)}</span> <span class="arrow ink-${to}">⟶</span> <span class="sig ink-${to}">${sigil(to)} ${WHO[to].short}</span>`;
    const ans = answerSheet(to, 'pinned under your note'); ans.classList.add('pinned'); note.appendChild(ans);
    // the agent resolves what "anyone" refers to, and says so — uncertainty about reference made visible
    const ref = h(`<p class="resolve faint">I took “has anyone?” to be about the words <i>who ever sounded the bottom thereof?</i> — the sea, as you said, not memory.</p>`);
    $('.ans-body', ans).appendChild(ref);
    const q = wrapQuote(p4, s.anchor.quote, 'u-ag-hl');
    q && q.classList.add('fresh');
    const st = stream($('.ans-body', ans), s.response, { ctx, latency: 1100, reading: 'going to the Challenger reports' });
    ctx.keys((e, ed) => { if (!ed && e.key === 'Escape' && !st.finished) st.finish(); });
    st.done.then(() => {
      $$('.ans-body p', ans).forEach((p) => (p.innerHTML = hedge(p.innerHTML)));
      $('.ans-foot', ans).innerHTML = `<button class="verb" data-fold>fold to its gloss</button> <span class="faint">· Enter</span>`;
      const fold = () => { ans.remove(); Residue(ctx, note, { id: s.id, who: to, date: s.date, gloss: s.residue.gloss, full: s.response, crossrefs: s.residue.crossrefs, where: 'on your note',
        replyText: '@antigravity and the 110 fathoms on Tobias’s chart — hemp too?',
        followAgent: { antigravity: 'Probably not hemp by then; a sounding machine with wire, or the echo sounder he would have trusted least near a reef. I cannot tell from the letter which, and I would rather ask him than guess. I have marked it open.' } }).focus();
        ctx.status('Residue: her note stays on top in her ink; the agent’s gloss is pinned beneath it, two pieces of paper, not a thread.'); };
      $('[data-fold]', ans).addEventListener('click', fold);
      ctx.keys((e, ed) => { if (!ed && e.key === 'Enter' && ans.isConnected) { e.preventDefault(); fold(); } });
    });
  }
  ctx.status('The margin call: a note becomes a question only when it is addressed. Click the margin or press M.');
}

/* ================================================================ 4. lettered keys */
function lettered(ctx) {
  const s = S('s-05'); const ch = A.get('ms-datum/03');
  const { sc, sceneEl, page, margin } = scene(ctx, 'sc-letters', 'Datum · chapter 3 · Levels · ¶10–12',
    `<div class="prompt-line"><span class="c-host"></span></div><div class="ms">${[10, 11].map((i) => `<p data-i="${i}"><span class="pn">¶${i + 1}</span>${mdq(ch.text[i])}</p>`).join('')}</div>`);
  const host = $('.c-host', page), ms = $('.ms', page);
  // the whole chapter as bars, so letters that fall off-screen still have a place
  const bars = h(`<div class="chbars"><div class="sc faint">the chapter, ¶ by ¶</div>${ch.text.map((p, i) => `<div class="bar ${[10, 11].includes(i) ? 'on' : ''}" data-i="${i}" style="width:${Math.max(6, p.length / 6)}px"><i></i></div>`).join('')}</div>`);
  const legend = h(`<div class="legend"><div class="sc faint">Legend</div><ol class="lg"></ol></div>`);
  margin.append(bars, legend);
  const lg = $('.lg', legend);
  const L = [
    { k: 'a', at: [11, 'the back sights minus the fore sights must equal the rises minus the falls must equal the last level minus the first'], text: 'Correct. The standard page check for the rise-and-fall method, with the three terms in the conventional order.', sure: true },
    { k: 'b', at: [11, 'he showed me once'], text: 'Two samples of his speech (the recording of 22 August 2015); neither says this. His sentences there are short and negative; mean length 7.4 words.', sure: true, also: 'That may be what you want: a man showing a child a check might well quote the manual.' },
    { k: 'c', at: [11, 'must equal'], text: 'This sentence is 23 words between its commas, with two “must equal”s. The 1958 *Instructions to Levellers* in your notes has it in nearly these words (§14).', sure: true },
    { k: 'd', at: [10, 'bring the height down into the town on foot'], text: 'The chapter explains levelling four times — ¶7, ¶9, here, and ¶12: 612 of 1,749 words. The first and the last cover the same ground.', sure: true, bars: [6, 8, 10, 11], count: true },
  ];
  let sent = false;
  const comp = Composer(ctx, host, { initial: '@codex ', onSend: () => go() });
  comp.focus();
  page.insertAdjacentHTML('afterbegin', `<div class="small faint ask-hint">She asks about the sentence in ¶12. <kbd>Enter</kbd> sends · <button class="verb" data-type>type her question</button></div>`);
  $('[data-type]', page).addEventListener('click', () => comp.typeOut(stripHandles(s.prompt)));
  function go() {
    if (sent) return; sent = true; comp.blur();
    const q = comp.text.replace(/@\w+\s*/g, '').trim() || stripHandles(s.prompt);
    host.innerHTML = `<span class="sig ink-human">${sigil('human')} Ines</span> <span class="date">${fmt(s.date)}</span> <span class="hand">${esc(q)}</span> <span class="faint">→</span> <span class="sig ink-codex">${sigil('codex')} Codex</span>`;
    $('.ask-hint', page)?.remove();
    ctx.status('Codex answers by placing keyed letters on the passage. The legend is the whole answer; nothing is said that is not pinned to words.');
    let i = 0;
    const next = () => {
      if (i >= L.length) return finish();
      const it = L[i++];
      const p = $(`p[data-i="${it.at[0]}"]`, ms);
      const span = wrapQuote(p, it.at[1], `lk lk-${it.k}`, { 'data-k': it.k });
      span?.insertAdjacentHTML('afterbegin', `<b class="lkey ink-codex">${it.k}</b>`);
      const li = h(`<li data-k="${it.k}" tabindex="0"><b class="lkey ink-codex">${it.k}</b><span class="lt"></span></li>`);
      lg.appendChild(li);
      (it.bars || []).forEach((b) => { const bar = $(`.bar[data-i="${b}"]`, bars); bar.classList.add('d'); bar.insertAdjacentHTML('beforeend', `<b class="ink-codex">d</b>`); });
      stream($('.lt', li), [it.text + (it.also ? ` *${it.also}*` : '')], { ctx, latency: 500 }).done.then(() => { $('.lt', li).innerHTML = hedge($('.lt', li).innerHTML); ctx.timeout(next, 380 / SPEED); });
    };
    next();
  }
  function finish() {
    lg.insertAdjacentHTML('afterend', `<p class="lg-foot faint">“You asked two questions and I have answered them. The count (d) is offered separately.”</p>`);
    const res = Residue(ctx, legend, { id: s.id, who: 'codex', date: s.date, gloss: s.residue.gloss, full: s.response, crossrefs: s.residue.crossrefs, where: 'on ¶12', replyText: s.followups[0].text });
    ctx.status('Each letter can be judged on its own: click a letter or Tab to it, then D to dismiss that one finding. The whole answer folds to the gloss below the legend.');
  }
  // per-letter dismissal
  ctx.listen(ctx.el, 'mouseover', (e) => { const k = e.target.closest('[data-k]')?.dataset.k; $$('.lk, .lg li', ctx.el).forEach((x) => x.classList.toggle('lit', !!k && x.dataset.k === k)); });
  ctx.listen(ctx.el, 'click', (e) => { const li = e.target.closest('.lg li'); if (li) li.focus(); const sp = e.target.closest('.lk'); if (sp) $(`.lg li[data-k="${sp.dataset.k}"]`, legend)?.focus(); });
  ctx.keys((e, ed) => {
    const li = document.activeElement?.closest?.('.lg li'); if (!li) return;
    if (e.key === 'd') { li.classList.toggle('struck'); $$(`.lk[data-k="${li.dataset.k}"]`, ms).forEach((x) => x.classList.toggle('struck')); }
    if (e.key === 'k') { li.classList.toggle('keptk'); }
  });
  ctx.status('Lettered keys: Codex will not paraphrase you. It places letters on your words and keeps its sentences in the legend.');
}

/* ================================================================ 5. the disputation */
function disputation(ctx) {
  const s = S('s-10'); const d = A.get('d-05'); const ms = A.get('ms-unlit');
  ctx.el.innerHTML = `<div class="v-scroll"><div class="disp">
    <div class="disp-top">
      <div class="folio">Discovery d-05 · ${esc(fmt(d.date))} · status <i>${esc(d.status)}</i></div>
      <div class="disp-title">${esc(d.title)}</div>
      <p class="disp-thesis">${md(d.thesis)}</p>
      <div class="chlen">${ms.chapters.map((c) => `<span class="cb ${[7, 14, 21].includes(c.n) ? 'blank' : ''} ${c.words ? '' : 'none'}" style="height:${Math.max(2, c.words / 90)}px" title="ch. ${c.n} · ${c.words} words"><i>${c.n}</i></span>`).join('')}</div>
      <div class="topics"></div>
      <div class="prompt-line"><span class="c-host"></span> <span class="small faint">· Enter sends to both</span></div>
    </div>
    <div class="cols"><div class="col c-l"></div><svg class="gut"></svg><div class="col c-r"></div></div>
    <div class="verdict-h"></div></div></div>`;
  const root = $('.disp', ctx.el), L = $('.c-l', root), R = $('.c-r', root), gut = $('.gut', root), vh = $('.verdict-h', root), host = $('.c-host', root);
  const TOP = [
    { id: 'seven', label: 'the seventh chapters (s-10)' },
    { id: 'objections', label: 'her objections (cl-h-09 against cx-h-09)' },
  ];
  let topic = 'seven', running = false;
  const tsel = h(`<div class="small"><span class="sc faint">Dispute</span> ${TOP.map((t) => `<button class="verb" data-t="${t.id}">${esc(t.label)}</button>`).join(' · ')}</div>`);
  $('.topics', root).appendChild(tsel);
  ctx.listen(tsel, 'click', (e) => { const b = e.target.closest('[data-t]'); if (b && !running) setTopic(b.dataset.t); });
  let comp;
  function setTopic(t) {
    topic = t; $$('[data-t]', tsel).forEach((b) => b.setAttribute('aria-pressed', b.dataset.t === t));
    L.innerHTML = ''; R.innerHTML = ''; gut.innerHTML = ''; vh.innerHTML = '';
    $('.chlen', root).hidden = t !== 'seven';
    const pr = t === 'seven' ? s.prompt : '@claude @codex what do my objections have in common?';
    comp = comp || Composer(ctx, host, { onSend: () => run() });
    comp.set(pr + ''); comp.focus();
  }
  function colHead(who, extra) { return `<div class="col-head"><span class="sig ink-${who}">${sigil(who)} ${WHO[who].short}</span> <span class="faint">${extra}</span></div><div class="ans-body"></div>`; }
  async function run() {
    if (running) return; running = true; comp.blur();
    host.innerHTML = `<span class="sig ink-human">${sigil('human')} Ines</span> <span class="hand">${esc(stripHandles(comp.text))}</span> <span class="faint">→ both, in parallel</span>`;
    let left, right, pairs, her;
    if (topic === 'seven') {
      L.innerHTML = colHead('codex', 'counts'); R.innerHTML = colHead('claude', 'reads');
      left = stream($('.ans-body', L), s.response, { ctx, seed: 3, latency: 900 });
      right = stream($('.ans-body', R), [s.followups[0].text], { ctx, seed: 9, latency: 2600, speed: SPEED * 0.8 });
      pairs = [
        { l: 'Chapters 7, 14 and 21 are each the shortest chapter in their group of seven', r: 'you have needed it three times', rel: '=', why: 'both accept the observation' },
        { l: 'What I cannot establish is intention', r: 'the blank deliberate', rel: '≠', why: 'intention: undetermined, or deliberate' },
        { l: '“blank” is a category I applied after seeing the pattern', r: 'I think there is a rhythm', rel: '≠', why: 'artefact of counting, or a need of the book' },
        { l: 'I have therefore set the confidence at 0.55', r: 'I hold that at about even odds', rel: '≈', why: '0.55 against “even”' },
      ];
      her = s.followups[1].text;
    } else {
      const cl = A.get('cl-h-09'), cx = A.get('cx-h-09');
      const hyp = (x) => [x.claim, ...x.evidence.map((e) => `${e.weight > 0 ? 'For' : e.weight < 0 ? 'Against' : 'Neutral'} — ${A.label(e.ref) || e.ref}: ${e.note}`), `History: ${x.history.map((hh) => `${fmt(hh.date)}, ${hh.confidence}: ${hh.note}`).join(' ')}`];
      L.innerHTML = colHead('codex', `cx-h-09 · ${cx.status} · ${cx.confidence}`); R.innerHTML = colHead('claude', `cl-h-09 · ${cl.status} · ${cl.confidence}`);
      left = stream($('.ans-body', L), hyp(cx), { ctx, seed: 4, latency: 800 });
      right = stream($('.ans-body', R), hyp(cl), { ctx, seed: 8, latency: 1200 });
      pairs = [
        { l: 'do not chiefly target consolation', r: 'fall mainly on authors at the moment they offer consolation', rel: '≠', why: 'the claims contradict' },
        { l: 'Classified all nine', r: 'Codex’s count', rel: '=', why: 'Claude has accepted the count' },
        { l: 'About evidence', r: 'Proposed from five examples', rel: '≠', why: 'nine counted against five chosen' },
      ];
      her = '';
    }
    ctx.keys((e, ed) => { if (!ed && e.key === 'Escape') { left.finish(); right.finish(); } });
    await Promise.all([left.done, right.done]);
    $$('.ans-body p', root).forEach((p) => (p.innerHTML = hedge(p.innerHTML)));
    pairs.forEach((p, i) => { p.le = wrapQuote(L, p.l, 'cn', { 'data-p': i }); p.re = wrapQuote(R, p.r, 'cn', { 'data-p': i }); });
    const draw = () => {
      const gr = gut.getBoundingClientRect(); gut.innerHTML = '';
      const W = gr.width;
      pairs.forEach((p, i) => {
        if (!p.le || !p.re) return;
        const a = p.le.getClientRects(), b = p.re.getClientRects();
        const la = a[a.length - 1], rb = b[0];
        const y1 = la.top + la.height / 2 - gr.top, y2 = rb.top + rb.height / 2 - gr.top;
        const ym = (y1 + y2) / 2;
        const cls = p.rel === '≠' ? 'neq' : p.rel === '≈' ? 'approx' : 'eq';
        gut.insertAdjacentHTML('beforeend', `<path class="${cls}" d="M0 ${y1} C ${W * .4} ${y1}, ${W * .3} ${ym}, ${W / 2 - 14} ${ym} M ${W / 2 + 14} ${ym} C ${W * .7} ${ym}, ${W * .6} ${y2}, ${W} ${y2}"/>
          <text x="${W / 2}" y="${ym + 7}" class="rel ${cls}" text-anchor="middle">${p.rel}</text><title>${esc(p.why)}</title>`);
        p.le.dataset.rel = p.re.dataset.rel = cls;
      });
    };
    draw(); ctx.observe(root, draw);
    vh.innerHTML = `<div class="vh-in"><div class="sc faint">Where they part</div>
      <ul>${pairs.map((p) => `<li><b class="rel-${p.rel === '≠' ? 'neq' : p.rel === '≈' ? 'approx' : 'eq'}">${p.rel}</b> ${esc(p.why)}</li>`).join('')}</ul>
      ${her ? `<p class="her"><span class="sig ink-human">${sigil('human')} Ines</span> <span class="hand">${esc(her)}</span></p>` : ''}
      <div class="judge">Nobody adjudicates unless she does: <button class="verb" data-j="open">leave it contested</button> · <button class="verb" data-j="codex">side with Codex</button> · <button class="verb" data-j="claude">side with Claude</button></div></div>`;
    ctx.listen(vh, 'click', (e) => {
      const b = e.target.closest('[data-j]'); if (!b) return;
      $$('[data-j]', vh).forEach((x) => x.setAttribute('aria-pressed', x === b));
      root.dataset.side = b.dataset.j;
      ctx.status(b.dataset.j === 'open' ? 'Left contested: both readings stay on the page, side by side, with the marks between them.' : `She sides with ${WHO[b.dataset.j].short}. The other column is not deleted: it greys and keeps its marks, so the disagreement stays legible.`);
    });
    running = false;
    ctx.status('≠ disagree · ≈ nearly agree · = agree. The marks sit in the gutter between the columns, drawn from sentence to sentence.');
  }
  setTopic('seven');
  ctx.status('The disputation: two agents, one passage, two columns, written at once. Enter sends.');
}

/* ================================================================ 6. the standing commission */
function commission(ctx) {
  const s = S('s-13'); const e = A.get('ms-doubtful/01');
  const { sc, sceneEl, page, margin } = scene(ctx, 'sc-commission', 'Existence Doubtful · essay 1 · fair copy',
    `<div class="prompt-line"><span class="c-host"></span></div><div class="ms">${e.text.map((p, i) => `<p data-i="${i}"><span class="pn">¶${i + 1}</span>${mdq(p)}</p>`).join('')}</div>`);
  const host = $('.c-host', page), ms = $('.ms', page);
  const clock = h(`<div class="clock"><span class="sc faint">Standing commission</span> <span class="ck-state faint">not yet given</span><div class="ck-time fig"></div><div class="ck-bar"><i></i></div><div class="small faint"><kbd>→</kbd> let time pass · <kbd>Space</kbd> run the clock</div></div>`);
  ctx.el.appendChild(clock);
  const F = [
    { t: '2025-07-16T09:14', p: 0, q: 'thirty-nine years', grade: 'P.A.', g: 'consistent', text: '“Thirty-nine years” agrees with your correspondent’s own dates (1969–2008).' },
    { t: '2025-07-16T09:31', p: 3, q: 'which reported it in 1876', grade: '✓', g: 'verified', text: 'Sandy Island: reported by the whaler *Velocity*, 1876; off French charts in the 1970s; undiscovered by the *Southern Surveyor*, November 2012, in more than 1,300 metres. All correct.' },
    { t: '2025-07-16T09:40', p: 3, q: 'fixed with great care by a Spanish corvette in 1794', grade: '✓', g: 'verified', text: 'The Aurora Islands fixed by the corvette *Atrevida*, 1794. Correct.' },
    { t: '2025-07-16T10:02', p: 2, q: 'P.D. is *position doubtful*'.replace(/\*/g, ''), grade: '✓', g: 'verified', text: 'E.D., P.D., P.A., S.D. and Rep.: all in Chart 5011, section K, as your copy has them ticked.' },
    { t: '2025-07-16T11:15', p: 5, q: 'To put a danger on the chart takes one frightened man and a letter', grade: 'q.', g: 'quoted, altered', text: 'His sentence about the frightened man and the letter is in his letter of 19 June 2013. The essay’s version differs from it by eleven words.' },
    { t: '2025-07-16T13:50', p: 9, q: 'He told me this on the telephone', grade: 'Rep.', g: 'reported', text: 'Not verifiable: there is no letter or note of the telephone call before the essay’s first draft. I record it as reported by you.' },
    { t: '2025-07-16T16:20', p: 1, q: 'Ardent Breakers (1864). E.D.', grade: '?', g: 'asks you', text: 'No feature named Ardent Breakers appears in any index of doubtful dangers available to me, under that name or with that date. I have three ways to mark it and would like you to choose.', choose: true },
  ];
  let given = false, i = 0, playing = false;
  const comp = Composer(ctx, host, { initial: '@codex ', onSend: () => give() });
  comp.focus();
  page.insertAdjacentHTML('afterbegin', `<div class="small faint ask-hint">A commission is written once, at the head of the work. <kbd>Enter</kbd> gives it · <button class="verb" data-type>type her commission</button></div>`);
  $('[data-type]', page).addEventListener('click', () => comp.typeOut(stripHandles(s.prompt)));
  const slips = [];
  function give() {
    if (given) return; given = true; comp.blur();
    host.innerHTML = `<span class="sig ink-human">${sigil('human')} Ines</span> <span class="date">${fmt(s.date)}</span> <span class="hand">${esc(stripHandles(s.prompt))}</span> <span class="faint">→</span> <span class="sig ink-codex">${sigil('codex')} Codex, standing</span>`;
    $('.ask-hint', page)?.remove();
    $('.ck-state', clock).innerHTML = `<span class="ink-codex">${sigil('codex')} Codex</span> · since ${fmt(s.date)} 09:12 · <button class="verb" data-revoke>revoke</button>`;
    $('[data-revoke]', clock).addEventListener('click', () => { $('.ck-state', clock).innerHTML = `<s>Codex</s> · revoked ${fmt(TODAY)} · findings kept`; playing = false; i = F.length; clock.classList.add('revoked'); });
    tick(); setTime('2025-07-16T09:12');
    ctx.status('Given once. Nothing comes back as a message: findings arrive over time as dated slips, pinned where they apply. Press → to let time pass.');
  }
  function setTime(t) {
    const [d, hm] = t.split('T');
    $('.ck-time', clock).textContent = `${fmt(d)} · ${hm}`;
    const a = Date.parse('2025-07-16T09:12'), b = Date.parse('2025-07-16T17:00');
    $('.ck-bar i', clock).style.width = Math.min(100, (Date.parse(t) - a) / (b - a) * 100) + '%';
  }
  function tick() {
    if (!given || i >= F.length) return;
    const f = F[i++]; setTime(f.t);
    const p = $(`p[data-i="${f.p}"]`, ms);
    const span = wrapQuote(p, f.q, 'fc', { 'data-g': f.g });
    const slip = h(`<div class="cslip g-${f.grade.replace(/[^a-z?✓]/gi, '') || 'x'}" tabindex="0"><div class="cs-head"><b class="grade ink-codex">${esc(f.grade)}</b> <span class="sc faint">${esc(f.g)}</span> <span class="date">${fmt(f.t.slice(0, 10))} · ${f.t.slice(11)}</span></div><div class="cs-body"></div></div>`);
    margin.appendChild(slip);
    slips.push({ el: slip, span });
    layout();
    stream($('.cs-body', slip), [f.text], { ctx, latency: 300 }).done.then(() => {
      $('.cs-body', slip).innerHTML = hedge($('.cs-body', slip).innerHTML);
      if (f.choose) chooser(slip, span);
      layout();
      if (playing && i < F.length) ctx.timeout(tick, 900 / SPEED);
      if (i >= F.length && !f.choose) playing = false;
    });
    span && span.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }
  function chooser(slip, span) {
    const c = h(`<div class="choose"><button class="verb" data-c="unverified">“unverified”</button> · <button class="verb" data-c="invented">“invented”</button> · <button class="verb" data-c="nothing">nothing — an essay is not a chart</button></div>`);
    slip.appendChild(c);
    c.addEventListener('click', (e) => {
      const b = e.target.closest('[data-c]'); if (!b) return;
      c.remove();
      const her = h(`<div class="tr-h"><span class="sig ink-human">${sigil('human')} Ines</span> <span class="hand"></span></div>`);
      slip.appendChild(her);
      const say = b.dataset.c === 'invented' ? s.followups[0].text : b.dataset.c === 'unverified' ? 'Unverified, then. Leave it at that.' : 'Nothing. It is an essay.';
      $('.hand', her).textContent = say;
      if (b.dataset.c === 'invented') {
        const co = h(`<div class="tr-a"><span class="sig ink-codex">${sigil('codex')} Codex</span> <span class="tr-body"></span></div>`); slip.appendChild(co);
        stream($('.tr-body', co), [s.followups[1].text], { ctx, latency: 600 }).done.then(() => {
          span?.insertAdjacentHTML('afterend', `<span class="ed-mark ink-codex" title="marked by Codex at the author’s instruction">E.D.</span>`); layout();
          ctx.status('Residue: seven dated slips and one notation in the text. The commission stands until revoked.');
        });
      }
      layout();
    });
  }
  function layout() { stack(slips.map((x) => ({ el: x.el, want: x.span ? relTop(x.span, margin) - 6 : 0 })), { gap: 10 }); }
  ctx.observe(sceneEl, layout);
  ctx.keys((e, ed) => {
    if (ed) return;
    if (e.key === 'ArrowRight') { e.preventDefault(); tick(); }
    if (e.key === ' ') { e.preventDefault(); playing = !playing; if (playing) tick(); }
  });
  ctx.status('The standing commission: ask once; the agent’s findings accrete over time.');
}

/* ================================================================ the lab */
lab({
  letter: 'B', id: 'summoning', title: 'The summoning lab',
  question: 'How does a person call an agent to a particular place in a text, and receive its answer there — without a chat panel, without bubbles, without a thread? Six working ways, each replaying a recorded summons from the corpus end to end.',
  extraCols: [{ key: 'residue', label: 'Residue' }, { key: 'judging', label: 'Keep · contest · dismiss' }, { key: 'follow', label: 'Follow-up' }, { key: 'uncert', label: 'Uncertainty' }],
  verdictNote: 'Uncertainty is shown the same way in every scene, so the scenes can be compared on everything else: the agent’s own hedges (“I think”, “I am less sure”, “weak evidence”) are given a dotted underline in place, and a confidence figure appears only where the agent recorded one. Streaming speed: add `?speed=3` to the URL.',
  bar(bar) {
    bar.appendChild(h(`<span class="grp hint"><kbd>Esc</kbd> skip the stream · <kbd>Enter</kbd> fold to gloss · then <kbd>K</kbd> keep <kbd>C</kbd> contest <kbd>D</kbd> dismiss <kbd>R</kbd> reply <kbd>O</kbd> whole answer</span>`));
    const r = h(`<button class="verb">replay this scene</button>`); r.addEventListener('click', () => { const v = location.hash; location.hash = '#_'; setTimeout(() => (location.hash = v), 0); });
    bar.appendChild(r);
  },
  variants: [
    { id: 'inline', title: 'Inline @mention', mount: inline,
      good: 'The call is typed where the doubt is, mid-sentence; the name completes in the line as ghost text.',
      bad: 'The question briefly lives inside the manuscript; it must be lifted out on send or prose gets polluted.',
      strengths: 'Zero travel: no pointer, no panel. Completion is typographic (ghost + marginal register of three), not a menu.', weaknesses: 'Ambiguous scope (which paragraph does it read?) — answered by stating it: “reading ¶24 with ¶23 and ¶25”.', best: 'Writing Studio; asking about the paragraph under the caret.', breaks: 'When she wants to ask about a phrase, not a paragraph.',
      residue: 'Signed gloss in the margin beside the paragraph + a seal in the gutter.', judging: 'K / C / D on the gloss; dismissed glosses collapse to a struck line that can be restored.', follow: 'Reply beside the gloss; it summons only if addressed with @.', uncert: 'Hedges underlined; scope stated in the answer head.' },
    { id: 'select', title: 'Select, then call', mount: select,
      good: 'The selection is the address: exact scope, and the answer arrives where a reader expects learned matter — below the line.',
      bad: 'Needs the pointer (or a selection key); two steps instead of one.',
      strengths: 'Precise anchoring; no toolbar; answer as a footnote to the footnote keeps the page’s own apparatus.', weaknesses: 'Selection is fragile (clicking elsewhere loses it — the Highlight API keeps it visible).', best: 'The Reader: phrase-level questions about a book.', breaks: 'Long answers make the foot of the page taller than the page.',
      residue: 'A † keyed gloss beside the selection; the full answer folds into it.', judging: 'Same verbs on the gloss.', follow: 'Reply with @claude: the real follow-up from the corpus streams under the gloss.', uncert: 'Hedges underlined; “I am fairly confident of that much. I am less sure of this” is kept verbatim.' },
    { id: 'margin-call', title: 'The margin call', mount: marginCall,
      good: 'A note is hers until she addresses it: the boundary between thinking and asking is explicit and reversible.',
      bad: 'Deictic questions (“has anyone?”) must be resolved by the agent, and it may resolve them wrongly.',
      strengths: 'Preserves the human note as primary; addressing is one key (Tab); the agent says which words it took the note to mean.', weaknesses: 'Extra step to address; agent reference-resolution is a new failure mode.', best: 'Reading with a pencil; questions that begin as musings.', breaks: 'If every note is addressed by habit, the margin becomes a chat.',
      residue: 'Her note on top, the agent’s gloss pinned beneath: two slips.', judging: 'On the pinned gloss only; her note can’t be dismissed by anyone but her.', follow: 'A second note under the gloss, addressed or not.', uncert: 'Reference resolution stated (“I took ‘has anyone?’ to be about…”); hedges underlined.' },
    { id: 'lettered', title: 'Lettered keys', mount: lettered,
      good: 'Every claim is pinned to words: the answer is a set of keyed letters on the passage and a legend.',
      bad: 'Only suits answers that decompose into located findings; interpretation has nowhere to go.',
      strengths: 'Each finding can be kept or struck separately (D on a letter); scope is visible; off-screen findings appear on the chapter bars.', weaknesses: 'Dense passages crowd letters; letters on overlapping spans are hard to read.', best: 'Codex; fact-checks, counts, continuity.', breaks: 'For a question like “is this paragraph earning its place?”.',
      residue: 'Letters stay on the text; legend + gloss in the margin.', judging: 'Per letter (D strikes one finding) and for the whole gloss.', follow: 'Reply under the legend.', uncert: 'Judgements set in italic within the legend line; facts upright.' },
    { id: 'disputation', title: 'The disputation', mount: disputation,
      good: 'Two agents answer the same passage at once, side by side, with ≠ ≈ = drawn between the sentences that meet.',
      bad: 'Expensive in attention; agents can disagree about wording and look like they disagree about substance.',
      strengths: 'Disagreement becomes a first-class object; nobody adjudicates unless she does; siding with one greys the other without deleting it.', weaknesses: 'Requires sentence pairing (here scripted) — the hard part in production.', best: 'Contested discoveries; hypotheses agents hold differently (cl-h-09 / cx-h-09).', breaks: 'With three agents, or when one answer is ten times the length of the other.',
      residue: 'Two columns + the gutter marks, kept with the discovery.', judging: 'Leave contested / side with one.', follow: 'Address one column with @.', uncert: 'Confidence figures quoted where each agent gave one (0.55 vs “even odds”).' },
    { id: 'commission', title: 'The standing commission', mount: commission,
      good: 'Ask once; findings accrete as dated slips on the work, graded in the essay’s own notation (✓, P.A., Rep., E.D.).',
      bad: 'Easy to forget a commission is running; needs a visible, revocable head-note.',
      strengths: 'No messages at all; time is shown honestly (09:14, 09:31 …); asks only when it must choose.', weaknesses: 'Slips multiply on long works; stale findings after revisions need re-checking.', best: 'Fact-checking, continuity watching, a long research question.', breaks: 'If commissions can be open-ended (“tell me anything interesting”) — then it is a notification feed.',
      residue: 'Dated, graded slips pinned to the passages; one mark (E.D.) placed in the text at her instruction.', judging: 'Per slip; the final slip asks her to choose among three markings.', follow: 'Answering the slip’s question is the follow-up.', uncert: 'Hydrographic grades: ✓ verified · P.A. consistent · Rep. reported · ? asks you.' },
  ],
});
