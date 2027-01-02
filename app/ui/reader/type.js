// The Reader keeps the specimens between the two groups of controls. Studio has a line above the foot.
import { looks } from '../js/dom.js';
import { faceList } from '../js/face-list.js';
import { calm, closeButton, prefersReducedMotion, registerOverlay } from '../js/overlay.js';
import { warmFaces } from '../js/typefaces.js';
import { h } from './set.js';

export const TYPE = { size: 20, leading: 1.56, chars: 66, edge: 'even', turned: false, numbers: false };
const STEP = { size: [17, 24, 1], leading: [1.45, 1.8, .05], chars: [56, 72, 2] };
export function fit(t) {
  const out = { ...TYPE, ...t };
  for (const k in STEP) out[k] = Math.min(STEP[k][1], Math.max(STEP[k][0], Number(out[k]) || TYPE[k]));
  return out;
}

/** Whether an archive with no saved Read choice opens books in Pages (new library) or Scroll (already used). */
export function defaultTurned(store, A = globalThis.ALEXANDRIA) {
  const saved = store?.get?.('type', null);
  if (saved && typeof saved.turned === 'boolean') return saved.turned;
  if (store?.hasReadingHistory?.()) return false;
  if (!store?.ignoresDiskHistory?.()) {
    const works = A && Array.isArray(A.works) ? A.works : [];
    for (const w of works) {
      if (!w || w.guide || String(w.id || '').startsWith('ms-')) continue;
      if ((Number(w.progress) || 0) > 0 || (Number(w.timesRead) || 0) > 0 || w.lastOpened || /^read$/i.test(String(w.status || '').trim())) {
        return false;
      }
    }
  }
  return true;
}

/** Reading type for this archive: honours any saved choice, defaults new libraries to Pages and used ones to Scroll. */
export function readingType(store, A = globalThis.ALEXANDRIA) {
  const saved = store?.get?.('type', null);
  const raw = saved && typeof saved === 'object' ? saved : {};
  const turned = typeof raw.turned === 'boolean' ? raw.turned : defaultTurned(store, A);
  return fit({ ...raw, turned });
}

export function makeDial({ name, key, show = String, get, change, labeled = true, track = false }) {
  const [lo, hi, by] = STEP[key], v = get()[key];
  const to = (d) => change({ [key]: Math.round((v + d * by) * 100) / 100, ...(key === 'size' && { ownSize: true }), ...(key === 'chars' && { ownChars: true }) });
  // The track is for the mouse: the dial round it is what the keys and a screen reader use.
  const slide = track && h('input', { type: 'range', class: 'dial-track', min: lo, max: hi, step: by, value: v, tabindex: '-1', 'aria-hidden': 'true', style: `--at: ${(v - lo) / (hi - lo)}`,
    oninput: (e) => { const n = Number(e.target.value); e.target.style.setProperty('--at', (n - lo) / (hi - lo)); e.target.parentNode.querySelector('.dial-v').textContent = show(n); },
    onchange: (e) => to((Number(e.target.value) - v) / by) });
  return h('div', { class: 'dial', role: 'spinbutton', tabindex: '0', 'data-k': key, 'aria-label': name, 'aria-valuemin': lo, 'aria-valuemax': hi, 'aria-valuenow': v, 'aria-valuetext': show(v), onkeydown: (e) => { const d = { ArrowUp: 1, ArrowRight: 1, ArrowDown: -1, ArrowLeft: -1 }[e.key]; if (d) { e.preventDefault(); e.stopPropagation(); to(d); } } },
    labeled ? h('span', { class: 'dial-n' }, name) : null,
    h('button', { type: 'button', tabindex: '-1', 'aria-hidden': 'true', disabled: v <= lo, onclick: () => to(-1) }, '−'), slide || null, slide ? null : h('span', { class: 'dial-v' }, show(v)), h('button', { type: 'button', tabindex: '-1', 'aria-hidden': 'true', disabled: v >= hi, onclick: () => to(1) }, '+'), slide ? h('span', { class: 'dial-v' }, show(v)) : null);
}

