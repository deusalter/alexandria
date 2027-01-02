/* The frame around every place: the head, drawing the open place, and starting the app.
   What a place must provide, and what it is given, is in docs/PLACES.md. */
import { goOnAdding } from './adding.js';
import { A, api } from './archive.js';
import { askOnRedraw, askOpen, takeUp } from './ask.js';
import { on } from './bus.js';
import { commands, run, keyed } from './commands.js';
import { h, inPage, pageAll, pageOne, pageRoots, twin } from './dom.js';
import { move } from '../reader/margin.js';
import { addEverywhere } from './everywhere.js';
import { facesHere } from './faces.js';
import { fullscreen, startFullscreen } from './fullscreen.js';
import { hand } from './hand.js';
import { clearPlaceKeys, onKey } from './keys.js';
import { renewGuide } from './guide.js';
import { putBack, remember, seedHeld } from './in-sight.js';
import { menuOpen } from './menu.js';
import { dress, fetchRest, fetchScreen, screen } from './loader.js';
import { comes } from './mind/travel.js';
import { drawFurniture } from './page.js';
import { announce, breathing, clearToastOnSurface, nothing } from './pieces.js';
import { places } from './places/index.js';
import { dayOf, opensHere } from './morning.js';
import { PLACES, back, go, goPlace, parse, placeName, push, replace, savedScroll, standing, startRouter, trail } from './router.js';
import { placeOf } from './where.js';
import { fitScale, textZoom } from './scale.js';
import { state } from './state.js';
import { store } from './store.js';
import { placesFollow } from './went.js';
import { decorate, drew, lightFor, slot, coming as comingSlot, themeOrder, themes, wear } from './themes.js';
import { warmTitles } from './search.js';
import { abortTrial, isTrying, wireTrialRenderer } from './try-look.js';
import { drawUnsent, startUnsent } from './unsent.js';
import { dismissRailPeek, drawRailContext, initRail, isLeft, syncRailHighlight, syncRailState } from './rail.js';
import { watchVersions } from './versions.js';
import { drawWays, paintWays, wireWays } from './ways.js';

// ---------- the bar ----------
// Whatever a theme's faces do, the bar fits: it is measured as drawn and takes the first step that holds (bar.css).
function fitHead() {
  const html = document.documentElement, head = document.getElementById('head');
  if (isLeft()) {
    delete html.dataset.hangs; delete html.dataset.lines; delete html.dataset.bar;
    html.style.removeProperty('--bar-h');
    syncRailState();
    return;
  }
  const last = document.getElementById('to-settings'), room = el => parseFloat(getComputedStyle(el).paddingRight);
  delete html.dataset.hangs; delete html.dataset.lines;
  html.style.removeProperty('--bar-h');
  const ends = el => !el || el.getBoundingClientRect().right - room(el) <= head.clientWidth - room(head) + 1;
  const fits = () => {
    const stamp = document.getElementById('stamp'), tools = document.getElementById('tools');
    const clear = stamp.hidden || html.hasAttribute('data-hangs') || stamp.getBoundingClientRect().right <= tools.getBoundingClientRect().left + 1;
    return clear && ends(last) && ends(document.getElementById('places').lastElementChild);
  };
  // Where you can go and what you can do stand further from each other than any two words of either.
  const near = () => document.getElementById('stamp').hidden && !html.dataset.lines && document.getElementById('tools').getBoundingClientRect().left - document.getElementById('places').getBoundingClientRect().right < 2 * parseFloat(getComputedStyle(document.querySelector('.place.apart')).marginLeft);
  const some = () => {
    for (let step = 0; step <= 5; step++) { html.dataset.bar = step; if (fits() && (step || !near())) return true; }
    if (!document.getElementById('stamp').hidden) { html.dataset.hangs = ''; return fits(); }
  };
  if (innerWidth < 800 * textZoom()) html.dataset.lines = 2;
  if (some()) return;
  if (!html.dataset.lines && textZoom() <= 1.25) { delete html.dataset.hangs; html.dataset.lines = 2; if (some()) return; } // more than one line can hold
  if (html.dataset.lines) { html.dataset.lines = 'bare'; if (fits()) return; } // its name gives way to what you can do
  if (textZoom() > 1.25 || document.body.style.getPropertyValue('--f-label')) {
    delete html.dataset.hangs; delete html.dataset.lines;
    html.dataset.bar = 6;
    html.style.setProperty('--bar-h', head.offsetHeight + 'px');
  }
}

