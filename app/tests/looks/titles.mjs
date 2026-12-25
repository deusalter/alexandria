export default async ({ page, shot }) => {
  page.setDefaultTimeout(60000);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto(new URL('/ui/graphs/pixelfield/index.html?embed=1&hosted=1', page.url()).href);
  await page.waitForFunction(() => window.graph?.resting?.() && window.__pf.titles().length >= 8);
  console.log(JSON.stringify(await page.evaluate(() => window.__pf.titles())));
  await shot('as-it-is');
  await page.evaluate(() => {
    document.getElementById('ov').style.visibility = 'hidden';
    for (const t of window.__pf.titles()) { const d = document.createElement('div'), [x0, y0, x1, y1] = t.box; d.style.cssText = `position:fixed;z-index:99;left:${x0}px;top:${y0}px;width:${x1 - x0}px;height:${y1 - y0}px;outline:1px solid ${t.stepped ? 'magenta' : 'green'};font:11px sans-serif`; d.textContent = t.name; document.body.append(d); }
  });
  await shot('under');
};
