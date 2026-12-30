// Runs every test file, several at a time, and prints one line each. Full output only for failures.
//   node tests/run.mjs [name ...]   ALEX_TEST_JOBS=<n> changes how many run together (default 4)
//   node tests/run.mjs --list       names what it would run, and runs nothing
//   node tests/run.mjs --repeat 50  runs the selected suites 50 times and reports any flakes
//   node tests/run.mjs --report out.json  writes per-suite run/failure counts and failing check names
// Many worktrees share one computer, so all runs together run at most one suite for every four cores at once
// (ALEX_TEST_PLACES); the others wait for a place.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { failingChecksOf } from '../scripts/sweep-report.mjs';
import { leftUndone } from './helpers/every-check.mjs';
import {
  DEFAULT_BROWSER_PLACES,
  DEFAULT_MAX_COMMIT_RATIO,
  DEFAULT_MIN_FREE_BYTES,
  createResourceGuard,
  createSlotQueue,
  isBrowserSuite,
} from './helpers/run-guard.mjs';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const APP = path.resolve(DIR, '..');
// Helpers, a capture tool, and the one suite that spends real agent calls.
const NOT_TESTS = new Set(['run.mjs', 'ui-harness.mjs', 'ear.mjs', 'ui-capture.mjs', 'ui-summon-live.mjs', 'narrow.mjs']);
let listOnly = false;
let repeat = 1;
let reportPath = '';
const want = [];
for (let i = 2; i < process.argv.length; i++) {
  const arg = process.argv[i];
  if (arg === '--list') listOnly = true;
  else if (arg === '--repeat') {
    const raw = process.argv[++i];
    repeat = Number(raw);
    if (!Number.isInteger(repeat) || repeat < 1) { console.log('--repeat expects a positive integer'); process.exit(2); }
  } else if (arg.startsWith('--repeat=')) {
    const raw = arg.slice('--repeat='.length);
    repeat = Number(raw);
    if (!Number.isInteger(repeat) || repeat < 1) { console.log('--repeat expects a positive integer'); process.exit(2); }
  } else if (arg === '--report') {
    reportPath = process.argv[++i] || '';
    if (!reportPath) { console.log('--report expects a file path'); process.exit(2); }
  } else if (arg.startsWith('--report=')) {
    reportPath = arg.slice('--report='.length);
    if (!reportPath) { console.log('--report expects a file path'); process.exit(2); }
  } else {
    want.push(arg);
  }
}
const timed = new Set(['ui-speed-archive.mjs', 'server-pauses.mjs']);
const all = fs.readdirSync(DIR).filter((f) => f.endsWith('.mjs') && !NOT_TESTS.has(f))
  // Timings need a machine to themselves. Ask for this suite by name.
  .filter((f) => !timed.has(f) || want.includes(f.slice(0, -4)) || want.includes(f))
  .filter((f) => !want.length || want.some((w) => f.includes(w))).sort();
