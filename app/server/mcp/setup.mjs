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
