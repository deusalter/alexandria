export default async ({ page, shot }) => {
  page.setDefaultTimeout(60000);
  page.on('pageerror', e => console.log('ERROR ' + e.message));
  await page.waitForTimeout(1500);
  console.log('PLAQUES ' + await page.evaluate(`(async () => {
    const w = (await import('/ui/js/places/graph.js')).graphHost.win(), C = w.__cloisonne, r = C.state.nameRects;
    const names = [...w.document.querySelectorAll('.bname')].filter(e => +e.style.opacity > 0.5).map(e => { const b = e.getBoundingClientRect(); return [e.textContent, b.left, b.top, b.right, b.bottom].map(x => typeof x === 'number' ? Math.round(x) : x); });
    const gaps = [];
    names.forEach((a, i) => names.slice(i + 1).forEach(b => { const dx = Math.max(a[1] - b[3], b[1] - a[3], 0), dy = Math.max(a[2] - b[4], b[2] - a[4], 0); gaps.push([Math.max(dx, dy), a[0], b[0]]); }));
    gaps.sort((a, b) => a[0] - b[0]);
    return JSON.stringify({ window: [w.innerWidth, w.innerHeight], shown: names.length, of: C.W.C, gaps: gaps.slice(0, 5) });
  })()`));
  await shot('plaques');
};
