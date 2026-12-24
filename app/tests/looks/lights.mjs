// Murmuration as it opens; with a night an agent made; on plain paper.
export default async ({ page, shot }) => {
  page.setDefaultTimeout(90000);
  const inApp = fn => page.evaluate(`(async () => { const w = (await import('/ui/js/places/graph.js')).graphHost.win(); return (${fn})(w) })()`);
  const rested = async () => { for (let i = 0; i < 100; i++) { if (await inApp('w => !!w.graph && w.graph.resting()')) return; await page.waitForTimeout(300); } };
  const say = async at => console.log(at + ' ' + (await inApp('w => JSON.stringify([w.MURM.sun(), w.MURM.glow && w.MURM.glow()])')));
  await rested(); await page.waitForTimeout(1200); await say('opened'); await shot('opened');
  await page.evaluate(`window.alexandria.direct([{ agent: 'codex', verb: 'graph.direct', target: { graph: 'murmuration' }, params: { list: [{ agent: 'codex', verb: 'light', target: null, params: { sun: -8.5, mood: 'night' }, reason: 'Night.' }] }, reason: 'Night.' }])`);
  await page.waitForTimeout(2500); await rested(); await say('agent'); await shot('agent');
  await inApp('w => w.MURM.setDeco(false)');
  await page.waitForTimeout(1500); await rested(); await say('plain'); await shot('plain');
};
