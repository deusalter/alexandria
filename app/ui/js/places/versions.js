/* A page with two versions: #versions/<id>. It is one text where they agree and parts into two where they do not. Take one
   version, keep both as two pages, or press the passages you want and make one page of them. Whatever you do not take
   goes to the archive's trash. */
import { A, agentName, api, known, refresh } from '../archive.js';
import { inside, none, same, when } from '../beside.js';
import { afterYou, emit, on } from '../bus.js';
import { h } from '../dom.js';
import { calledOf, longDate } from '../mind/daybook.js';
import { nothing, toast } from '../pieces.js';
import { go } from '../router.js';
import { forks, together } from '../two.js';
import { look } from '../versions.js';

/** What the page is called where you know it from. */
function name(c) {
  if (!c) return 'Two versions';
  const [, id] = (c.openRoute || '').split('/').map(decodeURIComponent), it = () => (c.domain === 'annotations' ? known(id) : A.get(id));
  if (c.domain === 'agent-memory') return agentName(c.relPath.split('/')[2]);
  if (c.domain === 'memory') { const m = it(), day = m?.date || /\d{4}-\d\d-\d\d/.exec(c.relPath)?.[0]; return calledOf(m) || (day ? longDate(day) : c.title.split('/').pop()); }
  return (/^(annotations|manuscript)/.test(c.domain) && it()?.title) || c.title.split('/').pop();
}
function hashText(s) {
  const str = String(s || '');
  let h1 = 0x811c9dc5, h2 = 0x01000193;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ (ch + i), 0x85ebca6b) >>> 0;
  }
  return `${str.length}:${h1.toString(16)}:${h2.toString(16)}`;
}
async function copyPlain(text) {
  if (navigator.clipboard?.writeText) {
    try { await navigator.clipboard.writeText(text); return true; } catch {}
  }
  const ta = h('textarea', { readonly: '' });
  ta.value = text;
  ta.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0';
  document.body.append(ta);
  ta.select();
  let ok = false;
  try { ok = document.execCommand('copy'); } catch {}
  ta.remove();
  return ok;
}
async function saveAsNote(title, content, relPath = '') {
  const base = (String(title || 'Kept words').replace(/\.md$/i, '').trim() || 'Kept words') + ' (kept)';
  const folder = relPath.startsWith('memory/notes/') && relPath.slice(13).includes('/')
    ? relPath.slice(13, relPath.lastIndexOf('/'))
    : undefined;
  for (let i = 1; i <= 20; i++) {
    const candidate = i === 1 ? base : `${base} ${i}`;
    try {
      const res = await api('POST', '/api/notes/file', { title: candidate, content, ...(folder ? { folder } : {}) });
      if (res?.note?.path) return res.note;
    } catch (e) {
      if (e?.status !== 409) throw e;
    }
  }
  const res = await api('POST', '/api/notes/file', { title: `${base} ${Date.now().toString(36)}`, content, ...(folder ? { folder } : {}) });
  return res?.note || null;
}
const noteHref = rel => '#human-memory/n/' + String(rel || '').split('/').map(encodeURIComponent).join('/');
const WRITTEN_KEY = 'alexandria.versions.written';
let nextSlot = 0;
const freshSlot = () => `d-${Date.now().toString(36)}-${(++nextSlot).toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
const loadWritten = () => {
  try {
    const raw = sessionStorage.getItem(WRITTEN_KEY);
    if (!raw) return new Map();
    const entries = JSON.parse(raw);
    const out = new Map();
    if (!Array.isArray(entries)) return out;
    for (const e of entries) {
      if (!Array.isArray(e) || typeof e[0] !== 'string' || typeof e[1]?.words !== 'string') continue;
      const v = e[1];
      const id = typeof v.id === 'string' && v.id ? v.id : e[0].split('\n')[0];
      const slot = typeof v.slot === 'string' && v.slot ? v.slot : e[0];
      if (!id || !slot) continue;
      out.set(slot, { ...v, id, slot });
    }
    return out;
  } catch { return new Map(); }
};
const written = loadWritten(); // slot → { slot, id, origin, words, rev, otherRelPath, curHash, othHash, title, openRoute, relPath }, newest at the end
const saveWritten = () => { try { sessionStorage.setItem(WRITTEN_KEY, JSON.stringify([...written])); } catch {} };
const left = new Map(); // id → { c, picks, hand }: the two as you saw them last and what you had taken, when the page is drawn anew
/** The words in a record of a list, such as a note beside a book. */
const wordsOf = r => (r && ['note', 'text', 'body', 'claim', 'title', 'quote'].map(k => r[k]).find(x => typeof x === 'string' && x.trim())) || '';

export function mount(main, route, ctx) {
  const page = h('div', { class: 'page two' }), id = decodeURIComponent(route.arg || '');
  main.append(page);
  let back = null; // from your hand to both
  let one = false; // it was settled elsewhere or already kept, while drafts remain
  let asked = 0, waits = false; // the last question to the archive is the one that counts; the page follows when you let go of what you selected
  let c = null, parts = [], picks = [], gone = false, busy = false;

  const says = v => h('div', { class: 'tw-who' }, h('b', null, v.by || (v === c.current ? 'This page' : 'The other')), h('span', null, when(v.mtime)));
  const home = (fallback = '') => (c && c.openRoute) || fallback || '#human-memory';
  const titleOf = (fallback = '') => (c ? name(c) : '') || fallback || 'Two versions';
  const press = (label, act, cls = '') => h('button', { type: 'button', class: 'mbt ' + cls, onclick: act }, label);

  const rev = () => (c ? JSON.stringify(c.rev) : '');
  const pairMeta = (fallback = null) => ({
    rev: c ? rev() : (fallback?.rev || ''),
    otherRelPath: (c && (c.otherRelPath || c.other?.relPath)) || fallback?.otherRelPath || '',
    curHash: c ? hashText(c.current?.text || '') : (fallback?.curHash || ''),
    othHash: c ? hashText(c.other?.text || '') : (fallback?.othHash || ''),
    title: titleOf(fallback?.title),
    openRoute: (c && c.openRoute) || fallback?.openRoute || '',
    relPath: (c && c.relPath) || fallback?.relPath || '',
  });
  const samePair = (entry, cur = c) => {
    if (!entry || !cur) return false;
    const curOther = cur.otherRelPath || cur.other?.relPath || '';
    if (entry.otherRelPath && curOther && entry.otherRelPath !== curOther) return false;
    const ch = hashText(cur.current?.text || ''), oh = hashText(cur.other?.text || '');
    return Boolean(entry.curHash && entry.othHash && entry.curHash === ch && entry.othHash === oh);
  };
  const pairSig = () => (c ? `${c.otherRelPath || c.other?.relPath || ''}\0${hashText(c.current?.text || '')}\0${hashText(c.other?.text || '')}` : '');
  /** All kept hand drafts for this conflict, oldest to newest; of: optional filter. */
  const draftsOf = (of = () => true) => [...written.values()].filter(x => x.id === id && of(x));
  /** The last draft you wrote by hand here; of: only among some. */
  const lastWritten = (of = () => true) => draftsOf(of).at(-1) || null;
  const write = (slot, words, origin = '', fallback = null) => {
    const prev = written.get(slot) || fallback;
    written.delete(slot);
    const entry = { slot, id, origin: origin || prev?.origin || '', words, ...pairMeta(prev) };
    written.set(slot, entry);
    saveWritten();
    return entry;
  };
  const dropSlot = (slot) => {
    if (!slot || !written.has(slot)) return false;
    written.delete(slot);
    saveWritten();
    return true;
  };

  async function settle(body, said, { activeSlot = null } = {}) {
    if (busy) return;
    busy = true;
    try {
      const done = await api('POST', `/api/sync/conflicts/${encodeURIComponent(id)}/resolve`, { ...body, rev: c.rev });
      await Promise.all([look(), refresh([{ kind: 'notes' }]).catch(e => console.error(e))]); // what every page knows of it
      left.delete(id);
      const droppedEntry = activeSlot ? written.get(activeSlot) || null : null;
      if (activeSlot) dropSlot(activeSlot);
      const undo = done.undoId
        ? {
            label: 'Undo',
            run: async () => {
              try {
                const back = await api('POST', '/api/sync/conflicts/undo', { undoId: done.undoId });
                const restoredId = back.conflictId || id;
                if (droppedEntry) {
                  written.delete(droppedEntry.slot);
                  written.set(droppedEntry.slot, { ...droppedEntry, id: restoredId });
                  saveWritten();
                }
                await Promise.all([look(), refresh([{ kind: 'notes' }]).catch(() => {})]);
                go('#versions/' + encodeURIComponent(restoredId));
                toast(
                  back.keptMergedNoteTrashId
                    ? 'Both versions are back. What you put together is in Notes\u2019 trash.'
                    : back.keptMergedTrash
                      ? 'Both versions are back. What you put together is in your archive\u2019s .trash folder.'
                      : 'Both versions are back.',
                  back.keptMergedNoteTrashId || back.keptMergedTrash ? 8000 : 4000,
                );
              } catch (err) {
                toast(err?.message || 'Could not undo.');
              }
            },
          }
        : null;
      const rem = lastWritten();
      if (rem && !gone) {
        settled(rem, `${said(done)} Another draft is still here: copy it or save it as a note.`, undo);
      } else {
        if (!gone) go(home(), { replace: true });
        toast(said(done), undo ? 10000 : 4000, undo);
      }
    } catch (e) {
      const hand = page.querySelector('.tw-hand')?.value, saved = (activeSlot && written.get(activeSlot)) || lastWritten(), mine = hand ?? saved?.words;
      if (e.status === 404 && mine !== undefined && !gone) {
        look();
        const entry = saved && saved.words === mine ? saved : write(activeSlot || freshSlot(), mine, saved?.origin || '', saved);
        settled(entry);
      }
      else if (e.status === 404) { toast('There is one version now.'); await look(); if (!gone) go(home(), { replace: true }); }
      else if (e.status === 409) { const there = await read(); if (there && hand !== undefined) byHand({ words: hand, slot: activeSlot, entry: saved }); if (there || !lastWritten()) toast('It has just changed. Look again.', 6000); }
      else toast('Not saved. Try again.');
    }
    busy = false;
  }
  const other = () => 'Kept. The other is in your archive\u2019s .trash folder.';
  const taken = () => picks.some(p => p && (p.mine || p.theirs));

  function fork(x, i) {
    if (c.recordConflicts) return h('div', { class: 'tw-fork' }, [[x.mine, x.theirs], [x.theirs, x.mine]].map(([a, b]) => h('div', { class: 'tw-side', 'aria-label': none(a) ? 'Nothing here' : null, role: none(a) ? 'group' : null }, inside(a, b, false))));
    const side = (name, a, b) => h('button', {
      type: 'button', class: 'tw-side', 'aria-pressed': String(!!picks[i]?.[name]),
      'aria-label': none(a) ? 'Nothing here' : null,
      onclick: e => { const p = (picks[i] ||= {}); p[name] = !p[name]; const took = picks[i][name]; e.currentTarget.setAttribute('aria-pressed', String(took)); row.classList.toggle('chosen', !!(picks[i].mine || picks[i].theirs)); page.classList.toggle('taking', taken()); if (!took) follow(); },
    }, inside(a, b));
    const row = h('div', { class: 'tw-fork' + (picks[i]?.mine || picks[i]?.theirs ? ' chosen' : ''), role: 'group', 'aria-label': 'Where they differ' }, side('mine', x.mine, x.theirs), side('theirs', x.theirs, x.mine));
    return row;
  }

  function both() {
    let n = 0;
    left.set(id, { c, picks, hand: false });
    back = null;
    const kids = parts.map((x, i) => ('same' in x ? same(x.same, { title: name(c), path: c.relPath, first: i === 0, last: i === parts.length - 1 }) : fork(x, n++)));
    page.classList.toggle('taking', taken());
    page.replaceChildren(
      h('header', { class: 'tw-head' }, h('h1', null, name(c)), press('Keep both', () => settle({ choice: 'keep-both' }, () => (c.recordConflicts ? 'Both are kept.' : 'Both are kept, as two pages.'))), c.recordConflicts ? null : press('Put together', () => byHand(), 'tw-go')),
      h('div', { class: 'tw-tops' },
        h('div', null, says(c.current), press('Keep this', () => settle({ choice: 'keep-current' }, other), 'tw-keep')),
        h('div', null, says(c.other), press('Keep this', () => settle({ choice: 'keep-other' }, other), 'tw-keep'))),
      h('div', { class: 'tw scroller', tabindex: '0', role: 'group', 'aria-label': 'Both versions' }, h('div', { class: 'tw-text' }, kids)));
  }
  /** There is one version now, and words you wrote by hand are in none: they stay before you until you have put them somewhere. */
  function settled(savedEntry, message = 'It was settled somewhere else. Your words are still here: copy them or save them as a note.', action = null) {
    one = true;
    const entry = typeof savedEntry === 'string' ? write(freshSlot(), savedEntry) : savedEntry;
    byHand({ words: entry.words, slot: entry.slot, entry });
    if (message) toast(message, 12000, action);
  }
  /** One page out of both, yours to finish by hand before it is kept. */
  function byHand(given = null) {
    const init = given && typeof given === 'object' && 'words' in given ? given : null;
    let settledEntry = init?.entry || null;
    const label = titleOf(settledEntry?.title);
    const box = h('textarea', { class: 'tw-hand', 'aria-label': label, spellcheck: 'true' });
    const fresh = c ? together(parts, picks) : '';
    const origin = !one && c ? `${pairSig()}\n${fresh}` : '';
    // Stored words belong to this pair (both versions unchanged). On a later conflict of the same file, or when passages were taken, they are offered rather than put in.
    const loaded = !one && c && !init ? lastWritten(x => samePair(x, c) && (x.origin === origin || !taken())) : null;
    let activeSlot = init ? (init.slot || init.entry?.slot || null) : (loaded?.slot || null);
    box.value = init ? init.words : (loaded ? loaded.words : fresh);
    if (!one && c && init) {
      activeSlot ||= freshSlot();
      write(activeSlot, init.words, origin, settledEntry);
    }
    let shownSlots = new Set(activeSlot ? [activeSlot] : []);
    const otherDrafts = () => {
      const all = draftsOf(x => x.slot !== activeSlot && x.words !== box.value);
      if (one || !c) return all.reverse();
      return [...all.filter(x => samePair(x, c)).reverse(), ...all.filter(x => !samePair(x, c)).reverse()];
    };
    const nextOffered = () => {
      const all = otherDrafts();
      if (!all.length) return null;
      const unseen = all.find(x => !shownSlots.has(x.slot));
      if (unseen) return unseen;
      shownSlots = new Set(activeSlot ? [activeSlot] : []);
      return all[0];
    };
    let offered = nextOffered();
    const fit = () => { box.style.height = 'auto'; box.style.height = box.scrollHeight + 'px'; };
    const save = () => settle(
      { choice: 'save-merged', mergedText: /\r\n/.test(c.current.text) ? box.value.replace(/\n/g, '\r\n') : box.value },
      () => 'Kept. Both versions are in your archive\u2019s .trash folder.',
      { activeSlot },
    );
    const keepBtn = one ? null : press('Keep this', save, 'main');
    const earlierBtn = press('Use earlier words', () => {
      if (!offered) return;
      const picked = offered;
      activeSlot = picked.slot;
      if (one) settledEntry = picked;
      else if (c) write(activeSlot, picked.words, origin, picked);
      box.value = picked.words;
      shownSlots.add(activeSlot);
      offered = nextOffered();
      fit();
      syncControls();
      box.focus({ preventScroll: true });
    });
    const reset = one ? null : press('Start over', () => {
      if (activeSlot) dropSlot(activeSlot);
      activeSlot = null;
      box.value = fresh;
      shownSlots = new Set();
      offered = nextOffered();
      fit();
      syncControls();
      box.focus({ preventScroll: true });
    });
    const copyBtn = one ? press('Copy', async () => {
      if (await copyPlain(box.value)) toast('Copied.');
      else toast('Could not copy.');
    }) : null;
    let savingNote = false;
    const saveNoteBtn = one ? press('Save as note', async () => {
      if (savingNote) return;
      savingNote = true;
      try {
        const note = await saveAsNote(label, box.value, (c && c.relPath) || settledEntry?.relPath || '');
        if (!note) throw new Error();
        if (activeSlot) dropSlot(activeSlot);
        emit('notes:changed');
        refresh([{ kind: 'notes' }]).catch(() => {});
        const rem = lastWritten();
        if (rem && !gone) {
          settled(rem, 'Saved as a new note. Another draft is still here.');
        } else {
          toast('Saved as a new note.');
          if (!gone) go(noteHref(note.path), { replace: true });
        }
      } catch {
        toast('Could not save as a note.');
      } finally {
        savingNote = false;
      }
    }, 'main') : null;
    back = one ? null : () => { both(); page.querySelector('.tw-go').focus(); follow(); };
    const openHref = home(settledEntry?.openRoute);
    const openLabel = (c && c.openRoute) || settledEntry?.openRoute ? 'Open the page' : 'Notes';
    const openLink = one ? h('a', { class: 'mbt', href: openHref }, openLabel) : null;
    const head = h('header', { class: 'tw-head' }, h('h1', null, label), one ? [copyBtn, saveNoteBtn, openLink] : [press('Back to both', back), keepBtn]);
    const syncControls = () => {
      const anchor = one ? copyBtn : (reset?.isConnected ? reset : keepBtn);
      const showEarlier = Boolean(offered && box.value !== offered.words);
      if (showEarlier && !earlierBtn.isConnected) head.insertBefore(earlierBtn, anchor);
      else if (!showEarlier && earlierBtn.isConnected) earlierBtn.remove();
      if (reset) {
        const showReset = box.value !== fresh;
        if (showReset && !reset.isConnected) head.insertBefore(reset, keepBtn);
        else if (!showReset && reset.isConnected) reset.remove();
      }
    };
    box.addEventListener('input', () => {
      fit();
      if (!one && box.value === fresh) {
        if (activeSlot) dropSlot(activeSlot);
        activeSlot = null;
        shownSlots = new Set();
      } else {
        activeSlot ||= freshSlot();
        const entry = write(activeSlot, box.value, origin, settledEntry);
        if (one) settledEntry = entry;
        shownSlots = new Set([activeSlot]);
      }
      offered = nextOffered();
      syncControls();
    });
    syncControls();
    if (c) left.set(id, { c, picks: one ? left.get(id)?.picks || picks : picks, hand: true });
    box.addEventListener('keydown', e => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); back ? back() : ctx.back(); } });
    page.classList.remove('taking');
    page.replaceChildren(
      head,
      h('div', { class: 'tw scroller' }, h('div', { class: 'tw-text' }, box)));
    fit(); box.focus({ preventScroll: true }); box.setSelectionRange(0, 0);
  }
  /** One of the two was written elsewhere, or settled there. The page follows while you have taken nothing and written nothing. */
  const yours = () => busy || gone || !!back || !!lastWritten(x => !c || samePair(x, c)) || taken() || !!page.querySelector('.tw-hand');
  /** You have words selected: the page follows once you let them go. */
  function selecting() {
    if (getSelection()?.isCollapsed ?? true) return false;
    if (!waits) { waits = true; afterYou(300, () => { waits = false; follow(); }); }
    return true;
  }
  async function follow() {
    if (!c || yours() || selecting()) return;
    const mine = ++asked;
    let now = null;
    try { now = (await api('GET', '/api/sync/conflicts/' + encodeURIComponent(id))).conflict; } catch (e) { if (e.status !== 404) return; }
    if (mine !== asked || yours() || selecting() || (one && !now) || (now && !one && JSON.stringify(now.rev) === rev())) return;
    const top = page.querySelector('.tw')?.scrollTop || 0, all = () => [...page.querySelectorAll('button, .tw')], held = page.contains(document.activeElement), had = all().indexOf(document.activeElement), same = () => [...page.querySelectorAll('.tw-same')], opened = same().map(x => !x.querySelector('.tw-more'));
    show(now);
    if (same().length === opened.length) same().forEach((x, i) => opened[i] && x.querySelector('.tw-more')?.click());
    if (page.querySelector('.tw')) page.querySelector('.tw').scrollTop = top;
    if (held) (all()[had] || page.querySelector('.tw[tabindex]') || page.querySelector('a, button'))?.focus({ preventScroll: true }); // never by itself to a button that decides something
  }
  const stops = [on('elsewhere', ({ own }) => own || follow()), on('archive:changed', follow)];
  async function read() {
    asked++;
    let now = null;
    try { now = (await api('GET', '/api/sync/conflicts/' + encodeURIComponent(id))).conflict; }
    catch (e) {
      if (gone) return false;
      if (e.status !== 404) { back = null; page.replaceChildren(h('div', { class: 'mind-empty' }, h('h1', null, 'It could not be read'), press('Try again', read, 'main big'))); return false; }
    }
    return !gone && show(now);
  }
  /** Draws what there is now; null: one version. */
  function show(now) {
    const was = left.get(id), saved = lastWritten();
    one = !now;
    if (one && saved) { c ||= was?.c || null; settled(saved); return false; }
    if (one) {
      back = null;
      page.replaceChildren(nothing('There is one version now', h('a', { class: 'primary', href: home() }, c ? 'Open the page' : 'Notes')));
      return false;
    }
    c = now;
    parts = c.recordConflicts ? c.recordConflicts.map(r => ({ mine: wordsOf(r.current), theirs: wordsOf(r.other) })) : forks(c.diff); picks = [];
    const still = was && JSON.stringify(was.c.rev) === rev();
    if (still) picks = was.picks;
    if (still && was.hand) byHand(); else both();
    return true;
  }
  read();
  return { focus: () => page.querySelector('button, a')?.focus(), closeOne: () => (back ? (back(), true) : false), destroy: () => { gone = true; stops.forEach(stop => stop()); } };
}
