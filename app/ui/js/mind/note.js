/* A note: its name, its words under your hands (mind/sheet.js), and what stands beside it (mind/margin.js). */
import { dec } from '../address.js';
import { openAsk } from '../ask.js';
import { agentName, api, refresh } from '../archive.js';
import { nearbyNote } from '../nearby-note.js';
import { afterYou, emit, on } from '../bus.js';
import { h, orWords } from '../dom.js';
import { inSight, putBack, recall } from '../in-sight.js';
import { keyed } from '../commands.js';
import { announce, clearToast, nothing, nowhere, toast } from '../pieces.js';
import { go, guardAutoScroll, isAutoPicked, openTarget, placeName, replace } from '../router.js';
import { capitals } from '../script.js';
import { state, trackRename } from '../state.js';
import { store } from '../store.js';
import { coming, slot } from '../themes.js';
import { dayAt, iso, toDay } from './daybook.js';
import { noteRule } from '../project-rules.js';
import { HOME, ask, b, called, enc, fileName, followFolder, forget, isNote, linksFollowed, markMovingAway, movesAhead, newName, nowMade, nowOpen, parent, renameInLevels, startMoving, stem, syncNoteTitle, throwAway, toFolder, toNote, lastWroteMoved, wasIn, wroteIn, justMade, savedNoteScroll, saveNoteScroll } from './folders.js';
import { comeBack, keeps, leaves, patience, renamed, sayIn } from './keeping.js';
import { backlinkList, margin, sameName } from './margin.js';
import { mergeText } from './merge.js';
import { attachPictureDrop } from './drop-picture.js';
import { attachLinkHover } from './link-hover.js';
import { attachNoteFind } from './find-in-note.js';
import { plain as plainEnds } from './line-ends.js';
import { attachSplitMenu, pickedSlice, relocateSlice } from './split.js';
import { FILM, player, SOUND, tableOf, VALUES } from './media.js';
import { daysHref } from '../edge.js';
import { folderWord } from './filing.js';
import { arrow, menuOpen, openMenu } from '../menu.js';
import { linksOf, placeAfter, placeIn, renderEmbed, spotAt, writtenBase } from './embed.js';
import { noteNames } from './link-names.js';
import { outline } from './outline.js';
import { restoreRemoval } from './choose.js';
import { sheet } from './sheet.js';
import { KINDS, offer, OPEN, useAsTemplate, withName } from './templates.js';
import { failed } from './undo.js';