export const READING = [['edge', ['even', 'Even'], ['ragged', 'Ragged']], ['turned', [false, 'Scroll'], [true, 'Turn']], ['numbers', 'Numbers']];
// o: { host, get(), set(type), onClose(from), choices: [[key, [value, name], …] or [key, name]], more(): what else stands on it }
export function makeTypeLine(o) {
  let open = false, from = null, list, leaving = null, leaveTimer = 0, leaveEnd = null, sheetOpts = null;
  const clearLeaving = () => {
    clearTimeout(leaveTimer); leaveTimer = 0;
    if (leaveEnd) { el.removeEventListener('transitionend', leaveEnd); leaveEnd = null; }
    if (leaving) { const l = leaving; leaving = null; l.destroy(); }
  };
  const fitSheet = () => { if (open && o.sheet) o.fitSheet?.(el); };
  const el = calm(h('div', { class: 'type-line even', role: 'group', 'aria-label': 'Type', hidden: true }), { from: o.sheet ? 'right' : 'bottom' }); o.host.append(el);
  const closeBtn = closeButton(() => close({ reason: 'close-button', restoreFocus: true }), { label: 'Close', compact: !o.sheet });
  const dials = h('div', { class: 'type-dials' }), choices = h('div', { class: 'type-choices' });
  // The panel by the book: its title, then what you reach for while reading, each group beside its name.
  const group = (name, body) => h('div', { class: 'type-group', role: 'group', 'aria-label': name }, h('span', { class: 'type-name', 'aria-hidden': 'true' }, name), body);
  // A row for each choice between two; what can be laid over the page are switches, together in one row.
  const ways = () => h('div', { class: 'type-ways' }), paging = ways(), edging = ways(), showing = ways(), speaking = ways(), voiced = group('Voice', speaking);
  if (o.sheet) {
    el.classList.add('type-sheet');
    choices.append(group('Pages', paging), group('Right edge', edging), group('Show', showing), voiced);
    el.append(h('div', { class: 'type-top' }, h('strong', { class: 'type-title' }, 'Reading'), closeBtn), group('Page', dials), choices);
  }
  const warmTimer = o.sheet ? setTimeout(() => { looks('faces').catch(() => {}); warmFaces(); }, 120) : 0;
  const change = (patch) => { o.set(fit({ ...o.get(), ...patch }), patch); draw(); };
  const dial = (name, key, show) => makeDial({ name, key, show, get: o.get, change, track: o.sheet });
  const facesOf = () => ({ ...o.face(), called: 'Letters' });
  const beforeLetters = () => choices;
  const pick = (key, ...opts) => h('div', { class: 'picks', role: 'radiogroup', 'data-k': key }, opts.map(([v, name]) => { const yes = o.get()[key] === v; return h('button', { type: 'button', role: 'radio', 'aria-checked': String(yes), tabindex: yes ? '0' : '-1', onclick: () => change({ [key]: v }), onkeydown: (e) => { if (!/^Arrow/.test(e.key)) return; e.preventDefault(); e.stopPropagation(); const i = opts.findIndex((x) => x[0] === o.get()[key]); change({ [key]: opts[(i + 1) % opts.length][0] }); } }, name); }));

  const face = h('button', { type: 'button', 'data-k': 'face', 'aria-expanded': 'false', onclick: () => {
    if (list) return list.close();
    const opts = o.face();
    face.ariaExpanded = 'true';
    list = faceList({ ...opts, host: o.host, done(keep) {
      list = null;
      face.ariaExpanded = 'false';
      opts.done(keep); draw(); face.focus({ preventScroll: true });
    } });
    foot.observe(el); fitList();
  } }, 'Face');
  function fitList() {
    list?.el.style.setProperty('--foot', o.host.getBoundingClientRect().bottom - el.getBoundingClientRect().top + 'px');
  }
  const foot = new ResizeObserver(fitList);
  function draw() {
    const f = el.contains(document.activeElement) && document.activeElement.closest('[data-k]')?.dataset.k;
    const measurements = [dial('Size', 'size', String), dial('Lines', 'leading', (v) => v.toFixed(2)), dial('Width', 'chars', String)];
    const options = [...(o.choices || READING).map(([key, ...opts]) => Array.isArray(opts[0]) ? pick(key, ...opts) : h('button', { type: 'button', class: 'one', 'data-k': key, 'aria-pressed': String(!!o.get()[key]), onclick: () => change({ [key]: !o.get()[key] }) }, opts[0])), ...(o.more?.() || [])];
    if (o.sheet) {
      dials.replaceChildren(...measurements);
      const of = (k) => options.filter((x) => x.dataset.k === k), spoken = of('voice');
      paging.replaceChildren(...of('turned'));
      edging.replaceChildren(...of('edge'));
      showing.replaceChildren(...options.filter((x) => !x.classList.contains('picks') && x.dataset.k !== 'voice'));
      speaking.replaceChildren(...spoken); voiced.hidden = !spoken.length;
      list?.el.style.setProperty('--sample', o.sampleSize() + 'px');
    } else el.replaceChildren(...(o.face ? [face] : []), ...measurements, ...options, closeBtn);
    if (f) { const x = el.querySelector(`[data-k="${f}"]`) || el.querySelector('.dial'); (x.matches('[tabindex],button') ? x : x.querySelector('[tabindex="0"]')).focus({ preventScroll: true }); }
  }
  function shut({ restoreFocus = true, reason = 'program' } = {}) {
    if (!open) return;
    const keep = o.beforeClose?.() || null;
    open = false;
    el.hidden = true;
    if (o.sheet) {
      o.clearSheet?.(el, { immediate: prefersReducedMotion() });
      if (!document.querySelector('.type-sheet:not([hidden])')) document.body.classList.remove('type-sheet-open');
    }
    if (list) {
      const l = list, opts = sheetOpts;
      list = null; sheetOpts = null;
      if (o.sheet) {
        opts?.done(false);
        clearLeaving();
        if (prefersReducedMotion()) {
          l.destroy();
        } else {
          leaving = l;
          l.el.inert = true;
          leaveEnd = (e) => { if (e.target === el && (e.propertyName === 'transform' || e.propertyName === 'opacity')) clearLeaving(); };
          el.addEventListener('transitionend', leaveEnd);
          const raw = getComputedStyle(el).transitionDuration;
          const ms = Math.max(0, ...String(raw || '').split(',').map((s) => { const n = parseFloat(s); return Number.isFinite(n) && n > 0 ? (/ms$/i.test(s.trim()) ? n : n * 1000) : 0; }));
          if (ms <= 0) clearLeaving();
          else leaveTimer = setTimeout(clearLeaving, Math.ceil(ms) + 60);
        }
      } else {
        l.destroy();
      }
    }
    o.onClose(from, { restoreFocus, reason, keep });
  }
  const reg = registerOverlay({
    el,
    group: 'panel',
    dismissOutside: true,
    trigger: o.trigger || null,
    ignoreOutside: (t) => Boolean(list?.el?.contains?.(t)),
    handleFocus: false,
    isOpen: () => open,
    onClose: (info) => shut(info),
  });
  function show(by) {
    clearLeaving();
    from = by || document.activeElement;
    const opts = o.sheet && o.face && facesOf();
    sheetOpts = opts || null;
    open = true; el.hidden = false;
    if (o.sheet) {
      document.body.classList.add('type-sheet-open');
      o.fitSheet?.(el);
    }
    reg.open({ from, trigger: o.trigger || by || null });
    if (opts) {
      list = faceList({ ...opts, host: el, before: beforeLetters(),
        picked() { opts.done(true); draw(); },
        done() { list = null; sheetOpts = null; opts.done(false); reg.close({ reason: 'escape', restoreFocus: true }); },   // read the current place before the book widens
      });
    }
    draw();
    el.querySelector('.dial').focus({ preventScroll: true });
  }
  function close({ reason = 'program', restoreFocus } = {}) {
    if (!open) return;
    if (!reg.close({ reason, restoreFocus })) shut({ reason, restoreFocus: restoreFocus ?? true });
  }
  el.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close({ reason: 'escape', restoreFocus: true }); } });
  return { el, show, close, draw, fit: fitSheet, get open() { return open; }, destroy() { clearTimeout(warmTimer); clearLeaving(); if (o.sheet) o.clearSheet?.(el, { immediate: true }); reg.destroy(); list?.destroy(); foot.disconnect(); el.remove(); if (o.sheet && !document.querySelector('.type-sheet:not([hidden])')) document.body.classList.remove('type-sheet-open'); } };
}

// A message that is wider than the room between the buttons stands on a line of its own above them.
export function fits(foot, status) {
  foot.classList.remove('tall');
  if (!foot.classList.contains('saying')) return;
  const prev = status.style.whiteSpace;
  status.style.whiteSpace = 'nowrap';
  const wide = status.offsetWidth > status.parentNode.clientWidth + 1;
  status.style.whiteSpace = prev;
  foot.classList.toggle('tall', wide || status.offsetHeight > foot.clientHeight);
}
