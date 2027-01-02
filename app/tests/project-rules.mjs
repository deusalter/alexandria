import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { open, check, end, MS } from './helpers/novel.mjs';
import { chooseRule, projectRules, ruleList } from '../server/agents/project-rules.mjs';
import { runConversationTurn } from '../server/agents/threads.mjs';
import { setConversationRunner } from '../server/agents/cli.mjs';
import { createMcpDispatcher } from '../server/mcp/server.mjs';
import { setExclusion, listOutbound } from '../server/memory/privacy.mjs';
import { setBookLeftOut } from '../server/memory/book-left-out.mjs';
import { saveNote } from '../server/notes/store.mjs';

const folder = 'The Salt Assize', style = folder + '/Style.md', law = folder + '/World/The salt law.md';
const here = { ref: MS + '/01' }, person = { ref: 'note:' + folder + '/People/Ines Quarrie.md' };
const notes = { [style]: 'Count every tide.\n\n<!-- secret -->\n', 'Diary/Rules.md': 'Use red ink.' };
await check('A folder alone, two works sharing it and a rule for just one', async () => {
  const { dir, at } = await open({ notes });
  const forPage = async anchor => (await projectRules(dir, 'claude', anchor)).text;
  assert.equal(await forPage(here), '');
  assert.ok((await ruleList(dir, { work: MS })).candidates.find(n => n.path === style).suggested);
  await chooseRule(dir, { path: style, folder, mode: 'always' });
  await chooseRule(dir, { path: law, work: MS, mode: 'when' });
  assert.match(await forPage(person), /The salt law/);
  const other = path.join(at, '..', 'ms-second');
  fs.mkdirSync(other);
  fs.writeFileSync(path.join(other, 'manuscript.json'), JSON.stringify({ id: 'ms-second', title: 'Second' }));
  fs.writeFileSync(path.join(other, 'belongs.json'), JSON.stringify({ folders: [folder] }));
  for (const anchor of [person, { ref: 'ms-second/01' }]) {
    assert.match(await forPage(anchor), /Count every tide/);
    assert.doesNotMatch(await forPage(anchor), /The salt law|secret/);
  }
  await chooseRule(dir, { path: 'Diary/Rules.md', folder: 'Diary', mode: 'always' });
  assert.match(await forPage({ ref: 'note:Diary/Today.md' }), /Use red ink/);
  assert.doesNotMatch(await forPage(here), /Use red ink/);
  await saveNote(dir, style, 'A replacement.');
  assert.doesNotMatch(await forPage(here), /Style|replacement/);
});

await check('A whole note or its opening, a private note nowhere, and the tool confined to the choices', async () => {
  const big = folder + '/Rules.md', { dir } = await open({ notes: { ...notes, [big]: 'On speech.\n\n' + 'Words. '.repeat(8000) + 'Last line.' } });
  for (const path of [big, style]) await chooseRule(dir, { path, folder, mode: 'always' });
  const r = await projectRules(dir, 'antigravity', here);
  assert.match(r.text, /On speech/);
  assert.doesNotMatch(r.text, /Words\. Words\.|Last line|secret/);
  assert.match(r.text, /Count every tide/);
  const d = createMcpDispatcher({ archiveDir: dir, agent: 'codex', instructions: { grant: r.grant, only: true } });
  const call = async (number, offset, name = 'read_instruction') => (await d.handleMessage({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: { number, offset } } })).result;
  try {
    assert.ok((await call(3)).isError);
    assert.ok((await call(1, 0, 'list_notes')).isError);
    const first = (await call(1)).content[0].text;
    assert.match((await call(1, Number(first.match(/offset (\d+)/)[1]))).content[0].text, /Last line/);
    assert.ok((await listOutbound(dir)).some(x => x.items.some(i => i.text === first)));
    await setExclusion(dir, 'note:' + big, true);
    assert.ok((await call(1)).isError);
    assert.doesNotMatch((await projectRules(dir, 'claude', here)).text, /Rules\.md|On speech/);
  } finally { d.close(); }
});

await check('A rule you left out of a book is not read for it, whoever asks', async () => {
  const skill = folder + '/skills/tide/SKILL.md', table = folder + '/skills/tide/table.md', { dir } = await open({ notes: { ...notes, [skill]: '---\nname: tide\ndescription: How tides are counted.\n---\nCount them twice.', [table]: 'High water at nine.' } });
  await chooseRule(dir, { path: style, folder, mode: 'always' });
  await chooseRule(dir, { path: skill, work: MS, mode: 'skill' });
  const out = (ref, leaveOut) => setBookLeftOut(dir, MS, { ref, kind: 'note', leaveOut }), text = async (at, typed) => (await projectRules(dir, 'claude', at, '', typed)).text;
  const { grant } = await projectRules(dir, 'claude', here, '', '/tide');
  const d = createMcpDispatcher({ archiveDir: dir, agent: 'codex', instructions: { grant, only: true } }), read = async args => (await d.handleMessage({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'read_instruction', arguments: args } })).result;
  const number = grant.findIndex(r => r.path === skill) + 1;
  assert.match(JSON.stringify(await read({ number, file: 'table.md' })), /High water/);
  await out('note:' + table, true);
  assert.equal((await read({ number, file: 'table.md' })).isError, true);
  assert.match(JSON.stringify(await read({ number })), /Count them twice/);
  await out('note:' + style, true);
  for (const at of [here, person]) { assert.doesNotMatch(await text(at), /Count every tide/); assert.match(await text(at), /tides are counted/); }
  await out('kind:notes', true);
  for (const at of [here, person]) assert.equal(await text(at, '/tide'), '');
  assert.equal((await read({ number })).isError, true);
  for (const ref of ['kind:notes', 'note:' + style]) await out(ref, false);
  assert.match(await text(person), /Count every tide/);
});