const PICTURE = /\.(png|jpe?g|gif|webp|avif|svg|bmp)$/i;
const raw = p => '/api/notes/raw?path=' + encodeURIComponent(p);
/** A picture you keep among your notes. The page may ask for it, the tag alone may not. */
function picture(path, more) {
  const img = orWords(h('img', more), more?.alt);
  window.__alexandriaLoadImage(img, raw(path));
  return img;
}
/** What a file is called while its note has no name. */
const NAMELESS = /^Untitled( \d+)?$/;
const BLANK = { path: null, title: '', content: '', mtimeMs: null, outgoingLinks: [], embeds: [], backlinks: [] };
/* P.beside, when it stands beside another page (mind/note-beside.js): what is told there and not in the address. */
export async function note(P, at) {
  const moves = movesAhead(); // asked before the note is read: it may be moved meanwhile
  let n, mine; // mine: what you wrote here a moment ago, when it could not be saved
  const lead = (path, how, at) => (P.beside ? P.beside.to(path, at) : go(toNote(path) + (at ? '?at=' + encodeURIComponent(at) : ''), how));
  // A slow one has its name already.
  const name = P.path && h('h1', { class: 'ns-title', ...capitals(stem(P.path)) }, stem(P.path)),
    slow = setTimeout(() => name && P.leaf.append(name), 300);
  const arrived = () => (clearTimeout(slow), name?.remove());
  try {
    if (P.path) [{ note: n }, mine] = await comeBack(P.path, () => ask('/api/notes/file', { path: P.path }), () => P.page.isConnected);
    else n = { ...BLANK, outgoingLinks: [], embeds: [], backlinks: [] };
  } catch (e) {
    arrived();
    if (!P.page.isConnected) return;
    if (e.data?.now) return lead(e.data.now, { replace: true }, at); // it has another name since
    if (P.beside && e.status === 404) return P.beside.none();
    if (e.status === 404) return void P.page.append(nothing('This note is not here any more', h('a', { class: 'primary', href: toFolder(P.folder) }, 'Back to the folder')));
    const said = h('div', { class: 'mind-empty' }, h('p', null, 'This note could not be read.'), b('Try again', () => (said.remove(), note(P, at)), 'main big'));
    P.leaf.append(said);
    return;
  }
  arrived();
  if (!P.page.isConnected) return;
  if (P.path && !mine && n.path && n.path !== P.path) return lead(n.path, { replace: true }, at); // a card of a canvas had the name it has in the vault: what you write goes to the one it has here
  if (P.path && (!isNote(P.path) || n.content == null)) return file(P, n);
  if (n.frontMatter?.['excalidraw-plugin'] && !mine && (await asDrawing(P, n))) return;
  if (P.path) {
    syncNoteTitle(P.path, n.title);
    if (!P.beside && isAutoPicked()) {
      const p0 = P.path;
      const off = on('picked:touched', () => {
        off();
        if (P.page.isConnected && P.path === p0) wasIn(P.path, undefined, n.title);
      });
      P.stop.push(off);
    } else {
      wasIn(P.path, undefined, n.title);
    }
  }
  // Ask is about it, under the name it has by then.
  if (!P.beside) state.about = { ask: () => P.work?.ask(), get ref() { return P.path && P.page.isConnected ? 'note:' + P.path : null; }, get title() { return P.path ? stem(P.path) : ''; } };
  const madeHere = !P.path;
  let { mtime, rev, saved } = mine || { mtime: n.mtimeMs, rev: n.rev || null, saved: n.content },
    bornMs = n.birthtimeMs ?? null,
    back = null,
    busy = null,
    timer = null,
    pace = { since: 0 }, // see patience
    given = null, // what a template wrote into a new note: there is no file until you write
    untitled = mine ? mine.untitled : !P.path || (NAMELESS.test(stem(P.path)) && !n.content.trim());
  const web = s => /^(https?|mailto):/i.test(s);
  const plain = s => {
    try {
      return decodeURIComponent(s);
    } catch (e) {
      return s; // a % that stands for itself
    }
  };
  const { learn: learned, find: resolved } = linksOf(n.outgoingLinks);
  const leads = new WeakMap(); // each link on the page: what is written in it
  const bookHref = b => (b.textId ? '#reader/' + b.textId + (b.blockId ? '?at=' + encodeURIComponent(b.blockId) : '') : openTarget(b.workId));
  const chooseBook = (anchorEl, list) => {
    if (!P.page.isConnected || !list?.length) return;
    const items = list.map(b => ({
      label: [b.short || b.title, b.author, b.year || b.edition].filter(Boolean).join(' · '),
      act: () => go(bookHref(b)),
    }));
    openMenu(anchorEl?.isConnected ? anchorEl : null, items, { label: 'Choose a book' });
  };
  const chooseNote = (anchorEl, list, target, openBeside) => {
    if (!P.page.isConnected || !list?.length) return;
    const items = list.map(p => ({
      label: p.replace(/\.(?:md|markdown)$/i, '').split('/').join(' › '),
      act: () => {
        if (openBeside && P.openBeside) return P.openBeside(p, { at: placeAfter(target, p) || null });
        return lead(p, undefined, placeAfter(target, p));
      },
    }));
    openMenu(anchorEl?.isConnected ? anchorEl : null, items, { label: 'Choose a note' });
  };
  const link = (target, shown) => {
    target = target.trim();
    const l = resolved(target),
      path = l && l.resolvedPath,
      book = l && !path && l.book,
      bookChoice = l && !path && !book && l.bookCandidates?.length > 1 ? l.bookCandidates : null,
      noteChoice = l && !path && !book && !bookChoice && l.status === 'ambiguous' && l.candidates?.length > 1 ? l.candidates : null,
      day = l && !path && !book && !bookChoice && !noteChoice && dayAt(target),
      place = path ? placeAfter(target, path) : target.slice(1),
      here = target[0] === '#' || (!!place && !!path && path === P.path); // in this note: it goes there each time, and nothing is read again
    const a = h(
      'a',
      {
        class: 'wl' + (l && !path && !book && !bookChoice && !noteChoice && !day ? ' new' : ''),
        'data-to': path || book ? null : target,
        'data-book': book ? book.workId : null,
        'data-book-text': book?.textId || null,
        'data-book-chapter': book?.chapterTitle || null,
        href: path ? toNote(path) + spotAt(place) : book ? bookHref(book) : day ? toDay(day) : '#',
        onclick: here
          ? e => {
              if (e.ctrlKey || e.metaKey || e.shiftKey) return;
              e.preventDefault();
              arrive(place);
            }
          : bookChoice
            ? e => {
                e.preventDefault();
                chooseBook(e.currentTarget, bookChoice);
              }
            : noteChoice
              ? e => {
                  e.preventDefault();
                  chooseNote(e.currentTarget, noteChoice, target, !P.beside && (e.ctrlKey || e.metaKey));
                }
              : path || book || day
                ? null
                : e => {
                    e.preventDefault();
                    follow(target, undefined, !P.beside && (e.ctrlKey || e.metaKey), e.currentTarget);
                  },
      },
      shown,
    );
    leads.set(a, target);
    return a;
  };
  /** The folder that ./ and ../ lead to from this one, never above the first. */
  const walk = (home, way) => {
    const at = home ? home.split('/') : [];
    for (const step of way.split('/')) if (step === '..') at.pop(); else if (step && step !== '.') at.push(step);
    return at.join('/');
  };
  async function follow(target, from, openBeside = false, triggerEl = null) {
    // a link typed a moment ago, or to a note that does not exist yet; from: the note it is written in, when that is shown in this one
    if (!from && target.startsWith('#')) return arrive(target.slice(1));
    await save(); // a new note has its place only now
    try {
      const x = await ask('/api/notes/resolve', { target, from: from || P.path || (P.folder ? P.folder + '/new.md' : '') }); // or it is still nothing but its template
      const path = x && x.resolvedPath;
      if (path) {
        if (openBeside && P.openBeside) return P.openBeside(path, { at: placeAfter(target, path) || null });
        return lead(path, undefined, placeAfter(target, path));
      }
      if (x?.status === 'ambiguous' && x.candidates?.length > 1) {
        return chooseNote(triggerEl, x.candidates, target, openBeside);
      }
      if (x?.chapter) return go('#studio/' + x.chapter.id); // what you link to is in the Studio now
      if (x?.book) return go(bookHref(x.book));
      if (x?.bookCandidates?.length > 1) return chooseBook(triggerEl, x.bookCandidates);
      const day = dayAt(target);
      if (day) return go(toDay(day));
      // A name that exists nowhere never makes a file by the press alone: open an unsaved new note with that name.
      const to = target.split('#')[0].replace(/^\/+/, ''),
        home = from ? parent(from) : P.folder,
        folder = /^\.\.?\//.test(to) ? walk(home, parent(to)) : to.includes('/') ? parent(to) : home,
        nameOnly = to.split('/').pop().replace(/\.(?:md|markdown)$/i, '').trim();
      if (openBeside && P.openBeside) return P.openBeside(null, { folder, called: nameOnly });
      const baseHref = [HOME + '/new', enc(folder)].filter(Boolean).join('/');
      go(nameOnly ? `${baseHref}?name=${encodeURIComponent(nameOnly)}` : baseHref);
    } catch (e) {
      failed(e);
    }
  }
  const ctx = {
    link,
    follow,
    tag: t =>
      h(
        'button',
        {
          type: 'button',
          class: 'md-tag',
          onclick: () => P.seek('#' + t),
        },
        '#' + t,
      ),
    address: (href, kids) =>
      web(href)
        ? h('a', { href, target: '_blank', rel: 'noreferrer noopener' }, kids)
        : link(plain(href.replace(/\.md(?=#|$)/i, '')), kids.map(k => k.textContent || k).join('')),
    embed: (target, alt) =>
      renderEmbed(target, alt, {
        P,
        currentPath: P.path,
        embedsList: n.embeds || [],
        resolveLocal: resolved,
        baseCtx: ctx,
      }),
    base: (text, how) => writtenBase(text, P.path, ctx, how),
    heading: () => title.value.trim() || (P.path ? stem(P.path) : ''),
    fileDates: () => ({ updated: mtime, created: bornMs }),
    blanks: true,
    up: () => {
      title.focus();
      title.setSelectionRange(title.value.length, title.value.length);
    },
    down: () => names.first(),
  };
  /** First non-empty line of the body as a suggested file name while the note has no name of its own. */
  const suggestedName = text => {
    const raw = (
      text
        .split('\n')
        .find(l => l.trim() && !l.startsWith('---') && !given?.split(/\r?\n/).includes(l)) || ''
    )
      .replace(/[#*_>[\]`]/g, '')
      .trim()
      .slice(0, 80)
      .trim();
    return fileName(raw);
  };
  const title = h('textarea', {
    class: 'ns-title',
    rows: 1,
    placeholder: 'Untitled',
    'aria-label': 'Name of the note',
    'data-kept': 'yes',
    spellcheck: 'true',
  });
  const prefilledName = Boolean(!P.path && P.called);
  let nameEdited = false;
  title.value = untitled ? P.called || '' : stem(P.path);
  const heading = h('h1', { class: 'sr-only', id: 'note-name' }, title.value || 'Untitled'); // the name is a field, so the page has its heading beside it
  const fit = () => {
    const hint = untitled && !title.value.trim() ? suggestedName(body?.text?.() || '') : '';
    title.placeholder = hint || 'Untitled';
    title.toggleAttribute('data-capitals', capitals(title.value || title.placeholder)['data-capitals'] !== null);
    if (!title.value && hint && document.activeElement !== title) {
      title.value = hint;
      title.style.height = '0';
      const h = title.scrollHeight;
      title.value = '';
      title.style.height = h + 'px';
    } else {
      title.style.height = '0';
      title.style.height = title.scrollHeight + 'px';
    }
    heading.textContent = title.value.trim() || hint || 'Untitled';
    if (typeof body !== 'undefined') body?.refreshFront?.();
  };
  let keepaliveSent = null, visKeepaliveSent = null;
  let editSeq = 0, editText = null, editBaseRev = null;
  const draftKey = 'n-' + (globalThis.crypto?.randomUUID ? globalThis.crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));
  const utf8Len = s => new TextEncoder().encode(s).length;
  const contentRevOf = async s => {
    if (!globalThis.crypto?.subtle) return null;
    const digest = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
    return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('').slice(0, 32);
  };
  const putSig = (path, moveTo, text) => 'PUT:' + path + ':' + (moveTo || '') + ':' + text;
  const clearKeepalive = () => { keepaliveSent = visKeepaliveSent = null; };
  const saveKeyFor = text => {
    const base = rev || '';
    if (editText !== text || editBaseRev !== base) {
      editText = text;
      editBaseRev = base;
      editSeq++;
    }
    return `${draftKey}:w${editSeq}`;
  };
  const body = sheet({
    text: mine ? mine.text : n.content,
    ctx,
    prompt: 'Write',
    ask: !P.beside ? () => openAsk() : null,
    canAsk: () => !closed && !held && !begun?.startClosed && !templateStartedClosed,
    tell: toast,
    onChange: (_text, opts) => {
      clearKeepalive();
      names.sync();
      if (untitled && !title.value.trim()) fit();
      clearTimeout(timer);
      if (opts?.immediate) void save();
      else timer = setTimeout(save, patience(pace));
    },
    onRemove: rec => {
      let used = false;
      const initialPath = P.path;
      const getPath = () => P.path || initialPath;
      toast(
        rec.msg,
        12000,
        {
          label: 'Step back',
          run: async () => {
            if (used) return;
            used = true;
            clearToast('sheet-choose');
            const targetPath = getPath();
            const live = P.page.isConnected && P.restoreRemoval ? P : nowOpen();
            if (live && live.restoreRemoval && ((!targetPath && live === P) || (targetPath && live.path === targetPath))) {
              await live.restoreRemoval(rec);
              return;
            }
            if (busy) await busy.catch(() => {});
            const pathNow = P.path || targetPath;
            if (!pathNow) return;
            for (let attempt = 0; attempt < 2; attempt++) {
              const cur = (await ask('/api/notes/file', { path: pathNow })).note;
              const restored = restoreRemoval(rec, cur.content);
              try {
                await api('PUT', '/api/notes/file', {
                  path: pathNow,
                  content: restored,
                  expectedMtimeMs: cur.mtimeMs,
                  ...(cur.rev ? { expectedRev: cur.rev } : {}),
                });
                forget(parent(pathNow));
                announce('Put back.');
                return;
              } catch (e) {
                if (e.status === 409 && attempt === 0) continue;
                throw e;
              }
            }
          },
        },
        { key: 'sheet-choose' },
      );
    },
    complete: q => noteNames(q, P.path),
  });
  body.el.setAttribute('aria-labelledby', 'note-name'); // the box you write in goes by the note's name

  const names = offer('note', {
    start: !P.path,
    empty: () => !body.text().trim(),
    vars: () => ({ title: OPEN.title, folder: P.folder, date: iso() }),
    give: (text, at, own, which, template, startClosed = false) => {
      begun = { text, at, template, startClosed };
      if (startClosed) templateStartedClosed = true;
      say(own); // one that writes itself in leaves you at the name
    },
    back: () => body.start(),
  });
  /* The template that began this note, its name left open. The note's name stands in it as you write it, for as long as
     nothing else is written on the page. */
  let begun = null;
  const say = (own, again) => {
    const now = withName(begun, title.value.trim().replace(/\s+/g, ' '));
    if (again && now.text === begun.says) return;
    clearKeepalive();
    begun.says = now.text;
    if (!P.path) given = now.text;
    body.fill(now.text, now.at, own, again);
    names.sync(); // the name may be all that is on the page
  };
  const nameIn = () => begun && body.text() === begun.says && say(true, true);
  /** Nothing of yours is on the page. */
  const blank = text => !text.trim() || text === given;

  // One thing at a time: a save waits for a rename that is under way, and the other way round.
  let under = 0, // how many are under way
    sent = null, // the words that are on their way to the file
    late = false, // they could not be saved, and it goes on trying
    away = false, // you went to another page,
    left = false; // and its last words were sent
  P.save = () => (clearTimeout(timer), inTurn(() => (untitled || newPath() ? rename(false) : write()))); // it moves with the name it gets
  P.write = () => body.begin();
  P.leaf.addEventListener('keydown', e => {
    if (e.target !== P.leaf || e.key !== 'Enter' || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
    e.preventDefault();
    body.begin();
  });
  P.restoreRemoval = rec =>
    inTurn(async () => {
      clearTimeout(timer);
      if (!P.path) {
        body.apply(restoreRemoval(rec, body.text()));
        await write();
        return;
      }
      if (moves.any()) await shift();
      const fresh = (await ask('/api/notes/file', { path: P.path }).catch(() => null))?.note;
      const localText = body.text();
      let restored = null;
      let keptBoth = false;
      if (fresh && fresh.rev !== rev) {
        if (localText !== saved) {
          const localMerged = mergeText(saved, fresh.content, localText);
          if (localMerged) {
            restored = restoreRemoval(rec, localMerged.text);
          } else {
            const restoredLocal = restoreRemoval(rec, localText);
            restored = fresh.content + (fresh.content.endsWith('\n') ? '\n' : '\n\n') + restoredLocal;
            keptBoth = true;
          }
        } else {
          restored = restoreRemoval(rec, fresh.content);
        }
        saved = fresh.content;
        mtime = fresh.mtimeMs;
        rev = fresh.rev || null;
      } else {
        restored = restoreRemoval(rec, localText);
      }
      body.apply(restored);
      clearTimeout(timer);
      await write();
      if (keptBoth) toast('This note changed somewhere else. Both versions are kept here.', 8000);
      else announce('Put back.');
    });
  const inTurn = (act, { sync = false } = {}) => {
    under++;
    const job = busy ? busy.then(act) : (sync ? (async () => act())() : Promise.resolve().then(act));
    const cur = job
      .catch(failed)
      .finally(() => {
        under--;
        if (busy === cur) busy = null;
        if (left && safe()) finish();
      });
    busy = cur;
    return cur;
  };
  function save(opts) {
    clearTimeout(timer);
    pace.since = 0;
    return inTurn(() => write(opts), { sync: Boolean(opts?.keepalive) });
  }
  /* Its folder, or the note itself, took another name while it was open: from now on it is saved there. */
  P.shift = () => inTurn(shift);
  async function shift() {
    while (moves.any()) {
      const moved = await moves.next();
      if (!moved) continue;
      const path = P.path && newName(P.path, moved),
        folder = path ? parent(path) : newName(P.folder, moved);
      if (path || folder !== null) await lies(path, folder);
    }
  }
  /* From now on it is saved there. */
  async function lies(path, folder) {
    P.folder = folder;
    locationWord.draw();
    let now = null;
    if (path) {
      const same = title.value === called(); // or you are giving it one here, and that is next
      P.path = path;
      P.work?.find();
      if (!NAMELESS.test(stem(path))) untitled = false; // it was given a name there, and does not take its first line for one
      if (same) sayName();
      now = (await ask('/api/notes/file', { path }).catch(() => null))?.note;
      if (now?.title) syncNoteTitle(path, now.title);
      // Links in it may follow the move. Lay any unsaved words over it when they touch different places.
      if (now) {
        const res = adopt(now);
        if (res === 'wait' && !later) {
          later = true;
          afterYou(300, () => { later = false; if (!left) inTurn(catchUp); });
        }
      }
    }
    if (P.beside && path && P.page.isConnected) P.beside.named(P.path); // what it stands beside keeps the new name
    if (nowOpen() !== P) return;
    replace(P.path ? (P.noteUrl ? P.noteUrl(P.path) : toNote(P.path)) : [HOME + '/new', enc(P.folder)].filter(Boolean).join('/'));
    P.redrawColumn(true);
    if (now) {
      learn(now); // its links lead where the notes are now
      aside.say(now);
    }
  }
  /* Another window, another computer or another program gave it another name. */
  async function calledNow(path) {
    const was = P.path;
    followFolder(parent(was), parent(path));
    wasIn(path, was);
    lastWroteMoved(was, path);
    renamed(place => newName(place, { from: was, to: path }));
    await lies(path, parent(path));
    if (nowOpen() === P) P.leaf.setAttribute('aria-label', placeName(state.route));
  }
  /** The page stays as it is under your hands, and goes by the name its file has now. */
  function placed(reload = true) {
    if (P.beside) P.beside.named(P.path);
    else if (nowOpen() === P) {
      replace(P.noteUrl ? P.noteUrl(P.path) : toNote(P.path));
      P.leaf.setAttribute('aria-label', placeName(state.route));
    }
    nowOpen()?.redrawColumn?.(reload);
  }
  /* Lays any unsaved edits over a newer server version when they touch different places.
     Returns 'same', 'merged', 'wait' (pointer press/IME/property edit active), or 'conflict'. */
  function adopt(now, { schedule = true } = {}) {
    if (!now || now.content == null) return 'conflict';
    if (now.content === saved) {
      mtime = now.mtimeMs ?? mtime;
      if (now.birthtimeMs != null) bornMs = now.birthtimeMs;
      rev = now.rev || rev;
      body?.refreshFront?.();
      return 'same';
    }
    const mine = body.text();
    if (mine === saved) {
      if (!body.follow(now.content)) return 'wait';
      saved = now.content;
      mtime = now.mtimeMs ?? mtime;
      if (now.birthtimeMs != null) bornMs = now.birthtimeMs;
      rev = now.rev || null;
      body?.refreshFront?.();
      sameName(body.el, P);
      if (untitled && !title.value.trim()) fit();
      return 'merged';
    }
    const got = mergeText(saved, now.content, mine);
    if (!got) return 'conflict';
    if (!body.follow(got.text, got.shift)) return 'wait';
    saved = now.content;
    mtime = now.mtimeMs ?? mtime;
    if (now.birthtimeMs != null) bornMs = now.birthtimeMs;
    rev = now.rev || null;
    body?.refreshFront?.();
    sameName(body.el, P);
    if (untitled && !title.value.trim()) fit();
    if (schedule && body.text() !== saved) {
      clearTimeout(timer);
      timer = setTimeout(save, patience(pace));
    }
    return 'merged';
  }
  /* Saves what is on the page. If the file changed somewhere else meanwhile, both versions are kept, and the page is yours. */
  async function write(opts = {}, tries = 0) {
    if (moves.any()) await shift();
    pace.since = 0;
    const text = body.text();
    if (!P.path) return make(text, opts);
    if (text === saved) return;
    sent = text;
    try {
      const wantedRev = await contentRevOf(text);
      const applyClosed = Boolean((begun?.startClosed || templateStartedClosed) && !closed && text.trim());
      const payload = {
        path: P.path,
        content: text,
        expectedMtimeMs: mtime,
        ...(rev ? { expectedRev: rev } : {}),
        saveKey: saveKeyFor(text),
        ...(applyClosed ? { startClosed: true } : {}),
      };
      const ka = Boolean(opts.keepalive && utf8Len(JSON.stringify(payload)) < 60000);
      if (ka) visKeepaliveSent = putSig(P.path, '', text);
      const s = await api('PUT', '/api/notes/file', payload, ka ? { keepalive: true } : undefined);
      const ackRev = s?.note?.rev || null;
      const ackMatches = wantedRev
        ? Boolean(ackRev && ackRev === wantedRev)
        : (s?.note?.content === undefined || s.note.content === text);
      if (!ackMatches) {
        const err = new Error('This note changed on disk since you opened it.');
        err.status = 409;
        err.data = {
          conflict: true,
          currentRev: ackRev,
          currentContent: s?.note?.content ?? null,
          diskMtimeMs: s?.note?.mtimeMs ?? mtime,
        };
        throw err;
      }
      late = false;
      if (applyClosed) {
        if (begun) begun.startClosed = false;
        templateStartedClosed = false;
      }
      const prevSaved = saved;
      mtime = s.note.mtimeMs;
      if (s.note.birthtimeMs != null) bornMs = s.note.birthtimeMs;
      rev = ackRev;
      saved = text;
      sent = null;
      body?.refreshFront?.();
      wroteIn({ path: P.path }, prevSaved, text);
      if (s.note?.title && syncNoteTitle(P.path, s.note.title)) nowOpen()?.redrawColumn?.(false);
      learn(s.note);
      aside.say(s.note);
      if (waitingForWords && text.trim()) {
        const target = await api('POST', '/api/notes/filing', { path: P.path, chosen, ...hints() }).catch(() => null);
        // A pause while writing may be before the tag or the end of a property.
        if (target?.learned || target?.outside) waitingForWords = false;
        if (!chosen && target?.folder && target.rev === rev && target.folder !== P.folder) {
          waitingForWords = false;
          await relocate(target.folder, true);
        }
      }
      if (owed.length) import('../../team/noted.js').then(m => m.stepAside(api, owed.splice(0))).then(() => P.work?.load());
    } catch (e) {
      sent = null;
      if (e.data?.now) return calledNow(e.data.now).then(() => write(opts, tries));
      if (![404, 409, 422].includes(e.status)) {
        toast('Not saved yet. Trying again.');
        late = true;
        clearTimeout(timer);
        timer = setTimeout(save, 4000);
        return;
      }
      if (e.status === 409 && madeHere && untitled && !fileName(title.value) && !text.trim()) {
        // An unnamed draft cleared in this window must never overwrite or branch over words written elsewhere.
        saved = text;
        late = false;
        return;
      }
      if (e.status === 409) {
        const disk = e.data?.currentContent != null
          ? { content: e.data.currentContent, rev: e.data.currentRev || null, mtimeMs: e.data.diskMtimeMs ?? mtime }
          : await ask('/api/notes/file', { path: P.path }).then(r => r.note, () => null);
        const merged = disk && adopt(disk, { schedule: false });
        if (merged === 'merged' || merged === 'same') {
          P.work?.load();
          if (body.text() !== saved && tries < 3) return write(opts, tries + 1);
          if (body.text() !== saved) {
            clearTimeout(timer);
            timer = setTimeout(save, 300);
          } else {
            ask('/api/notes/file', { path: P.path }).then(({ note: full }) => {
              if (P.path === full.path && P.page.isConnected) { learn(full); aside.say(full); }
            }).catch(() => {});
          }
          return;
        }
        if (merged === 'wait') {
          clearTimeout(timer);
          timer = setTimeout(save, 300);
          return;
        }
        if (await meet().catch(() => false)) return;
      }
      try {
        const { note: mine } = await beside(text),
          naming = title.value !== called(); // the name you are giving it is asked for next
        // What you wrote meanwhile goes there too.
        P.path = mine.path;
        mtime = mine.mtimeMs;
        rev = mine.rev || null;
        if (!naming) sayIn(title, called());
        fit();
        wroteIn({ path: P.path }, saved, text);
        saved = text;
        late = false;
        wasIn(P.path, undefined, mine.title);
        learn(mine);
        aside.say(mine);
        forget();
        toast('This note changed somewhere else. What you wrote is beside it.', 8000);
        placed();
      } catch (x) {
        toast('Not saved. Copy your words before you leave.', 12000);
      }
    }
  }
  /* An agent you asked for work has written in it while you were writing: both stand on the page, and where it wrote in the
     same paragraph, yours. True when that is what happened. */
  async function meet() {
    const { note: now } = await ask('/api/notes/file', { path: P.path }), team = await import('../../team/noted.js'),
      got = now.content != null && (await team.meetNote(api, { path: P.path, was: saved, now: now.content, mine: () => body.text() }));
    if (!got) return false;
    if (body.follow(got.text)) {
      saved = now.content;
      mtime = now.mtimeMs;
      rev = now.rev || null;
      owed.push(...got.waits);
      P.work?.load();
    }
    clearTimeout(timer);
    timer = setTimeout(save, 300); // it is saved with yours in it, or tried again when your press is over
    return true;
  }
  const owed = [];
  /* The file changed somewhere else. Follow it directly when clean, or lay unsaved words over it when they touch
     different places. Genuine conflicts on the same words meet in write(). */
  let emptied = false; // it was found empty, and is looked at once more before you see that
  let later = false; // it waits until you are done with what is under your hands
  async function catchUp() {
    if (!P.path || left || !P.page.isConnected) return;
    let now;
    try {
      now = (await ask('/api/notes/file', { path: P.path })).note;
    } catch (e) {
      if (e.data?.now) await calledNow(e.data.now);
      return; // it is gone: yours stays on the page, and is kept when you write in it
    }
    // Some programs empty a file before they write it anew.
    if (now.content === '' && saved.trim() && !emptied) {
      emptied = true;
      setTimeout(() => left || P.follow(), 700);
      return;
    }
    emptied = false;
    if (left || now.content == null || (now.content === saved && now.rev && now.rev === rev)) return;
    const sel = getSelection(),
      chosen = !sel.isCollapsed && body.el.contains(sel.anchorNode);
    if (now.content !== saved && chosen) {
      if (!later) afterYou(1000, () => { later = false; if (!left) inTurn(catchUp); });
      later = true;
      return;
    }
    const res = adopt(now);
    if (res === 'wait') {
      if (!later) afterYou(1000, () => { later = false; if (!left) inTurn(catchUp); });
      later = true;
      return;
    }
    if (res === 'conflict') return;
    learn(now);
    aside.say(now);
  }
  P.follow = () => inTurn(catchUp);
  // What the Graph draws of a note: its name, and what it leads to.
  const drawnOf = x => JSON.stringify([x.path, x.title, (x.outgoingLinks || []).map(l => l.resolvedPath || l.book?.workId || l.target)]);
  let drawn = drawnOf(n),
    closed = n.allowAgents === false, // your words in it stay as private as it is
    held = Boolean(n.agentHeld),
    templateStartedClosed = false;
  /** What was linked or shown a moment ago is known now. */
  function learn(now) {
    const was = drawn;
    drawn = drawnOf(now);
    closed = now.allowAgents === false;
    held = Boolean(now.agentHeld);
    body.syncBar?.();
    rule?.refresh();
    emit('notes:changed', { words: drawn === was });
    P.relink(now);
  }
  /** Each link leads where it does now: the note it names can have come, gone or moved since the page was drawn. */
  P.relink = now => {
    n.embeds = now.embeds || n.embeds;
    learned(now.outgoingLinks);
    for (const x of body.el.querySelectorAll('a.wl')) {
      const to = leads.get(x),
        a = to != null && resolved(to) && link(to);
      if (!a || (a.getAttribute('href') === x.getAttribute('href') && a.classList.contains('new') === x.classList.contains('new'))) continue;
      const had = x === document.activeElement;
      a.append(...x.childNodes);
      x.replaceWith(a);
      if (had) a.focus({ preventScroll: true });
    }
    for (const x of body.el.querySelectorAll('[data-embed]')) {
      const el = ctx.embed(x.dataset.embed, x.dataset.alt);
      if (!el.dataset.embed) x.replaceWith(el);
    }
  };
  /** What you wrote, as a note of its own next to the one that changed. */
  async function beside(text) {
    return api('POST', '/api/notes/beside', { path: P.path, content: text, closed: closed || Boolean(begun?.startClosed || templateStartedClosed) });
  }
  let renamingTo = null;
  let titleEdited = false;
  const typingName = () => !away && document.activeElement === title && titleEdited;
  /** The first words of a new note make its file. */
  async function make(text, opts = {}) {
    const holdingName = !opts.commitName && typingName();
    let asked = holdingName ? '' : title.value,
      named = !holdingName;
    const name = holdingName ? suggestedName(text) : fileName(asked);
    if (blank(text) && (holdingName || !name || (prefilledName && !nameEdited))) return;
    const post = title => {
      const payload = {
        folder: P.folder,
        title,
        ...(title ? { unique: true } : {}),
        content: text,
        clientKey: draftKey,
        ...((begun?.startClosed || templateStartedClosed) ? { startClosed: true } : {}),
        ...(chosen || (prefilledName && P.folder) ? { filing: hints() } : { sortInto: true, project: P.project, ...hints() }),
      };
      const ka = Boolean(opts.keepalive && JSON.stringify(payload).length < 60000);
      if (ka) keepaliveSent = 'POST:' + P.folder + ':' + title + ':' + text;
      sent = text;
      return api('POST', '/api/notes/file', payload, ka ? { keepalive: true } : undefined);
    };
    let made;
    try {
      made = await post(name)
        .catch(e => {
          if (e.status !== 409) throw e;
          named = false;
          return post('');
        })
        .finally(() => (sent = null));
    } catch (e) {
      toast('Not saved yet. Trying again.');
      clearTimeout(timer);
      timer = setTimeout(save, 4000);
      return;
    }
    P.path = made.note.path;
    const before = P.folder;
    P.folder = parent(P.path);
    if (before !== P.folder) { forget(before); locationWord.draw(true); }
    waitingForWords = P.folder && before === P.folder && !made.note.readOnly && made.note.allowAgents;
    if (away) back = leaves(P.path, page);
    wasIn(P.path, undefined, made.note.title);
    mtime = made.note.mtimeMs;
    if (made.note.birthtimeMs != null) bornMs = made.note.birthtimeMs;
    rev = made.note.rev || null;
    body?.refreshFront?.();
    wroteIn({ path: P.path }, given || '', text);
    saved = text;
    untitled = !(name && named); // a name you give meanwhile is asked for next
    if (holdingName) fit();
    else {
      sayName(asked, { whileFocused: true });
      if (called() && called() !== asked) {
        nameIn();
        if (body.text() !== saved) {
          clearTimeout(timer);
          timer = setTimeout(save, 0);
        }
      }
    }
    learn(made.note);
    aside.say(made.note);
    P.work?.find();
    forget(P.folder);
    if (P.beside) return P.beside.named(P.path);
    if (nowOpen() !== P) return nowOpen()?.redrawColumn?.(true);
    replace(P.noteUrl ? P.noteUrl(P.path) : toNote(P.path));
    P.redrawColumn(true);
  }
  /** Where the note belongs by the name it has now, or null when that is where it is. */
  function newPath() {
    if (!P.path) return null;
    if (!untitled && title.value === called()) return null;
    let name = title.value.trim().replace(/\s+/g, ' ');
    if (!name && untitled) name = suggestedName(body.text());
    else name = fileName(name);
    return !name || name === stem(P.path) ? null : [P.folder, name + /\.[a-z]+$/i.exec(P.path)[0]].filter(Boolean).join('/');
  }
  /** The name on the page is the name of the file, which cannot have every sign. While you write in it, it is yours,
   *  and so is a name you gave after the one that was asked for: it is next. */
  function sayName(asked = title.value, { whileFocused = false } = {}) {
    if (!P.path || title.value !== asked) return;
    const focused = document.activeElement === title;
    if (focused && (!whileFocused || titleEdited)) return;
    const real = called();
    if (title.value === real) return;
    const start = title.selectionStart, end = title.selectionEnd;
    const atEnd = focused && start === title.value.length && end === title.value.length;
    title.value = real;
    if (focused) {
      const pos = atEnd ? real.length : Math.min(start ?? real.length, real.length);
      const posEnd = atEnd ? real.length : Math.min(end ?? pos, real.length);
      title.setSelectionRange(pos, posEnd);
    }
    fit();
  }
  /** The name it has; nothing while that is only what the file had to be called. */
  const called = () => (P.path && !untitled ? stem(P.path) : '');
  let renameToastGen = 0;
  let pendingRenameTo = null;
  let dropPendingAlias = null;
  /** Gives the file its new name while you go on writing: the page is not drawn again. */
  async function rename(writing, { keepOnFail = false } = {}) {
    clearTimeout(timer);
    const before = P.path;
    const wasUntitled = untitled;
    await write(writing ? {} : { commitName: true });
    if (!keepOnFail && typingName()) return fit(); // you came back to the name while the words were being saved: it is taken when you leave it, or when the window closes
    if (writing && !before && untitled) return fit(); // the name was taken, or not given: the words you are at are not one yet
    const to = P.path && newPath(),
      asked = title.value;
    if (!to) {
      sayName(asked, { whileFocused: true });
      return fit();
    }
    const fromPath = P.path;
    const optimistic = !away;
    // Show the new name in the sidebar immediately (< 100 ms) when renaming the open note, rolling back if the server refuses.
    // When renaming in the background after leaving an untitled note, wait until the move and keeping-map update complete.
    let revertCol = optimistic ? renameInLevels(fromPath, to) : () => {};
    if (optimistic) {
      pendingRenameTo = to;
      nowOpen()?.redrawColumn?.(false);
    }
    let refused = false;
    let steppedBack = false;
    let done = null;
    const myToast = ++renameToastGen;

    const onStepBack = () => {
      if (steppedBack) return;
      steppedBack = true;
      revertCol();
      if (P.page.isConnected && document.activeElement !== title) {
        title.value = stem(fromPath);
        nameIn();
        fit();
      }
      nowOpen()?.redrawColumn?.(false);
      if (nowhere()) (P.page.isConnected ? title : nowOpen()?.page?.querySelector('.ns-title, .sheet'))?.focus({ preventScroll: true });
      const undo = async () => {
        if (refused || P.path !== to) return;
        if (P.page.isConnected) await write();
        const back = await api('POST', '/api/notes/move', {
          from: to,
          to: fromPath,
          updateLinks: true,
          ...(done?.undoId ? { undoId: done.undoId } : {}),
        });
        wasIn(fromPath, to, back.note?.title);
        lastWroteMoved(to, fromPath);
        renamed(place => newName(place, { from: to, to: fromPath }));
        P.path = fromPath;
        P.work?.find();
        if (back.followed) refresh().catch(e => console.error(e));
        const revNow = back.note || (await ask('/api/notes/file', { path: fromPath })).note;
        if (revNow?.title) syncNoteTitle(fromPath, revNow.title);
        const revRes = adopt(revNow, { schedule: P.page.isConnected });
        if (revRes === 'wait' && !later && P.page.isConnected) {
          later = true;
          afterYou(300, () => { later = false; if (!left) inTurn(catchUp); });
        }
        sameName(body.el, P);
        if (P.page.isConnected) {
          title.value = called();
          nameIn();
          fit();
          placed(false);
          emit('notes:changed');
          rule?.refresh()?.catch(() => {});
          ask('/api/notes/file', { path: fromPath }).then(({ note: full }) => {
            if (P.path === fromPath && P.page.isConnected) { learn(full); aside.say(full); }
          }).catch(() => {});
        } else {
          if (nowOpen()?.path === to) go(toNote(fromPath), { replace: true });
          else nowOpen()?.redrawColumn?.(true);
        }
        toast('Put back.');
        if (nowhere()) {
          if (P.page.isConnected && title.isConnected) title.focus({ preventScroll: true });
          else nowOpen()?.page?.querySelector('.ns-title, .sheet')?.focus({ preventScroll: true });
        }
      };
      inTurn(undo).catch(failed);
    };

    if (optimistic && !wasUntitled) {
      toast('Renamed.', 12000, { label: 'Step back', run: onStepBack });
    }

    renamingTo = to;
    try {
      markMovingAway(fromPath);
      done = await api('POST', '/api/notes/move', { from: fromPath, to, updateLinks: true, clientKey: draftKey, ...(wasUntitled ? { unique: true } : {}) });
      const dest = done.moved?.to || to;
      pendingRenameTo = null;
      dropPendingAlias = null;
      if (optimistic && dest !== to) {
        revertCol();
        revertCol = renameInLevels(fromPath, dest, done.note?.title);
      }
      wasIn(dest, fromPath, done.note?.title);
      lastWroteMoved(fromPath, dest);
      renamed(place => newName(place, { from: fromPath, to: dest }));
      if (!optimistic) revertCol = renameInLevels(fromPath, dest, done.note?.title);
      P.path = dest;
      P.work?.find();
      untitled = false;
      sayName(asked, { whileFocused: true });
      const now = done.note || (await ask('/api/notes/file', { path: dest })).note;
      if (now?.title) syncNoteTitle(dest, now.title);
      // What the file says now is taken over (a link to itself or its matching leading heading is renamed too),
      // laying any unsaved words over it when they touch different places.
      const res = adopt(now);
      if (res === 'wait' && !later) {
        later = true;
        afterYou(300, () => { later = false; if (!left) inTurn(catchUp); });
      }
      sameName(body.el, P);
      if (called() && called() !== asked) {
        nameIn();
        if (body.text() !== saved) {
          clearTimeout(timer);
          timer = setTimeout(save, 0);
        }
      }
      if (!steppedBack) {
        placed(false);
        emit('notes:changed');
        if (wasUntitled) {
          linksFollowed(done);
        } else {
          if (done.followed) refresh().catch(e => console.error(e));
          const more = (done.updatedBeyond || []).length,
            n = (done.updatedFiles || []).length + more;
          if (n && myToast === renameToastGen) {
            toast(n === 1 ? 'One link follows it.' : `${n} ${more ? 'pages' : 'notes'} link to it. Their links follow.`, 12000, { label: 'Step back', run: onStepBack });
          }
        }
        // Refresh margin/backlinks and project rules without delaying the visible rename.
        rule?.refresh()?.catch(() => {});
        ask('/api/notes/file', { path: dest }).then(({ note: full }) => {
          if (P.path === dest && P.page.isConnected) { learn(full); aside.say(full); }
        }).catch(() => {});
      }
    } catch (e) {
      refused = true;
      pendingRenameTo = null;
      dropPendingAlias?.();
      dropPendingAlias = null;
      revertCol();
      if (!keepOnFail && title.value === asked) {
        title.value = called();
        nameIn();
        await write();
      }
      fit();
      failed(e);
      placed(false);
      refused = true;
    } finally {
      renamingTo = null;
    }
    return !refused;
  }
  /** The name it had, before you wrote another. */
  function unnamed() {
    clearKeepalive();
    titleEdited = false;
    title.value = called();
    nameIn();
    fit();
  }
  title.addEventListener('focus', () => {
    if (title.value === called()) titleEdited = false;
  });
  title.addEventListener('input', () => { clearKeepalive(); titleEdited = true; nameEdited = true; fit(); nameIn(); });
  title.addEventListener('keydown', e => {
    if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 's') {
      e.preventDefault();
      e.stopPropagation();
      titleEdited = false;
      inTurn(() => rename(false));
      return;
    }
    const down = e.key === 'ArrowDown' && !e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey && (
      title.selectionStart === title.value.length ||
      (!title.value.slice(title.selectionEnd).includes('\n') && title.scrollHeight <= (parseFloat(getComputedStyle(title).lineHeight) || 32) * 1.6)
    );
    if (e.key === 'Enter' || down) {
      e.preventDefault();
      body.start(down ? { front: true } : undefined);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      unnamed();
      body.el.focus({ preventScroll: true });
    }
  });
  // By the time its turn comes you may be at the name again: half a name is not one, and it is taken when you leave it.
  const runRename = (writing, opts) => {
    const from = P.path, p = inTurn(() => (writing && titleEdited ? P.path && !untitled && write() : rename(writing, opts)));
    if (from && newPath()) trackRename('note:' + from, p);
    return p;
  };
  title.addEventListener('blur', () => {
    if (document.activeElement === title) return; // window lost focus (Alt+Tab): still in the name
    titleEdited = false;
    runRename(true);
  });
  let chosen = false, waitingForWords = false;
  const hints = () => ({ template: begun?.template, cast: P.cast });
  async function relocate(folder, automatic = false) {
    if (!P.path) { await lies(null, folder); return; }
    const from = P.path, to = folder ? folder + '/' + from.split('/').at(-1) : from.split('/').at(-1);
    try {
      markMovingAway(from);
      const done = await api('POST', '/api/notes/move', { from, to, clientKey: draftKey, ...(automatic ? {} : { filing: hints() }) });
      forget(); linksFollowed(done);
      await calledNow(done.moved.to);
      locationWord.draw(automatic);
    } catch (e) { toast(e.message); }
  }
  const locationWord = folderWord(() => P.folder, () => P.path, folder => {
    chosen = true;
    inTurn(async () => { await write(); await relocate(folder); });
  }, { beside: P.beside, fresh: !P.path, onOpenBar: f => P.showFolderInBar?.(f) });
  const rule = P.beside ? null : noteRule(P, () => rev);
  const worked = h('button', { type: 'button', class: 'ns-work', hidden: true, onmousedown: e => e.preventDefault(), onclick: () => P.work?.begin(), ...keyed('Alt K', 'Ask for work') }, 'Work');
  const inlineBacklinks = h('section', { class: 'ns-backlinks', 'aria-label': 'Linked from', hidden: true });
  const isNarrowBack = () => !P.beside && !P.side.offsetWidth;
  let marginIncomingOnly = false,
    backTotalCount = 0,
    backMarginCount = 0,
    backHasOut = false,
    backIntoClipped = false;
  const syncBackPressed = () => {
    const narrowOrBeside = P.beside || !P.side.offsetWidth;
    const useful = narrowOrBeside
      ? backTotalCount > 0
      : (marginIncomingOnly || (backHasOut && backMarginCount > 0 && backIntoClipped));
    backCount.hidden = !useful;
    const shownCount = narrowOrBeside || marginIncomingOnly || !backHasOut ? backTotalCount : backMarginCount;
    if (shownCount) backCount.textContent = shownCount === 1 ? '1 backlink' : `${shownCount} backlinks`;
    if (P.beside) return;
    backCount.setAttribute('aria-pressed', String(isNarrowBack() ? !inlineBacklinks.hidden : marginIncomingOnly));
  };
  let pendingInlineBacklinks = null;
  function fillInlineBacklinks() {
    if (!pendingInlineBacklinks) return;
    const { backlinks, days } = pendingInlineBacklinks;
    pendingInlineBacklinks = null;
    inlineBacklinks.replaceChildren(...backlinkList(backlinks, days, P.beside ? path => lead(path) : null, P.beside?.day ? d => P.beside.day(d) : null));
  }
  const backCount = h('button', {
    type: 'button',
    class: 'ns-back-count',
    hidden: true,
    'aria-pressed': P.beside ? null : 'false',
    onclick: () => {
      if (P.beside || !P.side.offsetWidth) {
        if (!P.beside) {
          inlineBacklinks.hidden = !inlineBacklinks.hidden;
          syncBackPressed();
        }
        if (!inlineBacklinks.hidden) {
          fillInlineBacklinks();
          inlineBacklinks.scrollIntoView({ block: 'nearest' });
          inlineBacklinks.querySelector('a')?.focus({ preventScroll: true });
        }
      } else {
        aside.openBacklinks();
      }
    },
  });
  P.onBacklinks = ({ count, marginCount = count, hasOut = false, clipped = false, backlinks, days, incomingOnly }) => {
    marginIncomingOnly = !!incomingOnly;
    backTotalCount = count || 0;
    backMarginCount = marginCount || 0;
    backHasOut = !!hasOut;
    backIntoClipped = !!clipped;
    if (count) {
      pendingInlineBacklinks = { backlinks, days };
      if (P.beside) {
        inlineBacklinks.hidden = false;
        fillInlineBacklinks();
      } else if (!inlineBacklinks.hidden) {
        fillInlineBacklinks();
      } else {
        inlineBacklinks.replaceChildren();
      }
    } else {
      pendingInlineBacklinks = null;
      inlineBacklinks.replaceChildren();
      inlineBacklinks.hidden = true;
    }
    syncBackPressed();
  };
  const scroll = h(
    'div',
    { class: 'ns scroller', 'data-held': P.beside ? null : 'note ' + P.path },
    h(
      'header',
      { class: 'ns-head' },
      heading,
      title,
      rule?.mark,
      backCount,
      locationWord.word,
      !P.beside && worked,
      !P.beside && h(
        'button',
        {
          type: 'button',
          class: 'nc-more',
          'aria-label': 'This note',
          'aria-haspopup': 'menu',
          'aria-expanded': 'false',
          onclick: e => {
            const button = e.currentTarget,
              asTemplate = kind => P.save().then(() => {
                const own = P.path && !NAMELESS.test(stem(P.path)) ? stem(P.path) : '';
                return useAsTemplate(kind, {
                  name: title.value.trim() || own,
                  content: body.text(),
                  ...(P.path ? { fromNote: P.path } : (begun?.startClosed || templateStartedClosed) ? { startClosed: true } : {}),
                });
              });
            const pickedForSplit = P.path ? pickedSlice(body) : null;
            openMenu(button, [
              ...(pickedForSplit ? [{ label: 'Make this a note of its own', act: () => runSplit(pickedForSplit) }] : []),
              ...(body.hasFront() ? [{ label: 'Properties', act: () => body.editFront() }] : []),
              ...(P.openBeside ? [{ label: 'Open beside', act: () => P.openBeside() }] : []),
              ...(P.work && worked.hidden ? [{ label: 'Ask for work', act: () => P.work.begin() }] : []),
              {
                label: 'Move',
                act: () => P.save().then(() => P.path && startMoving(P.path)),
              },
              ...rule.action(),
              ...(P.path ? [{ label: 'Earlier days', act: () => P.save().then(() => go(daysHref('memory/notes/' + P.path))) }] : []),
              {
                label: 'Use as a template',
                ...(held ? { note: 'Waiting for settings' } : {}),
                act: () => openMenu(
                  button,
                  KINDS.map(([kind, label]) => (
                    kind === 'book' && (closed || held || begun?.startClosed || templateStartedClosed)
                      ? { label, note: held ? 'Waiting for settings' : 'Cannot start closed', disabled: true }
                      : { label, act: () => asTemplate(kind) }
                  )),
                  { label: 'Use as a template' },
                ),
              },
              {
                label: 'Move to the trash',
                act: () => P.save().then(() => (P.path ? throwAway(P.path, toFolder(P.folder)) : go(toFolder(P.folder)))),
              },
            ], { label: 'This note' });
          },
        },
        arrow(),
      ),
    ),
    h('div', { class: 'ns-body' }, body.el, names),
    inlineBacklinks,
  );
  P.leaf.append(scroll);
  if (!P.beside && P.openBeside) {
    const onCtrlLink = e => {
      if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey || e.button) return;
      const a = e.target.closest?.(`a[href^="${HOME}/n/"]`);
      if (!a) return;
      e.preventDefault();
      e.stopPropagation();
      const [rawPath, qs] = a.getAttribute('href').slice(HOME.length + 3).split('?');
      P.openBeside(dec(rawPath), { at: qs ? new URLSearchParams(qs).get('at') : null });
    };
    scroll.addEventListener('click', onCtrlLink, true);
    P.side.addEventListener('click', onCtrlLink, true);
    P.stop.push(() => {
      scroll.removeEventListener('click', onCtrlLink, true);
      P.side.removeEventListener('click', onCtrlLink, true);
    });
  }
  // Its height is measured again whenever it has another width: a narrower window, or a word that has come to stand beside it.
  fit();
  let broad = title.clientWidth;
  const sized = new ResizeObserver(() => title.clientWidth !== broad && ((broad = title.clientWidth), fit()));
  sized.observe(title);
  P.stop.push(() => sized.disconnect());
  if (!P.beside) {
    const watchWidth = new ResizeObserver(() => {
      if (P.side.offsetWidth && !inlineBacklinks.hidden) inlineBacklinks.hidden = true;
      syncBackPressed();
    });
    watchWidth.observe(P.page);
    P.stop.push(() => watchWidth.disconnect());
  }
  document.fonts.ready.then(fit);
  const aside = margin(P, n, scroll, body.el, body.written),
    heads = outline(P.col, scroll, body, () => sameName(body.el, P));
  P.unfold = heads.draw;
  P.stop.push(heads.stop);
  function adoptSplitAnswer(after, expectedRev) {
    if (!after || !P.page.isConnected || P.path !== after.path) return;
    // If a newer save already completed while the split/undo was in flight, never step back over it.
    if (expectedRev != null && rev !== expectedRev) {
      P.follow?.();
      return;
    }
    const res = adopt(after, { schedule: true });
    if (res === 'merged' || res === 'same') {
      learn(after);
      aside.say(after);
    } else if (res === 'wait') {
      afterYou(400, () => {
        if (!left && P.page.isConnected && rev === expectedRev) inTurn(() => adoptSplitAnswer(after, expectedRev));
      });
    } else if (body.text() !== saved) {
      clearTimeout(timer);
      timer = setTimeout(save, 300);
    }
  }
  async function runSplit(slice) {
    if (!slice || !P.path) return;
    const wantedText = plainEnds(body.text()).slice(slice.start, slice.end);
    const attemptSplit = async () => {
      await P.save();
      if (!P.path || !P.page.isConnected) return null;
      const curSlice = relocateSlice(body.text(), slice, wantedText);
      if (!curSlice) throw new Error('The chosen text is no longer there.');
      const revBefore = rev;
      const done = await api('POST', '/api/notes/split', {
        path: P.path,
        start: curSlice.start,
        end: curSlice.end,
        title: curSlice.title,
        topHeading: curSlice.topHeading,
        ...(rev ? { expectedRev: rev } : {}),
      });
      return { done, revBefore, curSlice };
    };
    try {
      let res;
      try {
        res = await attemptSplit();
      } catch (err) {
        if (err?.status !== 409 || !P.page.isConnected || !P.path) throw err;
        if (P.follow) await P.follow();
        res = await attemptSplit();
      }
      if (!res) return;
      const { done, revBefore: revBeforeSplit, curSlice } = res;
      if (done.sourceNote && P.page.isConnected) {
        await inTurn(() => adoptSplitAnswer(done.sourceNote, revBeforeSplit));
      }
      forget(P.folder);
      nowOpen()?.redrawColumn?.(true);
      const count = (done.updatedFiles || []).length;
      const msg =
        `Moved to “${done.newNote?.title || curSlice.title || 'new note'}”.` +
        (count ? ` ${count === 1 ? 'One link follows.' : `${count} links follow.`}` : '');
      let stepped = false;
      toast(msg, 12000, {
        label: 'Step back',
        run: async () => {
          if (stepped) return;
          stepped = true;
          try {
            if (P.page.isConnected && P.path === done.sourceNote?.path) await P.save();
            const revBeforeUndo = rev;
            const back = await api('POST', '/api/notes/split/undo', { splitId: done.splitId });
            if (back.sourceNote && P.page.isConnected && P.path === back.sourceNote.path) {
              await inTurn(() => adoptSplitAnswer(back.sourceNote, revBeforeUndo));
            }
            forget(P.folder);
            nowOpen()?.redrawColumn?.(true);
            toast('Put back.');
          } catch (err) {
            stepped = false;
            failed(err);
          }
        },
      });
    } catch (err) {
      failed(err);
    }
  }
  if (!P.beside) {
    P.stop.push(attachSplitMenu(body, runSplit));
    const finder = attachNoteFind(scroll, body);
    P.stop.push(finder.destroy);
    P.key = e => {
      const k = e.key.toLowerCase();
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && k === 'f') {
        finder.open();
        return true;
      }
      if (finder.isOpen && (e.key === 'F3' || ((e.ctrlKey || e.metaKey) && !e.altKey && k === 'g'))) {
        finder.step(e.shiftKey ? -1 : 1);
        return true;
      }
      if ((e.ctrlKey || e.metaKey) && !e.altKey && (k === 'z' || k === 'y') && !body.isOpen() && !menuOpen() && !document.getElementById('main')?.inert && !e.target?.closest?.('.nt-beside')) {
        const t = e.target;
        const inField = t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));
        if (!inField || (t === title && !titleEdited)) {
          if (k === 'z' && !e.shiftKey) {
            if (!body.atFirst()) {
              body.undo(false);
              return true;
            }
          } else if (k === 'y' || (k === 'z' && e.shiftKey)) {
            if (body.canRedo?.()) {
              body.undo(true);
              return true;
            }
          }
        }
      }
      return false;
    };
    P.closeOne = () => {
      if (!finder.isOpen) return false;
      finder.close();
      return true;
    };
  }
  P.acceptPicture = saved => {
    if (!P.page.isConnected || !saved?.length) return false;
    n.embeds = [
      ...(n.embeds || []),
      ...saved.map(x => ({ raw: '![[' + x.target + ']]', target: x.target, resolvedPath: x.path })),
    ];
    body.insert(saved.map(x => `![[${x.target}]]`).join('\n\n'), { quiet: true });
    forget(P.folder);
    save();
    P.redrawColumn?.(true);
    return true;
  };
  P.stop.push(attachPictureDrop(scroll, {
    folder: () => P.folder,
    currentPath: () => P.path,
    mark: opts => body.mark(opts),
    onInserted(saved, opts) {
      n.embeds = [
        ...(n.embeds || []),
        ...saved.map(x => ({ raw: '![[' + x.target + ']]', target: x.target, resolvedPath: x.path })),
      ];
      body.insert(saved.map(x => `![[${x.target}]]`).join('\n\n'), opts);
      forget(P.folder);
      save();
      P.redrawColumn?.(true);
    },
    async onLeftInserted(saved) {
      try {
        if (kept) await kept.catch(() => {});
        const targetPath = P.path;
        if (!targetPath) {
          toast('The picture was saved, but the note was left before it was created.', 8000);
          return;
        }
        // If you came back to the same note before the upload finished, hand it to the live editor
        // instead of writing to disk behind its back (which would trigger a 409 "(yours)" copy).
        const curOpen = nowOpen();
        if (curOpen && curOpen !== P && curOpen.path === targetPath && curOpen.acceptPicture?.(saved)) {
          return;
        }
        const { note: latest } = await ask('/api/notes/file', { path: targetPath });
        const cur = latest?.content ?? '';
        const eol = cur.includes('\r\n') ? '\r\n' : '\n';
        const snippet = saved.map(x => `![[${x.target}]]`).join(eol + eol);
        const lead = !cur ? '' : cur.endsWith(eol + eol) ? '' : cur.endsWith(eol) ? eol : eol + eol;
        await api('PUT', '/api/notes/file', {
          path: targetPath,
          content: cur + lead + snippet,
          expectedMtimeMs: latest.mtimeMs,
          ...(latest.rev ? { expectedRev: latest.rev } : {}),
        });
        forget(parent(targetPath));
        emit('notes:changed', { words: false });
      } catch {
        toast('The picture was saved, but could not be added to the note you left.', 8000);
      }
    },
  }));
  P.words = body;
  if (!P.beside) {
    const local = nearbyNote({ api, store, toast }, P.page, () => !closed && P.path && { ref: 'note:' + P.path, text: body.text().replace(/\r\n?/g, '\n') }, ({ paragraph }) => {
      const top = paragraph == null ? body.el.getBoundingClientRect().top : body.topAt(paragraph);
      if (top == null) return;
      const side = P.side.getBoundingClientRect(), view = scroll.getBoundingClientRect();
      return { host: P.side, watch: P.side, left: side.left, width: side.width, top,
        start: Math.max(side.top, view.top), end: Math.min(side.bottom, view.bottom) - 24, taken: P.side.querySelectorAll('.mg > :not(svg), :scope > :not(.mg, .nearby-note)') };
    });
    P.stop.push(local.destroy);
    // Work asked of an agent on this note, and what came back of it (team/noted.js).
    Promise.all([import('../../team/noted.js'), import('../ask.js'), import('../page.js')]).then(([team, { agentsHere, answerHere }, { agentGloss }]) => {
      if (left || !P.page.isConnected) return;
      P.work = team.makeNoted({ answer: answerHere, api, col: P.col, body, scroll, path: () => P.path, save: () => P.save(), follow: async () => { await P.follow(); await aside.refresh().catch(() => {}); }, belongs: yes => { worked.hidden = !yes; }, home: () => (worked.hidden ? body.el : worked), agentsHere, agentName, gloss: agentGloss, store, slot, coming, go, say: (text, act) => toast(text, act ? 9000 : 5000, act && { label: act.word, run: act.fn }) });
      P.stop.push(P.work.destroy, on('elsewhere', ({ changes }) => (!changes || changes.some(c => c.kind === 'asked')) && P.work.load()));
    }, () => {});
  }
  if (!P.beside && justMade(P.path)) body.start();
  P.leave = () => (document.activeElement === title ? unnamed() : body.close()); // Esc, wherever you are in it
  if (!P.path) {
    if (prefilledName) body.start();
    else {
      title.focus({ preventScroll: true });
      title.select();
    }
  }
  /** To a heading or a block of this note. */
  function arrive(at) {
    const t = placeIn(body.el, body.text(), at);
    for (let c = t; (c = c?.closest(':is(.md-call, .md-details).is-folded')); c = c.parentElement) c.querySelector('.md-call-toggle').click(); // what you came for is not folded away
    if (t) t.scrollIntoView({ block: at.startsWith('^') ? 'center' : 'start' });
    if (t && at.startsWith('^')) {
      t.classList.add('arrived'); // in the middle of the page nothing else says which it is
      setTimeout(() => t.classList.remove('arrived'), 1400);
    }
  }
  const isEmptyDraft = () =>
    madeHere && untitled && P.path && NAMELESS.test(stem(P.path)) && !fileName(title.value) && !body.text().trim();
  /** Discards an unnamed draft created in this session if left completely empty on exit. */
  async function discardEmpty() {
    if (!isEmptyDraft() || body.text() !== saved) return;
    const qs = new URLSearchParams({ path: P.path });
    if (rev) qs.set('expectedRev', rev);
    else if (mtime != null) qs.set('expectedMtimeMs', String(mtime));
    try {
      await api('DELETE', '/api/notes/file?' + qs.toString());
      const folder = P.folder;
      P.path = null;
      saved = '';
      mtime = null;
      rev = null;
      forget(folder);
      nowOpen()?.redrawColumn?.(true);
    } catch { /* changed elsewhere or already gone: leave it untouched */ }
  }
  guardAutoScroll(220);
  if (!recall(scroll)) {
    if (at) arrive(at);
    else if (!P.beside && P.path) {
      const spot = savedNoteScroll(P.path);
      if (spot && spot.top > 0) putBack(scroll, spot);
    }
  }
  let scrollTimer = 0;
  if (!P.beside) {
    scroll.addEventListener('scroll', () => {
      if (!P.path) return;
      clearTimeout(scrollTimer);
      scrollTimer = setTimeout(() => P.path && scroll.isConnected && saveNoteScroll(P.path, inSight(scroll)), 200);
    }, { passive: true });
  }
  P.stop.push(() => {
    clearTimeout(scrollTimer);
    if (!P.beside && P.path && scroll.isConnected) saveNoteScroll(P.path, inSight(scroll));
    clearTimeout(timer);
    body.close();
    body.destroy();
    const last = async () => {
      await save();
      if (isEmptyDraft()) await inTurn(discardEmpty);
      else if (untitled || newPath()) await inTurn(() => rename(false)); // it takes its name from its first line or what was typed
      left = true;
      if (safe()) finish(); // or it goes on trying, and the window waits for it
    };
    away = true;
    kept = last();
    if (P.path) {
      const b1 = leaves(P.path, page);
      if (pendingRenameTo && pendingRenameTo !== P.path) {
        const aliasPath = pendingRenameTo;
        const b2 = leaves(aliasPath, page);
        dropPendingAlias = () => {
          // Drop only the optimistic target alias if the in-flight rename failed, keeping P.path registered.
          b2();
          back = leaves(P.path, page);
        };
        back = () => { b1(); b2(); };
      } else {
        back = b1;
      }
    }
    return kept;
  });
  let kept = null; // settled when its last words were sent, once you have left
  /** What the page is to one that is opened in its place (keeping.js). */
  const page = {
    still: () => kept.then(() => busy),
    busy: () => under > 0,
    give() {
      clearTimeout(timer);
      const over = safe() ? null : { text: body.text(), saved, mtime, rev, untitled };
      saved = body.text();
      finish();
      return over;
    },
  };
  if (mine) save();
  const safe = () => (P.path ? body.text() === saved : blank(body.text()) && (!fileName(title.value) || (prefilledName && !nameEdited)));
  const done = keeps(() =>
    inTurn(async () => {
      clearTimeout(timer);
      const named = await rename(false, { keepOnFail: true });
      if (named === false) return false;
      if (isEmptyDraft()) {
        await discardEmpty();
        return safe();
      }
      return safe();
    }),
  );
  /* The window closes or hides: the last words go with it, or it waits for them. */
  const flushLeaving = (e, { allowPrompt = false } = {}) => {
    const text = body.text();
    const renamedTo = P.path && !renamingTo && newPath();
    if (safe() && (sent === null || sent === text) && !renamedTo) {
      if (isEmptyDraft() && P.path && keepaliveSent !== 'DELETE:' + P.path) {
        keepaliveSent = 'DELETE:' + P.path;
        const qs = new URLSearchParams({ path: P.path });
        if (rev) qs.set('expectedRev', rev);
        else if (mtime != null) qs.set('expectedMtimeMs', String(mtime));
        fetch('/api/notes/file?' + qs.toString(), { method: 'DELETE', keepalive: true }).catch(() => {});
      }
      return; // words you took back while they were on their way would be there again
    }
    const older = under; // what is on its way holds fewer words than this, so these cannot follow it blindly
    clearTimeout(timer);
    if (!P.path) {
      const name = fileName(title.value);
      if (blank(text) && (!name || (prefilledName && !nameEdited))) return;
      const payload = {
        folder: P.folder,
        title: name,
        ...(name ? { unique: true } : {}),
        content: text,
        clientKey: draftKey,
        ...((begun?.startClosed || templateStartedClosed) ? { startClosed: true } : {}),
        ...(chosen || (prefilledName && P.folder) ? { filing: hints() } : { sortInto: true, project: P.project, ...hints() }),
      };
      const bodyStr = JSON.stringify(payload);
      const sig = 'POST:' + P.folder + ':' + name + ':' + text;
      if ((!late || !allowPrompt) && utf8Len(bodyStr) < 60000) {
        if (keepaliveSent !== sig) {
          keepaliveSent = sig;
          fetch('/api/notes/file', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: bodyStr, keepalive: true }).catch(() => {});
        }
      } else {
        save();
      }
      if (allowPrompt && e) e.preventDefault();
      return;
    }
    const targetPath = P.path;
    const needBody = !safe() || (sent !== null && sent !== text);
    if (needBody) {
      if (older && allowPrompt) {
        save();
        if (e) e.preventDefault();
        return;
      }
      const last = JSON.stringify({
        path: targetPath,
        content: text,
        expectedMtimeMs: mtime,
        ...(rev ? { expectedRev: rev } : {}),
        ...(sent !== null && sent !== saved ? { priorContent: sent } : {}),
        saveKey: saveKeyFor(text),
        closed: closed || Boolean(begun?.startClosed || templateStartedClosed),
        ...((begun?.startClosed || templateStartedClosed) && !closed && text.trim() ? { startClosed: true } : {}),
        beside: true, // when it changed somewhere else, nobody is here any more to keep yours
        clientKey: draftKey,
        ...(renamedTo ? { moveTo: renamedTo, updateLinks: true, ...(untitled ? { moveUnique: true } : {}) } : {}),
      });
      const canKeepalive = (!late || !allowPrompt) && utf8Len(last) < 60000;
      if (canKeepalive) {
        const sig = putSig(targetPath, renamedTo, text);
        if (keepaliveSent !== sig) {
          keepaliveSent = sig;
          fetch('/api/notes/file', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: last, keepalive: true }).catch(
            () => {},
          );
        }
      } else {
        save();
        if (allowPrompt && e) e.preventDefault();
      }
      return;
    }
    if (renamedTo) {
      const moveSig = 'MOVE:' + P.path + ':' + renamedTo;
      if (keepaliveSent !== moveSig) {
        keepaliveSent = moveSig;
        fetch('/api/notes/move', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ from: P.path, to: renamedTo, updateLinks: true, clientKey: draftKey, ...(untitled ? { unique: true } : {}) }),
          keepalive: true,
        }).catch(() => {});
      }
    }
  };
  const onBeforeUnload = e => flushLeaving(e, { allowPrompt: true });
  const onPageHide = e => flushLeaving(e, { allowPrompt: false });
  const onVis = () => {
    if (document.visibilityState !== 'hidden') return;
    const holdingName = typingName();
    const renamedTo = !holdingName && P.path && !renamingTo && newPath();
    if (!safe() || renamedTo) {
      clearTimeout(timer);
      const text = body.text();
      const targetPath = P.path;
      const sig = P.path
        ? (safe() && renamedTo ? 'MOVE:' + P.path + ':' + renamedTo : putSig(targetPath, renamedTo, text))
        : 'POST:' + P.folder + ':' + (holdingName ? suggestedName(text) : fileName(title.value)) + ':' + text;
      if (keepaliveSent === sig || visKeepaliveSent === sig) return;
      if (renamedTo) runRename(false, { keepOnFail: true });
      else save({ keepalive: !holdingName });
    }
  };
  addEventListener('beforeunload', onBeforeUnload);
  addEventListener('pagehide', onPageHide);
  document.addEventListener('visibilitychange', onVis);
  const stopHover = attachLinkHover(body.el, scroll);
  function finish() {
    stopHover();
    done();
    back?.();
    removeEventListener('beforeunload', onBeforeUnload);
    removeEventListener('pagehide', onPageHide);
    document.removeEventListener('visibilitychange', onVis);
  }
}
/** A drawing takes the whole table. False when it cannot be read: then it is a note like any other. */
const asDrawing = (P, n) => import('./drawing-page.js').then(m => !P.page.isConnected || m.drawingPage(P, n, { saveCopy: saverOf(P) }), () => false);
const saverOf = P => async () => {
    try {
      const got = await fetch(raw(P.path));
      if (!got.ok) throw new Error('This file could not be read.');
      const url = URL.createObjectURL(await got.blob());
      h('a', { href: url, download: P.path.split('/').pop() }).click();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    } catch (e) {
      failed(e);
    }
  };
