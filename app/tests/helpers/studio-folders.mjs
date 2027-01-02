import fs from 'node:fs';
import path from 'node:path';

// Different depths, loose leaves, and a log kept by date.
export function seedFolders(dir) {
  const root = path.join(dir, 'memory', 'notes', 'White Ground');
  const shelves = [
    ['Sketches', 7, 'Pencil study|The red door|The customs house|Boats at rest'],
    ['Soundings', 11, 'The flood gauge|How far inland|Wind from the west|Beacon Hill'],
    ['Estuary/Logbook', 85, 'Winter crossing|Night ferry|A low tide|A late arrival'],
    ['Estuary/Letters', 14, 'To the assessor|The last post|A seal of wax|The summons'],
    ['Estuary', 2, 'First outline|A different ending'],
    ['Estuary/Parish/Bells', 9, 'Vespers|Noon|A cracked bell|The fifth hour'],
    ['Estuary/Parish/Weather', 15, 'Frost on the glass|Pale sun|The storm breaks|First rain'],
    ['Estuary/Parish/Boundaries', 17, 'Survey stakes|The eastern shore|The salt line|A missing stone'],
    ['Estuary/Parish/Dues', 23, 'Winter rates|A debt forgiven|The toll road|Silver pennies'],
    ['Estuary/Parish/Wharves', 22, 'The long pier|Ferry steps|The south slip|Stone quay'],
    ['Estuary/Parish/Witnesses', 31, 'Ines_Vale|Hale-the-younger|Tomas Grey|Nell Cross'],
    ['Estuary/Old drafts', 62, 'Early pages|Discarded ending|First hearing|Unused voices'],
  ];
  let time = 1700000000;
  function write(rel, body) {
    const file = path.join(root, rel);
    fs.mkdirSync(path.dirname(file), { recursive:true });
    fs.writeFileSync(file, body);
    fs.utimesSync(file, time, time++);
  }
  for (const [folder, count, titles] of shelves) {
    for (let i=count-1; i>=0; i--) {
      const name = titles.split('|')[i] || folder.split('/').pop() + ' leaf ' + i;
      const date = '2024-04-' + String(i%27+1).padStart(2,'0');
      const sub = folder.endsWith('Logbook') ? '/' + date + '-entry' : folder.endsWith('drafts') ? '/Early' : '';
      const title = sub.includes('entry') ? date + '-' + name.toLowerCase().replaceAll(' ', '-') : name;
      write(folder + sub + '/' + title + '.md', '# ' + title + '\n\n' + name + ' at the winter hearing.');
    }
  }
  write('Inkstand/Options.md', '<!-- inkstand:options:start -->\nPrivate settings');
  write('Hints/Sketch/SKILL.md', 'A tool');
  write('Hints/Sketch/Reference.md', 'A tool reference');
  write('Rules/Typesetting.md', 'Instructions');
  write('Hints/Sketch/setup.py', '# Not a note');
  write('Empty.md', '');
  for (const file of ['INDEX', 'README', 'AGENTS', 'CLAUDE', 'log']) write(file + '.md', 'Tool entry');
}
