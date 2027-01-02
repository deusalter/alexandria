// A picture in a book, brought nearer. It leaves its place on the page and stands alone on the paper; pressed again it is
// larger still, and follows the hand. What brought it takes it back: Escape, a press beside it, or Close.
// The pictures of a manuscript come nearer in the same way (desk/pictures.js).
import { h } from './set.js';
import { makeWheelKind } from '../js/wheel.js';

const clamp = (v, a, b) => Math.max(a, Math.min(b, v)), AIR = 28;
/** The picture at this place on the page, when there is more of it to see than the page shows (set.js says which). */
const PLATES = '.plate img[role=button]';
export const plateAt = (el) => el?.closest?.(PLATES) || null;

// o: { host, scale(), onClose(from) }
export function makePlate(o) {
  let own = null, room = null, w = 0, tall = 0, k = 1, x = 0, y = 0, closer = 2, most = 4, hand = null, turn = 0;   // own: the picture on the page; k: how many times as large as the whole
  const pic = h('img', { class: 'near-pic', alt: '', draggable: 'false' }), stage = h('div', { class: 'near-stage' }, pic), name = h('p', { class: 'near-name', dir: 'auto' });
  const size = h('button', { type: 'button', title: 'Enlarge (Z)', onclick: () => look() }, 'Enlarge'), shut = h('button', { type: 'button', title: 'Close (Esc)', onclick: () => close() }, 'Close');
  const el = h('section', { class: 'near-plate even', role: 'dialog', 'aria-modal': 'true', tabindex: '-1', hidden: true }, stage, h('div', { class: 'near-foot' }, size, name, shut)); o.host.append(el);

  // The whole of it with air around, and at most half as large again as it was drawn.
  function measure() {
    const r = stage.getBoundingClientRect(), air = AIR * o.scale(), drawn = 'drawn' in own.dataset, box = own.getBoundingClientRect(), nw = (!drawn && own.naturalWidth) || box.width || 300, nh = (!drawn && own.naturalHeight) || box.height || 150;
    const s = Math.min((r.width - 2 * air) / nw, (r.height - 2 * air) / nh, drawn ? Infinity : 1.5); room = { w: r.width, h: r.height, left: r.left, top: r.top, air }; w = nw * s; tall = nh * s; closer = drawn ? 2.5 : clamp(1 / s, 2, 4); most = drawn ? 8 : Math.max(4, 2 / s);
    pic.style.width = w + 'px'; pic.style.height = tall + 'px';
  }
  const lay = (x, y, k) => { pic.style.transform = `translate(${x}px, ${y}px) scale(${k})`; };
  function put(still) {
    const over = (len, all, at) => len <= all ? (all - len) / 2 : clamp(at, all - room.air - len, room.air); x = over(w * k, room.w, x); y = over(tall * k, room.h, y);
    pic.classList.toggle('still', !!still); lay(x, y, k); const near = k > 1.01; el.classList.toggle('closer', near); size.title = `${size.textContent = near ? 'Whole' : 'Enlarge'} (Z)`;
  }
  // What is under the hand stays under it.
  function to(next, px = room.w / 2, py = room.h / 2, still = false) { next = clamp(next, 1, most); x = px - (px - x) * next / k; y = py - (py - y) * next / k; k = next; put(still); }
  const look = (px, py) => to(k > 1.01 ? 1 : closer, px, py);
  const home = () => { const r = own.isConnected && own.getBoundingClientRect(); return r && r.width && r.bottom > room.top && r.top < room.top + room.h && r.right > room.left && r.left < room.left + room.w ? r : null; };   // where it stands on the page, when that is in sight
  const fly = (r) => lay(r.left - room.left, r.top - room.top, r.width / w);

  let from = null, lastMain = null;
  const syncPlateOpen = (on) => {
    const active = Boolean(on || document.querySelector('.near-plate:not([hidden])'));
    const main = document.getElementById('main');
    if (lastMain && lastMain !== main) lastMain.classList.remove('plate-open');
    lastMain = active ? main : null;
    main?.classList.toggle('plate-open', active);
    document.documentElement.classList.toggle('plate-open', active);
  };
  /** said, lang: its words, where they do not stand under it in the page as a book's do. */
  function show(img, { said, lang } = {}) {
    if (!img || own) return; own = img; from = document.activeElement; const mine = ++turn; said ??= img.closest('.plate')?.querySelector('figcaption')?.textContent || '';
    pic.src = img.currentSrc || img.src; pic.alt = img.alt; el.setAttribute('aria-label', img.alt || said || 'Picture'); name.textContent = said; name.lang = lang || img.closest('[lang]')?.lang || '';
    el.hidden = false; syncPlateOpen(true); k = 1; measure(); const r = home(); if (r) { pic.classList.add('still'); fly(r); } void el.offsetWidth; if (mine !== turn) return;
    img.classList.add('lent'); el.classList.add('here'); put(); el.focus({ preventScroll: true });
  }
  // once: something else is coming in its place. Returns where the keyboard came from, if it was here.
  function close(once = false) {
    if (!own) return null; const img = own, had = el.contains(document.activeElement) ? (from === document.body ? img : from) : null, r = !once && home(), mine = ++turn; drop(); el.classList.remove('here', 'closer'); pic.classList.remove('still'); if (r) fly(r); own = from = null;
    const done = () => { if (img !== own) img.classList.remove('lent'); if (mine === turn) { el.hidden = true; pic.removeAttribute('src'); syncPlateOpen(false); } }; if (once) done(); else Promise.allSettled(el.getAnimations({ subtree: true }).map((a) => a.finished)).then(done);
    if (had && !once) o.onClose(had);
    return had;
  }

  stage.addEventListener('pointerdown', (e) => { if (!own || e.button) return; e.preventDefault(); el.focus({ preventScroll: true }); hand = { x: e.clientX, y: e.clientY, far: 0 }; stage.setPointerCapture(e.pointerId); });
  stage.addEventListener('pointermove', (e) => { if (!hand) return; const dx = e.clientX - hand.x, dy = e.clientY - hand.y; hand.x = e.clientX; hand.y = e.clientY; hand.far += Math.abs(dx) + Math.abs(dy); if (k > 1.01 && hand.far > 5) { stage.classList.add('held'); x += dx; y += dy; put(true); } });
  const drop = () => { hand = null; stage.classList.remove('held'); }; stage.addEventListener('pointercancel', drop);
  stage.addEventListener('pointerup', (e) => { if (!hand) return; const { far } = hand; drop(); if (far > 5) return; const px = e.clientX - room.left, py = e.clientY - room.top; if (px >= x && px <= x + w * k && py >= y && py <= y + tall * k) look(px, py); else close(); });
  const wheelKind = makeWheelKind();
  el.addEventListener('wheel', (e) => {
    if (!own) return;
    e.preventDefault();
    const unit = [1, 16, 120][e.deltaMode] || 1;
    const dx = e.deltaX * unit, dy = e.deltaY * unit;
    const kind = wheelKind(e);
    const px = clamp(e.clientX - room.left, 0, room.w);
    const py = clamp(e.clientY - room.top, 0, room.h);
    if (kind === 'pinch') return to(k * Math.exp(clamp(-dy * .009, -0.12, 0.12)), px, py, true);
    if (kind === 'wheel') return to(k * Math.exp(clamp(-dy * .0025, -0.35, 0.35)), px, py, true);
    if (k > 1.01) { x -= dx; y -= dy; put(true); }
  }, { passive: false });
  const ro = new ResizeObserver(() => { if (own && el.classList.contains('here')) { measure(); put(true); } }); ro.observe(stage);

  const STEP = { ArrowLeft: [1, 0], ArrowRight: [-1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] };
  /** True when the key was the picture's. While it is here, no key turns the page behind it. */
  function key(e) {
    if (!own) return false; const near = k > 1.01, by = STEP[e.key], on = document.activeElement?.closest?.('button');
    if (e.key === 'Tab') { ([size, shut][on === size ? 1 : on === shut ? 0 : e.shiftKey ? 1 : 0]).focus(); return true; }
    if (e.key === 'Escape') { if (near) to(1); else close(); } else if (by) { if (near) { x += by[0] * 90; y += by[1] * 90; put(); } } else if (on && (e.key === 'Enter' || e.key === ' ')) return false;
    else if (/^z$/i.test(e.key) || e.key === 'Enter' || e.key === ' ') look(); else if (e.key === '+' || e.key === '=') to(k * 1.4); else if (e.key === '-') to(k / 1.4); else return /^(Page|Home|End)/.test(e.key);
    return true;
  }
  /** The picture nearest to the middle of what is in sight. */
  function inSight(scroller, all = PLATES, seen) {   // seen(img): in pages, whether it stands on the page that is open
    const s = scroller.getBoundingClientRect(), far = (r) => Math.abs((r.top + r.bottom) / 2 - (s.top + s.bottom) / 2);
    return [...scroller.querySelectorAll(all)].map((img) => [img, img.getBoundingClientRect()]).filter(([, r]) => r.width && r.bottom > s.top + 20 && r.top < s.bottom - 20 && r.left >= s.left - 1 && r.right <= s.right + 1).filter(([img]) => !seen || seen(img)).sort((a, b) => far(a[1]) - far(b[1]))[0]?.[0] || null;
  }
  return { el, show, close, key, inSight, get open() { return !!own; }, destroy() { ro.disconnect(); el.remove(); syncPlateOpen(false); } };
}
