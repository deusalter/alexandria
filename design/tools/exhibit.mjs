#!/usr/bin/env node
// exhibit.mjs — builds the curated exhibition in design/exhibition/ from what is on disk.
//
//   node design/tools/exhibit.mjs capture [--only <direction-id>]   2x captures of the eight surfaces of every direction
//   node design/tools/exhibit.mjs sheets  [--only master|directions|graphs|showcase|<direction-id>]
//   node design/tools/exhibit.mjs originals                         copy every image used on a sheet into originals/ and write INDEX.md
//   node design/tools/exhibit.mjs all
//
// Everything is derived from each work's meta.json and shots/, so re-running after an iteration refreshes the exhibition.
// The innovation showcase is curated by hand in design/exhibition/showcase.json (same format as a sheet spec).
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { ROOT } from './static.mjs';

const EX = 'design/exhibition';
const SURFACES = ['library', 'reader', 'studio', 'summon', 'human-memory', 'agent-memory', 'discovery', 'graph'];
const SURFACE_LABEL = { library: 'Library', reader: 'Reader', studio: 'Writing studio', summon: 'Agent summon', 'human-memory': 'Human memory', 'agent-memory': 'Agent memory', discovery: 'Discovery', graph: 'Knowledge graph' };
const STAMP = 'Alexandria — design exploration\nexhibition sheet · ' + new Date().toISOString().slice(0, 10);

const argv = process.argv.slice(2);
const cmd = argv[0] || 'all';
const only = argv.includes('--only') ? argv[argv.indexOf('--only') + 1] : null;
process.chdir(ROOT);

const readJson = (p, d = {}) => { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return d; } };
const ls = (p) => (fs.existsSync(p) ? fs.readdirSync(p).sort() : []);
const isDir = (p) => fs.existsSync(p) && fs.statSync(p).isDirectory();
const directions = () => ls('design/directions').filter((d) => fs.existsSync(`design/directions/${d}/index.html`));
const graphs = () => ls('design/graphs').filter((d) => fs.existsSync(`design/graphs/${d}/index.html`));
const run = (args) => new Promise((res) => { const p = spawn(process.execPath, args, { stdio: ['ignore', 'pipe', 'pipe'] }); let out = ''; p.stdout.on('data', (d) => (out += d)); p.stderr.on('data', (d) => (out += d)); p.on('close', (code) => res({ code, out })); });
async function pool(items, n, fn) { const q = [...items]; await Promise.all(Array.from({ length: n }, async () => { while (q.length) await fn(q.shift()); })); }
// frames that are not a surface at rest
const REST = /transition|threshold|pulling-back|pulls-back|falls-into|arrives-on|to-node|-to-reader|-to-graph|resolving|falling|after-the-fall|entered-from|match-cut|night|hero|stream|asking|composing|selecting|developing|hover|ambient/i;
const atRest = (d, surface) => d.shots.find((s) => s.surface === surface && !REST.test(s.file)) || d.shots.find((s) => s.surface === surface && !/night|hero/i.test(s.file)) || d.shots.find((s) => s.surface === surface);
const short = (s, n = 230) => { s = String(s || '').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1).replace(/\s+\S*$/, '') + '…' : s; };

