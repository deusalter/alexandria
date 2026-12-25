// Several limits in one run: which titles stand by another shape, and which lie on what is drawn.
const T = ['gather', 'part'].map(verb => ({ agent: 'claude', verb, target: { motif: 0 }, params: verb === 'part' ? { d: 0.14 } : { k: 0.6 }, reason: 'A test.' }));
export default async ({ page, shot }) => {
  page.setDefaultTimeout(60000);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const base = new URL('/ui/graphs/pixelfield/index.html?embed=1&hosted=1', page.url()).href;
  let F = 0;
  await page.route('**/pixelfield/js/main.js*', async route => {
    const res = await route.fetch(), text = await res.text(), now = text.replace('little = 0.08', 'little = ' + (F || 0.08));
    if (now === text) console.log('NOT REPLACED');
    await route.fulfill({ response: res, body: now });
  });
  const ask = async (width, height, together) => {
    await page.setViewportSize({ width, height });
    await page.goto(base);
    await page.waitForFunction(() => window.graph?.resting?.() && window.__pf.titles().length > 3);
    if (together) { await page.evaluate(l => window.graph.direct(l), T); await page.waitForFunction(() => window.graph.resting()); }
    const titles = await page.evaluate(() => { const shapes = window.__pf.shapes(), far = ([x0, y0, x1, y1], [x, y]) => Math.hypot(Math.max(x0 - x, 0, x - x1), Math.max(y0 - y, 0, y - y1)); return window.__pf.titles().map(({ name, of, box }) => ({ name, box, own: Math.round(far(box, shapes[of])), other: Math.round(Math.min(...shapes.filter((_, i) => i !== of).map(at => far(box, at)))) })); });
    const tag = await page.addStyleTag({ content: '#ov { visibility: hidden }' });
    const picture = (await page.screenshot()).toString('base64');
    await tag.evaluate(e => e.remove());
    const ink = await page.evaluate(async ([picture, titles]) => { const image = new Image(); image.src = 'data:image/png;base64,' + picture; await image.decode(); const c = Object.assign(document.createElement('canvas'), { width: image.width, height: image.height }).getContext('2d'); c.drawImage(image, 0, 0); const paper = c.getImageData(2, 2, 1, 1).data; return titles.map(({ box: [x0, y0, x1, y1] }) => { const { data } = c.getImageData(x0, y0, x1 - x0, y1 - y0); let n = 0; for (let i = 0; i < data.length; i += 4) if (Math.abs(data[i] - paper[0]) + Math.abs(data[i + 1] - paper[1]) + Math.abs(data[i + 2] - paper[2]) > 60) n++; return Math.round((n / (data.length / 4)) * 1000) / 10; }); }, [picture, titles]);
    const many = titles.length > 14;
    return titles.map((t, i) => ({ ...t, ink: ink[i] })).filter(t => (many ? t.own > 120 && t.own > t.other : t.ink > (together ? 10 : 4) || t.name === 'Leaves of Grass')).map(t => [t.name, t.own, t.other, t.ink, t.box.join(',')].join(' | '));
  };
  const books = (await ask(1280, 800)).length;
  const many = await page.evaluate(() => window.__pf.titles().length > 14);
  for (F of [0.06, 0.08, 0.1]) {
    const out = many ? { small: await ask(1280, 800), large: await ask(1920, 1080) } : { together: await ask(1280, 800, true), large: await ask(1920, 1080), little: await ask(1024, 768), small: await ask(1280, 800) };
    console.log('LIMIT ' + F + ' ' + JSON.stringify(out));
  }
  await shot('last');
};
