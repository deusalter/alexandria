export default async ({ page, shot }) => {
  page.setDefaultTimeout(60000);
  await page.waitForTimeout(800);
  // the card as it is written for a chapter with a long word, and for a tie between two of them
  for (const [name, message] of [
    ['long', { type: 'graph.select', node: 1 }],
    ['tie', { type: 'graph.link', link: 1 }],
  ]) {
    const said = await page.evaluate(`(async kind => {
      const { graphHost } = await import('/ui/js/places/graph.js');
      const A = ALEXANDRIA, w = A.works.find(x => /Phaedrus/.test(x.title));
      const { texts } = await fetch('/api/works/' + w.id + '/texts').then(r => r.json());
      const t = texts.find(x => /introduction/i.test(x.title)) || texts[0], u = texts.find(x => x !== t);
      const to = x => ({ id: x.id, title: w.title + ' · ' + x.title, kind: 'passage', by: 'book', year: w.year, tied: 1, ties: [{ id: 'q', kind: 'contains', to: { id: w.id, title: w.title } }] });
      const data = kind === 'long' ? { type: 'graph.select', node: to(t) } : { type: 'graph.link', link: { id: 'l', kind: 'echoes', by: 'codex', why: 'Both begin outside the walls of the city.', source: to(t), target: to(u) } };
      dispatchEvent(new MessageEvent('message', { data, source: graphHost.win() }));
      return [t.title, w.year, w.yearLabel, document.querySelector('.gc h2, .gc .gc-name').dataset.size].join('|');
    })('${name}')`);
    console.log(name + ' ' + said);
    await page.waitForTimeout(900);
    await shot(name);
  }
};