function dirMeta(id) {
  const m = readJson(`design/directions/${id}/meta.json`);
  const shots = (Array.isArray(m.shots) ? m.shots : []).map((s) => ({ ...s, file: String(s.file || '').replace(/^\.?\//, '') })).filter((s) => s.file && fs.existsSync(`design/directions/${id}/${s.file}`));
  return { id, name: m.name || id, tagline: m.tagline || '', premise: m.premise || '', palette: (m.palette || []).map((p) => p.hex || p).filter((h) => /^#/.test(h)), shots, meta: m };
}
const cap2x = (id, surface) => `${EX}/originals/captures-2x/${id}/${String(SURFACES.indexOf(surface) + 1).padStart(2, '0')}-${surface}@2x.png`;
// the image to show for one surface: the fresh 2x capture if present, else the designer's own first shot of that surface
function surfaceImage(d, surface) {
  const c = cap2x(d.id, surface);
  const own = atRest(d, surface);
  const fallback = own ? `design/directions/${d.id}/${own.file}` : ls(`design/directions/${d.id}/shots`).filter((f) => f.endsWith('.png') && f.includes(surface)).map((f) => `design/directions/${d.id}/shots/${f}`)[0];
  return { src: fs.existsSync(c) ? c : fallback, caption: own?.caption || '' };
}

// ───────────────────────── capture
async function capture() {
  const jobs = [];
  for (const id of directions()) {
    if (only && only !== id) continue;
    for (const s of SURFACES) jobs.push({ id, s });
  }
  let bad = 0;
  await pool(jobs, 3, async ({ id, s }) => {
    const out = cap2x(id, s);
    fs.mkdirSync(path.dirname(out), { recursive: true });
    const r = await run(['design/tools/shot.mjs', `design/directions/${id}/index.html#${s}`, out, '--scale', '2', '--wait', s === 'graph' ? '6000' : s === 'summon' ? '16000' : '3500', '--quiet']);
    const ok = fs.existsSync(out);
    if (r.code !== 0 || !ok) { bad++; console.log(`capture  ${id}#${s}  ${ok ? 'captured, but the page reported errors' : 'FAILED'}\n${r.out.trim().split('\n').slice(-4).join('\n')}`); }
    else console.log(`capture  ${id}#${s}`);
  });
  console.log(`capture: ${jobs.length - bad}/${jobs.length} clean`);
}

// ───────────────────────── sheets
const specsDir = `${EX}/_specs`;
async function sheet(name, spec, scale) {
  fs.mkdirSync(specsDir, { recursive: true });
  const sp = `${specsDir}/${name.replace(/\//g, '__')}.json`;
  fs.writeFileSync(sp, JSON.stringify(spec, null, 1));
  const r = await run(['design/tools/sheet.mjs', sp, `${EX}/${name}.png`, ...(scale ? ['--scale', String(scale)] : [])]);
  console.log(r.out.trim());
}

async function masterSheet() {
  const ds = directions().map(dirMeta);
  const sections = ds.map((d) => ({
    title: `${d.id.slice(0, 2)} · ${d.name}`, tagline: d.tagline, note: short(d.premise, 420), swatches: d.palette, columns: 8,
    items: SURFACES.map((s) => { const im = surfaceImage(d, s); return { src: im.src, label: SURFACE_LABEL[s], tag: d.name }; }),
  }));
  await sheet('01-master-contact-sheet', {
    kicker: 'Alexandria · design exploration · exhibition sheet 1', title: 'Master contact sheet',
    subtitle: `${ds.length} competing visual identities, each shown on the same eight surfaces and the same literary material. Rows are identities; columns are surfaces, so any column can be read downward as a comparison. No ranking is implied by the order.`,
    stamp: STAMP, width: 7600, unit: 1.15, sections,
    footer: 'Every frame is a capture of the working interactive prototype at 1600 × 1000 (rendered at 2×). Source path under each frame; full-resolution files in design/exhibition/originals/.',
  });
}

async function directionSheet(id) {
  const d = dirMeta(id);
  const main = SURFACES.map((s) => { const im = surfaceImage(d, s); return { src: im.src, label: SURFACE_LABEL[s], tag: 'prototype', caption: short(im.caption, 300) }; });
  const used = new Set(SURFACES.map((s) => atRest(d, s)?.file));
  const states = d.shots.filter((s) => !used.has(s.file) && !/@2x|x2|2x\.png$/i.test(s.file)).slice(0, 24)
    .map((s) => ({ src: `design/directions/${id}/${s.file}`, label: `${SURFACE_LABEL[s.surface] || s.surface || 'State'}`, tag: 'state', caption: short(s.caption, 200) }));
  const mock = readJson(`design/mockups/${id}/mockups.json`, null);
  const mockItems = isDir(`design/mockups/${id}`) ? ls(`design/mockups/${id}`).filter((f) => /\.(png|jpg|webp)$/i.test(f)).map((f) => {
    const mm = (Array.isArray(mock) ? mock : mock?.mockups || mock?.images || []).find?.((x) => (x.file || '').endsWith(f)) || {};
    return { src: `design/mockups/${id}/${f}`, label: mm.title || mm.surface || f.replace(/^\d+-|\.\w+$/g, '').replace(/-/g, ' '), tag: 'concept image', caption: short(mm.caption || mm.description || 'Generated concept art for this direction, unconstrained by code. Not a screenshot.', 200), aspect: '16/9' };
  }) : [];
  const m = d.meta;
  const sections = [
    { title: 'The eight surfaces', note: 'Captured from the working prototype in its default state for each route, at 1600 × 1000 rendered at 2×.', columns: 2, items: main },
  ];
  if (states.length) sections.push({ title: 'States, interactions and details', note: 'The designer’s own captures of other states: summoning, annotating, night reading, zoom levels, transitions.', columns: 4, items: states });
  if (mockItems.length) sections.push({ title: 'Concept images', note: 'AI-generated concept art made in parallel with the prototype, to see where the idea could go without the constraints of code. These are pictures, not software.', columns: mockItems.length > 5 ? 4 : mockItems.length, items: mockItems });
  await sheet(`directions/${id}`, {
    kicker: `Alexandria · design exploration · direction ${id}`, title: d.name, subtitle: d.tagline,
    stamp: STAMP, width: 5200, sections: [
      { note: [d.premise, m.spatialModel && `Spatial model — ${m.spatialModel}`, m.provenance && `Provenance — ${m.provenance}`, m.honestyRule && `Graph honesty — ${m.honestyRule}`].filter(Boolean).join('   ·   '), title: 'Premise', swatches: d.palette, items: [] },
      ...sections,
    ],
    footer: `Prototype: design/directions/${id}/index.html   ·   Design document: design/directions/${id}/DESIGN.md\nFull-resolution files in design/exhibition/originals/.`,
  });
}

async function graphSheets() {
  const order = ['01-far', '02-mid', '03-near', '04-selected', '06-decoration-off', '05-ambient'];
  const lab = { '01-far': 'Far — the whole archive', '02-mid': 'Middle — neighbourhoods', '03-near': 'Near — readable items', '04-selected': 'A node selected', '06-decoration-off': 'Decoration off — only what is true', '05-ambient': 'Ambient mode' };
  const sections = graphs().map((g) => {
    const m = readJson(`design/graphs/${g}/meta.json`);
    return { title: `${m.title || m.name || g}`, tagline: m.tagline || '', note: short([m.concept, m.honestyRule && `Honesty — ${m.honestyRule}`].filter(Boolean).join('   ·   '), 520), columns: 6,
      items: order.map((o) => { const exact = `design/graphs/${g}/shots/${o}.png`; const alt = ls(`design/graphs/${g}/shots`).find((f) => f.startsWith(o.slice(0, 3)) && f.endsWith('.png')); return { src: fs.existsSync(exact) || !alt ? exact : `design/graphs/${g}/shots/${alt}`, label: lab[o], tag: g }; }) };
  });
  await sheet('03-graph-visualizers', {
    kicker: 'Alexandria · design exploration · exhibition sheet 3', title: 'The graph visualizers, compared',
    subtitle: `${sections.length} standalone GPU knowledge-graph experiments, each drawing the same synthetic archive of thousands of records. Columns are the same six conditions for every graph, so they can be compared downward.`,
    stamp: STAMP, width: 6600, unit: 1.05, sections,
    footer: 'Live versions: design/graphs/<id>/index.html (add ?n=10000 for scale, ?ambient=1 for the ambient mode). Each has an ambient video in its shots/ folder. Stills cannot show motion.',
  });
  // graphs inside the directions + concept visions
  const ds = directions().map(dirMeta);
  const inDir = ds.flatMap((d) => {
    const gs = d.shots.filter((s) => s.surface === 'graph' && !/@2x|x2/i.test(s.file));
    const far = surfaceImage(d, 'graph');
    const near = gs.find((s) => /near/i.test(s.file)) || gs[1];
    const amb = gs.find((s) => /ambient/i.test(s.file));
    return [
      { src: far.src, label: `${d.name} — far`, tag: d.id, caption: short(far.caption, 170) },
      near && { src: `design/directions/${d.id}/${near.file}`, label: `${d.name} — near`, tag: d.id, caption: short(near.caption, 170) },
      amb && { src: `design/directions/${d.id}/${amb.file}`, label: `${d.name} — ambient`, tag: d.id, caption: short(amb.caption, 170) },
    ].filter(Boolean);
  });
  const gv = readJson('design/mockups/graph-visions/mockups.json', null);
  const visions = ls('design/mockups/graph-visions').filter((f) => /\.png$/i.test(f)).map((f) => {
    const mm = (Array.isArray(gv) ? gv : gv?.mockups || gv?.images || []).find?.((x) => (x.file || '').endsWith(f)) || {};
    return { src: `design/mockups/graph-visions/${f}`, label: mm.title || f.replace(/^\d+-|\.png$/g, ''), tag: 'concept image', caption: short(mm.caption || mm.description || '', 170), aspect: '16/9' };
  });
  await sheet('03b-graphs-in-directions-and-visions', {
    kicker: 'Alexandria · design exploration · exhibition sheet 3b', title: 'The graph inside each identity',
    subtitle: 'How each visual identity draws the knowledge graph in its own language, followed by ten generated concept images of graphs nobody has built yet.',
    stamp: STAMP, width: 7800, unit: 1.3,
    sections: [
      { title: 'Graphs inside the directions', note: 'Captured from each direction’s #graph route.', columns: 6, items: inDir },
      ...(visions.length ? [{ title: 'Graph visions', note: 'AI-generated concept art, not software: possible futures for the graph.', columns: 5, items: visions }] : []),
    ],
  });
}

async function showcaseSheet() {
  const p = `${EX}/showcase.json`;
  if (!fs.existsSync(p)) { console.log('showcase: design/exhibition/showcase.json not written yet — skipped'); return; }
  const spec = readJson(p);
  await sheet('04-innovation-showcase', { stamp: STAMP, ...spec });
}

async function sheets() {
  fs.mkdirSync(`${EX}/directions`, { recursive: true });
  const want = (k) => !only || only === k;
  if (want('master')) await masterSheet();
  if (want('graphs')) await graphSheets();
  if (want('showcase')) await showcaseSheet();
  for (const id of directions()) if (want('directions') || only === id) await directionSheet(id);
}

// ───────────────────────── originals
function originals() {
  const idx = ['# Full-resolution originals', '', 'Every image that appears on an exhibition sheet, preserved at its original resolution, plus the fresh 2× captures of each direction’s eight surfaces (3200 × 2000).', 'Files are copies; the working sources stay where the designers left them.', ''];
  const seen = new Set();
  const copy = (src, sheetName) => {
    if (!src || !fs.existsSync(src)) return;
    let dst = src;
    if (!src.startsWith(`${EX}/originals/`)) {
      dst = `${EX}/originals/sources/${src.replace(/^design\//, '')}`;
      if (!seen.has(dst)) { fs.mkdirSync(path.dirname(dst), { recursive: true }); fs.copyFileSync(src, dst); }
    }
    if (!seen.has(dst + sheetName)) rows.push(`| \`${dst.replace(`${EX}/originals/`, '')}\` | \`${src}\` | ${(fs.statSync(src).size / 1e6).toFixed(2)} MB |`);
    seen.add(dst); seen.add(dst + sheetName);
  };
  let rows = [];
  for (const f of ls(specsDir).filter((f) => f.endsWith('.json'))) {
    const spec = readJson(`${specsDir}/${f}`);
    rows = [];
    for (const sec of spec.sections || []) for (const it of sec.items || []) copy(it.src, f);
    idx.push(`## ${spec.title} — \`${f.replace(/\.json$/, '.png').replace(/__/g, '/')}\``, '', '| original | source | size |', '|---|---|---|', ...rows, '');
  }
  fs.mkdirSync(`${EX}/originals`, { recursive: true });
  fs.writeFileSync(`${EX}/originals/INDEX.md`, idx.join('\n'));
  console.log(`originals: ${[...seen].filter((s) => s.endsWith('.png') || s.endsWith('.jpg')).length} files indexed`);
}

if (cmd === 'capture' || cmd === 'all') await capture();
if (cmd === 'sheets' || cmd === 'all') await sheets();
if (cmd === 'originals' || cmd === 'all') originals();
