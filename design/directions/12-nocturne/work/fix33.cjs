const fs=require('fs');const f='DESIGN.md';let s=fs.readFileSync(f,'utf8');
const R=(a,b)=>{if(!s.includes(a))throw new Error('missing '+a.slice(0,50));s=s.split(a).join(b)};
R("| `#15120E` | lamp-black — the ground under the lamp, under every measure |\n| `#0A0C11` | far night — the ground where the lamp does not reach (Purkinje blue) |",
"| `#10132E` | indigo dye — the plate in shadow, wherever the lamp is not |\n| `#15120E` | lamp-black — the burnished well under a measure, where the lamp falls |\n| `#272727` | the ceiling of any well: no light behind words is brighter (luminance 0.020) |");
R("| `#8E8676` | lamplit print, dim — furniture, labels |\n| `#736C5F` | faint — key hints and inactive tabs (3.6:1, never body text) |\n| `#6E6A62` | latent — an agent gloss before it is lit (3.5:1) |",
"| `#A39B8A` | lamplit print, dim — furniture, labels (5.4:1 on the worst well) |\n| `#9C9483` | faint — key hints and inactive tabs (5.0:1) |\n| `#9A958C` | latent — an agent gloss before it is lit (5.0:1) |");
R("| `#B4472F` | occultation rim — contest, and nothing else |","| `#B4472F` | occultation rim — contest, and nothing else (as text it is `#E0805F`) |");
R("`#1F4B3C` Antigravity · `#9C3A24` occultation.","`#1B4436` Antigravity · `#9C3A24` occultation (`#8E3220` as text) · `#5A5446` dim · `#8A4614` flame.");
R("What moves: the lamp between regions (≈ 700 ms per step, ease-in-out, light first, content second);","What moves: the lamp between regions (440 ms + 170 ms per step, never more than 820 ms; ease-in-out, light first, content second; any key or click mid-move finishes it at once); the spine opening into the column and the fall from the graph into a page (see Round two); dust in the lamp's beam;");
R("No pulsing, no flicker, no breathing. `prefers-reduced-motion` makes every transition a cross-fade of 150 ms.","No pulsing, no breathing. `prefers-reduced-motion` makes every transition a cross-fade of 150 ms and holds the dust still.");
// table 15
R("Contrast (WCAG 2), from `work/contrast.mjs`, against the lit ground `#15120E` (night) or the shade pool `#DCD7CA` (day):","Contrast (WCAG 2), from `work/contrast.mjs`, against the brightest a well can ever be, `#272727` (night), and the shade pool `#DCD7CA` (day). The figure on lamp-black `#15120E` is in brackets.");
const t0=s.indexOf('| Ink | Night | Day |'),t1=s.indexOf('\n\nReader measure:');
s=s.slice(0,t0)+`| Ink | Night | Day |
|---|---|---|
| Book body | \`#D3CAB7\` **9.18** (11.47) | \`#28231C\` **10.85** (12.26 on north light) |
| Ines | \`#E0CFAE\` 9.75 | \`#3B2A16\` 9.56 |
| Claude Code | \`#B7C3D3\` 8.37 | \`#2C4360\` 7.03 |
| Codex | \`#CBC6DC\` 9.00 | \`#463C63\` 7.00 |
| Antigravity | \`#A2C8B5\` 8.16 | \`#1B4436\` 7.59 |
| Secondary text (book-2) | \`#B4AC9B\` 6.63 | \`#4A4337\` 6.80 |
| Labels (dim) | \`#A39B8A\` 5.42 | \`#5A5446\` 5.24 |
| Key hints (faint) | \`#9C9483\` 4.96 | \`#5E5749\` 4.98 |
| Latent gloss | \`#9A958C\` 5.02 | \`#605A4E\` 4.76 |
| Flame (dates, marks) | \`#E9A95B\` 7.32 | \`#8A4614\` 4.93 |
| Occultation as text | \`#E0805F\` 5.28 | \`#8E3220\` 5.56 |`+s.slice(t1);
R("Graph: 5,000 nodes and 17,520 edges in raw WebGL2. It measured about 240 fps (p95 4.3 ms) in headless Chromium at 1600×1000.","Graph: 5,000 nodes and 17,520 edges in raw WebGL2, bundles on a 2D layer. It measured about 240 fps (p95 4.3 ms) in headless Chromium at 1600×1000 (the tour's fps step). `?n=10000` runs, near and ambient, without console errors.");
R("- **Open night (graph):** drag to pan, use the wheel or `+` / `−` to zoom, and click to hold the lamp to a thing (\"carry the lamp there →\" goes to it). `A` starts the ambient walk, `H` turns the haze off and on, and `Esc` clears.","- **Open night (graph):** drag to pan, use the wheel or `+` / `−` to zoom, and click to hold the lamp to a thing. `Enter` falls into its page (or, on a grown grain, says which real record is nearest). `A` starts the ambient walk and `Esc` clears. From the desk, `8` enters on the passage being read. URL: `?n=10000&zoom=near&focus=t-moby-dick-42:26`, `?ambient=1&hud=0`.");
fs.writeFileSync(f,s);console.log('ok')
