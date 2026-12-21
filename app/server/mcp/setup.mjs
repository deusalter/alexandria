import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const VALID_AGENTS = ['claude', 'codex', 'antigravity'];

export function getMcpServerEntrypoint() {
  return path.resolve(HERE, 'server.mjs');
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

/**
 * Build one copyable command per coding agent CLI (Claude Code, Codex, Antigravity)
 * so the person can register the Alexandria MCP server outside the app in one paste.
 */
export function buildMcpCommands(archiveDir, { platform = process.platform, nodeBin = 'node', serverName = 'alexandria' } = {}) {
  const resolvedArchive = path.resolve(archiveDir);
  const entrypoint = getMcpServerEntrypoint();
  const safeName = /^[a-z0-9_-]+$/i.test(serverName) ? serverName : 'alexandria';

  const makeEntry = (agent, cliPrefix) => {
    const args = [entrypoint, '--archive', resolvedArchive, '--agent', agent];
    const cmdTokens = [
      ...cliPrefix,
      safeName,
      '--',
      quoteShellArg(nodeBin, platform),
      ...args.map((a) => quoteShellArg(a, platform)),
    ];
    return {
      agent,
      serverName: safeName,
      command: cmdTokens.join(' '),
      stdio: {
        command: nodeBin,
        args,
      },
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
        },
      },
    });
    return {
      args: ['--strict-mcp-config', '--mcp-config', configJson],
      serverArgs,
    };
  }

  if (agent === 'codex') {
    const tomlStr = (s) => JSON.stringify(String(s));
    const tomlArgs = `[${serverArgs.map(tomlStr).join(',')}]`;
    return {
      args: [
        '-c', `mcp_servers.alexandria.command=${tomlStr(nodeBin)}`,
        '-c', `mcp_servers.alexandria.args=${tomlArgs}`,
      ],
      serverArgs,
    };
  }

  if (agent === 'antigravity') {
    const settingsJson = JSON.stringify({
      mcpServers: {
        alexandria: {
          command: nodeBin,
          args: serverArgs,
        },
      },
    });
    return {
      args: ['--settings', settingsJson],
      serverArgs,
    };
  }

  return { args: [], serverArgs };
}
