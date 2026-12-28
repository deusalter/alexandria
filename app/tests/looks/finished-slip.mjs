import { winter } from './quiet-margin.mjs';
import { authenticateContext } from '../ui-harness.mjs';
import { setConversationRunner } from '../../server/agents/cli.mjs';
import { startServer } from '../../server/index.mjs';

setConversationRunner(async ({ prompt }) => {
  const sign = /@@[0-9a-f]+/.exec(prompt)[0];
  return [sign + ' page Plot/The third chapter', 'Alma walks onto the ice with the letter.', '',
    'She sees the red thread on the other bank.', sign + ' say', 'The crossing comes first.', sign + ' end'].join('\n');
});

export default async function walk({ page, dir, theme, light }) {
  const { root, id } = await winter(dir);
  const server = await startServer({ archiveDir: root, port: 0 });
  try {
    const baseUrl = 'http://' + server.host + ':' + server.port;
    await authenticateContext(page.context(), { token: server.token, baseUrl });
    await page.route('**/api/agents', r => r.fulfill({ json: ['claude', 'codex'].map(id => ({ id, installed: true })) }));
    await page.goto(baseUrl + '/ui/index.html?nohint&fresh&theme=' + theme + '&light=' + light + '#studio/' + id + '/01');
    const line = page.locator('.writing-page .cm-line').filter({ hasText: 'Where did you get this' }).first();
    await line.waitFor();
    await page.evaluate(() => document.fonts.ready);
    await line.click();
    await page.keyboard.press('Alt+k');
    await page.waitForSelector('.thr-with button');
    await page.click('.thr-asking .thr-name');
    await page.click('.thr-could .is-novel');
    await page.waitForSelector('.thr-against');
    await page.fill('.thr-ask', 'Plan the next chapter from the notes. Save the plan as a note in Plot.');
    await page.press('.thr-ask', 'Enter');
    await page.waitForSelector('.thr-sheet');
    await page.mouse.move(1, 1);
    await page.evaluate(() => document.fonts.ready);
  } finally {
    await server.close();
  }
}
