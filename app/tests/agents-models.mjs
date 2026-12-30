#!/usr/bin/env node
// Unit and API tests for PR 2 (agents/which-model):
// - Model discovery (Claude aliases without hardcoded versions, Codex local models_cache.json, Antigravity `agy models`)
// - Formatting CLI-reported model names (never guessing versions)
// - Passing explicit model flags to all three CLIs
// - Stream-json model capture & plan refusal classification (`model_unavailable`)
// - End-to-end runConversationTurn persisting reported model only when CLI reports it
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  CLAUDE_ALIASES,
  discoverAgentModels,
  formatModelLabel,
  parseAntigravityModelsOutput,
  parseCodexModelsCache,
  sanitizeModelId,
} from '../server/agents/models.mjs';
import {
  buildAgentInvocation,
  classifyCliError,
  createStreamParser,
  resetConversationRunner,
  setConversationRunner,
} from '../server/agents/cli.mjs';
import { runConversationTurn, getConversation } from '../server/agents/threads.mjs';
import { createRunner } from './ui-harness.mjs';

const runner = createRunner();

await runner.check('Claude aliases carry no hardcoded version numbers and sanitizeModelId rejects flags', () => {
  assert.deepEqual(CLAUDE_ALIASES.map((m) => m.id), ['haiku', 'sonnet', 'opus', 'fable']);
  assert.ok(CLAUDE_ALIASES.every((m) => !/\d/.test(m.id) && !/\d/.test(m.label)), 'no version numbers hardcoded');
  assert.equal(sanitizeModelId('haiku'), 'haiku');
  assert.equal(sanitizeModelId('sonnet[1m]'), 'sonnet[1m]');
  assert.equal(sanitizeModelId('gpt-6.3-astra'), 'gpt-6.3-astra');
  assert.equal(sanitizeModelId('--evil'), null);
  assert.equal(sanitizeModelId('bad;name'), null);
  assert.equal(sanitizeModelId(''), null);
  assert.equal(sanitizeModelId('a\nb'), null);
});

await runner.check('formatModelLabel formats CLI-reported models cleanly without guessing versions', () => {
  assert.equal(formatModelLabel('claude-haiku-5-5-20260401'), 'Haiku 5.5');
  assert.equal(formatModelLabel('claude-sonnet-4-20250514'), 'Sonnet 4');
  assert.equal(formatModelLabel('claude-sonnet-5-6'), 'Sonnet 5.6');
  assert.equal(formatModelLabel('claude-opus-5-6'), 'Opus 5.6');
  assert.equal(formatModelLabel('claude-fable-5-2'), 'Fable 5.2');
  assert.equal(formatModelLabel('claude-3-5-sonnet-20241022'), 'Sonnet 3.5');
  assert.equal(formatModelLabel('haiku'), 'Haiku');
  assert.equal(formatModelLabel('gpt-6.3-astra'), 'GPT-6.3 Astra');
  assert.equal(formatModelLabel('gemini-4-neon'), 'Gemini 4 Neon');
  assert.equal(formatModelLabel(''), null);
});

