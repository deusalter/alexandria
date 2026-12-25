// What a line between two books says when the pointer rests on it, and with the keys on a tie.   graph/planet full do=tests/looks/said.mjs
export default async ({ page, shot }) => {
  const g = f => page.evaluate(`(${f})(document.querySelector('#graph-host iframe:not([hidden])').contentWindow)`);
  for (let i = 0; i < 160 && !(await g('w => !!(w.graph?.resting?.())').catch(() => 0)); i++) await page.waitForTimeout(500);
  await page.waitForTimeout(1500);
  const box = await page.locator('#graph-host iframe:not([hidden])').boundingBox();
  // the longest run of places on one line that is a discovery, and one that is not
  const at = await g(`w => { const by = {}; for (let y = 60; y < w.innerHeight - 90; y += 6) for (let x = 60; x < w.innerWidth - 60; x += 6) { const k = w.graph.line(x, y); if (k >= 0) (by[k] ??= []).push([x, y]); } const all = Object.entries(by).sort((a, b) => b[1].length - a[1].length); return all.slice(0, 40).map(([k, p]) => [k, p[p.length >> 1], p.length]); }`);
  console.log(JSON.stringify(at.slice(0, 8)));
  let n = 0; const seen = new Set();
  for (const [k, p] of at) {
    if (n >= 2) break;
    await page.mouse.move(box.x + p[0] - 70, box.y + p[1] - 70); await page.waitForTimeout(60); await page.mouse.move(box.x + p[0], box.y + p[1]); await page.waitForTimeout(700);
    const said = await g(`w => [...w.document.querySelectorAll('#said p.on')].map(p => p.innerText)`); if (!said.length || seen.has(said.length)) continue;
    seen.add(said.length); n++; console.log(k, JSON.stringify(said)); await shot(`line-${said.length}`);
  }
};
