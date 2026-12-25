const ALL = {
  celestial: {
    rim: { sky: { colour: 'outside ? #f3ead8 : #0d1526' }, star: { colour: '#ffd68a' } },
    light: { sky: { colour: '#f4efe4' } },
    small: { sky: { colour: '#f5efe2' }, star: { colour: '#1c1814', size: '2.2', light: '0', rays: '0' } },
  },
  pixelfield: {
    lines: { plate: { colour: 'mix(#141e30, #f0c030, line(wx * 5, 2))' }, thing: { colour: '#ffffff' } },
    light: { plate: { colour: '#f5efe2' } },
  },
};
export default async ({ page, shot }) => {
  const name = await page.evaluate(() => document.getElementById('graph-host').dataset.graph);
  for (const [what, made] of Object.entries(ALL[name])) {
    const said = await page.evaluate(m => document.querySelector('#graph-host iframe').contentWindow.graph.wear(m).catch(e => e.message), { graph: name, title: 'Tried', reason: 'Tried.', ...made });
    if (said !== true) throw new Error(`${what}: ${said}`);
    if (what === 'small') for (let i = 0; i < 4; i++) await page.evaluate(() => document.querySelector('#graph-host iframe').contentWindow.postMessage({ type: 'graph.control', op: 'nearer' }, location.origin));
    await page.waitForTimeout(3500);
    await page.waitForFunction(() => document.querySelector('#graph-host iframe').contentWindow.graph.resting(), null, { timeout: 40000 }).catch(() => {});
    await shot(what);
  }
};
