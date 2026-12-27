// States of #graph/pictures: saved painting, blank sheet with pencil under-drawing, washes while painting, and a plain graph.
//   node scripts/look-on-github.mjs library mordant legenda tacet day night 1280x800 do=tests/looks/pictures-states.mjs
export default async ({ page, shot }) => {
  await page.route('**/api/agents', r =>
    r.fulfill({ json: { agents: ['claude', 'codex'].map(id => ({ id, installed: true, version: '1' })) } }),
  );
  await page.evaluate(async () => {
    const { pictures } = await import('/ui/js/mind/easel.js');
    const { api } = await import('/ui/js/archive.js');
    const comp = {
      graph: 'cloisonne',
      title: 'Embers Under Glass',
      colours: { coal: '#200604', ember: '#e01404' },
      pane: { colour: 'mix(ember, coal, 0.15)' },
      ground: { colour: 'coal' },
      reason: 'Everything you own glows. The rest is for later.',
    };
    const [pic] = await pictures('cloisonne', comp, [{ width: 1600 }]);
    const bytes = new Uint8Array(await pic.arrayBuffer());
    let s = '';
    for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode(...bytes.subarray(i, i + 8192));
    await api('POST', '/api/compositions', { composition: comp, agent: 'claude', wish: 'warm like embers', picture: btoa(s) });
    location.hash = '#graph/pictures';
  });
  await page.waitForSelector('.pictures[data-ready]');
  await page.waitForFunction(() => document.querySelector('.sh[data-here] img')?.naturalWidth > 0);
  await shot('painting');
  await page.keyboard.press('Home');
  await page.waitForFunction(() => document.querySelector('.sh-blank[data-here]'));
  await page.waitForFunction(() => document.querySelector('.sh-under')?.naturalWidth > 0);
  await shot('blank-pencil');
  await page.evaluate(() => {
    const w = document.querySelector('.sh-wash');
    const cols = ['#200604', '#d97b1c', '#c89b3c', '#2a3d52', '#c9341e'];
    cols.forEach((hex, i) => {
      const r = Math.sqrt((i + 0.5) / 16), a = i * 2.39996;
      const el = document.createElement('i');
      el.style.setProperty('--c', hex);
      el.style.setProperty('--x', `${50 + 42 * r * Math.cos(a)}%`);
      el.style.setProperty('--y', `${50 + 44 * r * Math.sin(a)}%`);
      w.append(el);
    });
  });
  await page.waitForTimeout(100);
  await shot('washes');
  await page.keyboard.press('ArrowRight');
  await page.waitForTimeout(200);
  await page.keyboard.press('ArrowRight');
  await page.waitForFunction(() => document.querySelector('.sh[data-here][data-id^=plain-] img')?.naturalWidth > 0);
};
