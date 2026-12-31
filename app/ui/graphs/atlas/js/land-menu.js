/* The land's own menu: right press on a land's name (or keyboard when a land is reached).
   Only three things: Only this, Colour (the theme's seven hues plus the land's own), Shut / Open.
   Sharp theme-native surface, no rounded corners, soft entrance/exit, closes on Escape or outside press. */
import { FAMILY_LABELS, hex } from './dress.js';

const STYLE = `
#land-menu {
  position: fixed; z-index: 40; min-width: 172px;
  background: var(--ground); color: var(--ink);
  border: 1px solid color-mix(in srgb, var(--ink) 26%, var(--ground));
  border-radius: 0; padding: 5px 0;
  font: 500 13.5px/1.35 var(--label, serif);
  opacity: 0; visibility: hidden; transform: translateY(-3px);
  transition: opacity .16s ease, transform .16s ease, visibility 0s .16s;
  user-select: none;
}
#land-menu.on {
  opacity: 1; visibility: visible; transform: none;
  transition: opacity .16s ease, transform .16s ease;
}
@media (prefers-reduced-motion: reduce) { #land-menu { transition: none; } }
#land-menu .lm-act {
  all: unset; box-sizing: border-box; display: flex; align-items: center; justify-content: space-between;
  width: 100%; padding: 6px 12px; cursor: pointer; color: var(--ink); border-radius: 0;
}
#land-menu .lm-act:hover, #land-menu .lm-act:focus-visible {
  background: color-mix(in srgb, var(--ink) 9%, var(--ground));
}
#land-menu .lm-act:focus-visible { outline: 2px solid var(--accent); outline-offset: -2px; }
#land-menu .lm-act[aria-pressed="true"]::after { content: '·'; font-size: 18px; line-height: 1; color: var(--accent); }
#land-menu .lm-col {
  padding: 6px 12px 8px;
  border-top: 1px solid color-mix(in srgb, var(--ink) 13%, var(--ground));
  border-bottom: 1px solid color-mix(in srgb, var(--ink) 13%, var(--ground));
}
#land-menu .lm-col-lbl {
  display: block; font-size: 11.5px; color: var(--soft); margin-bottom: 6px; letter-spacing: .02em;
}
#land-menu .lm-swatches { display: flex; gap: 5px; align-items: center; }
#land-menu .lm-sw {
  all: unset; box-sizing: border-box; width: 15px; height: 15px; cursor: pointer; border-radius: 0;
  border: 1px solid color-mix(in srgb, var(--ink) 30%, transparent);
  position: relative; flex: none;
}
#land-menu .lm-sw[aria-checked="true"] { outline: 1.5px solid var(--ink); outline-offset: 2px; }
#land-menu .lm-sw:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
#land-menu .lm-sw.lm-own::after {
  content: ''; position: absolute; inset: 2px;
  background: linear-gradient(-45deg, transparent 43%, var(--ground) 43%, var(--ground) 57%, transparent 57%);
}
`;

