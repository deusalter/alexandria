/* The pictures of your graph, one after another: #graph/pictures. Each is a large sheet with its title, whose hand it is and
   what the agent was after. The first is blank, but for your own graph in pencil: write what you have in mind, or nothing,
   and press an agent's name. While it works its colours come into the drawing, and the picture comes out of the blur.
   To have one changed, the same sheet is laid over it like tracing paper: write what should be different.
   A painting you stop at is drawn again as your graph is today. After the paintings come the five drawings as they are. */
import { A, agentName } from '../archive.js';
import { agentsHere } from '../ask.js';
import { toAgentsSettings } from '../no-agent.js';
import { h, picture } from '../dom.js';
import { onKey } from '../keys.js';
import { on } from '../bus.js';
import { choice, markChoice, toast } from '../pieces.js';
import { go } from '../router.js';
import { state } from '../state.js';
import { store } from '../store.js';
import { PAINTED, all, forgive, make, making, onChange, pictureOf, takeIn, throwAway, toHandOn } from './compositions.js';
import { pictures } from './easel.js';
import { booksOf, sketch } from './graph-sketch.js';

const BLANK = 'blank';
const UNLOAD_MARGIN = 3; // saved paintings farther than this outside the visible strip release their decoded bitmap
let place = null, // while it is open: { show(c, words), fly }
  last = null, // the sheet you had before you
  wish = '', // written, and not yet given to an agent
  over = null; // the picture the first sheet lies on, to have it changed
const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

/** An agent paints one: { agent, graph, wish, from }. It is shown where you look, or you are told, if you have gone elsewhere. */
async function paint(what, then = () => {}) {
  store.set('lastAgent', what.agent);
  const c = await make(what);
  if (!c && !making?.failed) return; // you stopped it
  last = c ? c.id : BLANK;
  if (c) today.set(c.id, pictureOf(c));
  if (c && what.wish === wish.trim() && what.from === over) ((wish = ''), (over = null)); // it has been granted
  if (place) return c ? then(c, await place.show(c, `${c.title} is done.`)) : place.failed(making.failed);
  const words = c ? `${agentName(c.agent)} has painted “${c.title}” of your graph.` : making.failed;
  toast(words, 9000, { label: 'See it', run: () => (go('#graph/pictures'), c && then(c)) });
}
/** The same, asked for in words: you see it come about, and then your graph wears it. wear(id, from) puts it on. */
export function paintFor(what, wear) {
  const from = state.route.hash;
  forgive();
  if (!place) go('#graph/pictures');
  paint(what, (c, img) => setTimeout(() => place && last === c.id && (place.fly(c, img), wear(c.id, from)), 1600)); // long enough to have seen it
  place?.watch(); // you may have been at another picture
}

// ---------- the five as they are ----------
const DRAWN = Object.entries(PAINTED).map(([graph, title]) => ({ id: `plain-${graph}`, graph, title, plain: true }));
let today = new Map(); // id of a painting → the address of it on your graph as it is now
let drawn = new Map(); // `graph light` → { src?, pencil?, dark?, srcP?, pencilP? }
let sights = new Map(); // `graph light` → Promise<string | null> (cached still JPEG on server, if any)
let sketches = new Map(); // graph → data URL of light pencil sketch (zero WebGL, used while the blank sheet peeks)
let made = [], // the addresses of all that was drawn here of your things as they are now
  old = []; // and as they were, which an open page may still show
const addressOf = blob => (made.push(URL.createObjectURL(blob)), made.at(-1));
/** They hold their pictures until they are let go. One you put on may still be on its way to the graph. */
function letGo() {
  if (place || !old.length) return;
  const all = old;
  old = [];
  setTimeout(() => all.forEach(x => URL.revokeObjectURL(x)), 10_000);
}
on('archive:changed', () => {
  [drawn, sights, sketches, today, old, made] = [new Map(), new Map(), new Map(), new Map(), [...old, ...made], []];
  letGo();
});
const sightLight = () => (document.documentElement.dataset.light === 'night' ? 'night' : 'day');
function sketchUrl(graph, { plain = false } = {}) {
  const light = plain ? sightLight() : 'blank',
    key = `${graph}|${light}`;
  if (sketches.has(key)) return sketches.get(key);
  const books = booksOf(A);
  if (!plain && !books.length) return null;
  const svg = sketch(graph, books, 1280, 800);
  if (!svg) return null; // the Atlas has none: it waits for its own drawing
  svg.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  svg.setAttribute('width', '640');
  svg.setAttribute('height', '400');
  const style = !plain ? 'background:#fff;color:#222' : light === 'night' ? 'background:#131620;color:#9aa7be' : 'background:#efe9dc;color:#3d342b';
  svg.setAttribute('style', style);
  const url = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg.outerHTML);
  sketches.set(key, url);
  return url;
}
const keyOf = graph => `${graph} ${graph === 'pixelfield' && document.documentElement.dataset.light}`;
async function isDark(blob) {
  const img = await createImageBitmap(blob, { resizeWidth: 8, resizeHeight: 5 }),
    at = new OffscreenCanvas(8, 5).getContext('2d');
  at.drawImage(img, 0, 0);
  img.close();
  const d = at.getImageData(0, 0, 8, 5).data;
  let light = 0;
  for (let i = 0; i < d.length; i += 4) light += (d[i] * 0.3 + d[i + 1] * 0.59 + d[i + 2] * 0.11) / 255 / 40;
  return light < 0.45;
}
/** Draws either the full plain picture (1600) or the bare pencil one (1280, nameless), only what is asked for now. */
function draws(graph, { pencil = false, signal = null } = {}) {
  const key = keyOf(graph),
    now = drawn;
  let rec = now.get(key);
  if (!rec) now.set(key, (rec = {}));
  if (pencil) {
    if (rec.pencil) return Promise.resolve(rec);
    if (!rec.pencilP)
      rec.pencilP = pictures(graph, null, [{ width: 1280, names: false }], { hangs: true, signal }).then(
        async ([bare]) => {
          rec.pencil = addressOf(bare);
          rec.dark = await isDark(bare);
          return rec;
        },
        e => {
          rec.pencilP = null;
          throw e;
        },
      );
    return rec.pencilP;
  }
  if (rec.src) return Promise.resolve(rec);
  if (!rec.srcP)
    rec.srcP = pictures(graph, null, [{ width: 1600 }], { hangs: true, signal }).then(
      ([whole]) => {
        rec.src = addressOf(whole);
        return rec;
      },
      e => {
        rec.srcP = null;
        throw e;
      },
    );
  return rec.srcP;
}

