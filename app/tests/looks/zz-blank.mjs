const TITLE = "What the Harbour Master Knew About the Weather and Never Told Anybody Who Lived Along the Salt Quay";
export default async ({ page, shot, theme, light, size }) => {
  await page.waitForFunction(() => document.activeElement?.classList.contains('blank-text'));
  await page.evaluate(() => document.fonts.ready);
  const M = () => page.evaluate(() => {
    const r = Math.round, out = {};
    const blank = document.querySelector('.blank-table:not(.blank-gone)');
    if (blank) {
      const t = blank.querySelector('.blank-title'), x = blank.querySelector('.blank-text'), c = getComputedStyle(t), b = t.getBoundingClientRect(), xb = x.getBoundingClientRect();
      const pt = parseFloat(c.paddingTop), lh = parseFloat(c.lineHeight);
      out.in = 'blank'; out.T = [r(b.left + parseFloat(c.paddingLeft)), r(b.top + pt), parseFloat(c.fontSize).toFixed(1), r((b.height - pt - parseFloat(c.paddingBottom)) / lh)];
      out.P = [r(xb.left + parseFloat(getComputedStyle(x).paddingLeft)), r(xb.top)];
      out.over = r(t.scrollWidth - t.clientWidth);
    } else {
      const t = document.querySelector('.cm-line.ed-opening'), p = document.querySelectorAll('.cm-content .cm-line')[1];
      out.in = 'studio';
      if (t) { const c = getComputedStyle(t), b = t.getBoundingClientRect(), pt = parseFloat(c.paddingTop), lh = parseFloat(c.lineHeight); out.T = [r(b.left + parseFloat(c.paddingLeft)), r(b.top + pt), parseFloat(c.fontSize).toFixed(1), r((b.height - pt - parseFloat(c.paddingBottom)) / lh), t.dataset.name || t.textContent]; }
      if (p) { const b = p.getBoundingClientRect(), g = document.createRange(); g.selectNodeContents(p); const q = g.getClientRects()[0]; out.P = [r(b.left + parseFloat(getComputedStyle(p).paddingLeft)), r(b.top)]; out.glyph = q && [r(q.left), r(q.top)]; out.lines = [...document.querySelectorAll('.cm-content .cm-line')].length; }
    }
    return out;
  });
  const log = (k, v) => console.log(`MM ${theme} ${light} ${size} ${k} ${JSON.stringify(v)}`);
  log('empty', await M());
  if (TITLE) {
    await page.click('.blank-title');
    const seq = []; let last = '';
    for (const ch of TITLE) { await page.keyboard.type(ch); const m = await M(); const k = `${m.T[2]}/${m.T[3]}/${m.P[1]}`; if (k !== last) { seq.push([(await page.inputValue('.blank-title')).length, k]); last = k; } }
    log('typing(chars, size/rows/textY)', seq);
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => document.activeElement?.classList.contains('blank-text'));
  }
  await page.waitForTimeout(300);
  log('before', await M()); await shot('before');
  await page.keyboard.type('I');
  await page.waitForFunction(() => window.AX?.state.page?.view && document.activeElement?.closest('.cm-content'), null, { timeout: 30000 });
  await page.waitForTimeout(1200);
  log('first', await M()); await shot('first');
  await page.keyboard.type(' rained all night.', { delay: 10 }); await page.keyboard.press('Enter'); await page.keyboard.type('Nobody came.', { delay: 10 });
  await page.waitForTimeout(900);
  log('second', await M()); await shot('second');
};
