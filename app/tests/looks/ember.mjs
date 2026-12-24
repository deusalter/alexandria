// Several evenings in one run: the numbers of the shader and of the mood are put in as the files arrive.
const B = { EMBER_FROM: '0.005', EMBER_TO: '0.10', SLATE_LOW: 'vec3(0.64, 0.95, 1.58)', SLATE_TOP: 'vec3(0.48, 0.92, 1.86)', SLATE_LIFT: '1.05', EMBER_FALL: '36.0', EMBER_LIGHT: '0.20' };
const TRY = {
  d: { ...B, low: [1.14, 0.62, 0.5], warm: [1.7, 0.56, 0.24] },
  e: { ...B, EMBER_TO: '0.085', SLATE_LIFT: '0.92', EMBER_FALL: '44.0', EMBER_LIGHT: '0.30', low: [1.2, 0.56, 0.4], warm: [1.8, 0.52, 0.2] },
  f: { ...B, EMBER_FROM: '0.0', EMBER_TO: '0.075', EMBER_FALL: '60.0', EMBER_LIGHT: '0.45', low: [1.05, 0.62, 0.56], warm: [1.75, 0.5, 0.18] },
};
export default async ({ page, shot }) => {
  page.setDefaultTimeout(90000);
  let now = 'd';
  await page.route('**/murmuration/js/{shaders,choreo}.js*', async route => {
    const res = await route.fetch();
    let text = await res.text();
    for (const [k, v] of Object.entries(TRY[now]))
      if (typeof v === 'string') text = text.replace(new RegExp(k + ' = (vec3\\([^)]*\\)|[\\d.]+)'), k + ' = ' + v);
      else text = text.replace(new RegExp('(gloaming:.*?' + k + ': )\\[[^\\]]*\\]'), '$1[' + v.join(', ') + ']');
    await route.fulfill({ response: res, body: text });
  });
  for (const name of Object.keys(TRY)) {
    now = name;
    await page.reload();
    await page.waitForSelector('#graph-host[data-state=ready]', { state: 'attached' });
    await page.waitForTimeout(5000);
    await shot(name);
  }
};
