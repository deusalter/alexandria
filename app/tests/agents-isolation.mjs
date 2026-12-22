import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';
import { ensureArchiveLayout } from '../server/archive.mjs';
import {
  buildAgentInvocation,
  sanitizeChildEnv,
  streamAgentReply,
  CODEX_DISABLED_FEATURES,
} from '../server/agents/cli.mjs';
import {
  getMcpServerEntrypoint,
  prepareIsolatedMcpInvocation,
} from '../server/mcp/index.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const APP_DIR = path.resolve(HERE, '..');

let failed = 0;

async function check(name, fn) {
  try {
    await fn();
    console.log(`PASS: ${name}`);
  } catch (err) {
    failed += 1;
    const msg = err && err.message ? err.message.replace(/\s+/g, ' ').trim() : String(err);
    console.log(`FAIL: ${name} — ${msg}`);
  }
}

async function exists(p) {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

async function main() {
  const archiveDir = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-iso-archive-'));
  const fakeCliDir = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-fake-cli-'));

  try {
    await ensureArchiveLayout(archiveDir);
    await fs.mkdir(path.join(archiveDir, 'books', 'w-pub', 'text'), { recursive: true });
    await fs.writeFile(
      path.join(archiveDir, 'books', 'w-pub', 'meta.json'),
      JSON.stringify({ id: 'w-pub', title: 'Public Book', author: 'A. Writer', anchorTexts: ['t-pub-1'] }),
      'utf8'
    );
    await fs.writeFile(
      path.join(archiveDir, 'books', 'w-pub', 'text', '001.json'),
      JSON.stringify({
        id: 't-pub-1',
        title: 'Chapter 1',
        blocks: [{ id: 't-pub-1:1', n: 1, text: 'The tide turned softly beneath the pier.' }],
      }),
      'utf8'
    );

    await check('Single launcher: arrange.mjs and connections/judge.mjs no longer spawn agent CLIs directly', async () => {
      const arrangeSrc = await fs.readFile(path.join(APP_DIR, 'server', 'arrange.mjs'), 'utf8');
      const judgeSrc = await fs.readFile(path.join(APP_DIR, 'server', 'connections', 'judge.mjs'), 'utf8');
      assert.ok(!/\bspawn\s*\(/.test(arrangeSrc), 'arrange.mjs must delegate all spawning to agents/cli.mjs');
      assert.ok(!/\bspawn\s*\(/.test(judgeSrc), 'connections/judge.mjs must delegate all spawning to agents/cli.mjs');
      assert.ok(!arrangeSrc.includes('Read,Grep,Glob'), 'arrange.mjs must never grant Read,Grep,Glob to Claude Code');
      const cliSrc = await fs.readFile(path.join(APP_DIR, 'server', 'agents', 'cli.mjs'), 'utf8');
      assert.ok(!cliSrc.includes('Read,Grep,Glob'), 'agents/cli.mjs must never grant Read,Grep,Glob to Claude Code');
    });

    await check('Claude Code never receives built-in file tools (with or without MCP)', () => {
      const bin = { executable: 'fake-claude', prefixArgs: [] };
      for (const useMcp of [true, false]) {
        const inv = buildAgentInvocation('claude', bin, '/tmp/empty-dir', 'Hello', { useMcp, mcpArgs: [] });
        const toolsIdx = inv.args.indexOf('--tools');
        assert.ok(toolsIdx !== -1, 'Claude must always pass --tools');
        assert.equal(inv.args[toolsIdx + 1], '', `Claude --tools must always be empty string (useMcp=${useMcp})`);
        assert.ok(!inv.args.join(' ').includes('Read,Grep,Glob'));
      }
    });

    await check('Codex always disables shell, unified_exec, view_image, apps/plugins/hooks/browser/computer, user config, and subagents (while keeping MCP working)', () => {
      const bin = { executable: 'fake-codex', prefixArgs: [] };
      const inv = buildAgentInvocation('codex', bin, '/tmp/empty-dir', 'Hello', { useMcp: false, mcpArgs: [] });
      assert.ok(inv.args.includes('--ignore-user-config'));
      assert.ok(inv.args.includes('--ignore-rules'));
      assert.ok(inv.args.includes('--no-subagents'));
      assert.ok(!inv.args.includes('code_mode_host'), 'code_mode_host must stay enabled so Codex can invoke Alexandria MCP tools');
      for (const feat of CODEX_DISABLED_FEATURES) {
        let found = false;
        for (let i = 0; i < inv.args.length - 1; i++) {
          if (inv.args[i] === '--disable' && inv.args[i + 1] === feat) found = true;
        }
        assert.ok(found, `Codex invocation must disable feature "${feat}"`);
      }
      const cdIdx = inv.args.indexOf('-C');
      assert.equal(inv.args[cdIdx + 1], '/tmp/empty-dir');
    });

    await check('sanitizeChildEnv strips explicit archive env keys and any env var referencing archiveDir', () => {
      const fakeEnv = {
        PATH: process.env.PATH || '',
        SAFE_VAR: 'hello-world',
        ALEX_ARCHIVE: '/some/other/dir',
        ALEXANDRIA_ARCHIVE: '/some/other/dir',
        LEAKY_PATH: `${archiveDir}${path.sep}books`,
        LEAKY_FWD: `${archiveDir.replace(/\\/g, '/')}/notes`,
      };
      const cleaned = sanitizeChildEnv(fakeEnv, archiveDir);
      assert.equal(cleaned.SAFE_VAR, 'hello-world');
      assert.equal(cleaned.ALEX_ARCHIVE, undefined);
      assert.equal(cleaned.ALEXANDRIA_ARCHIVE, undefined);
      assert.equal(cleaned.LEAKY_PATH, undefined);
      assert.equal(cleaned.LEAKY_FWD, undefined);
    });

    await check('Real spawn isolation: every agent runs in a fresh empty temp folder removed after exit, with archiveDir nowhere in cwd, args, or env', async () => {
      // Fake CLI script that inspects its own cwd, dir entries, argv, env, and emits agent-appropriate stream-json.
      const fakeScript = path.join(fakeCliDir, 'probe-cli.mjs');
      await fs.writeFile(
        fakeScript,
        `
import fs from 'node:fs';
const agent = process.env.FAKE_AGENT_KIND;
const cwd = process.cwd();
const entries = fs.readdirSync(cwd);
const report = JSON.stringify({ cwd, entries, argv: process.argv.slice(2), envKeys: Object.keys(process.env), envDump: JSON.stringify(process.env) });
if (agent === 'claude') {
  console.log(JSON.stringify({ type: 'result', result: report }));
} else if (agent === 'codex') {
  console.log(JSON.stringify({ type: 'item.completed', item: { id: 'm1', type: 'agent_message', text: report } }));
} else {
  console.log(JSON.stringify({ event: 'result', result: { status: 'SUCCESS', response: report } }));
}
`,
        'utf8'
      );

      const resolvedArch = path.resolve(archiveDir);
      const archLower = resolvedArch.toLowerCase();
      const archFwdLower = resolvedArch.replace(/\\/g, '/').toLowerCase();

      const prevEnv = {
        ALEX_ARCHIVE: process.env.ALEX_ARCHIVE,
        TEST_LEAK_PATH: process.env.TEST_LEAK_PATH,
        FAKE_AGENT_KIND: process.env.FAKE_AGENT_KIND,
      };
      process.env.ALEX_ARCHIVE = resolvedArch;
      process.env.TEST_LEAK_PATH = path.join(resolvedArch, 'notes', 'secret.md');

      try {
        for (const agent of ['claude', 'codex', 'antigravity']) {
          process.env.FAKE_AGENT_KIND = agent;
          const out = await streamAgentReply({
            agent,
            prompt: 'Say hello.',
            archiveDir: resolvedArch,
            useMcp: true,
            bin: { executable: process.execPath, prefixArgs: [fakeScript] },
          });
          const info = JSON.parse(out);

          // 1. cwd must be an empty directory outside archiveDir.
          assert.deepEqual(info.entries, [], `${agent} must start in an empty directory`);
          assert.ok(
            !info.cwd.toLowerCase().startsWith(archLower),
            `${agent} cwd (${info.cwd}) must be outside archiveDir (${resolvedArch})`
          );
          // 2. Temp folder must be removed after streamAgentReply finishes.
          assert.equal(await exists(info.cwd), false, `${agent} temp folder must be removed after exit`);
          // 3. archiveDir must NOT appear in argv or env.
          const argvJoined = info.argv.join(' ').toLowerCase();
          assert.ok(
            !argvJoined.includes(archLower) && !argvJoined.includes(archFwdLower),
            `${agent} CLI arguments must never contain archiveDir`
          );
          const envLower = info.envDump.toLowerCase();
          assert.ok(
            !envLower.includes(archLower) && !envLower.includes(archFwdLower),
            `${agent} child environment must never contain archiveDir`
          );
          assert.ok(!info.envKeys.includes('ALEX_ARCHIVE'), `${agent} must strip ALEX_ARCHIVE`);
          assert.ok(!info.envKeys.includes('TEST_LEAK_PATH'), `${agent} must strip env vars containing archiveDir`);
        }
      } finally {
        for (const [k, v] of Object.entries(prevEnv)) {
          if (v === undefined) delete process.env[k];
          else process.env[k] = v;
        }
      }
    });

    await check('MCP token handoff: server.mjs consumes single-use --token, hides archiveDir from args, and refuses token reuse', async () => {
      const session = await prepareIsolatedMcpInvocation('claude', archiveDir);
      try {
        const joined = session.args.join(' ').toLowerCase();
        const archLower = path.resolve(archiveDir).toLowerCase();
        assert.ok(!joined.includes(archLower), 'MCP invocation args must not contain archiveDir');
        assert.equal(await exists(session.tokenPath), true);
        assert.equal(await exists(session.cfgPath), true);

        // Spawn mcp/server.mjs using session.serverArgs (--token <hex>) and run search_archive.
        const child = spawn(process.execPath, session.serverArgs, {
          shell: false,
          windowsHide: true,
          stdio: ['pipe', 'pipe', 'pipe'],
        });
        const rl = readline.createInterface({ input: child.stdout });
        const nextLine = () => new Promise((resolve) => rl.once('line', (l) => resolve(JSON.parse(l))));

        child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26' } }) + '\n');
        const initResp = await nextLine();
        assert.ok(initResp.result && initResp.result.serverInfo.name === 'alexandria');

        // Token file must have been consumed and unlinked on startup.
        assert.equal(await exists(session.tokenPath), false, 'Single-use token file must be deleted on MCP startup');

        child.stdin.write(JSON.stringify({
          jsonrpc: '2.0',
          id: 2,
          method: 'tools/call',
          params: { name: 'search_archive', arguments: { query: 'pier' } },
        }) + '\n');
        const searchResp = await nextLine();
        assert.ok(!searchResp.result.isError);
        assert.match(searchResp.result.content[0].text, /tide turned softly beneath the pier/);

        child.stdin.end();
        await new Promise((resolve) => child.once('close', resolve));

        // Reusing the consumed token must fail immediately.
        const reuseCode = await new Promise((resolve) => {
          const c2 = spawn(process.execPath, session.serverArgs, {
            shell: false,
            windowsHide: true,
            stdio: ['ignore', 'ignore', 'pipe'],
          });
          c2.once('close', resolve);
        });
        assert.notEqual(reuseCode, 0, 'Consumed MCP token must not be reusable');
      } finally {
        await session.cleanup();
      }
      assert.equal(await exists(session.cfgPath), false, 'cleanup() must delete temp --mcp-config file');

      // Missing value after --agent must fail to start.
      const badAgentCode = await new Promise((resolve) => {
        const c3 = spawn(process.execPath, [getMcpServerEntrypoint(), '--archive', archiveDir, '--agent'], {
          shell: false,
          windowsHide: true,
          stdio: ['ignore', 'ignore', 'pipe'],
        });
        c3.once('close', resolve);
      });
      assert.notEqual(badAgentCode, 0, '--agent without value must exit non-zero');
    });
  } finally {
    await fs.rm(archiveDir, { recursive: true, force: true }).catch(() => {});
    await fs.rm(fakeCliDir, { recursive: true, force: true }).catch(() => {});
  }

  console.log(`failed: ${failed}`);
  process.exit(failed === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error(err);
  console.log(`failed: ${Math.max(1, failed)}`);
  process.exit(1);
});
