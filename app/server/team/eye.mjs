// What an agent is reading while it is at work. Its tools write down whatever they give out before they give it, and this
// looks at the end of that record as it grows. Nothing is asked of the agent, and nothing is kept.
import fs from 'node:fs/promises';
import { safeResolve } from '../fs-atomic.mjs';

const EVERY = 600, fileOf = (archiveDir) => safeResolve(archiveDir, 'privacy', 'outbound.jsonl');

/** tell(refs): what its tools gave it since the last time, of chapters and notes read whole. after: the id of what was sent to it. -> stop() */
export async function watchReading(archiveDir, { agent, after, tell }) {
  let from = (await fs.stat(fileOf(archiveDir)).catch(() => null))?.size || 0, mark = '', last = Number(after.slice(4)), busy = false;
  const look = async () => {
    if (busy) return; busy = true; let h = null;
    try {
      const st = await fs.stat(fileOf(archiveDir)), now = `${st.mtimeMs}/${st.size}`; if (now === mark) return;
      h = await fs.open(fileOf(archiveDir)); const start = st.size < from ? 0 : from, buf = Buffer.alloc(st.size - start); await h.read(buf, 0, buf.length, start); mark = now; from = st.size; const refs = [];
      for (const line of buf.toString('utf8').split('\n')) { let x; try { x = JSON.parse(line); } catch { continue; } const id = Number(String(x?.id).slice(4)); if (!(id > last)) continue; last = id; if (x.agent === agent && x.place === 'mcp' && x.purpose === 'mcp:read_passage') refs.push(...x.items.map((i) => i.ref).filter(Boolean)); }
      if (refs.length) tell(refs);
    } catch { /* it is looked at again */ } finally { await h?.close().catch(() => {}); busy = false; }
  };
  const timer = setInterval(look, EVERY); timer.unref?.(); return () => clearInterval(timer);
}
