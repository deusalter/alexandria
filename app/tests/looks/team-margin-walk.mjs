// A first sitting with The Winter Post. For the remote picture runner only.
import path from 'node:path';
import { winter } from './quiet-margin.mjs';
import { held, stepOf } from '../helpers/team.mjs';
import { authenticateContext } from '../ui-harness.mjs';
import { setConversationRunner } from '../../server/agents/cli.mjs';
import { startServer } from '../../server/index.mjs';

const visits = new Map();
setConversationRunner(async call => {
  const { gate, id, rel } = visits.get(path.resolve(call.archiveDir));
  const step = stepOf(call), first = call.agent === 'claude';
  const sign = /@@[0-9a-f]+/.exec(call.prompt)?.[0];
  if (step === 'works') await gate.wait();
  const answer = step === 'divides' ? ['share Claude Code', 'Place the ferry office in the scene with the key.', 'share Codex', 'Check the crossing in Alma’s character note.', 'end']
    : step === 'works' ? first
      ? ['change ' + id + '/01', 'words', 'Inside was the brass key to the ferry office.', 'instead', 'Inside was the brass key to the ferry office across the river.', 'why', 'The crossing is already on her mind.', 'end']
      : ['change note:' + rel, 'words', 'A crossing before the ice comes.', 'instead', 'A crossing before the last ferry ties up.', 'why', 'The last sailing gives Alma a deadline.', 'end']
    : step === 'questions' ? first
      ? ['doubt s2c1', 'from ' + id + '/01', 'words', 'the river had been closed for an hour', 'why', 'The last ferry has already gone.', 'end']
      : ['end']
    : ['keep s2c1', 'The note describes what Alma wanted before the freeze.', 'end'];
  return answer.map(s => /^(?:change |share |doubt |from |keep |words$|instead$|why$|end$)/.test(s) ? sign + ' ' + s : s).join('\n');
});

export default async function walk({ page, dir, theme, light, shot }) {
  const { root, id, rel } = await winter(dir), gate = held();
  visits.set(path.resolve(root), { id, rel, gate });
  const server = await startServer({ archiveDir: root, port: 0 });
  try {
    const baseUrl = 'http://' + server.host + ':' + server.port;
    await authenticateContext(page.context(), { token: server.token, baseUrl });
    await page.route('**/api/agents', r => r.fulfill({ json: ['claude', 'codex'].map(id => ({ id, installed: true })) }));
    const go = hash => page.goto(baseUrl + '/ui/index.html?nohint&fresh&theme=' + theme + '&light=' + light + '#' + hash);
    await go('studio/' + id + '/01');
    const key = page.locator('.writing-page .cm-line').filter({ hasText: 'Inside was' }).first();
    await key.waitFor();
    await page.evaluate(() => document.fonts.ready);
    await key.evaluate(el => el.scrollIntoView({ block: 'center' }));
    await key.click();
    await page.mouse.move(1, 1);
    const nearby = page.locator('button.nearby-note');
    await nearby.waitFor();
    await shot('margin');
    await nearby.click();
    await page.waitForSelector('.nearby-open');
    await page.mouse.move(1, 1);
    await shot('opened');
    await page.click('#back');
    await nearby.waitFor();
    await page.keyboard.press('Alt+Shift+w');
    await page.locator('#toast button').filter({hasText: 'Step back'}).waitFor();
    await shot('dismiss');
    await page.locator('#toast button').filter({hasText: 'Step back'}).click();
    await nearby.waitFor();
    await page.keyboard.press('Alt+k');
    const team = page.getByRole('switch', { name: 'Team', exact: true });
    await team.waitFor();
    await page.waitForSelector('.thr-with button');
    await page.mouse.move(1, 1);
    await shot('work');
    await team.click();
    await page.waitForSelector('.thr-calls');
    await page.fill('.thr-ask', 'Clarify the crossing in this chapter and in Alma’s note.');
    await page.mouse.move(1, 1);
    await shot('team');
    const codex = page.locator('.thr-who [data-agent=codex]');
    await codex.click();
    await page.waitForSelector('.thr-calls');
    await page.mouse.move(1, 1);
    await shot('one');
    await codex.click();
    await page.waitForSelector('.thr-calls');
    await page.press('.thr-ask', 'Enter');
    await page.waitForSelector('.ply', { state: 'attached' });
    await page.mouse.move(1, 1);
    await shot('working');
    gate.go();
    await page.waitForSelector('.thr[data-state=done]', { state: 'attached' });
    await shot('answer');
    await go('human-memory/n/' + encodeURI(rel));
    await nearby.waitFor();
    await shot('note');
    await nearby.click();
    await page.waitForSelector('.nearby-open');
    await page.mouse.move(1, 1);
  } finally {
    gate.go();
    await server.close();
  }
}
