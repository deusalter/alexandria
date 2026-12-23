// A probe, not for master: nine public scans from the Internet Archive, and the chapters the importer finds in them.
import fs from 'node:fs/promises'; import os from 'node:os'; import path from 'node:path';
import { importPdfBuffer } from '../server/import/pdf.mjs';
const IDS = ['prolegomenatostu00harrrich', 'elementaryformso00durkrich', 'historyofarabicl00huarrich', 'historyoftheorie00whitrich', 'whatisart00tolsuoft', 'portraitofalady01jameuoft', 're00naissancestudipaterich', 'shakespeareantra1905brad', 'varietiesofreli00jame'];
const got = Promise.all(IDS.map(async (id, i) => { await new Promise((r) => setTimeout(r, i * 400)); for (let n = 0; n < 3; n++) try { const r = await fetch(`https://archive.org/download/${id}/${id}.pdf`, { signal: AbortSignal.timeout(240000) }); if (r.ok) return Buffer.from(await r.arrayBuffer()); } catch {} return null; }));
const files = await got;
for (const [i, id] of IDS.entries()) {
  if (!files[i]) { console.log('=== ' + id + ' could not be fetched'); continue; } const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'nine-')), t = Date.now();
  try { const { work } = await importPdfBuffer(dir, files[i], id + '.pdf'), text = path.join(dir, 'books', work.id, 'text'), xs = []; for (const f of await fs.readdir(text)) if (f.endsWith('.json')) xs.push(JSON.parse(await fs.readFile(path.join(text, f), 'utf8')));
    xs.sort((a, b) => (a.order ?? 0) - (b.order ?? 0) || String(a.id).localeCompare(String(b.id), 'en', { numeric: true }));
    console.log(`=== ${id} ${xs.length} parts ${((Date.now() - t) / 1000).toFixed(0)}s`); console.log(xs.map((x) => `${'  '.repeat(Math.max(0, (x.depth || x.tocPath?.length || 1) - 1))}${[x.label, x.title].filter(Boolean).join(' / ')} [${x.blocks.length}]`).join('\n'));
  } catch (e) { console.log('=== ' + id + ' failed: ' + e.message); } files[i] = null; await fs.rm(dir, { recursive: true, force: true });
}
process.exitCode = 1;
