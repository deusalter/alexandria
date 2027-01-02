// Marking and annotating in the fewest moves. Your words go into the right margin where they will stand; there is
// no box to fill in and nothing to save. The words of the book are never touched.
import { marksByBlock, passage, ranges, samePassage, span } from './annotation-ranges.js';
import { dropSkip, h } from './set.js';
import { asWritten } from './hyphenate.js';
import { makeKeep } from './keep.js';
import { bring } from './margin.js';
import { noteLeaf } from './note-leaf.js';
import { headSpace } from '../js/head-space.js';
import { keyLabel } from '../js/commands.js';
import { calm, registerOverlay } from '../js/overlay.js';
import { rangeOf, blockAt, offsetAt, selected, sentenceAt, nearWord, wholeWords } from './offsets.js';

const EDIT = '[contenteditable], input, textarea, select', AGAIN = [3000, 8000, 20000, 60000];
// What the archive said when it refused, in front of what became of the words.
const why = (e, then) => { const said = String(e?.message || '').replace(/\s*Your changes were not saved.*$/s, ''); return said && !/^Request failed/.test(said) ? said + ' ' + then : then; };
const FROM = { kindle: 'Kindle', kobo: 'Kobo', readwise: 'Readwise' };   // where a mark was made that was not made here

// o: { host, flow(), ctx, say(text, act), hush() }. While `trouble` is not null there are words the archive does not have, and hush() shows it again.
export function makeNotes(o) {
  const { host, ctx } = o, flow = () => o.flow(), P = () => flow().active;
  const leaf = noteLeaf(flow);
  const fresh = () => 'draft-' + Date.now().toString(36) + (++drafts).toString(36);   // never one that a kept note has already
  let dragging = false, dead = false, suspended = false, drafts = 0; const off = [], safe = makeKeep(ctx), unsent = new Map(), removed = [], failed = new Map(), leaving = new Set();   // unsent: notes with letters that are not on their way yet
  const on = (el, type, fn, opt) => { el.addEventListener(type, fn, opt); off.push(() => el.removeEventListener(type, fn, opt)); };

  const cameFrom = (m) => { const at = FROM[ctx.A?.get(m.id)?.source]; return at ? h('span', { class: 'came-from' }, 'From ' + at) : null; };

  // ---- what the archive would not take: it is said until it has them, and tried again by itself ----
  let behind = 0, again = 0, tries = 0;   // behind: words that another window left, which could not be sent either
  // A chapter you have left takes its notes with it. From then on their words are sent from where they are kept, the latest
  // of them, and never again from what stood on the page that is gone.
  const live = (page) => flow()?.pageOf?.(page.id) === page;
  function sweep() { for (const [m, f] of failed) if (!live(f.page)) { failed.delete(m); behind++; } }
  function left() { if (dead || !failed.size) return; const n = failed.size; sweep(); if (failed.size !== n) o.hush(true); }
  function refused(page, m, e, more) { if (suspended) { ctx.unsaved?.(); return; } failed.set(m, { page, e, more }); sweep(); later(); }
  function later() { if (dead || suspended) return; clearTimeout(again); again = setTimeout(retry, AGAIN[Math.min(tries++, AGAIN.length - 1)]); o.hush(true); }
  function taken(m) { const had = failed.delete(m); sweep(); if (had || behind) rest(); }
  function rest() { if (failed.size || dead || suspended) return; if (behind) { recover(); return; } clearTimeout(again); again = 0; tries = 0; o.hush(true); }
  function retry() { clearTimeout(again); again = 0; if (dead || suspended) return; sweep(); for (const f of [...failed.values()]) f.more(); if (behind) recover(); }
  const trouble = () => { const n = failed.size, e = [...failed.values()].at(-1)?.e; return n ? why(e, n > 1 ? n + ' of your notes could not be saved. They are still here.' : 'Your note could not be saved. It is still here.') : behind > 1 ? behind + ' of your notes are not in the archive yet.' : behind ? 'A note of yours is not in the archive yet.' : null; };
  on(window, 'online', () => { if (!suspended && (failed.size || behind)) retry(); });

  // ---- one note in the margin ----
  function item(page, m) {
    const find = () => page.col.querySelector(`mark[data-a~="${CSS.escape(m.id)}"]`), marks = () => page.col.querySelectorAll(`mark[data-a~="${CSS.escape(m.id)}"]`);
    const own = () => page.blocks.get(m.block)?.el;
    const sign = () => own()?.querySelector(`.mark-sign[data-sign~="${CSS.escape(m.id)}"]`);
    const lastMark = () => { const all = own()?.querySelectorAll(`mark[data-a~="${CSS.escape(m.id)}"]`); return all?.length ? all[all.length - 1] : [...marks()].at(-1); };
    const words = h('div', { class: 'nt', contenteditable: 'plaintext-only', dir: 'auto', role: 'textbox', 'aria-multiline': 'true', 'aria-label': 'Your note', 'aria-description': m.quote ? 'on “' + (m.quote.length > 60 ? m.quote.slice(0, 60).replace(/\s+\S*$/, '') + '…' : m.quote) + '”' : null, 'data-placeholder': 'Your note', spellcheck: 'true' }, m.note);
    const syncEmpty = () => words.toggleAttribute('data-empty', !words.textContent.replace(/\u200B/g, '').length);
    syncEmpty();
    const el = h('div', { class: 'note mk-you k-note', 'data-a': m.id }, words, h('div', { class: 'note-acts' }, cameFrom(m), h('button', { type: 'button', onclick: (e) => remove(page, m, { quiet: e?.detail !== 0 }) }, 'Remove')));
    const noteBounds = () => {
      const s = o.scroller.getBoundingClientRect();
      const foot = host.querySelector('.read-foot');
      const fr = foot && !foot.hidden && !document.body.classList.contains('book-away') ? foot.getBoundingClientRect() : null;
      return {
        minTop: Math.max(s.top, headSpace().top) + 12,
        maxBot: Math.min(s.bottom, fr && fr.height > 0 ? fr.top : s.bottom) - 16,
      };
    };
    const syncCap = () => {
      if (!it.open || flow().type.turned || el.classList.contains('under') || it.leaf) {
        el.classList.remove('is-open');
        if (el.style.getPropertyValue('--note-max')) el.style.removeProperty('--note-max');
        return;
      }
      const { minTop, maxBot } = noteBounds();
      const z = el.currentCSSZoom || 1;
      const avail = Math.max(120, Math.floor((maxBot - minTop - 2) / z));
      el.classList.add('is-open');
      const val = avail + 'px';
      if (el.style.getPropertyValue('--note-max') !== val) el.style.setProperty('--note-max', val);
    };
    const noteRise = (top) => {
      if (!it.open || flow().type.turned || el.classList.contains('under') || it.leaf) return top;
      syncCap();
      const { minTop, maxBot } = noteBounds();
      const hNow = Math.max(el.getBoundingClientRect().height || 0, 56);
      // While editing or clicking inside a note spanning into view above minTop,
      // keep it where it currently stands so typing never teleports the caret or jumps the page.
      if (document.activeElement === words && hNow >= maxBot - minTop - 16) {
        const er = el.getBoundingClientRect();
        if (er.top < minTop && er.bottom > minTop + 40) return er.top;
      }
      if (top + hNow <= maxBot && top >= minTop) return top;
      return Math.max(minTop, Math.min(top, Math.max(minTop, maxBot - hNow)));
    };
    const it = { el, find, marks, anchor: find() || own() || page.blocks.get(m.block)?.el || null, last: () => sign() || lastMark(), block: m.block, kind: 'yours', id: m.id };
    const setOpen = (yes) => {
      it.open = yes;
      it.rise = yes ? noteRise : undefined;
      it.riseMax = yes ? () => noteBounds().maxBot : undefined;
      it.riseMin = yes ? () => noteBounds().minTop : undefined;
      syncCap();
      if (!yes) words.scrollTop = 0;
    };
    it._setOpen = setOpen;
    const lit = (yes) => marks().forEach((x) => x.classList.toggle('lit', yes));
    // Escape leaves you on the sentence the note is written at. A note left empty goes, so then the paragraph keeps the keys.
    it.back = (quiet) => {
      const mark = find();
      if (!mark || !now().trim() || (flow().type.turned && !page.seen(mark))) return false;
      page.land(m.block, { quiet, on: mark });
      return true;
    };
    el.addEventListener('pointerenter', () => lit(true)); el.addEventListener('pointerleave', () => lit(false));
    let timer = 0, pointerFocus = false, afterPointer = null;
    const cancelPointer = () => {
      if (!afterPointer) return;
      window.removeEventListener('pointerup', afterPointer);
      window.removeEventListener('pointercancel', cancelPointer);
      afterPointer = null;
    };
    const now = () => words.innerText.replace(/\n$/, ''), keep = (done, opts) => { clearTimeout(timer); unsent.delete(m); return save(page, m, now(), done, opts); };
    words.addEventListener('beforeinput', (e) => { if ((e.inputType === 'historyUndo' || e.inputType === 'historyRedo') && (!it.open || document.activeElement !== words)) e.preventDefault(); });
    words.addEventListener('input', () => {
      syncEmpty();
      clearTimeout(timer);
      if (!m.conflict) { timer = setTimeout(keep, 700); unsent.set(m, keep); }
      const baseRev = m.baseRev || m.rev;
      if (now().trim() || m.conflict) m._keepKey = safe.put(m.id, { ...text(m), textId: page.id, note: now(), ...(baseRev ? { rev: baseRev } : {}), ...(m.conflict ? { conflict: true } : {}) }, m._keepKey);
      else { safe.drop(m.id, m._keepKey, spotOf(page, m)); m._keepKey = null; }
      if (Math.abs(el.getBoundingClientRect().height - it._h) > .5) { flow().settle(page); if (el.parentElement?.classList.contains('brim')) bring(el, { caret: true }); else if (!it.leaf) toSight(page, el, { caret: true }); }   // it has a line more, or fewer: the others make room
    });
    words.addEventListener('pointerdown', () => { pointerFocus = true; it._fromMouse = true; });
    words.addEventListener('focus', () => {
      const byPointer = pointerFocus;
      if (pointerFocus) { pointerFocus = false; it._fromMouse = true; }
      else if (!it._opening) it._fromMouse = false;
      it._opening = false;
      setOpen(true); lit(true); flow().settle(page);
      cancelPointer();
      if (byPointer) {
        afterPointer = () => {
          cancelPointer();
          requestAnimationFrame(() => { if (!dead && document.activeElement === words) bring(el, { caret: true, onlyIfOut: true }); });
        };
        window.addEventListener('pointerup', afterPointer, { once: true });
        window.addEventListener('pointercancel', cancelPointer, { once: true });
      } else {
        if (el.parentElement?.classList.contains('brim')) bring(el, { caret: true });
      }
    });
    words.addEventListener('blur', async (e) => { cancelPointer(); if (!e.relatedTarget || !el.contains(e.relatedTarget)) setOpen(false); lit(false); if (!m.conflict) await keep(true); if (!dead) flow().settle(page); });
    el.addEventListener('focusout', (e) => { if (!m.conflict && (!e.relatedTarget || !el.contains(e.relatedTarget)) && it.open && flow().geo.fullBook && flow().geo.narrow) { setOpen(false); flow().settle(page); } });
    words.addEventListener('keydown', (e) => { if (e.key === 'Escape' || (e.key === 'Enter' && (e.ctrlKey || e.metaKey))) { e.preventDefault(); e.stopPropagation(); if (it.leaf) { it.leaf.close(); return; } const quiet = !!it._fromMouse; it._fromMouse = false; setOpen(false); words.blur(); if (!it.back(quiet)) page.land(m.block, { quiet }); } });
    m._words = words; m._syncEmpty = syncEmpty; return it;
  }
  function items(page) {
    if (failed.size) { sweep(); setTimeout(left); }
    if (behind) for (const w of safe.drafts(page.id)) putBack(page, w);
    for (const m of page.chapter.marks || []) stand(page, m);
  }
  // A new note the archive has refused, put back at its words. Gives it back, unless it stands there.
  function putBack(page, w) { return (page.chapter.marks || []).some((m) => samePassage(m, w)) ? null : add(page, { id: w.id, draft: true, note: '', ...passage(w) }); }
  function stand(page, m) {
      const held = safe.find(m.id, m.rev, spotOf(page, m));
      if (!m.note && !held) return;
      if (isEmptied(page, m)) { m.note = ''; return; }   // you emptied it: only the archive does not know yet
      flow().add(page, 'right', item(page, m));
      if (!held) return;
      const { key, entry: w } = held;
      if (w.note === (m.note || '')) { safe.drop(m.id, key, spotOf(page, m)); return; }
      m._keepKey = key;
      m.baseRev = w.rev || m.rev || null;
      m._words.textContent = w.note; m._syncEmpty?.(); if (behind) m._words.setAttribute('data-unsaved', '');
      if (w.conflict || (w.rev && m.rev && w.rev !== m.rev)) {
        showConflict(page, m, { note: m.note, kind: m.kind, rev: m.rev }, { mine: w.note, quiet: page !== P() });
      }
  }

  // Writes follow each other, one note at a time. What could not be written stays on the page and says so.
  function save(page, m, text, done, opts = {}) {
    if (m.conflict) return m.chain || Promise.resolve();
    const ka = opts.keepalive && text.length < 50000 ? { keepalive: true } : undefined;
    const step = async () => {
      const was = m.id; if (m.gone || m.conflict) return; if (text === m.note && text && !m.draft) return kept(page, m, was, text);
      const rev = m.rev ? { rev: m.rev } : {}, begun = m.draft;
      // Gone elsewhere while this was on its way (follow): the answer is about that note, and your words are a new one, still to be saved.
      const other = () => { if (begun || m.id === was || m.gone) return false; save(page, m, m._words ? m._words.innerText.replace(/\n$/, '') : text, true); return true; };
      try {
        if (!text.trim()) {                          // emptied: the mark stays, the note goes, once you have left it
          if (!done) return; if (m.draft) { await unsend(page, m); return discard(page, m); }
          if (m.note || isEmptied(page, m)) { const { annotation } = await safe.fly(ctx.api('PATCH', url(m), { note: '', kind: 'mark', ...rev }, ka)); if (other()) return; m.note = ''; m.rev = annotation.rev; memory(m, { note: '', kind: 'mark', rev: annotation.rev }); }
          return drop(page, m);
        }
        if (m.draft) await create(page, m, text, ka); else { const { annotation } = await safe.fly(ctx.api('PATCH', url(m), { note: text, kind: 'note', ...rev }, ka)); if (other()) return; m.rev = annotation.rev; memory(m, { note: text, kind: 'note', rev: annotation.rev }); }
        m.note = text; m.baseRev = null; m._words?.removeAttribute('data-unsaved'); clearConflict(m); kept(page, m, was, text);
      } catch (e) {
        if (other()) return;
        const cur = e.status === 409 && e.data?.annotation;
        if (cur && cur.rev !== rev.rev && await safe.own(cur)) { Object.assign(m, { rev: cur.rev, note: cur.note || '', baseRev: null }); save(page, m, m._words ? m._words.innerText.replace(/\n$/, '') : text, done); return; }   // sent from here a moment ago: these are the later words of the same note
        if (cur) { showConflict(page, m, cur); return; }
        if (m.gone) return;   // Remove waits for this, and says itself how it went
        if (!text.trim()) emptied(page, m);
        m._words?.setAttribute('data-unsaved', ''); refused(page, m, e, () => m._words && save(page, m, m._words.innerText.replace(/\n$/, ''), document.activeElement !== m._words));
      }
    };
    const job = m.chain ? m.chain.then(step) : step();
    m.chain = safe.during(job);
    const cur = m.chain;
    cur.finally(() => { if (m.chain === cur) m.chain = null; });
    return cur;
  }
  const isEmptied = (page, m) => { const w = safe.find(m.id, null, spotOf(page, m))?.entry; return !!w && !w.note && !w.conflict; };
  const emptied = (page, m) => { m._keepKey = safe.put(m.id, { ...text(m), textId: page.id, note: '', ...(m.rev ? { rev: m.rev } : {}) }, m._keepKey); };   // that it is empty is kept too, until the archive knows
  const BOTH = 'This note changed elsewhere. Both versions are kept here.';
  function clearConflict(m) { m.conflict = false; m._words?.parentElement?.querySelector('.note-conflict')?.remove(); }
  // Changed elsewhere: keep the person's own words untouched and show the newer text beside them, never choosing for them.
  function showConflict(page, m, cur, opts = {}) {
    if (!m.conflict) m.baseRev = m.baseRev || m.rev || null;
    m.note = cur.note || ''; m.rev = cur.rev || null; memory(m, { note: m.note, kind: cur.kind, rev: m.rev });
    const hostEl = m._words?.parentElement; if (!hostEl) { m.conflict ||= !!m.gone; return; }   // Remove was pressed: it is told, and takes nothing
    clearConflict(m); m.conflict = true; taken(m); m._words.setAttribute('data-unsaved', '');
    const mineNow = opts.mine !== undefined ? opts.mine : (m._words.isConnected ? m._words.innerText.replace(/\n$/, '') : m._words.textContent);
    m._keepKey = safe.put(m.id, { ...text(m), textId: page.id, note: mineNow, ...(m.baseRev ? { rev: m.baseRev } : {}), conflict: true }, m._keepKey);
    // While Keep both is on its way the choice is made: the three words wait for it.
    const useNewer = () => { if (m.choosing) return; if (m.draft) return discard(page, m); m.baseRev = null; clearConflict(m); m._words.removeAttribute('data-unsaved'); safe.drop(m.id, m._keepKey, spotOf(page, m)); m._keepKey = null; if (m.note) { m._words.textContent = m.note; m._syncEmpty?.(); flow().settle(page); taken(m); } else drop(page, m); };
    const keepBoth = async () => {
      if (m.choosing) return;
      const mine = written(m);
      if (!mine.trim()) return useNewer();
      let chosen; m.choosing = new Promise((r) => { chosen = r; });   // whether both are kept
      const extra = { id: fresh(), draft: true, note: '', ...passage(m) };
      add(page, extra);
      try { await create(page, extra, mine); } catch (e) { m.choosing = null; chosen(false); discard(page, extra); o.say(why(e, 'Your note could not be saved. It is still here.')); return; }
      const late = written(m), typing = !!m._words && m._words === document.activeElement, more = !!late?.trim() && late !== mine;
      flow().add(page, 'right', item(page, extra));
      // Written while your copy was on its way: it goes on in the copy, and so do you.
      if (more) { extra._words.textContent = late; extra._syncEmpty?.(); extra._keepKey = safe.put(extra.id, { ...text(extra), textId: page.id, note: late, ...(extra.rev ? { rev: extra.rev } : {}) }); }
      // The keyboard goes first, also when nothing was added: a note that gives up its words, or goes, must not have it,
      // or what you write next goes into the newer words, and leaving it would save yours over them.
      if (typing) begin(page, extra);
      m.choosing = null; useNewer();
      if (more) save(page, extra, late, true);
      flow().settle(page);
      chosen(true);
    };
    const replaceMine = () => { if (m.choosing) return; m.baseRev = null; clearConflict(m); save(page, m, m._words.innerText.replace(/\n$/, ''), true); };
    hostEl.append(h('div', { class: 'note-conflict', role: 'region', 'aria-label': 'Changed elsewhere' },
      h('div', { class: 'nc-head' }, 'Changed elsewhere'),
      h('div', { class: 'nc-body' }, m.note || '(emptied)'),
      h('div', { class: 'nc-acts' },
        h('button', { type: 'button', onclick: keepBoth }, 'Keep both'),
        h('button', { type: 'button', onclick: replaceMine }, 'Keep mine'),
        h('button', { type: 'button', onclick: useNewer }, 'Use newer'))));
    if (!opts.quiet) o.say(BOTH);
    flow().settle(page);
  }
  // It changed there once more while both stand here: the choice is about the newest.
  function newer(page, m, cur) {
    m.note = cur.note || ''; m.rev = cur.rev || null; const body = m._words?.parentElement?.querySelector('.nc-body');
    if (body) body.textContent = m.note || '(emptied)'; flow().settle(page);
  }
  // The archive has them. What was typed meanwhile is still only here.
  function kept(page, m, was, saved) { taken(m); m._words?.removeAttribute('data-unsaved'); if (!live(page) && (safe.words(was, spotOf(page, m)) ?? saved) !== saved) return; safe.drop(was, m._keepKey, spotOf(page, m)); m._keepKey = null; if (m.gone) { safe.drop(m.id); return; } const now = m._words?.innerText.replace(/\n$/, ''); if (now?.trim() && now !== saved) m._keepKey = safe.put(m.id, { ...text(m), textId: page.id, note: now, ...(m.rev ? { rev: m.rev } : {}) }); }
  const url = (m) => '/api/annotations/' + encodeURIComponent(m.id);
  const spotOf = (page, m) => ({ ...text(m), textId: page.id });
  const text = (m) => ({ textId: m.block.slice(0, m.block.lastIndexOf(':')) || P()?.id, ...passage(m) });
  const post = (page, m, note, again, ka) => safe.fly(ctx.api('POST', '/api/annotations', { ...text(m), textId: page.id, kind: note ? 'note' : 'mark', ...(note ? { note } : {}), ...(m.motifs?.length ? { motifs: m.motifs } : {}), ...(m.links?.length ? { links: m.links } : {}), key: safe.name(m.id), ...(again ? { again } : {}) }, ka));
  async function create(page, m, note, ka) {
    const key = safe.name(m.id), again = safe.sends(m.id, note), was = m.sent;
    m.sent = note || ''; let { annotation } = await post(page, m, note, again, ka).catch((e) => { if (e.status) m.sent = was; throw e; });   // without an answer the archive may have it all the same
    // It was there already: sent before, and only the answer was lost. It has the words of that time.
    if ((annotation.note || '') !== (note || '')) {
      const patched = await safe.fly(ctx.api('PATCH', '/api/annotations/' + encodeURIComponent(annotation.id), { note, kind: note ? 'note' : 'mark', key, ...(annotation.rev ? { rev: annotation.rev } : {}) }, ka));
      annotation = patched.annotation || { ...annotation, note, kind: note ? 'note' : 'mark' };
    }
    rename(page, m, annotation.id); m.draft = false; m.note = note || ''; m.date = annotation.date; m.rev = annotation.rev || null;
    ctx.remember?.('add', annotation);
  }
  // You do not want it after all, and only the answer was lost: the same question tells what it is called there, and it goes.
  async function unsend(page, m) { if (m.sent == null) return; const { annotation: a } = await post(page, m, m.sent, true); await ctx.api('DELETE', '/api/annotations/' + encodeURIComponent(a.id) + (a.rev ? '?rev=' + encodeURIComponent(a.rev) : '')); m.sent = null; }
  function memory(m, patch) { if (m.gone && !leaving.has(m)) return; ctx.remember?.('change', { id: m.id, ...patch }); }
  function rename(page, m, id) {
    const was = m.id; m.id = id;
    page.col?.querySelectorAll(`mark[data-a~="${CSS.escape(was)}"]`).forEach((x) => { x.dataset.a = x.dataset.a.split(' ').map((y) => y === was ? id : y).join(' '); });
    page.col?.querySelectorAll(`.mark-sign[data-sign~="${CSS.escape(was)}"]`).forEach((x) => { x.dataset.sign = x.dataset.sign.split(' ').map((y) => y === was ? id : y).join(' '); });
    for (const it of page.items?.right || []) if (it.id === was) { it.id = id; it.el.dataset.a = id; }
  }
  const drop = (page, m) => { taken(m); safe.drop(m.id, m._keepKey, spotOf(page, m)); m._keepKey = null; unsent.delete(m); m._words = null; const it = page.items.right.find((x) => x.id === m.id); if (it) flow().drop(page, it.el); paint(page, m); flow().settle(page); };
  function discard(page, m) { m.gone = true; if (held === m) hide(); page.chapter.marks = page.chapter.marks.filter((x) => x !== m); drop(page, m); }

  const written = (m) => m._words ? m._words.innerText.replace(/\n$/, '') : '';
  // Whether it has words of yours that the archive does not have, or you are in it.
  const yours = (page, m) => m.draft || m.conflict || unsent.has(m) || isEmptied(page, m) || !!m._words && (m._words === document.activeElement || written(m) !== m.note);
  // What another window or an agent did to the marks on this page: only what differs is set again. A note with words of
  // yours that the archive does not have stays as it is, and keeps the revision it began from: so the archive can tell
  // that both changed, and both are shown. When the note itself is gone there, your words are a new one of yours.
  function follow(page, there) {
    const here = page.chapter.marks ||= [], byId = new Map(there.map((m) => [m.id, m])); let moved = false;
    for (const m of [...here]) {
      const n = byId.get(m.id), stays = n && samePassage(n, m); if (stays && n.note === m.note) { m.rev = n.rev || m.rev; continue; }
      if (m.draft && !unsent.has(m) && m._words !== document.activeElement && !safe.find(m.id, null, spotOf(page, m))) {
        const saved = there.find((x) => !here.some((k) => k.id === x.id) && samePassage(m, x) && (x.note || '') === written(m));
        if (saved) { rename(page, m, saved.id); Object.assign(m, { draft: false, note: saved.note || '', rev: saved.rev || null, baseRev: null, date: saved.date }); m._keepKey = null; m._words?.removeAttribute('data-unsaved'); continue; }
      }
      if (stays && !m.conflict && !unsent.has(m) && m._words && m._words !== document.activeElement && written(m) === n.note && !safe.find(m.id, n.rev, spotOf(page, m))) {
        Object.assign(m, { note: n.note, rev: n.rev || m.rev, baseRev: null }); m._keepKey = null; m._words.removeAttribute('data-unsaved'); continue;
      }
      if (yours(page, m)) {
        if (m.draft) continue;
        if (stays) { if (m.conflict) newer(page, m, n); continue; }
        const mine = written(m); clearConflict(m); if (!mine.trim()) { moved = true; discard(page, m); continue; }
        safe.drop(m.id, m._keepKey, spotOf(page, m)); rename(page, m, fresh()); Object.assign(m, { draft: true, rev: null, baseRev: null });   // the next note made anywhere may be given its old id
        m._keepKey = safe.put(m.id, { ...text(m), textId: page.id, note: mine }); if (m._words !== document.activeElement) save(page, m, mine, true); continue;
      }
      moved = true; const it = page.items.right.find((x) => x.id === m.id), was = passage(m);
      if (!n) { discard(page, m); continue; }
      Object.assign(m, { ...passage(n), further: n.further, kind: n.kind, note: n.note, rev: n.rev || null, baseRev: null });
      paint(page, was, m);
      if (it && (!m.note || m.block !== was.block)) { flow().drop(page, it.el); m._words = null; } else if (it) { m._words.textContent = m.note; m._syncEmpty?.(); it.anchor = it.find(); }
      if (m.note && !page.items.right.some((x) => x.id === m.id)) flow().add(page, 'right', item(page, m));
    }
    for (const n of there) {
      if (here.some((m) => m.id === n.id || (m.draft && samePassage(m, n))) || [...leaving].some((m) => m.id === n.id)) continue;   // a draft at the same words is this one, on its way back; one you have just removed is on its way out
      moved = true; add(page, n); if (n.note) flow().add(page, 'right', item(page, n));
    }
    if (moved) flow().settle(page);
  }

  async function restore(entry) {
    if (!entry || entry.done) return false;
    entry.done = true;
    const i = removed.indexOf(entry); if (i >= 0) removed.splice(i, 1);
    o.hush?.();
    await (entry.pending || null);
    if (entry.failed || dead) return false;
    // Its page, if it is held: it may come or go while the archive is asked. One you have turned past is held a while, out of sight, and comes back as it is.
    const its = () => flow()?.pageOf?.(entry.kept.textId) || null;
    const curPage = its();
    if (!(entry.note || '').trim() && curPage && (curPage.chapter.marks || []).some((x) => !x.gone && samePassage(x, entry.kept))) return false;
    const again = () => { entry.done = false; removed.push(entry); o.say('It could not be brought back.', { word: 'Try again', fn: () => restore(entry) }); return false; };
    if (entry.trash && entry.id) {
      let annotation, both = false;
      // Whether other words of yours wait for it, on its page or where they are kept while that is not open.
      const later = (id) => { const p = its(); return (p?.chapter.marks || []).some((x) => x.id === id && yours(p, x)) || (safe.words(id, entry.kept) ?? entry.note) !== entry.note; };
      try {
        ({ annotation } = await ctx.api('POST', '/api/annotations/' + encodeURIComponent(entry.id) + '/restore', { trash: entry.trash, ...(entry.workId ? { workId: entry.workId } : {}) }));
        const now = annotation.note || ''; both = entry.unsavedEdit && !!entry.note && now !== entry.note && now !== entry.had;   // it came back before, and only the answer was lost: somebody has written in it since
        if (both && later(annotation.id)) throw new Error('You are writing in it.');
        if (entry.unsavedEdit && entry.note && now !== entry.note && !both) {
          const patched = await ctx.api('PATCH', '/api/annotations/' + encodeURIComponent(annotation.id), { note: entry.note, kind: 'note', ...(annotation.rev ? { rev: annotation.rev } : {}) });
          annotation = patched.annotation || { ...annotation, note: entry.note, kind: 'note' };
        }
      } catch { return again(); }
      ctx.remember?.('add', annotation);
      const page = its(), away = !page?.col.isConnected, now = { kind: annotation.kind, note: annotation.note || '', rev: annotation.rev || null };
      if (both && away) {
        safe.put(annotation.id, { ...entry.kept, note: entry.note, ...(now.rev ? { rev: now.rev } : {}), conflict: true });   // yours wait beside it until you come to its page
        if (safe.words(annotation.id, entry.kept) !== entry.note) return again();   // there was no room for them: only this entry has them
        o.say('This note changed elsewhere. Both versions are kept.');
      }
      if (!page) return true;
      const here = page.chapter.marks?.find((x) => x.id === annotation.id);   // it may have come by itself meanwhile
      const back = here || add(page, { id: annotation.id, ...passage(entry.kept), quote: annotation.quote || entry.kept.quote, date: annotation.date, ...now });
      if (both) {   // shown from here, not from where they are kept: there may be no room for them
        if (!back._words) flow().add(page, 'right', item(page, back));
        back.baseRev = now.rev; back._words.textContent = entry.note; back._syncEmpty?.(); showConflict(page, back, now, { mine: entry.note, quiet: away });
      } else if (here) follow(page, page.chapter.marks.map((x) => x === here ? { ...x, ...now } : x));
      else stand(page, back);
      flow().settle(page);
      return true;
    }
    entry.restoreId ||= 'undo-' + fresh();
    const page = its(), back = { id: entry.restoreId, draft: true, note: '', ...passage(entry.kept) };
    if (page) add(page, back);
    try { await create(page || { id: entry.kept.textId }, back, entry.note); } catch { if (page) discard(page, back); return again(); }
    const there = its(); if (!there) return true;
    if (there === page) { if (entry.note) flow().add(page, 'right', item(page, back)); }
    else if (!there.chapter.marks?.some((x) => x.id === back.id)) stand(there, add(there, { ...back, kind: entry.note ? 'note' : 'mark' }));   // it came while this was on its way
    flow().settle(there);
    return true;
  }

  /** Brought back by hand: it is said, and the keyboard, whose button has gone, is at its paragraph. */
  async function back(entry) {
    const page = P(); if (!await restore(entry) || dead) return false;
    ctx.announce?.(entry.note ? 'The note is back.' : 'The mark is back.');
    if (document.activeElement === document.body && page && page === P() && page.id === entry.kept.textId) page.land(entry.kept.block);
    return true;
  }
  function undo() {
    for (let i = removed.length - 1; i >= 0; i--) if (!removed[i].done && !removed[i].failed) return back(removed[i]);
    return false;
  }

  function remove(page, m, { quiet = false } = {}) {
    // “Keep both” is on its way: what is removed is what stands afterwards. When it fails, your words are only here.
    if (m.choosing) return m.choosing.then((both) => both && !m.gone ? remove(page, m, { quiet }) : undefined);
    if (m.conflict && !m.gone) { begin(page, m, { byKey: !quiet }); o.say(BOTH); return; }   // changed elsewhere: which words stay comes first
    const live = !m.conflict && m._words ? m._words.innerText.replace(/\n$/, '') : null;
    const unsavedEdit = live !== null && live.trim() !== '' && live !== (m.note || '');
    const note = unsavedEdit ? live : (m.note || '');
    const kept = { ...text(m), textId: page.id };
    const had = !m.draft || !!note.trim();
    m.gone = true; leaving.add(m); discard(page, m); if (!page.col.contains(document.activeElement)) page.land(m.block, { quiet });
    const entry = had ? { kept, note, unsavedEdit, id: m.draft ? null : m.id, trash: null, workId: null, done: false, failed: false, pending: null } : null;
    if (entry) removed.push(entry);
    const job = (async () => {
      try {
        await (m.chain || null);
        if (m.conflict) throw Object.assign(new Error('changed elsewhere'), { status: 409, data: { annotation: { note: m.note, kind: m.kind, rev: m.rev } } });   // your last words met newer ones
        if (!m.draft) {
          const delUrl = m.rev ? `${url(m)}?rev=${encodeURIComponent(m.rev)}` : url(m);
          const res = await ctx.api('DELETE', delUrl);
          if (entry) { entry.had = m.note || ''; entry.id = m.id; entry.trash = res?.trash || null; entry.workId = res?.workId || null; }
          ctx.remember?.('remove', { id: m.id });
        } else await unsend(page, m);
      } catch (e) {
        if (entry) { entry.failed = true; const i = removed.indexOf(entry); if (i >= 0) removed.splice(i, 1); }
        m.gone = false;
        const cur = e.status === 409 && e.data?.annotation, base = m.baseRev || m.rev || null, two = cur && unsavedEdit && note !== (cur.note || ''); m.conflict = false;
        if (cur) { m.note = cur.note || ''; m.rev = cur.rev || null; memory(m, cur); }
        add(page, m); if (m.note || note) flow().add(page, 'right', item(page, m)); if (two) { m._words.textContent = note; m._syncEmpty?.(); m.baseRev = base; showConflict(page, m, cur, { mine: note }); return; } flow().settle(page);
        // What you had typed and the archive does not have was only on the page: it is there again, kept, and sent.
        const typed = !cur && unsavedEdit && m._words; if (typed) { m._words.textContent = note; m._syncEmpty?.(); m._keepKey = safe.put(m.id, { ...text(m), textId: page.id, note, ...(m.rev ? { rev: m.rev } : {}) }, m._keepKey); }
        o.say(e.status === 409 ? 'This note changed elsewhere. The newer version is shown.' : why(e, 'It could not be removed.')); if (typed) save(page, m, note, true); return;
      } finally { leaving.delete(m); }
      if (entry && !entry.done) o.say(note ? 'Note removed.' : 'Mark removed.', { word: 'Undo', fn: () => back(entry) }, false, entry);
    })();
    if (entry) entry.pending = job;
    return job;
  }

  // ---- making them ----
  function paint(page, ...marks) {
    const byBlock = marksByBlock(page.chapter.marks);
    for (const id of marksByBlock(marks).keys()) flow().replaceBlock(page, id, byBlock);
  }
  function add(page, m) { (page.chapter.marks ||= []).push(m); paint(page, m); return m; }
  const draft = part => ({ id: fresh(), draft: true, note: '', ...passage(part) });
  const pageOf = (el) => { const id = el.closest('.book')?.dataset.text; const p = P(); return p && p.id === id ? p : flow().pageOf?.(id) || p; };
  const covers = (p, part) => p.block === part.block && p.start <= part.start && p.end >= part.end;
  const same = (page, part) => (page.chapter.marks || []).find((m) => covers(m, part) || m.further?.some(p => covers(p, part)));
  function supersedeRemoved(page, marked) {
    if (!page || !marked) return;
    for (let i = removed.length - 1; i >= 0; i--) {
      const entry = removed[i];
      if (entry.kept.textId !== page.id) continue;
      // Never discard a removed note that carries words of the person — even on the exact same passage;
      // only a plain mark without words on the exact same passage is superseded.
      if ((entry.note || '').trim()) continue;
      if (!samePassage(entry.kept, marked)) continue;
      entry.done = true;
      removed.splice(i, 1);
      o.hush?.(entry);
    }
  }

  async function mark(sel = current(), { quiet = false } = {}) {
    if (!sel) return;
    if (quiet) P()?.quietFocus?.();
    getSelection().removeAllRanges(); hide();
    const made = [];
    // Mark still keeps a separate entry per paragraph. Set the page only once, even for Select all.
    for (const [page, parts] of Map.groupBy(sel.parts, part => pageOf(part.el))) {
      for (const part of parts) supersedeRemoved(page, part);
      const freshMarks = parts.filter(part => !same(page, part)).map(draft);
      if (!freshMarks.length) continue;
      for (const m of freshMarks) { (page.chapter.marks ||= []).push(m); made.push([page, m]); }
      paint(page, ...freshMarks); flow().settle(page);
    }
    // One that is taken away while it is on its way waits for that: chain.
    try { for (const [page, m] of made) { if (m.gone) continue; const sent = create(page, m, ''); m.chain = sent.catch(() => {}); await sent; } } catch (e) { made.forEach(([page, m]) => m.draft && !m.gone && discard(page, m)); o.say(why(e, 'The mark could not be saved.')); }
  }
  function note(sel = current(), { byKey = false } = {}) {
    if (!sel) return;
    const part = sel.parts[0], page = pageOf(part.el);
    if (sel.parts.some(p => pageOf(p.el) !== page)) return o.say('Choose words in one chapter for a note.');
    getSelection().removeAllRanges(); hide();
    const chosen = { ...span(part), quote: sel.quote };
    if (sel.parts.length > 1) chosen.further = sel.parts.slice(1).map(span);
    const old = (page.chapter.marks || []).find(m => samePassage(m, chosen));
    const m = old || add(page, draft(chosen));
    supersedeRemoved(page, m);
    begin(page, m, { byKey });
  }
  function showStart(page, it) {
    const r = it.find()?.getClientRects()[0], c = page.col.getBoundingClientRect(), s = o.scroller.getBoundingClientRect();
    if (r && (flow().type.turned ? r.left < c.left - 9 || r.left >= c.right : r.top < s.top || r.bottom > s.bottom)) flow().reveal(page, it.find());
  }
  function begin(page, m, { byKey = false } = {}) {
    let it = page.items.right.find((x) => x.id === m.id);
    if (!it) { it = item(page, m); flow().add(page, 'right', it); }
    it._fromMouse = !byKey; it._opening = true;
    if (m.further || flow().type.turned) showStart(page, it);
    const inLeaf = leaf.show(page, it, it.find());
    if (!inLeaf) {
      it._setOpen?.(true);
      it.el.hidden = false;
    }
    m._words.focus({ preventScroll: true });
    if (!inLeaf && document.activeElement !== m._words) {
      flow().settle(page);
      it.el.hidden = false;
      m._words.focus({ preventScroll: true });
    }
    m._syncEmpty?.();
    if (!inLeaf) {
      if (it.el.parentElement?.classList.contains('brim')) bring(it.el, { caret: true });
      else toSight(page, it.el);
    }
    const r = document.createRange(); r.selectNodeContents(m._words); r.collapse(false); const s = getSelection(); s.removeAllRanges(); s.addRange(r);
    if (m._words.scrollHeight > m._words.clientHeight) m._words.scrollTop = m._words.scrollHeight;
  }
  function ask(sel = current()) { if (sel) { hide(); ctx.ask?.(sel); } }
  function explain(sel = current()) { if (sel) { hide(); o.explain?.(sel); } }
  const wholeChapterText = (page) => {
    const out = [];
    for (const b of page?.chapter?.blocks || []) {
      if (!b || b.duplicateTitle || b.kind === 'pdf-page') continue;
      const t = Array.isArray(b.lines) ? b.lines.map((l) => (typeof l === 'string' ? l : l?.text || '')).join('\n')
        : Array.isArray(b.rows) ? b.rows.map((row) => row.join('\t')).join('\n')
        : String(b.text || '');
      const clean = asWritten(t).trim();
      if (clean) out.push(clean);
    }
    return out.join('\n\n');
  };
  async function copy(sel = current()) { if (!sel) return; await navigator.clipboard.writeText(sourced(said(sel))); hide(); o.say('Copied.'); }
  const said = (sel) => (P()?._chunked && P()._selectedAll ? wholeChapterText(P()) : sel.other ? asWritten(getSelection().toString()) : sel.quote);   // a selection that also contains material outside the book’s text
  const sourced = (q) => ctx.source && ctx.store?.get('copy.source', false) ? `${q}\n${ctx.source(P()?.id)}` : q;

  function quote(sel = current()) { if (!sel) return; hide(); getSelection().removeAllRanges(); ctx.quote({ text: sel.quote, textId: pageOf(sel.parts[0].el).id, block: sel.parts[0].block, start: sel.parts[0].start }); }

  // A word or a short phrase can be looked up; a passage cannot.
  const lookable = (sel) => !!o.lookUp && !!sel && !sel.other && sel.quote.trim().length <= 80 && sel.quote.trim().split(/\s+/).length <= 4;
  const oneWord = (sel) => lookable(sel) && sel.quote.trim().split(/\s+/).length === 1;
  const look = (sel, from) => (lookable(sel) ? [word('Look up', 'W', () => { hide(); o.lookUp(from()); })] : []);

  // ---- the four words over a selection, and over a mark ----
  const bar = calm(h('div', { class: 'selbar', role: 'toolbar', 'aria-label': 'The selected words', hidden: true }), { from: 'fade', pace: 'quick', fadeOnly: true }); host.append(bar);
  let held = null, shownKey = null;                   // the mark the bar is about, when it is not about a selection
  const barReg = registerOverlay({
    el: bar,
    group: 'selbar',
    lies: false,
    coexist: true,
    dismissOutside: true,
    restoreFocus: false,
    handleFocus: false,
    isOpen: () => !bar.hidden,
    onClose: ({ reason }) => {
      placeBar = null;
      bar.onkeydown = null;
      held = null;
      shownKey = null;
      if (reason === 'escape' || reason === 'outside-page') getSelection()?.removeAllRanges();
      if (getSelection()?.isCollapsed) light(null);
      if (!bar.hidden) bar.hidden = true;
    },
  });
  const word = (name, key, fn) => h('button', { type: 'button', title: key ? `${name} (${keyLabel(String(key).replace(/\+/g, ' '))})` : null, onpointerdown: (e) => e.preventDefault(), onclick: fn }, name);
  const third = (sel) => ctx.quote ? word('Quote', 'Q', () => quote(sel?.())) : word('Ask', 'A', () => ask(sel?.()));   // beside a manuscript, words are quoted into it
  const explainBtn = (sel) => (!ctx.quote && o.explain ? [word('Explain', 'E', () => explain(sel?.()))] : []);
  const extra = (selFn, page, rect) => (ctx.selectionActions?.({ page, sel: selFn, rect, host, say: o.say, hide }) || [])
    .map((a) => word(a.label, a.key || null, () => { const s = selFn(); if (s) a.run({ sel: s, page, rect, host, say: o.say, hide }); }));
  let placeBar = null;
  function show(rect, words, others, page, anchor = null) {
    let curRect = rect;
    bar.onkeydown = null;
    bar.replaceChildren(...words);
    bar.hidden = false;
    barReg.open();
    function place() {
      const r = host.getBoundingClientRect(), w = bar.offsetWidth, tall = bar.offsetHeight;
      const hs = headSpace();
      const top = Math.max(r.top, hs.top);
      const minLeft = Math.max(8, hs.left ? hs.left - r.left + 8 : 8);
      const floor = o.scroller.getBoundingClientRect().bottom - tall - 6;
      const c = page.col.getBoundingClientRect(), below = curRect.bottom + 8, above = curRect.top - tall - flow().geo.line - 8;
      let x = Math.max(w / 2 + minLeft, Math.min(r.width - w / 2 - 8, curRect.left + curRect.width / 2 - r.left)), y = below;
      if (below > floor) {
        // A long passage can fill the page. Prefer its outer margin, then leave a line clear above.
        const right = c.right + 12 + w <= r.right - 8, left = c.left - 12 - w >= r.left + minLeft;
        if (right || left) {
          x = (left && (!right || curRect.left + curRect.width / 2 < c.left + c.width / 2) ? c.left - 12 - w / 2 : c.right + 12 + w / 2) - r.left;
          y = curRect.top;
        } else if (above >= top + 4) y = above;
      }
      bar.style.left = x + 'px';
      bar.style.top = Math.max(top + 4, Math.min(floor, y)) - r.top + 'px';
    }
    placeBar = () => {
      if (dead || bar.hidden || !page?.col?.isConnected) return;
      const next = anchor?.();
      if (next) curRect = next;
      place();
    };
    if (others.length) {
      const more = word('', null, () => reveal(more.getAttribute('aria-expanded') !== 'true'));
      more.className = 'sel-more';
      more.title = 'More actions';
      more.setAttribute('aria-label', 'More actions');
      more.setAttribute('aria-expanded', 'false');
      const rest = h('div', { class: 'sel-rest', hidden: true }, others);
      const reveal = yes => {
        const label = yes ? 'Back' : 'More actions';
        more.setAttribute('aria-expanded', String(yes));
        more.title = label;
        more.setAttribute('aria-label', label);
        rest.hidden = !yes;
        for (const item of words) if (item) item.hidden = yes;
        place();
        (yes ? others[0] : more).focus({ preventScroll: true });
      };
      bar.onkeydown = e => {
        if (e.key === 'Escape' && !rest.hidden) { e.preventDefault(); e.stopPropagation(); reveal(false); }
      };
      bar.append(rest, more);
    }
    place();
  }
  // The initial, small capitals and italic runs can each have a box of their own.
  // Centre the bar on all the selected words on the first visible page.
  function boundsOf(parts) {
    const s = o.scroller.getBoundingClientRect(), g = flow().geo, c = pageOf(parts[0].el).col.getBoundingClientRect(), middle = c.left + g.measure + g.fold / 2, side = (q) => (g.spread && q.left > middle ? 1 : 0);
    const seen = parts.flatMap((p) => [...rangeOf(p.el, p.start, p.end)?.getClientRects() || []]).filter((q) => q.width && q.bottom > s.top && q.top < s.bottom && (!flow().type.turned || (q.left >= c.left - 9 && q.left < c.right)));
    if (!seen.length) return null;
    const rects = seen.filter(q => side(q) === side(seen[0]));
    let { left, right, top, bottom } = rects[0];
    for (const q of rects) {
      left = Math.min(left, q.left); right = Math.max(right, q.right);
      top = Math.min(top, q.top); bottom = Math.max(bottom, q.bottom);
    }
    // A range reports only the first baseline for a drop capital. Its ink
    // occupies all the lines that run beside it.
    const first = parts[0];
    if (!first.start && first.el.matches('p.drop')) {
      const opening = first.el.getClientRects()[0];
      const lines = parseFloat(getComputedStyle(first.el, '::first-letter').initialLetter);
      if (opening && lines && side(opening) === side(rects[0])) {
        top = Math.max(top, opening.top);
        bottom = Math.max(bottom, opening.top + lines * g.line);
      }
    }
    return { left, top, bottom, width: right - left };
  }
  let initial;
  function light(el) {
    if (el === initial) return;
    initial?.classList.remove('chosen-initial');
    initial = el;
    initial?.classList.add('chosen-initial');
  }
  function hide() { placeBar = null; if (!barReg.close({ reason: 'program', restoreFocus: false })) { bar.onkeydown = null; if (!bar.hidden) bar.hidden = true; held = null; shownKey = null; if (getSelection()?.isCollapsed) light(null); } }
  function current() { return P() && selected(o.scroller); }
  function selectAll() {
    const page = P();
    const els = [...page.col.querySelectorAll('[data-block]:not(.shut)')].filter(el => el._text?.trim());
    if (!els.length) return;
    const r = rangeOf(els[0], 0, 1), end = rangeOf(els.at(-1), 0, els.at(-1)._text.length);
    r.setEnd(end.endContainer, end.endOffset);
    const s = getSelection(); s.removeAllRanges(); s.addRange(r);
    if (page._chunked) page._selectedAll = true;
  }
  // A word or a short phrase selected inside a footnote, margin gloss, or (with Alt+W) margin note.
  function asideSelection({ editable = false } = {}) {
    if (!o.lookUp || dead) return null;
    const s = getSelection();
    if (!s || !s.rangeCount || s.isCollapsed) return null;
    const node = s.anchorNode && (s.anchorNode.nodeType === 1 ? s.anchorNode : s.anchorNode.parentElement);
    const focusNode = s.focusNode && (s.focusNode.nodeType === 1 ? s.focusNode : s.focusNode.parentElement);
    if (!node || !focusNode || !host.contains(node) || !host.contains(focusNode)) return null;
    if (node.closest('.selbar, .at-leaf, .page-panel, button, a')) return null;
    const sel = editable ? '.fnote, .gloss, .note .nt' : '.fnote, .gloss';
    const box = node.closest(sel);
    if (!box || focusNode.closest(sel) !== box) return null;
    if (!editable && node.closest(EDIT)) return null;
    const quote = asWritten(s.toString()).replace(/\s+/g, ' ').trim();
    if (!quote || quote.length > 80 || quote.split(/\s+/).length > 4) return null;
    const range = s.getRangeAt(0).cloneRange();
    const r = range.getBoundingClientRect();
    if (!r || (!r.width && !r.height)) return null;
    const para = node.closest('.fpara, .gx, p, .nt') || box;
    let before = '', after = '';
    try {
      const pre = document.createRange();
      pre.selectNodeContents(para);
      pre.setEnd(range.startContainer, range.startOffset);
      before = asWritten(pre.toString()).slice(-120);
      const post = document.createRange();
      post.selectNodeContents(para);
      post.setStart(range.endContainer, range.endOffset);
      after = asWritten(post.toString()).slice(0, 120);
    } catch { /* plain lookup without context */ }
    const rect = { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height };
    return { aside: true, parts: [], range, rect, quote, before, after, focusEl: box, page: pageOf(box) || P() };
  }

  function over() {
    if (dead || dragging || !o.scroller?.isConnected) return;
    const s = getSelection(), n = s.anchorNode && (s.anchorNode.nodeType === 1 ? s.anchorNode : s.anchorNode.parentElement);
    if (P()?._selectedAll) {
      const els = [...P().col.querySelectorAll('[data-block]:not(.shut)')].filter(el => el._text?.trim());
      if (!s.rangeCount || s.isCollapsed || !els.length || !s.containsNode(els[0], true) || !s.containsNode(els.at(-1), true)) {
        P()._selectedAll = false;
      }
    }
    if (!s.rangeCount || s.isCollapsed) { light(null); if (!held && !bar.hidden) hide(); return; }
    if (n?.closest('.fnote, .gloss') || !n?.closest('.column')) {
      light(null);
      const aside = asideSelection();
      if (!aside || o.byKey?.()) { if (!held && !bar.hidden) hide(); return; }
      held = null;
      show(aside.rect, [
        word('Look up', 'W', () => { hide(); o.lookUp(aside); }),
        word('Copy', null, async () => { await navigator.clipboard.writeText(aside.quote); hide(); o.say('Copied.'); }),
      ], [], aside.page, () => asideSelection()?.rect || null);
      return;
    }
    if (n?.closest(EDIT)) { light(null); if (!held && !bar.hidden) hide(); return; }
    const sel = current(); if (!sel || o.byKey?.()) return hide();   // the keyboard has its keys for these
    const part = sel.parts[0], lastPart = sel.parts.at(-1), page = pageOf(part.el), old = sel.parts.length === 1 && same(page, part);
    const key = `${page.id}|${part.block}:${part.start}|${lastPart.block}:${lastPart.end}|${old?.id || ''}`;
    if (!bar.hidden && !held && key === shownKey) return;
    held = null; shownKey = key;
    light(!part.start && part.el.matches('p.drop') ? part.el : null);
    const rect = boundsOf(sel.parts) || sel.range.getBoundingClientRect();
    const selAnchor = () => { const cur = current(); return cur ? (boundsOf(cur.parts) || cur.range.getBoundingClientRect()) : null; };
    const markBtn = old ? word('Unmark', 'M', (e) => remove(page, old, { quiet: e?.detail !== 0 })) : word('Mark', 'M', (e) => mark(undefined, { quiet: e?.detail !== 0 }));
    const noteBtn = word('Note', 'N', (e) => note(undefined, { byKey: e?.detail === 0 }));
    const copyBtn = word('Copy', null, () => copy());
    if (oneWord(sel)) {
      show(rect, [...look(sel, current), ...explainBtn(), markBtn, noteBtn, third()], [copyBtn, ...extra(current, page, rect)], page, selAnchor);
    } else {
      show(rect, [markBtn, noteBtn, ...explainBtn(), third(), copyBtn], [...extra(current, page, rect), ...look(sel, current)], page, selAnchor);
    }
  }
  let letting = false;                               // this press lets go of what was selected, and does nothing else
  // Hold a selection at the outer edge to turn once. Return to the text to pick
  // the other end, or go out to the edge again to include another spread.
  let edge = 0, timer, settleTimer = 0, settling = false;
  function leaveEdge() { clearTimeout(timer); edge = 0; }
  function cancelDrag() { leaveEdge(); clearTimeout(settleTimer); dragging = false; settling = false; }
  off.push(cancelDrag);
  on(window, 'blur', cancelDrag);
  on(window, 'pointercancel', cancelDrag);
  on(window, 'pointermove', e => {
    if (!dragging || e.pointerType === 'touch') return;
    if (!(e.buttons & 1)) return cancelDrag();
    const page = P();
    if (!page || !flow().type.turned) return leaveEdge();
    const box = o.scroller.getBoundingClientRect();
    const side = e.clientX < box.left + 48 ? -1 : e.clientX > box.right - 48 ? 1 : 0;
    if (!side) return leaveEdge();
    const c = page.col.getBoundingClientRect();
    if (e.clientY < c.top || e.clientY > c.bottom || (e.clientX >= c.left && e.clientX <= c.right)) return leaveEdge();
    if (side === edge) return;
    leaveEdge(); edge = side;
    timer = setTimeout(() => {
      const s = getSelection(), d = flow().rtl ? -side : side;
      if (P() !== page || s.isCollapsed || !page.col.contains(s.anchorNode) || !flow().turnSelecting(d)) return;
      const x = side > 0 ? c.left + 6 : c.right - 6, y = d > 0 ? c.top + 6 : c.bottom - 6;
      const p = document.caretPositionFromPoint(x, y);
      if (p && page.col.contains(p.offsetNode)) s.extend(p.offsetNode, p.offset);
    }, 450);
  }, { passive: true });
  on(host, 'pointerdown', (e) => { if (!bar.contains(e.target)) { clearTimeout(settleTimer); settling = false; const s = getSelection(); letting = !bar.hidden || (!!s && !s.isCollapsed); hide(); dragging = !!e.target.closest?.('.column, .fnote, .gloss'); } });
  on(window, 'pointerup', (e) => { if (dragging) { cancelDrag(); settling = true; settleTimer = setTimeout(() => { settling = false; if (dead || dragging) return; if (e.pointerType !== 'touch') words(); over(); }); } });
  function words() {
    const s = getSelection(); if (dead || !s.rangeCount || s.isCollapsed) return; const n = s.anchorNode.nodeType === 1 ? s.anchorNode : s.anchorNode.parentElement; if (n?.closest(EDIT) || !n?.closest('.column')) return;
    const sel = current(); if (!sel || sel.other) return; const a = sel.parts[0], b = sel.parts.at(-1), one = a === b, [from, to] = one ? wholeWords(a.el._text, a.start, a.end) : [nearWord(a.el._text, a.start, -1), nearWord(b.el._text, b.end, 1)]; if (from === a.start && to === b.end) return;
    const r = rangeOf(a.el, from, one ? to : a.el._text.length), z = one ? r : rangeOf(b.el, 0, to), back = s.anchorNode === s.focusNode ? s.anchorOffset > s.focusOffset : !!(s.anchorNode.compareDocumentPosition(s.focusNode) & Node.DOCUMENT_POSITION_PRECEDING), ends = [[r.startContainer, r.startOffset], [z.endContainer, z.endOffset]]; if (back) ends.reverse(); s.setBaseAndExtent(...ends[0], ...ends[1]);
  }
  on(document, 'selectionchange', () => { if (!dragging && !settling) over(); });

  function caretRect(el) {
    const sel = getSelection();
    if (!sel?.rangeCount || !el.contains(sel.focusNode)) return null;
    const range = sel.getRangeAt(0).cloneRange();
    range.collapse(false);
    const rects = range.getClientRects();
    const cr = rects[rects.length - 1] || range.getBoundingClientRect();
    const words = el.querySelector('.nt') || el;
    const lh = parseFloat(getComputedStyle(words).lineHeight) || 20;
    if (cr && (cr.height > 0 || cr.bottom > 0)) return { top: cr.top, bottom: cr.height > 0 ? cr.bottom : cr.top + lh, height: cr.height || lh };
    const wr = words.getBoundingClientRect();
    return wr.height ? { top: wr.bottom - lh, bottom: wr.bottom, height: lh } : null;
  }

  // In scrolled reading a note in the right margin rises into sight without moving the book's text;
  // an inline note under its paragraph or a long note being typed into still keeps the caret visible.
  function toSight(page, el, { caret = false } = {}) {
    if (flow().type.turned) {
      if (!el.classList.contains('under')) return;
      const r = el.getBoundingClientRect(), c = page.col.getBoundingClientRect();
      if (r.left < c.left || r.left >= c.right) flow().reveal(page, el);
      return;
    }
    if (!caret && !el.classList.contains('under')) return;
    const s = o.scroller.getBoundingClientRect();
    const r = (caret && caretRect(el)) || el.getBoundingClientRect();
    if (!r.height) return;
    const foot = host.querySelector('.read-foot');
    const fr = foot && !foot.hidden && !document.body.classList.contains('book-away') ? foot.getBoundingClientRect() : null;
    const top = Math.max(s.top, headSpace().top) + 12;
    const bottom = Math.min(s.bottom, fr && fr.height > 0 ? fr.top : s.bottom) - 16;
    let by = 0;
    if (r.top < top) by = r.top - top;
    else if (r.bottom > bottom) by = caret ? r.bottom - bottom : Math.min(r.bottom - bottom, Math.max(0, r.top - top));
    if (Math.abs(by) > 1) o.scroller.scrollBy({ top: by, behavior: 'auto' });
  }
  // Pressing a mark: its note, or what can be done with it.
  on(host, 'click', (e) => {
    const s = getSelection(); if (s && !s.isCollapsed) return;
    const el = e.target.closest?.('mark.hl[data-a], .mark-sign[data-sign]'); if (!el || e.target.closest('.fnref')) return;
    const page = pageOf(el), ids = (el.dataset.a || el.dataset.sign || '').split(' '), ms = page.chapter.marks.filter((m) => ids.includes(m.id)), noted = ms.find((m) => m._words ? Boolean(m._words.innerText.trim() || (m.conflict && m.note)) : Boolean(m.note && !isEmptied(page, m)));
    if (noted) { const it = page.items.right.find((x) => x.id === noted.id); if (it) { it._fromMouse = e.detail !== 0; it._opening = true; if (leaf.show(page, it, el, true, { allowUnder: true })) return; it._opening = false; for (const other of page.items.right) if (other !== it && other.open && !other.el.contains(document.activeElement)) other._setOpen?.(false); it._setOpen?.(true); it.el.hidden = false; flow().settle(page); if (it.el.parentElement?.classList.contains('brim')) bring(it.el); else toSight(page, it.el); it.el.classList.remove('flash'); void it.el.offsetWidth; it.el.classList.add('flash'); } return; }
    const m = ms[0]; if (!m) return; held = m; shownKey = null;
    const sel = () => {
      const parts = ranges({ ...m, textId: page.id }).map(p => ({ ...p, el: page.blocks.get(p.block).el }));
      const a = parts[0], z = parts.at(-1), range = rangeOf(a.el, a.start, a.end), end = rangeOf(z.el, z.start, z.end);
      range.setEnd(end.endContainer, end.endOffset);
      return { parts, range, quote: m.quote };
    };
    const picked = sel();
    const rect = boundsOf(picked.parts) || el.getClientRects()[0];
    const markAnchor = () => { const cur = sel(); return boundsOf(cur.parts) || page.col.querySelector(`mark[data-a~="${CSS.escape(m.id)}"]`)?.getClientRects()[0] || null; };
    const noteBtn = word('Note', 'N', (ev) => { hide(); begin(page, m, { byKey: ev?.detail === 0 }); });
    const copyBtn = word('Copy', null, () => copy(sel()));
    const removeBtn = word('Remove', null, (ev) => { hide(); remove(page, m, { quiet: ev?.detail !== 0 }); });
    if (oneWord(picked)) {
      show(rect, [cameFrom(m) || '', ...look(picked, sel), ...explainBtn(sel), noteBtn, third(sel), removeBtn], [copyBtn, ...extra(sel, page, rect)], page, markAnchor);
    } else {
      show(rect, [cameFrom(m) || '', noteBtn, ...explainBtn(sel), third(sel), copyBtn, removeBtn], [...extra(sel, page, rect), ...look(picked, sel)], page, markAnchor);
    }
  });

  // ---- the empty margin: right begins a note on that line's sentence, left asks about it ----
  function at(e) {
    const margin = e.target.classList?.contains('margin') ? e.target : null; if (!margin) return null;
    const page = pageOf(margin); if (!page) return null;
    const c = page.col.getBoundingClientRect(), right = margin.classList.contains('right'), g = flow().geo;
    const x = right ? c.right - 6 : c.left + 6, left = right && g.spread ? c.left + g.measure + g.fold : c.left;
    let p = document.caretPositionFromPoint(right ? Math.min(x, left + g.measure - 6) : x, e.clientY); let b = p && blockAt(p.offsetNode);
    if (!b) { p = document.caretPositionFromPoint(left + g.measure / 3, e.clientY); b = p && blockAt(p.offsetNode); }
    if (!b || !b._text || !page.col.contains(b) || b.matches('.shut')) return null;   // no note on words you cannot see
    const s = sentenceAt(b._text, Math.min(offsetAt(b, p.offsetNode, p.offset), b._text.length - 1)); if (s.end <= s.start) return null;
    return { page, right, part: { block: b.dataset.block, el: b, ...s, quote: b._text.slice(s.start, s.end) } };
  }
  const glow = typeof Highlight === 'function' ? new Highlight() : null; if (glow) CSS.highlights.set('page-line', glow);
  let last = '';
  on(host, 'pointermove', (e) => { if (!glow || e.buttons || o.byKey?.()) return; const hit = at(e), key = hit ? hit.part.block + hit.part.start : ''; if (key === last) return; last = key; glow.clear(); if (hit) { const from = Math.max(hit.part.start, dropSkip(hit.part.el)); if (hit.part.end > from) glow.add(rangeOf(hit.part.el, from, hit.part.end)); } }, { passive: true });
  on(host, 'click', (e) => {
    const s = getSelection(), only = letting; letting = false; if (only || (s && !s.isCollapsed)) return;
    const hit = at(e); if (!hit) return; glow?.clear(); last = '';
    const sel = { parts: [hit.part], range: rangeOf(hit.part.el, hit.part.start, hit.part.end), quote: hit.part.quote };
    if (hit.right) note(sel); else if (ctx.quote) quote(sel); else ask(sel);
  });

  // What is copied is the book's text: no soft hyphens, no paragraph numbers.
  on(host, 'copy', (e) => { if (e.target.closest?.(EDIT)) return; const sel = current(); if (!sel) return; e.preventDefault(); e.clipboardData.setData('text/plain', sourced(said(sel))); });

  function flush() {
    if (host.contains(document.activeElement) && document.activeElement.matches(EDIT)) document.activeElement.blur();
    for (const keep of [...unsent.values()]) keep(true);
    leaf.close();
    hide();
    glow?.clear();
    last = '';
  }

  // Flush pending margin notes synchronously with keepalive when the window closes or hides without beforeunload.
  const flushUnsent = () => { for (const keep of [...unsent.values()]) keep(false, { keepalive: true }); };
  on(window, 'pagehide', flushUnsent);
  on(document, 'visibilitychange', () => { if (document.visibilityState === 'hidden') flushUnsent(); });

  function suspend() {
    if (suspended || dead) return;
    suspended = true;
    flush();
    clearTimeout(again);
    again = 0;
    tries = 0;
    failed.clear();
    behind = 0;
    ctx.unsaved?.();
  }
  function resume() {
    if (!suspended || dead) return;
    suspended = false;
    recover();
  }

  return { items, leaf, follow, selectAll, mark, unmark: remove, marked: (sel) => sel.parts.length === 1 ? same(pageOf(sel.parts[0].el), sel.parts[0]) : null, note, ask, explain, quote, copy, hide, reposition: () => placeBar?.(), flush, suspend, resume, current, aside: asideSelection, undo, open: (page, id, opts) => { const m = page.chapter.marks?.find((x) => x.id === id); if (m?.note) begin(page, m, opts); },
    get held() { return held; }, get showing() { return !bar.hidden; }, get trouble() { return trouble(); }, left, retry, recover,
    destroy() { leaf.close(); barReg.destroy(); for (const keep of [...unsent.values()]) keep(true); dead = true; clearTimeout(again); off.forEach((f) => f()); ctx.unsaved?.(); if (glow) CSS.highlights.delete('page-line'); bar.remove(); } };

  // What was left behind by a closed window goes into the archive, and stands on its page.
  async function recover() {
    const { done, refused: n } = await safe.recover(), had = behind; if (dead || suspended) return; let waiting = 0; behind = n;
    if (n) for (const w of safe.drafts()) { const page = flow().pageOf?.(w.textId), m = page && putBack(page, w); if (m) { stand(page, m); flow().settle(page); } }
    for (const a of done) {
      const page = !dead && flow().pageOf?.(a.textId); if (!page) continue;
      if (a.conflict) {
        const m = (page.chapter.marks || []).find((x) => x.id === a.id); if (!m) continue;
        if (m.conflict) { newer(page, m, a.current); memory(m, { note: m.note, kind: a.current.kind, rev: m.rev }); }
        // What you are writing here goes in first, or is settled first. Then what was left stands beside it.
        if (yours(page, m) && !(a.key === m._keepKey && !m.conflict && m._words !== document.activeElement)) { if (a.key !== m._keepKey) waiting++; continue; }
        if (!m._words) flow().add(page, 'right', item(page, m));
        m._keepKey = a.key || m._keepKey;
        m.baseRev = a.rev || m.rev || null; m._words.textContent = a.note; m._syncEmpty?.();
        showConflict(page, m, a.current, { mine: a.note });
        continue;
      }
      const here = page.chapter.marks || [], m = here.find((x) => x.id === a.id) || !a.theirs && here.find((x) => x.draft && x.id === a.was);   // a new one of yours at the same words is another note
      if (m?.draft) { rename(page, m, a.id); Object.assign(m, { draft: false, date: a.date }); }
      if (!a.note) { if (a.theirs && m && yours(page, m)) continue; if (m) { const now = m._words?.innerText.replace(/\n$/, ''), as = !now?.trim() || now === m.note; Object.assign(m, { note: '', kind: a.kind, rev: a.rev || m.rev, baseRev: null }); if (m._words && as) drop(page, m); } else add(page, { id: a.id, ...passage(a), block: a.target, kind: a.kind, note: '', date: a.date, rev: a.rev || null }); flow().settle(page); continue; }
      if (!m) { const n = add(page, { id: a.id, ...passage(a), block: a.target, kind: a.kind, note: a.note, date: a.date, rev: a.rev || null }); flow().add(page, 'right', item(page, n)); }
      else if (m.conflict) { if (a.note === written(m)) { m.note = a.note; m.rev = a.rev || m.rev; m.baseRev = null; clearConflict(m); save(page, m, a.note, true); } }   // the archive has the same words now
      else if (a.theirs && yours(page, m)) continue;   // yours began before these: the archive will say so, and both are shown
      else {   // what you have written since stays: only where it begins from is new
        Object.assign(m, { note: a.note, rev: a.rev || m.rev, baseRev: null }); if (!m._words) flow().add(page, 'right', item(page, m)); else if ((safe.words(m.id, spotOf(page, m)) ?? a.note) === a.note) { m._words.removeAttribute('data-unsaved'); if (m._words !== document.activeElement) { m._words.textContent = a.note; m._syncEmpty?.(); } }
      }
      flow().settle(page);
    }
    behind += waiting; if (behind) { ctx.unsaved?.(); later(); } else if (had) rest();
  }
}
