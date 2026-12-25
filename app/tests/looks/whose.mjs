// one thing chosen on Pixelfield, a book's, yours and an agent's, all in one grey
export default async ({ page, shot }) => {
  page.setDefaultTimeout(120000);
  let whose = 'book';
  const token = await page.evaluate(() => localStorage.getItem('alexandria.token') || sessionStorage.getItem('alexandria.token') || '');
  await page.route('**/api/corpus.js*', async r => {
    const from = await r.fetch({ headers: { ...r.request().headers(), 'X-Alexandria-Token': token } });
    await r.fulfill({ response: from, body: `${await from.text()}
;(() => { const A = self.ALEXANDRIA; if (!A) return; const make = A.makeGraph;
  Object.defineProperty(A, 'makeGraph', { configurable: true, writable: true, value: o => {
    const g = make.call(A, o), n = g.nodes.find(n => self.theOne ? (n.ref || n.id) === self.theOne : !['work', 'author', 'motif', 'memory'].includes(n.type) && g.edges.some(e => g.nodes[e.source] === n || g.nodes[e.target] === n));
    if (n) Object.assign(n, { type: 'memory', provenance: '${whose}', label: 'The tide table' }), (self.theOne = n.ref || n.id);
    return g; } }); })();` });
  });
  await page.addInitScript(() => addEventListener('message', e => e.data?.type === 'graph.ready' && (window.isReady = true)));
  await page.setViewportSize({ width: 560, height: 360 });
  const base = new URL(page.url()).origin;
  for (whose of ['book', 'human', 'claude']) {
    await page.goto(`${base}/ui/graphs/pixelfield/index.html?embed=1&hosted=1&calm=0&of=${whose}`, { waitUntil: 'commit' });
    await page.waitForFunction(() => window.isReady && window.graph?.wear);
    await page.evaluate(() => window.graph.wear({ graph: 'pixelfield', plate: { colour: '#202020' }, thing: { colour: '#e0e0e0' }, dust: { seen: '0' } }));
    await page.evaluate(() => window.postMessage({ type: 'graph.control', op: 'go', id: window.theOne }, '*'));
    await page.waitForFunction(() => window.graph.lit()[0]?.id === window.theOne);
    await page.waitForTimeout(4000);
    await shot(whose);
  }
};
