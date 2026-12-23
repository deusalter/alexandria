// Where the keyboard is: one of each kind of field and button of a place, with the keyboard on it, the faintest first.
// For look-on-github.mjs, from app/:  library reader studio notes settings/look all day night do=tests/looks/focus.mjs
// Under each stands how many pixels change by at least 3 to 1 when the keyboard comes to it, and how many of them there
// would be in a line of two pixels along its shorter way round. Those with fewer are named in what the tool says.
const STATES = {
  library: [['', null], ['search', (p) => run(p, 'search', 'the')], ['menu', (p) => p.getByRole('button', { name: /^Order/ }).click()], ['ask', (p) => run(p, 'ask')]],
  reader: [['', null], ['contents', (p) => p.keyboard.press('c')], ['find', async (p) => { await p.keyboard.press('f'); await p.keyboard.type('the'); }], ['type', (p) => p.keyboard.press('y')]],
  studio: [['', null], ['contents', (p) => p.keyboard.press('Alt+c')], ['sources', (p) => p.keyboard.press('Alt+s')], ['versions', (p) => p.keyboard.press('Alt+v')], ['find', async (p) => { await p.locator('.cm-content').first().click(); await p.keyboard.press('Control+h'); }]],
};
const run = async (page, name, words = '') => {
  await page.evaluate(async (n) => { (await import('/ui/js/commands.js')).run(n); }, name); await page.waitForTimeout(300);
  if (words) { await page.keyboard.type(words); await page.waitForTimeout(700); }
};
const CONTROLS = 'a[href], button, input, select, textarea, summary, iframe, [tabindex], [contenteditable]:not([contenteditable=false])';

/** One of each kind that can be seen now, marked data-fx. */
const collect = (page, sel) => page.evaluate((controls) => {
  document.querySelectorAll('[data-fx]').forEach((e) => e.removeAttribute('data-fx'));
  const kinds = (window.fxKinds ||= new Set()), out = [], name = (e) => e.tagName.toLowerCase() + [...e.classList].filter((c) => !/^(on|here|is-|cm-focused|open|old)/.test(c)).slice(0, 2).map((c) => '.' + c).join('');
  for (const el of document.querySelectorAll(controls)) {
    if (el.disabled || el.closest('[inert], [aria-hidden=true]') || !el.checkVisibility({ visibilityProperty: true, opacityProperty: true })) continue;
    const r = el.getBoundingClientRect(); if (r.width < 4 || r.height < 4) continue;
    let up = el.parentElement; while (up && !up.classList.length && !up.id) up = up.parentElement;
    const kind = `${up ? (up.id ? '#' + up.id : name(up)) : ''} ${name(el)}${el.type && el.tagName === 'INPUT' ? `[${el.type}]` : ''}${el.getAttribute('role') ? `[${el.getAttribute('role')}]` : ''}`;
    if (kinds.has(kind)) continue; kinds.add(kind); el.dataset.fx = out.length;
    out.push({ kind, words: (el.getAttribute('aria-label') || el.placeholder || el.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 26) });
  }
  return out;
}, sel);

const differ = (page, a, b) => page.evaluate(async ([one, two]) => {
  const read = async (src) => { const i = new Image(); i.src = 'data:image/png;base64,' + src; await i.decode(); const c = document.createElement('canvas'); c.width = i.width; c.height = i.height; const x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(i, 0, 0); return x.getImageData(0, 0, c.width, c.height).data; };
  const [p, q] = [await read(one), await read(two)], lin = (v) => ((v /= 255) <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4), light = (d, k) => .2126 * lin(d[k]) + .7152 * lin(d[k + 1]) + .0722 * lin(d[k + 2]) + .05;
  let strong = 0, any = 0;
  for (let k = 0; k < p.length; k += 4) { if (Math.abs(p[k] - q[k]) + Math.abs(p[k + 1] - q[k + 1]) + Math.abs(p[k + 2] - q[k + 2]) < 24) continue; any++; const l = light(p, k), m = light(q, k); if (Math.max(l, m) / Math.min(l, m) >= 3) strong++; }
  return { strong, any };
}, [a.toString('base64'), b.toString('base64')]);

export default async ({ page, place, theme, light, size }) => {
  const [W, H] = size.split('x').map(Number), found = [];
  await page.addStyleTag({ content: '*, *::before, *::after { caret-color: transparent !important; transition: none !important; animation: none !important; }' });
  for (const [state, open] of STATES[place.split('/')[0]] || [['', null]]) {
    if (open) try { await open(page); await page.waitForTimeout(500); } catch (err) { found.push({ kind: `${state} did not open`, words: err.message.split('\n')[0].slice(0, 60), strong: 0, need: 1, any: 0, src: '' }); continue; }
    for (const [i, it] of (await collect(page, CONTROLS)).entries()) {
      const box = await page.evaluate((n) => { const el = document.querySelector(`[data-fx="${n}"]`); if (!el) return null; document.activeElement?.blur?.(); el.scrollIntoView({ block: 'nearest', inline: 'nearest' }); const r = el.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; }, i);
      if (!box || box.x > W || box.y > H || box.x + box.w < 0 || box.y + box.h < 0) continue;
      const x = Math.max(0, box.x - 10), y = Math.max(0, box.y - 10), clip = { x, y, width: Math.max(1, Math.min(W, box.x + box.w + 10) - x), height: Math.max(1, Math.min(H, box.y + box.h + 10) - y) };
      const before = await page.screenshot({ clip });
      const got = await page.evaluate((n) => { const el = document.querySelector(`[data-fx="${n}"]`); if (!el) return false; el.focus({ focusVisible: true, preventScroll: true }); return document.activeElement === el; }, i);
      if (!got) continue; // it cannot be given the keyboard, or hands it on
      await page.waitForTimeout(30);
      const after = await page.screenshot({ clip }), d = await differ(page, before, after);
      found.push({ ...it, state, ...d, need: Math.round(2 * Math.min(clip.width - 20, clip.height - 20 > 60 ? clip.width - 20 : 160)), src: after.toString('base64') });
    }
  }
  found.sort((a, b) => a.strong / a.need - b.strong / b.need);
  await page.evaluate(([all, head]) => {
    const sheet = document.createElement('div'); sheet.popover = 'manual';
    sheet.style.cssText = 'position:fixed;inset:0;width:100vw;height:100vh;max-width:none;max-height:none;margin:0;padding:10px;border:0;overflow:hidden;background:#6f7072;color:#fff;font:11px/14px sans-serif;display:flex;flex-flow:column wrap;align-content:flex-start;gap:6px 14px';
    const add = (html) => { const d = document.createElement('div'); d.innerHTML = html; sheet.append(d); return d; };
    add('<b></b>').firstChild.textContent = head;
    for (const f of all) { const d = add('<span></span><br><img style="max-width:300px;max-height:90px;display:block">'); d.firstChild.textContent = `${f.strong < f.need ? '✕ ' : ''}${f.strong} of ${f.need} · ${f.state ? f.state + ' · ' : ''}${f.words || f.kind}`; if (f.src) d.lastChild.src = 'data:image/png;base64,' + f.src; else d.lastChild.remove(); }
    document.body.append(sheet); sheet.showPopover();
    for (const f of all.filter((x) => x.strong < x.need)) setTimeout(() => { throw new Error(`${f.strong}/${f.need} (${f.any}) ${f.state} ${f.kind} “${f.words}”`); });
  }, [found, `${place} · ${theme} · ${light} · ${found.length} kinds`]);
  await page.waitForTimeout(200);
};