// ---------- off-critical-path image helpers (no live full-sheet filters, no decode in the way of the hand) ----------
const blotCache = new Map(); // `hex|i` → offscreen 256x256 canvas with baked watercolor wash
function blotSvg(hex, i) {
  const c = /^#[0-9a-f]{3,8}$/i.test(hex) ? hex : '#888',
    s1 = 7 + i * 3,
    s2 = 3 + i * 5;
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256" viewBox="0 0 256 256"><defs>` +
    `<radialGradient id="g"><stop offset="0%" stop-color="${c}" stop-opacity=".48"/><stop offset="40%" stop-color="${c}" stop-opacity=".50"/>` +
    `<stop offset="82%" stop-color="${c}" stop-opacity=".70"/><stop offset="95%" stop-color="${c}" stop-opacity="1"/><stop offset="100%" stop-color="${c}" stop-opacity="0"/></radialGradient>` +
    `<filter id="w" x="-35%" y="-35%" width="170%" height="170%" color-interpolation-filters="sRGB">` +
    `<feTurbulence type="fractalNoise" baseFrequency=".022 .028" numOctaves="4" seed="${s1}" result="wide"/>` +
    `<feDisplacementMap in="SourceGraphic" in2="wide" scale="52" xChannelSelector="R" yChannelSelector="G" result="run"/>` +
    `<feTurbulence type="fractalNoise" baseFrequency=".16" numOctaves="3" seed="${s2}" result="fine"/>` +
    `<feDisplacementMap in="run" in2="fine" scale="5" xChannelSelector="G" yChannelSelector="R"/>` +
    `<feGaussianBlur stdDeviation=".4"/></filter></defs>` +
    `<circle cx="128" cy="128" r="72" fill="url(#g)" filter="url(#w)"/></svg>`
  );
}
function paintBlot(slot, hex, i, alive, onDefer) {
  if (!alive()) return false;
  const key = `${hex}|${i}`,
    cached = blotCache.get(key);
  const put = src => {
    if (!alive()) return onDefer?.();
    const cv = document.createElement('canvas');
    cv.width = cv.height = 256;
    cv.getContext('2d').drawImage(src, 0, 0);
    slot.replaceChildren(cv);
  };
  if (cached) return (put(cached), true);
  const img = new Image();
  img.decoding = 'async';
  img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(blotSvg(hex, i));
  img.decode().then(
    () => {
      if (!alive()) return onDefer?.();
      const hold = document.createElement('canvas');
      hold.width = hold.height = 256;
      hold.getContext('2d').drawImage(img, 0, 0);
      if (blotCache.size > 48) blotCache.clear();
      blotCache.set(key, hold);
      put(hold);
    },
    () => onDefer?.(),
  );
  return true;
}
/** Pre-blurs a draft image ONCE at a small size; re-checks alive() before and after decode so offscreen sheets never draw. */
async function softDraft(src, look, alive) {
  if (!alive()) return null;
  const img = Object.assign(new Image(), { decoding: 'async', src });
  await img.decode();
  if (!alive()) return null;
  const [w, h, blur] = look === 2 ? [320, 200, 2] : [112, 70, 2.5];
  const cv = document.createElement('canvas');
  cv.width = w;
  cv.height = h;
  const pen = cv.getContext('2d');
  pen.filter = `blur(${blur}px)`;
  pen.drawImage(img, 0, 0, w, h);
  return cv.toDataURL('image/jpeg', 0.85);
}
/** Draws a tiny soft-focus copy of a decoded image for a compositor-only opacity fade-out (no blur animation). */
function softVeil(img) {
  const cv = document.createElement('canvas');
  cv.className = 'sh-pic sh-was';
  cv.width = 96;
  cv.height = 60;
  cv.getContext('2d').drawImage(img, 0, 0, 96, 60);
  return cv;
}
function loadImg(img, src) {
  const load = window.__alexandriaLoadImage;
  if (load && !src.startsWith('blob:') && !src.startsWith('data:')) load(img, src);
  else img.src = src;
}

/** The place. graph: { dressed() the picture your graph has on, shown() which graph it is, puts(c, img) your choice of one,
    takesOff(), fly(c, img) }. */
