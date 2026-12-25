// Which model of a program does the work: the names come from what the program itself says of them, the one you chose goes along
// with every call of that work, and it is never taken for a flag. Stand-ins answer; no program is called.
import { equal, ok } from './helpers/bare.mjs';
import { check, end, open } from './helpers/novel.mjs';
import { buildAgentInvocation, isModel, setConversationRunner } from '../server/agents/cli.mjs';
import { modelsOf, namesIn } from '../server/team/models.mjs';

const HELP = `  --mcp-config <configs...>             Load MCP servers\n  --model <model>                       Model for the current session. Use an\n                                        alias for the latest model (e.g.\n                                        'fable', 'opus', or 'sonnet') or a\n                                        model's full name.\n  -n, --name <name>                     Set a display name ('mine')\n`;
const CATALOGUE = JSON.stringify({ models: [{ slug: 'gpt-b', visibility: 'list', priority: 2 }, { slug: 'gpt-hidden', visibility: 'hide', priority: 0 }, { slug: 'gpt-a', visibility: 'list', priority: 1 }, { slug: '--sandbox', visibility: 'list', priority: 3 }] });

await check('the names are those the program gives, and nothing else of what it says', async () => {
  equal(namesIn('claude', HELP), ['fable', 'opus', 'sonnet'], 'from its help'); equal(namesIn('codex', CATALOGUE), ['gpt-a', 'gpt-b'], 'from its catalogue, the first first'); equal([namesIn('claude', 'nothing of the kind'), namesIn('codex', 'not JSON'), namesIn('antigravity', 'Sign in first.')], [[], [], []], 'said in another way: none'); equal(namesIn('antigravity', 'Fetching available models...\ngemini-b-high\tGemini B (High)\r\n--sandbox\tx\ngemini-a-low\tGemini A (Low)\n'), ['gemini-b-high', 'gemini-a-low'], 'from its list');
  setConversationRunner(async () => ''); equal(await modelsOf('claude'), [], 'a stand-in has none, and nothing is started'); const a = await open(), r = await fetch(`http://${a.srv.host}:${a.srv.port}/api/agents/codex/models`, { headers: { 'X-Alexandria-Token': a.srv.token } }); equal([r.status, await r.json()], [200, { models: [] }], 'asked for');
});
await check('each program is given it as one word of its own, and what looks like a flag never', () => {
  const bin = { executable: 'x', prefixArgs: [] }, args = (id, model) => buildAgentInvocation(id, bin, 'here', 'the words', { model }).args; for (const id of ['claude', 'codex', 'antigravity']) { const l = args(id, 'one-model'); equal(l[l.indexOf('--model') + 1], 'one-model', id); ok(!args(id, null).includes('--model'), id + ' unless you say'); for (const bad of ['--sandbox', '-c', '', 'a\nb', 'x'.repeat(90), 7]) ok(!args(id, bad).includes('--model'), `${id}: ${bad}`); } ok(isModel('Gemini 3.1 Pro (High)') && isModel('opus[1m]'), 'as they are named');
});
await check('the one you chose does the work, and your answer goes to the same one', async () => {
  const a = await open(), seen = []; setConversationRunner(async (call) => { seen.push([call.agent, call.model || null]); const sign = /@@[0-9a-f]+/.exec(call.prompt)[0]; return [...(call.prompt.includes(' share <') ? [' share Claude Code', '\nChapter 1.', ' share Codex', '\nChapter 2.'] : [' say', '\nNothing to change.']), ' end'].map((l) => (l[0] === '\n' ? l.slice(1) : sign + l)).join('\n'); }); const r = await a.ask({ agent: 'claude', models: { claude: 'opus', codex: 'gpt-a' } }); equal([seen, r.models], [[['claude', 'opus']], { claude: 'opus' }], 'and only of whom you asked'); seen.length = 0; await a.ask({ agent: undefined, after: r.id, ask: 'Shorter.' }); equal(seen, [['claude', 'opus']], 'again'); seen.length = 0; equal((await a.ask({ agent: 'codex' })).models, undefined, 'none is none'); equal(seen, [['codex', null]], 'its usual one');
  seen.length = 0; await a.ask({ agent: undefined, agents: ['claude', 'codex'], models: { codex: 'gpt-a' } }); ok(seen.length > 1 && seen.every(([who, m]) => m === (who === 'codex' ? 'gpt-a' : null)), 'each its own: ' + JSON.stringify(seen)); equal((await a.call('POST', '/asked', { agent: 'claude', ask: 'x', about: {}, models: { claude: '--sandbox' } })).status, 400, 'no flag');
});
await end();
