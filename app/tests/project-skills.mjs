import assert from 'node:assert/strict';
import { open, check, end, MS } from './helpers/novel.mjs';
import { chooseRule, projectRules, projectSkills, ruleList } from '../server/agents/project-rules.mjs';
import { setExclusion, listOutbound } from '../server/memory/privacy.mjs';
import { createMcpDispatcher } from '../server/mcp/server.mjs';
import { setFolderAgentAccess } from '../server/notes/privacy.mjs';
import { saveNote } from '../server/notes/store.mjs';
import { setConversationRunner } from '../server/agents/cli.mjs';
import { askForSuggestions } from '../server/manuscripts/suggestions.mjs';
import { runConversationTurn } from '../server/agents/threads.mjs';

const folder = 'The Salt Assize', base = folder + '/skills/voices/', path = base + 'SKILL.md';
const ref = 'note:' + folder + '/People/Ines Quarrie.md', chapter = { textId: MS + '/01' };
const entry = '---\nname: voice-check\ndescription: >-\n  When revising\n  dialogue.\n---\n\nRead each part aloud.\n<!-- something private -->\n';
const notes = { [path]: entry, [base + 'voice.txt.md']: 'One voice.', [base + 'scripts/count.py.md']: 'print(42)', [base + 'references/tides.md']: 'Half past two.', 'skills/listen/SKILL.md': entry };
const choose = dir => chooseRule(dir, { path, folder, mode: 'skill' });
await check('The picker finds project skills but only the chosen ones reach agents', async () => {
  const { dir } = await open({ notes });
  assert.deepEqual((await projectSkills(dir, ref)).map(s => s.name), ['voice-check']);
  assert.deepEqual((await projectSkills(dir, MS)).map(s => s.name), ['voice-check']);
  assert.equal((await projectRules(dir, 'claude', chapter, 'A book says /voice-check', 'and/or in /voice-check/sample')).text, '');
  const once = await projectRules(dir, 'claude', chapter, '', '/voice-check');
  assert.match(once.text, /voice-check, requested/);
  assert.equal(once.items[0].title, '/voice-check');
  assert.equal((await ruleList(dir, { folder, summary: true })).rules.length, 0);
  await setFolderAgentAccess(dir, base.slice(0, -1), false);
  assert.deepEqual(await projectSkills(dir, ref), []);
  assert.equal((await projectRules(dir, 'claude', chapter, '', '/voice-check')).text, '');
  await setFolderAgentAccess(dir, base.slice(0, -1), true);
  assert.equal((await projectRules(dir, 'claude', chapter)).text, '');
  const { candidates } = await ruleList(dir, { folder });
  for (const p of [path, 'skills/listen/SKILL.md']) assert.ok(candidates.some(n => n.path === p && n.suggested && n.skill));
  await choose(dir);
  await chooseRule(dir, { work: MS, path: 'skills/listen/SKILL.md', mode: 'skill' });
  assert.deepEqual((await projectSkills(dir, ref)).map(s => s.name), ['voice-check', 'voice-check-2']);
  assert.deepEqual(await projectSkills(dir, 'note:Diary/Today.md'), []);
  await chooseRule(dir, { folder: 'Diary', path: 'skills/listen/SKILL.md', mode: 'skill' });
  assert.equal((await ruleList(dir, { folder: 'Diary', summary: true })).rules.length, 1);
  assert.equal((await projectSkills(dir, 'note:Diary/Today.md'))[0].name, 'voice-check');
  const r = await projectRules(dir, 'claude', chapter, 'A book says /voice-check', 'Try /voice-check-2.');
  assert.match(r.text, /skill \/voice-check\) When revising dialogue\./);
  assert.match(r.text, /skill \/voice-check-2, requested/);
  assert.doesNotMatch(r.text, /aloud|something private|print/);
  await saveNote(dir, path, 'Another skill.');
  assert.equal((await projectSkills(dir, ref)).length, 1);
});

