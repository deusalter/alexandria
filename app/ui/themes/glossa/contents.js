// The contents of a book: every chapter ends in a printer's swelled rule as long as the chapter is, beside the longest of the book,
// and as heavy as it is long. It is red as far as you have read.
import * as kit from '../../js/theme-kit.js';

const letters = (t) => t.chars || (t.blocks || []).reduce((n, b) => n + (b.text || '').length, 0) || (t.words || 1) * 6;

/** For each chapter how long it is, 0 to 1 of the longest, and how much of it lies behind you. far: how much of the book does. */
export function rules(chapters, far) {
  const all = chapters.map(letters), most = Math.max(...all), at = far * all.reduce((a, b) => a + b, 0); let before = 0;
  return new Map(chapters.map((c, i) => { const read = Math.max(0, Math.min(1, (at - before) / all[i])); before += all[i]; return [c.id, { long: all[i] / most, read: read > .9995 ? 1 : read }]; }));
}

const drawn = new WeakSet();
export function contents(main) {
  let list = null;
  const here = () => main.querySelector('.page-panel .pp-list');
  const clear = () => list?.querySelectorAll('.gl-long').forEach((x) => x.remove());
  function draw() {
    const rows = [...list.children].filter((r) => r.matches('.pp-row.chapter') && r._place); if (!rows.length) return;
    const work = kit.A.get(kit.A.get(rows[0]._place.textId)?.workId); if (!work) return;
    const chapters = (work.anchorTexts?.length ? work.anchorTexts.map((t) => kit.A.get(t)) : kit.A.texts.filter((t) => t.workId === work.id)).filter(Boolean); if (chapters.length < 2) return;
    const all = rules(chapters, /^read$/i.test(work.status || '') ? 1 : kit.store.get('place.' + work.id, null)?.book ?? work.progress ?? 0);
    // Contents reuses its rows when reopened. The rule survives, but the place can change.
    for (const r of rows) {
      const x = all.get(r._place.textId); if (!x) continue;
      let rule = r.querySelector('.gl-long');
      if (!rule) r.append(rule = kit.h('i', { class: 'gl-long', 'aria-hidden': 'true' }));
      rule.style.setProperty('--long', x.long.toFixed(4));
      rule.style.setProperty('--read', (x.read * 100).toFixed(2) + '%');
    }
  }
  function look() {
    if (document.documentElement.dataset.theme !== 'glossa') { clear(); if (list) drawn.delete(list); watch.disconnect(); return; }
    if (list && !list.isConnected) { watch.disconnect(); return; }
    if (list) return draw();
    // The book comes a moment after its place.
    list = here(); if (!list) return;
    watch.disconnect(); if (drawn.has(list)) return; drawn.add(list);
    for (const at of [list, main]) watch.observe(at, { childList: true });
    watch.observe(document.documentElement, { attributeFilter: ['data-theme'] }); draw();
  }
  const watch = new MutationObserver(look);
  watch.observe(main, { childList: true, subtree: true }); watch.observe(document.documentElement, { attributeFilter: ['data-theme'] }); look();
}
