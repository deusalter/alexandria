// The archive of few.mjs a week later: four discoveries, and four claims of two agents, one of them put right.
import fs from 'node:fs';
import path from 'node:path';
import few, { prepare as files } from './few.mjs';
import { addStarter } from '../../server/starters.mjs';
export async function prepare(dir) {
  await files(dir);
  for (const name of ['moby-dick', 'emerson-essays']) await addStarter(dir, name);
  const all = JSON.parse(fs.readFileSync(new URL('../fixtures/discoveries-starter.json', import.meta.url), 'utf8'));
  for (const id of ['d-001', 'd-004', 'd-009']) fs.writeFileSync(path.join(dir, `discoveries/${id}.json`), JSON.stringify(all.find(d => d.id === id), null, 2));
}
export default async o => {
  const send = async (url, body) => {
    const r = await fetch(o.base + url, { method: 'POST', headers: { ...o.headers, 'content-type': 'application/json' }, body: JSON.stringify(body) });
    if (!r.ok) throw new Error(`${url}: ${r.status} ${(await r.text()).slice(0, 120)}`);
    return r.json();
  };
  const { item } = await send('/api/agent-memory', { agent: 'codex', claim: 'You distrust a sentence that ends too well.', sure: 0.95, kind: 'understanding', evidence: [] });
  const no = await send('/api/agent-memory', { agent: 'codex', claim: 'You read letters before treatises.', sure: 0.7, kind: 'understanding', evidence: [] });
  await send(`/api/agent-memory/${no.item.id}/reply`, { status: 'contested', text: 'Only when the letters are short.' }).catch(e => console.log(e.message));
  await few({ ...o, place: o.place.startsWith('graph') ? o.place : 'x', shot() {} });
};
