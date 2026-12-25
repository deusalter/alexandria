export default async ({ page, shot }) => {
  page.setDefaultTimeout(60000);
  const legend = () => page.waitForFunction(async () => {
    const w = (await import('/ui/js/places/graph.js')).graphHost.win(), l = w.document.getElementById('legend');
    return w.graph.legend() && w.document.activeElement === l;
  });
  await page.waitForTimeout(900);
  await page.keyboard.press('l');
  await legend();
  await page.evaluate(async () => {
    const w = (await import('/ui/js/places/graph.js')).graphHost.win(), l = w.document.getElementById('legend'), t0 = performance.now();
    window.saw = [];
    const say = what => window.saw.push(`${Math.round(performance.now() - t0)} ${what} ${Math.round(l.scrollTop)}/${l.scrollHeight - l.clientHeight}`);
    new w.MutationObserver(() => say('built')).observe(l, { childList: true });
    l.addEventListener('scroll', () => say('s'));
    w.addEventListener('keydown', e => say('key ' + e.key + ' on ' + (w.document.activeElement?.id || w.document.activeElement?.tagName)), true);
    w.addEventListener('focusout', () => say('focus out'), true);
    window.say = say;
  });
  await page.waitForTimeout(1500);
  await page.keyboard.press('End');
  for (let i = 0; i < 8; i++) { await page.waitForTimeout(500); await page.evaluate(() => window.say('t')); }
  await shot('probe');
  throw new Error((await page.evaluate(() => window.saw.filter((x, i, a) => !/ s /.test(x) || i % 12 === 0))).join(' | ').slice(0, 1500));
};
