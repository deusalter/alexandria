// What a screen reader would say, in order, written down instead of spoken. It hears what NVDA and Narrator act on:
// where the focus goes (with the named parts of the screen it enters on the way), and what changes in a live region.
// It also knows which keys a screen reader keeps for itself, so a walk by arrows that would never reach the app fails here.
//
//   const browser = await launchBrowser({ args: EAR });
//   const ear = await listen(page);          before the first goto
//   await ear.press('ArrowDown');            → ['Open, button', '¶ On Benchmarks, chapter, 4 ties.']
//   ear.kept                                 keys that would have stayed with the screen reader
//
// A line that starts with '¶' came from a live region; '(unheard)' marks words put into a region that was not on the
// screen before them, which most screen readers miss.
import { drawn, hasOwnTime, pass } from './helpers/time.mjs';

export const EAR = ['--enable-blink-features=ComputedAccessibilityInfo'];

const inPage = () => {
  const LIVE = '[aria-live]:not([aria-live="off"]), [role="status"], [role="alert"], [role="log"]';
  const PARTS = new Set(['main', 'navigation', 'complementary', 'region', 'dialog', 'alertdialog', 'form', 'group', 'list', 'listbox', 'menu', 'tablist', 'tabpanel', 'radiogroup', 'toolbar', 'application', 'article', 'figure', 'search', 'banner']);
  const tidy = s => String(s || '').replace(/\u00ad/g, '').replace(/\s+/g, ' ').trim();
  const words = [];
  let within = [], at = null, last = '', on = null; // on: what the thing you stand on points at
  const shown = el => el.getClientRects().length > 0 && !el.closest('[aria-hidden="true"]') && getComputedStyle(el).visibility !== 'hidden';
  const partsOf = el => {
    const out = [];
    for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
      const role = p.computedRole;
      if (PARTS.has(role) && (p.computedName || /dialog|main|navigation|application/.test(role))) out.unshift(p);
    }
    return out;
  };
  const about = el => {
    const aria = n => el.getAttribute('aria-' + n);
    const state = [];
    if (aria('expanded')) state.push(aria('expanded') === 'true' ? 'open' : 'closed');
    if (aria('pressed') === 'true') state.push('pressed');
    if (aria('checked') === 'true' || el.checked) state.push('chosen');
    if (aria('selected') === 'true') state.push('chosen');
    if (aria('current') && aria('current') !== 'false') state.push('current');
    if (el.disabled || aria('disabled') === 'true') state.push('unavailable');
    const value = 'value' in el && /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) && !/^(button|checkbox|radio|submit)$/.test(el.type) ? tidy(el.value) : '';
    const dial = aria('valuetext') || aria('valuenow') || '';
    const by = aria('describedby');
    const place = aria('posinset') ? `${aria('posinset')} of ${aria('setsize')}` : '';
    // What stands over it under the mouse is read out after its name, unless it is the name, or the description is there and empty.
    const over = !el.hasAttribute('aria-description') && tidy(el.title) !== tidy(el.computedName) ? tidy(el.title) : '';
    const more = by ? by.split(/\s+/).map(id => tidy(document.getElementById(id)?.textContent)).join(' ') : tidy(aria('description')) || over;
    return [tidy(el.computedName) || (/^(paragraph|blockquote|generic|none|)$/.test(el.computedRole) || el.matches('.blk') ? tidy(el.innerText) : '') || (el.id === 'main' ? '' : '(no name)'), el.computedRole, ...state, value, dial, more, place].filter(Boolean).join(', ');
  };
  const focused = el => {
    if (!el || el === document.body) return;
    const now = partsOf(el);
    const entered = now.filter(p => !within.includes(p)).map(p => [tidy(p.computedName), p.computedRole].filter(Boolean).join(', '));
    within = [...now, el];
    at = el;
    last = about(el);
    on = document.getElementById(el.getAttribute('aria-activedescendant') || '');
    words.push({ kind: 'focus', text: [...entered, last, on ? about(on) : ''].filter(Boolean).join(' › ') });
  };
  addEventListener('focusin', e => focused(e.target), true);

  const start = () => new MutationObserver(list => {
    const heard = new Map(); // region → { added, fresh }
    let pointed = null;
    for (const m of list) {
      if (m.type === 'attributes') {
        if (m.attributeName === 'aria-activedescendant') {
          const el = document.getElementById(m.target.getAttribute('aria-activedescendant') || '');
          if (el && (m.target === document.activeElement || m.target.contains(document.activeElement))) pointed = el;
          continue;
        }
        // Shown now, hidden before: the region comes to the screen with its words already in it.
        if (m.attributeName === 'hidden' && m.oldValue !== null && !m.target.hidden) for (const r of [m.target, ...m.target.querySelectorAll('*')]) if (r.matches(LIVE)) heard.set(r, { fresh: true, added: [] });
        continue;
      }
      const near = m.target.nodeType === 1 ? m.target : m.target.parentElement;
      const region = near?.closest(LIVE);
      if (region) {
        const h = heard.get(region) || { fresh: false, added: [] };
        if (m.type === 'characterData') h.added.push(m.target); else h.added.push(...m.addedNodes);
        heard.set(region, h);
      }
      for (const n of m.addedNodes) if (n.nodeType === 1) for (const r of [n, ...n.querySelectorAll('*')]) if (r.matches(LIVE) && r !== region) heard.set(r, { fresh: true, added: [] });
    }
    if (pointed && pointed !== on) words.push({ kind: 'focus', text: about((on = pointed)) });
    // The thing you stand on opened, was pressed, or has another name now.
    if (at && at === document.activeElement && !at.isContentEditable && !/^(INPUT|TEXTAREA)$/.test(at.tagName)) {
      const now = about(at);
      if (now !== last) { last = now; words.push({ kind: 'focus', text: now }); }
    }
    for (const [r, h] of heard) {
      if (!r.isConnected || !shown(r)) continue;
      const whole = h.fresh || r.getAttribute('aria-atomic') === 'true' || (r.getAttribute('role') === 'status' && r.getAttribute('aria-atomic') !== 'false');
      const said = n => (n.nodeType === 1 ? (n.closest('[aria-hidden="true"]') || !n.getClientRects().length ? '' : n.innerText) : n.textContent);
      const text = tidy(whole ? said(r) : h.added.filter(n => n.isConnected).map(said).join(' '));
      if (text) words.push({ kind: 'live', text, lost: h.fresh && r.getAttribute('role') !== 'alert' });
    }
  }).observe(document.documentElement, { subtree: true, childList: true, characterData: true, attributes: true, attributeOldValue: true, attributeFilter: ['hidden', 'aria-activedescendant', 'aria-expanded', 'aria-pressed', 'aria-checked', 'aria-selected', 'aria-label', 'aria-disabled', 'disabled'] });
  if (document.documentElement) start(); else addEventListener('DOMContentLoaded', start);

  window.__ear = {
    take: () => words.splice(0),
    size: () => words.length,
    /** Whether the keys go to the app: a screen reader hands them over in a field, a list, a menu, or an application. */
    handsOver: () => {
      const el = document.activeElement;
      if (!el || el === document.body) return false;
      if (el.isContentEditable || /^(textbox|searchbox|combobox|listbox|option|menu|menuitem|menuitemradio|menuitemcheckbox|tab|radio|slider|spinbutton|tree|treeitem|grid|gridcell)$/.test(el.computedRole)) return true;
      return !!el.closest('[role="application"]') && !el.closest('[role="document"]');
    },
  };
};