// ALEX_TEST_PART=2/6 runs the second of six parts, as on GitHub, where each part has a machine of its own. The longest
// suites go first, each to the part with least to do. Seconds as measured on GitHub Actions; the rest are guessed from the name.
const SECONDS = {
  'ui-cloisonne-enamel-night': 156, 'ui-murmuration-under-hand': 144, 'ui-cloisonne-enamel': 140,
  'ui-graph-planet-books': 137, 'ui-moves-slow': 137, 'ui-aloud': 133, 'ui-crop-mordant': 133, 'ui-still': 132,
  'ui-errands': 131, 'ui-comes-back-g': 129, 'ui-pictures-smooth-paint': 125, 'ui-graph-nav-c': 122,
  'ui-pictures-smooth': 115, 'ui-small-windows': 114, 'ui-graph-stays': 113, 'ui-graph-stays-d': 113,
  'ui-pictures-asked-b': 110, 'ui-ask': 107, 'ui-crop-legenda': 106, 'ui-graph-nav-b': 105, 'ui-graph-place': 104,
  'ui-graph-past': 103, 'ui-notes': 98, 'ui-evening-by-ear': 97, 'ui-graph-note-names': 97, 'ui-studio-weeks': 97,
  'ui-graph-pace-b': 95, 'ui-left-ways': 94, 'ui-reader-still-a': 94, 'ui-walk-graph': 92, 'ui-first-run': 91,
  'ui-frame': 91, 'ui-explain': 90, 'ui-graph-hands-b': 90, 'ui-graph-pace-c': 90, 'notes-any-name': 89,
  'ui-graph-note-names-c': 89, 'ui-pictures-another': 88, 'ui-graph-planet-pressed': 85, 'ui-only-page': 85,
  'ui-still-themes': 85, 'ui-studio-table': 85, 'ui-graph-moved-apart': 84, 'ui-reader-still-b': 84, 'ui-desk-near': 83,
  'ui-composed-whose': 81, 'ui-graph-hands-d': 80, 'ui-graph-stays-b': 80, 'ui-pictures-kept': 80, 'team-asked': 79,
  'ui-desk-press': 79, 'ui-graph-hands': 78, 'ui-graph-moved-many': 78, 'ui-reader-notes-b': 78, 'ui-reader-notes-c': 78,
  'ui-reader-whole-pages': 78, 'ui-desk-pictures': 77, 'ui-graph-stays-c': 77, 'ui-lazy-startup': 77, 'ui-pictures': 77,
  'ui-reader-notes-e': 77, 'ui-search-passages': 77, 'ui-walk-shell': 77, 'ui-desk-quoting': 76, 'ui-reader-notes-d': 76,
  'ui-writing-stays': 76, 'ui-bars-and-place-home': 75, 'ui-desk-citing': 73, 'ui-graph-hosted-b': 73, 'ui-murmuration': 73,
  'ui-graph-sight': 72, 'ui-reader-back-place': 72, 'ui-graph-hover-web': 71, 'ui-reader-notes': 71, 'ui-comes-back-b': 70,
  'ui-morning': 70, 'ui-two-versions': 70, 'ui-cloisonne-scripts': 69, 'ui-reader-page-a': 69, 'ui-graph-nav-a': 68,
  'ui-studio-b': 67, 'ui-search-places': 66, 'ui-templates': 66, 'data-week-two-computers-6': 65, 'ui-cloisonne-chosen': 65,
  'ui-desk-sources': 65, 'ui-evening': 65, 'ui-morning-marks': 65, 'ui-reader-margin-overlap': 65, 'ui-reader-visit': 65,
  'ui-back-forward': 64, 'ui-pharos-morning': 64, 'ui-shelves-c': 64, 'ui-crop-proof': 63, 'ui-note-back-twice': 63,
  'ui-graph-waits': 62, 'ui-margin-full': 62, 'ui-morning-b': 62, 'ui-pictures-failed': 62, 'ui-reader-book': 62,
  'ui-reader-page-c': 62, 'ui-search-finds': 61, 'ui-studio-c': 61, 'ui-arrange': 60, 'ui-comes-back-c': 60,
  'ui-graph-hands-c': 60, 'ui-notes-kept': 60, 'ui-people': 60, 'ui-proof-folder': 60, 'ui-reader-long': 59, 'ui-two': 59,
  'ui-adding': 58, 'ui-graph-moved': 58, 'ui-graph-foot-and-polish': 57, 'ui-graph-planet-routes': 57,
  'ui-research-follows': 57, 'ui-shelves': 57, 'ui-shelves-f': 57, 'ui-graph-moved-ten': 56, 'ui-graph-names-c': 56,
  'data-week-two-computers-1': 55, 'data-week-two-computers-2': 55, 'data-week-two-computers-3': 55,
  'data-week-two-computers-4': 55, 'data-week-two-computers-5': 55, 'ui-graph-names-many': 55, 'ui-left-nav': 55,
  'ui-daybook': 54, 'ui-graph-sky-aside': 54, 'ui-comes-back-i': 53, 'ui-first-light': 53, 'ui-graph-field-books': 53,
  'ui-graph-years': 53, 'ui-live-changes-d': 53, 'ui-start': 53, 'ui-studio-d': 53, 'ui-waiting': 52, 'ui-guide': 51,
  'ui-reader-openings': 51, 'ui-said-library': 51, 'ui-details': 50, 'ui-moves': 50, 'ui-search': 50, 'ui-studio-blank': 50,
  'ui-agents-see': 49, 'ui-reader-sentence-themes': 49, 'ui-studio-bare': 49, 'ui-text-on-demand': 49,
  'ui-graph-names-nearer': 48, 'ui-library-c': 48, 'ui-word-lookup': 48, 'ui-days-led-to': 47, 'ui-obsidian-everything': 47,
  'team-one-reading': 46, 'ui-comes-back-h': 46, 'ui-composed': 46, 'ui-openings-studio': 46, 'ui-still-waiting': 46,
  'agents-private': 45, 'ui-desk-questions': 45, 'ui-library-b': 45, 'stopped-notes': 44, 'ui-back-forward-no-dup': 44,
  'ui-graph-names': 44, 'ui-movein-themes': 44, 'ui-openings': 44, 'ui-reader-page-b': 44, 'ui-reader-returns': 44,
  'ui-graph-note-names-b': 43, 'ui-graph-pace': 43, 'ui-graph-words': 43, 'ui-live-changes-b': 43, 'ui-reader-pdf': 43,
  'ui-shelves-d': 43, 'ui-a11y': 42, 'ui-flush-pagehide': 42, 'ui-library': 42, 'ui-answer-work': 41, 'ui-book-page': 41,
  'ui-markdown-stays': 41, 'ui-press': 41, 'ui-search-answers': 41, 'ui-theme-proof': 41, 'ui-check-list': 40,
  'ui-desk-bring-in': 40, 'ui-desk-papers': 40, 'ui-desk-suggesting': 40, 'ui-graph-hosted-c': 40, 'ui-live-changes': 40,
  'ui-pictures-wait': 40, 'ui-proposed': 40, 'ui-reader-letters': 40, 'ui-reader-ocr': 40, 'ui-studio': 40, 'ui-target': 40,
  'ui-going-on': 39, 'ui-movein': 39, 'ui-murmuration-near': 39, 'ui-quiet-margin': 39, 'ui-reader-leaf': 39,
  'ui-reader-pictures': 39, 'ui-scholar-evidence': 39, 'ui-studio-plan-slip': 39, 'ui-word-everywhere': 39,
  'ui-escape-and-where': 38, 'ui-month': 38, 'ui-note-follows': 38, 'ui-comes-back-d': 37, 'ui-desk-backup': 37,
  'ui-first-run-adding': 37, 'ui-kept': 37, 'ui-saved-while-writing': 37, 'ui-shelf-colours': 37, 'ui-calibre': 36,
  'ui-desk-table': 36, 'ui-no-swallowed-press': 36, 'ui-reader-end': 36, 'ui-first-run-looks': 35, 'ui-passage-turn': 35,
  'ui-shelves-b': 35, 'ui-studio-pages': 35, 'agents-private-many': 34, 'ui-live-changes-c': 34, 'ui-pharos-stations': 34,
  'ui-rearrange': 34, 'ui-team-noted': 34, 'ui-way-back': 34, 'notes-any-steps': 33, 'ui-agents-own': 33,
  'ui-agents-walk': 33, 'ui-first-run-stopping': 33, 'ui-graph-days': 33, 'ui-graph-scale-polish': 33,
  'ui-mordant-flower': 33, 'ui-said-journey': 33, 'ui-team-several': 33, 'ui-aloud-draft': 32, 'ui-comes-back-a': 32,
  'ui-nothing': 32, 'ui-reader-again': 32, 'ui-team-beside-opening': 32, 'notes-overwrite': 31, 'ui-graph-hosted-a': 31,
  'ui-graph-names-b': 31, 'ui-graph-night': 31, 'ui-larger-letters': 31, 'ui-reader-sentence': 31,
  'ui-studio-close-and-plan': 31, 'ui-unsent': 31, 'ui-writing-days': 31, 'ui-any-name': 30, 'ui-comes-back-e': 30,
  'ui-comes-back-f': 30, 'ui-first-start': 30, 'ui-graph-titles': 30, 'ui-obsidian-canvas': 30, 'ui-walk-reader': 30,
  'look': 29, 'speed-budget': 29, 'studio-draft': 29, 'ui-graph-leave-loading': 29, 'ui-list-in-sight': 29,
  'ui-reader-reopen-speed': 29, 'ui-team-one-reading': 29, 'ui-three': 29, 'obsidian-rehearsal-fixes': 28,
  'ui-bar-faces': 28, 'ui-first-book': 28, 'ui-murmuration-night': 28, 'ui-said-notes': 28, 'ui-said-studio': 28,
  'ui-studio-table-actions': 28, 'reader-set': 27, 'ui-book-page-truth': 27, 'ui-cloisonne-names': 27,
  'ui-left-nav-reader': 27, 'ui-library-one-press': 27, 'ui-people-notes': 27, 'ui-reader-asked': 27, 'ui-reader-page-d': 27,
  'ui-studio-reads': 27, 'ui-your-marks': 27, 'data-copies-private': 26, 'self-check-plain': 26, 'ui-rearrange-answers': 26,
  'ui-rearrange-folded': 26, 'ui-your-reading': 26, 'ui-five-books': 25, 'ui-graph-opens-slowly': 25,
  'ui-notes-backlinks': 25, 'ui-pictures-asked-d': 25, 'ui-pictures-let-go': 25, 'ui-said-reader': 25,
  'ui-studio-drawer': 25, 'ui-faces': 24, 'ui-graph-picture': 24, 'ui-graph-rest-a': 24, 'ui-graph-settings-look': 24,
  'ui-pictures-asked': 24, 'data-cold-index': 23, 'self-check': 23, 'connections-while-writing': 22, 'team-several': 22,
  'self-check-spoiled': 21, 'ui-words': 21, 'studio-editor': 20, 'ui-ask-in-sight': 20, 'ui-walk-themes-a': 20,
  'ui-said-within': 19, 'ui-walk-memory': 19, 'import-security': 18, 'export-pdf-resilience': 17, 'saved-while-moving': 17,
  'data-large-library': 16, 'harness': 16, 'agents-closed-names': 15, 'self-check-books': 15, 'ui-said-choices': 15,
  'durability': 14, 'team-against': 14, 'ui-engine-folder': 14, 'ui-first-day': 14, 'ui-first-weeks': 14,
  'ui-notes-quoted': 14, 'ui-obsidian-embeds': 14, 'ui-pictures-again': 14, 'ui-reader-plate': 14,
  'ui-reader-search-questions': 14, 'ui-reader-words': 14, 'ui-sheet': 14, 'ui-stays-put': 14, 'ui-studio-long': 14,
  'ui-zwischenraum-trash': 14, 'agents-errands': 13, 'connections-candidates': 13, 'data-sync-two-computers': 13,
  'self-check-backups': 13, 'self-check-history': 13, 'ui-agents-models': 13, 'ui-drop-cap-marks': 13, 'ui-engine-wheel': 13,
  'ui-glossa-contents': 13, 'ui-graph-sky-many': 13, 'ui-morning-notes': 13, 'ui-notes-dataview': 13,
  'ui-reader-page-number': 13, 'ui-reading-time': 13, 'ui-studio-fast-roundtrip': 13, 'ui-tacet-ties': 13,
  'ui-web-import': 13, 'agents-conversations': 12, 'agents-gone-wrong': 12, 'agents-rare-names': 12, 'desktop-archives': 12,
  'security': 12, 'seed': 12, 'ui-graph-planet-names': 12, 'ui-names-plain': 12, 'ui-notes-small': 12, 'ui-read-far': 12,
  'ui-reader-goto': 12, 'ui-zwischenraum-days': 12, 'ui-zwischenraum-wall': 12, 'api': 11, 'notes-choose': 11,
  'reader-two-windows': 11, 'server-still': 11, 'ui-agents-days': 11, 'ui-calm-reader': 11, 'ui-fairsheet': 11,
  'ui-films': 11, 'ui-glossa-verses': 11, 'ui-graph-planet-chosen': 11, 'ui-left-out': 11, 'ui-note-sign-word-end': 11,
  'ui-pictures-asked-c': 11, 'ui-reader-blocks': 11, 'ui-reader-reference': 11, 'ui-walk-library': 11, 'ui-walk-studio': 11,
  'ui-walk-themes-b': 11, 'ui-weighed': 11, 'agents-about-you': 10, 'agents-external-mcp': 10, 'ui-agents-limit-private': 10,
  'ui-chapter-notes': 10, 'ui-direction': 10, 'ui-fairsheet-views': 10, 'ui-file-a-note': 10, 'ui-find-earlier-answers': 10,
  'ui-first-shelf': 10, 'ui-from-obsidian': 10, 'ui-lucubration-days': 10, 'ui-lucubration-moon': 10, 'ui-mordant-days': 10,
  'ui-mordant-roots': 10, 'ui-no-agent': 10, 'ui-obsidian-blocks': 10, 'ui-project-skills': 10, 'ui-proof-days': 10,
  'ui-reader-scripts': 10, 'ui-scale': 10, 'ui-shelves-e': 10, 'ui-walk-ask-arrange': 10, 'ui-zwischenraum': 10,
  'agents-going-on': 9, 'data-events': 9, 'export-print-letters': 9, 'names-moved-about': 9, 'notes-moved-outside': 9,
  'starters': 9, 'team-chapter-notes': 9, 'ui-agents-quick': 9, 'ui-all-days': 9, 'ui-first-days': 9,
  'ui-first-line-mark': 9, 'ui-glossa-days': 9, 'ui-habitus': 9, 'ui-lucubration-trash': 9, 'ui-pictures-made': 9,
  'ui-reader-passage': 9, 'ui-small-mends-crop': 9, 'ui-studio-fast-panels-and-jump': 9, 'ui-studio-home': 9,
  'ui-zwischenraum-contents': 9, 'connections-linked-notes': 8, 'data-graph-notes': 8, 'import-pdf-from-right': 8,
  'notes-cells': 8, 'notes-engine': 8, 'notes-followed': 8, 'notes-links-stay': 8, 'scholar-scale': 8, 'ui-any-day': 8,
  'ui-ask-leaf': 8, 'ui-cloisonne-bright': 8, 'ui-daybook-ready': 8, 'ui-evening-reading-gaps': 8, 'ui-fairsheet-years': 8,
  'ui-first-backup': 8, 'ui-graph-rest-b': 8, 'ui-graph-sky-names': 8, 'ui-habitus-folder': 8, 'ui-habitus-trash': 8,
  'ui-lucubration-folder': 8, 'ui-mac-keys': 8, 'ui-mend-existing-auto': 8, 'ui-mordant-trash': 8, 'ui-note-two-programs': 8,
  'ui-notes-move': 8, 'ui-own-marks': 8, 'ui-put-away': 8, 'ui-said-agents': 8, 'ui-tacet-silence': 8,
  'ui-vietnamese-titles': 8, 'bench': 7, 'check': 7, 'data-graph-cache': 7, 'data-two-rules': 7, 'export-page-full': 7,
  'graph-titles-aside': 7, 'import-highlights': 7, 'manuscripts': 7, 'notes-saved-alone': 7, 'ui-about': 7,
  'ui-dress-roundtrip': 7, 'ui-glossa': 7, 'ui-graph-find-answers': 7, 'ui-graph-pixelfield-sheet': 7,
  'ui-graph-planet-sky': 7, 'ui-library-import': 7, 'ui-library-rtl': 7, 'ui-long-pile': 7, 'ui-menu': 7,
  'ui-mordant-folder': 7, 'ui-mordant-studio-vine': 7, 'ui-notes-ctrl-o': 7, 'ui-notes-resume': 7, 'ui-project-rules': 7,
  'ui-reader-marks': 7, 'ui-reader-spread-margins': 7, 'ui-reading-trash': 7, 'ui-said-answers': 7, 'ui-search-names': 7,
  'ui-settings': 7, 'ui-studio-projects': 7, 'ui-tacet-days': 7, 'ui-tags-and-tasks': 7, 'ui-walk-mends': 7,
  'agents-every-prompt': 6, 'agents-former-names-again': 6, 'connections-look': 6, 'export-one-chapter': 6,
  'export-preview': 6, 'export-printed-book': 6, 'graph-real': 6, 'import-kindle': 6, 'notes-inner-folder': 6,
  'notes-outline': 6, 'self-check-gone': 6, 'ui-calm-overlay': 6, 'ui-calm-shell': 6, 'ui-copy-citation': 6,
  'ui-day-after-move': 6, 'ui-engine-days': 6, 'ui-graph-programs': 6, 'ui-knows-line': 6, 'ui-lucubration': 6,
  'ui-margin-show-question': 6, 'ui-mentions': 6, 'ui-notes-properties': 6, 'ui-search-nearest': 6, 'data-history-names': 5,
  'data-whose-change': 5, 'export-tables': 5, 'notes-api': 5, 'studio-footnotes': 5, 'suggestions': 5,
  'ui-a11y-foundation': 5, 'ui-details-crop': 5, 'ui-fairsheet-days': 5, 'ui-habitus-page': 5, 'ui-high-contrast': 5,
  'ui-legenda-shelf': 5, 'ui-library-byshelf': 5, 'ui-mordant-offered': 5, 'ui-notes-cast': 5, 'ui-notes-tree': 5,
  'ui-obsidian-math-mermaid': 5, 'ui-page-ranges': 5, 'ui-selvedge': 5, 'ui-studio-ask-and-drawer-foot': 5,
  'ui-studio-beside-folders': 5, 'ui-studio-fast-ask': 5, 'agents-rearrange': 4, 'agents-two': 4,
  'data-history-restore-safety': 4, 'export-pdf': 4, 'land': 4, 'mordant-shelf': 4, 'ui-ask-block-numbers': 4,
  'ui-first-day-mends': 4, 'ui-graph-field-letters': 4, 'ui-last-line-seen': 4, 'ui-legenda': 4, 'ui-marks-of-a-day': 4,
  'ui-notes-rename-fast': 4, 'ui-nowhere': 4, 'ui-reading-sitting': 4, 'ui-selvedge-cloth': 4, 'ui-selvedge-notes': 4,
  'ui-tacet': 4, 'ui-ask-box': 3, 'ui-morning-last-words': 3, 'ui-movein-found': 3, 'ui-movein-templates': 3,
  'ui-obsidian-names': 3, 'ui-pharos-scene': 3, 'ui-reader-opening': 3, 'ui-reader-readings': 3, 'ui-reading-brief': 3,
  'ui-redrawn-place': 3, 'ui-search-recall': 3, 'ui-formula': 2, 'ui-chosen': 1, 'ui-note-headings': 1,
  'ui-theme-details': 1,
};
const cost = (f) => SECONDS[f.slice(0, -4)] || (f.startsWith('ui-') ? 20 : 2);
const [, part, parts] = (/^(\d{1,2})\/(\d{1,2})$/.exec(process.env.ALEX_TEST_PART || '1/1') || []).map(Number);
if (!(part >= 1 && part <= parts)) { console.log('ALEX_TEST_PART looks like 2/4'); process.exit(2); }
const deal = Array.from({ length: parts }, () => ({ sum: 0, suites: [] }));
// Halves of one suite want the same things of a machine, so they go to different ones while others have about as little to do.
const parent = (f) => f.slice(0, -4).replace(/-[^-]*$/, ''), kin = (a, b) => (parent(a) === parent(b) && parent(a) !== 'ui') || parent(a) === b.slice(0, -4) || parent(b) === a.slice(0, -4);
const full = (part, f) => part.sum + (part.suites.some((g) => kin(f, g)) ? 40 : 0);
for (const f of all.sort((a, b) => cost(b) - cost(a) || (a < b ? -1 : 1))) { const least = deal.reduce((x, y) => (full(y, f) < full(x, f) ? y : x)); least.sum += cost(f); least.suites.push(f); }
const { suites } = deal[part - 1];
if (listOnly) { console.log(suites.join('\n')); process.exit(0); }

