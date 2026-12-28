// Stand-ins for the three agent programs, in a home folder of their own: Claude Code, Codex and Antigravity as far as
// this app knows them (`--version`, `mcp add`, `mcp remove`, `mcp get`, and `mcp list` for Antigravity, which has no get), and `ask`, which does what they do when their
// agent uses the archive: it starts the program that was entered, in the folder it runs in, and speaks MCP with it.
// No real program is started and no real settings are read or written.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';

const PROGRAMS = { claude: 'claude', codex: 'codex', antigravity: 'agy' };

/**
 * Puts the three programs into `home` and answers the environment in which only they are found.
 * `only`: the agents that are installed.
 */
export function installAgentPrograms(home, { only = Object.keys(PROGRAMS) } = {}) {
  const bin = path.join(home, 'programs');
  const files = path.join(home, 'files');
  for (const dir of [bin, files]) fs.mkdirSync(dir, { recursive: true });
  for (const id of only) {
    const file = path.join(bin, PROGRAMS[id]);
    fs.writeFileSync(`${file}.mjs`, `import { run } from ${JSON.stringify(import.meta.url)};\nrun(${JSON.stringify(id)}, process.argv.slice(2), ${JSON.stringify(home)});\n`);
    // As npm writes them: the app reads the script's name from there.
    if (process.platform === 'win32') fs.writeFileSync(`${file}.cmd`, `@ECHO off\r\nSET dp0=%~dp0\r\n"${process.execPath}" "%dp0%\\${PROGRAMS[id]}.mjs" %*\r\n`);
    else fs.writeFileSync(file, `#!/bin/sh\nexec '${process.execPath}' '${file}.mjs' "$@"\n`, { mode: 0o755 });
  }
  const system = process.platform === 'win32'
    ? [path.join(process.env.SystemRoot || 'C:\\Windows', 'System32'), process.env.SystemRoot || 'C:\\Windows']
    : ['/usr/bin', '/bin'];
  const env = { ...process.env };
  for (const key of Object.keys(env)) if (/^(path|home|userprofile|homepath|homedrive|localappdata|appdata|codex_home|claude_config_dir|xdg_.*)$/i.test(key)) delete env[key];
  return {
    ...env,
    PATH: [bin, ...system].join(path.delimiter),
    HOME: home,
    USERPROFILE: home,
    LOCALAPPDATA: files,
    APPDATA: files,
    ALEXANDRIA_MCP_LAUNCHER_DIR: path.join(files, 'alexandria-bin'),
  };
}

const settingsOf = (home, id) => path.join(home, `${id}.json`);
const read = (home, id) => { try { return JSON.parse(fs.readFileSync(settingsOf(home, id), 'utf8')); } catch { return { user: {}, folders: {} }; } };

/** What an agent's program has written down: `{ user: { name: [command] }, folders: { folder: { name: [command] } } }`. */
export const entriesOf = (home, id) => read(home, id);

const same = (p) => (process.platform === 'win32' ? path.resolve(p).toLowerCase() : path.resolve(p));
/** The entry an agent finds in `cwd`. Claude Code keeps one for each folder beside those for all. */
export const entryIn = (home, id, cwd, name) => nearest(home, id, cwd, name)?.command || null;
function nearest(home, id, cwd, name = 'alexandria') {
  const all = read(home, id);
  for (let at = path.resolve(cwd); ; at = path.dirname(at)) {
    const own = Object.entries(all.folders).find(([folder]) => same(folder) === same(at))?.[1][name];
    if (own) return { command: own, scope: 'Local config (private to you in this project)' };
    if (path.dirname(at) === at) return all.user[name] ? { command: all.user[name], scope: 'User config (available in all your projects)' } : null;
  }
}

/** Starts what the agent has entered, as the agent does, and answers a client: `call(tool, args)`, `request(method, params)`, `close()`. */
export function openArchive(home, id, cwd, env = process.env) {
  const command = entryIn(home, id, cwd);
  if (!command) return null;
  return clientOf(command, { cwd, env });
}

