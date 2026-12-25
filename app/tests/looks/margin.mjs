/* Pixelfield from near, at chapters that are tied to much that is off the sheet. */
export default async ({ page, shot }) => {
  page.setDefaultTimeout(60000);
  const ids = await page.evaluate(async () => {
    const g = await (await fetch('/api/graph')).json(), n = g.nodes.map(() => new Set());
    for (const { source: a, target: b } of g.edges) if (g.nodes[a].cluster !== g.nodes[b].cluster) { n[a].add(g.nodes[b].cluster); n[b].add(g.nodes[a].cluster); }
    return n.map((s, i) => [s.size, i]).sort((a, b) => b[0] - a[0]).slice(0, 3).map(([, i]) => g.nodes[i].ref || g.nodes[i].id);
  });
  console.log(JSON.stringify(ids));
  for (const [k, id] of ids.entries()) {
    const say = m => page.evaluate(m => document.querySelector('#graph-host iframe').contentWindow.postMessage({ type: 'graph.control', ...m }, '*'), m);
    const rest = async () => { await page.waitForTimeout(400); await page.frames().find(f => /\/graphs\//.test(f.url())).waitForFunction(() => window.graph?.resting?.(), null, { timeout: 30000 }).catch(() => {}); };
    await say({ op: 'go', id }); await rest();
    for (let i = 0; i < 5; i++) { await say({ op: 'nearer' }); await rest(); }
    await page.waitForTimeout(1200);
    await shot('off' + k);
  }
};