// A place is a file naming the run that holds it, for as long as one suite takes. One left behind by a run that has
// gone, or older than a suite may take, is free, so a wait always ends.
const LONGEST = 300000;
const generalPlaces = createSlotQueue({
  dir: process.env.ALEX_TEST_PLACES_DIR || path.join(os.tmpdir(), 'alexandria-test-places'),
  limit: Math.max(1, Number(process.env.ALEX_TEST_PLACES) || Math.max(4, Math.round(os.cpus().length / 4))),
  staleMs: LONGEST + 60000,
  label: 'suites',
});
const browserPlaces = createSlotQueue({
  dir: process.env.ALEX_TEST_BROWSER_PLACES_DIR || path.join(os.tmpdir(), 'alexandria-browser-places'),
  limit: Math.max(1, Number(process.env.ALEX_TEST_BROWSER_PLACES) || DEFAULT_BROWSER_PLACES),
  staleMs: LONGEST + 60000,
  label: 'browser suites',
});
const hasMinFree = process.env.ALEX_TEST_MIN_FREE_GB !== undefined && process.env.ALEX_TEST_MIN_FREE_GB !== '';
const minFreeEnv = hasMinFree ? Number(process.env.ALEX_TEST_MIN_FREE_GB) : NaN;
const hasMaxCommit = process.env.ALEX_TEST_MAX_COMMIT_PCT !== undefined && process.env.ALEX_TEST_MAX_COMMIT_PCT !== '';
const maxCommitEnv = hasMaxCommit ? Number(process.env.ALEX_TEST_MAX_COMMIT_PCT) : NaN;
const hasMaxWait = process.env.ALEX_TEST_MAX_WAIT_MS !== undefined && process.env.ALEX_TEST_MAX_WAIT_MS !== '';
const maxWaitEnv = hasMaxWait ? Number(process.env.ALEX_TEST_MAX_WAIT_MS) : NaN;
const resourceGuard = createResourceGuard({
  minFreeBytes: Number.isFinite(minFreeEnv) && minFreeEnv >= 0
    ? Math.round(minFreeEnv * 1024 ** 3)
    : Math.min(DEFAULT_MIN_FREE_BYTES, Math.floor(os.totalmem() * 0.5)),
  maxCommitRatio: Number.isFinite(maxCommitEnv) && maxCommitEnv >= 0
    ? maxCommitEnv / 100
    : DEFAULT_MAX_COMMIT_RATIO,
  ...(Number.isFinite(maxWaitEnv) && maxWaitEnv > 0 ? { maxWaitMs: maxWaitEnv } : {}),
});
const releasePlaces = () => { browserPlaces.releaseAll(); generalPlaces.releaseAll(); resourceGuard.stopSampling(); };
process.on('exit', releasePlaces);
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { releasePlaces(); process.exit(sig === 'SIGINT' ? 130 : 143); });
if (!process.env.CI) resourceGuard.startSampling();