export function createLandMenu({ onOnly, onColour, onToggleShut, getLook, getDefaultHue }) {
  if (!document.getElementById('land-menu-style')) {
    const style = document.createElement('style');
    style.id = 'land-menu-style';
    style.textContent = STYLE;
    document.head.appendChild(style);
  }

  const root = document.createElement('div');
  root.id = 'land-menu';
  root.setAttribute('role', 'menu');
  root.setAttribute('aria-label', 'Land actions');
  root.hidden = true;
  document.body.appendChild(root);

  let currentLand = -1;
  let returnTo = null;
  let rowOnly = null;
  let rowShut = null;
  let swatches = [];

  const isOpen = () => !root.hidden && root.classList.contains('on');

  function close({ restoreFocus = false } = {}) {
    if (root.hidden && !root.classList.contains('on')) return;
    currentLand = -1;
    root.classList.remove('on');
    root.hidden = true;
    const back = returnTo;
    returnTo = null;
    if (restoreFocus && back && typeof back.focus === 'function') {
      back.focus({ preventScroll: true });
    }
  }

  function render({ landIdx, isOnly, isShut, chosenHue, chosenFamily, chosenColour }) {
    const look = getLook();
    const hues = (look && Array.isArray(look.hues) ? look.hues : []).slice(0, 7);
    const families = (look && Array.isArray(look.families) ? look.families : []).slice(0, 7);
    const ownHex = hex(getDefaultHue(landIdx) || look?.soft || [0.5, 0.5, 0.5]);

    root.replaceChildren();

    rowOnly = document.createElement('button');
    rowOnly.type = 'button';
    rowOnly.className = 'lm-act';
    rowOnly.setAttribute('role', 'menuitem');
    rowOnly.setAttribute('aria-pressed', isOnly ? 'true' : 'false');
    rowOnly.textContent = 'Only this';
    rowOnly.addEventListener('click', () => {
      const k = currentLand;
      close({ restoreFocus: true });
      if (k >= 0) onOnly(k);
    });

    const colWrap = document.createElement('div');
    colWrap.className = 'lm-col';
    const colLbl = document.createElement('span');
    colLbl.className = 'lm-col-lbl';
    colLbl.textContent = 'Colour';
    const group = document.createElement('div');
    group.className = 'lm-swatches';
    group.setAttribute('role', 'radiogroup');
    group.setAttribute('aria-label', 'Colour');

    swatches = [];
    const makeSwatch = (hueIdx, fam, colourHex, label, isOwn = false) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'lm-sw' + (isOwn ? ' lm-own' : '');
      b.setAttribute('role', 'radio');
      b.setAttribute('aria-label', label);
      const checked = isOwn
        ? (chosenFamily == null && chosenHue == null && chosenColour == null)
        : (chosenFamily != null ? chosenFamily === fam : chosenHue === hueIdx);
      b.setAttribute('aria-checked', checked ? 'true' : 'false');
      b.style.background = colourHex;
      b.dataset.hue = isOwn ? 'own' : String(hueIdx);
      if (fam) b.dataset.family = fam;
      b.addEventListener('click', () => {
        if (currentLand < 0) return;
        onColour(currentLand, isOwn ? null : { family: fam || null, hue: hueIdx });
        swatches.forEach(s => s.setAttribute('aria-checked', s === b ? 'true' : 'false'));
      });
      swatches.push(b);
      group.appendChild(b);
    };

    hues.forEach((c, idx) => {
      const fam = families[idx] || null;
      makeSwatch(idx, fam, hex(c), (fam && FAMILY_LABELS[fam]) || `Hue ${idx + 1}`, false);
    });
    makeSwatch(null, null, ownHex, "Land's own", true);
    colWrap.append(colLbl, group);

    rowShut = document.createElement('button');
    rowShut.type = 'button';
    rowShut.className = 'lm-act';
    rowShut.setAttribute('role', 'menuitem');
    rowShut.textContent = isShut ? 'Open' : 'Shut';
    rowShut.addEventListener('click', () => {
      const k = currentLand;
      close({ restoreFocus: true });
      if (k >= 0) onToggleShut(k);
    });

    root.append(rowOnly, colWrap, rowShut);
  }

  function open({ landIdx, x, y, isOnly, isShut, chosenHue, chosenFamily = null, chosenColour = null, returnFocus = null }) {
    currentLand = landIdx;
    returnTo = returnFocus;
    render({ landIdx, isOnly, isShut, chosenHue, chosenFamily, chosenColour });
    root.hidden = false;
    root.style.left = '0px';
    root.style.top = '0px';
    const rect = root.getBoundingClientRect();
    const px = Math.max(8, Math.min(window.innerWidth - rect.width - 8, Math.round(x)));
    const py = Math.max(8, Math.min(window.innerHeight - rect.height - 8, Math.round(y)));
    root.style.left = `${px}px`;
    root.style.top = `${py}px`;
    // Force layout so the soft opacity/translate transition runs cleanly while `.on` is set immediately for keyboard guards.
    void root.offsetWidth;
    root.classList.add('on');
    rowOnly?.focus({ preventScroll: true });
  }

  // Stop keys inside the menu from bubbling to hosted.js while supporting full keyboard navigation.
  root.addEventListener('keydown', e => {
    e.stopPropagation();
    if (e.key === 'Escape') {
      e.preventDefault();
      close({ restoreFocus: true });
      return;
    }
    const active = document.activeElement;
    const swIdx = swatches.indexOf(active);
    const activeSwatch = () => swatches.find(s => s.getAttribute('aria-checked') === 'true') || swatches[0];

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (active === rowOnly) activeSwatch()?.focus({ preventScroll: true });
      else if (swIdx >= 0) rowShut?.focus({ preventScroll: true });
      else rowOnly?.focus({ preventScroll: true });
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (active === rowShut) activeSwatch()?.focus({ preventScroll: true });
      else if (swIdx >= 0) rowOnly?.focus({ preventScroll: true });
      else rowShut?.focus({ preventScroll: true });
    } else if (e.key === 'ArrowRight' && swIdx >= 0) {
      e.preventDefault();
      swatches[(swIdx + 1) % swatches.length]?.focus({ preventScroll: true });
    } else if (e.key === 'ArrowLeft' && swIdx >= 0) {
      e.preventDefault();
      swatches[(swIdx - 1 + swatches.length) % swatches.length]?.focus({ preventScroll: true });
    } else if (e.key === 'Home') {
      e.preventDefault();
      (swIdx >= 0 ? swatches[0] : rowOnly)?.focus({ preventScroll: true });
    } else if (e.key === 'End') {
      e.preventDefault();
      (swIdx >= 0 ? swatches[swatches.length - 1] : rowShut)?.focus({ preventScroll: true });
    }
  });

  // Close on any press outside the menu.
  document.addEventListener('pointerdown', e => {
    if (!isOpen()) return;
    if (root.contains(e.target)) return;
    close({ restoreFocus: false });
  }, true);

  // Close on Escape even if focus drifted outside the menu while it was open.
  document.addEventListener('keydown', e => {
    if (!isOpen() || e.key !== 'Escape') return;
    e.preventDefault();
    e.stopPropagation();
    close({ restoreFocus: true });
  }, true);

  return { open, close, isOpen, el: root, current: () => currentLand };
}
