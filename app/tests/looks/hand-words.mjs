/** The agents' hand with a week in it: three agents, a refusal, something stepped back, two kept views. Says in red what is hard to read or does not fit. */
export default async ({ page }) => {
  const direct = (...list) => page.evaluate((l) => { window.alexandria.direct(l); }, list);
  await direct({ agent: 'claude', verb: 'library.order', params: { by: 'author' }, reason: 'By author, as you asked.' });
  await direct({ agent: 'antigravity', verb: 'layout.arrange', target: { region: 'chrome' }, params: { state: 'quiet' }, reason: 'Fewer things beside the page.' });
  await page.evaluate(() => { document.querySelector('#stamp .st-keep')?.click(); });
  await direct({ agent: 'codex', verb: 'tokens.tune', params: { size: 21, leading: 1.6 }, reason: 'Larger letters for the evening.' });
  await direct({ agent: 'claude', verb: 'tokens.tune', params: { size: 4 }, reason: 'More on a page.' });
  await direct({ agent: 'codex', verb: 'library.order', params: { by: 'marked' }, reason: 'What you mark most stands first.' });
  await page.evaluate(() => { document.querySelector('#stamp .st-back')?.click(); });
  await page.waitForTimeout(700);
  await page.evaluate(() => { document.getElementById('hand').hidden && document.activeElement?.blur(); });
  if (await page.locator('#hand').isHidden()) await page.keyboard.press('h');
  await page.waitForSelector('#hand:not([hidden])', { timeout: 6000 });
  await page.waitForTimeout(700);
  await page.evaluate(() => {
    const el = document.getElementById('hand'), c = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
    const rgb = (x) => { c.clearRect(0, 0, 1, 1); c.fillStyle = x; c.fillRect(0, 0, 1, 1); return [...c.getImageData(0, 0, 1, 1).data]; };
    const lum = ([r, g, b]) => [r, g, b].map((v) => { v /= 255; return v <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; }).reduce((s, v, i) => s + v * [.2126, .7152, .0722][i], 0);
    const back = rgb(getComputedStyle(el).backgroundColor), low = [];
    for (const e of el.querySelectorAll('h2, h3, p, b, time, button:enabled')) {
      const [a, b] = [lum(rgb(getComputedStyle(e).color)), lum(back)], k = (Math.max(a, b) + .05) / (Math.min(a, b) + .05);
      if (k < 4.5) low.push(`${e.className || e.tagName}${e.dataset.agent ? ' ' + e.dataset.agent : ''} ${k.toFixed(1)}`);
    }
    if (el.scrollWidth > el.clientWidth) low.push(`wider ${el.scrollWidth}>${el.clientWidth}`);
    const h2 = el.querySelector('h2'); if (h2.getBoundingClientRect().height > parseFloat(getComputedStyle(h2).lineHeight) * 1.5) low.push('title on two lines');
    const tops = new Set([...el.querySelectorAll('.hand-ctl button')].map((b) => b.offsetTop)); if (tops.size > 1) low.push('words on two lines');
    if (low.length) document.body.append(Object.assign(document.createElement('div'), { textContent: [...new Set(low)].join(' · '), style: 'position:fixed;left:0;top:0;z-index:999;background:#c00;color:#fff;font:16px/1.4 monospace;padding:8px;max-width:60vw' }));
  });
};
