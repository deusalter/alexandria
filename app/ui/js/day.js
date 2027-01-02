// A day, picked from one month in the theme, where the system drew its own calendar. The button says the day; pressed,
// it lays the month under itself. Arrows walk the days, Page Up and Down the months (with Shift the years), Enter takes
// one, Delete takes the day away, Esc leaves it as it was.
import { h } from './dom.js';
import { DAYS, MONTHS, dayOf, iso, longDate } from './mind/dates.js';
import { calm, leaveGhost, registerOverlay, setOrigin } from './overlay.js';

const info = () => { try { const l = new Intl.Locale(navigator.language); return (l.getWeekInfo?.() || l.weekInfo)?.firstDay; } catch { return null; } };
const later = (d, months) => { const to = new Date(d.getFullYear(), d.getMonth() + months, 1, 12); to.setDate(Math.min(d.getDate(), new Date(to.getFullYear(), to.getMonth() + 1, 0).getDate())); return to; };
const plus = (d, days) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + days, 12);

/** The button, with `value` ('YYYY-MM-DD' or ''), `set(value)` and `leaf` (null while shut). Put `el` where it is read. */
export function dayField({ label, className = null, onPick }) {
  const button = h('button', { type: 'button', class: className, title: label, 'aria-label': label, 'aria-haspopup': 'dialog', 'aria-expanded': 'false' });
  const el = h('span', { class: 'day-field' }, button);
  let leaf = null, reg = null, on = null; // on: the day the keys are at
  const first = (info() || 1) % 7; // the day a week begins with, 0 a Sunday

  function set(value) {
    const was = button.value;
    button.value = value || '';
    button.textContent = value ? longDate(value) : '–';
    button.setAttribute('aria-description', value ? longDate(value) : 'none');
    // Another has set the day while the month lies open: it goes there with it.
    if (!leaf || button.value === was) return;
    if (value) on = dayOf(value);
    const turn = leaf.contains(document.activeElement) ? document.activeElement.dataset.turn : null, inside = leaf.contains(document.activeElement);
    draw(inside && !turn);
    if (turn) leaf.querySelector(`[data-turn="${turn}"]`).focus({ preventScroll: true });
  }

  function finishShut(back = false) {
    if (!leaf) return;
    const gone = leaf;
    leaf = null;
    reg?.destroy();
    reg = null;
    button.setAttribute('aria-expanded', 'false');
    leaveGhost(gone);
    if (back && button.isConnected) button.focus({ preventScroll: true });
    gone.remove();
  }

  function shut(back = false) {
    if (!leaf) return;
    if (reg && reg.close({ reason: 'program', restoreFocus: back })) return;
    finishShut(back);
  }

  function take(value) {
    const was = button.value;
    shut(true);
    set(value);
    if (value !== was) onPick(value || null);
  }

  function draw(focus = true) {
    const y = on.getFullYear(), m = on.getMonth(), from = plus(new Date(y, m, 1, 12), -((new Date(y, m, 1).getDay() - first + 7) % 7));
    const today = iso(), turn = (by, name, mark) => h('button', { type: 'button', class: 'day-turn', 'aria-label': name, title: name, 'data-turn': by, onclick: () => { on = later(on, by); draw(false); leaf.querySelector(`[data-turn="${by}"]`).focus(); } }, mark);
    const weeks = [];
    for (let d = from; weeks.length < 6; d = plus(d, 7)) { // always six, so that the leaf is one size and its arrows stay put
      weeks.push(h('div', { role: 'row', class: 'day-week' }, [0, 1, 2, 3, 4, 5, 6].map((i) => {
        const day = plus(d, i), key = iso(day);
        return h('button', {
          type: 'button', role: 'gridcell', 'data-day': key, tabindex: key === iso(on) ? '0' : '-1', 'aria-label': `${DAYS[day.getDay()]} ${longDate(key)}`,
          class: [day.getMonth() !== m && 'other', key === today && 'today'].filter(Boolean).join(' ') || null, 'aria-selected': String(key === button.value), onclick: () => take(key),
        }, String(day.getDate()));
      })));
    }
    leaf.replaceChildren(...[
      h('div', { class: 'day-head' }, turn(-1, 'The month before', '‹'), h('span', { class: 'day-month', 'aria-live': 'polite' }, `${MONTHS[m]} ${y}`), turn(1, 'The month after', '›')),
      h('div', { role: 'grid', 'aria-label': `${MONTHS[m]} ${y}` },
        h('div', { role: 'row', class: 'day-week day-names' }, [0, 1, 2, 3, 4, 5, 6].map((i) => h('span', { role: 'columnheader', 'aria-label': DAYS[(first + i) % 7] }, DAYS[(first + i) % 7].slice(0, 2)))),
        weeks),
      h('button', { type: 'button', class: 'word day-none', style: button.value ? null : 'visibility:hidden', onclick: () => take('') }, 'No day'),
    ]);
    if (focus) leaf.querySelector('[tabindex="0"]').focus({ preventScroll: true });
  }

  function place() {
    const r = button.getBoundingClientRect(), w = leaf.offsetWidth, ht = leaf.offsetHeight;
    const down = r.bottom + 6 + ht <= innerHeight - 4;
    leaf.dataset.ovFrom = down ? 'down' : 'up';
    leaf.style.left = `${Math.round(Math.max(4, Math.min(r.left, innerWidth - w - 4)))}px`;
    leaf.style.top = `${Math.round(down ? r.bottom + 6 : Math.max(4, r.top - ht - 6))}px`;
    setOrigin(leaf, r, { edge: down ? 'down' : 'up' });
  }

  function keys(e) {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const done = () => { e.preventDefault(); e.stopPropagation(); };
    if (e.key === 'Escape') { done(); shut(true); return; }
    if (e.key === 'Tab') return;
    e.stopPropagation(); // what is under the leaf has its own use for these keys
    if (!e.target.dataset.day) return;
    const col = (on.getDay() - first + 7) % 7;
    const to = { ArrowLeft: () => plus(on, -1), ArrowRight: () => plus(on, 1), ArrowUp: () => plus(on, -7), ArrowDown: () => plus(on, 7), Home: () => plus(on, -col), End: () => plus(on, 6 - col), PageUp: () => later(on, e.shiftKey ? -12 : -1), PageDown: () => later(on, e.shiftKey ? 12 : 1) }[e.key];
    if (to) { done(); on = to(); draw(); }
    else if (e.key === 'Delete' || e.key === 'Backspace') { done(); take(''); }
  }

  button.addEventListener('click', () => {
    if (leaf) { shut(true); return; }
    on = dayOf(button.value || iso());
    const r = button.getBoundingClientRect();
    leaf = calm(h('div', { class: 'day-leaf even', popover: 'manual', role: 'dialog', 'aria-label': label }), { from: r.bottom + 260 <= innerHeight ? 'down' : 'up', pace: 'quick' });
    leaf.addEventListener('keydown', keys);
    // A press on the leaf between its days leaves the keys where they are.
    leaf.addEventListener('mousedown', (e) => { if (!e.target.closest('button')) e.preventDefault(); });
    el.append(leaf);
    button.setAttribute('aria-expanded', 'true');
    reg = registerOverlay({
      el: leaf,
      group: 'picker',
      coexist: true,
      dismissOutside: true,
      trigger: button,
      handleFocus: false,
      isOpen: () => !!leaf,
      onClose: ({ restoreFocus }) => finishShut(restoreFocus),
    });
    reg.open({ from: button, trigger: button });
    leaf.showPopover();
    draw(false);
    place();
    leaf.querySelector('[tabindex="0"]').focus({ preventScroll: true });
  });
  // Shut when the focus has gone elsewhere: a press outside, Tab past its end, another place.
  // Looked at a turn later: as one day is left for another the focus is, for a moment, nowhere.
  el.addEventListener('focusout', () => {
    const gone = leaf;
    setTimeout(() => { if (leaf && leaf === gone && !el.contains(document.activeElement)) shut(); });
  });
  set('');
  return { el, button, set, shut, get open() { return !!leaf; } };
}
