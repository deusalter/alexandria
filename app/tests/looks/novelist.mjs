// Walk through an invented project on the same page as the writer, using stand-ins only.
import fs from 'node:fs';
import path from 'node:path';
import { authenticateContext } from '../ui-harness.mjs';
import { ensureArchiveLayout } from '../../server/archive.mjs';
import { startServer } from '../../server/index.mjs';
import { setConversationRunner } from '../../server/agents/cli.mjs';
import { createMcpDispatcher } from '../../server/mcp/server.mjs';
import { chooseRule } from '../../server/agents/project-rules.mjs';
import { setExclusion, listOutbound } from '../../server/memory/privacy.mjs';
import { setFolderAgentAccess } from '../../server/notes/privacy.mjs';

const ms = 'ms-the-winter-post', folder = 'The Winter Post', rel = folder + '/People/Alma.md';
const rules = [
  ['Precedence', 'The constitution comes first, then names, then style.'],
  ['Constitution', 'Nobody can leave the island until the sea freezes.'],
  ['Canon of names', 'Alma is the postmaster. Emil carries the mail.'],
  ['Style guide', 'Stay close to what Alma can hear.'],
];
const scene = '“I will see what I can do,” Alma said.', cold = '“Your name is on the list,” Alma said.';
const privateWords = /Blue lantern|Topaz|saffron|charlock/i;
const chapter = [
  'At half past six the last bag of mail came off the boat. Alma heard it strike the boards outside the door. There was a pause, then the sound of the postman wiping his feet.',
  '“I left a letter here on Tuesday,” Emil said. “I want it back.”',
  'From the sorting room came the slow clink of brass on brass. The boy was weighing the parcels one by one.',
  scene,
  '“It had a green stamp.”',
  'The bell on the counter had a dent in it. Emil turned it under his thumb until the dent was on the other side.',
].join('\n\n') + '\n';
const thin = 'Alma keeps the letters in order.', deep = 'Alma sorts the letters by street, but she knows them by the weight of the paper. She can tell a refusal without opening it.';
const character = thin + '\n\n## At the counter\n\nShe turns the bell round so the dent faces her. Emil is the only one who turns it back.\n\n## What she wants\n\nA crossing before the ice comes.\n';
const read = f => fs.readFileSync(f, 'utf8');
function put(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
}
async function fixture(root) {
  await ensureArchiveLayout(root);
  const draft = path.join(root, 'manuscripts', ms), notes = path.join(root, 'memory/notes');
  const file = path.join(draft, '01.md'), note = path.join(notes, rel);
  put(file, chapter);
  put(path.join(draft, 'manuscript.json'), JSON.stringify({ id: ms, kind: 'novel', title: folder,
    chapters: [{ id: ms + '/01', file: '01.md', n: 1, title: 'The letter' }] }));
  put(note, character);
  for (const [name, text] of rules) put(path.join(notes, folder, name + '.md'), text);
  for (const [name, line, text] of [
    ['voice', 'Distinguish the speakers in a scene.', 'Try the answer without the courtesy.'],
    ['voice-check', 'Check who speaks each line.', 'Trace every exchange back to its first speaker.'],
    ['cadence', 'Read the paragraph aloud.', 'Listen to each pause.'],
    ['charlock', 'Topaz', 'saffron'],
  ]) put(path.join(notes, folder, 'skills', name, 'SKILL.md'), '---\nname: ' + name + '\ndescription: ' + line + '\n---\n' + text);
  put(path.join(notes, folder, 'Blue lantern.md'), 'Topaz and saffron.');
  await setFolderAgentAccess(root, folder, true);
  for (const [name] of [...rules.slice(1), rules[0], ['Blue lantern']]) {
    await chooseRule(root, { folder, path: folder + '/' + name + '.md', mode: 'always' });
  }
  await chooseRule(root, { folder, path: folder + '/Precedence.md', mode: 'first' });
  await setExclusion(root, 'note:' + folder + '/Blue lantern.md', true);
  await setFolderAgentAccess(root, folder + '/skills/charlock', false);
  return { file, note, asked: n => JSON.parse(read(path.join(draft, 'asked/a-000' + n + '.json'))) };
}

