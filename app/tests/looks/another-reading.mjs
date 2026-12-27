// A character note just after a request for work. Only a stand-in answers.
import fs from 'node:fs';
import path from 'node:path';
import { authenticateContext } from '../ui-harness.mjs';
import { ensureArchiveLayout } from '../../server/archive.mjs';
import { startServer } from '../../server/index.mjs';
import { setConversationRunner } from '../../server/agents/cli.mjs';

const id = 'ms-the-winter-post', title = 'The Winter Post', rel = title + '/People/Alma.md';
const thin = 'Alma keeps the letters in order.';
const deep = 'Alma sorts the letters by street, but she knows them by the weight of the paper. She can tell a refusal without opening it.';
setConversationRunner(async ({ prompt }) => {
  const sign = /@@[0-9a-f]+/.exec(prompt)[0];
  return [sign + ' change note:' + rel, sign + ' words', thin, sign + ' instead', deep,
    sign + ' why', 'Her hands know before she reads.', sign + ' say', 'Alma knows a refusal by its weight.', sign + ' end'].join('\n');
});

export default async function show({ page, dir, theme, light }) {
  const root = path.join(dir, 'invented'), draft = path.join(root, 'manuscripts', id), note = path.join(root, 'memory/notes', rel);
  await ensureArchiveLayout(root);
  fs.mkdirSync(draft, { recursive: true });
  fs.mkdirSync(path.dirname(note), { recursive: true });
  fs.writeFileSync(path.join(root, 'memory/notes', title, 'Style guide.md'), 'Stay close to what Alma can hear.');
  fs.writeFileSync(note, thin + '\n\n## At the counter\n\nShe turns the bell round so the dent faces her. Emil is the only one who turns it back.\n\n## What she wants\n\nA crossing before the ice comes.\n');
  fs.writeFileSync(path.join(draft, '01.md'), '“Your name is on the list,” Alma said.\n');
  fs.writeFileSync(path.join(draft, 'manuscript.json'), JSON.stringify({ id, title, kind: 'novel',
    chapters: [{ id: id + '/01', n: 1, title: 'The letter', file: '01.md' }] }));
  const srv = await startServer({ archiveDir: root, port: 0 });
  try {
    const baseUrl = 'http://' + srv.host + ':' + srv.port;
    await authenticateContext(page.context(), { token: srv.token, baseUrl });
    await page.route('**/api/agents', r => r.fulfill({ json: ['claude', 'codex'].map(id => ({ id, installed: true })) }));
    await page.goto(baseUrl + '/ui/index.html?nohint&fresh&theme=' + theme + '&light=' + light + '#human-memory/n/' + encodeURI(rel));
    await page.waitForSelector('.ns-work:not([hidden])');
    await page.keyboard.press('Alt+k');
    await page.waitForSelector('.thr-with button');
    await page.fill('.thr-ask', '@codex deepen this character');
    await page.press('.thr-ask', 'Enter');
    await page.waitForSelector('.nc-work .thr-own');
    await page.waitForFunction(() => CSS.highlights.get('hand-codex')?.size);
    if (page.viewportSize().width >= 1920) await page.locator('.mg-named .mg-by', { hasText: 'Style guide' }).waitFor();
  } finally { await srv.close(); }
}
