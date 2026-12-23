// What a listed file is called: a title, a date or its first words, as you know it. The path beside it stays as it is.
import fs from 'node:fs/promises';
import path from 'node:path';

import { isOnlineOnly, statOrNull } from './files.mjs';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const MOST_BYTES = 4 * 1024 * 1024;

/** '2026-03-04' is '4 March', with the year when it is not this one. */
export function dayName(day, now = new Date()) {
  const [y, m, d] = String(day).split('-').map(Number);
  if (!MONTHS[m - 1] || !d) return String(day);
  return `${d} ${MONTHS[m - 1]}${y === now.getFullYear() ? '' : ' ' + y}`;
}

const localDay = (date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;

/** 'w-moby-dick' is 'Moby dick', when its own title cannot be read. */
const plain = (id) => {
  const words = id.replace(/^(w|ms)-/, '').replace(/[-_]+/g, ' ').trim();
  return words ? words[0].toUpperCase() + words.slice(1) : id;
};

async function read(file, inCloud) {
  const stat = await statOrNull(file);
  if (!stat || stat.size > MOST_BYTES || isOnlineOnly(stat, inCloud)) return { stat, text: '' };
  return { stat, text: await fs.readFile(file, 'utf8').catch(() => '') };
}

const json = (text) => { try { return JSON.parse(text.replace(/^\uFEFF/, '')); } catch { return null; } };

/** The first few words you said, from a record that may no longer be whole. */
function firstWords(text) {
  const found = /"(?:prompt|text)"\s*:\s*"((?:[^"\\\u0000-\u001f]|\\.)*)/.exec(text)?.[1];
  const words = (json(`"${found || ''}"`) || '').split(/\s+/).filter(Boolean);
  return words.length ? `“${words.slice(0, 6).join(' ')}${words.length > 6 ? '…' : ''}”` : null;
}

/** The name for a listed entry, with the day it is of when it has one (Settings writes that as dates are written
 *  there), or nothing when the file's own name says it best (your notes, say). */
export async function nameFor(base, item, inCloud) {
  const rel = item.target || item.file;
  const parts = rel.split('/');
  const [top, id] = parts;
  const stem = path.posix.basename(rel).replace(/\.[^.]+$/, '');
  const word = (v) => (typeof v === 'string' && v.trim() ? v.trim() : null);
  const titleOf = async (book) => {
    const meta = json((await read(path.join(base, 'books', book, 'meta.json'), inCloud)).text);
    return word(meta?.short) || word(meta?.title);
  };

  if (rel === 'state.json') return 'Your places and settings';
  if (top === 'notes' && parts.length === 2 && rel.endsWith('.jsonl')) return `Marks in ${(await titleOf(stem)) || plain(stem)}`;
  if (top === 'books' && parts.length > 2) return (await titleOf(id)) || plain(id);
  if (top === 'memory' && parts[1] === 'agents' && parts.length > 3) return `What ${plain(parts[2])} keeps`;
  if (top === 'memory' && parts[1] === 'yours') {
    const day = /^\d{4}-\d{2}-\d{2}/.exec(stem)?.[0];
    return day ? { name: 'Your notes', day } : null;
  }
  if (top === 'summons' && parts.length === 2) {
    const { stat, text } = await read(path.join(base, ...item.file.split('/')), inCloud);
    const words = firstWords(text);
    if (words) return words;
    const day = /"(?:createdAt|date|at)"\s*:\s*"(\d{4}-\d{2}-\d{2})/.exec(text)?.[1] || (stat && localDay(stat.mtime));
    return { name: 'A conversation', ...(day ? { day } : {}) };
  }
  if (top === '.alexandria' && parts[1] === 'undo' && parts.length === 3) {
    const meta = json((await read(path.join(base, 'manuscripts', stem, 'manuscript.json'), inCloud)).text);
    const title = (typeof meta?.title === 'string' && meta.title.trim()) || plain(stem);
    return { name: `Undo history of ${title}`, href: `#studio/${stem}` };
  }
  if (top === 'history') {
    const day = parts[1] === 'days' ? /^\d{4}-\d{2}-\d{2}/.exec(stem)?.[0] : null;
    return day ? { name: 'An earlier day', day, href: '#settings/backup' } : { name: 'History', href: '#settings/backup' };
  }
  if (top === 'manuscripts' && parts.length === 3) {
    const meta = json((await read(path.join(base, 'manuscripts', id, 'manuscript.json'), inCloud)).text);
    const title = (typeof meta?.title === 'string' && meta.title.trim()) || plain(id);
    if (parts[2] === 'manuscript.json') return `The chapters of ${title}`;
    const n = Number(/^\d+/.exec(stem)?.[0]);
    if (!n) return null;
    const chapter = Array.isArray(meta?.chapters) ? meta.chapters.find((c) => c?.n === n)?.title : null;
    return chapter ? `${chapter}, in ${title}` : `Chapter ${n} of ${title}`;
  }
  return null;
}
