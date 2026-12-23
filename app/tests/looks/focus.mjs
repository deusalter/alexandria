// Where the keyboard is: one of each kind of field and button of a place, with the keyboard on it, in every theme by day and
// by night. For look-on-github.mjs, from app/:   library reader studio notes full 1920x1200 do=tests/looks/focus.mjs
// A row is a kind, a column a theme and a light. It counts the pixels that change by at least 3 to 1 when the keyboard
// comes: a line of two pixels along the shorter way round is enough, for a field one pixel along its length. What has less
// is framed in red, stands first, and is named in what the tool says.
const run = async (page, name, words = '') => {
  await page.evaluate(async (n) => { (await import('/ui/js/commands.js')).run(n); }, name); await page.waitForTimeout(400);
  if (words) { await page.keyboard.type(words); await page.waitForTimeout(900); }
};
const press = (...keys) => async (p) => { for (const k of keys) { if (k.length > 1 && !/^(Alt|Control|Arrow|Enter|Tab)/.test(k)) await p.keyboard.type(k); else await p.keyboard.press(k); await p.waitForTimeout(250); } };
const STATES = {
  library: { '': null, search: (p) => run(p, 'search', 'the'), order: (p) => p.getByRole('button', { name: /^Order/ }).click(), 'add from': (p) => p.getByRole('button', { name: 'Add from' }).click(), ask: (p) => run(p, 'ask') },
  reader: { '': null, contents: press('c'), find: press('f', 'the'), type: press('y'), note: press('ArrowDown', 'n') },
  'human-memory': { '': null, 'a note': (p) => p.locator('.nc-list a, .nt-side a[href^="#human-memory/"]').first().click() },
  'bring-in': { '': null, 'a draft': async (p) => { await p.setInputFiles('.bringin input[type=file]', { name: 'draft.md', mimeType: 'application/octet-stream', buffer: Buffer.from('# Rain\n\nIt rained all night.\n\n# Morning\n\nNobody came.') }); await p.waitForSelector('.bring-row'); await p.locator('.bring-row input').first().click(); } },
  studio: { '': null, contents: press('Alt+c'), sources: press('Alt+s'), find: async (p) => { await p.locator('.cm-content').first().click(); await p.keyboard.press('Control+h'); } },
};
const TEXT = 'textarea, [contenteditable]:not([contenteditable=false]), input:not([type=checkbox], [type=radio], [type=range], [type=file], [type=color], [type=button])';

/** One of each kind that can be seen now, marked data-fx. */
const collect = (page, known, bar) => page.evaluate(([known, bar, TEXT]) => {
  const kinds = new Set(known), out = [], name = (e) => e.tagName.toLowerCase() + [...e.classList].filter((c) => !/^(on|here|is-|cm-focused|open|old)/.test(c)).slice(0, 2).map((c) => '.' + c).join('');
  for (const el of document.querySelectorAll('a[href], button, input, select, textarea, summary, [tabindex], [contenteditable]:not([contenteditable=false])')) {
    if (el.disabled || el.closest('[inert], [aria-hidden=true]') || !el.checkVisibility({ visibilityProperty: true, opacityProperty: true }) || (!bar && el.closest('#head')) || el.matches('#main, #skip, [type=file]')) continue;
    const r = el.getBoundingClientRect(), text = el.matches(TEXT); if (r.width < 4 || r.height < 4 || r.right > innerWidth || r.left < 0) continue;
    if (r.width * r.height > innerWidth * innerHeight * .3) continue; // a whole page or sheet: what you read, or the caret in it, says where you are
    if (el.tabIndex < 0 && !el.matches('a, button, input, select, textarea, [role=option], [role=menuitem], [role=menuitemradio], [role=radio], [role=tab], [role=treeitem], [role=row], [role=gridcell]')) continue;
    let up = el.parentElement; while (up && !up.classList.length && !up.id) up = up.parentElement;
    const kind = `${up ? (up.id ? '#' + up.id : name(up)) : ''} ${name(el)}${el.tagName === 'INPUT' ? `[${el.type}]` : ''}${el.getAttribute('role') ? `[${el.getAttribute('role')}]` : ''}`;
    if (kinds.has(kind)) continue; kinds.add(kind); el.dataset.fx = out.length; if (r.top < 0 || r.bottom > innerHeight) el.scrollIntoView({ block: 'nearest' });
    out.push({ kind, text, words: (el.getAttribute('aria-label') || el.placeholder || el.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 26) });
  }
  return out;
}, [[...known], bar, TEXT]);

