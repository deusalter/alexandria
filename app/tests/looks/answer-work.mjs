import { winter } from './quiet-margin.mjs';
import { authenticateContext } from '../ui-harness.mjs';
import { startServer } from '../../server/index.mjs';

export default async function show({ page, dir, place, theme, light }) {
  const agents = r => r.fulfill({ json: ['claude', 'codex'].map(id => ({ id, installed: true })) });
  if (place === 'reader') {
    await page.route('**/api/agents', agents);
    await page.click('#ask');
    await page.fill('.dl-line', 'Why does this passage turn here?');
    await page.mouse.move(1, 1);
    return;
  }
  const { root, id } = await winter(dir);
  const srv = await startServer({ archiveDir: root, port: 0 });
  try {
    const baseUrl = 'http://' + srv.host + ':' + srv.port;
    await authenticateContext(page.context(), { token: srv.token, baseUrl });
    await page.route('**/api/agents', agents);
    await page.goto(baseUrl + '/ui/index.html?nohint&fresh&theme=' + theme + '&light=' + light + '#studio/' + id + '/01');
    await page.waitForSelector('.writing-page .cm-line');
    await page.click('.cm-line:has-text("Inside was")');
    await page.click('#ask');
    await page.waitForSelector('.thr-with button');
    await page.fill('.thr-ask', 'Plan the crossing in the next chapter.');
    await page.mouse.move(1, 1);
    await page.evaluate(() => document.fonts.ready);
  } finally { await srv.close(); }
}