export function picturesPlace(main, graph) {
  const strip = h('ol', { class: 'sheets', tabindex: '-1', 'aria-label': 'Pictures of your graph' }),
    said = h('p', { class: 'unseen', 'aria-live': 'polite' }),
    root = h('div', { class: 'page mind pictures' }, h('h1', { class: 'unseen' }, 'Pictures of your graph'), strip, said);
  main.append(root);
  const five = [...DRAWN].sort((a, b) => (b.graph === graph.shown()) - (a.graph === graph.shown())); // the one you have first
  const sheets = new Map(); // id → { el, foot, c, img, wantSrc, loadedSrc }
  let gone = false,
    at = null, // the sheet in the middle
    lastBoundsKey = '', // last [curLo:curHi] applied by syncWindow
    stripBot = 0, // cached bottom edge of strip
    onScreen = new Set(), // single source of truth: ids of sheets physically intersecting the strip viewport right now
    nearImages = new Set(), // single source of truth: on-screen sheets plus one on each side for image preload/decode
    seeking = null, // id being smoothly scrolled to by bring(), so an intermediate scroll pause does not hijack it
    seekEnd = 0,
    scrollRaf = 0,
    prefetchT = 0,
    peekT = 0,
    hangCtrl = null; // AbortController for background (hangs: true) easel work, aborted immediately when scrolling starts

  const dwellPlain = () => (still() ? 60 : 450); // wait until scrolling is genuinely over before spawning a WebGL easel
  const dwellPeek = () => (still() ? 80 : 650); // peeking neighbours get a still picture once settled, never during arrival or leafing
  const dwellAgain = () => (still() ? 700 : 1400);

  function ensureHangSignal() {
    if (!hangCtrl) hangCtrl = new AbortController();
    return hangCtrl.signal;
  }
  function stopHang() {
    clearTimeout(stopped);
    clearTimeout(peekT);
    wanted.clear();
    if (hangCtrl) {
      hangCtrl.abort();
      hangCtrl = null;
    }
  }
  function measureStep() {
    stripBot = strip.getBoundingClientRect().bottom;
  }
  /** Exact [lo, hi] indices of sheets physically intersecting the strip viewport at viewLeft (single read pass, always fresh after resize). */
  function visibleBounds(viewLeft = strip.scrollLeft) {
    const kids = strip.children,
      n = kids.length;
    if (!n) return [0, -1];
    const w = strip.clientWidth;
    if (w > 0) {
      const right = viewLeft + w;
      let lo = n,
        hi = -1;
      for (let i = 0; i < n; i++) {
        const el = kids[i],
          x0 = el.offsetLeft,
          ew = el.offsetWidth;
        if (x0 + ew > viewLeft && x0 < right) {
          if (i < lo) lo = i;
          hi = i;
        }
      }
      if (lo <= hi) return [lo, hi];
    }
    const c = indexAtScroll();
    return [Math.max(0, c - 1), Math.min(n - 1, c + 1)];
  }
  const isOnScreen = id => !gone && onScreen.has(id);
  const isNear = id => !gone && nearImages.has(id);
  const isBlankOnScreen = () => {
    if (gone) return false;
    const el = blank?.el,
      w = strip.clientWidth;
    if (el && w > 0) {
      const left = strip.scrollLeft;
      return el.offsetLeft + el.offsetWidth > left && el.offsetLeft < left + w;
    }
    return onScreen.has(BLANK);
  };
  const indexAtScroll = () => {
    const kids = strip.children;
    if (!kids.length) return 0;
    const x = strip.scrollLeft;
    let best = 0,
      near = Infinity;
    for (let i = 0; i < kids.length; i++) {
      const d = Math.abs(middle(kids[i]) - x);
      if (d < near) ((near = d), (best = i));
    }
    return best;
  };
  function ensureImg(s) {
    if (!s || !s.wantSrc || s.loadedSrc === s.wantSrc) return;
    s.loadedSrc = s.wantSrc;
    // Always decode JPEGs off the main thread; only fall back to a light sketch if the JPEG hasn't arrived within 45 ms
    // so rapid leafing never double-decodes an SVG before a 2 ms local JPEG lands.
    s.img.decoding = 'async';
    loadImg(s.img, s.wantSrc);
    if (s.c?.graph && (!s.img.complete || s.img.naturalWidth === 0)) {
      const want = s.wantSrc;
      setTimeout(() => {
        if (gone || s.loadedSrc !== want || !isNear(s.c.id)) return;
        if (s.img.getAttribute('src') && s.img.complete && s.img.naturalWidth > 0) return;
        if (s.img.getAttribute('src')) return;
        const sk = sketchUrl(s.c.graph, { plain: true });
        if (sk) {
          s.sketch = true;
          s.img.dataset.sketch = '1';
          s.img.src = sk;
        }
      }, 90);
    }
    if (s.img.src && !s.sketch) s.img.decode?.().catch(() => {});
  }
  function peekSight(s) {
    const g = s.c.graph,
      theme = document.documentElement.dataset.theme || 'mordant',
      light = sightLight(),
      key = `${g} ${theme} ${light}`;
    let p = sights.get(key);
    if (!p) {
      p = fetch(`/api/graph/sight?graph=${encodeURIComponent(g)}&theme=${encodeURIComponent(theme)}&light=${light}&v=2`, { cache: 'no-store' })
        .then(r => (r.status === 200 ? r.blob() : null))
        .then(b => (b ? addressOf(b) : null))
        .catch(() => null);
      sights.set(key, p);
    }
    p.then(src => {
      if (gone || !src || s.developed || (s.img.src && !s.sketch) || !isNear(s.c.id)) return;
      s.sketch = false;
      delete s.img.dataset.sketch;
      s.img.decoding = 'async';
      s.img.src = src;
      s.img.decode?.().catch(() => {});
    });
  }
  /** Single source of truth for visibility: computes actual intersecting bounds on every scroll frame, keeps on-screen sheets
      plus one on each side ready for images, and ensures every visible sheet carries a picture while offscreen ones draw nothing. */
  function syncWindow({ idle = false, force = false, viewLeft = null } = {}) {
    if (force) measureStep();
    const kids = strip.children;
    if (!kids.length) return;
    const [curLo, curHi] = visibleBounds(viewLeft ?? strip.scrollLeft);
    const key = `${curLo}:${curHi}`;
    if (!force && !idle && key === lastBoundsKey) return;
    lastBoundsKey = key;
    onScreen = new Set();
    nearImages = new Set();
    for (let i = 0; i < kids.length; i++) {
      const id = kids[i].dataset.id;
      if (i >= curLo && i <= curHi) onScreen.add(id);
      if (i >= curLo - 1 && i <= curHi + 1) nearImages.add(id);
    }
    for (let i = 0; i < kids.length; i++) {
      const el = kids[i],
        id = el.dataset.id,
        s = sheets.get(id),
        inCur = i >= curLo && i <= curHi,
        nearBand = i >= curLo - 1 && i <= curHi + 1;
      const far = !nearBand;
      if (el.hasAttribute('data-far') !== far) el.toggleAttribute('data-far', far);
      if (s && s.wantSrc) {
        if (nearBand) ensureImg(s);
        else if (idle && (i === curLo - 2 || i === curHi + 2)) ensureImg(s);
        else if (s.loadedSrc && (i < curLo - UNLOAD_MARGIN || i > curHi + UNLOAD_MARGIN)) {
          s.img.alexandriaAsked = null; // invalidate any in-flight security.mjs blob load before unloading
          s.img.removeAttribute('src');
          s.loadedSrc = null;
        }
      } else if (s && s.c?.plain && inCur && !s.developed) {
        const cached = drawn.get(keyOf(s.c.graph));
        if (cached?.src) {
          s.developed = true;
          s.sketch = false;
          delete s.img.dataset.sketch;
          s.img.decoding = 'async';
          s.img.src = cached.src;
        } else {
          if (!s.img.src) {
            const sk = sketchUrl(s.c.graph, { plain: true });
            if (sk) {
              s.sketch = true;
              s.img.dataset.sketch = '1';
              s.img.decoding = 'async';
              s.img.src = sk;
            }
          }
          if (id !== at && (!s.img.src || s.sketch)) peekSight(s);
        }
      } else if (id === BLANK) {
        if (inCur) blank.syncVisible();
        else if (nearBand) blank.applyCached();
      }
    }
  }

  // ---------- moving ----------
  const order = () => [...strip.children].map(el => el.dataset.id);
  const middle = el => el.offsetLeft + el.offsetWidth / 2 - strip.clientWidth / 2;
  const targetLeft = el => middle(el);
  function bring(id, { slow = true } = {}) {
    const el = sheets.get(id)?.el;
    if (!el) return;
    const left = targetLeft(el);
    const animate = slow && !still();
    seeking = animate ? id : null;
    clearTimeout(seekEnd);
    if (animate) seekEnd = setTimeout(() => (seeking = null), 800);
    strip.scrollTo({ left, behavior: animate ? 'smooth' : 'instant' });
    syncWindow(animate ? {} : { viewLeft: left });
    settle(id, { moving: animate });
  }
  function scheduleCurrent(id) {
    stopHang();
    clearTimeout(prefetchT);
    const ids = order(),
      idx = ids.indexOf(id);
    if (idx >= 0) {
      syncWindow();
      prefetchT = setTimeout(() => !gone && at === id && syncWindow({ idle: true }), 180);
    }
    const s = sheets.get(id);
    if (!s) return;
    if (id === BLANK) {
      if (!blank.hasPencil() && (!making || making.failed)) {
        stopped = setTimeout(() => {
          if (gone || at !== BLANK || !isBlankOnScreen() || blank.hasPencil() || (making && !making.failed)) return;
          want(BLANK, () => blank.drawPencil(ensureHangSignal()));
        }, dwellPlain());
      }
    } else if (s.c?.plain) {
      const cached = drawn.get(keyOf(s.c.graph));
      if (cached?.src && !s.developed) {
        develop(s);
      } else if (!s.developed) {
        stopped = setTimeout(() => {
          if (gone || at !== id || s.developed) return;
          want(id, () => develop(s, ensureHangSignal()));
        }, dwellPlain());
      }
    } else if (s.c && !s.c.plain && !today.has(id)) {
      stopped = setTimeout(() => {
        if (gone || at !== id || today.has(id)) return;
        want(id, () => again(s, ensureHangSignal()));
      }, dwellAgain());
    }
  }
  function settle(id, { moving = false } = {}) {
    if (at === id) return;
    const prev = at && sheets.get(at);
    at = last = id;
    if (prev) {
      prev.el.removeAttribute('data-here');
      prev.foot.inert = true;
    }
    const s = sheets.get(id);
    if (s) {
      s.el.setAttribute('data-here', '');
      s.foot.inert = false;
    }
    drawOn();
    stopHang();
    if (!moving) scheduleCurrent(id);
  }
  const step = by => {
    const ids = order(),
      to = ids[Math.max(0, Math.min(ids.length - 1, ids.indexOf(at) + by))];
    if (to === at) return;
    if (root.contains(document.activeElement) && document.activeElement !== strip) strip.focus({ preventScroll: true });
    bring(to);
    said.textContent = sheets.get(to).el.getAttribute('aria-label');
  };
  let resting = 0,
    stopped = 0;
  function onScrollRest() {
    if (gone) return; // its last word comes when the place has been left, and would send you to the first sheet next time
    const idx = indexAtScroll(),
      near = strip.children[idx];
    if (!near) return;
    if (seeking && near.dataset.id !== seeking) {
      const target = sheets.get(seeking)?.el;
      if (target && Math.abs(targetLeft(target) - strip.scrollLeft) > 8) return; // still smoothly travelling toward seeking
    }
    seeking = null;
    if (near.dataset.id !== at) settle(near.dataset.id);
    else scheduleCurrent(at);
    const s = sheets.get(at);
    if (s && stripBot && s.foot.getBoundingClientRect().bottom > stripBot + 1) room();
  }
  strip.addEventListener(
    'scroll',
    () => {
      stopHang(); // never let a background WebGL easel churn while the strip is moving
      clearTimeout(prefetchT);
      if (!scrollRaf)
        scrollRaf = requestAnimationFrame(() => {
          scrollRaf = 0;
          if (!gone) syncWindow();
        });
      clearTimeout(resting);
      resting = setTimeout(onScrollRest, 120);
    },
    { passive: true },
  );
  strip.addEventListener('scrollend', () => {
    clearTimeout(resting);
    seeking = null;
    onScrollRest();
  });
  // A wheel that turns up and down leafs too: one sheet per gesture, never double-stepping on a trackpad inertia tail.
  let rolled = 0, rolledAt = -1e4, turnedDir = 0, lastWheelAt = -1e4, lastDelta = 0, trackpad = false, padLocked = false;
  strip.addEventListener(
    'wheel',
    e => {
      if (e.ctrlKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
      const unit = [1, 32, strip.clientHeight || 600][e.deltaMode] || 1;
      const dy = e.deltaY * unit;
      if (!dy) return;
      e.preventDefault();
      const t = performance.now(), gap = t - lastWheelAt, abs = Math.abs(dy);
      const dir = dy > 0 ? 1 : -1, prevDir = lastDelta > 0 ? 1 : lastDelta < 0 ? -1 : 0, reversed = prevDir !== 0 && dir !== prevDir;
      if (gap >= 360 || (gap >= 160 && (!padLocked || (Math.abs(lastDelta) <= 24 && abs >= Math.abs(lastDelta) * 1.4)))) {
        rolled = 0; trackpad = false; padLocked = false; lastDelta = 0;
      }
      const stepped = e.deltaMode !== 0 || (e.deltaX === 0 && abs >= 80 && Number.isInteger(e.deltaY) && (abs % 50 === 0 || abs % 60 === 0) && (!lastDelta || gap >= 30));
      if (reversed) { rolled = 0; padLocked = false; }
      if (stepped && !trackpad) {
        lastWheelAt = t; lastDelta = dy; rolled = 0; rolledAt = t; turnedDir = dir; padLocked = true;
        step(dir);
        return;
      }
      trackpad = true;
      if (padLocked && !reversed && gap > 90 && abs > Math.abs(lastDelta) * 1.6 && abs >= 24) { padLocked = false; rolled = 0; }
      lastWheelAt = t; lastDelta = dy;
      if (padLocked) return;
      rolled += dy;
      if (Math.abs(rolled) >= 50 && (dir !== turnedDir || t - rolledAt > 220)) {
        rolled = 0; rolledAt = t; turnedDir = dir; padLocked = true;
        step(dir);
      }
    },
    { passive: false },
  );
  /** What is written under the pictures stands whole in the window: they are as large as the longest of it leaves them. In a
      window too small for that they keep most of their size, and what is written scrolls. */
  function room() {
    const visible = [...sheets.values()].filter(s => !s.el.hasAttribute('data-far'));
    if (!visible.length) return;
    const size = more => strip.style.setProperty('--foot', `calc(176 * var(--u) + ${more}px)`);
    for (const s of visible) s.el.removeAttribute('data-tight');
    size(0);
    const most = visible[0].el.offsetWidth;
    for (let more = 0, i = 0; i < 3; i++) {
      const stripBot = strip.getBoundingClientRect().bottom;
      let by = 0;
      for (const s of visible) {
        const d = Math.ceil(s.foot.getBoundingClientRect().bottom - stripBot);
        if (d > by) by = d;
      }
      if (!(by > 0)) break;
      size(more + by); // a smaller picture may need a line more
      if (visible[0].el.offsetWidth < most * 0.75) {
        size(more);
        break;
      }
      more += by;
    }
    const stripBot = strip.getBoundingClientRect().bottom;
    for (const s of visible) s.el.toggleAttribute('data-tight', Math.ceil(s.foot.getBoundingClientRect().bottom - stripBot) > 0);
    measureStep();
  }
  addEventListener('resize', stay);
  if (document.fonts.status !== 'loaded') document.fonts.ready.then(() => gone || stay());
  function stay() {
    stopHang();
    room();
    if (at) {
      bring(at, { slow: false });
      syncWindow({ force: true });
      scheduleCurrent(at);
    }
  }

  // ---------- a sheet ----------
  function sheet(c) {
    const look = { class: 'sh-pic', draggable: 'false', alt: '', decoding: 'async' },
      now = today.get(c.id),
      wantSrc = c.plain ? null : now || pictureOf(c),
      img = h('img', look),
      el = h('li', { class: 'sh', 'data-id': c.id, 'aria-label': c.plain ? c.title : `${c.title}, ${agentName(c.agent)}` }, img),
      foot = h('div', { class: 'sh-foot' });
    img.addEventListener('click', () => (at === c.id ? put(c) : bring(c.id)));
    el.append(foot);
    const s = { el, foot, c, img, wantSrc, loadedSrc: null, developed: false, sketch: false };
    if (!c.plain) {
      img.addEventListener('load', () => {
        if (s.sketch && !img.src.startsWith('data:image/svg+xml')) {
          s.sketch = false;
          delete img.dataset.sketch;
        }
      });
    }
    fill(s);
    return s;
  }
  // They are drawn when you stop at them, one at a time. While an agent paints, only the one before you is:
  // there is one easel, and a slow computer takes long to set another graph on it.
  const wanted = new Map(); // id → what draws it
  let drawing = false;
  function want(id, draw) {
    wanted.set(id, draw);
    drawOn();
  }
  async function drawOn() {
    if (drawing) return;
    drawing = true;
    await null; // for the others that are asked for at the same moment
    while (!gone) {
      const ids = order(),
        far = id => Math.abs(ids.indexOf(id) - ids.indexOf(at)),
        [next] = [...wanted.keys()].filter(id => id === at || !making || making.failed).sort((a, b) => far(a) - far(b));
      if (!next) break;
      const go = wanted.get(next);
      wanted.delete(next);
      await go().catch(e => e?.message !== 'Stopped.' && toast(e.message));
    }
    drawing = false;
  }
  async function develop(s, signal = null) {
    const { c, el, img } = s;
    const { src } = await draws(c.graph, { signal });
    if (gone || signal?.aborted || !isNear(c.id)) return;
    const pre = Object.assign(new Image(), { decoding: 'async', src });
    await pre.decode().catch(() => {});
    if (gone || signal?.aborted || !isNear(c.id)) return;
    s.developed = true;
    s.sketch = false;
    delete img.dataset.sketch;
    const veil = !still() && at === c.id && pre.naturalWidth ? softVeil(pre) : null;
    img.decoding = at === c.id ? 'sync' : 'async';
    img.src = src;
    if (!veil) return;
    el.append(veil);
    veil.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 700, easing: 'ease-out' }).finished.finally(() => veil.remove());
  }
  /** The picture that is kept was taken when it was made. The one of today comes through it. */
  async function again({ c, el, img }, signal = null) {
    const now = today;
    if (at !== c.id || now.has(c.id) || !isOnScreen(c.id)) return;
    let src;
    try {
      const [is] = await pictures(c.graph, c, [{ width: 1600 }], { hangs: true, signal });
      if (gone || signal?.aborted || !isOnScreen(c.id)) return;
      src = addressOf(is);
      await Object.assign(new Image(), { decoding: 'async', src }).decode();
    } catch (e) {
      if (signal?.aborted || e?.message === 'Stopped.') return;
      return now.set(c.id, pictureOf(c)); // it stays as it was
    }
    now.set(c.id, src);
    if (gone || signal?.aborted || !isOnScreen(c.id)) return;
    const s = sheets.get(c.id);
    if (s) s.wantSrc = s.loadedSrc = src;
    img.decoding = 'sync';
    const was = img.cloneNode();
    img.src = src;
    if (still()) return;
    was.classList.add('sh-was');
    el.append(was);
    was.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 900, easing: 'ease-in-out' }).finished.finally(() => was.remove());
  }
  function fill(s) {
    const { c } = s,
      on = c.plain ? !graph.dressed() && graph.shown() === c.graph : graph.dressed()?.id === c.id;
    if (c.plain)
      return s.foot.replaceChildren(
        h('h2', { class: 'sh-title' }, c.title),
        h(
          'div',
          { class: 'sh-acts even' },
          h('button', { type: 'button', class: 'mbt', onclick: () => blank.over(null, c.graph) }, 'Paint'),
          on ? null : h('button', { type: 'button', class: 'mbt main', onclick: () => put(c) }, 'Wear'),
        ),
      );
    s.foot.replaceChildren(
      h(
        'h2',
        { class: 'sh-title', dir: 'auto', 'data-long': c.title.length > 48 ? 'very' : c.title.length > 30 ? 'a bit' : null },
        c.title,
      ),
      h(
        'div',
        { class: 'sh-say mk-agent even', 'data-agent': c.agent },
        h('span', { class: 'mk-name', 'data-agent': c.agent }, agentName(c.agent)),
        c.reason ? h('p', { dir: 'auto' }, c.reason) : null,
      ),
      h(
        'div',
        { class: 'sh-acts even' },
        h('button', { type: 'button', class: 'mbt', onclick: () => discard(s) }, 'Throw away'),
        h('button', { type: 'button', class: 'mbt', onclick: () => handOn(c) }, 'Hand on'),
        h('button', { type: 'button', class: 'mbt', onclick: () => blank.over(c) }, 'Change'),
        on
          ? h('button', { type: 'button', class: 'mbt', onclick: () => graph.takesOff() }, 'Take off')
          : h('button', { type: 'button', class: 'mbt main', onclick: () => put(c) }, 'Wear'),
      ),
    );
  }
  function put(c) {
    graph.puts(c, sheets.get(c.id)?.img);
    go('#graph');
  }
  async function handOn(c) {
    try {
      const file = await toHandOn(c),
        url = URL.createObjectURL(file);
      h('a', { href: url, download: file.name }).click();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
    } catch (e) {
      toast(e.message);
    }
  }
  async function discard(s) {
    const ids = order(),
      i = ids.indexOf(s.c.id),
      next = ids[i + 1] || ids[i - 1];
    try {
      const on = graph.dressed()?.id === s.c.id;
      const undo = await throwAway(s.c);
      if (over?.id === s.c.id) over = null;
      if (on) graph.takesOff();
      toast(`“${s.c.title}” is in the trash.`, 8000, {
        label: 'Undo',
        run: () =>
          undo().then(
            c => {
              last = c.id;
              if (on) graph.puts(c);
              place?.show(c);
            },
            e => toast(e.message),
          ),
      });
      bring(next);
    } catch (e) {
      toast(e.message);
    }
  }

  // ---------- the blank one ----------
  const blank = blankSheet(graph.shown());
  function blankSheet(now) {
    let under = h('img', { class: 'sh-under', alt: '', decoding: 'async' });
    const pencilled = under,
      washes = h('div', { class: 'sh-wash' }),
      draft = h('img', { class: 'sh-draft', alt: '', decoding: 'async', hidden: true }),
      pic = h('div', { class: 'sh-pic' }, under, washes, draft),
      line = h('input', {
        class: 'sh-title',
        type: 'text',
        maxlength: 300,
        placeholder: 'As you see fit',
        'aria-label': 'What it should be like',
        autocomplete: 'off',
        oninput: () => (wish = line.value),
        onkeydown: e => {
          if (e.ctrlKey || e.metaKey || e.altKey) return;
          if (e.key === 'Enter') who.querySelector('button')?.click();
          else if (e.key === 'ArrowRight' && !line.value) {
            e.preventDefault(); // or the strip goes on to the one after
            step(1);
          }
        },
      }),
      title = h('h2', { class: 'sh-title', hidden: true }),
      who = h('div', { class: 'sh-who even' }),
      acts = h('div', { class: 'sh-acts even' }),
      file = h('input', { type: 'file', accept: '.json,application/json', hidden: true, onchange: () => bringIn(file) }),
      foot = h('div', { class: 'sh-foot' }, line, title, who, acts, file),
      el = h('li', { class: 'sh sh-blank', 'data-id': BLANK, 'aria-label': 'A blank sheet' }, pic, foot);
    line.value = wish;
    pic.addEventListener('click', () => (at === BLANK ? line.focus({ preventScroll: true }) : bring(BLANK)));
    let graph = store.get('graph.painted', null), // which of the five you have painted
      agents = null,
      draftKey = '',
      deferred = false; // preview work (wash canvases & draft blurring) deferred while the blank sheet is wholly out of sight
    if (!PAINTED[graph]) graph = PAINTED[now] ? now : Object.keys(PAINTED)[0]; // the living graph itself is not painted
    /** What the sheet lies on: a picture to be changed, or your graph in pencil. */
    const rest = (g, c) => {
      const next = !c ? pencilled : under.dataset.id === c.id ? under : picture(pictureOf(c), { class: 'sh-under', 'data-id': c.id, decoding: 'async' });
      if (next !== under) under.replaceWith((under = next));
      if (!c) lay(g);
    };
    const activeGraph = () => (making && !making.failed ? making.graph : graph);
    const applyCached = (g = activeGraph()) => {
      if (over) return false;
      const key = keyOf(g),
        cached = drawn.get(key);
      if (cached?.pencil) {
        delete pencilled.dataset.sketch;
        pencilled.dataset.of = key;
        pencilled.src = cached.pencil;
        pencilled.toggleAttribute('data-dark', cached.dark);
        return true;
      }
      if (pencilled.dataset.of !== key || !pencilled.src) {
        const sk = sketchUrl(g);
        if (sk) {
          pencilled.dataset.of = key;
          pencilled.dataset.sketch = '1';
          pencilled.removeAttribute('data-dark');
          pencilled.decoding = 'async';
          pencilled.src = sk;
        }
      }
      return false;
    };
    const hasPencil = () => !!over || (pencilled.dataset.of === keyOf(activeGraph()) && !!pencilled.src && !pencilled.dataset.sketch);
    async function drawPencil(signal = null) {
      if (over || !isBlankOnScreen()) return;
      const g = activeGraph(),
        key = keyOf(g);
      if (applyCached(g)) return;
      pencilled.dataset.of = key;
      const p = await draws(g, { pencil: true, signal });
      if (gone || signal?.aborted || over || pencilled.dataset.of !== key || !isBlankOnScreen()) return;
      const pre = Object.assign(new Image(), { decoding: 'async', src: p.pencil });
      await pre.decode().catch(() => {});
      if (gone || signal?.aborted || over || pencilled.dataset.of !== key || !isBlankOnScreen()) return;
      delete pencilled.dataset.sketch;
      pencilled.decoding = at === BLANK ? 'sync' : 'async';
      pencilled.src = p.pencil;
      pencilled.toggleAttribute('data-dark', p.dark);
    }
    const lay = g => {
      const key = keyOf(g);
      if (pencilled.dataset.of === key && pencilled.src && !pencilled.dataset.sketch) return;
      if (pencilled.dataset.of !== key) {
        pencilled.dataset.of = key;
        delete pencilled.dataset.sketch;
        pencilled.removeAttribute('src');
      }
      if (applyCached(g)) return;
      if (at === BLANK && (!making || making.failed)) scheduleCurrent(BLANK);
    };
    const say = words => who.replaceChildren(h('p', { class: 'sh-failed', role: 'alert' }, words), ...(agents?.length ? names() : []));
    const names = () => [
      h('span', { 'aria-hidden': 'true' }, 'Ask'),
      ...agents.map(a =>
        h(
          'button',
          { type: 'button', class: 'mbt mk-name', 'data-agent': a, 'aria-label': `Ask ${agentName(a)}`, onclick: () => start(a) },
          agentName(a),
        ),
      ),
    ];
    /** Lays it over a picture, or over one of the five in pencil, for you to write on. */
    function lie(c, g = graph) {
      [over, wish, graph] = [c, '', g];
      store.set('graph.painted', g);
      line.value = '';
      draw_();
      bring(BLANK);
      line.focus({ preventScroll: true });
    }
    function start(agent) {
      forgive();
      paint({ agent, graph, wish: wish.trim(), from: over });
    }
    /** Before the first time: what will be sent, as it is, and your yes. */
    function consent(m) {
      if (who.dataset.doing === `asks ${m.asks}`) return;
      who.dataset.doing = `asks ${m.asks}`;
      if (m.asks === true) return (who.replaceChildren(), acts.replaceChildren(stop(m, 'Stop')));
      const yes = h('button', { type: 'button', class: 'mbt main', onclick: () => m.send() }, 'Send it');
      who.replaceChildren(
        h(
          'p',
          { role: 'status' },
          `This picture of your graph${m.names ? ', with the titles in it,' : ''} will be sent to ${agentName(m.agent)}.`,
        ),
        yes,
      );
      acts.replaceChildren(stop(m, 'Not now'));
      if (at === BLANK) yes.focus({ preventScroll: true });
    }
    const which = choice('Which graph', Object.entries(PAINTED), graph, g => {
        graph = g;
        store.set('graph.painted', g);
        draw_();
      }),
      fromFile = h('button', { type: 'button', class: 'mbt sh-file', onclick: () => file.click() }, 'From a file');
    const stop = (m, word) => h('button', { type: 'button', class: 'mbt sh-stop', onclick: () => m.stop() }, word);
    function draw_() {
      const m = making && !making.failed ? making : null,
        on = m ? m.from : over;
      el.toggleAttribute('data-making', !!m);
      el.toggleAttribute('data-over', !!on);
      el.setAttribute('aria-label', on ? `A sheet over “${on.title}”` : 'A blank sheet');
      line.placeholder = on ? 'What should be different' : 'As you see fit';
      line.hidden = !!m;
      title.hidden = !m;
      rest(m?.graph || graph, on);
      if (m) {
        title.textContent = m.title || m.wish || 'As you see fit';
        if (!isBlankOnScreen()) {
          // Wholly out of sight: keep the painting job running and defer wash canvases and draft blurring until the sheet is actually on screen.
          deferred = true;
        } else {
          deferred = false;
          // From the middle outwards, as the seeds of a sunflower lie. Each blot is baked once onto a small canvas.
          for (const [i, [, hex]] of [...m.colours.entries()].slice(m.draft ? 99 : washes.children.length)) {
            if (!isBlankOnScreen()) {
              deferred = true;
              break;
            }
            const r = Math.sqrt((i + 0.5) / 16),
              a = i * 2.39996;
            const slot = h('i', { style: { '--c': hex, '--x': `${50 + 42 * r * Math.cos(a)}%`, '--y': `${50 + 44 * r * Math.sin(a)}%` } });
            washes.append(slot);
            paintBlot(
              slot,
              hex,
              i,
              () => slot.isConnected && isBlankOnScreen(),
              () => {
                if (slot.isConnected && !slot.childElementCount) {
                  slot.remove();
                  deferred = true;
                }
              },
            );
          }
          const picSrc = m.asks || m.draft,
            look = m.asks ? 'whole' : String(m.look);
          draft.hidden = typeof picSrc !== 'string';
          if (!draft.hidden) {
            const nextKey = `${picSrc}|${look}`;
            if (draftKey !== nextKey) {
              draftKey = nextKey;
              draft.dataset.look = look;
              if (look === 'whole') {
                draft.src = picSrc;
              } else {
                softDraft(picSrc, m.look, () => !gone && draftKey === nextKey && isBlankOnScreen()).then(
                  soft => {
                    if (gone || draftKey !== nextKey) return;
                    if (!soft || !isBlankOnScreen()) {
                      draftKey = '';
                      deferred = true;
                      return;
                    }
                    draft.src = soft;
                  },
                  () => {
                    if (!gone && draftKey === nextKey && isBlankOnScreen()) draft.src = picSrc;
                    else if (!gone && draftKey === nextKey) ((draftKey = ''), (deferred = true));
                  },
                );
              }
            }
          } else {
            draftKey = '';
            draft.removeAttribute('src');
          }
        }
        if (m.asks) return consent(m);
        const doing = m.draft ? 'looks at it' : 'is painting';
        if (who.dataset.doing !== doing + m.agent)
          who.replaceChildren(
            h('p', { role: 'status' }, h('span', { class: 'mk-name', 'data-agent': m.agent }, agentName(m.agent)), ` ${doing}`),
          );
        who.dataset.doing = doing + m.agent;
        if (acts.textContent !== 'Stop') acts.replaceChildren(stop(m, 'Stop'));
        return;
      }
      deferred = false;
      delete who.dataset.doing;
      if (line !== document.activeElement) line.value = wish;
      washes.replaceChildren();
      draft.hidden = true;
      draft.removeAttribute('src');
      draftKey = '';
      markChoice(which, graph);
      if (over) acts.replaceChildren(h('button', { type: 'button', class: 'mbt sh-file', onclick: () => lie(null) }, 'A blank sheet'));
      else if (acts.firstChild !== which) acts.replaceChildren(which, fromFile); // else the one you are on stays under your hand
      if (making?.failed) say(making.failed);
      else if (agents) who.replaceChildren(...(agents.length ? names() : [h('p', null, toAgentsSettings())]));
    }
    agentsHere().then(
      list => {
        const first = store.get('lastAgent', null);
        agents = [...list].sort((a, b) => (b === first) - (a === first));
        if (!gone) draw_();
      },
      () => gone || say('The server cannot be reached.'),
    );
    async function bringIn(input) {
      const [f] = input.files;
      input.value = '';
      if (!f) return;
      try {
        const c = await takeIn(f);
        last = c.id;
        today.set(last, pictureOf(c));
        await place?.show(c);
      } catch (e) {
        toast(e.message, 6000);
      }
    }
    const syncVisible = () => {
      applyCached();
      if (deferred) draw_();
    };
    return { el, foot, draw: draw_, over: lie, hasPencil, drawPencil, applyCached, syncVisible };
  }

  // ---------- all of them ----------
  async function draw() {
    const list = [...(await all())];
    if (gone) return;
    list.push(...five);
    const ids = new Set([BLANK, ...list.map(c => c.id)]);
    for (const [id, s] of sheets) if (!ids.has(id)) (s.el.remove(), sheets.delete(id));
    sheets.set(BLANK, blank);
    for (const c of list) {
      const s = sheets.get(c.id);
      if (s && JSON.stringify(s.c) === JSON.stringify(c)) continue;
      const now = sheet(c); // new, or another file under its name
      s?.el.replaceWith(now.el);
      now.el.toggleAttribute('data-here', c.id === at);
      sheets.set(c.id, now);
    }
    const els = [blank.el, ...list.map(c => sheets.get(c.id).el)];
    els.forEach((el, i) => strip.children[i] !== el && strip.insertBefore(el, strip.children[i] || null));
    for (const [id, s] of sheets) s.foot.inert = id !== at;
    blank.draw();
    room();
    syncWindow({ force: true });
  }
  const off = onChange(what => {
    if (what === 'making') (blank.draw(), drawOn());
    else if (what === 'worn') for (const s of sheets.values()) s.c && fill(s);
    else if (what === 'gone') draw();
    else if (what === 'elsewhere') {
      const i = order().indexOf(at);
      draw().then(() => gone || sheets.has(at) || bring(order()[i] || order().at(-1)), () => {});
    }
  });
  draw().then(
    () => {
      if (gone) return;
      const first = making && !making.failed ? BLANK : [last, graph.dressed()?.id, order()[1], BLANK].find(id => sheets.has(id));
      at = null;
      bring(first, { slow: false });
      root.dataset.ready = '';
      (first === BLANK && !making ? blank.el.querySelector('input') : strip).focus({ preventScroll: true });
    },
    e => toast(e.message),
  );

  const mine = (place = {
    fly: graph.fly,
    /** One that has just been kept. words: said once it is there, when it is the sheet you were waiting at. */
    async show(c, words) {
      await draw();
      if (gone) return;
      bring(c.id, { slow: !words });
      if (words) said.textContent = words;
      return sheets.get(c.id)?.img;
    },
    /** The sheet that is being painted, in the middle and under your hand: before the first time it asks you something. */
    watch() {
      bring(BLANK);
      strip.focus({ preventScroll: true });
    },
    /** Said where you were waiting for it; anywhere else you are told. */
    failed(words) {
      if (at !== BLANK) toast(words, 9000, { label: 'See it', run: () => bring(BLANK) });
    },
  });
  onKey(['ArrowRight', 'PageDown'], () => step(1));
  onKey(['ArrowLeft', 'PageUp'], () => step(-1));
  onKey(['Home'], () => step(-1e4));
  onKey(['End'], () => step(1e4));
  onKey(['Enter'], () => {
    const s = sheets.get(at);
    if (s?.c) put(s.c);
    else blank.el.querySelector('input').focus();
  });
  onKey(['Delete'], () => sheets.get(at)?.c && !sheets.get(at).c.plain && discard(sheets.get(at)));
  onKey(['Escape'], () => go('#graph'));
  return {
    destroy() {
      gone = true;
      if (place === mine) place = null;
      stopHang();
      letGo();
      clearTimeout(resting);
      clearTimeout(seekEnd);
      clearTimeout(prefetchT);
      if (scrollRaf) cancelAnimationFrame(scrollRaf);
      off();
      removeEventListener('resize', stay);
    },
  };
}
