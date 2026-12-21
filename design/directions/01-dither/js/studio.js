// studio.js — the same sheet with the plates exchanged: here the measure is hers (Literata, blue-black,
// continuous), the left margin is her repository and her notebooks, and the screens wait on the right
// until they are called with @ at the caret.
(function () {
  'use strict';
  const A = PP.A, h = PP.h, esc = PP.esc;
  const S = (PP.surfaces.studio = {});
  let st = null;

  const DEFAULT = 'ms-unlit/07';
  const fmt = n => n.toLocaleString('en-GB');
  const count = s => (s.trim().match(/\S+/g) || []).length;

  function resolve(arg) {
    let ch = arg ? A.get(arg) : null;
    if (ch && A.typeOf(arg) === 'manuscript') ch = ch.chapters.find(c => c.hasFullText) || ch.chapters[0];
    if (!ch || A.typeOf(ch.id) !== 'chapter') ch = A.get(DEFAULT);
    return { ch, ms: A.get(ch.manuscriptId) };
  }

  /* ---------- text → paragraphs with every mark as a range ---------- */
  function rangesFor(ch, text) {
    const out = [];
    text.replace(/\*([^*]+)\*/g, (m, inner, i) => {
      out.push({ start: i, end: i + 1, cls: 'ast' }, { start: i + 1, end: i + m.length - 1, cls: 'em' }, { start: i + m.length - 1, end: i + m.length, cls: 'ast' });
      return m;
    });
    for (const s of A.summons) if (s.anchor.ref === ch.id) {
      const l = A.locate(ch.id, s.anchor.quote);
      if (l) out.push({ start: l.start, end: l.end, cls: 'sum sum-' + SCR.agentScreen[s.agent], attr: 'data-s', val: s.id });
    }
    for (const d of A.discoveries) for (const n of d.nodes) if (n.ref === ch.id) {
      const l = A.locate(ch.id, n.quote), s2 = PP.discStatus(d);
      if (l && s2 !== 'dismissed') out.push({ start: l.start, end: l.end, cls: 'dq dq-' + s2, attr: 'data-d', val: d.id });
    }
    return out;
  }

  // where in the chapter a filed reading belongs: at its first quotation, else at the words of its title
  function anchorFor(ch, it, full) {
    const tries = [];
    (it.text.match(/“[^”]{6,90}”/g) || []).forEach(q => tries.push(q.slice(1, -1).replace(/[.,;:]$/, '')));
    const tw = it.title.replace(/[“”]/g, '').replace(/^The\s+/i, '').split(/\s+/);
    for (let n = Math.min(4, tw.length); n >= 2; n--) tries.push(tw.slice(0, n).join(' '));
    const low = full.toLowerCase();
    for (const t of tries) { const i = low.indexOf(t.toLowerCase()); if (i >= 0) return i; }
    return -1;
  }

  /* ---------- mount ---------- */
  S.mount = async function (host, arg) {
    const { ch, ms } = resolve(arg);
    const paras = (ch.text || ch.opening || []).slice();
    const full = A.textOf(ch.id) || paras.join('\n\n');
    st = { host, ch, ms, own: true, typed: 0, base: count(paras.join(' ')), head: ms.repo.head, dirty: false };
    const scroller = (st.scroller = h('div', { class: 'studio scroller' }));
    const fore = (st.fore = h('canvas', { class: 'fore' })), win = (st.win = h('i', { class: 'fore-win' }));
    host.append(scroller, fore, win);
    // the column: her coast, in her ink, resolved by the state of the chapter and by how far down it she is
    st.rp = PP.column(host, {
      num: String(ch.n).padStart(2, '0'), scroller,
      cell: ch.status === 'revised' ? 1 : ch.status === 'drafted' ? 2 : 4,
      cap: `${ms.title.toUpperCase()} · CH. ${ch.n} · ${ch.status.toUpperCase()} · CELL ${ch.status === 'revised' ? 1 : ch.status === 'drafted' ? 2 : 4} · HER COAST, IN HER INK`,
      plate: { scene: 'coast', x: 0.86, gain: 0.86, lift: 0.08 },
    });

    /* head: the galley, the title, the three repositories */
    const head = h('header', { class: 'r-head st-head' });
    const part = ms.parts.find(p => p.n === ch.part);
    const galley = h('div', { class: 'st-galley' });
    let lastPart = 0;
    ms.chapters.forEach(c => {
      if (c.part !== lastPart && lastPart) galley.append(h('i', { class: 'gap' }));
      lastPart = c.part;
      galley.append(h('a', { href: '#studio/' + c.id, class: 'g ' + c.status + (c.id === ch.id ? ' on' : ''), style: { flexGrow: String(Math.max(380, c.words)) },
        'data-st': `${c.n} · ${c.title.toUpperCase()} · ${c.status.toUpperCase()} · ${fmt(c.words)} WORDS${c.lastEdited ? ' · ' + PP.bitDate(c.lastEdited) : ''}${c.hasFullText ? ' · FULL TEXT ON FILE' : ''}` },
        h('i'), c.id === ch.id ? h('b', { class: 'bit' }, String(c.n)) : null));
    });
    const room = Math.max(0, ms.targetWords - ms.words);
    if (room) galley.append(h('i', { class: 'room', style: { flexGrow: String(room) }, 'data-st': `${fmt(room)} WORDS NOT YET WRITTEN, AGAINST A TARGET OF ${fmt(ms.targetWords)}` }));
    const desk = h('div', { class: 'r-desk bit' }, h('div', { class: 'q' }, 'THREE REPOSITORIES · [ ] TO TURN'),
      A.manuscripts.map(m => {
        const c0 = m.chapters.find(c => c.hasFullText) || m.chapters[0];
        return h('a', { href: '#studio/' + c0.id, class: m.id === ms.id ? 'on' : '', 'data-st': `${m.title.toUpperCase()} · ${m.kind.toUpperCase()} · ${fmt(m.words)} OF ${fmt(m.targetWords)} WORDS · ${m.repo.commits} COMMITS · HEAD ${m.repo.head.toUpperCase()}` },
          h('i'), `${m.title} · ${m.repo.commits} commits`);
      }));
    head.append(
      h('div', { class: 'r-platewrap' }, galley,
        h('div', { class: 'r-cap bit q' }, `GALLEY · ${ms.chapters.length} CHAPTERS · ${fmt(ms.words)} OF ${fmt(ms.targetWords)} WORDS · SOLID REVISED · HALF DRAFTED`)),
      h('div', { class: 'r-kicker sc' }, `${ms.title} · Part ${['One', 'Two', 'Three', 'Four'][ch.part - 1] || ch.part}${part ? ', ' + part.title : ''}`),
      h('h1', { class: 'st-title' }, ch.title),
      h('div', { class: 'st-sum' }, ch.summary),
      (st.byline = h('div', { class: 'st-by bit q' })),
      desk);
    scroller.append(head);

    /* body */
    const body = (st.body = h('div', { class: 'r-body' }));
    const col = (st.col = h('div', { class: 'st-text', contenteditable: 'true', spellcheck: 'false' }));
    const hand = (st.hand = h('div', { class: 'layer hand' })), mach = (st.mach = h('div', { class: 'layer mach' }));
    body.append(hand, col, mach);
    scroller.append(body);
    const ranges = rangesFor(ch, full);
    let off = 0;
    paras.forEach((p, i) => {
      const s = off; off += p.length + 2;
      const speech = /^—/.test(p), note = /^\[/.test(p);
      col.append(h('p', { class: (speech ? 'speech' : '') + (note ? ' note' : ''), 'data-i': String(i), html: PP.renderRanges(full, ranges, s, s + p.length) }));
    });
    if (!paras.length) col.append(h('p', { class: 'empty', html: '<br>' }));
    if (!ch.hasFullText) {
      const file = (ms.repo.tree.find(t => new RegExp('/' + String(ch.n).padStart(2, '0') + '-').test(t)) || '').toUpperCase();
      body.append(h('div', { class: 'st-rest bit q' }, paras.length
        ? `ALEXANDRIA HOLDS THE OPENING ONLY · THE REMAINING ${fmt(Math.max(0, ch.words - st.base))} WORDS ARE IN THE REPOSITORY${file ? ' · ' + file : ''}`
        : ch.words ? `NO TEXT OF THIS CHAPTER IS ON FILE · ${fmt(ch.words)} WORDS IN THE REPOSITORY${file ? ' · ' + file : ''}`
          : `NOTHING IS WRITTEN HERE YET${file ? ' · ' + file : ''} · THE CARET IS IN THE MEASURE`));
    } else body.append(h('div', { class: 'st-rest bit q' }, `END OF CHAPTER ${ch.n} · SET IN LITERATA · NOTHING ON THIS MEASURE IS SCREENED`));

    buildMargins(full);
    stats();
    wire();
    await new Promise(r => requestAnimationFrame(r));
    S.layout();
    PP.coords(`${ch.id.toUpperCase()} · TYPE TO WRITE · @ CALLS AN AGENT TO THE SENTENCE AT THE CARET · CTRL+ENTER COMMITS`);
  };

  S.update = function (arg) { return st && resolve(arg).ch.id === st.ch.id ? undefined : false; };
  S.unmount = function () { if (PP.Summon.active) PP.Summon.active.close(true); if (st && st.ro) st.ro.disconnect(); document.body.classList.remove("writing"); st = null; };
  S.onTheme = function () { if (st) requestAnimationFrame(S.layout); };
  S.onPlates = function () { if (st) requestAnimationFrame(S.layout); };

  function words() { return count(st.col.innerText.replace(/\*/g, '')); }
  function stats() {
    const w = words(), d = w - st.base, ch = st.ch;
    const total = ch.hasFullText || !ch.words ? w : ch.words + d;
    st.byline.textContent = [
      ch.formerTitle ? `FORMERLY “${ch.formerTitle.toUpperCase()}”` : null,
      ch.status.toUpperCase(), ch.lastEdited ? 'LAST TOUCHED ' + PP.bitDate(ch.lastEdited) : null,
      fmt(total) + ' WORDS', 'HEAD ' + st.head.toUpperCase() + (st.dirty ? ` · UNCOMMITTED ${d >= 0 ? '+' : '−'}${Math.abs(d)}` : ''),
      ch.published ? 'PUBLISHED · ' + ch.published.toUpperCase() : null].filter(Boolean).join(' · ');
    st.byline.classList.toggle('dirty', st.dirty);
  }

  /* ---------- margins ---------- */
  function paraAt(i, full) {
    if (i < 0) return st.col.querySelector('p');
    let off = 0; const ps = [...st.col.querySelectorAll('p[data-i]')];
    const src = (st.ch.text || st.ch.opening || []);
    for (let k = 0; k < src.length; k++) { if (i < off + src[k].length + 2) return ps[k]; off += src[k].length + 2; }
    return ps[0];
  }

  function commitNote(c, anchor, fresh) {
    const el = h('div', { class: 'hn cm' + (fresh ? ' fresh' : ''), 'data-st': `COMMIT ${c.hash.toUpperCase()} · ${st.ms.repo.name.toUpperCase()} · ${st.ms.repo.branch.toUpperCase()} · HER MESSAGE, AS WRITTEN` });
    el._anchor = anchor; el._ord = +new Date(c.date);
    el.append(h('div', { class: 'cm-h bit' }, h('i'), `${c.hash} · ${PP.bitDate(c.date)}`));
    const t = h('div', { class: 'hn-t' }, c.message);
    el.append(t);
    return el;
  }

  function buildMargins(full) {
    const { ch, ms } = st;
    st.full = full;
    // left: her repository (commits that name this chapter) and her notebooks (entries that link to it)
    const re = new RegExp('\\bch0?' + ch.n + '\\b', 'i');
    const mine = ms.repo.recentCommits.filter(c => re.test(c.message));
    const low = full.toLowerCase();
    mine.forEach((c, k) => {
      // hang the commit beside the words it speaks of, if they are still in the text
      const m = c.message.toLowerCase().match(/lamp|lochan|border|skirt|lens|masthead|kettle|ticked|brine|sable|labels/g) || [];
      let at = -1;
      for (const w of m) { const i = low.indexOf(w === 'lamp' ? 'lit the lamp' : w); if (i >= 0) { at = i; break; } }
      st.hand.append(commitNote(c, at >= 0 ? paraAt(at, full) : (/retitled/i.test(c.message) ? st.host.querySelector('.st-title') : st.col.querySelector('p')), false));
    });
    for (const mem of A.memories) {
      if (!(mem.links || []).includes(ch.id) || !mem.text || !/^(journal|reading-log|dream)$/.test(mem.kind)) continue;
      const txt = Array.isArray(mem.text) ? mem.text[0] : mem.text;
      if (!txt || st.hand.querySelectorAll('.jn').length >= 3) continue;
      const el = h('a', { class: 'hn jn', href: '#human-memory/' + mem.id, 'data-st': `HER ${mem.kind.toUpperCase()} · ${PP.bitDate(mem.date)} · ${(mem.source || '').toUpperCase()} · OPEN IN HER MEMORY` });
      const KEYS = [['neat line', 'the border, at least'], ['retitled', '@title'], ['interior white', 'three whites'], ['lochan', 'lochan would be'], ['ticked', 'ticked anyway']];
      const key = KEYS.find(k => txt.toLowerCase().includes(k[0]));
      const at = key && key[1] !== '@title' ? low.indexOf(key[1]) : -1;
      el._anchor = key && key[1] === '@title' ? st.host.querySelector('.st-title') : at >= 0 ? paraAt(at, full) : st.col.querySelector('p'); el._ord = +new Date(mem.date);
      el.append(h('div', { class: 'hn-d sc' }, `${PP.softDate(mem.date)} · ${mem.kind}${mem.source ? ', ' + mem.source.toLowerCase() : ''}`),
        h('div', { class: 'hn-t', html: PP.md(txt.length > 190 ? txt.slice(0, 188).replace(/\s+\S*$/, '') + '…' : txt) }));
      st.hand.append(el);
    }
    // right: readings on file, residues of summonses, discovery marks
    for (const ag of A.agents) for (const it of ag.memory.interpretations) {
      if (it.target !== ch.id) continue;
      const el = PP.mi.interp(ag, it, S.layout), at = anchorFor(ch, it, full);
      el._anchor = at >= 0 ? paraAt(at, full) : st.col.querySelector('p');
      st.mach.append(el);
    }
    for (const s of A.summons) {
      if (s.anchor.ref !== ch.id) continue;
      const el = PP.mi.gloss(s);
      el._anchor = st.col.querySelector(`[data-s~="${s.id}"]`) || st.col.querySelector('p');
      st.mach.append(el);
    }
    for (const rec of PP.state.glosses) {
      if (rec.surface !== 'studio' || rec.ref !== ch.id) continue;
      const el = PP.Summon.glossFrom(rec), ps = st.col.querySelectorAll('p');
      el._anchor = ps[Math.max(0, Math.min(ps.length - 1, rec.para))] || ps[0];
      st.mach.append(el);
    }
    const seen = new Set();
    for (const d of A.discoveries) for (const n of d.nodes) {
      if (n.ref !== ch.id || seen.has(d.id)) continue;
      seen.add(d.id);
      const el = PP.mi.disc(d);
      if (!el) continue;
      el.classList.add('small');
      el._anchor = st.col.querySelector(`[data-d~="${d.id}"]`) || st.col.querySelector('p');
      st.mach.append(el);
    }
    SCR.scan(st.mach);
  }

  S.layout = function () {
    if (!st) return;
    PP.layoutMargin(st.hand, 12); PP.layoutMargin(st.mach, 14);
    st.body.style.minHeight = Math.max(parseFloat(st.hand.style.minHeight) || 0, parseFloat(st.mach.style.minHeight) || 0) + 40 + 'px';
    clearTimeout(st.ft); st.ft = setTimeout(() => st && PP.fore(st), 60);
  };

  /* ---------- the caret ---------- */
  function caretPara() {
    const sel = getSelection();
    if (!sel.rangeCount) return null;
    const n = sel.getRangeAt(0).startContainer;
    const el = (n.nodeType === 1 ? n : n.parentNode).closest('p');
    return el && st.col.contains(el) ? el : null;
  }
  function textPos(root, offset) {       // character offset → (text node, offset)
    const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let n, last = null;
    while ((n = w.nextNode())) { if (offset <= n.length) return [n, offset]; offset -= n.length; last = n; }
    return last ? [last, last.length] : [root, 0];
  }
  // the sentence the caret is in (or the selection, if there is one), wrapped in a span the pull can hang on
  function sentenceAtCaret() {
    const sel = getSelection(), p = caretPara();
    if (!p) return null;
    let r = sel.getRangeAt(0);
    if (r.collapsed) {
      const pre = document.createRange(); pre.selectNodeContents(p); pre.setEnd(r.startContainer, r.startOffset);
      const at = pre.toString().length, t = p.textContent;
      let a = 0; const reEnd = /[.!?…][”’)*]*\s+/g; let m;
      while ((m = reEnd.exec(t)) && m.index + m[0].length <= at) a = m.index + m[0].length;
      reEnd.lastIndex = Math.max(a, at > 0 ? at - 1 : 0);
      m = reEnd.exec(t);
      let b = m ? m.index + m[0].trimEnd().length : t.length;
      if (b <= a) { a = 0; b = t.length; }
      if (!t.slice(a, b).trim()) return null;
      r = document.createRange();
      const [n1, o1] = textPos(p, a), [n2, o2] = textPos(p, b);
      r.setStart(n1, o1); r.setEnd(n2, o2);
    } else {
      const ep = (r.endContainer.nodeType === 1 ? r.endContainer : r.endContainer.parentNode).closest('p');
      if (ep !== p) return null;
    }
    const span = h('span', { class: 'run' });
    try { span.append(r.extractContents()); r.insertNode(span); } catch (e) { return null; }
    return { span, p, quote: span.textContent.replace(/\*/g, '').trim() };
  }
  function unwrap(span) {
    if (!span.isConnected) return;
    const par = span.parentNode, r = document.createRange();
    while (span.firstChild) par.insertBefore(span.firstChild, span);
    r.setStartBefore(span); r.collapse(true); span.remove(); par.normalize();
    st.col.focus(); getSelection().removeAllRanges(); getSelection().addRange(r);
  }

  function summonAtCaret(preset) {
    const s = sentenceAtCaret();
    if (!s) { PP.status('PUT THE CARET IN A SENTENCE FIRST, THEN @', 2500); return null; }
    getSelection().removeAllRanges(); st.col.blur();
    PP.trim(false);
    return PP.Summon.open(Object.assign({
      layer: st.mach, anchorEls: [s.span], ref: st.ch.id, quote: s.quote, surface: 'studio', relayout: S.layout,
      ensureRoom: (el, est) => {
        const sr = st.scroller.getBoundingClientRect(), top = s.span.getBoundingClientRect().top - sr.top;
        const over = top + est - (sr.height - 30);
        if (over > 0) st.scroller.scrollBy({ top: Math.min(over, Math.max(0, top - 70)), behavior: 'smooth' });
      },
      onCancel: () => { unwrap(s.span); S.layout(); },
      onDone: (run, how) => { if (how === 'killed') unwrap(s.span); const g = st.mach.querySelector('.gloss:not([data-s])'); if (g) g.classList.add('live'); S.layout(); },
    }, preset || {}));
  }
  S.summonAtCaret = summonAtCaret;

  /* ---------- commit ---------- */
  function commit() {
    if (!st.dirty) { PP.status('NOTHING TO COMMIT · WORKING TREE CLEAN · HEAD ' + st.head.toUpperCase(), 2600); return; }
    if (st.hand.querySelector('.cm.fresh .hn-t[contenteditable]')) return;
    const d = words() - st.base;
    let x = (Date.now() ^ (st.typed * 2654435761)) >>> 0;
    const hash = Array.from({ length: 7 }, () => { x = (x * 1664525 + 1013904223) >>> 0; return '0123456789abcdef'[x >>> 28]; }).join('');
    const first = st.col.querySelector('p.dirty') || st.col.querySelector('p');
    const el = commitNote({ hash, date: A.meta.today, message: '' }, first, true);
    const t = el.querySelector('.hn-t');
    t.contentEditable = 'plaintext-only'; t.spellcheck = false; t.dataset.ph = `ch${st.ch.n}: say what you did`;
    st.hand.append(el); S.layout(); t.focus();
    PP.status(`COMMIT ${hash.toUpperCase()} · ${d >= 0 ? '+' : '−'}${Math.abs(d)} WORDS · WRITE THE MESSAGE, THEN ENTER`, 6000);
    const done = ok => {
      if (!el.isConnected || !t.isContentEditable) return;
      if (!ok) { el.remove(); S.layout(); return; }
      t.removeAttribute('contenteditable');
      if (!t.textContent.trim()) t.textContent = 'no message';
      st.head = hash; st.base = words(); st.dirty = false;
      st.col.querySelectorAll('p.dirty').forEach(p => p.classList.remove('dirty'));
      stats(); S.layout();
      PP.status(`COMMITTED · ${hash.toUpperCase()} · ${st.ms.repo.name.toUpperCase()}/${st.ms.repo.branch.toUpperCase()} · THE THREE AGENTS WILL READ IT AT THE NEXT SYNC`, 4200);
    };
    t.addEventListener('keydown', ev => { ev.stopPropagation(); if (ev.key === 'Enter') { ev.preventDefault(); done(true); st.col.focus(); } else if (ev.key === 'Escape') { ev.preventDefault(); done(false); } });
    t.addEventListener('blur', () => done(!!t.textContent.trim()));
  }

  function smarten(e) {
    if (e.inputType !== 'insertText' || !e.data) return;
    const sel = getSelection(); if (!sel.rangeCount) return;
    const n = sel.focusNode, o = sel.focusOffset; if (!n || n.nodeType !== 3) return;
    const t = n.textContent, before = t.slice(0, o);
    let rep = null, len = 1;
    if (e.data === '"') rep = /(^|[\s(\[—–])"$/.test(before) ? '“' : '”';
    else if (e.data === "'") rep = /(^|[\s(\[—–])'$/.test(before) ? '‘' : '’';
    else if (e.data === '-' && before.endsWith('–-')) { rep = '—'; len = 2; }
    else if (e.data === '-' && before.endsWith('--')) { rep = '–'; len = 2; }
    else if (e.data === '.' && before.endsWith('...')) { rep = '…'; len = 3; }
    if (!rep) return;
    n.textContent = t.slice(0, o - len) + rep + t.slice(o);
    const r = document.createRange(); r.setStart(n, o - len + rep.length); r.collapse(true); sel.removeAllRanges(); sel.addRange(r);
  }

  function wire() {
    const sc = st.scroller;
    sc.addEventListener('scroll', () => { PP.foreWin(st); if (st.rp) st.rp.scrolled(); }, { passive: true });
    // her new words look like her old ones: curly quotes, dashes and the ellipsis as she types
    let hush = 0;
    st.col.addEventListener('input', e => {
      smarten(e);
      // the margins recede while she writes (170 ms out), and come back after a pause (1.2 s grace, 2.7 s back)
      document.body.classList.add('writing'); clearTimeout(hush); hush = setTimeout(() => document.body.classList.remove('writing'), 1200);
      st.typed++; st.dirty = true;
      const p = caretPara(); if (p) p.classList.add('dirty');
      stats(); S.layout();
      // writing trims the sheet: three keystrokes and the furniture is gone
      if (st.typed === 3 && !PP.Summon.active) PP.trim(true);
    });
    st.col.addEventListener('paste', e => { e.preventDefault(); document.execCommand('insertText', false, (e.clipboardData || window.clipboardData).getData('text/plain')); });
    const jump = e => { const r = st.fore.getBoundingClientRect(); sc.scrollTop = (e.clientY - r.top) / r.height * sc.scrollHeight - sc.clientHeight / 2; };
    st.fore.addEventListener('mousedown', e => { jump(e); const mv = ev => jump(ev), up = () => { removeEventListener('mousemove', mv); removeEventListener('mouseup', up); }; addEventListener('mousemove', mv); addEventListener('mouseup', up); });
    st.ro = new ResizeObserver(() => { if (st) S.layout(); });
    st.ro.observe(st.host);
  }

  S.keys = function (e, typing) {
    if (!st) return false;
    const inText = st.col.contains(document.activeElement) || document.activeElement === st.col;
    if (inText) {
      if (e.key === '@') { summonAtCaret(); return true; }
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { commit(); return true; }
      if (e.key === 'Escape') { st.col.blur(); PP.trim(false); return true; }
      return false;
    }
    if (PP.Summon.keys(e, typing)) return true;
    if (typing || e.ctrlKey || e.metaKey || e.altKey) return false;
    if (e.key === '[' || e.key === ']') {
      const cs = st.ms.chapters, i = cs.findIndex(c => c.id === st.ch.id), n = cs[(i + (e.key === ']' ? 1 : cs.length - 1)) % cs.length];
      PP.go('#studio/' + n.id); return true;
    }
    if (e.key === 'Enter' || e.key === 'i') { // into the text, at the end of the first paragraph on screen
      const sr = st.scroller.getBoundingClientRect();
      const p = [...st.col.querySelectorAll('p')].find(x => x.getBoundingClientRect().bottom > sr.top + 60) || st.col.querySelector('p');
      const r = document.createRange(); r.selectNodeContents(p); r.collapse(false);
      st.col.focus({ preventScroll: true }); getSelection().removeAllRanges(); getSelection().addRange(r); return true;
    }
    if (e.key === ' ' && !e.shiftKey) { st.scroller.scrollBy({ top: st.scroller.clientHeight * 0.8, behavior: 'smooth' }); return true; }
    if (e.key === 'j' || e.key === 'ArrowDown') { st.scroller.scrollBy({ top: 96 }); return true; }
    if (e.key === 'k' || e.key === 'ArrowUp') { st.scroller.scrollBy({ top: -96 }); return true; }
    return false;
  };
  S.state = () => st;
})();