function standIn(calls) {
  return async ({ archiveDir, agent, prompt, instructions }) => {
    const n = calls.length, mark = /@@[0-9a-f]+/.exec(prompt)?.[0];
    const call = { prompt, agent, instructions };
    calls.push(call);
    if (!n) {
      const dispatcher = createMcpDispatcher({ archiveDir, agent, instructions });
      try {
        const number = instructions.grant.findIndex(g => g.requested === 'voice') + 1;
        const { result } = await dispatcher.handleMessage({ jsonrpc: '2.0', id: 1, method: 'tools/call',
          params: { name: 'read_instruction', arguments: { number } } });
        call.read = result.content[0].text;
      } finally { dispatcher.close(); }
    }
    const say = text => [mark + ' say', text, mark + ' end'];
    if (n % 2) return say('The change holds. Keep it.').join('\n');
    const [at, was, now, why] = n
      ? ['note:' + rel, thin, deep, 'Her hands know before she reads.']
      : [ms + '/01', scene, cold, 'She gives him the rule and lets him hear the refusal.'];
    return [mark + ' change ' + at, mark + ' words', was, mark + ' instead', now, mark + ' why', why,
      ...say(n ? 'Alma knows a refusal by its weight.' : 'Alma gives him no promise.')].join('\n');
  };
}
export default async function walk({ page: p, dir, shot }) {
  const root = path.join(dir, 'invented'), { file, note, asked } = await fixture(root);
  const calls = [], problems = [], report = [];
  const check = (ok, what) => (ok ? report : problems).push(what);
  setConversationRunner(standIn(calls));
  const srv = await startServer({ archiveDir: root, port: 0 });
  const baseUrl = 'http://' + srv.host + ':' + srv.port;
  const enter = async words => {
    const field = p.locator('.thr-ask:visible');
    await p.locator('.thr-with button:visible').first().waitFor();
    await field.fill(words);
    await field.press('Enter');
  };
  const press = async text => {
    await p.mouse.move(510, 325);
    await p.locator('.thr-act:visible').filter({ hasText: text }).first().click();
  };
  const done = async agent => p.locator('.thr[data-agent=' + agent + '][data-state=done]:visible').first().waitFor();
  try {
    await authenticateContext(p.context(), { token: srv.token, baseUrl });
    await p.route('**/api/agents', r => r.fulfill({ json: ['claude', 'codex'].map(id => ({ id, installed: true })) }));
    for (const isNote of [false, true]) {
      const name = isNote ? 'character' : 'chapter', agent = isNote ? 'codex' : 'claude', other = isNote ? 'claude' : 'codex';
      const current = () => isNote ? read(note) : read(path.join(path.dirname(file), JSON.parse(read(path.join(path.dirname(file), 'manuscript.json'))).chapters[0].file));
      const was = isNote ? character : chapter, made = isNote ? deep : cold;
      const at = calls.length;
      await p.goto(baseUrl + '/ui/index.html?nohint&fresh&' + (isNote
        ? 'theme=legenda&light=night#human-memory/n/' + encodeURI(rel)
        : 'theme=mordant&light=day#studio/' + ms + '/01'));
      if (isNote) {
        await p.waitForSelector('.sheet .md-block');
        await p.waitForSelector('.ns-work:not([hidden])');
      } else {
        await p.waitForFunction(() => window.AX?.state.page?.view);
        await p.evaluate(line => {
          const v = AX.state.page.view, anchor = v.state.doc.toString().indexOf(line);
          v.dispatch({ selection: { anchor, head: anchor + line.length }, scrollIntoView: true });
          v.focus();
        }, scene);
      }
      await p.keyboard.press('Alt+k');
      await enter(isNote ? '@codex deepen this character' : '@claude /voice make her answer colder');
      await done(agent);
      if (isNote) await p.waitForFunction(() => CSS.highlights.get('hand-codex')?.size);
      else await p.waitForSelector('.ed-hand[data-agent=claude]');
      check(current().includes(made), name + ' in Markdown');
      check(asked(at + 1).agent === agent && asked(at + 1).changes[0]?.state === 'made', name + ' signed');
      await p.mouse.move(510, 325);
      await shot(name);
      await press('Step back');
      await p.waitForSelector('.thr[data-state=back]');
      check(current() === was, name + ' restored exactly');
      await press('Put it in again');
      await done(agent);
      await press('Answer');
      await enter('@' + other + ' Does this change keep the same voice?');
      await done(other);
      const review = calls[at + 1];
      check(review.agent === other && review.prompt.includes(made) && asked(at + 2).after === asked(at + 1).id, name + ' other family sees same change');
      check(!review.prompt.includes('your change stands'), name + ' review attributes the change correctly');
    }
    const sent = await listOutbound(root);
    for (const [i, c] of calls.entries()) {
      const positions = rules.map(([, body]) => c.prompt.indexOf(body));
      check(positions.every((at, j) => at >= 0 && (!j || at > positions[j - 1])), 'ordered rules ' + i);
      check(!privateWords.test(JSON.stringify(c)), 'closed material absent ' + i);
      check(c.instructions.grant.filter(x => x.skill).length === (i ? 0 : 1), 'skill grants ' + i);
      check(!c.prompt.includes('voice-check/SKILL.md'), 'unrequested skill out of note list ' + i);
    }
    check(calls[0].read?.includes('Try the answer without the courtesy.'), 'skill read');
    check(sent.filter(x => x.purpose === 'asked' && rules.every(([, body]) => x.items.some(y => y.text.includes(body)))).length === 4, 'rules logged for all calls');
    check(sent.some(x => x.purpose === 'mcp:read_instruction' && x.items.some(y => y.text === calls[0].read)), 'full skill logged');
    check(!privateWords.test(JSON.stringify(sent.map(x => x.items))), 'closed material absent from sent items');
    console.log('Confirmed ' + report.join(', '));
    console.log('Investigate ' + problems.join(', '));
  } catch (e) {
    await shot('stopped');
    console.log('INFO: ' + e.message.split('\n').slice(0, 3).join(' '));
    console.log('Calls ' + calls.length + ', ' + report.join(', ') + ', ' + problems.join(', '));
    throw e;
  } finally { await srv.close(); }
}