await check('Asking from a note and asking for work both carry the rule. Its change waits and steps back.', async () => {
  const a = await open({ notes }), calls = [];
  await chooseRule(a.dir, { path: style, folder, mode: 'always' });
  setConversationRunner(async call => {
    calls.push(call);
    const sign = /@@[0-9a-f]+/.exec(call.prompt)?.[0];
    return sign ? [sign + ' change note:' + style, sign + ' words', 'Count every tide.', sign + ' instead', 'Count each tide.', sign + ' why', 'Shorter.', sign + ' say', 'Done.', sign + ' end'].join('\n') : 'Yes.';
  });
  await runConversationTurn(a.dir, { agent: 'codex', anchor: person, prompt: 'What should I change?' });
  const r = await a.ask({ about: { path: style } });
  assert.equal(calls.length, 2);
  for (const { prompt } of calls) assert.match(prompt, /Style\.md \(whole\)\nCount every tide/);
  assert.equal(r.changes[0].state, 'waiting');
  const sent = await listOutbound(a.dir);
  for (const purpose of ['conversation', 'asked']) assert.ok(sent.find(x => x.purpose === purpose).items.some(i => i.text.includes('Style.md (whole)')));
  await a.call('POST', '/asked/' + r.id + '/take', { only: [r.changes[0].id] });
  assert.match((await projectRules(a.dir, 'claude', here)).text, /Count each tide/);
  await a.call('POST', '/asked/' + r.id + '/back', {});
  assert.equal(a.note(style), notes[style]);
});
await check('A rule follows changes of name in the app and outside, with privacy intact', async () => {
  const a = await open({ notes }), at = p => path.join(a.dir, 'memory/notes', p);
  await chooseRule(a.dir, { path: style, folder, mode: 'always' });
  await a.call('PUT', '/belongs', { folders: [folder] });
  const put = await a.call('POST', '/../../notes/move', { from: style, to: folder + '/Voice.md' });
  assert.equal(put.status, 200);
  fs.renameSync(at(folder), at('Sound'));
  const renamed = await projectRules(a.dir, 'codex', here);
  assert.match(renamed.text, /Sound\/Voice/);
  await setExclusion(a.dir, 'note:Sound/Voice.md', true);
  fs.renameSync(at('Sound/Voice.md'), at('Sound/Rules.md'));
  assert.equal((await projectRules(a.dir, 'claude', here)).text, '');
});

await check('A link follows a move without putting an unrelated revision in charge', async () => {
  const at = folder + '/Tide.md';
  const a = await open({ notes: { [style]: 'Read [[Tide]].', [at]: 'A list.' } });
  await chooseRule(a.dir, { path: style, folder, mode: 'always' });
  const move = (from, to) => a.call('POST', '/../../notes/move', { from, to, updateLinks: true });
  assert.equal((await move(at, folder + '/Ebb.md')).status, 200);
  assert.match((await projectRules(a.dir, 'claude', here)).text, /Read \[\[Ebb/);
  assert.equal((await ruleList(a.dir, { folder: folder + '/' })).rules.length, 1);
  assert.equal((await projectRules(a.dir, 'claude', { ref: 'note:' })).text, '');
  await saveNote(a.dir, style, 'Other words [[Ebb]].');
  assert.equal((await move(folder + '/Ebb.md', at)).status, 200);
  assert.equal((await projectRules(a.dir, 'claude', here)).text, '');
  assert.equal((await move(style, 'Diary/Style.md')).status, 200);
  assert.equal((await ruleList(a.dir, { folder, summary: true })).rules.length, 0);
  assert.equal((await ruleList(a.dir, { path: 'Diary/Style.md' })).rules.length, 0);
});

await check('A new rule waits as a signed page and needs a separate choice to instruct anyone', async () => {
  const a = await open();
  setConversationRunner(async ({ prompt }) => {
    const sign = /@@[0-9a-f]+/.exec(prompt)[0];
    return [sign + ' rule New law', 'Count the tides.', sign + ' say', 'For you to decide.', sign + ' end'].join('\n');
  });
  const { pages, id } = await a.ask({ ask: 'Propose a rule.' });
  assert.equal(pages[0].state, 'waiting');
  await a.call('POST', '/asked/' + id + '/take', { only: [pages[0].id] });
  assert.match(a.note(pages[0].path), /by: Claude/);
  assert.equal((await projectRules(a.dir, 'claude', here)).text, '');
  await a.call('POST', '/asked/' + id + '/back', {});
  assert.equal(a.note(pages[0].path), null);
});
await end();
