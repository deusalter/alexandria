// The lines at the head of an entry. The index and the privacy rules both read them here: an entry that had another day
// or title in one than in the other would lose what is said about it.

import { slugify } from './fs-atomic.mjs';

function parseYamlScalar(raw) {
  const v = raw.trim();
  if (!v || v === 'null' || v === '~') return null;
  if (v === 'true') return true;
  if (v === 'false') return false;
  if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
    const inner = v.slice(1, -1);
    return v.startsWith('"') ? inner.replace(/\\"/g, '"').replace(/\\\\/g, '\\') : inner.replace(/''/g, "'");
  }
  if (v.startsWith('[') && v.endsWith(']')) {
    const inner = v.slice(1, -1).trim();
    if (!inner) return [];
    return inner.split(',').map((item) => parseYamlScalar(item)).filter((item) => item !== null && item !== '');
  }
  return v;
}

/** What an entry is called: its title, or else what its file is called, and a day that is called nothing by its date. */
export function entryTitle(fm, baseName) {
  if (typeof fm.title === 'string' && fm.title.trim()) return fm.title;
  const [, day, words] = /^(\d{4}-\d{2}-\d{2})(?:-(.+))?$/.exec(baseName) || [null, null, slugify(baseName, 'entry')];
  return words ? words.replace(/-/g, ' ').replace(/^\w/, (c) => c.toUpperCase()) : day;
}

export function parseFrontMatter(raw) {
  const text = String(raw || '');
  const match = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(text);
  if (!match) return { fm: {}, body: text };

  const fm = {};
  const lines = match[1].split(/\r?\n/);
  let currentListKey = null;

  for (const line of lines) {
    if (!line.trim() || line.trim().startsWith('#')) continue;
    const listMatch = /^\s*-\s+(.*)$/.exec(line);
    if (listMatch && currentListKey) {
      if (!Array.isArray(fm[currentListKey])) fm[currentListKey] = [];
      const val = parseYamlScalar(listMatch[1]);
      if (val !== null && val !== '') fm[currentListKey].push(val);
      continue;
    }
    const kvMatch = /^([A-Za-z0-9_-]+)\s*:\s*(.*)$/.exec(line);
    if (kvMatch) {
      const key = kvMatch[1];
      const rest = kvMatch[2].trim();
      if (rest === '') {
        fm[key] = [];
        currentListKey = key;
      } else {
        const value = parseYamlScalar(rest);
        fm[key] = key === 'title' && typeof value === 'boolean' ? rest : value; // a note called True
        currentListKey = null;
      }
    }
  }

  return { fm, body: text.slice(match[0].length) };
}
