export default async ({ page, shot }) => {
  page.setDefaultTimeout(90000);
  await page.waitForTimeout(1500);
  const TRY = [['blue-4.5', -4.5, 'squall'], ['blue-5.5', -5.5, 'squall'], ['night-5.5', -5.5, 'night'], ['night-6.5', -6.5, 'night'], ['night-8.5', -8.5, 'night'], ['glow-5', -5, 'afterglow'], ['glow-6', -6, 'afterglow']];
  for (const [name, sun, mood] of TRY) {
    const said = await page.evaluate(`(async a => { const w = (await import('/ui/js/places/graph.js')).graphHost.win(); return JSON.stringify(w.graph.direct([{ agent: 'codex', verb: 'light', params: { sun: a[0], mood: a[1], over: 0.05 }, reason: 'x' }])).slice(0, 200) })(${JSON.stringify([sun, mood])})`);
    console.log(name + ' ' + said);
    await page.waitForTimeout(4500);
    await shot(name);
  }
};
