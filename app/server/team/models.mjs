// Which models a program can be asked for, as the program itself names them: Claude Code in its help, Codex in the catalogue it
// brings along: both answer from what is installed here. Antigravity asks for its list where you are signed in, so it is asked
// only when you open the list; when it cannot say, you type the name.
import os from 'node:os';
import { getConversationRunner, isModel, resolveAgentBinary, runQuick } from '../agents/cli.mjs';

const ASK = {
  claude: { args: ['--help'], names: (said) => [...(/--model <model>([\s\S]*?)(?=\n\s*-)/.exec(said)?.[1] || '').matchAll(/'([^'\s]+)'/g)].map((m) => m[1]) },
  codex: { args: ['debug', 'models', '--bundled'], names: (said) => { const o = JSON.parse(said); return (Array.isArray(o?.models) ? o.models : []).filter((m) => m?.visibility === 'list').sort((a, b) => (a.priority ?? 999) - (b.priority ?? 999)).map((m) => m.slug); } },
  antigravity: { args: ['models'], names: (said) => said.split(/\r?\n/).map((l) => /^([\w.-]+)(?:\t| {2,})\S/.exec(l)?.[1]).filter(Boolean) },
};
export function namesIn(agent, said) { try { return [...new Set(ASK[agent].names(said))].filter(isModel).slice(0, 24); } catch { return []; } }

const HOUR = 3_600_000, known = new Map();        // agent -> { at, names }
/** The names, or none when the program is not there or says it in another way. A stand-in has no models. */
export async function modelsOf(agent) {
  if (!ASK[agent] || getConversationRunner()) return []; const was = known.get(agent); if (was && Date.now() - was.at < HOUR) return was.names;
  const bin = await resolveAgentBinary(agent), r = bin && await runQuick(bin.executable, [...bin.prefixArgs, ...ASK[agent].args], 15_000, { cwd: os.tmpdir(), most: 8_000_000 }), names = r?.code === 0 ? namesIn(agent, r.stdout) : [];
  if (names.length) known.set(agent, { at: Date.now(), names }); return names;
}