const line = w => (w.kind === 'live' ? '¶ ' + (w.lost ? '(unheard) ' : '') + w.text : w.text);

/** held: the suite keeps answers back now and then, and they are not waited for (helpers/time.mjs). */
export async function listen(page, { held = false } = {}) {
  await page.addInitScript(inPage);
  const ear = {
    kept: [],
    /** What was said since the last time, once nothing more has come for `quiet` ms; `some`: the first of it is waited for;
        `real`: where something moves, which keeps to the time on the wall and not to the page's own (helpers/time.mjs). */
    async said({ quiet = 160, most = 4000, some = false, real = false } = {}) {
      const until = Date.now() + most;
      while (some && !(await page.evaluate(() => window.__ear.size())) && Date.now() < until) await page.waitForTimeout(20);
      let n = -1;
      for (;;) {
        const now = await page.evaluate(() => window.__ear.size());
        if (now === n || Date.now() > until) break;
        n = now;
        if (hasOwnTime(page) && !real) { await pass(page, quiet, { held }); await drawn(page); } else await page.waitForTimeout(quiet);
      }
      return (await page.evaluate(() => window.__ear.take())).map(line);
    },
    async press(key, opts) {
      const own = /^(Arrow(Up|Down|Left|Right)|Page(Up|Down)|Home|End|[a-zA-Z0-9]|Shift\+[A-Z])$/.test(key);
      if (own && !(await page.evaluate(() => window.__ear.handsOver()))) ear.kept.push(key);
      await page.keyboard.press(key);
      return ear.said(opts);
    },
  };
  return ear;
}

const bare = s => s.replace(/^¶ (\(unheard\) )?/, '').toLowerCase().replace(/[^\p{L}\p{N} ]+/gu, ' ').replace(/\s+/g, ' ').trim();
/** Said where reading takes more than a moment. Whether it does depends on the machine, so it belongs to no list of what is said. */
export const stillReading = line => /^¶ Reading your notes$/.test(line);
/** The lines of one step that say again, whole, what another line of it said. */
export function twice(lines) {
  const said = lines.map(bare), out = [];
  said.forEach((a, i) => {
    if (a.length < 4) return;
    const j = said.findIndex((b, k) => k !== i && (b === a ? k < i : (' ' + b + ' ').includes(' ' + a + ' ')));
    if (j >= 0) out.push(`"${lines[i]}" is in "${lines[j]}"`);
  });
  return out;
}
