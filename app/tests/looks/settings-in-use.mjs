// The full sample archive, one installed agent, desktop rows without a desktop.
export default async function ({ page, shot }) {
  const agents = ['claude', 'codex', 'antigravity'].map(id => ({ id, installed: id === 'claude', projects: [] }));
  await page.route('**/api/agents', r => r.fulfill({ json: agents }));
  await page.route('**/api/mcp/external', r => r.fulfill({ json: { available: true, agents, readable: { summary: 'All except what you keep private.' } } }));
  await page.evaluate(() => {
    window.alexandriaDesktop = {
      revealArchive() {}, chooseFolder() {}, revealLogs() {}, onUpdateState: () => () => {},
      getQuickNoteShortcut: async () => ({ enabled: false }), getUpdateState: async () => ({ phase: 'idle' }),
    };
  });
  const ready = { look: '.look-words', agents: '.own-agent .choice', archive: '[aria-label="Reading time"]', backup: '.back', keys: '.set-sheet', about: '.set-title' };
  for (const [id, selector] of Object.entries(ready)) {
    await page.evaluate(id => { location.hash = '#settings/' + id; }, id);
    await page.waitForSelector(selector, { state: 'attached' });
    await page.waitForFunction(() => !document.querySelector('.back[hidden]'));
    const numbers = await page.locator('.set-part').evaluate(async el => {
      await document.fonts.ready;
      const count = selector => [...el.querySelectorAll(selector)].filter(x => x.getClientRects().length).length;
      const rows = count('.set-line, .looks, .set-sheet dl > div, .set-title, .set-built h2, .set-built details');
      const groups = count('[role=radiogroup], .set-face, [role=switch], input[type=checkbox]');
      const controls = count('button, a, input, select, summary');
      const text = (root, exclude) => {
        const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT), centers = [];
        for (let n; (n = walk.nextNode());) {
          if (!n.data.trim() || n.parentElement.closest(exclude)) continue;
          const range = document.createRange(); range.selectNodeContents(n);
          for (const r of range.getClientRects()) {
            const y = r.top + r.height / 2;
            if (r.width && r.height && !centers.some(v => Math.abs(v - y) < 12)) centers.push(y);
          }
        }
        return centers.length;
      };
      const lines = text(el, '.sr-only, .set-sheet, .look-name') + [...el.querySelectorAll('.set-sheet section')].reduce((n, x) => n + text(x, '.sr-only'), 0);
      return [rows, groups, controls, lines, count('.set-sheet dl > div')].join('-');
    });
    await shot(id + '-' + numbers);
    const pane = page.locator('.settings > .scroller');
    while (await pane.evaluate(el => {
      const prev = el.scrollTop;
      el.scrollTop += el.clientHeight - 48;
      return el.scrollTop > prev + 1;
    })) await shot(id + '-more');
  }
}
