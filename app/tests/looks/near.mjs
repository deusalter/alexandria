export default async ({ page, shot }) => {
  page.setDefaultTimeout(60000);
  page.on('pageerror', e => console.log('ERROR ' + e.message));
  await page.waitForTimeout(1500);
  console.log('NEAR ' + await page.evaluate(`(async () => {
    const w = (await import('/ui/js/places/graph.js')).graphHost.win(), T = w.__pf.titles(), S = w.__pf.shapes();
    const far = ([x0, y0, x1, y1], [x, y]) => Math.round(Math.hypot(Math.max(x0 - x, 0, x - x1), Math.max(y0 - y, 0, y - y1)));
    return JSON.stringify({ window: [w.innerWidth, w.innerHeight], of: T.length, far: T.map(t => [far(t.box, S[t.of]), t.name, t.stepped ? 'moved' : '', S[t.of].slice(2)]).sort((a, b) => b[0] - a[0]).slice(0, 6) });
  })()`));
  await shot('near');
};