const seeded = spawnSync(process.execPath, [path.join(APP, 'scripts', 'seed.mjs')], { encoding: 'utf8' });
if (seeded.status !== 0) { console.log(seeded.stdout + seeded.stderr); process.exit(1); }

const run = (file, round = 1) => new Promise((resolve) => {
  const t = Date.now(); let out = '';
  const p = spawn(process.execPath, [path.join(DIR, file)], { cwd: APP });
  p.stdout.on('data', (d) => { out += d; }); p.stderr.on('data', (d) => { out += d; });
  const timer = setTimeout(() => {
    out += '\nTimed out after 5 minutes.\n';
    try { p.kill(); } catch {}
    setTimeout(() => { try { p.kill('SIGKILL'); } catch {} }, 5000).unref();
  }, LONGEST);
  p.on('close', (code) => { clearTimeout(timer);
    const ms = Date.now() - t;
    let ok = code === 0 && !/^FAIL[: ]/m.test(out);
    const undone = ok ? leftUndone(fs.readFileSync(path.join(DIR, file), 'utf8'), out) : [];
    if (undone.length) {
      ok = false;
      out += undone.map((what) => `\nFAIL: did not run: ${what}`).join('');
    }
    if (repeat === 1 || !ok) {
      const prefix = repeat > 1 ? `[${round}/${repeat}] ` : '';
      console.log(`${ok ? 'ok  ' : 'FAIL'} ${prefix}${file} ${(ms / 1000).toFixed(1)}s`);
      if (!ok || timed.has(file)) console.log(out.trim());
    }
    resolve({ ok, ms, failingChecks: ok ? [] : failingChecksOf(out, code) }); });
});