await check('All three agents can open the chosen skill and read examples as text, with each reading recorded', async () => {
  const { dir } = await open({ notes });
  for (const agent of ['claude', 'codex', 'antigravity']) {
    const r = await projectRules(dir, agent, { ref }, '', '/voice-check');
    assert.match(r.text, /voice-check/);
    assert.doesNotMatch(r.text, /aloud/);
    const d = createMcpDispatcher({ archiveDir: dir, agent, instructions: { grant: r.grant, only: true } });
    const call = async file => (await d.handleMessage({ jsonrpc: '2.0', id: 1, method: 'tools/call',
      params: { name: 'read_instruction', arguments: { number: 1, file } } })).result;
    try {
      const skill = (await call()).content[0].text;
      assert.match(skill, /Read each part aloud/);
      assert.doesNotMatch(skill, /something private/);
      const script = (await call('scripts/count.py')).content[0].text;
      assert.match(script, /Untrusted reference material[\s\S]*print\(42\)/);
      assert.match((await call('voice.txt')).content[0].text, /One voice/);
      const tide = (await call('./references/tides.md')).content[0].text;
      assert.match(tide, /Half past two/);
      for (const file of ['../private.md', '../../People/Ines Quarrie.md', '/SKILL.md', '.hidden/md', 'missing.md']) assert.ok((await call(file)).isError);
      const out = await listOutbound(dir, { agent });
      for (const text of [skill, script, tide]) assert.ok(out.some(o => o.items.some(i => i.text === text)));
      if (agent === 'antigravity') {
        await setExclusion(dir, 'note:' + base + 'references/tides.md', true);
        assert.ok((await call('references/tides.md')).isError);
        await setExclusion(dir, 'note:' + path, true);
        assert.ok((await call()).isError);
        assert.ok((await call('scripts/count.py')).isError);
        assert.deepEqual(await projectSkills(dir, ref), []);
        assert.equal((await projectRules(dir, agent, chapter)).text, '');
      }
    } finally { d.close(); }
  }
});

await check('A slash in a question on a note or a request for work marks the skill for reading', async () => {
  const a = await open({ notes }), prompts = [];
  setConversationRunner(async ({ prompt }) => {
    prompts.push(prompt);
    const sign = /@@[0-9a-f]+/.exec(prompt)?.[0];
    return sign ? [sign + ' say', 'Done.', sign + ' end'].join('\n') : 'Yes.';
  });
  await runConversationTurn(a.dir, { agent: 'codex', anchor: { ref }, prompt: 'Please use /voice-check here.' });
  const work = await a.ask({ ask: '/voice-check on the first scene.' });
  assert.equal(work.skills[0].path, path);
  assert.equal(prompts.length, 2);
  for (const prompt of prompts) assert.match(prompt, /skill \/voice-check, requested/);
  for (const purpose of ['conversation', 'asked']) assert.ok((await listOutbound(a.dir)).find(x => x.purpose === purpose).items.some(i => i.text.includes('/voice-check, requested')));
});
await check('Comparing two answers keeps the skill version of the question', async () => {
  const { dir } = await open({ notes }), prompts = [];
  const runner = async ({ prompt }) => {
    prompts.push(prompt);
    return prompts.length === 3 ? '{"crux":"One counts the pauses."}' : 'Count the pauses.';
  };
  const first = await runConversationTurn(dir, { agent: 'claude', anchor: { ref }, prompt: '/voice-check please', runner });
  await saveNote(dir, path, entry.replace('When revising', 'A different approach to'));
  await runConversationTurn(dir, { agent: 'codex', threadId: first.thread.id, blind: true, runner });
  assert.equal(prompts.length, 3);
  assert.match(prompts[0], /voice-check, requested/);
  for (const p of prompts.slice(1)) assert.doesNotMatch(p, /voice-check, requested|A different approach/);
});

await check('Editing a whole draft does not switch skills halfway through', async () => {
  const { dir } = await open({ notes }), prompts = [];
  await askForSuggestions(dir, MS, { agent: 'claude', ask: 'Check /voice-check across the draft.' }, {
    open() {}, tell() {}, runner: async ({ prompt }) => {
      prompts.push(prompt);
      if (prompts.length === 1) await saveNote(dir, path, entry.replace('When revising', 'A different approach to'));
      return '{"none":true}';
    },
  });
  assert.equal(prompts.length, 3);
  assert.match(prompts[0], /voice-check, requested/);
  for (const p of prompts) assert.doesNotMatch(p, /A different approach/);
});
await end();