export function clientOf([file, ...args], { cwd, env = process.env } = {}) {
  const cmd = process.platform === 'win32' && /\.(cmd|bat)$/i.test(file);
  const quote = (s) => `"${String(s).replace(/"/g, '""')}"`;
  const child = cmd
    ? spawn('cmd.exe', ['/d', '/s', '/c', `"${[file, ...args].map(quote).join(' ')}"`], { cwd, env, windowsHide: true, windowsVerbatimArguments: true, stdio: ['pipe', 'pipe', 'pipe'] })
    : spawn(file, args, { cwd, env, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
  const waiting = new Map();
  let next = 1, errors = '', gone = false;
  child.stderr.on('data', (d) => { errors += d; });
  child.stdin.on('error', () => {});
  const ended = new Promise((done) => child.once('close', () => { gone = true; for (const w of waiting.values()) w.no(new Error(`It ended: ${errors.trim()}`)); waiting.clear(); done(); }));
  readline.createInterface({ input: child.stdout }).on('line', (line) => {
    let said; try { said = JSON.parse(line); } catch { return; }
    waiting.get(said.id)?.yes(said); waiting.delete(said.id);
  });
  const request = (method, params) => new Promise((yes, no) => {
    if (gone) { no(new Error(`It has ended: ${errors.trim()}`)); return; }
    const n = next++; waiting.set(n, { yes, no });
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: n, method, params })}\n`);
  });
  return {
    child,
    request,
    send: (text) => child.stdin.write(`${text}\n`),
    async start() {
      const { result } = await request('initialize', { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'stand-in', version: '1' } });
      child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`);
      return { ...result, tools: (await request('tools/list', {})).result.tools };
    },
    async call(name, args = {}) {
      const { result, error } = await request('tools/call', { name, arguments: args });
      if (error) throw new Error(error.message);
      return { text: result.content.map((c) => c.text).join('\n'), refused: Boolean(result.isError) };
    },
    async close() { child.stdin.end(); const late = setTimeout(() => child.kill(), 3000); await ended; clearTimeout(late); },
  };
}

/** The program itself. A file `<id>.says.json` in its home makes it refuse: `{ "add": "words", "remove": "words" }`. */
export function run(id, args, home) {
  const say = (text, code = 0) => { (code ? process.stderr : process.stdout).write(`${text}\n`); process.exitCode = code; };
  if (args[0] === '--version') return say(id === 'claude' ? '2.1.4 (Claude Code)' : id === 'codex' ? 'codex-cli 0.180.0' : '1.4.2');
  if ((id === 'claude' && args[0] === 'auth' && args[1] === 'status') ||
      (id === 'codex' && args[0] === 'login' && args[1] === 'status') ||
      (id === 'antigravity' && args[0] === 'login' && args.includes('--status'))) {
    return say(id === 'claude' ? '{"loggedIn":true}' : 'Logged in');
  }
  if ((id === 'codex' && args[0] === 'exec' && args.includes('--help')) ||
      (id === 'antigravity' && (args[0] === 'models' || args[0] === '--help'))) {
    return say('');
  }
  if (args[0] !== 'mcp') return say('This stand-in only knows mcp.', 2);
  const all = read(home, id), [, what, ...rest] = args;
  let no = {}; try { no = JSON.parse(fs.readFileSync(path.join(home, `${id}.says.json`), 'utf8')); } catch {}
  if (no[what]) return say(no[what], 1);
  const cut = rest.indexOf('--'), before = cut < 0 ? rest : rest.slice(0, cut), command = cut < 0 ? [] : rest.slice(cut + 1);
  // Claude Code alone knows scopes, and "local", this folder, is what it takes when none is said.
  const at = before.findIndex((x) => x === '-s' || x === '--scope');
  if (at >= 0 && id !== 'claude') return say(`error: unexpected argument '${before[at]}'`, 2);
  const scope = id !== 'claude' ? 'user' : at >= 0 ? before[at + 1] : 'local';
  const [name] = at >= 0 ? before.filter((_, i) => i !== at && i !== at + 1) : before;
  const shelf = scope === 'user' ? all.user : (all.folders[process.cwd()] ||= {});
  const keep = () => { for (const f of Object.keys(all.folders)) if (!Object.keys(all.folders[f]).length) delete all.folders[f]; fs.writeFileSync(settingsOf(home, id), JSON.stringify(all, null, 2)); };
  if (what === 'add') {
    if (!name || !command.length) return say('error: a name and a command are needed', 1);
    if (shelf[name] && id === 'claude') return say(`MCP server ${name} already exists in ${scope} config`, 1);
    shelf[name] = command; keep(); return say(`Added ${name}`);
  }
  if (what === 'remove') {
    if (!shelf[name]) return say(`No MCP server named "${name}" found`, 1);
    delete shelf[name]; keep(); return say(`Removed ${name}`);
  }
  if (what === 'list' && id === 'antigravity') return say(Object.keys(shelf).length ? ['NAME  TYPE  STATUS  COMMAND/URL', ...Object.entries(shelf).map(([n, c]) => `${n}  stdio  enabled  ${c.join(' ')}`)].join('\n') : 'No MCP servers configured.');
  if (what === 'get' && id !== 'antigravity') { const found = nearest(home, id, process.cwd(), name); return found ? say(`${name}:\n${id === 'claude' ? `  Scope: ${found.scope}\n` : ''}  Command: ${found.command.join(' ')}`) : say(`No MCP server found with name: ${name}`, 1); }
  return say(`error: unknown command ${what}`, 2);
}