/** In the page: compares two pictures of the window at each marked control in view, and cuts the second out. */
const compare = ([one, two, which]) => (async () => {
  const read = async (src) => { const i = new Image(); i.src = 'data:image/png;base64,' + src; await i.decode(); const c = new OffscreenCanvas(i.width, i.height), x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(i, 0, 0); return x; };
  const [a, b] = [await read(one), await read(two)], lin = (v) => ((v /= 255) <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4), light = (d, k) => .2126 * lin(d[k]) + .7152 * lin(d[k + 1]) + .0722 * lin(d[k + 2]) + .05;
  return which.map((n) => {
    const el = document.querySelector(`[data-fx="${n}"]`), r = el?.getBoundingClientRect(); if (!r || r.bottom > innerHeight || r.top < 0 || !r.width) return null;
    const x = Math.max(0, Math.floor(r.left) - 6), y = Math.max(0, Math.floor(r.top) - 6), w = Math.min(innerWidth, Math.ceil(r.right) + 6) - x, h = Math.min(innerHeight, Math.ceil(r.bottom) + 6) - y, p = a.getImageData(x, y, w, h).data, q = b.getImageData(x, y, w, h).data;
    let strong = 0; for (let k = 0; k < p.length; k += 4) { const l = light(p, k), m = light(q, k); if (Math.max(l, m) / Math.min(l, m) >= 3) strong++; }
    const c = document.createElement('canvas'), cw = Math.min(w, 170), ch = Math.min(h, 60); c.width = cw; c.height = ch; c.getContext('2d').drawImage(b.canvas, x, y, cw, ch, 0, 0, cw, ch);
    return { n, strong, src: c.toDataURL(), need: Math.round(el.matches('textarea, [contenteditable]:not([contenteditable=false]), input:not([type=checkbox], [type=radio], [type=range])') ? r.width * .9 : 1.8 * Math.min(r.width, r.height > 60 ? r.width : 160)) };
  });
})();

