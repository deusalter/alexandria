// A small novel with its notes in an archive of its own, and the app beside it, without a window: for the checks of what the
// server does with work asked of an agent. The agents are stand-ins; no program is called.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { equal } from './bare.mjs';
import { resetConversationRunner } from '../../server/agents/cli.mjs';
import { ensureArchiveLayout } from '../../server/archive.mjs';
import { startServer } from '../../server/index.mjs';

export const MS = 'ms-the-salt-assize'; const root = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-team-')), servers = []; let failed = 0;
export const check = async (name, fn) => { if (process.argv[2] && !name.includes(process.argv[2])) return; try { await fn(); console.log('PASS: ' + name); } catch (e) { failed++; console.log('FAIL: ' + name + ': ' + String(e.stack || e.message).replace(/\s+/g, ' ').slice(0, 600)); } };
export const ONE = 'Ines counted the baskets. Ines wrote the count down.\r\n\r\nNobody spoke of the assessor, and Ines did not ask.\r\n', TWO = 'The carts stood ready.\n\n“You are going,” said Tobit.\n\nInes could not have said why. <!-- why? ask me later -->\n\nThe horse ate a hat.\n', THREE = 'Tobit slept.\n';
export const PAGE = '---\nborn: Marrow Sound\n---\n\nKeeper of the tally.\n\n## Why she leaves\n\nI do not know yet.\n', LAW = 'A short measure is a hanging matter.\n';
export async function open({ texts = [ONE, TWO, THREE], notes = {} } = {}) {
  const dir = fs.mkdtempSync(path.join(root, 'a-')), at = path.join(dir, 'manuscripts', MS), inNotes = path.join(dir, 'memory', 'notes'); await ensureArchiveLayout(dir); fs.mkdirSync(at, { recursive: true });
  const chapters = texts.map((text, i) => { const file = `0${i + 1}-c${i + 1}.md`; fs.writeFileSync(path.join(at, file), text); return { id: `${MS}/0${i + 1}`, n: i + 1, title: `C${i + 1}`, file }; }); fs.writeFileSync(path.join(at, 'manuscript.json'), JSON.stringify({ id: MS, title: 'The Salt Assize', kind: 'novel', chapters }));
  for (const [p, t] of Object.entries({ 'The Salt Assize/People/Ines Quarrie.md': PAGE, 'The Salt Assize/World/The salt law.md': LAW, 'Diary/Today.md': 'Ines is a good name.\n', ...notes })) { fs.mkdirSync(path.dirname(path.join(inNotes, p)), { recursive: true }); fs.writeFileSync(path.join(inNotes, p), t); }
  const a = { dir, at }; a.start = async () => { a.srv = await startServer({ archiveDir: dir, port: 0 }); servers.push(a.srv); }; await a.start();
  a.call = async (method, url, body) => { const r = await fetch(`http://${a.srv.host}:${a.srv.port}/api/manuscripts/${MS}${url}`, { method, headers: { 'content-type': 'application/json', 'X-Alexandria-Token': a.srv.token }, ...(body !== undefined && { body: JSON.stringify(body) }) }); const got = await r.json(); return { status: r.status, ...(Array.isArray(got) ? { list: got } : got) }; };
  a.chapter = (n) => fs.readFileSync(path.join(at, `0${n}-c${n}.md`), 'utf8'); a.note = (p) => { try { return fs.readFileSync(path.join(inNotes, p), 'utf8'); } catch { return null; } }; a.all = () => JSON.stringify([1, 2, 3].slice(0, texts.length).map(a.chapter).concat(['The Salt Assize/People/Ines Quarrie.md', 'The Salt Assize/World/The salt law.md', 'Diary/Today.md'].map(a.note)));
  a.until = async (id, state) => { const end = Date.now() + 40_000; for (;;) { const { asked } = await a.call('GET', '/asked/' + id); if (asked?.state === state) return asked; if (Date.now() > end) throw new Error(`${id} is ${asked?.state} (${asked?.problem || ''}), not ${state}`); await new Promise((r) => setTimeout(r, 20)); } };
  a.ask = async (body = {}, state = 'done') => { const r = await a.call('POST', '/asked', { agent: 'claude', ask: 'Make her reasons for leaving hold up.', about: { path: 'The Salt Assize/People/Ines Quarrie.md' }, ...body }); equal(r.status, 202, r.error); return state ? a.until(r.asked.id, state) : r.asked; };
  a.save = async (n, text) => { const d = await a.call('GET', '/draft'), r = await a.call('PUT', '/draft', { base: Object.fromEntries(Object.entries(d.texts).map(([k, v]) => [k, v.rev])), order: d.manuscript.chapters.map((c) => ({ n: c.n, title: c.title })), texts: { ['0' + n]: text } }); equal(r.status, 200, r.error); };
  return a;
}
export async function end() { resetConversationRunner(); for (const s of servers) await s.close().catch(() => {}); fs.rmSync(root, { recursive: true, force: true }); console.log(failed ? `\n${failed} failed` : '\nAll passed'); process.exit(failed ? 1 : 0); }