const FOUND = 'graph'; // a space before it: what you read, write and note, and what is found in it
const put = (el, given) => { for (const k in given) el.setAttribute(k, given[k]); };
function drawHead({ light = false } = {}) {
  const owned = placeOf(state.route, { trail }), bar = document.getElementById('places');
  const here = (el, on) => { if (!el || on === el.hasAttribute('aria-current')) return; el.classList.toggle('here', on); if (on) el.setAttribute('aria-current', 'page'); else el.removeAttribute('aria-current'); };
  document.documentElement.dataset.place = owned || '';
  // The places stand there for good, so the keyboard stays on the one it is on, whatever is drawn.
  if (!bar.firstElementChild) bar.append(
    h('a', {
      href: '#morning',
      class: 'rail-morning',
      'aria-label': 'Morning',
      onclick: e => { if (e.button || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return; e.preventDefault(); go('#morning'); },
    }, 'Morning'),
    ...PLACES.map(p => h('a', {
      href: '#' + p.id,
      class: 'place' + (p.id === FOUND ? ' apart' : ''),
      ...keyed(p.key, p.name),
      'aria-label': p.name,
      onclick: e => { if (e.button || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return; e.preventDefault(); goPlace(p.id); },
    }, p.name)),
  );
  const placeLinks = bar.querySelectorAll('.place');
  PLACES.forEach((p, i) => here(placeLinks[i], p.id === owned));
  here(bar.querySelector('.rail-morning'), owned === 'morning');
  here(document.getElementById('ask'), owned === 'ask');
  here(document.getElementById('to-settings'), owned === 'settings');
  here(document.querySelector('#head .wordmark'), owned === 'morning');
  drawWays();
  const title = placeName(state.route);
  document.title = title ? title + ' — Alexandria' : 'Alexandria';
  drawUnsent();
  fitHead();
  if (light) syncRailHighlight();
  else drawRailContext();
}

// ---------- drawing a place ----------
/** What every place is given besides its host and its address. */
const ctx = {
  go, replace, push, back, onKey,
  furniture: drawFurniture,
  /** Draws the open place once more, now that what it waited for is here, where it was to be scrolled to. */
  again: () => render({ restore: landing }),
};
let landing = null, booted = false, coming = false; // where the last drawing was to be scrolled to
let landed = null; // until the frame after that: whether you are where it put you, which may be short of there
let lateScroll = null; // observer waiting for an async list scroller to fill on Back/Forward
let named = ''; // the place last said

function neededSlots(name) {
  const out = [];
  if (name !== 'graph') out.push(comingSlot('ornament'));
  if (name === 'library' || name === 'morning' || name === 'sources') out.push(comingSlot('shelf'));
  if (name === 'reader' || name === 'studio') out.push(comingSlot('furniture'));
  return out.filter(Boolean);
}

function drawOrnament() {
  const ornament = document.getElementById('ornament'); ornament.innerHTML = '';
  const surface = state.route.surface, light = state.light, theme = state.theme;
  const wait = comingSlot('ornament');
  if (wait) {
    wait.then(() => { if (state.theme === theme && state.route.surface === surface) { ornament.innerHTML = ''; slot('ornament', ornament, { surface, light: state.light }); } }, () => {});
    return;
  }
  slot('ornament', ornament, { surface, light });
}
function leave(main) {
  if (state.place && state.place.destroy) try { state.place.destroy(); } catch (e) { console.error(e); }
  state.place = null;
  state.about = null;
  clearPlaceKeys();
  // Drawings give their memory back, but for those that are kept: they come back as they are.
  for (const x of [...main.childNodes]) if (!x.matches?.('.dl-dock')) {
    if (!x.matches?.('.reader-place') && x.querySelectorAll) for (const c of x.querySelectorAll('canvas')) if (!c.closest('.m-washes, [data-kept]')) { c.width = 0; c.height = 0; }
    x.remove();
  }
}
let backgroundStarted = false;
function startBackground() {
  if (backgroundStarted || document.body.classList.contains('in-preview')) return;
  backgroundStarted = true;
  takeUp().catch(e => console.error(e));
  goOnAdding();
  if (store.get('ten.coming', []).length) import('./places/classics.js').then(m => m.goOnWithTheTen()).catch(() => { /* at the next start */ }); // those of the ten that had not come when the window closed
  renewGuide();
}
// Leave the first frame and its entrance to the page. This also runs if
// the first place could not load and we showed the retry button instead.
async function afterOpening(runs = []) {
  if (document.body.classList.contains('in-preview')) return;
  startBackground();
  await Promise.allSettled(runs.map(run => run.finished));
  await new Promise(requestAnimationFrame);
  const idle = fn => (window.requestIdleCallback ? window.requestIdleCallback(fn, { timeout: 600 }) : requestAnimationFrame(fn));
  idle(watchVersions);
  if (window.requestIdleCallback) window.requestIdleCallback(warmTitles);
}

/** A page is seen when its faces are here, and the first one when its words are too, with the bar: nothing then changes its shape before your
    eyes. It is there meanwhile, with the keyboard in it, and nothing holds it longer than a moment. */
let seeing = 0;
async function whole(main, ornament, another) {
  const root = document.documentElement, first = root.hasAttribute('data-first');
  if (!first && !another) return; // the page you are on, drawn again, never goes away for it
  const mine = ++seeing, all = [main, ornament];
  const arriving = Promise.resolve(state.place.arriving).catch(() => {}), within = ms => new Promise(r => setTimeout(r, ms));
  if (first) {
    if (state.place.late) return; // drawn again when it is here
    await Promise.race([
      arriving.then(() => facesHere(600)).then(() => (document.fonts.status === 'loading' ? new Promise(requestAnimationFrame).then(() => facesHere(200)) : null)),
      within(900),
    ]);
    if (mine !== seeing || !root.hasAttribute('data-first')) return; // drawn again meanwhile, which sees to it
    fitHead(); delete root.dataset.first;
    startBackground();
  } else {
    void main.offsetWidth;
    const held = document.fonts.status === 'loading' || Boolean(state.place.arriving), runs = comes(...all);
    all.forEach(el => el.classList.toggle('unseen', held && !runs.length));
    if (!held) return;
    runs.forEach(run => run.pause()); // where it begins nothing of the page is seen yet
    await Promise.race([arriving, within(250)]); await facesHere(250);
    if (mine !== seeing) return runs.forEach(run => run.cancel());
    all.forEach(el => el.classList.remove('unseen')); runs.forEach(run => run.play());
    return;
  }
  afterOpening(comes(...all));
}
let drawing = 0, rested = false, drawn = null; // drawn: the screen that stands now
/** A screen or a theme that is not here yet. The screen you left goes at once; the one you are on stays as it is.
    Gives the moment everything has been drawn, the screen's own words too. */
function whenHere(main, name, coming, options) {
  const mine = drawing, from = options.from || document.activeElement; // what had the keyboard when the place was asked for
  // Said now, with what is being said (an answer and the page it opens): later it would cut that off.
  // If focus already rests on #head's own link for this place, drawHead() marking aria-current="page" will speak it once.
  const routeName = placeName(state.route);
  const fromOwnsRoute = Boolean(
    from && from.getAttribute?.('aria-current') !== 'page'
    && document.getElementById('head')?.contains(from)
    && (from.getAttribute('aria-label') || from.textContent || '').trim() === routeName
  );
  const said = options.said || (breathing() && !options.keepScroll && !fromOwnsRoute);
  if (said && !options.said) announce(routeName);
  const done = coming.then(() => {
    if (mine !== drawing) return;
    render({ ...options, waited: true, from, said: said || fromOwnsRoute });
    return state.place.arriving;
  }, async e => {
    console.error(e);
    // Whether the server is away or only this page did not come.
    const there = await fetch('icon.png', { method: 'HEAD', cache: 'no-store', signal: AbortSignal.timeout(800) }).then(r => r.ok, () => false);
    if (mine !== drawing) return;
    if (document.documentElement.hasAttribute('data-first')) {
      delete document.documentElement.dataset.first; // what went wrong is seen
      afterOpening();
    }
    const asking = main.querySelector(':scope > .dl-dock'); // a question beside the place stays, with what you have typed in it
    const says = there ? 'This page could not be opened.' : 'Could not reach the local server.', again = () => { render({ ...options, retrying: true, from, said }); };
    const stood = main.querySelector(':scope > .err');
    if (stood?.querySelector('h1')?.textContent !== says) {
      for (const x of [...main.childNodes]) if (x !== asking) x.remove();
      const el = nothing(says, h('button', { type: 'button', class: 'primary', onclick: again }, 'Try again'));
      el.classList.add('err'); main.prepend(el); announce(says);
    }
    setTimeout(() => { if (mine === drawing) again(); }, 2000); // the server may only have been away; what it says stays meanwhile
  });
  if (drawn !== name) { if (!options.retrying) leave(main); clearToastOnSurface(name); drawn = null; state.place = { late: true, arriving: done }; drawHead(); }
  return done;
}
/** A field of yours has the keyboard, or you are pressing something, or words stand in a field that nothing keeps until you send them
    (data-unsent). A question stands beside the place, and is seen to in ask.js. */
const FIELD = ':is(textarea, input:is(:not([type]), [type=text], [type=search], [type=url], [type=number], [type=date], [type=time]), [contenteditable]:not([contenteditable=false]))';
const unsent = () => pageAll('[data-unsent]').some(x => x.value.trim() && x.checkVisibility());
const atWork = () => { const at = document.activeElement; return !!pageOne(':active') || (inPage(at) && !!at.matches(FIELD) && !at.closest('.dlg, [data-ready]')) || unsent(); };
let waiting = 0;
/** Something you did not ask for yourself draws the place again: another light or theme, an agent, words that came. The colours change at once.
    The rest waits as long as you write in a field of it: drawn again, it would lose the caret, and what you go on typing. */
function drawAgain({ keepScroll = true } = {}) {
  const at = document.activeElement, was = at === document.body && lost ? lost.was : at;
  lost?.stop();
  const later = render({ keepScroll, waits: true });
  if (later) later.then(() => keepKeyboard(was)); else keepKeyboard(was);
}
/** Gives the keyboard back to what had it before the place was drawn again. */
function keepKeyboard(was) {
  if (!was || was.isConnected) return;
  const back = late => { if (document.activeElement === document.body) twin(was)?.focus({ preventScroll: !late }); return document.activeElement !== document.body; };
  if (back()) return;
  // A list that comes a moment after its place is waited for, unless you go somewhere yourself.
  lost?.stop();
  const watch = new MutationObserver(() => { if (back(true)) lost?.stop(); }), enough = setTimeout(() => lost?.stop(), 5000);
  lost = { was, stop() { watch.disconnect(); clearTimeout(enough); lost = null; } };
  for (const root of pageRoots()) watch.observe(root, { childList: true, subtree: true });
}
let lost = null; // what had the keyboard, while what stands there now has not come
function render(options = {}) {
  const { restore = null, keepScroll = false, waits = false, waited = false } = options;
  const asked = !!waiting; clearTimeout(waiting); waiting = 0;
  const r = state.route, main = document.getElementById('main'), name = places[r.surface] ? r.surface : 'library';
  drawing++;
  const dressing = waited ? null : dress(state.theme); // once: a sheet that will not come does not hold the screen
  const place = screen(name), preparing = place?.prepare?.(r);
  const slots = neededSlots(name);
  if (dressing || !place || preparing || slots.length) return whenHere(main, name, Promise.all([dressing, place || fetchScreen(name), preparing, ...slots]), options);
  drawn = name;
  ctx.from = options.from || null; // a place that has waited for its files is told, since you may have gone on meanwhile
  // A page of words draws itself again where it stands, and the keyboard stays in it.
  const stays = keepScroll && Boolean(state.place?.again?.());
  if (!stays && waits && atWork()) {
    waiting = setTimeout(drawAgain, 400, { keepScroll });
    if (!asked) { drawOrnament(); fitHead(); hand.applyLayout(); }
    return;
  }
  const began = performance.now(), from = document.documentElement.dataset.surface, keep = !keepScroll ? null : state.place && state.place.arriving || landed && landed() ? landing : standing();
  const wasCurrent = document.activeElement?.getAttribute?.('aria-current') === 'page';
  if (!stays) {
    if (restore && typeof restore === 'object' && restore.held) seedHeld(restore.held);
    else remember(keepScroll && pageRoots());
  }
  if (from && from !== r.surface) clearToastOnSurface(r.surface);
  document.documentElement.dataset.surface = r.surface;
  document.body.dataset.surface = r.surface;
  main.dataset.surface = r.surface;
  askOnRedraw(stays);
  if (!stays) {
    const asking = main.querySelector(':scope > .dl-dock'); // a question beside the place stays where it is, with the keyboard in it
    if (state.place && state.place.destroy) try { state.place.destroy(); } catch (e) { console.error(e); }
    state.place = null;
    state.about = null;
    clearPlaceKeys();
    for (const x of [...main.childNodes]) if (x !== asking) x.remove();
    // Sync the left bar's fold/open state for the coming place before mounting it so neither
    // Reader nor Library lays out at the previous place's width and then redraws once drawHead() runs.
    if (r.surface !== 'reader') document.documentElement.classList.remove('book-pages', 'book-edge');
    if (isLeft()) syncRailState();
    try { state.place = screen(name).mount(main, r, ctx) || {}; }
    catch (e) { console.error(e); state.place = {}; main.append(h('p', { class: 'err' }, 'This place failed to draw: ' + e.message)); }
    if (asking) move(main, asking);
  }
  drawHead();
  drawOrnament();
  decorate(main, { surface: r.surface, light: state.light });
  hand.applyLayout();
  if (stays) { document.body.classList.remove('quiet'); return; }
  // How long it takes until it can be seen says whether there is time for movement (themes.js).
  if (booted) drew(performance.now() - began); if (!document.documentElement.dataset.moves || !booted) whole(main, document.getElementById('ornament'), from !== r.surface);
  if (booted) requestAnimationFrame(() => setTimeout(() => drew(performance.now() - began)));
  const scroll = landing = restore != null ? restore : keep != null ? keep : savedScroll(r);
  const scroller = main.querySelector('.scroller');
  // Drawn again where you are, it stands there at once: what you scroll next goes on from there. Once more when the margins are laid out; on a
  // slow computer that can be a while, and if you have moved by then you stay where you are.
  // New, it is at its beginning, or where the place has put you: at the day or the words you came for.
  if (scroller && keep != null) putBack(scroller, keep);
  landed = null;
  lateScroll?.(); lateScroll = null;
  const wantTop = typeof scroll === 'number' ? scroll : scroll?.top || 0;
  if (scroll != null && !state.place.arriving) {
    if (scroller && (scroller.scrollHeight > scroller.clientHeight + 2 || !wantTop)) {
      const at = scroller.scrollTop, mine = landed = () => scroller.isConnected && scroller.scrollTop === at;
      requestAnimationFrame(() => { if (landed === mine) landed = null; if (scroller.scrollTop === at) { putBack(scroller, scroll); scroller._placed = scroller.scrollTop; } });
    } else if (restore != null && wantTop > 0) {
      // A place whose list rows arrive asynchronously (e.g. daybook, marks, sources, errands): restore as soon as the scroller fills.
      let done = false;
      const stop = () => { if (done) return; done = true; watch.disconnect(); clearTimeout(timer); for (const ev of ['wheel', 'pointerdown', 'keydown']) main.removeEventListener(ev, stop, true); if (lateScroll === stop) lateScroll = null; };
      const tryPut = () => {
        if (done) return;
        const box = main.querySelector('.scroller');
        if (box && box._pin) { stop(); return; }
        if (box && box.scrollHeight > box.clientHeight + 2) {
          if (!box.hasAttribute('data-held') && !box.scrollTop) { putBack(box, scroll); box._placed = box.scrollTop; }
          stop();
        }
      };
      const watch = new MutationObserver(tryPut);
      watch.observe(main, { childList: true, subtree: true });
      for (const ev of ['wheel', 'pointerdown', 'keydown']) main.addEventListener(ev, stop, { capture: true, passive: true });
      const timer = setTimeout(stop, 2000);
      lateScroll = stop;
      requestAnimationFrame(tryPut);
    }
  }
  document.body.classList.remove('quiet');
  // A place that is still being fetched is said, and takes the keyboard, when it is there.
  if (state.place.late) coming = true;
  else if (!keepScroll || coming) {
    coming = false;
    if (booted) {
      const at = document.activeElement;
      // A place that has put you into a part of it that goes by its own name has said where you are.
      const lost = () => { const on = document.activeElement; return !on || on === document.body || !on.isConnected; }, mine = state.place;
      // One that you came to for a page in it, such as a note, gives the keyboard to that page, past the list beside it.
      if (mine.leaf && (lost() || at === main)) mine.leaf.focus({ preventScroll: true });
      let told = mine.leaf === document.activeElement && mine.leaf.getAttribute('aria-label') === placeName(r);
      for (let p = main.contains(at) && at; p && p !== main; p = p.parentElement) told ||= p.getAttribute('aria-label') === placeName(r);
      const name = placeName(r);
      if (!wasCurrent && at && at.getAttribute?.('aria-current') === 'page' && (at.getAttribute('aria-label') || at.textContent || '').trim() === name) told = true;
      if (!told && !options.said && !(name === named && at && at !== main && main.contains(at))) announce(name);
      named = name;
      // A place that puts you into a part of it in a moment does that at once: stopping here first, all of the page would be read on the way.
      const stand = () => { if (lost()) main.focus({ preventScroll: true }); };
      if (mine.settling) mine.settling.finally(() => { if (state.place === mine) stand(); }); else if (lost()) stand();
    } else {
      booted = true; named = placeName(r);
    }
  }
  if (!rested) { rested = true; setTimeout(fetchRest, 1500); }
}

function rememberPlace() {
  if (document.body.classList.contains('in-preview') || isTrying()) return;
  const r = state.route;
  if (['settings', 'morning', 'nowhere', 'pharos'].includes(r.surface)) return; // none of them is where you stopped
  if (store.get('lastPlace', null) !== r.hash) store.set('lastPlace', r.hash);
  if (store.get('lastPlaceState', null) !== r.state) store.set('lastPlaceState', r.state);
}

// ---------- starting ----------
function wireHead() {
  const id = x => document.getElementById(x);
  addEverywhere();
  wireWays();
  initRail();
  for (const [button, name] of [['to-search', 'search'], ['ask', 'ask']]) id(button).onclick = e => { e.stopPropagation(); dismissRailPeek(); run(name); };
  id('to-settings').onclick = e => { if (e.button || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return; e.preventDefault(); goPlace('settings'); };
  for (const [button, name] of [['to-search', 'search'], ['ask', 'ask'], ['to-settings', 'settings']]) put(id(button), keyed(commands().find(c => c.id === name).keys.at(-1), id(button).textContent));
  // Skip to the page: past the head, to where the place's work is (the Open button, the evidence, the text).
  id('skip').onclick = () => {
    document.body.classList.remove('quiet');
    const first = (state.place.skip || state.place.focus)?.();
    if (first) { first.focus(); return; }
    const main = id('main');
    (main.querySelector('.page a[href], .page button:not([disabled]), .page [tabindex="0"]') || main).focus();
  };
  // The head gets out of the way while you read on; it is back as soon as you scroll up, or reach for it.
  // Being put back where you were is not reading on.
  document.addEventListener('scroll', e => {
    const s = e.target;
    if (!s.classList || !s.classList.contains('scroller') || !['reader', 'studio'].includes(state.route.surface)) return;
    const up = s.scrollTop < (s._axLast || 0) - 4; s._axLast = s.scrollTop;
    if (s.scrollTop === s._placed) { s._placed = null; return; }
    document.body.classList.toggle('quiet', s.scrollTop > 140 && !up);
  }, true);
  document.addEventListener('mousemove', e => {
    if (!isLeft() ? e.clientY < id('head').offsetHeight + 6 : (e.clientY <= 72 && e.clientX <= 180)) {
      document.body.classList.remove('quiet');
    }
  });
  id('head').addEventListener('focusin', () => document.body.classList.remove('quiet'));
  addEventListener('resize', () => { fitScale(); fitHead(); });
  // A theme's faces may come after it is put on, and are wider or narrower than what stood in for them.
  document.fonts.addEventListener('loadingdone', fitHead);
  new MutationObserver(fitHead).observe(id('stamp'), { childList: true }); // an agent's name came, or went
  new MutationObserver(fitHead).observe(id('unsent'), { attributeFilter: ['hidden'], childList: true });
  new MutationObserver(fitHead).observe(id('heard'), { attributeFilter: ['hidden'], childList: true });
  new MutationObserver(fitHead).observe(id('reading-files'), { attributeFilter: ['hidden', 'aria-valuemax', 'data-done'] });
}

/** Left open over night, the app opens the day when you come back to it, as a start does. What you are in the middle of is not taken from you:
    a field, a question, a menu, a page that is no place of its own. And if you simply go on, with a key or a press, you stay where you are. */
const AWAY = 3_600_000; // you were not here for an hour
const inMiddle = () => atWork() || !PLACES.some(p => p.id === state.route.surface) || askOpen() || menuOpen() || !!document.activeElement?.matches(FIELD) || [...document.querySelectorAll('[role=dialog]')].some(x => x.checkVisibility());
function turnDays() {
  let seen = Date.now(), day = dayOf();
  const here = async e => {
    if (document.hidden || (e.type === 'pointermove' && !e.movementX && !e.movementY)) return; // the page moved, not you
    const away = Date.now() - seen; seen = Date.now();
    if (away < AWAY || dayOf() === day) return;
    day = dayOf();
    const at = location.hash, morning = state.route.surface === 'morning', goesOn = ['pointerdown', 'keydown', 'wheel'].includes(e.type);
    if (!morning && (goesOn || inMiddle())) return;
    const opens = await opensHere();
    if (location.hash !== at) return;
    if (morning) render({ waits: true }); else if (opens && !inMiddle()) go('#morning');
  };
  addEventListener('focus', here); document.addEventListener('visibilitychange', here); on('here', here);
  for (const what of ['pointermove', 'pointerdown', 'keydown', 'wheel']) addEventListener(what, here, { capture: true, passive: true });
}

/** Whether a brand-new empty archive should open The Pharos (once, or resume half-way once; never after Skip). */
async function pharosFirst(q, fresh) {
  if (fresh || q.has('preview') || q.has('theme') || q.has('nopharos') || location.hash.length >= 2) return null;
  if (store.get('pharos.done', false) || store.get('pharos.skipped', false)) return null;
  const hasInMemory = (A.works || []).some(w => !w.guide) || (A.manuscripts || []).length || (A.annotations || []).length || (A.memories || []).length;
  if (hasInMemory) return null;
  // Require positive evidence that memory/notes is empty; on error or slow archive, leave normal startup untouched.
  const noteCheck = await Promise.race([
    api('GET', '/api/notes/list?limit=1&sync=1').catch(() => null),
    new Promise(r => setTimeout(() => r(null), 800)),
  ]);
  if (!noteCheck || !Array.isArray(noteCheck.notes) || noteCheck.notes.length > 0) return null;
  const at = store.get('pharos.at', null);
  if (at) {
    if (store.get('pharos.resumed', false)) return null;
    store.set('pharos.resumed', true);
    return '#pharos?station=' + encodeURIComponent(at);
  }
  return '#pharos';
}

/** Starts the app: what it remembers, the theme, then the place you left. */
export async function start() {
  const q = new URLSearchParams(location.search), fresh = q.has('fresh'), preview = q.has('preview');
  if (fresh) store.forget();
  placesFollow();
  const named = location.hash.length >= 2;
  const first = (preview || fresh || named) ? null : ((await pharosFirst(q, fresh)) || ((await opensHere()) ? '#morning' : null));
  if (named && !fresh && !preview) store.set('opened', dayOf(new Date())); // a start at an address is the first start of the day too: the next one goes where you stopped
  const asked = q.get('theme') || store.get('theme', null);
  const theme = themes[asked] ? asked : themeOrder[0];
  wear(theme, themes[theme].conditions.includes(q.get('light')) ? q.get('light') : lightFor(theme));
  paintWays(state.theme);
  hand.start();
  wireHead();
  startFullscreen();
  wireTrialRenderer({
    renderTrial(trialRoute) {
      lost?.stop();
      state.route = trialRoute;
      render({ keepScroll: false });
    },
    restoreSettings(focusSel) {
      lost?.stop();
      state.route = parse(location.hash);
      const done = render({ keepScroll: false });
      const focusBack = () => {
        const el = focusSel && document.querySelector(focusSel);
        if (el) el.focus({ preventScroll: true });
      };
      if (done && typeof done.then === 'function') done.then(focusBack);
      else requestAnimationFrame(focusBack);
    },
  });
  on('face:bar', fitHead);
  on('route', o => {
    if (isTrying()) abortTrial();
    fullscreen.flushExit();
    if (!o.keepScroll) document.activeElement?.closest('#places a')?.blur(); // you went somewhere: from the bar the keyboard goes to the page
    if (o.waits) return drawAgain(o);
    lost?.stop(); render(o);
  });
  on('route', rememberPlace);
  on('archive:named', () => drawHead({ light: true }));
  on('address', () => { drawHead({ light: true }); rememberPlace(); });
  on('nav:changed', fitHead);
  on('theme', (ev) => {
    paintWays(state.theme);
    if (state.route.surface === 'settings' || (state.route.surface === 'pharos' && document.querySelector('.ph-setup'))) { drawOrnament(); fitHead(); }
    else if (!ev?.dressed) drawAgain();
  }); // Settings and Make it yours show a theme by wearing it
  startRouter({ fresh, first });
  if (preview) return;
  startUnsent();
  setTimeout(startBackground, 1500);
  turnDays();
}
