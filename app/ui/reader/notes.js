// Marking and annotating in the fewest moves. Your words go into the right margin where they will stand; there is
// no box to fill in and nothing to save. The words of the book are never touched.
import { h } from './set.js';
import { SHY } from './hyphenate.js';
import { makeKeep } from './keep.js';
import { rangeOf, blockAt, offsetAt, selected, sentenceAt } from './offsets.js';

const EDIT = '[contenteditable], input, textarea, select';

// o: { host, flow(), ctx, say(text, act) }
export function makeNotes(o) {
  const { host, ctx } = o, flow = () => o.flow(), P = () => flow().active;
  const fresh = () => 'draft-' + Date.now().toString(36) + (++drafts).toString(36);   // never one that a kept note has already
  let dragging = false, dead = false, drafts = 0; const off = [], safe = makeKeep(ctx), unsent = new Map();   // unsent: notes with letters that are not on their way yet
  const on = (el, type, fn, opt) => { el.addEventListener(type, fn, opt); off.push(() => el.removeEventListener(type, fn, opt)); };

  // ---- one note in the margin ----
  function item(page, m) {
    const find = () => page.col.querySelector(`mark[data-a~="${CSS.escape(m.id)}"]`);
    const words = h('div', { class: 'nt', contenteditable: 'plaintext-only', role: 'textbox', 'aria-multiline': 'true', 'aria-label': 'Your note', spellcheck: 'true' }, m.note);
    const el = h('div', { class: 'note mk-you k-note', 'data-a': m.id }, words, h('div', { class: 'note-acts' }, h('button', { type: 'button', onclick: () => remove(page, m) }, 'Remove')));
    const it = { el, find, anchor: find(), last: () => [...page.col.querySelectorAll(`mark[data-a~="${CSS.escape(m.id)}"]`)].at(-1), block: m.block, kind: 'yours', id: m.id };
    const lit = (yes) => page.col.querySelectorAll(`mark[data-a~="${CSS.escape(m.id)}"]`).forEach((x) => x.classList.toggle('lit', yes));
    el.addEventListener('pointerenter', () => lit(true)); el.addEventListener('pointerleave', () => lit(false));
    let timer = 0;
    const now = () => words.innerText.replace(/\n$/, ''), keep = (done) => { clearTimeout(timer); unsent.delete(m); return save(page, m, now(), done); };
    words.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(keep, 700); unsent.set(m, keep); if (now().trim()) safe.put(m.id, { ...text(m), textId: page.id, note: now() }); else safe.drop(m.id); flow().settle(page); });
    words.addEventListener('focus', () => { it.open = true; lit(true); flow().settle(page); });
    words.addEventListener('blur', async () => { it.open = false; lit(false); await keep(true); if (!dead) flow().settle(page); });
    words.addEventListener('keydown', (e) => { if (e.key === 'Escape' || (e.key === 'Enter' && (e.ctrlKey || e.metaKey))) { e.preventDefault(); e.stopPropagation(); words.blur(); page.col.focus({ preventScroll: true }); } });
    m._words = words; return it;
  }
  function items(page) { for (const m of page.chapter.marks || []) if (m.note) flow().add(page, 'right', item(page, m)); }

  // Writes follow each other, one note at a time. What could not be written stays on the page and says so.
  function save(page, m, text, done) {
    m.chain = safe.during((m.chain || Promise.resolve()).then(async () => {
      const was = m.id; if (m.gone) return; if (text === m.note && text && !m.draft) return kept(page, m, was, text);
      try {
        if (!text.trim()) {                          // emptied: the mark stays, the note goes, once you have left it
          if (!done) return; if (m.draft) return discard(page, m);
          if (m.note) { await ctx.api('PATCH', url(m), { note: '', kind: 'mark' }); m.note = ''; memory(m, { note: '', kind: 'mark' }); }
          return drop(page, m);
        }
        if (m.draft) await create(page, m, text); else { await ctx.api('PATCH', url(m), { note: text, kind: 'note' }); memory(m, { note: text, kind: 'note' }); }
        m.note = text; m._words?.removeAttribute('data-unsaved'); kept(page, m, was, text);
      } catch (e) { m._words?.setAttribute('data-unsaved', ''); o.say('Your note could not be saved. It is still here.', { word: 'Try again', fn: () => save(page, m, m._words.innerText.replace(/\n$/, ''), true) }); }
    }));
    return m.chain;
  }
  // The archive has them. What was typed meanwhile is still only here.
  function kept(page, m, was, saved) { const now = m._words?.innerText.replace(/\n$/, ''); safe.drop(was); if (now?.trim() && now !== saved) safe.put(m.id, { ...text(m), textId: page.id, note: now }); }
  const url = (m) => '/api/annotations/' + encodeURIComponent(m.id);
  const text = (m) => ({ textId: m.block.slice(0, m.block.lastIndexOf(':')) || P()?.id, block: m.block, start: m.start, end: m.end, quote: m.quote });
  async function create(page, m, note) {
    const { annotation } = await ctx.api('POST', '/api/annotations', { ...text(m), textId: page.id, kind: note ? 'note' : 'mark', ...(note ? { note } : {}), key: safe.name(m.id) });
    // It was there already: sent before, and only the answer was lost. It has the words of that time.
    if ((annotation.note || '') !== (note || '')) { await ctx.api('PATCH', '/api/annotations/' + encodeURIComponent(annotation.id), { note, kind: 'note' }); annotation.note = note; annotation.kind = 'note'; }
    rename(page, m, annotation.id); m.draft = false; m.note = note || ''; m.date = annotation.date;
    ctx.remember?.('add', annotation);
  }
  function memory(m, patch) { ctx.remember?.('change', { id: m.id, ...patch }); }
  function rename(page, m, id) {
    const was = m.id; m.id = id;
    page.col.querySelectorAll(`mark[data-a~="${CSS.escape(was)}"]`).forEach((x) => { x.dataset.a = x.dataset.a.split(' ').map((y) => y === was ? id : y).join(' '); });
    for (const it of page.items.right) if (it.id === was) { it.id = id; it.el.dataset.a = id; }
  }
  const drop = (page, m) => { safe.drop(m.id); unsent.delete(m); m._words = null; const it = page.items.right.find((x) => x.id === m.id); if (it) flow().drop(page, it.el); flow().replaceBlock(page, m.block); flow().settle(page); };
  function discard(page, m) { m.gone = true; if (held === m) hide(); page.chapter.marks = page.chapter.marks.filter((x) => x !== m); drop(page, m); }

  // What another window or an agent did to the marks on this page: only what differs is set again. A note with words
  // of yours that the archive does not have stays as it is; when the note itself is gone there, it is a new one of yours.
  function follow(page, there) {
    const here = page.chapter.marks ||= [], byId = new Map(there.map((m) => [m.id, m])); let moved = false;
    const yours = (m) => m.draft || unsent.has(m) || !!m._words && (m._words === document.activeElement || m._words.innerText.replace(/\n$/, '') !== m.note);
    const spot = (m) => m.block + ' ' + m.start + ' ' + m.end;
    for (const m of [...here]) {
      const n = byId.get(m.id); if (n && n.note === m.note && spot(n) === spot(m)) continue;
      if (yours(m)) {
        if (m.draft || (n && spot(n) === spot(m))) continue;
        safe.drop(m.id); rename(page, m, fresh()); m.draft = true; safe.put(m.id, { ...text(m), textId: page.id, note: m._words.innerText.replace(/\n$/, '') }); continue;   // the next note made anywhere may be given its old id
      }
      moved = true; const it = page.items.right.find((x) => x.id === m.id), was = m.block;
      if (!n) { discard(page, m); continue; }
      Object.assign(m, { block: n.block, start: n.start, end: n.end, quote: n.quote, kind: n.kind, note: n.note });
      flow().replaceBlock(page, was); if (m.block !== was) flow().replaceBlock(page, m.block);
      if (it && (!m.note || m.block !== was)) { flow().drop(page, it.el); m._words = null; } else if (it) { m._words.textContent = m.note; it.anchor = it.find(); }
      if (m.note && !page.items.right.some((x) => x.id === m.id)) flow().add(page, 'right', item(page, m));
    }
    for (const n of there) {
      if (here.some((m) => m.id === n.id || (m.draft && spot(m) === spot(n)))) continue;   // a draft at the same words is this one, on its way back
      moved = true; add(page, n); if (n.note) flow().add(page, 'right', item(page, n));
    }
    if (moved) flow().settle(page);
  }

  async function remove(page, m) {
    const kept = { ...text(m), textId: page.id }, note = m.note; m.gone = true; discard(page, m); page.col.focus({ preventScroll: true });
    try { await (m.chain || null); if (m.draft) return; await ctx.api('DELETE', url(m)); ctx.remember?.('remove', { id: m.id }); } catch (e) { m.gone = false; page.chapter.marks.push(m); flow().replaceBlock(page, m.block); if (note) flow().add(page, 'right', item(page, m)); flow().settle(page); o.say('It could not be removed.'); return; }
    o.say('Removed.', { word: 'Undo', fn: async function again() { const back = { id: fresh(), draft: true, note: '', block: kept.block, start: kept.start, end: kept.end, quote: kept.quote }; add(page, back); try { await create(page, back, note); } catch { discard(page, back); o.say('It could not be brought back.', { word: 'Try again', fn: again }); return; } if (note) flow().add(page, 'right', item(page, back)); flow().settle(page); } });
  }

  // ---- making them ----
  function add(page, m) { (page.chapter.marks ||= []).push(m); flow().replaceBlock(page, m.block); return m; }
  const make = (page, part) => add(page, { id: fresh(), draft: true, note: '', block: part.block, start: part.start, end: part.end, quote: part.quote });
  const pageOf = (el) => { const id = el.closest('.book')?.dataset.text; const p = P(); return p && p.id === id ? p : flow().pageOf?.(id) || p; };
  const same = (page, part) => (page.chapter.marks || []).find((m) => m.block === part.block && m.start <= part.start && m.end >= part.end);

  async function mark(sel = current()) {
    if (!sel) return; getSelection().removeAllRanges(); hide();
    const made = [];
    for (const part of sel.parts) { const page = pageOf(part.el); if (same(page, part)) continue; const m = make(page, part); made.push([page, m]); flow().settle(page); }
    try { for (const [page, m] of made) await create(page, m, ''); } catch (e) { made.forEach(([page, m]) => m.draft && discard(page, m)); o.say('The mark could not be saved.'); }
  }
  function note(sel = current()) {
    if (!sel) return; const part = sel.parts[0], page = pageOf(part.el); getSelection().removeAllRanges(); hide();
    const old = (page.chapter.marks || []).find((m) => m.block === part.block && m.start === part.start && m.end === part.end);
    begin(page, old || make(page, part));
  }
  function begin(page, m) {
    let it = page.items.right.find((x) => x.id === m.id);
    if (!it) { it = item(page, m); flow().add(page, 'right', it); }
    it.open = true; flow().settle(page); m._words.focus({ preventScroll: true });
    const r = document.createRange(); r.selectNodeContents(m._words); r.collapse(false); const s = getSelection(); s.removeAllRanges(); s.addRange(r);
  }
  function ask(sel = current()) { if (sel) { hide(); ctx.ask?.(sel); } }
  async function copy(sel = current()) { if (!sel) return; await navigator.clipboard.writeText(sourced(said(sel))); hide(); o.say('Copied.'); }
  const said = (sel) => sel.other ? getSelection().toString().replaceAll(SHY, '') : sel.quote;   // with a table in it: as the browser gives it
  const sourced = (q) => ctx.source && ctx.store?.get('copy.source', false) ? `${q}\n${ctx.source(P()?.id)}` : q;

  function quote(sel = current()) { if (!sel || sel.other) return; hide(); getSelection().removeAllRanges(); ctx.quote({ text: sel.quote, textId: P().id, block: sel.parts[0].block }); }

  // ---- the four words over a selection, and over a mark ----
  const bar = h('div', { class: 'selbar', role: 'toolbar', 'aria-label': 'The selected words', hidden: true }); host.append(bar);
  let held = null;                                    // the mark the bar is about, when it is not about a selection
  const word = (name, key, fn) => h('button', { type: 'button', title: key ? `${name} (${key})` : null, onpointerdown: (e) => e.preventDefault(), onclick: fn }, name);
  const third = (sel) => ctx.quote ? word('Quote', 'Q', () => quote(sel?.())) : word('Ask', 'A', () => ask(sel?.()));   // beside a manuscript, words are quoted into it
  function show(rect, words) {
    bar.replaceChildren(...words); bar.hidden = false;
    const r = host.getBoundingClientRect(), w = bar.offsetWidth, x = Math.max(8 + w / 2, Math.min(r.width - w / 2 - 8, rect.left - r.left + rect.width / 2)), above = rect.top - r.top - bar.offsetHeight - 8;
    bar.style.left = x + 'px'; bar.style.top = (above > 4 ? above : rect.bottom - r.top + 8) + 'px';
  }
  function hide() { bar.hidden = true; held = null; }
  function current() { const p = P(); if (!p) return null; return selected(o.scroller); }
  function over() {
    if (dead || dragging) return;
    const s = getSelection(), n = s.anchorNode && (s.anchorNode.nodeType === 1 ? s.anchorNode : s.anchorNode.parentElement);
    if (!s.rangeCount || s.isCollapsed || n?.closest(EDIT) || !n?.closest('.column')) { if (!held) hide(); return; }
    const sel = current(); if (!sel) return hide();
    held = null; const part = sel.parts[0], page = pageOf(part.el), old = sel.parts.length === 1 && same(page, part);
    const first = rangeOf(part.el, part.start, part.end).getClientRects()[0]; show(first || sel.range.getBoundingClientRect(), [
      old ? word('Unmark', 'M', () => remove(page, old)) : word('Mark', 'M', () => mark()), word('Note', 'N', () => note()), third(), word('Copy', null, () => copy())]);
  }
  on(host, 'pointerdown', (e) => { if (!bar.contains(e.target)) { hide(); dragging = !!e.target.closest?.('.column'); } });
  on(window, 'pointerup', () => { if (dragging) { dragging = false; setTimeout(over); } });
  on(document, 'selectionchange', () => { if (!dragging) over(); });

  // Pressing a mark: its note, or what can be done with it.
  on(host, 'click', (e) => {
    const s = getSelection(); if (s && !s.isCollapsed) return;
    const el = e.target.closest?.('mark.hl[data-a]'); if (!el || e.target.closest('.fnref')) return;
    const page = pageOf(el), ids = el.dataset.a.split(' '), ms = page.chapter.marks.filter((m) => ids.includes(m.id)), noted = ms.find((m) => m.note);
    if (noted) { const it = page.items.right.find((x) => x.id === noted.id); if (it) { it.open = true; flow().settle(page); it.el.classList.remove('flash'); void it.el.offsetWidth; it.el.classList.add('flash'); } return; }
    const m = ms[0]; if (!m) return; held = m;
    const sel = () => { const b = page.blocks.get(m.block).el; return { parts: [{ block: m.block, el: b, start: m.start, end: m.end, quote: m.quote || b._text.slice(m.start, m.end) }], range: rangeOf(b, m.start, m.end), quote: b._text.slice(m.start, m.end) }; };
    show(el.getClientRects()[0], [word('Note', 'N', () => { hide(); begin(page, m); }), third(sel), word('Copy', null, () => copy(sel())), word('Remove', null, () => { hide(); remove(page, m); })]);
  });

  // ---- the empty margin: right begins a note on that line's sentence, left asks about it ----
  function at(e) {
    const margin = e.target.classList?.contains('margin') ? e.target : null; if (!margin) return null;
    const page = pageOf(margin); if (!page) return null;
    const c = page.col.getBoundingClientRect(), right = margin.classList.contains('right'), g = flow().geo;
    const x = right ? c.right - 6 : c.left + 6, left = right && g.spread ? c.left + g.measure + g.fold : c.left;
    let p = document.caretPositionFromPoint(right ? Math.min(x, left + g.measure - 6) : x, e.clientY); let b = p && blockAt(p.offsetNode);
    if (!b) { p = document.caretPositionFromPoint(left + g.measure / 3, e.clientY); b = p && blockAt(p.offsetNode); }
    if (!b || !b._text || !page.col.contains(b)) return null;
    const s = sentenceAt(b._text, Math.min(offsetAt(b, p.offsetNode, p.offset), b._text.length - 1)); if (s.end <= s.start) return null;
    return { page, right, part: { block: b.dataset.block, el: b, ...s, quote: b._text.slice(s.start, s.end) } };
  }
  const glow = typeof Highlight === 'function' ? new Highlight() : null; if (glow) CSS.highlights.set('page-line', glow);
  let last = '';
  on(host, 'pointermove', (e) => { if (!glow || e.buttons) return; const hit = at(e), key = hit ? hit.part.block + hit.part.start : ''; if (key === last) return; last = key; glow.clear(); if (hit) glow.add(rangeOf(hit.part.el, hit.part.start, hit.part.end)); }, { passive: true });
  on(host, 'click', (e) => {
    const s = getSelection(); if (s && !s.isCollapsed) return;
    const hit = at(e); if (!hit) return; glow?.clear(); last = '';
    const sel = { parts: [hit.part], range: rangeOf(hit.part.el, hit.part.start, hit.part.end), quote: hit.part.quote };
    if (hit.right) note(sel); else if (ctx.quote) quote(sel); else ask(sel);
  });

  // What is copied is the book's text: no soft hyphens, no paragraph numbers.
  on(host, 'copy', (e) => { if (e.target.closest?.(EDIT)) return; const sel = current(); if (!sel) return; e.preventDefault(); e.clipboardData.setData('text/plain', sourced(said(sel))); });

  return { items, follow, mark, note, ask, quote, copy, hide, current, open: (page, id) => { const m = page.chapter.marks?.find((x) => x.id === id); if (m?.note) begin(page, m); },
    get held() { return held; }, get showing() { return !bar.hidden; },
    // What was left behind by a closed window goes into the archive, and stands on its page.
    async recover() {
      const { done, refused } = await safe.recover(); if (refused && !dead) o.say(refused > 1 ? `${refused} of your notes are not in the archive yet.` : 'A note of yours is not in the archive yet.', { word: 'Try again', fn: () => this.recover() });
      for (const a of done) {
        const page = !dead && flow().pageOf?.(a.textId); if (!page) continue; const m = (page.chapter.marks || []).find((x) => x.id === a.id);
        if (!m) { const n = add(page, { id: a.id, block: a.target, start: a.start, end: a.end, quote: a.quote, kind: a.kind, note: a.note, date: a.date }); flow().add(page, 'right', item(page, n)); }
        else if (m._words !== document.activeElement) { m.note = a.note; if (m._words) m._words.textContent = a.note; else flow().add(page, 'right', item(page, m)); }
        flow().settle(page);
      }
    },
    destroy() { for (const keep of [...unsent.values()]) keep(true); dead = true; off.forEach((f) => f()); if (glow) CSS.highlights.delete('page-line'); bar.remove(); } };
}
