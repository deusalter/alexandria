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
  'ui-ask': 247, 'ui-murmuration-under-hand': 201, 'ui-graph-planet-routes': 185, 'ui-graph-nav-d': 167,
  'ui-graph-nav-c': 139, 'ui-graph-note-names': 135, 'ui-first-light': 133, 'ui-frame': 133, 'ui-graph-place': 133,
  'ui-reader-bar-first-press': 130, 'ui-reader-bar-first-press-b': 122, 'ui-murmuration-near': 119,
  'ui-flush-pagehide': 114, 'ui-pharos-keep': 113, 'ui-pharos-morning': 113, 'ui-desk-near': 112, 'ui-bar-hover': 111,
  'notes-any-name': 110, 'ui-small-windows': 110, 'ui-comes-back-g': 106, 'ui-team-asked': 106, 'ui-explain': 105,
  'ui-reader-notes-e': 102, 'ui-reader-pages-hold-release': 102, 'ui-said-reader': 101, 'ui-desk-citing': 95,
  'ui-pharos-keep-books': 95, 'ui-studio-b': 91, 'ui-trackpad': 91, 'ui-graph-names-b': 89, 'ui-graph-words': 89,
  'ui-any-name': 88, 'ui-any-name-b': 88, 'ui-graph-foot-and-polish': 87, 'ui-graph-moved-ten': 87, 'ui-mac-lights': 87,
  'ui-only-page': 87, 'ui-graph-atlas-a': 86, 'data-week-two-computers-6': 85, 'ui-writing-stays': 85, 'ui-graph-stays': 84,
  'ui-graph-stays-c': 84, 'ui-still-b': 84, 'ui-graph-pace-b': 83, 'ui-studio-weeks': 83, 'ui-graph-moved': 82,
  'ui-graph-planet-books': 82, 'ui-reader-notes': 82, 'ui-reader-notes-d': 82, 'ui-desk-quoting': 81,
  'ui-reader-page-a': 81, 'ui-crop-legenda': 80, 'ui-graph-hands-b': 80, 'ui-graph-note-names-c': 80,
  'team-one-reading': 78, 'ui-aloud': 78, 'ui-two': 78, 'ui-graph-moved-many': 77, 'ui-graph-planet-pressed': 77,
  'ui-notes-kept': 77, 'ui-graph-names': 76, 'ui-left-nav': 76, 'ui-reader-still-b': 76, 'ui-graph-nav-a': 75,
  'ui-graph-sky-aside': 75, 'ui-pictures-smooth-paint': 75, 'ui-reader-page-c': 75, 'ui-search-passages': 75,
  'ui-desk-pictures': 74, 'ui-agents-see': 73, 'ui-cloisonne-enamel': 73, 'ui-cloisonne-enamel-night': 73,
  'ui-lazy-startup': 73, 'ui-notes': 73, 'ui-graph-hosted-b': 72, 'ui-morning-b': 72, 'ui-crop-whole-mordant-b': 71,
  'ui-graph-pace': 71, 'ui-daybook': 70, 'ui-murmuration': 70, 'ui-people': 70, 'ui-reader-long': 70,
  'ui-reader-returns': 70, 'ui-graph-atlas-shared': 69, 'ui-pictures-smooth': 69, 'ui-composed': 68,
  'ui-composed-whose-b': 68, 'ui-crop-mordant-night': 68, 'ui-still-themes': 68, 'ui-evening-by-ear': 67,
  'ui-margin-full': 67, 'ui-moves-slow': 67, 'ui-reader-page-b': 67, 'ui-shelves-clear': 67, 'ui-two-versions': 67, 'ui-errands': 66,
  'ui-graph-planet-ring': 66, 'ui-library-one-press': 66, 'ui-reader-whole-pages': 66, 'ui-studio-d': 66,
  'ui-back-forward': 65, 'ui-composed-whose': 65, 'ui-graph-hosted-d': 65, 'ui-reader-margin-overlap': 65,
  'ui-still-themes-b': 65, 'ui-studio': 65, 'ui-crop-proof': 64, 'ui-reader-visit': 64, 'ui-first-run': 63,
  'ui-graph-names-c': 63, 'ui-murmuration-under-hand-b': 63, 'ui-note-back-twice': 63, 'ui-scholar-evidence': 63,
  'ui-desk-press': 62, 'ui-graph-atlas-live': 62, 'ui-waiting': 62, 'ui-a11y': 61, 'ui-cloisonne-chosen': 61,
  'ui-comes-back-b': 61, 'ui-reader-back-place': 61, 'ui-studio-table': 61, 'ui-graph-nav-b': 60,
  'ui-pharos-keep-books-b': 60, 'ui-pictures-let-go': 60, 'ui-reader-leaf': 60, 'ui-still': 60, 'ui-check-list': 59,
  'ui-moves': 59, 'ui-studio-blank': 59, 'ui-team-one-reading': 59, 'ui-crop-mordant': 58, 'ui-first-run-adding': 58,
  'ui-live-changes-d': 58, 'ui-openings': 58, 'ui-reader-pictures': 58, 'ui-desk-backup': 57, 'ui-pharos-stations': 57,
  'ui-start': 57, 'stopped-notes': 56, 'ui-arrange': 56, 'ui-desk-bring-in': 56, 'ui-templates': 56, 'ui-comes-back-c': 55,
  'ui-graph-atlas-land-menu': 55, 'ui-graph-field-books': 55, 'ui-graph-stays-d': 55, 'ui-evening': 54,
  'ui-peek-still-page': 54, 'ui-reader-notes-c': 54, 'ui-desk-sources': 53, 'ui-live-changes-b': 53, 'ui-proof-folder': 53, 'ui-search-finds': 53,
  'ui-bars-and-place-home': 52, 'ui-morning': 52, 'ui-quiet-margin': 52, 'ui-reader-still-a': 52, 'ui-studio-bare': 52,
  'ui-reader-book': 51, 'ui-reader-open-book-default': 32, 'ui-search-answers': 51, 'agents-closed-names': 50, 'ui-graph-leave-loading': 50, 'ui-month': 50,
  'ui-answer-work': 49, 'ui-crop-whole-proof-b': 49, 'ui-days-led-to': 49, 'ui-graph-past': 49, 'ui-graph-waits': 49,
  'self-check-books': 48, 'ui-adding': 48, 'ui-folded-corner-a': 48, 'ui-graph-scale-polish': 48, 'ui-left-ways': 48, 'ui-desk-questions': 47,
  'ui-graph-sight': 47, 'ui-note-follows': 47, 'notes-any-steps': 46, 'ui-desk-suggesting': 46, 'ui-first-run-stopping': 46,
  'ui-press': 46, 'ui-proposed': 46, 'ui-rail-reader-tabs': 46, 'ui-calibre': 45, 'ui-comes-back-d': 45, 'ui-library-b': 45,
  'ui-research-follows': 45, 'data-two-rules': 44, 'ui-graph-hosted-c': 44, 'ui-reader-openings': 44,
  'ui-saved-while-writing': 44, 'ui-your-reading': 44, 'ui-comes-back-h': 43, 'ui-graph-moved-apart': 43,
  'ui-obsidian-everything': 43, 'ui-first-book': 42, 'ui-live-changes': 42, 'ui-search-places': 42, 'ui-walk-graph': 42,
  'ui-walk-reader': 42, 'ui-comes-back-i': 41, 'ui-crop-whole-legenda-b': 41, 'ui-details': 41, 'ui-first-run-looks': 41,
  'ui-graph-days': 41, 'ui-graph-note-names-b': 41, 'ui-note-merge-typing': 41, 'data-week-two-computers-2': 40,
  'data-week-two-computers-3': 40, 'ui-desk-papers': 40, 'ui-going-on': 40, 'ui-graph-small': 40, 'ui-graph-stays-b': 40,
  'ui-live-changes-c': 40, 'ui-movein-themes': 40, 'ui-reader-sentence': 40, 'agents-private': 39,
  'data-copies-private': 39, 'ui-reader-letters': 39, 'ui-team-noted': 39, 'ui-walk-ask-arrange': 39,
  'ui-markdown-stays': 38, 'ui-search': 38, 'ui-still-waiting': 38, 'agents-private-many': 37, 'ui-graph-titles': 37,
  'ui-nothing': 37, 'ui-pictures-kept': 37, 'ui-reader-notes-b': 37, 'ui-rearrange': 37, 'ui-said-library': 37,
  'obsidian-rehearsal-fixes': 36, 'ui-aloud-draft': 36, 'ui-cloisonne-near': 36, 'ui-graph-hosted-a': 36,
  'ui-murmuration-night': 36, 'ui-text-on-demand': 36, 'ui-try-on-page': 36, 'ui-word-lookup': 36, 'ui-writing-days': 36,
  'ui-comes-back-f': 35, 'ui-crop-whole-legenda-a': 35, 'ui-graph-hands-c': 35, 'ui-library-c': 35, 'ui-pictures-asked': 35,
  'ui-pictures-failed': 35, 'ui-reader-again': 35, 'ui-rearrange-answers': 35, 'ui-shelves': 35, 'ui-theme-proof': 35,
  'data-week-two-computers-4': 34, 'ui-comes-back-e': 34, 'ui-crop-whole-mordant-c': 34, 'ui-folded-corner-b': 34, 'ui-kept': 34,
  'ui-murmuration-many': 34, 'ui-no-swallowed-press': 34, 'ui-obsidian-canvas': 34, 'ui-studio-c': 34, 'ui-tacet-days': 34,
  'ui-left-nav-heavy': 33, 'ui-said-studio': 33, 'ui-studio-close-and-plan': 33, 'ui-studio-table-actions': 33,
  'ui-team-several': 33, 'notes-overwrite': 32, 'studio-draft': 32, 'ui-guide': 32, 'ui-left-nav-reader': 32,
  'ui-reader-asked': 32, 'ui-reader-page-d': 32, 'ui-rearrange-folded': 32, 'ui-back-forward-no-dup': 31,
  'ui-graph-direct-folders': 31, 'ui-graph-names-many': 31, 'ui-graph-nav-e': 31, 'ui-margin-brim': 31, 'ui-movein': 31,
  'ui-names': 31, 'data-week-two-computers-5': 30, 'ui-book-page-truth': 30, 'ui-crop-whole-proof-a': 30,
  'ui-margin-polish': 30, 'ui-notes-drop-picture': 30, 'ui-studio-plan-slip': 30, 'studio-editor': 29, letters: 12, 'ui-letters-page': 12, 'team-asked': 29,
  'ui-crop-whole-mordant-a': 29, 'ui-pictures': 29, 'ui-pictures-asked-b': 29, 'ui-print': 29,
  'ui-reader-margin-polish': 29, 'ui-cloisonne-names': 28, 'ui-five-books': 28, 'ui-graph-night': 28,
  'ui-pictures-another': 28, 'ui-reader-plate': 28, 'ui-reader-sentence-themes': 28, 'ui-said-journey': 28,
  'ui-typefaces': 28, 'ui-zwischenraum-wall': 28, 'data-week-two-computers-1': 27, 'desktop-archives': 27,
  'self-check-plain': 27, 'ui-agents-own': 27, 'ui-bar-faces': 27, 'ui-graph-hands': 27, 'ui-notes-small': 27,
  'ui-openings-studio': 27, 'ui-passage-turn': 27, 'ui-said-within': 27, 'ui-target': 27, 'ui-note-old-name': 26,
  'ui-notes-in-ask': 26, 'ui-pictures-wait': 26, 'ui-said-notes': 26, 'ui-studio-selection-bar': 26, 'ui-unsent': 26,
  'ui-ask-in-sight': 25, 'ui-graph-atlas-b': 25, 'ui-graph-settings-look': 25, 'ui-margin-followup-case': 25,
  'ui-mentions': 25, 'ui-reader-pdf': 25, 'ui-studio-fast-panels-and-jump': 25,
  'ui-team-beside-opening': 25, 'ui-words': 25, 'harness': 24, 'reader-set': 24, 'security': 24, 'speed-budget': 24,
  'ui-comes-back-a': 24, 'ui-first-start': 24, 'ui-graph-atlas-names': 24, 'ui-library-passage': 24, 'ui-shelves-b': 24,
  'look': 23, 'ui-cloisonne-scripts': 23, 'ui-day-in-sight': 23, 'ui-desk-table': 23, 'ui-notes-drag-end': 23,
  'ui-notes-tree-keyboard': 23, 'ui-shelf-colours': 23, 'ui-walk-memory': 23, 'ui-work-panel-buttons': 23, 'self-check': 22,
  'ui-agents-walk': 22, 'ui-graph-hover-web': 22, 'ui-library': 22, 'ui-list-in-sight': 22, 'ui-notes-split': 22, 'ui-reading-time': 22,
  'ui-shelves-d': 22, 'ui-studio-reads': 22, 'ui-studio-switcher': 22, 'ui-agents-quick': 21, 'ui-engine-folder': 21,
  'ui-graph-rest-a': 21, 'ui-legenda-contents': 21, 'ui-met-so-far': 21, 'ui-mouse-errands': 21, 'ui-notes-quoted': 21,
  'ui-reader-reopen-speed': 21, 'ui-walk-shell': 21, 'ui-walk-themes-a': 21, 'names-moved-about': 20, 'ui-ask-markdown': 20, 'seed': 19,
  'team-several': 19, 'ui-agents-yours': 19, 'ui-book-page': 19, 'ui-cited': 19, 'ui-glossa-verses': 19,
  'ui-habitus-days': 19, 'ui-legenda-folder': 19, 'ui-people-notes': 19, 'ui-read-far': 19, 'ui-shelves-c': 19,
  'self-check-history': 18, 'self-check-spoiled': 18, 'ui-agents-days': 18, 'ui-graph-picture': 18, 'ui-graph-sky-many': 18,
  'ui-graph-years': 18, 'ui-habitus': 18, 'ui-morning-notes': 18, 'ui-notes-drawings': 18, 'ui-reader-end': 18,
  'ui-sheet': 18, 'ui-weighed': 18, 'agents-about-you': 17, 'connections-candidates': 17, 'data-cold-index': 17,
  'data-settings-first-start': 17, 'durability': 17, 'export-pdf-resilience': 17, 'ui-first-page': 17,
  'ui-glossa-folder': 17, 'ui-keyboard-stays': 17, 'ui-left-out': 17, 'ui-notes-resume': 17, 'ui-reader-goto': 17,
  'ui-shown-later': 17, 'ui-studio-drawer': 17, 'ui-three': 17, 'ui-way-back': 17, 'ui-zwischenraum-contents': 17,
  'agents-rare-names': 16, 'data-large-library': 16, 'import-security': 16, 'notes-moved-outside': 16, 'ui-ask-leaf': 16,
  'ui-drop-cap-marks': 16, 'ui-faces': 16, 'ui-fairsheet-years': 16, 'ui-first-backup': 16, 'ui-mac-keys': 16,
  'ui-said-choices': 16, 'ui-search-sheet': 16, 'ui-studio-format-bar': 16, 'ui-tacet-ties': 16, 'ui-tacet-values': 16,
  'ui-zwischenraum-days': 16, 'agents-errands': 15, 'saved-while-moving': 15, 'ui-all-days': 15, 'ui-book-evenings': 15,
  'ui-evening-reading-gaps': 15, 'ui-found-headings': 15, 'ui-larger-letters': 15, 'ui-mordant-roots': 15,
  'ui-obsidian-embeds': 15, 'ui-search-vault': 15, 'ui-studio-long': 15, 'ui-walk-themes-b': 15,
  'data-sync-two-computers': 14, 'notes-links-stay': 14, 'self-check-backups': 14, 'team-against': 14, 'ui-calm-reader': 14,
  'ui-direction': 14, 'ui-engine-moons': 14, 'ui-first-days': 14, 'ui-from-obsidian': 14, 'ui-graph-planet-chosen': 14,
  'ui-margin-scale-resize': 14, 'ui-mordant-sheets': 14, 'ui-pictures-asked-c': 14, 'ui-proof-days': 14, 'ui-reader-foot-ribbon': 14, 'ui-settings': 14,
  'ui-shelves-e': 14, 'ui-shelves-f': 14, 'ui-walk-mends': 14, 'ui-your-marks': 14, 'agents-gone-wrong': 13, 'starters': 13,
  'ui-about': 13, 'ui-book-questions': 13, 'ui-graph-rest-b': 13, 'ui-legenda-days': 13, 'ui-lucubration': 13,
  'ui-menu': 13, 'ui-mordant-flower': 13, 'ui-mordant-folder': 13, 'ui-morning-marks': 13, 'ui-names-plain': 13,
  'ui-notes-tree': 13, 'ui-own-marks': 13, 'ui-put-away': 13, 'ui-reader-stanzas': 13, 'ui-shelves-nav': 13,
  'ui-studio-home': 13, 'ui-walk-library': 13, 'ui-web-import': 13, 'agents-conversations': 12, 'agents-writer-files': 12,
  'export-print-letters': 12, 'notes-engine': 12, 'ui-dress-roundtrip': 12, 'ui-engine-wheel': 12, 'ui-first-day': 12,
  'ui-first-line-mark': 12, 'ui-first-weeks': 12, 'ui-graph-person-one-point': 12, 'ui-library-import': 12,
  'ui-marks-of-a-day': 12, 'ui-reader-menu': 12, 'ui-selvedge-ages': 12, 'ui-stays-put': 12, 'ui-studio-projects': 12, 'ui-studio-projects-many': 20, 'ui-studio-strip': 8,
  'ui-studio-stray': 12, 'ui-tags-and-tasks': 12, 'ui-word-contraction': 12, 'ui-zwischenraum': 12,
  'ui-zwischenraum-trash': 12, 'connections-linked-notes': 11, 'import-highlights': 11, 'reader-two-windows': 11,
  'ui-agents-limit-private': 11, 'ui-any-day': 11, 'ui-chapter-notes': 11, 'ui-cloisonne-bright': 11, 'ui-file-a-note': 11,
  'ui-films': 11, 'ui-first-folder': 11, 'ui-graph-hands-d': 11, 'ui-graph-opens-slowly': 11, 'ui-habitus-folder': 11,
  'ui-mordant-knows-contrast': 11, 'ui-mordant-trash': 11, 'ui-note-two-programs': 11, 'ui-notes-move': 11,
  'ui-pictures-asked-d': 11, 'ui-pictures-made': 11, 'ui-reader-blocks': 11, 'ui-reader-scripts': 11, 'ui-scale': 11,
  'ui-selvedge-days': 11, 'ui-studio-fast-roundtrip': 11, 'ui-tacet': 11, 'agents-earlier-turns-now': 10, 'agents-going-on': 10, 'agents-two': 10,
  'api': 10, 'book-headings': 10, 'connections-while-writing': 10, 'data-events': 10, 'data-graph-notes': 10,
  'manuscripts': 10, 'ui-first-day-0212': 10, 'ui-first-shelf': 10, 'ui-glossa-contents': 10, 'ui-half-a-screen': 10,
  'ui-lucubration-trash': 10, 'ui-no-agent': 10, 'ui-note-acts-clear': 10, 'ui-page-num-proof-cross': 10,
  'ui-pictures-again': 10, 'ui-project-skills': 10, 'ui-reader-marks': 10, 'ui-reader-ocr': 10, 'ui-reader-words': 10,
  'ui-search-small': 10, 'ui-tacet-silence': 10, 'ui-walk-studio': 10, 'agents-former-names-again': 9, 'graph-real': 9,
  'import-kindle': 9, 'notes-choose': 9, 'ui-calm-shell': 9, 'ui-copy-citation': 9, 'ui-engine-days': 9,
  'ui-fairsheet-views': 9, 'ui-graph-pace-c': 9, 'ui-graph-planet-sky': 9, 'ui-lucubration-days': 9, 'ui-mordant-days': 9,
  'ui-notes-backlinks': 9, 'ui-notes-dataview': 9, 'ui-reader-odd-last-opening': 9, 'ui-reader-page-number': 9,
  'ui-search-nearest': 9, 'ui-selvedge-cloth': 9, 'ui-small-mends-crop': 9, 'agents-external-mcp': 8, 'check': 8,
  'data-history-stories': 8, 'export-preview': 8, 'graph-titles-aside': 8, 'names-two-spellings': 8, 'notes-followed': 8,
  'notes-inner-folder': 8, 'notes-saved-alone': 8, 'self-check-gone': 8, 'team-chapter-notes': 8, 'ui-daybook-ready': 8,
  'ui-first-day-mends': 8, 'ui-glossa-days': 8, 'ui-graph-programs': 8, 'ui-knows-line': 8, 'ui-library-shelf-leaks': 8,
  'ui-lucubration-folder': 8, 'ui-notes-ctrl-o': 8, 'ui-said-answers': 8, 'ui-selvedge-notes': 8, 'ui-vietnamese-titles': 8,
  'agents-explain': 7, 'export-page-full': 7, 'export-printed-book': 7, 'import-left-out': 7, 'import-mend-undo-200': 7,
  'notes-api': 7, 'ui-day-after-move': 7, 'ui-fairsheet': 7, 'ui-find-earlier-answers': 7, 'ui-graph-sky-names': 7,
  'ui-live-state-sync': 7, 'ui-mend-existing-auto': 7, 'ui-note-sign-word-end': 7, 'ui-notes-link-hover': 7,
  'ui-notes-properties': 7, 'ui-nowhere': 7, 'ui-reader-opening': 7, 'ui-reader-pages-toggle-place': 7,
  'ui-reader-reference': 7, 'ui-search-names': 7, 'ui-search-recall': 7, 'ui-studio-ask-and-drawer-foot': 7,
  'ui-writing-editor-fixes': 7, 'ui-your-reading-chapters-and-finished': 7, 'agents-book-left-out': 6, 'bench': 6,
  'data-comes-back-closed': 6, 'data-history-names': 6, 'data-search': 6, 'data-whose-change': 6, 'export-one-chapter': 6,
  'export-pdf': 6, 'import-epub': 6, 'import-pdf-from-right': 6, 'stopped-restore': 6, 'suggestions': 6,
  'ui-calm-overlay': 6, 'ui-fairsheet-days': 6, 'ui-graph-find-answers': 6, 'ui-graph-first-open': 6, 'ui-habitus-page': 6,
  'ui-legenda': 6, 'ui-library-byshelf': 6, 'ui-library-rtl': 6, 'ui-lucubration-moon': 6, 'ui-margin-folded-lines': 6,
  'ui-margin-show-question': 6, 'ui-movein-templates': 6, 'ui-notes-code-files': 6, 'ui-obsidian-blocks': 6,
  'ui-obsidian-math-mermaid': 6, 'ui-pharos-scene': 6, 'ui-reader-search-questions': 6, 'ui-reading-brief': 6,
  'ui-reading-sitting': 6, 'ui-said-agents': 6, 'ui-same-name-search': 6, 'ui-selvedge': 6,
  'agents-knows-across-restarts': 5, 'connections-look': 5, 'data-first-days': 5, 'data-graph-cache': 5,
  'data-history-renamed': 5, 'data-history-restore-safety': 5, 'export-routes': 5, 'import-again': 5, 'import-calibre': 5,
  'notes-cells': 5, 'notes-outline': 5, 'obsidian-import': 5, 'scholar-scale': 5, 'stopped-chapters': 5,
  'ui-a11y-foundation': 5, 'ui-agents-models': 5, 'ui-backup-drafts-details': 5, 'ui-book-note-undo': 5,
  'ui-details-crop': 5, 'ui-glossa': 5, 'ui-graph-field-letters': 5, 'ui-graph-pixelfield-sheet': 5, 'ui-habitus-trash': 5,
  'ui-high-contrast': 5, 'ui-library-scale': 5, 'ui-look-lectern': 5, 'ui-mordant-studio-vine': 5, 'ui-notes-cast': 5,
  'ui-notes-find': 5, 'ui-obsidian-names': 5, 'ui-page-ranges': 5, 'ui-project-rules': 5, 'ui-rail-contents-order': 5,
  'ui-same-name-reader': 5, 'ui-still-arriving-placeholders': 5, 'ui-studio-first-open': 5, 'agents-text-of-a-note': 4,
  'agents-writer-prompts': 4, 'connections-learning': 4, 'connections-near': 4, 'data-history-any-day': 4,
  'data-kept-chapter': 4, 'data-sync-folder-arrival': 4, 'dictionary': 4, 'disagree': 4, 'export-pdf-notes': 4,
  'find-sources-and-movein': 4, 'guide': 4, 'import-epub-tables-kept': 4, 'import-web': 4, 'notes-to-come': 4,
  'server-still': 4, 'studio-footnotes': 4, 'studio-paste': 4, 'studio-projects': 4, 'ui-ask-block-numbers': 4,
  'ui-explain-margin-plain': 4, 'ui-last-line-seen': 4, 'ui-long-pile': 4, 'ui-margin-gloss-spread': 4,
  'ui-mordant-offered': 4, 'ui-movein-found': 4, 'ui-notes-beside': 4, 'ui-notes-rename-fast': 4,
  'ui-reader-full-rail-cue': 4, 'ui-search-observer-leaks': 4, 'ui-studio-fast-ask': 4, 'ui-two-versions-tab': 4,
  'graph-atlas-open-parts': 3, 'ui-ask-box': 3, 'ui-daybook-obsidian-daily': 3, 'ui-legenda-shelf': 3,
  'ui-notes-backlinks-lazy': 3, 'ui-notes-find-more': 3, 'ui-notes-recent-daily-names': 3, 'ui-reader-readings': 3,
  'ui-redrawn-place': 3, 'ui-team-diff-cards': 3, 'agents-rearrange-ordinary': 2, 'ui-chosen': 2, 'ui-formula': 2, 'ui-morning-last-words': 2, 'ui-notes-backlinks-clean': 2,
  'ui-reading-trash': 2, 'ui-studio-beside-folders': 2, 'ui-theme-details': 2, 'plain-markdown': 1, 'ui-note-headings': 1,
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
const activeAppDataDirs = new Set();
const cleanupAppDataDirs = () => {
  for (const dir of [...activeAppDataDirs]) {
    activeAppDataDirs.delete(dir);
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
  }
};
const releasePlaces = () => { browserPlaces.releaseAll(); generalPlaces.releaseAll(); resourceGuard.stopSampling(); cleanupAppDataDirs(); };
process.on('exit', releasePlaces);
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { releasePlaces(); process.exit(sig === 'SIGINT' ? 130 : 143); });
if (!process.env.CI) resourceGuard.startSampling();

