import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const VALID_AGENTS = ['claude', 'codex', 'antigravity'];

export const ALEXANDRIA_MCP_TOOL_NAMES = [
  'search_archive',
  'read_passage',
  'list_notes',
  'propose_note',
  'list_own_memory',
  'add_own_memory',
  'revise_own_memory',
];

export const ALEXANDRIA_MCP_CLAUDE_ALLOWED_TOOLS = ALEXANDRIA_MCP_TOOL_NAMES.map(
  (name) => `mcp__alexandria__${name}`
);

export function getMcpServerEntrypoint() {
  return path.resolve(HERE, 'server.mjs');
}

/** Whether the guard, started as Antigravity starts it, refuses a file it has to refuse. */
function guardRefuses(command, cwd, file) {
  return new Promise((done) => {
    const child = spawn(command, { cwd, shell: true, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
    let said = '';
    const late = setTimeout(() => child.kill(), 30_000);
    const end = (yes) => { clearTimeout(late); done(yes); };
    child.on('error', () => end(false));
    child.on('close', () => {
      try { end(JSON.parse(said).decision === 'deny'); } catch { end(false); }
    });
    child.stdout.on('data', (c) => { said += c; });
    child.stdin.on('error', () => {});
    child.stdin.end(JSON.stringify({ toolCall: { name: 'view_file', args: { AbsolutePath: file } } }));
  });
}

function quoteShellArg(arg, platform = process.platform) {
  const s = String(arg);
  if (/^[a-zA-Z0-9_./:@\\-]+$/.test(s)) return s;
  if (platform === 'win32') {
    return `"${s.replace(/"/g, '\\"')}"`;
  }
  return `'${s.replace(/'/g, "'\\''")}'`;
}

function normalizeAgent(raw) {
  if (typeof raw !== 'string') return 'claude';
  const s = raw.trim().toLowerCase();
  if (s === 'claude-code') return 'claude';
  return VALID_AGENTS.includes(s) ? s : 'claude';
}

function needsElectronNodeEnv(nodeBin) {
  if (!process.versions || !process.versions.electron) return false;
  if (!nodeBin || !process.execPath) return false;
  const a = path.resolve(String(nodeBin));
  const b = path.resolve(String(process.execPath));
  return process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b;
}

/**
 * Build one copyable command per coding agent CLI (Claude Code, Codex, Antigravity)
 * so the person can register the Alexandria MCP server outside the app in one paste.
 */
export function buildMcpCommands(archiveDir, { platform = process.platform, nodeBin = undefined, serverName = 'alexandria' } = {}) {
  const resolvedArchive = path.resolve(archiveDir);
  const entrypoint = getMcpServerEntrypoint();
  const packagedAsar = Boolean(process.versions?.electron && entrypoint.includes('.asar'));
  const effectiveNodeBin = nodeBin !== undefined ? nodeBin : (packagedAsar ? process.execPath : 'node');
  const electronNode = needsElectronNodeEnv(effectiveNodeBin);
  const safeName = /^[a-z0-9_-]+$/i.test(serverName) ? serverName : 'alexandria';

  const makeEntry = (agent, cliPrefix) => {
    const args = [entrypoint, '--archive', resolvedArchive, '--agent', agent];
    const envFlags = electronNode ? ['--env', 'ELECTRON_RUN_AS_NODE=1'] : [];
    const cmdTokens = [
      ...cliPrefix,
      safeName,
      ...envFlags,
      '--',
      quoteShellArg(effectiveNodeBin, platform),
      ...args.map((a) => quoteShellArg(a, platform)),
    ];
    const stdio = {
      command: effectiveNodeBin,
      args,
    };
    if (electronNode) {
      stdio.env = { ELECTRON_RUN_AS_NODE: '1' };
    }
    return {
      agent,
      serverName: safeName,
      command: cmdTokens.join(' '),
      stdio,
    };
  };

  return {
    archiveDir: resolvedArchive,
    entrypoint,
    claude: makeEntry('claude', ['claude', 'mcp', 'add']),
    codex: makeEntry('codex', ['codex', 'mcp', 'add']),
    antigravity: makeEntry('antigravity', ['agy', 'mcp', 'add']),
  };
}

/**
 * Build per-invocation CLI flags that attach Alexandria's MCP server to a spawned agent
 * process (read-only towards the person's archive files).
 */
export function buildInvocationMcpConfig(rawAgent, archiveDir, { nodeBin = process.execPath } = {}) {
  const agent = normalizeAgent(rawAgent);
  const resolvedArchive = path.resolve(archiveDir);
  const entrypoint = getMcpServerEntrypoint();
  const serverArgs = [entrypoint, '--archive', resolvedArchive, '--agent', agent];

  if (agent === 'claude') {
    const configJson = JSON.stringify({
      mcpServers: {
        alexandria: {
          command: nodeBin,
          args: serverArgs,
          env: { ELECTRON_RUN_AS_NODE: '1' },
        },
      },
    });
    return {
      args: [
        '--strict-mcp-config',
        '--mcp-config', configJson,
        '--allowedTools', ALEXANDRIA_MCP_CLAUDE_ALLOWED_TOOLS.join(','),
      ],
      serverArgs,
      inlineSupported: true,
    };
  }

  if (agent === 'codex') {
    const tomlStr = (s) => JSON.stringify(String(s));
    const tomlArgs = `[${serverArgs.map(tomlStr).join(',')}]`;
    return {
      args: [
        '-c', `mcp_servers.alexandria.command=${tomlStr(nodeBin)}`,
        '-c', `mcp_servers.alexandria.args=${tomlArgs}`,
        '-c', 'mcp_servers.alexandria.env.ELECTRON_RUN_AS_NODE="1"',
        '-c', 'mcp_servers.alexandria.default_tools_approval_mode="approve"',
      ],
      serverArgs,
      inlineSupported: true,
    };
  }

  if (agent === 'antigravity') {
    // Antigravity does not accept an inline per-invocation MCP server flag via --settings;
    // users register Alexandria once via `agy mcp add` (returned by GET /api/mcp/commands).
    return {
      args: [],
      serverArgs,
      inlineSupported: false,
    };
  }

  return { args: [], serverArgs, inlineSupported: false };
}

/**
 * Prepare a per-invocation MCP server configuration whose CLI arguments contain NO archive path.
 * Writes a single-use random token file in os.tmpdir() (consumed by mcp/server.mjs on startup)
 * and, for Claude Code, a temporary --mcp-config JSON file; for Antigravity, writes a per-call
 * --settings permission file (denying local file/command/URL tools and allowing only Alexandria's
 * read-only MCP server) plus a temporary workspace plugin + PreToolUse guard inside `workDir`.
 * Always call `cleanup()` in finally.
 * mayRead: the one file inside `workDir` Antigravity may open, a picture it is asked to look at.
 */
export async function prepareIsolatedMcpInvocation(
  rawAgent,
  archiveDir,
  { nodeBin = process.execPath, workDir = null, useMcp = true, mayRead = null } = {}
) {
  const agent = normalizeAgent(rawAgent);
  const resolvedArchive = typeof archiveDir === 'string' && archiveDir.trim()
    ? path.resolve(archiveDir)
    : null;
  const entrypoint = getMcpServerEntrypoint();

  if (agent === 'antigravity') {
    const token = crypto.randomBytes(16).toString('hex');
    const settingsPath = path.join(os.tmpdir(), `alex-agy-settings-${token}.json`);
    const tempPaths = [settingsPath];
    const attachMcp = Boolean(useMcp && resolvedArchive && workDir);
    let tokenPath = null;

    const cleanup = async () => {
      await Promise.all(tempPaths.map((p) => fs.rm(p, { force: true }).catch(() => {})));
    };

    try {
      const permissions = attachMcp
        ? {
            allow: ['mcp(alexandria_archive/*)'],
            deny: [
              'command(*)',
              'read_file(*)',
              'write_file(*)',
              'read_url(*)',
              'execute_url(*)',
            ],
          }
        : {
            allow: [],
            deny: [
              'command(*)',
              'read_file(*)',
              'write_file(*)',
              'read_url(*)',
              'execute_url(*)',
              'mcp(*)',
            ],
          };

      const one = mayRead && workDir && path.dirname(path.resolve(mayRead)) === path.resolve(workDir) ? path.resolve(mayRead) : null;
      if (one) {
        // A denial of every file would win over the one that is allowed; the guard below refuses all the others.
        permissions.deny = permissions.deny.filter((rule) => rule !== 'read_file(*)');
        permissions.allow.push(`read_file(${one})`);
      }

      await fs.writeFile(
        settingsPath,
        JSON.stringify({ permissions }),
        { encoding: 'utf8', mode: 0o600 }
      );

      let serverArgs = [];
      if (workDir) {
        const agentsDir = path.join(workDir, '.agents');
        await fs.mkdir(agentsDir, { recursive: true });

        // Defense-in-depth PreToolUse hook inside the temporary empty workspace:
        // blocks every built-in tool (subagents, workflows, browser, web, file, shell)
        // and allows only Alexandria's own MCP server when MCP is enabled.
        const guardScriptPath = path.join(agentsDir, 'alexandria-guard.mjs');
        const guardScript = [
          'import path from "node:path";',
          `const one = ${JSON.stringify(one)};`,
          'const same = (a, b) => process.platform === "win32" ? a.toLowerCase() === b.toLowerCase() : a === b;',
          'let data = "";',
          'process.stdin.setEncoding("utf8");',
          'process.stdin.on("data", (c) => { data += c; });',
          'process.stdin.on("end", () => {',
          '  try {',
          '    const payload = JSON.parse(data || "{}");',
          '    const name = String(payload?.toolCall?.name || "").toLowerCase();',
          '    const args = payload?.toolCall?.args || {};',
          '    const srv = String(args.ServerName || args.serverName || args.server_name || "");',
          `    const allowMcp = ${attachMcp ? 'true' : 'false'};`,
          '    if (name === "finish") {',
          '      process.stdout.write(JSON.stringify({ decision: "allow" }));',
          '      return;',
          '    }',
          '    if (one && (name === "read_file" || name === "view_file")) {',
          '      // whatever else it is given may name a file too, by a name we have not heard of',
          '      const harmless = (k, v) => v === null || typeof v === "boolean" || typeof v === "number" || /^(toolSummary|toolAction|explanation|description|reason)$/i.test(k);',
          '      const words = (v) => typeof v === "string" ? [v] : v && typeof v === "object" ? Object.values(v).flatMap(words) : [];',
          '      const looks = (k, v) => /^ImageOptions$/i.test(k) && typeof v === "object" && words(v).every((w) => /^[\\w -]*$/.test(w));', // how finely it looks at the picture
          '      const paths = Object.entries(args).filter(([k, v]) => !harmless(k, v) && !looks(k, v)).map(([, v]) => v);',
          '      if (paths.length && paths.every((p) => typeof p === "string" && same(path.resolve(path.dirname(one), p), one))) {',
          '        process.stdout.write(JSON.stringify({ decision: "allow" }));',
          '        return;',
          '      }',
          '    }',
          '    if (allowMcp && (name === "call_mcp_tool" || name === "mcp_tool") && srv === "alexandria_archive") {',
          '      process.stdout.write(JSON.stringify({ decision: "allow" }));',
          '      return;',
          '    }',
          '  } catch {}',
          '  process.stdout.write(JSON.stringify({ decision: "deny", reason: "Only Alexandria archive tools are allowed." }));',
          '});',
        ].join('\n');
        await fs.writeFile(guardScriptPath, guardScript, { encoding: 'utf8', mode: 0o600 });

        // Launch the guard with ELECTRON_RUN_AS_NODE=1 so it runs cleanly as Node even
        // when Alexandria is hosted inside Electron (desktop/main.mjs or packaged app).
        let hookCommand;
        if (process.platform === 'win32') {
          const guardCmdPath = path.join(agentsDir, 'alexandria-guard.cmd');
          const safeBin = String(nodeBin).replace(/"/g, '').replace(/%/g, '%%');
          await fs.writeFile(
            guardCmdPath,
            `@echo off\r\nchcp 65001 >nul\r\nset ELECTRON_RUN_AS_NODE=1\r\n"${safeBin}" "%~dp0alexandria-guard.mjs"\r\n`,
            { encoding: 'utf8' }
          );
          hookCommand = '.\\alexandria-guard.cmd';
        } else {
          hookCommand = `ELECTRON_RUN_AS_NODE=1 ${quoteShellArg(nodeBin, 'linux')} ./alexandria-guard.mjs`;
        }

        await fs.writeFile(
          path.join(agentsDir, 'hooks.json'),
          JSON.stringify({
            'alexandria-guard': {
              PreToolUse: [
                {
                  matcher: '*',
                  hooks: [
                    {
                      type: 'command',
                      command: hookCommand,
                      timeout: one ? 60 : 10, // late counts as allowed
                    },
                  ],
                },
              ],
            },
          }),
          { encoding: 'utf8', mode: 0o600 }
        );
        // Antigravity takes a guard that cannot run for a yes, and with a picture to look at nothing else keeps it from
        // other files. So the guard is tried first, and without it nothing is asked.
        if (one && !(await guardRefuses(hookCommand, agentsDir, settingsPath))) {
          throw new Error('Antigravity was not asked: what keeps it from opening other files than the picture does not run here.');
        }

        if (attachMcp) {
          tokenPath = path.join(os.tmpdir(), `alex-mcp-tok-${token}.json`);
          tempPaths.push(tokenPath);
          await fs.writeFile(
            tokenPath,
            JSON.stringify({ archiveDir: resolvedArchive, agent }),
            { encoding: 'utf8', mode: 0o600 }
          );
          serverArgs = [entrypoint, '--token', token];

          const pluginDir = path.join(agentsDir, 'plugins', 'alexandria');
          await fs.mkdir(pluginDir, { recursive: true });
          await fs.writeFile(
            path.join(pluginDir, 'plugin.json'),
            JSON.stringify({ name: 'alexandria' }),
            { encoding: 'utf8', mode: 0o600 }
          );
          await fs.writeFile(
            path.join(pluginDir, 'mcp_config.json'),
            JSON.stringify({
              mcpServers: {
                archive: {
                  command: nodeBin,
                  args: serverArgs,
                  env: { ELECTRON_RUN_AS_NODE: '1' },
                },
              },
            }),
            { encoding: 'utf8', mode: 0o600 }
          );
        }
      }

      return {
        args: ['--settings', settingsPath],
        serverArgs,
        inlineSupported: attachMcp,
        settingsPath,
        ...(tokenPath ? { tokenPath } : {}),
        cleanup,
      };
    } catch (err) {
      await cleanup();
      throw err;
    }
  }

  if (!useMcp || !resolvedArchive) {
    return { args: [], serverArgs: [], inlineSupported: false, cleanup: async () => {} };
  }

  const token = crypto.randomBytes(16).toString('hex');
  const tokenPath = path.join(os.tmpdir(), `alex-mcp-tok-${token}.json`);
  const tempPaths = [tokenPath];
  await fs.writeFile(
    tokenPath,
    JSON.stringify({ archiveDir: resolvedArchive, agent }),
    { encoding: 'utf8', mode: 0o600 }
  );

  const serverArgs = [entrypoint, '--token', token];
  const cleanup = async () => {
    await Promise.all(tempPaths.map((p) => fs.rm(p, { force: true }).catch(() => {})));
  };

  if (agent === 'claude') {
    const cfgPath = path.join(os.tmpdir(), `alex-mcp-cfg-${token}.json`);
    tempPaths.push(cfgPath);
    try {
      await fs.writeFile(
        cfgPath,
        JSON.stringify({
          mcpServers: {
            alexandria: {
              command: nodeBin,
              args: serverArgs,
              env: { ELECTRON_RUN_AS_NODE: '1' },
            },
          },
        }),
        { encoding: 'utf8', mode: 0o600 }
      );
    } catch (err) {
      await cleanup();
      throw err;
    }
    return {
      args: [
        '--strict-mcp-config',
        '--mcp-config', cfgPath,
        '--allowedTools', ALEXANDRIA_MCP_CLAUDE_ALLOWED_TOOLS.join(','),
      ],
      serverArgs,
      inlineSupported: true,
      tokenPath,
      cfgPath,
      cleanup,
    };
  }

  if (agent === 'codex') {
    const tomlStr = (s) => JSON.stringify(String(s));
    const tomlArgs = `[${serverArgs.map(tomlStr).join(',')}]`;
    return {
      args: [
        '-c', `mcp_servers.alexandria.command=${tomlStr(nodeBin)}`,
        '-c', `mcp_servers.alexandria.args=${tomlArgs}`,
        '-c', 'mcp_servers.alexandria.env.ELECTRON_RUN_AS_NODE="1"',
        '-c', 'mcp_servers.alexandria.default_tools_approval_mode="approve"',
      ],
      serverArgs,
      inlineSupported: true,
      tokenPath,
      cleanup,
    };
  }

  await cleanup();
  return { args: [], serverArgs: [], inlineSupported: false, cleanup: async () => {} };
}
