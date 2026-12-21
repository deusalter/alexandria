const fs = require('fs');
const f = 'work/mkmeta.mjs'; let s = fs.readFileSync(f, 'utf8');
const a0 = s.indexOf('const cap = {'), a1 = s.indexOf('};', a0) + 2;
const cap = `const cap = {
 '01-library': ['library', 'The stacks at night: a raking lamp on the Moby-Dick spine, its pool and penumbra on the indigo mezzotint plate behind the shelf; titles exist only where the light reaches.'],
 '01b-library-sorted-lamp': ['library', 'The lamp carried along the shelf; the hairline under each spine is when she last opened it, in its afterglow colour.'],
 '01c-library-spine-opens': ['library', 'Enter on a spine, mid-passage (about 640 ms): the spine’s own colour opens out into the reading column while the shelf goes dark.'],
 '02-reader': ['reader', 'Moby-Dick 42 at the desk: the lamp behind her right shoulder lights the plaster relief on the right; the column lies in her own shadow and the words glow in it. Literata 21/34, about 64 characters a line, at least 9:1.'],
 '02b-reader-hyperfocus': ['reader', 'F: hyperfocus. Only the paragraph under the lamp keeps its light; the margin follows it.'],
 '02c-reader-lamp-stand': ['reader', 'Selecting a passage raises a lamp-stand: my note, or a summons to one of the three agents.'],
 '02d-reader-codex-arriving': ['summon', 'A summons to Codex arriving: its words come in one at a time, and three slit-blades of light with spectral edges cross the plate above and below the answer.'],
 '02e-reader-codex-answered': ['summon', 'Codex has answered with real counts computed from the corpus; the slits stay while the answer is open. Keep, contest or let it go dark.'],
 '02f-reader-kept-folded': ['reader', 'Kept: the answer folds to a one-line gloss in the margin, its ray still joined to the held words, and the slit light goes out.'],
 '03-studio': ['studio', 'The studio: no lamp, only her own flame, standing at the paragraph the caret is in and lighting the relief around it.'],
 '03b-studio-typing-mention': ['studio', 'Writing feeds the flame: typing @claude at the end of a paragraph, the flame has grown and reaches further; the status line says Enter will summon Claude Code.'],
 '03c-studio-claude-answers': ['summon', 'Claude Code answering in the studio: moonlight, cold and parallel, falls on that part of the night and turns the plate to silver relief around its words.'],
 '03d-studio-kept-gloss': ['studio', 'Kept: the answer becomes a gloss beside the paragraph, the moon sets and her flame is the only light again.'],
 '04-summon-claude-answered': ['summon', '#summon: Claude Code has answered on the polar-bear footnote; the book’s lamp is turned down and moonlight stands over the margin.'],
 '04b-summon-codex-turn': ['summon', 'The same summons, second turn: Ines asks Codex to count; moon and slits share the night, each over its own words.'],
 '05-human-memory': ['human-memory', 'A long exposure: sixteen years of her lamp as one spiral trail, cooling along a blackbody curve toward 2011; nothing a machine wrote is on it.'],
 '05b-human-memory-stepped': ['human-memory', 'Stepping through time with the arrow keys; the reading panel names the colour temperature of the entry.'],
 '06-agent-memory-claude': ['agent-memory', 'Borrowed light, now an image: Claude Code’s nine hypotheses as one long exposure of moonlit trails (height is how sure it was), under its own moonlight. Her verdicts are where a trail catches her flame (kindled) or passes behind a dark disc (occulted).'],
 '06b-agent-memory-codex': ['agent-memory', 'Codex’s store in its own light: every trail cut into slit-bars with a spectral fringe, and slits of light across the plate.'],
 '06c-agent-memory-antigravity': ['agent-memory', 'Antigravity’s store as phosphor grains that tighten as a claim firms; the plate’s own grains glow green around the exposure.'],
 '07-discovery': ['discovery', 'A burning point in real light: five beams cross the plate from far-apart sources, narrowing and brightening until the plate burns at the focus. Kept.'],
 '07b-discovery-previous': ['discovery', 'Another discovery, before her verdict.'],
 '07c-discovery-contested': ['discovery', 'Contested: the beams cross in several places and split into their colours (chromatic aberration); the burn spreads into a circle of confusion.'],
 '07d-discovery-new': ['discovery', 'New, unjudged: cold phosphor beams that stop short and do not meet; nothing burns.'],
 '08-graph-far': ['graph', 'The open night, far: no haze; one bundle per pair of fields, as thick as the rays between them, under field names with their counts.'],
 '08b-graph-arrives-on-what-was-read': ['graph', 'Entering from the reader, about 650 ms in: the graph opens close on Moby-Dick 42 ¶26, the paragraph that was being read, before pulling back.'],
 '08c-graph-pulled-back': ['graph', 'Pulled back to middle distance: single rays only where both ends are in sight, plus the held paragraph’s own. Crossed stars are real records; plain grains were grown around them.'],
 '08e-graph-hub-forty-rays': ['graph', 'A hub (Moby-Dick, 365 rays) stays readable: forty rays drawn, taken in turn from each kind-and-destination group, and the rest listed by group.'],
 '08f-graph-grown-answers': ['graph', 'Enter on a grown node answers: there is no page behind it, and it offers the nearest real record instead.'],
 '08g-graph-falling-into-page': ['graph', 'Leaving by falling into a page: Enter on a real record, mid-fall, as the camera dives into the star and the page comes up out of it.'],
 '08h-graph-fallen-into-reader': ['reader', 'Landed: the reader open at the paragraph the star stood for.'],
 '08d-graph-ambient-10000': ['graph', '?n=10000&ambient=1&hud=0: the night left running with 10,000 things. The lamp walks real rays and now and then reads a line out of a real record.'],
 '09-overview-whole-night': ['overview', 'N: the whole night. Carry the lamp to a region; the dotted paths are the directions travelling takes.'],
 '10-day-reader': ['reader', 'D: day. The same plate is a limewashed wall in north light from a window on the left; the window and its glazing bars fall across it, and the words sit in shade.'],
 '10b-day-studio': ['studio', 'The studio by day: her flame becomes a pool of shade around the paragraph she is writing.'],
 '10c-day-human-memory': ['human-memory', 'The long exposure by day.'],
 '10e-day-discovery': ['discovery', 'Burning points by day: what it is, sunlight gathered by a lens, a hot spot with the lens’s shade around it.'],
 '10d-day-graph': ['graph', 'The graph by day: ink on limewash, bundles as pencil.'],
 '11-2560-library': ['library', '2560×1440: the shelf and the detail type grow by about a third.'],
 '11b-2560-discovery': ['discovery', '2560×1440: the burning point with its type and geometry scaled up.'],
 'hero-reader-measure@2x': ['reader', 'Hero, at 2×: the desk with the lamp behind her shoulder; the column in her shadow, the plate lit beyond it.'],
 'hero-summon@2x': ['summon', 'Hero, at 2×: Claude Code’s answer under its own moonlight.'],
 'hero-graph@2x': ['graph', 'Hero, at 2×: the open night at middle distance, held to Moby-Dick 42.']
};`;
s = s.slice(0, a0) + cap + s.slice(a1);
const rep = (a, b) => { if (!s.includes(a)) throw new Error(a.slice(0, 60)); s = s.split(a).join(b); };
rep(`    { hex: '#15120E', role: 'lit ground: lamp-black, exactly, wherever the lamp reaches' },
    { hex: '#0A0C11', role: 'far ground: blue-black (Purkinje), where the lamp does not reach' },`,
`    { hex: '#101330', role: 'the ground: an indigo-dyed mezzotint plate (after the Blue Qur’an), in shadow' },
    { hex: '#15120E', role: 'the well under the lamp: burnished lamp-black behind the words' },
    { hex: '#272727', role: 'well ceiling: wherever light falls, the plate behind words is held to Y 0.020 or less, in the light’s own hue' },`);
rep(`    { hex: '#6E6A62', role: 'latent: an agent gloss not yet lit' },`, `    { hex: '#9A958C', role: 'latent: an agent gloss not yet lit (5.0:1 on the worst well)' },
    { hex: '#E0805F', role: 'occultation as text (the mark stays #B4472F)' },`);
rep(`    { hex: '#DCD7CA', role: 'day: the shade pool where the lamp was' }`, `    { hex: '#DCD7CA', role: 'day: the shade behind the words' }`);
rep(`honestyRule: 'Only points and rays are facts; haze is weather. Anything diffuse (halos, the afterglow over a cluster) is decoration, never point- or line-shaped, and H removes all of it.',`,
`honestyRule: 'Every point and every ray you see is in the archive; only the crossed stars have a page behind them, and nothing here is mist.',`);
rep(`In the graph: drag, wheel, click, A for the ambient walk, H for haze.'`, `In the graph: drag, wheel, click to hold the lamp to a thing, Enter to fall into its page, A to leave it running. URL: ?n= (500–12000), ?zoom=far|mid|near, ?focus=<id>, ?ambient=1, ?hud=0.'`);
fs.writeFileSync(f, s);