await runner.check('parseCodexModelsCache reads visible models sorted by priority and skips hidden/personal fields', async () => {
  const sample = JSON.stringify({
    identity: { email: 'never-read@example.com' },
    models: [
      { slug: 'gpt-6.2-sol', display_name: 'GPT-6.2-Sol', visibility: 'list', priority: 3 },
      { slug: 'gpt-reserve', display_name: 'GPT-Reserve', visibility: 'hide', priority: 2 },
      { slug: 'gpt-6.3-astra', display_name: 'GPT-6.3-Astra', visibility: 'list', priority: 0 },
    ],
  });
  assert.deepEqual(parseCodexModelsCache(sample), [
    { id: 'gpt-6.3-astra', label: 'GPT-6.3 Astra' },
    { id: 'gpt-6.2-sol', label: 'GPT-6.2 Sol' },
  ]);
  // Priority 0 must stay first even with 7 visible models (cap 6)
  const seven = JSON.stringify({
    models: Array.from({ length: 7 }, (_, i) => ({ slug: `gpt-p${i}`, display_name: `GPT P${i}`, visibility: 'list', priority: i })),
  });
  assert.deepEqual(parseCodexModelsCache(seven).map((m) => m.id), ['gpt-p0', 'gpt-p1', 'gpt-p2', 'gpt-p3', 'gpt-p4', 'gpt-p5']);
  assert.deepEqual(parseCodexModelsCache('not json'), []);

  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-codex-models-'));
  try {
    assert.deepEqual(await discoverAgentModels('codex', { codexHome: tmp }), []);
    await fs.writeFile(path.join(tmp, 'models_cache.json'), sample, 'utf8');
    assert.equal((await discoverAgentModels('codex', { codexHome: tmp })).length, 2);
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

await runner.check('parseAntigravityModelsOutput parses CLI output and returns empty when signed out', async () => {
  const out = [
    'Fetching available models...',
    '* gemini-4-neon (default)',
    '  gemini-4-helium',
    '  gemini-4-carbon   Gemini Carbon',
    '',
  ].join('\n');
  assert.deepEqual(parseAntigravityModelsOutput(out), [
    { id: 'gemini-4-neon', label: 'Gemini 4 Neon' },
    { id: 'gemini-4-helium', label: 'Gemini 4 Helium' },
    { id: 'gemini-4-carbon', label: 'Gemini Carbon' },
  ]);
  // Signed out never spawns `agy models`
  let called = false;
  const res = await discoverAgentModels('antigravity', {
    bin: { executable: 'agy', prefixArgs: [] },
    signedIn: false,
    runQuick: async () => { called = true; return { code: 0, stdout: out }; },
  });
  assert.deepEqual(res, []);
  assert.equal(called, false);
});

await runner.check('buildAgentInvocation passes explicit model for all three CLIs and overrides config defaults', () => {
  const bin = { executable: 'bin', prefixArgs: [], flags: { web: true, stdin: true } };
  const cl = buildAgentInvocation('claude', bin, '/tmp/w', 'Hi', { model: 'haiku', useMcp: false });
  assert.ok(cl.args.includes('--model') && cl.args[cl.args.indexOf('--model') + 1] === 'haiku');

  const cx = buildAgentInvocation('codex', bin, '/tmp/w', 'Hi', {
    model: 'gpt-6.3-astra',
    chosen: ['-c', 'model="gpt-6.1-sol"', '--effort', 'high'],
    useMcp: false,
  });
  assert.ok(cx.args.includes('-m') && cx.args[cx.args.indexOf('-m') + 1] === 'gpt-6.3-astra');
  assert.ok(!cx.args.includes('model="gpt-6.1-sol"'), 'explicit model must override config.toml model');
  assert.ok(cx.args.includes('--effort'), 'other config flags stay intact');

  const ag = buildAgentInvocation('antigravity', bin, '/tmp/w', 'Hi', {
    model: 'gemini-4-helium',
    chosen: ['--model', 'gemini-4-neon'],
    useMcp: false,
  });
  assert.equal(ag.args.filter((a) => a === '--model').length, 1);
  assert.equal(ag.args[ag.args.indexOf('--model') + 1], 'gemini-4-helium');
});

await runner.check('createStreamParser captures CLI-reported model and returns null when none reported', () => {
  const seen = [];
  const p1 = createStreamParser('claude', () => {}, () => {}, (m) => seen.push(m));
  p1.handleLine(JSON.stringify({ type: 'stream_event', event: { type: 'message_start', message: { model: 'claude-haiku-5-5-20260401' } } }));
  p1.handleLine(JSON.stringify({ type: 'result', is_error: false, result: 'Short answer.' }));
  assert.equal(p1.getModel(), 'claude-haiku-5-5-20260401');
  assert.deepEqual(seen, ['claude-haiku-5-5-20260401']);

  // Preserve assistant model even when result.modelUsage lists another model first
  const p1b = createStreamParser('claude', () => {}, () => {});
  p1b.handleLine(JSON.stringify({ type: 'assistant', message: { model: 'claude-opus-5-6' } }));
  p1b.handleLine(JSON.stringify({ type: 'result', is_error: false, result: 'Done.', modelUsage: { 'claude-haiku-5-5': {}, 'claude-opus-5-6': {} } }));
  assert.equal(p1b.getModel(), 'claude-opus-5-6');

  // Ambiguous multi-key modelUsage with no assistant model stays unsigned
  const p1c = createStreamParser('claude', () => {}, () => {});
  p1c.handleLine(JSON.stringify({ type: 'result', is_error: false, result: 'Done.', modelUsage: { 'claude-haiku-5-5': {}, 'claude-opus-5-6': {} } }));
  assert.equal(p1c.getModel(), null);

  const p2 = createStreamParser('codex', () => {}, () => {});
  p2.handleLine(JSON.stringify({ type: 'turn.started', model: 'gpt-6.3-astra' }));
  p2.handleLine(JSON.stringify({ type: 'item.completed', item: { id: '1', type: 'agent_message', text: 'Done.' } }));
  assert.equal(p2.getModel(), 'gpt-6.3-astra');

  const p3 = createStreamParser('antigravity', () => {}, () => {});
  p3.handleLine(JSON.stringify({ event: 'result', result: { status: 'SUCCESS', response: 'Ok.' } }));
  assert.equal(p3.getModel(), null, 'never guesses when CLI reports no model');

  // Codex error after partial text marks end as failed, and empty turn.failed does not overwrite the better reason
  const errs = [];
  let keptErr = '';
  const p2Err = createStreamParser('codex', () => {}, (msg, specific = true) => {
    errs.push([msg, specific]);
    if (!keptErr || (specific && !/^reconnecting/i.test(msg))) keptErr = msg;
  });
  p2Err.handleLine(JSON.stringify({ type: 'item.delta', delta: 'Half an answer' }));
  p2Err.handleLine(JSON.stringify({ type: 'error', message: 'Hit your usage limit.' }));
  p2Err.handleLine(JSON.stringify({ type: 'turn.failed' }));
  assert.equal(p2Err.end(), 'failed');
  assert.equal(keptErr, 'Hit your usage limit.', 'empty turn.failed must not overwrite earlier specific error');

  // Antigravity error event after partial text marks end as failed
  const p3Err = createStreamParser('antigravity', () => {}, () => {});
  p3Err.handleLine(JSON.stringify({ event: 'step_update', step_update: { step_type: 'agent_response', text_delta: 'Half' } }));
  p3Err.handleLine(JSON.stringify({ event: 'error', message: 'Stream dropped' }));
  assert.equal(p3Err.end(), 'failed');
});

await runner.check('classifyCliError classifies unavailable model refusals separately from sign-out/quota', () => {
  const e1 = classifyCliError('claude', { code: 1, cliError: 'model_not_found: opus is not available on your plan', model: 'opus' });
  assert.equal(e1.code, 'model_unavailable');
  assert.match(e1.message, /Opus is not available with your Claude Code plan/);

  const e2 = classifyCliError('codex', { code: 1, stderr: 'Error: Invalid model "gpt-99"', model: 'gpt-99' });
  assert.equal(e2.code, 'model_unavailable');

  const e3 = classifyCliError('claude', { code: 1, stderr: 'Not logged in. Please sign in.' });
  assert.equal(e3.code, 'signed_out');
});

await runner.check('runConversationTurn passes model to runner, persists reported model only, and records model_unavailable', async () => {
  const tmpArch = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-model-turn-'));
  try {
    const calls = [];
    setConversationRunner(async ({ agent, model, onDelta, onModel }) => {
      calls.push({ agent, model });
      if (model === 'unavailable-model') {
        const err = new Error('model_not_found: model is not available on your plan');
        throw err;
      }
      if (model === 'haiku') onModel('claude-haiku-5-5-20260401');
      onDelta('Here is the answer.');
    });

    const r1 = await runConversationTurn(tmpArch, { agent: 'claude', model: 'haiku', prompt: 'Who speaks here?', place: 'reader', useMcp: false });
    assert.equal(calls[0].model, 'haiku');
    assert.equal(r1.turn.model, 'claude-haiku-5-5-20260401');
    const saved1 = await getConversation(tmpArch, r1.thread.id);
    assert.equal(saved1.turns.find((t) => t.id === r1.turn.id).model, 'claude-haiku-5-5-20260401');

    // When runner reports no model, turn.model must stay undefined (never guessed from requested model!)
    const r2 = await runConversationTurn(tmpArch, { agent: 'claude', model: 'sonnet', prompt: 'What next?', place: 'reader', useMcp: false });
    assert.equal(calls[1].model, 'sonnet');
    assert.equal(r2.turn.model, undefined);

    // Unavailable model persists errorCode: 'model_unavailable'
    let caught = null;
    try {
      await runConversationTurn(tmpArch, { agent: 'claude', model: 'unavailable-model', prompt: 'Try unavailable', place: 'reader', useMcp: false });
    } catch (e) {
      caught = e;
    }
    assert.ok(caught);
    assert.equal(caught.errorCode, 'model_unavailable');
    assert.equal(caught.turn.errorCode, 'model_unavailable');
  } finally {
    resetConversationRunner();
    await fs.rm(tmpArch, { recursive: true, force: true });
  }
});

process.exit(runner.finish() ? 1 : 0);
