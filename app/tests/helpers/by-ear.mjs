// The tables of docs/BY-EAR.md: what is pressed and what is heard. The suite ui-said-journey walks them in a browser, and
// scripts/aloud.mjs with a real screen reader. A row is | key or “words” | what a screen reader said | what the page gives |;
// the middle one may be missing.
import { createSampleEpub, importEpubApi } from '../ui-harness.mjs';

export const PAGE = new URL('../../docs/BY-EAR.md', import.meta.url);
const NAMES = { Ctrl: 'Control', Esc: 'Escape', '↓': 'ArrowDown', '↑': 'ArrowUp', '→': 'ArrowRight', '←': 'ArrowLeft' };
/** A key as it is written on the page, as Playwright calls it. */
export const keyOf = (k) => k.replace('Page ↑', 'PageUp').replace('Page ↓', 'PageDown').split(' ').map((x) => NAMES[x] || (/^[A-Z]$/.test(x) ? x.toLowerCase() : x)).join('+');

/** Every row, in order. A line of a table that cannot be read is a fault: passed over, it would never be checked. */
export function rowsOf(text) {
  const rows = [], lines = text.split('\n'); let part = '';
  lines.forEach((line, at) => {
    if (line.startsWith('## ')) part = line.slice(3).trim();
    if (!line.trimStart().startsWith('|') || /^\|( -+ \|)+$/.test(line) || line.startsWith('| You press |')) return;
    const cells = /^\| .* \|$/.test(line) ? line.slice(2, -2).split(' | ') : [], pressed = /^(?:`(.+)`|“(.+)”)$/.exec(cells[0] || '');
    if (!pressed || cells.length < 2 || cells.length > 3) throw new Error(`Line ${at + 1} of the page cannot be read: ${line}`);
    rows.push({ at, part, key: pressed[1], words: pressed[2], pressed: cells[0], told: cells.at(-1), read: cells.length > 2 ? cells[1] : null });
  });
  if (!rows.length) throw new Error('There is not one row on the page');
  return rows;
}
export const lineOf = (r) => '| ' + [r.pressed, ...(r.read == null ? [] : [r.read]), r.told].join(' | ') + ' |';
export const heardAs = (lines) => lines.map((x) => x.replace(/^¶ /, '')).join(' / ') || '(nothing)';
/** The one book the page tells of. */
export const bringBook = (srv) => importEpubApi(srv.baseUrl, createSampleEpub({ title: 'The Northern Soundings', author: 'Clara Fenwick', year: '1894' }), 'soundings.epub');