export default async ({ page, place, base, shot }) => {
  const rows = [], known = new Set(), cdp = await page.context().newCDPSession(page), here = page.url(); await cdp.send('DOM.enable'); await cdp.send('CSS.enable');
  const looks = await page.evaluate(async () => { const { themeOrder } = await import('/ui/js/themes.js'); return themeOrder.flatMap((t) => [[t, 'day'], [t, 'night']]); }), photo = async () => (await page.screenshot({ animations: 'disabled' })).toString('base64');
  for (const [state, open] of Object.entries(STATES[place.split('/')[0]] || { '': null })) {
    try {
      if (state) { await page.goto('about:blank'); await page.goto(here); await page.waitForFunction(() => document.getElementById('main')?.childElementCount); await page.waitForTimeout(1200); }
      await page.addStyleTag({ content: '*, *::before, *::after { caret-color: transparent !important; transition: none !important; animation: none !important; } #ornament, .m-washes { display: none !important; }' });
      if (open) { await open(page); await page.waitForTimeout(500); }
    } catch (err) { rows.push({ kind: `${state} did not open: ${err.message.split('\n')[0].slice(0, 70)}`, words: '', cells: [] }); continue; }
    const found = await collect(page, known, place === 'library' && !state); found.forEach((f) => known.add(f.kind)); if (!found.length) continue;
    found.forEach((f) => { f.state = state; f.cells = []; });
    const { root } = await cdp.send('DOM.getDocument', { depth: 0 }), ids = async (list) => (await Promise.all(list.map(async (n) => (await cdp.send('DOM.querySelector', { nodeId: root.nodeId, selector: `[data-fx="${n}"]` }).catch(() => ({}))).nodeId))).filter(Boolean);
    const plain = found.flatMap((f, n) => (f.text ? [] : [n])), fields = found.flatMap((f, n) => (f.text ? [n] : [])), groups = [0, 1].map((m) => plain.filter((_, i) => i % 2 === m)).filter((g) => g.length), nodes = await Promise.all(groups.map(ids));
    for (const [col, [theme, light]] of looks.entries()) {
      await page.evaluate(async ([t, l]) => { (await import('/ui/js/themes.js')).wear(t, l); document.activeElement?.blur?.(); await Promise.race([document.fonts.ready, new Promise((r) => { setTimeout(r, 1500); })]); await new Promise((r) => { requestAnimationFrame(() => requestAnimationFrame(r)); }); }, [theme, light]);
      const before = await photo(), put = (all) => all.forEach((c) => { if (c) found[c.n].cells[col] = c; });
      for (const [i, group] of groups.entries()) {
        await Promise.all(nodes[i].map((nodeId) => cdp.send('CSS.forcePseudoState', { nodeId, forcedPseudoClasses: ['focus', 'focus-visible'] }).catch(() => {}))); // what the page has drawn anew meanwhile is left out
        put(await page.evaluate(compare, [before, await photo(), group]));
        await Promise.all(nodes[i].map((nodeId) => cdp.send('CSS.forcePseudoState', { nodeId, forcedPseudoClasses: [] }).catch(() => {})));
      }
      for (const n of fields) { if (await page.evaluate((k) => { const el = document.querySelector(`[data-fx="${k}"]`); el?.focus({ focusVisible: true, preventScroll: true }); return !!el && document.activeElement === el; }, n)) put(await page.evaluate(compare, [before, await photo(), [n]])); }
    }
    rows.push(...found);
  }
  const faint = (c) => c && c.strong < c.need, count = (r) => r.cells.filter(faint).length; rows.sort((a, b) => count(b) - count(a));
  const lines = rows.filter((r) => count(r) || !r.cells.length).map((r) => `${count(r)} of ${r.cells.filter(Boolean).length}: ${r.state || ''} ${r.kind} “${r.words}” ` + r.cells.flatMap((c, i) => (faint(c) ? [`${looks[i][0].slice(0, 4)}${looks[i][1] === 'day' ? '' : ' n'} ${c.strong}/${c.need}`] : [])).join(', '));
  for (let from = 0, part = 0; from < Math.max(1, rows.length); part++) {
    if (part) await shot(String(part));
    from = await page.evaluate(([all, looks, start, head]) => {
      document.getElementById('fx')?.remove(); const sheet = document.createElement('div'); sheet.id = 'fx'; sheet.popover = 'manual'; const add = (to, tag, text, css) => { const e = document.createElement(tag); e.textContent = text; e.style.cssText = css; to.append(e); return e; };
      sheet.style.cssText = 'position:fixed;inset:0;width:100vw;height:100vh;max-width:none;max-height:none;margin:0;padding:8px;border:0;overflow:hidden;background:#6f7072;color:#fff;font:10px/12px sans-serif;box-sizing:border-box';
      const table = add(sheet, 'div', '', `display:grid;grid-template-columns:110px repeat(${looks.length}, 1fr);gap:4px 3px;align-items:start`); add(table, 'b', head, ''); for (const [t, l] of looks) add(table, 'span', `${t.slice(0, 8)} ${l === 'day' ? '' : 'n'}`, 'overflow:hidden;white-space:nowrap');
      document.body.append(sheet); sheet.showPopover(); let i = start;
      for (; i < all.length; i++) {
        const r = all[i], row = [add(table, 'div', `${r.state ? r.state + ': ' : ''}${r.words || r.kind}`, 'overflow:hidden;max-height:36px;overflow-wrap:anywhere')];
        looks.forEach((_, k) => { const c = r.cells[k], cell = add(table, 'div', c ? '' : '–', `overflow:hidden;max-height:52px;${c && c.strong < c.need ? 'outline:2px solid #ff2020' : ''}`); if (c) { const img = document.createElement('img'); img.src = c.src; img.style.display = 'block'; cell.append(img); } row.push(cell); });
        if (table.getBoundingClientRect().bottom > innerHeight - 8 && i > start) { row.forEach((e) => e.remove()); break; }
      }
      return i;
    }, [rows, looks, from, `${place}: ${rows.length} kinds`]);
  }
  for (const t of [`${rows.length} kinds, ${lines.length} too faint somewhere`, ...lines]) await page.evaluate((x) => { setTimeout(() => { throw new Error(x); }); }, t.slice(0, 158));
  await page.waitForTimeout(200);
};
