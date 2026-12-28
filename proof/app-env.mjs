import fs from 'node:fs';
import path from 'node:path';

/** The app's own surroundings: a made-up profile, and a PATH with no agent on it. */
export function appEnv(base) {
  const env = { ...process.env, ALEXANDRIA_HIDE_WINDOW: '1' };
  for (const k of Object.keys(env)) if (/^(ELECTRON_RUN_AS_NODE|ALEXANDRIA_(ARCHIVE|USER_DATA|SMOKE_TEST)|CODEX_HOME|CLAUDE.*|ANTHROPIC.*|OPENAI.*|GEMINI.*|T3.*)$/i.test(k)) delete env[k];
  const home = path.join(base, 'profile');
  for (const d of ['Documents', 'AppData/Roaming', 'AppData/Local']) fs.mkdirSync(path.join(home, d), { recursive: true });
  Object.assign(env, { USERPROFILE: home, HOME: home, APPDATA: path.join(home, 'AppData', 'Roaming'), LOCALAPPDATA: path.join(home, 'AppData', 'Local') });
  const key = Object.keys(env).find((k) => k.toLowerCase() === 'path');
  env[key] = env[key].split(';').filter((d) => d && !['claude', 'codex', 'gemini', 'agy', 'antigravity', 'opencode']
    .some((n) => ['', '.exe', '.cmd', '.bat', '.ps1'].some((x) => fs.existsSync(path.join(d, n + x))))).join(';');
  return env;
}