const jobs = Math.max(1, Number(process.env.ALEX_TEST_JOBS) || 4);
let failed = 0;
const stats = new Map(suites.map((f) => [f, { passes: 0, fails: 0, sumMs: 0, maxMs: 0, failingChecks: Object.create(null) }]));

function writeReport() {
  if (!reportPath) return;
  const abs = path.resolve(reportPath);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  const payload = {
    part: `${part}/${parts}`,
    repeat,
    suites: [...stats.entries()].map(([suite, s]) => ({
      suite,
      runs: s.passes + s.fails,
      failures: s.fails,
      failingChecks: { ...s.failingChecks },
    })),
  };
  const tmp = `${abs}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(payload, null, 2) + '\n', 'utf8');
  fs.renameSync(tmp, abs);
}

for (let round = 1; round <= repeat; round++) {
  const queue = suites.slice();
  const worker = async () => {
    while (queue.length) {
      const file = queue.shift();
      let browserPlace = null;
      let place = null;
      try {
        if (!process.env.CI) {
          if (isBrowserSuite(file, DIR)) browserPlace = await browserPlaces.acquire();
          place = await generalPlaces.acquire();
          await resourceGuard.waitForResources();
        }
        const { ok, ms, failingChecks } = await run(file, round);
        const st = stats.get(file);
        st.sumMs += ms;
        if (ms > st.maxMs) st.maxMs = ms;
        if (ok) st.passes++;
        else {
          st.fails++;
          failed++;
          for (const name of failingChecks) st.failingChecks[name] = (st.failingChecks[name] || 0) + 1;
        }
        writeReport();
      } finally {
        if (place) generalPlaces.release(place);
        if (browserPlace) browserPlaces.release(browserPlace);
      }
    }
  };
  await Promise.all(Array.from({ length: jobs }, worker));
  if (repeat > 1) {
    const roundFails = [...stats.values()].reduce((n, s) => n + s.fails, 0);
    console.log(`round ${round}/${repeat} complete (total failures so far: ${roundFails})`);
  }
}
writeReport();

if (repeat > 1) {
  for (const [f, s] of stats.entries()) {
    const total = s.passes + s.fails;
    const tag = s.fails === 0 ? 'ok   ' : (s.passes === 0 ? 'FAIL ' : 'FLAKY');
    const avg = (s.sumMs / total / 1000).toFixed(1);
    const max = (s.maxMs / 1000).toFixed(1);
    console.log(`${tag} ${f} ${s.passes}/${total} (avg ${avg}s, max ${max}s)`);
  }
  console.log(`${suites.length} suites x ${repeat} runs (${suites.length * repeat} total), failed: ${failed}`);
} else {
  console.log(`${suites.length} suites, failed: ${failed}`);
}
process.exit(failed ? 1 : 0);
