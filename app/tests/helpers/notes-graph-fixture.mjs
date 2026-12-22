// Deterministic fixture of 30 linked notes across 4 folders (with [[wikilinks]] and shared terms)
// for graph testing without any personal files.
import fs from 'node:fs/promises';
import path from 'node:path';

export const NOTES_GRAPH_FIXTURE = [
  // Folder 1: Navigation (9 notes)
  { rel: 'Navigation/Soundings.md', title: 'Soundings and Lead Lines', body: 'Comparing fathom marks, pelorus bearings, and chronometer drift with [[Dead Reckoning]], [[Currents]], and [[Harpoon Logs]]. Harpooner narratives often mention whaleboat compasses, whalebone, and leviathan sightings.' },
  { rel: 'Navigation/Dead Reckoning.md', title: 'Dead Reckoning', body: 'Estimating leeway and drift from logline knots. Links to [[Soundings]], [[Astronomical Tables]], and [[Fog Signals]].' },
  { rel: 'Navigation/Currents.md', title: 'Ocean Currents', body: 'Warm drift currents deflect winter crossings. See [[Soundings]], [[Trade Winds]], and [[Estuary Bars]].' },
  { rel: 'Navigation/Trade Winds.md', title: 'Trade Winds', body: 'Steady seasonal breezes documented in [[Currents]] and [[Whaling Routes]].' },
  { rel: 'Navigation/Astronomical Tables.md', title: 'Astronomical Tables', body: 'Meridian altitudes, sextant refraction, and declination corrections from [[Dead Reckoning]] and [[Chronometers]].' },
  { rel: 'Navigation/Chronometers.md', title: 'Marine Chronometers', body: 'Temperature compensation springs and daily rate logs tied to [[Astronomical Tables]] and [[Lighthouse Keepers]].' },
  { rel: 'Navigation/Fog Signals.md', title: 'Fog Signals', body: 'Bell buoys, whistle cones, and acoustic shadows noted in [[Dead Reckoning]] and [[Harbour Pilots]].' },
  { rel: 'Navigation/Estuary Bars.md', title: 'Estuary Bars', body: 'Shifting sandbanks at spring ebb tide. See [[Currents]] and [[Tidal Almanacs]].' },
  { rel: 'Navigation/Harbour Pilots.md', title: 'Harbour Pilots', body: 'Local pilotage notes for narrow channels, linking [[Fog Signals]] and [[Coastal Charts]].' },

  // Folder 2: Reading (8 notes)
  { rel: 'Reading/Harpoon Logs.md', title: 'Harpoon Logs', body: 'Reading Moby-Dick alongside Nantucket whaling journals: harpooner rigging, whaleboat chases, ambergris, spermaceti, and leviathan anatomy. Cross-referenced with [[Soundings]], [[White Whale Motif]], and [[Shipboard Discipline]].' },
  { rel: 'Reading/White Whale Motif.md', title: 'The White Whale Motif', body: 'Albino leviathan imagery, spermaceti whiteness, and Ishmael reflections. See [[Harpoon Logs]] and [[Narrative Framing]].' },
  { rel: 'Reading/Shipboard Discipline.md', title: 'Shipboard Discipline', body: 'Quarterdeck authority and watch schedules compared across sea novels. Links to [[Harpoon Logs]] and [[Whaling Routes]].' },
  { rel: 'Reading/Whaling Routes.md', title: 'Whaling Routes', body: 'Seasonal Pacific cruising grounds from [[Trade Winds]] and [[Shipboard Discipline]].' },
  { rel: 'Reading/Narrative Framing.md', title: 'Narrative Framing', body: 'First-person witnesses, digressive encyclopaedic chapters, and marginalia. See [[White Whale Motif]] and [[Essay Outlines]].' },
  { rel: 'Reading/Classical Dialogues.md', title: 'Classical Dialogues', body: 'Charioteer allegories, rhetoric, dialectic, and memory tablets in Plato. Connects to [[Memory Palaces]] and [[Marginalia Methods]].' },
  { rel: 'Reading/Marginalia Methods.md', title: 'Marginalia Methods', body: 'Indexing recurring phrases, pencil marks, and cross-references across volumes. Links to [[Classical Dialogues]] and [[Commonplace Books]].' },
  { rel: 'Reading/Commonplace Books.md', title: 'Commonplace Books', body: 'Thematic notebooks organised by locus rather than chronology. See [[Marginalia Methods]] and [[Essay Outlines]].' },

  // Folder 3: Essays (7 notes)
  { rel: 'Essays/Essay Outlines.md', title: 'Essay Outlines', body: 'Draft structure on sea memory and notebook architecture. Pulls from [[Narrative Framing]], [[Commonplace Books]], and [[Memory Palaces]].' },
  { rel: 'Essays/Memory Palaces.md', title: 'Memory Palaces', body: 'Spatial recall of books, rooms, and coastlines. Links to [[Classical Dialogues]], [[Essay Outlines]], and [[Coastal Charts]].' },
  { rel: 'Essays/Coastal Charts.md', title: 'Coastal Charts', body: 'How cartographers name headlands, shoals, and lighthouses. Connects [[Harbour Pilots]], [[Memory Palaces]], and [[Lighthouse Keepers]].' },
  { rel: 'Essays/Lighthouse Keepers.md', title: 'Lighthouse Keepers', body: 'Solitary logbooks kept through winter gales. Ties [[Chronometers]], [[Coastal Charts]], and [[Winter Squalls]].' },
  { rel: 'Essays/Tidal Almanacs.md', title: 'Tidal Almanacs', body: 'Predicting spring tides, neap ranges, and flood surges. See [[Estuary Bars]] and [[Salt Marshes]].' },
  { rel: 'Essays/Print Typography.md', title: 'Print Typography', body: 'Running heads, narrow measures, marginal notes, and quiet paper stock. Links to [[Commonplace Books]].' },
  { rel: 'Essays/Archival Paper.md', title: 'Archival Paper', body: 'Rag paper, iron-gall ink, and plain-text longevity. Links to [[Print Typography]].' },

  // Folder 4: Fieldnotes (6 notes)
  { rel: 'Fieldnotes/Winter Squalls.md', title: 'Winter Squalls', body: 'Barometer drops, sleet squalls, and lee-shore swell recorded near the jetty. Links to [[Lighthouse Keepers]] and [[Salt Marshes]].' },
  { rel: 'Fieldnotes/Salt Marshes.md', title: 'Salt Marshes', body: 'Cordgrass channels filling at dusk during spring flood. Connects [[Tidal Almanacs]], [[Winter Squalls]], and [[Shorebird Counts]].' },
  { rel: 'Fieldnotes/Shorebird Counts.md', title: 'Shorebird Counts', body: 'Curlews, turnstones, and oystercatchers counted along the mudflats. See [[Salt Marshes]] and [[Driftwood Specimens]].' },
  { rel: 'Fieldnotes/Driftwood Specimens.md', title: 'Driftwood Specimens', body: 'Cedar planks, barnacle shells, and glass fishing floats after storms. Links to [[Shorebird Counts]] and [[Harbour Pilots]].' },
  { rel: 'Fieldnotes/Granite Quarries.md', title: 'Granite Quarries', body: 'Old coastal quarries where breakwater blocks were cut. Links to [[Coastal Charts]].' },
  { rel: 'Fieldnotes/Foghorn Acoustics.md', title: 'Foghorn Acoustics', body: 'Wind shear bending low-frequency horn notes across the bay. Links to [[Fog Signals]] and [[Winter Squalls]].' },
];

/**
 * Seed 30 linked Markdown notes across 4 folders into `<archiveDir>/memory/notes/`.
 * Returns the list of note IDs (`note:<relPath>`).
 */
export async function seedNotesGraphFixture(archiveDir) {
  const notesRoot = path.join(archiveDir, 'memory', 'notes');
  const ids = [];
  const baseMs = Date.UTC(2026, 0, 1);
  for (let i = 0; i < NOTES_GRAPH_FIXTURE.length; i++) {
    const item = NOTES_GRAPH_FIXTURE[i];
    const abs = path.join(notesRoot, ...item.rel.split('/'));
    await fs.mkdir(path.dirname(abs), { recursive: true });
    const content = `---\ntitle: "${item.title}"\nupdated: 2026-01-${String((i % 28) + 1).padStart(2, '0')}\n---\n\n# ${item.title}\n\n${item.body}\n`;
    await fs.writeFile(abs, content, 'utf8');
    const ts = new Date(baseMs + i * 86400_000);
    await fs.utimes(abs, ts, ts);
    ids.push(`note:${item.rel}`);
  }
  return ids;
}
