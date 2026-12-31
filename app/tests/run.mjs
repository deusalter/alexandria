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
  'ui-comes-back-g': 147, 'ui-graph-note-names': 135, 'ui-graph-place': 133, 'ui-notes': 129, 'ui-graph-nav-c': 125,
  'ui-ask': 122, 'ui-flush-pagehide': 122, 'ui-first-light': 120, 'ui-errands': 118, 'ui-graph-planet-routes': 113,
  'notes-any-name': 110, 'ui-graph-nav-d': 110, 'ui-small-windows': 110, 'ui-desk-near': 105, 'ui-bar-hover': 100,
  'ui-murmuration-under-hand': 100, 'ui-reader-notes': 100, 'ui-word-lookup': 100, 'ui-aloud': 99, 'ui-explain': 98,
  'ui-reader-bar-first-press': 95, 'ui-reader-bar-first-press-b': 95, 'ui-morning': 93, 'ui-reader-notes-e': 92,
  'ui-graph-moved-many': 91, 'ui-desk-quoting': 90, 'ui-murmuration-under-hand-b': 90, 'ui-moves-slow': 88,
  'ui-pictures-asked': 88, 'ui-graph-foot-and-polish': 87, 'ui-graph-moved': 87, 'ui-graph-stays': 84,
  'ui-graph-stays-c': 84, 'ui-bars-and-place-home': 83, 'ui-graph-pace-b': 83, 'ui-graph-planet-books': 82,
  'ui-graph-atlas-shared': 81, 'ui-murmuration-near': 81, 'ui-graph-hands-b': 80, 'ui-graph-note-names-c': 80,
  'ui-pharos-keep-books': 78, 'ui-graph-hosted-b': 77, 'ui-graph-planet-pressed': 77, 'ui-notes-kept': 77,
  'ui-composed-whose': 75, 'ui-graph-nav-b': 75, 'ui-only-page': 75, 'ui-people': 75, 'ui-pharos-morning': 75,
  'ui-pictures-smooth-paint': 75, 'ui-search-passages': 75, 'ui-still': 75, 'ui-crop-legenda': 74, 'ui-frame': 74,
  'ui-cloisonne-enamel': 73, 'ui-cloisonne-enamel-night': 73, 'ui-graph-sky-aside': 73, 'ui-note-back-twice': 72,
  'ui-still-b': 72, 'ui-trackpad': 72, 'ui-crop-proof': 71, 'ui-crop-whole-mordant-b': 71, 'ui-desk-citing': 71,
  'ui-graph-atlas-land-menu': 71, 'ui-graph-waits': 71, 'ui-reader-page-c': 71, 'ui-search': 71, 'ui-studio-bare': 71,
  'ui-templates': 71, 'ui-reader-long': 70, 'ui-studio': 70, 'ui-pictures-smooth': 69, 'ui-reader-page-a': 69,
  'ui-evening-by-ear': 67, 'ui-graph-names-c': 66, 'ui-studio-d': 66, 'ui-two-versions': 66, 'ui-back-forward': 65,
  'ui-murmuration': 65, 'ui-said-library': 65, 'ui-lazy-startup': 64, 'ui-margin-full': 64, 'ui-proof-folder': 64,
  'ui-first-run': 63, 'ui-mac-lights': 63, 'ui-reader-notes-d': 62, 'ui-reader-page-b': 62, 'ui-waiting': 62, 'ui-a11y': 61,
  'ui-composed': 61, 'ui-graph-past': 61, 'ui-left-nav': 61, 'ui-walk-graph': 61, 'team-asked': 60,
  'ui-crop-whole-legenda-b': 60, 'ui-daybook': 60, 'ui-graph-atlas-a': 60, 'ui-moves': 59, 'ui-desk-pictures': 58,
  'ui-live-changes-d': 58, 'ui-openings': 58, 'ui-reader-leaf': 58, 'ui-left-ways': 57, 'ui-quiet-margin': 57,
  'ui-studio-table': 57, 'stopped-notes': 56, 'ui-arrange': 56, 'ui-bar-faces': 56, 'ui-comes-back-c': 56,
  'ui-graph-moved-ten': 56, 'ui-search-finds': 56, 'ui-writing-stays': 56, 'agents-about-you': 55, 'ui-desk-press': 55,
  'ui-graph-field-books': 55, 'ui-graph-nav-a': 55, 'ui-graph-stays-d': 55, 'ui-pharos-keep': 55,
  'ui-pharos-keep-books-b': 55, 'ui-reader-margin-overlap': 55, 'ui-reader-notes-c': 55, 'ui-said-reader': 55,
  'ui-studio-blank': 55, 'ui-comes-back-h': 54, 'ui-comes-back-i': 54, 'ui-start': 54, 'ui-studio-weeks': 54,
  'ui-desk-bring-in': 53, 'ui-desk-sources': 53, 'ui-desk-suggesting': 53, 'ui-reader-back-place': 53,
  'ui-cloisonne-chosen': 52, 'ui-crop-mordant': 52, 'ui-crop-mordant-night': 52, 'ui-graph-names-b': 52,
  'ui-reader-still-a': 52, 'ui-crop-whole-proof-b': 51, 'ui-evening': 51, 'ui-graph-pace': 51, 'ui-morning-b': 51,
  'ui-studio-b': 51, 'ui-walk-reader': 51, 'data-week-two-computers-6': 50, 'ui-graph-leave-loading': 50,
  'team-one-reading': 49, 'ui-back-forward-no-dup': 49, 'ui-comes-back-b': 49, 'ui-first-run-stopping': 49, 'ui-two': 49,
  'ui-adding': 48, 'ui-graph-scale-polish': 48, 'ui-guide': 48, 'ui-pharos-stations': 48, 'ui-pictures-wait': 48,
  'ui-still-themes': 48, 'ui-still-themes-b': 48, 'ui-graph-names': 47, 'ui-graph-sight': 47, 'ui-graph-words': 47,
  'ui-movein': 47, 'ui-reader-book': 47, 'notes-any-steps': 46, 'ui-calibre': 46, 'ui-check-list': 46, 'ui-days-led-to': 46,
  'ui-graph-nav-e': 45, 'ui-kept': 45, 'ui-library-b': 45, 'ui-live-changes-b': 45, 'ui-research-follows': 45,
  'ui-text-on-demand': 45, 'ui-desk-questions': 44, 'ui-graph-hosted-c': 44, 'ui-press': 44, 'ui-reader-still-b': 44,
  'ui-search-places': 44, 'ui-studio-c': 44, 'ui-first-run-adding': 43, 'ui-graph-moved-apart': 43,
  'ui-obsidian-everything': 43, 'ui-scholar-evidence': 43, 'ui-live-changes': 42, 'ui-rearrange-answers': 42,
  'ui-answer-work': 41, 'ui-details': 41, 'ui-graph-days': 41, 'ui-graph-note-names-b': 41, 'ui-reader-pictures': 41,
  'ui-reader-returns': 41, 'ui-search-answers': 41, 'ui-going-on': 40, 'ui-graph-stays-b': 40,
  'data-week-two-computers-5': 39, 'ui-comes-back-d': 39, 'ui-graph-titles': 39, 'ui-reader-letters': 39,
  'ui-reader-whole-pages': 39, 'ui-markdown-stays': 38, 'ui-murmuration-many': 38, 'ui-note-follows': 38,
  'ui-still-waiting': 38, 'ui-agents-see': 37, 'ui-first-run-looks': 36, 'ui-graph-hosted-a': 36, 'ui-met-so-far': 36,
  'ui-obsidian-canvas': 36, 'ui-saved-while-writing': 36, 'ui-comes-back-f': 35, 'ui-crop-whole-legenda-a': 35,
  'ui-graph-atlas-b': 35, 'ui-larger-letters': 35, 'ui-movein-themes': 35, 'ui-reader-openings': 35, 'ui-shelves': 35,
  'ui-team-noted': 35, 'look': 34, 'ui-comes-back-e': 34, 'ui-crop-whole-mordant-c': 34, 'ui-list-in-sight': 34,
  'ui-no-swallowed-press': 34, 'ui-your-reading': 34, 'agents-private': 33, 'speed-budget': 33, 'ui-desk-backup': 33,
  'ui-graph-hover-web': 33, 'ui-said-studio': 33, 'ui-studio-table-actions': 33, 'ui-team-several': 33,
  'data-week-two-computers-1': 32, 'studio-draft': 32, 'ui-aloud-draft': 32, 'ui-reader-again': 32, 'ui-reader-notes-b': 32,
  'ui-reader-visit': 32, 'ui-search-sheet': 32, 'ui-try-on-page': 32, 'ui-five-books': 31, 'ui-graph-direct-folders': 31,
  'ui-left-nav-heavy': 31, 'ui-names': 31, 'ui-said-notes': 31, 'ui-studio-reads': 31, 'ui-team-one-reading': 31,
  'ui-theme-proof': 31, 'data-copies-private': 30, 'ui-any-name': 30, 'ui-crop-whole-mordant-a': 30,
  'ui-crop-whole-proof-a': 30, 'ui-proposed': 30, 'ui-reader-end': 30, 'ui-studio-close-and-plan': 30, 'ui-writing-days': 30,
  'ui-agents-walk': 29, 'ui-first-book': 29, 'ui-passage-turn': 29, 'ui-pictures': 29, 'ui-pictures-asked-b': 29,
  'ui-reader-sentence-themes': 29, 'notes-overwrite': 28, 'ui-desk-papers': 28, 'ui-graph-night': 28,
  'ui-live-changes-c': 28, 'ui-month': 28, 'ui-reader-page-d': 28, 'ui-said-journey': 28, 'ui-book-page': 27,
  'ui-cloisonne-near': 27, 'ui-comes-back-a': 27, 'ui-moves-meanwhile': 27, 'ui-openings-studio': 27, 'ui-reading-time': 27,
  'ui-studio-pages': 27, 'ui-tacet-days': 27, 'ui-three': 27, 'ui-ask-in-sight': 26, 'ui-graph-years': 26,
  'ui-library-one-press': 26, 'ui-nothing': 26, 'ui-rearrange-folded': 26, 'data-week-two-computers-2': 25,
  'obsidian-rehearsal-fixes': 25, 'ui-book-page-truth': 25, 'ui-graph-settings-look': 25, 'ui-mentions': 25,
  'ui-murmuration-night': 25, 'ui-pictures-kept': 25, 'ui-reader-asked': 25, 'ui-reader-pdf': 25, 'ui-reader-sentence': 25,
  'ui-studio-fast-panels-and-jump': 25, 'ui-studio-plan-slip': 25, 'ui-target': 25, 'ui-team-beside-opening': 25,
  'connections-linked-notes': 24, 'data-week-two-computers-3': 24, 'data-week-two-computers-4': 24, 'ui-first-start': 24,
  'ui-graph-small': 24, 'ui-library-c': 24, 'ui-reader-goto': 24, 'ui-rearrange': 24, 'ui-shelves-b': 24, 'ui-shelves-c': 24,
  'ui-unsent': 24, 'ui-walk-shell': 24, 'agents-private-many': 23, 'security': 23, 'ui-reader-plate': 23,
  'ui-studio-selection-bar': 23, 'ui-walk-memory': 23, 'data-comes-back-closed': 22, 'self-check': 22, 'ui-graph-hands': 22,
  'ui-left-nav-reader': 22, 'ui-library': 22, 'ui-page-num-proof-cross': 22, 'ui-pictures-let-go': 22, 'ui-said-within': 22,
  'ui-shelves-d': 22, 'ui-word-everywhere': 22, 'self-check-books': 21, 'self-check-plain': 21, 'ui-agents-yours': 21,
  'ui-mordant-flower': 21, 'ui-morning-marks': 21, 'ui-people-notes': 21, 'ui-pictures-again': 21,
  'ui-reader-reopen-speed': 21, 'ui-walk-themes-a': 21, 'ui-way-back': 21, 'agents-closed-names': 19, 'reader-set': 19,
  'team-several': 19, 'ui-agents-own': 19, 'ui-first-day': 19, 'ui-glossa-folder': 19, 'ui-keyboard-stays': 19,
  'ui-notes-quoted': 19, 'ui-studio-drawer': 19, 'ui-studio-switcher': 19, 'self-check-spoiled': 18,
  'ui-cloisonne-scripts': 18, 'ui-graph-picture': 18, 'ui-print': 18, 'ui-sheet': 18, 'ui-shelves-clear': 18,
  'ui-team-against': 18, 'desktop-archives': 17, 'saved-while-moving': 17, 'studio-editor': 17, 'ui-cloisonne-names': 17,
  'ui-day-in-sight': 17, 'ui-engine-moons': 17, 'ui-first-folder': 17, 'ui-graph-hands-c': 17, 'ui-graph-rest-a': 17,
  'ui-left-out': 17, 'ui-shelf-colours': 17, 'ui-shown-later': 17, 'ui-studio-stray': 17, 'ui-tacet-ties': 17,
  'ui-tacet-values': 17, 'connections-candidates': 16, 'data-large-library': 16, 'export-pdf-resilience': 16,
  'import-security': 16, 'ui-ask-leaf': 16, 'ui-drop-cap-marks': 16, 'ui-escape-and-where': 16, 'ui-faces': 16,
  'ui-fairsheet-years': 16, 'ui-graph-names-many': 16, 'ui-habitus-days': 16, 'ui-legenda-days': 16, 'ui-note-old-name': 16,
  'ui-notes-drawings': 16, 'ui-pictures-another': 16, 'ui-reader-passage': 16, 'ui-search-vault': 16, 'ui-glossa-verses': 15,
  'ui-morning-notes': 15, 'ui-note-sign-word-end': 15, 'ui-notes-in-ask': 15, 'ui-obsidian-embeds': 15, 'ui-studio-home': 15,
  'ui-web-import': 15, 'durability': 14, 'team-against': 14, 'ui-book-evenings': 14, 'ui-first-page': 14,
  'ui-first-shelf': 14, 'ui-graph-planet-chosen': 14, 'ui-legenda-folder': 14, 'ui-lucubration-folder': 14,
  'ui-lucubration-trash': 14, 'ui-pictures-failed': 14, 'ui-reader-ocr': 14, 'ui-settings': 14, 'ui-shelves-e': 14,
  'ui-shelves-f': 14, 'ui-typefaces': 14, 'ui-walk-studio': 14, 'ui-walk-themes-b': 14, 'ui-words': 14, 'ui-your-marks': 14,
  'agents-gone-wrong': 13, 'data-cold-index': 13, 'data-sync-two-computers': 13, 'self-check-history': 13, 'ui-all-days': 13,
  'ui-book-questions': 13, 'ui-chapter-notes': 13, 'ui-engine-folder': 13, 'ui-engine-wheel': 13, 'ui-first-weeks': 13,
  'ui-library-passage': 13, 'ui-lucubration': 13, 'ui-mac-keys': 13, 'ui-names-plain': 13, 'ui-own-marks': 13,
  'ui-shelves-nav': 13, 'ui-studio-long': 13, 'ui-walk-ask-arrange': 13, 'ui-zwischenraum-contents': 13,
  'ui-zwischenraum-trash': 13, 'agents-conversations': 12, 'agents-external-mcp': 12, 'data-settings-first-start': 12,
  'harness': 12, 'notes-choose': 12, 'ui-calm-reader': 12, 'ui-cloisonne-bright': 12, 'ui-from-obsidian': 12,
  'ui-glossa-contents': 12, 'ui-pictures-asked-c': 12, 'ui-said-choices': 12, 'ui-scale': 12, 'ui-studio-format-bar': 12,
  'ui-weighed': 12, 'ui-zwischenraum': 12, 'ui-zwischenraum-wall': 12, 'export-print-letters': 11, 'notes-engine': 11,
  'reader-two-windows': 11, 'self-check-backups': 11, 'ui-agents-limit-private': 11, 'ui-any-day': 11, 'ui-details-crop': 11,
  'ui-engine-days': 11, 'ui-graph-hands-d': 11, 'ui-graph-sky-many': 11, 'ui-library-import': 11, 'ui-mordant-days': 11,
  'ui-mordant-trash': 11, 'ui-no-agent': 11, 'ui-note-two-programs': 11, 'ui-notes-move': 11, 'ui-obsidian-blocks': 11,
  'ui-pictures-asked-d': 11, 'ui-reader-blocks': 11, 'ui-reader-menu': 11, 'ui-reader-reference': 11, 'ui-selvedge-days': 11,
  'ui-walk-library': 11, 'ui-zwischenraum-days': 11, 'notes-moved-outside': 10, 'project-rules': 10, 'starters': 10,
  'ui-agents-quick': 10, 'ui-direction': 10, 'ui-films': 10, 'ui-first-backup': 10, 'ui-first-days': 10,
  'ui-mordant-roots': 10, 'ui-notes-dataview': 10, 'ui-reader-scripts': 10, 'ui-reader-words': 10, 'ui-search-small': 10,
  'ui-walk-mends': 10, 'agents-rare-names': 9, 'data-events': 9, 'data-two-rules': 9, 'graph-real': 9,
  'import-pdf-from-right': 9, 'names-moved-about': 9, 'seed': 9, 'team-chapter-notes': 9, 'ui-about': 9,
  'ui-agents-models': 9, 'ui-copy-citation': 9, 'ui-day-after-move': 9, 'ui-daybook-ready': 9, 'ui-fairsheet-days': 9,
  'ui-fairsheet-views': 9, 'ui-first-day-mends': 9, 'ui-first-line-mark': 9, 'ui-glossa-days': 9, 'ui-graph-pace-c': 9,
  'ui-graph-rest-b': 9, 'ui-last-line-seen': 9, 'ui-lucubration-days': 9, 'ui-margin-scale-resize': 9,
  'ui-marks-of-a-day': 9, 'ui-menu': 9, 'ui-notes-small': 9, 'ui-pictures-made': 9, 'ui-read-far': 9,
  'ui-reader-page-number': 9, 'ui-reader-spread-margins': 9, 'ui-reader-stanzas': 9, 'ui-search-nearest': 9,
  'ui-small-mends-crop': 9, 'agents-going-on': 8, 'agents-two': 8, 'api': 8, 'connections-while-writing': 8,
  'data-history-stories': 8, 'graph-titles-aside': 8, 'ui-file-a-note': 8, 'ui-graph-find-answers': 8,
  'ui-graph-opens-slowly': 8, 'ui-habitus-trash': 8, 'ui-mordant-folder': 8, 'ui-notes-tree': 8, 'ui-reader-marks': 8,
  'ui-said-answers': 8, 'ui-selvedge-ages': 8, 'ui-selvedge-notes': 8, 'ui-stays-put': 8, 'ui-studio-fast-roundtrip': 8,
  'ui-studio-projects': 8, 'ui-tacet-silence': 8, 'agents-errands': 7, 'agents-isolation': 7, 'bench': 7,
  'data-folder-rename-sync': 7, 'data-graph-cache': 7, 'data-search': 7, 'export-one-chapter': 7, 'import-again': 7,
  'manuscripts': 7, 'mordant-shelf': 7, 'notes-saved-alone': 7, 'ui-agents-days': 7, 'ui-evening-reading-gaps': 7,
  'ui-fairsheet': 7, 'ui-find-earlier-answers': 7, 'ui-graph-programs': 7, 'ui-graph-sky-names': 7, 'ui-habitus': 7,
  'ui-legenda': 7, 'ui-library-rtl': 7, 'ui-library-shelf-leaks': 7, 'ui-margin-gloss-spread': 7, 'ui-notes-resume': 7,
  'ui-nowhere': 7, 'ui-put-away': 7, 'ui-still-arriving-placeholders': 7, 'agents-former-names-again': 6,
  'agents-knows-across-restarts': 6, 'check': 6, 'data-history-names': 6, 'data-kept-chapter': 6, 'export-page-full': 6,
  'export-printed-book': 6, 'import-kindle': 6, 'import-left-out': 6, 'notes-api': 6, 'notes-followed': 6,
  'notes-links-stay': 6, 'ui-calm-overlay': 6, 'ui-dress-roundtrip': 6, 'ui-graph-planet-sky': 6, 'ui-habitus-folder': 6,
  'ui-habitus-page': 6, 'ui-knows-line': 6, 'ui-library-byshelf': 6, 'ui-library-scale': 6, 'ui-long-pile': 6,
  'ui-lucubration-moon': 6, 'ui-margin-show-question': 6, 'ui-mend-existing-auto': 6, 'ui-notes-backlinks': 6,
  'ui-notes-cast': 6, 'ui-notes-ctrl-o': 6, 'ui-obsidian-math-mermaid': 6, 'ui-reader-opening': 6,
  'ui-reader-search-questions': 6, 'ui-tacet': 6, 'ui-tags-and-tasks': 6, 'connections-near': 5, 'data-whose-change': 5,
  'data-written-over': 5, 'export-pdf': 5, 'export-preview': 5, 'export-routes': 5, 'import-highlights': 5, 'notes-cells': 5,
  'obsidian-import': 5, 'scholar-scale': 5, 'self-check-gone': 5, 'stopped-chapters': 5, 'stopped-restore': 5,
  'ui-a11y-foundation': 5, 'ui-book-note-undo': 5, 'ui-glossa': 5, 'ui-graph-pixelfield-sheet': 5, 'ui-high-contrast': 5,
  'ui-look-lectern': 5, 'ui-mordant-offered': 5, 'ui-mordant-studio-vine': 5, 'ui-movein-templates': 5,
  'ui-notes-properties': 5, 'ui-page-ranges': 5, 'ui-project-skills': 5, 'ui-said-agents': 5, 'ui-same-name-reader': 5,
  'ui-studio-ask-and-drawer-foot': 5, 'ui-vietnamese-titles': 5, 'agents-reader-prompts': 4, 'agents-text-of-a-note': 4,
  'connections-learning': 4, 'data-graph-notes': 4, 'data-history-restore-safety': 4, 'data-sync-folder-arrival': 4,
  'import-epub': 4, 'import-headings': 4, 'notes-inner-folder': 4, 'notes-outline': 4, 'studio-footnotes': 4,
  'studio-paste': 4, 'ui-calm-shell': 4, 'ui-graph-field-letters': 4, 'ui-legenda-shelf': 4, 'ui-movein-found': 4,
  'ui-pharos-scene': 4, 'ui-project-rules': 4, 'ui-reader-full-rail-cue': 4, 'ui-reader-pages-toggle-place': 4,
  'ui-reading-trash': 4, 'ui-search-names': 4, 'ui-search-recall': 4, 'ui-selvedge': 4, 'ui-selvedge-cloth': 4,
  'ui-studio-fast-ask': 4, 'ui-ask-block-numbers': 3, 'ui-explain-margin-plain': 3, 'ui-live-state-sync': 3,
  'ui-notes-rename-fast': 3, 'ui-obsidian-names': 3, 'ui-rail-contents-order': 3, 'ui-reader-readings': 3,
  'ui-reading-brief': 3, 'ui-reading-sitting': 3, 'ui-redrawn-place': 3, 'ui-studio-beside-folders': 3,
  'ui-your-reading-chapters-and-finished': 3, 'ui-ask-box': 2, 'ui-formula': 2, 'ui-morning-last-words': 2,
  'ui-notes-backlinks-clean': 2, 'ui-two-versions-tab': 2, 'ui-chosen': 1, 'ui-note-headings': 1, 'ui-theme-details': 1,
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
