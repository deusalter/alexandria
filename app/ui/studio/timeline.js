// The line of time in History: the days you wrote on as a quiet calendar, the newest week at the top, and under a week the
// versions you named in it, by their names. Left and Right go a day back and on, Up and Down a week, Page Up and Down a month.
import { h } from '../reader/set.js';

const DAY = 864e5, two = (n) => String(n).padStart(2, '0');
const dayOf = (d) => `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
const noon = (day) => new Date(day + 'T12:00:00');
const monday = (day) => { const d = noon(day); d.setDate(d.getDate() - (d.getDay() + 6) % 7); return dayOf(d); };
const long = (d) => d.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
const month = (day) => noon(day).toLocaleDateString('en-GB', { month: 'long', ...(day.slice(0, 4) !== String(new Date().getFullYear()) && { year: 'numeric' }) });
const CAME = { pasted: 'pasted', quoted: 'quoted', suggested: 'suggested', restored: 'brought back' };
let lines = 0;

/** choose(version id) is called when you choose another entry. num(n) writes a number as the page does. */
export function makeTimeline({ choose, num = String }) {
  // What a day added and took away, in words.
  const told = (d = {}) => {
    const out = [], put = (n, what) => { if (n) out.push(`${num(n)} ${what}`); };
    put(d.written, 'written'); put(d.untold?.added, 'added'); for (const k in CAME) put(d.came?.[k], CAME[k]); put(d.elsewhere, 'from elsewhere'); put((d.out || 0) + (d.untold?.out || 0), 'taken out');
    return out;
  };
  const own = 'ht-' + ++lines + '-';
  const list = h('div', { class: 'ht-list', role: 'listbox', tabindex: '0', 'aria-label': 'Days you wrote and versions you named' });
  const beneath = h('div', { class: 'ht-beneath', hidden: true });
  const el = h('div', { class: 'ht' }, list, beneath);
  let all = [], rows = [], on = null;

  // A day stands for the version it began with, or the last one before it.
  const ofDay = (versions, day) => (versions.findLast((v) => dayOf(new Date(v.at)) === day) || versions.find((v) => dayOf(new Date(v.at)) < day) || versions.at(-1))?.id ?? null;

  function set(versions, days) {
    const record = new Map((days || []).map((d) => [d.day, d]));
    const written = new Map((days || []).map((d) => [d.day, d.written || 0]));
    for (const v of versions) { const k = dayOf(new Date(v.at)); if (!written.has(k)) written.set(k, 0); }
    const most = Math.max(1, ...written.values());
    const weeks = new Map();
    const week = (day) => { const k = monday(day); if (!weeks.has(k)) weeks.set(k, { days: [], named: [] }); return weeks.get(k); };
    for (const [day, n] of written) week(day).days.push({ key: 'd:' + day, day, id: ofDay(versions, day), n, told: told(record.get(day)) });
    for (const v of versions) if (v.name) { const d = new Date(v.at); week(dayOf(d)).named.push({ key: v.id, day: dayOf(d), id: v.id, name: v.name, at: d.getTime() }); }

    all = []; rows = [];
    const option = (entry, attrs, ...kids) => {
      entry.el = h('div', { role: 'option', id: own + all.length, 'aria-selected': 'false', onclick: () => pick(entry, true), ...attrs }, ...kids);
      all.push(entry);
      return entry.el;
    };
    const out = [];
    let said = '';
    for (const k of [...weeks.keys()].sort().reverse()) {
      const w = weeks.get(k), newest = [...w.days.map((d) => d.day), ...w.named.map((x) => x.day)].sort().at(-1);
      if (month(newest) !== said) { said = month(newest); out.push(h('p', { class: 'ht-month', 'aria-hidden': 'true' }, said)); }
      if (w.days.length) {
        const row = [];
        out.push(h('div', { class: 'ht-week', role: 'presentation' }, ...w.days.sort((a, b) => a.day.localeCompare(b.day)).map((d) => {
          d.column = (noon(d.day).getDay() + 6) % 7;
          d.time = noon(d.day).getTime();
          row.push(d);
          return option(d, { class: 'ht-day', style: `grid-column:${d.column + 1};--much:${(d.n / most).toFixed(3)}`, 'aria-label': [long(noon(d.day)), ...d.told].join(', ') }, h('b', null, String(noon(d.day).getDate())), h('i', null));
        })));
        rows.push(row);
      }
      for (const x of w.named.sort((a, b) => b.at - a.at)) {
        x.column = (noon(x.day).getDay() + 6) % 7;
        x.time = x.at;
        out.push(option(x, { class: 'ht-named', 'aria-label': `${x.name}, ${long(noon(x.day))}` }, h('span', { class: 'ht-name' }, x.name), h('span', { class: 'ht-when' }, String(noon(x.day).getDate()))));
        rows.push([x]);
      }
    }
    list.replaceChildren(...out);
    on = all.find((e) => e.key === on?.key) || null;
    if (on) mark(on);
  }

  function mark(entry) {
    for (const e of all) e.el.setAttribute('aria-selected', String(e === entry));
    list.setAttribute('aria-activedescendant', entry.el.id);
    on = entry;
    entry.el.scrollIntoView?.({ block: 'nearest' });
  }
  function pick(entry, tell) {
    if (!entry) return;
    mark(entry);
    if (tell) choose(entry.id);
  }

  list.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey || !on) return;
    const inOrder = [...all].sort((a, b) => b.time - a.time), i = inOrder.indexOf(on);
    const line = rows.findIndex((r) => r.includes(on));
    const inLine = (k) => rows[k]?.reduce((a, b) => (Math.abs(b.column - on.column) < Math.abs(a.column - on.column) ? b : a));
    const inMonth = (by) => { let k = i; while (inOrder[k + by] && inOrder[k].day.slice(0, 7) === on.day.slice(0, 7)) k += by; return inOrder[k]; };
    const to = {
      ArrowLeft: () => inOrder[i + 1], ArrowRight: () => inOrder[i - 1],
      ArrowDown: () => inLine(line + 1), ArrowUp: () => inLine(line - 1),
      PageDown: () => inMonth(1), PageUp: () => inMonth(-1),
      Home: () => inOrder[0], End: () => inOrder.at(-1),
    }[e.key];
    if (!to) return;
    e.preventDefault();
    e.stopPropagation();
    pick(to(), true);
  });

  return {
    el,
    set,
    // The version that now stands chosen, by a day ('d:2026-12-01') or by its own id.
    choose(key) {
      const entry = all.find((e) => e.key === key) || all.find((e) => e.id === key && e.key.startsWith('d:')) || all.find((e) => !e.key.startsWith('d:') && e.id === key) || (all.find((e) => e.time >= 0) && [...all].sort((a, b) => b.time - a.time)[0]);
      pick(entry, false);
      return key.startsWith('d:') ? entry?.id : key;
    },
    beneath(node) {
      beneath.hidden = !node;
      beneath.replaceChildren(...(node ? [on?.told?.length ? h('p', { class: 'ht-told' }, on.told.join('  ·  ')) : null, node].filter(Boolean) : []));
    },
    destroy() { el.remove(); },
  };
}