const inheritedAppData = typeof process.env.ALEXANDRIA_APP_DATA === 'string' && process.env.ALEXANDRIA_APP_DATA.trim()
  ? process.env.ALEXANDRIA_APP_DATA.trim()
  : '';
const seedAppData = fs.mkdtempSync(path.join(os.tmpdir(), 'alexandria-seed-appdata-'));
activeAppDataDirs.add(seedAppData);
const seeded = spawnSync(process.execPath, [path.join(APP, 'scripts', 'seed.mjs')], {
  encoding: 'utf8',
  env: { ...process.env, ALEXANDRIA_APP_DATA: seedAppData, ALEXANDRIA_TEST_REQUIRE_TEMP_APP_DATA: '1' },
});
activeAppDataDirs.delete(seedAppData);
try { fs.rmSync(seedAppData, { recursive: true, force: true }); } catch {}
if (seeded.status !== 0) { console.log(seeded.stdout + seeded.stderr); process.exit(1); }

const run = (file, round = 1) => new Promise((resolve) => {
  const t = Date.now(); let out = '';
  const suiteAppData = inheritedAppData || fs.mkdtempSync(path.join(os.tmpdir(), 'alexandria-test-appdata-'));
  if (!inheritedAppData) activeAppDataDirs.add(suiteAppData);
  const p = spawn(process.execPath, [path.join(DIR, file)], {
    cwd: APP,
    env: { ...process.env, ALEXANDRIA_APP_DATA: suiteAppData, ALEXANDRIA_TEST_REQUIRE_TEMP_APP_DATA: '1' },
  });
  p.stdout.on('data', (d) => { out += d; }); p.stderr.on('data', (d) => { out += d; });
  const timer = setTimeout(() => {
    out += '\nTimed out after 5 minutes.\n';
    try { p.kill(); } catch {}
    setTimeout(() => { try { p.kill('SIGKILL'); } catch {} }, 5000).unref();
  }, LONGEST);
  p.on('close', (code) => { clearTimeout(timer);
    if (!inheritedAppData) {
      activeAppDataDirs.delete(suiteAppData);
      try { fs.rmSync(suiteAppData, { recursive: true, force: true }); } catch {}
    }
    const ms = Date.now() - t;
    let ok = code === 0 && !/^FAIL[: ]/m.test(out);
    const filePath = path.join(DIR, file);
    const undone = ok ? leftUndone(fs.readFileSync(filePath, 'utf8'), out, filePath) : [];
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
