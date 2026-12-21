#!/usr/bin/env node
// Local gallery server.  npm start  ->  http://localhost:4173/design/
import { spawn } from 'node:child_process';
import { createStaticServer, listen, ROOT } from './static.mjs';
import { buildManifest, writeManifest } from './manifest.mjs';

// Rebuild design/manifest.json on startup (the server also regenerates it on every request for it).
try {
  const m = buildManifest(); writeManifest(m);
  console.log(`  manifest: ${m.directions.length} directions, ${m.graphs.length} graphs, ${m.studies.length} studies, ` +
    `${m.reviews.list.length} reviews, exhibition ${m.exhibition.exists ? 'present' : 'not yet'}`);
} catch (err) { console.error('  manifest build failed:', err.message); }

const args = process.argv.slice(2);
const portArg = args.indexOf('--port');
const want = portArg >= 0 ? parseInt(args[portArg + 1], 10) : 4173;

let port;
const server = createStaticServer(ROOT);
try { port = await listen(server, want); }
catch { port = await listen(createStaticServer(ROOT), 0); }

const url = `http://localhost:${port}/design/`;
console.log(`\n  Alexandria design exploration\n  ${url}\n\n  Ctrl+C to stop.\n`);

if (args.includes('--open')) {
  const cmd = process.platform === 'win32' ? ['cmd', ['/c', 'start', '', url]]
    : process.platform === 'darwin' ? ['open', [url]] : ['xdg-open', [url]];
  spawn(cmd[0], cmd[1], { stdio: 'ignore', detached: true }).unref();
}
