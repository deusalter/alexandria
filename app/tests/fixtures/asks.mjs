// Notes that ask of each other in the words of Dataview, all made up: boats, days at the quay, and what is to be done.
import fs from 'node:fs';
import path from 'node:path';

const boat = (kind, height, seen, place, more = '') => `---\ntags: [harbour/boats]\nkind: ${kind}\nheight: ${height}\nDate seen: ${seen}\nplace: "[[${place}]]"\n---\n${more}`;
const asks = (...lines) => '```dataview\n' + lines.join('\n') + '\n```\n';
export const NOTES = {
  'Harbour.md': `# Harbour\n\nWhat lies there, and what it needs.\n\n## Boats\n\n${asks('TABLE WITHOUT ID file.link AS "Boat", kind, height AS "Mast", date-seen AS "Seen", keeper AS "Keeper"', 'FROM #harbour/boats', 'WHERE height', 'SORT height DESC')}\n## Where they lie\n\n${asks('TABLE rows.file.link AS "Boats", length(rows) AS "How many"', 'FROM #harbour', 'WHERE place', 'GROUP BY place')}\n## To do\n\n${asks('TASK', 'FROM "Boats"', 'WHERE !completed', 'SORT due')}\n## Said of them\n\n${asks('LIST mood', 'FROM [[]] or "Boats"', 'WHERE mood')}`,
  'Boats/Marten.md': boat('ketch', 14.25, '2026-03-14', 'North quay', 'Keeper:: [[Mara]]\nMood:: patient\n\n- [ ] Tar the hull 📅 2026-04-02\n- [x] Mend the net\n- [ ] Ask [[Mara]] about the rope [due:: 2026-03-20]\n\nIt lies beside [[Harbour]].\n'),
  'Boats/Petrel.md': boat('cutter', 12, '2026-01-31', 'South quay', '(mood:: restless) since the storm.\n\n- [ ] Find the second oar\n- [/] Paint the name\n'),
  'Boats/Wren.md': boat('dinghy', 3.1, '2025-11-02', 'North quay', 'Keeper:: [[The keeper]]\n'),
  'Boats/Old hull.md': '---\ntags: [harbour/boats]\n---\nNobody remembers it.\n\n`mood:: none` and std::vector are not said of it.\n',
  'Mara.md': 'She keeps the ledger.\n',
  'North quay.md': 'Deep water.\n',
  'South quay.md': 'Dry at low tide.\n',
};
export const DAY = `---\nid: h-2026-03-14\ndate: 2026-03-14\nkind: journal\n---\n\nA clear day.\n\n${asks('TASK', 'FROM "Boats/Petrel"')}\n- [ ] Buy rope\n\n${asks('LIST kind + ", " + height + " m"', 'WHERE date-seen = this.file.day')}`;
/** Writes them into an archive. */
export function writeAsks(dir) {
  const all = { ...Object.fromEntries(Object.entries(NOTES).map(([name, words]) => ['notes/' + name, words])), 'yours/2026-03-14.md': DAY };
  for (const [name, words] of Object.entries(all)) {
    const at = path.join(dir, 'memory', name);
    fs.mkdirSync(path.dirname(at), { recursive: true });
    fs.writeFileSync(at, words);
  }
}
