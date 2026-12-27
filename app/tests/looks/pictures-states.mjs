// States of #graph/pictures: saved painting, blank sheet with pencil under-drawing, washes while painting, and a plain graph.
//   node scripts/look-on-github.mjs library mordant legenda day night 1920x1080 do=tests/looks/pictures-states.mjs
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
  const waitVisibleSettled = async () => {
    await page.waitForFunction(
      () => {
        const strip = document.querySelector('.sheets'),
          here = document.querySelector('.sh[data-here]');
        const sr = strip?.getBoundingClientRect();
        if (!strip || !sr || !here) return false;
        const vis = [...strip.children].filter(el => {
          const r = el.getBoundingClientRect();
          return r.right > sr.left + 2 && r.left < sr.right - 2;
        });
        return (
          vis.length > 0 &&
          vis.every(el => {
            const img = el.querySelector('.sh-pic[src], .sh-under[src]');
            if (!(img && img.complete && img.naturalWidth > 0)) return false;
            const mustFull = el === here || el === here.nextElementSibling;
            return !mustFull || el.classList.contains('sh-blank') || !img.dataset.sketch;
          })
        );
      },
      null,
      { timeout: 60000 },
    );
  };
  await page.waitForSelector('.pictures[data-ready]');
  await waitVisibleSettled();
  await shot('painting');
  await page.keyboard.press('Home');
  await page.waitForSelector('.sh-blank[data-here]');
  await page.waitForFunction(
    () => {
      const u = document.querySelector('.sh-under');
      return !!u && !u.dataset.sketch && u.naturalWidth > 0;
    },
    null,
    { timeout: 60000 },
  );
  await shot('blank-pencil');
  // Trigger the real painting washes path (stubbed SSE) so the shot captures the real baked watercolor blots.
  await page.evaluate(() => {
    const real = window.fetch;
    window.__realFetch = real;
    window.fetch = (url, o) => {
      if (!String(url).endsWith('/api/compositions/ask')) return real(url, o);
      let ctrl;
      const stream = new ReadableStream({ start: c => (ctrl = c) });
      window.__send = (k, d) => ctrl.enqueue(new TextEncoder().encode(`event: ${k}\ndata: ${JSON.stringify(d)}\n\n`));
      return Promise.resolve(new Response(stream, { headers: { 'Content-Type': 'text/event-stream' } }));
    };
  });
  await page.click('.sh-who button[data-agent=claude]');
  await page.locator('.sh-blank >> text=Send it').waitFor();
  await page.click('.sh-blank >> text=Send it');
  await page.waitForFunction(() => typeof window.__send === 'function');
  await page.evaluate(() => {
    [['coal', '#200604'], ['amber', '#d97b1c'], ['ochre', '#c89b3c'], ['slate', '#2a3d52'], ['vermilion', '#c9341e']]
      .forEach(([name, hex]) => window.__send('colour', { name, hex }));
  });
  await page.waitForFunction(() => document.querySelectorAll('.sh-wash i canvas').length === 5);
  await page.waitForTimeout(200);
  await shot('washes');
  await page.click('.sh-stop');
  await page.waitForSelector('.sh-blank:not([data-making])');
  await page.evaluate(() => { if (window.__realFetch) window.fetch = window.__realFetch; });
  await page.keyboard.press('ArrowRight');
  await page.waitForTimeout(200);
  await page.keyboard.press('ArrowRight');
  await page.waitForSelector('.sh[data-here][data-id^=plain-]');
  await waitVisibleSettled();
};