const CODE_TEXT = /\.(py|json|jsonc|js|mjs|cjs|ts|tsx|jsx|css|scss|less|html|htm|xml|yaml|yml|toml|ini|cfg|conf|sh|bash|zsh|ps1|sql|r|rb|go|rs|c|h|cc|cpp|hpp|java|kt|swift|lua|tex|bib|log|diff|patch)$/i;
const MAX_CODE_BYTES = 512 * 1024;
/** Anything that is not a note: a picture, a readable code/data file, or its name and a way to have it. */
function file(P, n) {
  const name = P.path.split('/').pop(),
    save = saverOf(P);
  const only = head => h('div', { class: 'mind-empty' }, h('p', head ? { role: 'heading', 'aria-level': '1' } : null, name), b('Save a copy', save, 'main big'));
  if (!/\.(pdf|canvas|excalidraw)$/i.test(name)) P.leaf.append(h('h1', { class: 'sr-only' }, name)); // these have their heading in sight
  let turns = P.leaf; // what the margin moves with
  if (/\.pdf$/i.test(name)) {
    const leaf = turns = h('div', { class: 'ns scroller is-pdf', tabindex: '0', 'aria-label': name }, h('div', { class: 'ns-head' }, h('h1', { class: 'ns-title' }, stem(name).replace(/\.pdf$/i, '')), b('Save a copy', save)));
    P.leaf.append(leaf);
    import('./pdf.js').then(m => m.pages(P, raw(P.path), leaf)).then(
      el => el && leaf.append(el),
      () => P.page.isConnected && leaf.replaceWith(only(true)),
    );
  } else if (/\.canvas$/i.test(name)) {
    import('./canvas.js')
      .then(m => P.page.isConnected && m.canvasView(P, n, { saveCopy: save, raw, picture }))
      .catch(() => {
        if (!P.page.isConnected) return;
        P.leaf.append(only(true));
        margin(P, n, turns, null);
      });
    return;
  } else if (/\.base$/i.test(name)) {
    const leaf = (turns = h('div', { class: 'ns scroller is-pdf', tabindex: '0', 'aria-label': name })),
      ctx = { tag: t => h('button', { type: 'button', class: 'md-tag', onclick: () => P.seek('#' + t) }, '#' + t), address: (href, kids) => (/^(https?|mailto):/i.test(href) ? h('a', { href, target: '_blank', rel: 'noreferrer noopener' }, kids) : h('span', null, kids)), link: (_, shown) => shown, embed: target => renderEmbed(target, '', { P, currentPath: P.path, resolveLocal: () => null, baseCtx: ctx }), tick() {} };
    P.leaf.append(leaf);
    Promise.all([fetch(raw(P.path)), import('./base.js')]).then(async ([got, m]) => {
      if (!got.ok) throw new Error();
      const text = await got.text(),
        shown = h('div', { class: 'md-embed', 'data-kind': 'shown' }, m.base(text, { self: P.path, ctx })),
        words = h('pre', { hidden: true }, h('code', null, text)),
        turn = b('Text', () => {
          words.hidden = !words.hidden;
          shown.hidden = !words.hidden;
          turn.setAttribute('aria-pressed', String(!words.hidden));
        }, '', { 'aria-pressed': 'false' });
      shown.again = async () => {
        const now = await fetch(raw(P.path)).then(x => (x.ok ? x.text() : null)).catch(() => null);
        if (now === null) return;
        words.firstChild.textContent = now;
        shown.firstChild.again(now);
      };
      leaf.append(h('div', { class: 'ns-head' }, h('h1', { class: 'ns-title' }, called(name)), turn, b('Save a copy', save)), h('div', { class: 'sheet' }, shown, words));
    }).catch(() => P.page.isConnected && leaf.replaceWith(only()));
  } else if (/\.excalidraw$/i.test(name)) {
    fetch(raw(P.path))
      .then(got => (got.ok ? got.text() : Promise.reject()))
      .then(text => asDrawing(P, { ...n, content: text }))
      .catch(() => false)
      .then(shown => shown || !P.page.isConnected || (P.leaf.append(only(true)), margin(P, n, turns, null)));
    return;
  } else if (SOUND.test(name) || FILM.test(name) || VALUES.test(name)) {
    const leaf = (turns = h('div', { class: 'ns scroller is-pdf', tabindex: '0', 'aria-label': name }, h('div', { class: 'ns-head' }, h('h1', { class: 'ns-title' }, stem(name).replace(/\.\w+$/, '')), b('Save a copy', save))));
    P.leaf.append(leaf);
    if (VALUES.test(name)) {
      const read = () => fetch(raw(P.path)).then(got => (got.ok ? got.text() : Promise.reject()));
      let shown, was;
      const first = read()
        .then(text => tableOf((was = text), name))
        .catch(() => h('p', { class: 'md-embed-lost' }, 'This file could not be read.'))
        .then(el => leaf.append((shown = el)));
      // Written in another program while it is open here: it follows. A file that is gone, or empty while it is written anew, leaves it as it is.
      P.follow = async () => {
        await first;
        const now = await read().catch(() => '');
        if (!now || now === was) return;
        const expanded = shown?.dataset?.all === '1';
        const focused = Boolean(shown?.contains(document.activeElement));
        const wasMore = Boolean(document.activeElement?.matches?.('.md-more'));
        const scrollLeft = shown?.scrollLeft || 0;
        const scrollTop = leaf.scrollTop;
        const next = tableOf((was = now), name, { all: expanded });
        shown.replaceWith(next);
        shown = next;
        if (scrollLeft) next.scrollLeft = scrollLeft;
        leaf.scrollTop = scrollTop;
        if (focused) ((wasMore && next.querySelector('.md-more')) || next).focus({ preventScroll: true });
      };
    }
    else leaf.append(player(raw(P.path), name, P.stop));
  } else if (PICTURE.test(name)) {
    P.leaf.append(h('div', { class: 'ns-file' }, picture(P.path, { alt: name })));
  } else if (CODE_TEXT.test(name)) {
    let was = '';
    const code = h('code');
    const pre = h('pre', { class: 'ns-code', dir: 'ltr' }, code);
    const copy = b('Copy', () => navigator.clipboard?.writeText(was).then(() => toast('Copied.'), () => failed(new Error('Could not copy.'))));
    const leaf = (turns = h('div', { class: 'ns scroller is-pdf', tabindex: '0', 'aria-label': name }, h('div', { class: 'ns-head' }, h('h1', { class: 'ns-title' }, name), copy, b('Save a copy', save)), pre));
    P.leaf.append(leaf);
    const read = async () => {
      const got = await fetch(raw(P.path), { cache: 'no-store' });
      if (!got.ok) throw new Error();
      const len = Number(got.headers.get('content-length') || 0);
      if (len > MAX_CODE_BYTES) return null;
      const text = await got.text();
      if (text.length > MAX_CODE_BYTES || text.includes('\0')) return null;
      return text;
    };
    const first = read()
      .then(text => {
        if (!P.page.isConnected) return;
        if (text === null) return leaf.replaceWith(only(true));
        code.textContent = was = text;
      })
      .catch(() => P.page.isConnected && leaf.replaceWith(only(true)));
    P.follow = async () => {
      await first;
      if (!pre.isConnected) return;
      const now = await read().catch(() => undefined);
      if (now === undefined || now === was) return;
      if (now === null) {
        leaf.replaceWith(only(true));
        return;
      }
      code.textContent = was = now;
    };
  } else P.leaf.append(only());
  margin(P, n, turns, null);
}
