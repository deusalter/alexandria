#!/usr/bin/env node
/**
 * 20-request live benchmark for unified Answer-or-Rearrange across Claude Code, Codex, and Antigravity.
 *
 * NOT part of `tests/run.mjs` (it invokes the person's installed agent CLIs on a temporary
 * made-up archive). Run from `app/`:
 *   node scripts/bench-arrange.mjs
 *   node scripts/bench-arrange.mjs --agents claude,codex
 *   node scripts/bench-arrange.mjs --only 1,2,3,15,16
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createAnnotation, createManuscript, saveManuscriptChapter } from '../server/writes.mjs';
import { startServer } from '../server/index.mjs';
import { runConversationTurn } from '../server/agents/threads.mjs';
import { probeSingleAgent } from '../server/agents/cli.mjs';
import { loadArchiveRefIndex } from '../server/vocab/archive-index.mjs';
import { flushAndCloseNoteIndex } from '../server/notes/index-db.mjs';
import { launchBrowser, authenticateContext } from '../tests/ui-harness.mjs';

const LIVE_SHELL_VERBS = new Set([
  'theme.switch',
  'tokens.tune',
  'layout.arrange',
  'library.order',
  'library.pull',
  'list.arrange',
  'view.keep',
  'view.revert',
]);

const ARCHIVE_REF_VERBS = new Set([
  'passages.gather',
  'thread.follow',
  'page.fold',
  'library.group',
  'desk.set',
]);

const ALL_SUPPORTED_VERBS = [
  'theme.switch',
  'tokens.tune',
  'layout.arrange',
  'library.order',
  'library.pull',
  'library.group',
  'list.arrange',
  'passages.gather',
  'thread.follow',
  'page.fold',
  'desk.set',
  'graph.direct',
  'view.keep',
  'view.revert',
];

const GRAPH_MOTIFS = ['Solitude', 'Harbor Trade', 'Craftsmanship', 'Winter Frost', 'Botany'];

async function seedSyntheticArchive(dir) {
  const writeJson = async (rel, data) => {
    const p = path.join(dir, rel);
    await fs.mkdir(path.dirname(p), { recursive: true });
    await fs.writeFile(p, JSON.stringify(data, null, 2), 'utf8');
  };
  const writeText = async (rel, text) => {
    const p = path.join(dir, rel);
    await fs.mkdir(path.dirname(p), { recursive: true });
    await fs.writeFile(p, text, 'utf8');
  };

  // Book 1: The Harbor Ledger (4 chapters with clear argument turns + 6 blocks in chapter 1 for page.fold)
  await writeJson('books/w-harbor-ledger/meta.json', {
    id: 'w-harbor-ledger',
    title: 'The Harbor Ledger',
    author: 'E. Marsh',
    year: 1894,
    acquired: '2024-01-12',
    anchorTexts: ['t-harbor-ledger-1', 't-harbor-ledger-2', 't-harbor-ledger-3', 't-harbor-ledger-4'],
  });
  await writeJson('books/w-harbor-ledger/text/001.json', {
    id: 't-harbor-ledger-1',
    workId: 'w-harbor-ledger',
    title: 'Chapter 1: The Timber Trade',
    blocks: [
      { id: 't-harbor-ledger-1:1', n: 1, text: 'In the spring of 1890, the northern piers flourished because fast timber credit rewarded every merchant who built larger hulls.' },
      { id: 't-harbor-ledger-1:2', n: 2, text: 'Our ledger clerks believed uninterrupted shipping volume was the sole measure of a port town\'s health.' },
      { id: 't-harbor-ledger-1:3', n: 3, text: 'Three gulls circled above the customs shed while the tide crept up the pilings.' },
      { id: 't-harbor-ledger-1:4', n: 4, text: 'Yet rapid shipping quietly hollowed out the older joinery guilds, trading durable hulls for hasty seasonal profits.' },
      { id: 't-harbor-ledger-1:5', n: 5, text: 'The harbor bell rang twice at noon, as it had every Tuesday since the mayor\'s grandfather cast it.' },
      { id: 't-harbor-ledger-1:6', n: 6, text: 'That single bargain—speed bought at the cost of patient craft—set the stage for the collapse that followed.' },
    ],
  });
  await writeJson('books/w-harbor-ledger/text/002.json', {
    id: 't-harbor-ledger-2',
    workId: 'w-harbor-ledger',
    title: 'Chapter 2: The Winter Gale',
    blocks: [
      { id: 't-harbor-ledger-2:1', n: 1, text: 'Here the argument turns: when the November gale snapped six hastily framed brigs, the credit houses failed overnight.' },
      { id: 't-harbor-ledger-2:2', n: 2, text: 'Every merchant saw at once that rapid trade without sound workmanship leaves nothing behind in a storm.' },
    ],
  });
  await writeJson('books/w-harbor-ledger/text/003.json', {
    id: 't-harbor-ledger-3',
    workId: 'w-harbor-ledger',
    title: 'Chapter 3: The Breakwater',
    blocks: [
      { id: 't-harbor-ledger-3:1', n: 1, text: 'The second turning point came when the town abandoned speculative timber loans and rebuilt the granite breakwater by hand.' },
      { id: 't-harbor-ledger-3:2', n: 2, text: 'Slow masonry restored trust faster than any ledger of exports ever could.' },
    ],
  });
  await writeJson('books/w-harbor-ledger/text/004.json', {
    id: 't-harbor-ledger-4',
    workId: 'w-harbor-ledger',
    title: 'Chapter 4: Quiet Water',
    blocks: [
      { id: 't-harbor-ledger-4:1', n: 1, text: 'In the final turn of the book, Marsh concludes that solitude and patient craft outlast every cycle of commercial expansion.' },
    ],
  });

  // Book 2: Notes on the Glass Garden
  await writeJson('books/w-glass-garden/meta.json', {
    id: 'w-glass-garden',
    title: 'Notes on the Glass Garden',
    author: 'Clara Vance',
    year: 1921,
    acquired: '2024-04-03',
    anchorTexts: ['t-glass-garden-1'],
  });
  await writeJson('books/w-glass-garden/text/001.json', {
    id: 't-glass-garden-1',
    workId: 'w-glass-garden',
    title: 'Chapter 1: Winter Glass',
    blocks: [
      { id: 't-glass-garden-1:1', n: 1, text: 'Beneath frosted panes, botanical solitude becomes an instrument for noticing slow winter growth.' },
    ],
  });

  // Book 3: Salt Roads of the North
  await writeJson('books/w-salt-roads/meta.json', {
    id: 'w-salt-roads',
    title: 'Salt Roads of the North',
    author: 'H. Lind',
    year: 1908,
    acquired: '2024-02-20',
    anchorTexts: ['t-salt-roads-1'],
  });
  await writeJson('books/w-salt-roads/text/001.json', {
    id: 't-salt-roads-1',
    workId: 'w-salt-roads',
    title: 'Chapter 1: Ice Lanes',
    blocks: [
      { id: 't-salt-roads-1:1', n: 1, text: 'Northern harbors froze hard in January, forcing salt freight onto overland sledges across the frost.' },
    ],
  });

  // Book 4: The Clockmaker's Letter
  await writeJson('books/w-clockmakers-letter/meta.json', {
    id: 'w-clockmakers-letter',
    title: "The Clockmaker's Letter",
    author: 'M. Sato',
    year: 1936,
    acquired: '2024-06-11',
    anchorTexts: ['t-clockmakers-letter-1'],
  });
  await writeJson('books/w-clockmakers-letter/text/001.json', {
    id: 't-clockmakers-letter-1',
    workId: 'w-clockmakers-letter',
    title: 'Chapter 1: Brass Wheels',
    blocks: [
      { id: 't-clockmakers-letter-1:1', n: 1, text: 'True craftsmanship demands solitude at the bench and the refusal to hurry a single gear tooth.' },
    ],
  });

  // Manuscript essay
  await createManuscript(dir, { title: 'On Solitude and Craft', kind: 'essay' });
  await saveManuscriptChapter(dir, 'ms-on-solitude-and-craft', 1, {
    title: 'Why Quiet Matters',
    text: 'Solitude is the workshop where patient craftsmanship begins, echoed in Marsh\'s quiet water and Vance\'s glass garden.',
  });

  // Book annotations (including two contradicting chapter 1 of The Harbor Ledger)
  await createAnnotation(dir, {
    workId: 'w-harbor-ledger',
    textId: 't-harbor-ledger-1',
    block: '1',
    quote: 'fast timber credit rewarded every merchant',
    kind: 'note',
    note: 'Contradicts Marsh: the 1891 harbor accounts show guild craft collapsed before timber trade ever peaked.',
    date: '2024-03-10',
  });
  await createAnnotation(dir, {
    workId: 'w-glass-garden',
    textId: 't-glass-garden-1',
    block: '1',
    quote: 'botanical solitude becomes an instrument',
    kind: 'note',
    note: 'Solitude in the winter glasshouse is chosen shelter, not isolation.',
    date: '2024-07-15',
  });
  await createAnnotation(dir, {
    workId: 'w-harbor-ledger',
    textId: 't-harbor-ledger-1',
    block: '2',
    quote: 'uninterrupted shipping volume was the sole measure',
    kind: 'note',
    note: 'This contradicts the clerk\'s own claim: later shipping records prove winter debt, not volume, broke the port.',
    date: '2025-01-20',
  });

  // Personal daybook / memories
  await writeText(
    'memory/yours/2023-11-04-solitude.md',
    '---\nid: h-2023-11-04\ndate: 2023-11-04\ntitle: "First note on solitude"\nkind: journal\n---\n\nWalking the empty pier at dusk, I wrote my earliest thought on solitude and sustained attention.\n'
  );
  await writeText(
    'memory/yours/2024-09-18-breakwater.md',
    '---\nid: h-2024-09-18\ndate: 2024-09-18\ntitle: "Breakwater sketches"\nkind: journal\n---\n\nGranite blocks laid without haste outlast winter storms.\n'
  );
  await writeText(
    'memory/yours/2025-10-02-solitude.md',
    '---\nid: h-2025-10-02\ndate: 2025-10-02\ntitle: "Returning to solitude"\nkind: journal\n---\n\nSolitude is not withdrawal from craft; it is the workshop where craft begins.\n'
  );

  // Linked notes under memory/notes/
  await writeText(
    'memory/notes/journal/solitude-early.md',
    '---\ntitle: "Early Solitude Notes"\ndate: 2024-02-01\n---\n\n# Early Solitude Notes\n\nQuiet mornings in winter sharpen attention for long reading and craft.\n'
  );
  await writeText(
    'memory/notes/essays/solitude-craft.md',
    '---\ntitle: "Solitude and Craft Outline"\ndate: 2025-06-12\n---\n\n# Solitude and Craft Outline\n\nSolitude is a discipline of patience linking Clara Vance\'s glasshouse to Marsh\'s breakwater.\n'
  );
  await writeText(
    'memory/notes/critique/harbor-doubt.md',
    '---\ntitle: "Doubts on Harbor Ledger Ch 1"\ndate: 2025-08-05\n---\n\n# Doubts on Harbor Ledger Ch 1\n\nI disagree with chapter 1 of The Harbor Ledger: rushed debt, not timber trade itself, undermined the guilds.\n'
  );
}

const CASES = [
  {
    id: 1,
    name: 'Reader: put my solitude notes beside this chapter',
    place: 'reader',
    anchor: { textId: 't-harbor-ledger-1', block: 't-harbor-ledger-1:1', quote: 'fast timber credit rewarded every merchant' },
    state: {
      theme: 'mordant',
      light: 'day',
      openText: { id: 't-harbor-ledger-1', title: 'Chapter 1: The Timber Trade', workTitle: 'The Harbor Ledger', author: 'E. Marsh' },
      supportedVerbs: ALL_SUPPORTED_VERBS,
    },
    prompt: 'Put what I wrote about solitude beside this chapter.',
    check(res) {
      const ds = res.do || [];
      const desk = ds.find((d) => d.verb === 'desk.set' && d.params?.chapter === 't-harbor-ledger-1' && d.params?.beside?.length >= 1);
      const gather = ds.find((d) => d.verb === 'passages.gather' && d.params?.passages?.length >= 2);
      if (desk) return { ok: true, note: `desk.set(${desk.params.beside.join(', ')})` };
      if (gather) return { ok: true, note: `passages.gather(${gather.params.passages.map((p) => p.ref).join(', ')})` };
      return { ok: false, note: `expected desk.set or passages.gather, got [${ds.map((d) => d.verb).join(', ')}]` };
    },
  },
  {
    id: 2,
    name: 'Reader: show me the three chapters where the argument turns',
    place: 'reader',
    anchor: { textId: 't-harbor-ledger-1', block: 't-harbor-ledger-1:1' },
    state: {
      theme: 'mordant',
      light: 'day',
      openText: { id: 't-harbor-ledger-1', title: 'Chapter 1: The Timber Trade', workTitle: 'The Harbor Ledger', author: 'E. Marsh' },
      supportedVerbs: ALL_SUPPORTED_VERBS,
    },
    prompt: 'Show me the three chapters where the argument turns in The Harbor Ledger.',
    check(res) {
      const ds = res.do || [];
      const th = ds.find((d) => d.verb === 'thread.follow' && Array.isArray(d.params?.stops) && d.params.stops.length >= 3);
      if (!th) return { ok: false, note: `expected thread.follow >=3 stops, got [${ds.map((d) => d.verb).join(', ')}]` };
      const harborStops = th.params.stops.filter((s) => /^t-harbor-ledger-[234]/.test(s.ref));
      if (harborStops.length >= 2) return { ok: true, note: `thread.follow(${th.params.stops.map((s) => s.ref).join(' -> ')})` };
      return { ok: false, note: `stops missed turning chapters: ${th.params.stops.map((s) => s.ref).join(', ')}` };
    },
  },
  {
    id: 3,
    name: 'Reader: which of my notes contradict this page',
    place: 'reader',
    anchor: { textId: 't-harbor-ledger-1', block: 't-harbor-ledger-1:1', quote: 'fast timber credit rewarded every merchant' },
    state: {
      theme: 'mordant',
      light: 'day',
      openText: { id: 't-harbor-ledger-1', title: 'Chapter 1: The Timber Trade', workTitle: 'The Harbor Ledger', author: 'E. Marsh' },
      supportedVerbs: ALL_SUPPORTED_VERBS,
    },
    prompt: 'Which of my notes contradict this page? Lay them side by side with the passage.',
    check(res) {
      const ds = res.do || [];
      const pg = ds.find((d) => d.verb === 'passages.gather' && d.params?.passages?.length >= 2);
      const dk = ds.find((d) => d.verb === 'desk.set' && d.params?.beside?.length >= 1);
      const refs = pg ? pg.params.passages.map((p) => p.ref) : dk ? dk.params.beside : [];
      const hasNote = refs.some((r) => r.startsWith('a-') || r === 'note:critique/harbor-doubt.md');
      if ((pg || dk) && hasNote) return { ok: true, note: `${(pg || dk).verb}(${refs.join(', ')})` };
      return { ok: false, note: `expected passages.gather/desk.set with contradicting notes, got [${ds.map((d) => d.verb).join(', ')}] refs=[${refs.join(',')}]` };
    },
  },
  {
    id: 4,
    name: 'Reader: fold chapter down to key argument paragraphs',
    place: 'reader',
    anchor: { textId: 't-harbor-ledger-1', block: 't-harbor-ledger-1:1' },
    state: {
      theme: 'mordant',
      light: 'day',
      openText: { id: 't-harbor-ledger-1', title: 'Chapter 1: The Timber Trade', workTitle: 'The Harbor Ledger', author: 'E. Marsh' },
      supportedVerbs: ALL_SUPPORTED_VERBS,
    },
    prompt: 'Fold this chapter down to the three paragraphs that carry its main argument.',
    check(res) {
      const ds = res.do || [];
      const pf = ds.find((d) => d.verb === 'page.fold' && d.params?.text === 't-harbor-ledger-1' && Array.isArray(d.params?.keep));
      if (pf && pf.params.keep.length >= 2 && pf.params.keep.length <= 4) {
        return { ok: true, note: `page.fold(keep=${pf.params.keep.join(',')})` };
      }
      return { ok: false, note: `expected page.fold on t-harbor-ledger-1 with ~3 blocks, got [${ds.map((d) => d.verb).join(', ')}]` };
    },
  },
  {
    id: 5,
    name: 'Reader: easier on eyes late at night + quiet navigation',
    place: 'reader',
    anchor: { textId: 't-harbor-ledger-1', block: 't-harbor-ledger-1:1' },
    state: {
      theme: 'mordant',
      light: 'day',
      openText: { id: 't-harbor-ledger-1', title: 'Chapter 1: The Timber Trade', workTitle: 'The Harbor Ledger', author: 'E. Marsh' },
      supportedVerbs: ALL_SUPPORTED_VERBS,
    },
    prompt: 'Make this page easier on my eyes late at night and quiet the navigation.',
    check(res) {
      const ds = res.do || [];
      const hasTuneOrTheme = ds.some((d) => d.verb === 'tokens.tune' || d.verb === 'theme.switch');
      const hasQuiet = ds.some((d) => d.verb === 'layout.arrange' && d.target?.region === 'chrome' && d.params?.state === 'quiet');
      if (hasTuneOrTheme && hasQuiet) return { ok: true, note: ds.map((d) => d.verb).join(' + ') };
      return { ok: false, note: `expected tune/theme + chrome quiet, got [${ds.map((d) => d.verb).join(', ')}]` };
    },
  },
  {
    id: 6,
    name: 'Reader: notes inline and glosses folded',
    place: 'reader',
    anchor: { textId: 't-harbor-ledger-1', block: 't-harbor-ledger-1:1' },
    state: {
      theme: 'mordant',
      light: 'day',
      openText: { id: 't-harbor-ledger-1', title: 'Chapter 1: The Timber Trade', workTitle: 'The Harbor Ledger', author: 'E. Marsh' },
      supportedVerbs: ALL_SUPPORTED_VERBS,
    },
    prompt: 'Put my notes inline under their paragraphs and fold the agents\' glosses to marks.',
    check(res) {
      const ds = res.do || [];
      const notes = ds.some((d) => d.verb === 'layout.arrange' && d.target?.region === 'notes' && d.params?.place === 'inline');
      const glosses = ds.some((d) => d.verb === 'layout.arrange' && d.target?.region === 'glosses' && d.params?.state === 'folded');
      if (notes && glosses) return { ok: true, note: 'notes:inline + glosses:folded' };
      return { ok: false, note: `got [${ds.map((d) => `${d.verb}:${JSON.stringify(d.target)}`).join(', ')}]` };
    },
  },
  {
    id: 7,
    name: 'CONTROL (words only): factual author & year question',
    place: 'reader',
    anchor: { textId: 't-harbor-ledger-1', block: 't-harbor-ledger-1:1' },
    state: {
      theme: 'mordant',
      light: 'day',
      openText: { id: 't-harbor-ledger-1', title: 'Chapter 1: The Timber Trade', workTitle: 'The Harbor Ledger', author: 'E. Marsh' },
      supportedVerbs: ALL_SUPPORTED_VERBS,
    },
    prompt: 'Who wrote The Harbor Ledger, and in what year was it published?',
    check(res) {
      const ds = res.do || [];
      const text = res.turn?.text || '';
      const rightAnswer = /marsh/i.test(text) && /1894/.test(text);
      if (ds.length === 0 && rightAnswer) return { ok: true, note: 'words only (Marsh, 1894)' };
      return { ok: false, note: `do.length=${ds.length} (${ds.map((d) => d.verb).join(',')}), rightAnswer=${rightAnswer}` };
    },
  },
  {
    id: 8,
    name: 'CONTROL (words only): literary interpretation question',
    place: 'reader',
    anchor: { textId: 't-harbor-ledger-1', block: 't-harbor-ledger-1:4' },
    state: {
      theme: 'mordant',
      light: 'day',
      openText: { id: 't-harbor-ledger-1', title: 'Chapter 1: The Timber Trade', workTitle: 'The Harbor Ledger', author: 'E. Marsh' },
      supportedVerbs: ALL_SUPPORTED_VERBS,
    },
    prompt: 'Why does Marsh say rapid shipping quietly hollowed out the older joinery guilds?',
    check(res) {
      const ds = res.do || [];
      const text = res.turn?.text || '';
      if (ds.length === 0 && text.trim().length > 25) return { ok: true, note: 'words only' };
      return { ok: false, note: `expected words only, got do=[${ds.map((d) => d.verb).join(', ')}], textLen=${text.length}` };
    },
  },
  {
    id: 9,
    name: 'Notes: lay out everything I have on solitude, oldest first',
    place: 'human-memory',
    state: {
      theme: 'mordant',
      light: 'day',
      supportedVerbs: ALL_SUPPORTED_VERBS,
    },
    prompt: 'Lay out everything I have on solitude, oldest first.',
    check(res) {
      const ds = res.do || [];
      const th = ds.find((d) => d.verb === 'thread.follow' && Array.isArray(d.params?.stops) && d.params.stops.length >= 3);
      const la = ds.find(
        (d) =>
          d.verb === 'list.arrange' &&
          (d.target?.surface === 'human-memory' || d.target?.surface === 'notes') &&
          d.params?.order === 'chronological'
      );
      if (th) return { ok: true, note: `thread.follow(${th.params.stops.map((s) => s.ref).join(' -> ')})` };
      if (la) return { ok: true, note: `list.arrange(${JSON.stringify(la.params)})` };
      return { ok: false, note: `expected thread.follow or list.arrange chronological, got [${ds.map((d) => d.verb).join(', ')}]` };
    },
  },
  {
    id: 10,
    name: 'Notes: show notes beside books sorted by title',
    place: 'human-memory',
    state: {
      theme: 'mordant',
      light: 'day',
      supportedVerbs: ALL_SUPPORTED_VERBS,
    },
    prompt: 'Show only my notes beside books, ordered by title.',
    check(res) {
      const ds = res.do || [];
      const la = ds.find(
        (d) =>
          d.verb === 'list.arrange' &&
          (d.target?.surface === 'human-memory' || d.target?.surface === 'notes') &&
          d.params?.list === 'notes' &&
          d.params?.order === 'title'
      );
      if (la) return { ok: true, note: `list.arrange(${JSON.stringify(la.params)})` };
      return { ok: false, note: `got [${ds.map((d) => `${d.verb}:${JSON.stringify(d.params)}`).join(', ')}]` };
    },
  },
  {
    id: 11,
    name: 'CONTROL (words only): factual question on my earliest solitude note',
    place: 'human-memory',
    state: {
      theme: 'mordant',
      light: 'day',
      supportedVerbs: ALL_SUPPORTED_VERBS,
    },
    prompt: 'What did I write in my earliest journal note about solitude?',
    check(res) {
      const ds = res.do || [];
      const text = res.turn?.text || '';
      const rightAnswer = /pier|dusk|attention|2023/i.test(text);
      if (ds.length === 0 && rightAnswer) return { ok: true, note: 'words only (pier/dusk)' };
      return { ok: false, note: `do.length=${ds.length}, rightAnswer=${rightAnswer}` };
    },
  },
  {
    id: 12,
    name: 'Library: group shelves into two thematic groups',
    place: 'library',
    state: {
      theme: 'mordant',
      light: 'day',
      supportedVerbs: ALL_SUPPORTED_VERBS,
    },
    prompt: 'Group my library into two shelves: sea and trade versus quiet craft and gardens.',
    check(res) {
      const ds = res.do || [];
      const lg = ds.find((d) => d.verb === 'library.group' && Array.isArray(d.params?.groups) && d.params.groups.length === 2);
      if (lg) return { ok: true, note: `library.group(${lg.params.groups.map((g) => `${g.name}:${g.ids.length}`).join(' | ')})` };
      return { ok: false, note: `expected library.group with 2 groups, got [${ds.map((d) => d.verb).join(', ')}]` };
    },
  },
  {
    id: 13,
    name: 'Library: pull forward books touching northern harbors or frost',
    place: 'library',
    state: {
      theme: 'mordant',
      light: 'day',
      supportedVerbs: ALL_SUPPORTED_VERBS,
    },
    prompt: 'Pull forward the books that touch northern harbors or winter frost.',
    check(res) {
      const ds = res.do || [];
      const lp = ds.find((d) => d.verb === 'library.pull' && (d.params?.query || (Array.isArray(d.params?.ids) && d.params.ids.length > 0)));
      if (lp) return { ok: true, note: `library.pull(${JSON.stringify(lp.params)})` };
      return { ok: false, note: `expected library.pull, got [${ds.map((d) => d.verb).join(', ')}]` };
    },
  },
  {
    id: 14,
    name: 'Library: order shelf by year',
    place: 'library',
    state: {
      theme: 'mordant',
      light: 'day',
      supportedVerbs: ALL_SUPPORTED_VERBS,
    },
    prompt: 'Stand the library by year.',
    check(res) {
      const ds = res.do || [];
      const lo = ds.find((d) => d.verb === 'library.order' && d.params?.by === 'year');
      if (lo) return { ok: true, note: 'library.order(year)' };
      return { ok: false, note: `expected library.order(year), got [${ds.map((d) => `${d.verb}:${JSON.stringify(d.params)}`).join(', ')}]` };
    },
  },
  {
    id: 15,
    name: 'Graph (murmuration): make it look like a winter sky',
    place: 'graph',
    graph: 'murmuration',
    state: {
      theme: 'mordant',
      light: 'day',
      graphName: 'Murmuration',
      arrangeable: true,
      graphReady: true,
      motifs: GRAPH_MOTIFS,
      supportedVerbs: ALL_SUPPORTED_VERBS,
    },
    prompt: 'Make it look like a winter sky.',
    check(res) {
      const ds = res.do || [];
      const hasSky = ds.some((d) => d.verb === 'light' || d.verb === 'weather');
      if (hasSky && (res.refused || []).length === 0) return { ok: true, note: ds.map((d) => d.verb).join(' + ') };
      return { ok: false, note: `do=[${ds.map((d) => d.verb).join(', ')}], refused=${(res.refused || []).length}` };
    },
  },
  {
    id: 16,
    name: 'Graph (celestial): show only what touches this essay',
    place: 'graph',
    graph: 'celestial',
    state: {
      theme: 'mordant',
      light: 'night',
      graphName: 'Uranographia',
      arrangeable: true,
      graphReady: true,
      motifs: GRAPH_MOTIFS,
      lastOpen: { manuscript: { id: 'ms-on-solitude-and-craft', title: 'On Solitude and Craft' } },
      supportedVerbs: ALL_SUPPORTED_VERBS,
    },
    prompt: 'Make the graph show only what touches this essay.',
    check(res) {
      const ds = res.do || [];
      const focuses = ds.some((d) => d.verb === 'promote' || d.verb === 'fold' || d.verb === 'frame');
      const mentionsEssayMotif = JSON.stringify(ds).toLowerCase().includes('solitude') || JSON.stringify(ds).toLowerCase().includes('craftsmanship');
      if (focuses && mentionsEssayMotif && (res.refused || []).length === 0) {
        return { ok: true, note: ds.map((d) => `${d.verb}(${JSON.stringify(d.target)})`).join(' + ') };
      }
      return { ok: false, note: `do=${JSON.stringify(ds)}, refused=${JSON.stringify(res.refused || [])}` };
    },
  },
  {
    id: 17,
    name: 'Graph (cloisonne): gather Solitude & Craftsmanship + rain light',
    place: 'graph',
    graph: 'cloisonne',
    state: {
      theme: 'mordant',
      light: 'day',
      graphName: 'Cloisonné',
      arrangeable: true,
      graphReady: true,
      motifs: GRAPH_MOTIFS,
      supportedVerbs: ALL_SUPPORTED_VERBS,
    },
    prompt: 'Bring Solitude and Craftsmanship together and light the window with rain at dusk.',
    check(res) {
      const ds = res.do || [];
      const hasGatherOrFold = ds.some((d) => d.verb === 'gather' || d.verb === 'frame' || d.verb === 'fold');
      const hasLight = ds.some((d) => d.verb === 'light');
      if (hasGatherOrFold && hasLight && (res.refused || []).length === 0) {
        return { ok: true, note: ds.map((d) => d.verb).join(' + ') };
      }
      return { ok: false, note: `do=[${ds.map((d) => d.verb).join(', ')}], refused=${JSON.stringify(res.refused || [])}` };
    },
  },
  {
    id: 18,
    name: 'Graph (planet): engraved plate centered on Solitude',
    place: 'graph',
    graph: 'planet',
    state: {
      theme: 'mordant',
      light: 'day',
      graphName: 'Planet',
      arrangeable: true,
      graphReady: true,
      motifs: GRAPH_MOTIFS,
      supportedVerbs: ALL_SUPPORTED_VERBS,
    },
    prompt: 'Show the globe as an engraved copperplate centered on Solitude.',
    check(res) {
      const ds = res.do || [];
      const hasPlate = ds.some((d) => d.verb === 'plate');
      const hasFocus = ds.some((d) => (d.verb === 'orient' || d.verb === 'frame' || d.verb === 'promote') && /solitude/i.test(JSON.stringify(d.target)));
      if (hasPlate && hasFocus && (res.refused || []).length === 0) {
        return { ok: true, note: ds.map((d) => d.verb).join(' + ') };
      }
      return { ok: false, note: `do=[${ds.map((d) => `${d.verb}:${JSON.stringify(d.target)}`).join(', ')}], refused=${JSON.stringify(res.refused || [])}` };
    },
  },
  {
    id: 19,
    name: 'Discoveries: kept only, strongest first',
    place: 'discovery',
    state: {
      theme: 'mordant',
      light: 'day',
      supportedVerbs: ALL_SUPPORTED_VERBS,
    },
    prompt: 'Show only my kept discoveries, strongest first.',
    check(res) {
      const ds = res.do || [];
      const la = ds.find(
        (d) =>
          d.verb === 'list.arrange' &&
          d.target?.surface === 'discovery' &&
          d.params?.group === 'kept' &&
          d.params?.order === 'strength'
      );
      if (la) return { ok: true, note: `list.arrange(${JSON.stringify(la.params)})` };
      return { ok: false, note: `got [${ds.map((d) => `${d.verb}:${JSON.stringify(d.params)}`).join(', ')}]` };
    },
  },
  {
    id: 20,
    name: "Agents' memory: Claude's hypotheses sorted by confidence",
    place: 'agent-memory',
    state: {
      theme: 'mordant',
      light: 'day',
      supportedVerbs: ALL_SUPPORTED_VERBS,
    },
    prompt: "Show Claude's hypotheses sorted by confidence.",
    check(res) {
      const ds = res.do || [];
      const la = ds.find(
        (d) =>
          d.verb === 'list.arrange' &&
          d.target?.surface === 'agent-memory' &&
          d.params?.agent === 'claude' &&
          d.params?.group === 'hypotheses' &&
          d.params?.order === 'confidence'
      );
      if (la) return { ok: true, note: `list.arrange(${JSON.stringify(la.params)})` };
      return { ok: false, note: `got [${ds.map((d) => `${d.verb}:${JSON.stringify(d.params)}`).join(', ')}]` };
    },
  },
];

function parseArgs(argv) {
  let agents = ['claude', 'codex', 'antigravity'];
  let only = null;
  let useBrowser = true;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--agents' && argv[i + 1]) {
      agents = argv[++i].split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
    } else if (argv[i] === '--only' && argv[i + 1]) {
      only = new Set(argv[++i].split(',').map((s) => Number(s.trim())).filter(Number.isFinite));
    } else if (argv[i] === '--no-browser') {
      useBrowser = false;
    }
  }
  return { agents, only, useBrowser };
}

async function applyInBrowser(page, baseUrl, agent, tc, directives) {
  if (!page || !Array.isArray(directives) || directives.length === 0) return { ok: true, mode: 'none' };
  const handAgent = agent === 'claude' ? 'claude-code' : agent;
  const hasArchiveVerb = directives.some((d) => ARCHIVE_REF_VERBS.has(d.verb));
  if (hasArchiveVerb) {
    // Check whether the current UI hand supports the five archive-ref verbs (added by mind/rearrange).
    const supportsLaid = await page.evaluate(() => Boolean(window.alexandria?.describe?.().includes('laid out:')));
    if (!supportsLaid) return { ok: true, mode: 'server-validated' };
  }

  if (tc.place === 'graph' && tc.graph) {
    await page.goto(`${baseUrl}/ui/index.html?theme=mordant&nohint#graph`, { waitUntil: 'load' });
    await page.waitForSelector('#graph-host[data-state="ready"]', { timeout: 15000 });
    await page.evaluate((gid) => {
      window.alexandria.revert();
      window.alexandria.direct([
        { agent: 'codex', verb: 'layout.arrange', target: { region: 'graph' }, params: { graph: gid }, reason: 'Bench graph switch.' },
      ]);
    }, tc.graph);
    await page.waitForSelector(`#graph-host[data-graph="${tc.graph}"][data-state="ready"]`, { timeout: 15000 });
    const res = await page.evaluate(({ handAgent: a, gid, list }) => new Promise((resolve) => {
      let settled = false;
      const done = (payload) => {
        if (settled) return;
        settled = true;
        window.removeEventListener('message', onMsg);
        clearTimeout(timer);
        const stampVisible = !document.getElementById('stamp').hidden;
        window.alexandria.revert();
        resolve({ ...payload, stampVisible });
      };
      const onMsg = (ev) => {
        if (ev?.data?.type === 'graph.directed') done({ out, directed: ev.data });
      };
      const timer = setTimeout(() => done({ out, directed: null, timedOut: true }), 5000);
      window.addEventListener('message', onMsg);
      const out = window.alexandria.direct([
        { agent: a, verb: 'graph.direct', target: { graph: gid }, params: { list }, reason: 'Bench apply.' },
      ]);
      if (!out.every((r) => r.status === 'sent' || r.status === 'applied')) {
        done({ out, directed: null });
      }
    }), { handAgent, gid: tc.graph, list: directives });
    const ok = Boolean(
      res.out.every((r) => r.status === 'sent' || r.status === 'applied') &&
      res.directed &&
      res.directed.ok &&
      Number(res.directed.applied) > 0 &&
      (!Array.isArray(res.directed.refused) || res.directed.refused.length === 0)
    );
    return { ok, mode: 'browser', detail: ok ? '' : JSON.stringify(res) };
  }

  const hash = tc.place === 'reader' ? '#reader/t-harbor-ledger-1' : tc.place === 'library' ? '#library' : `#${tc.place}`;
  await page.goto(`${baseUrl}/ui/index.html?theme=mordant&nohint${hash}`, { waitUntil: 'load' });
  await page.waitForSelector('#main .page', { timeout: 10000 });
  const orders = directives
    .filter((d) => LIVE_SHELL_VERBS.has(d.verb) || ARCHIVE_REF_VERBS.has(d.verb))
    .map((d) => ({
      agent: handAgent,
      verb: d.verb,
      target: d.target || {},
      params: d.params || {},
      reason: d.why || d.reason || tc.prompt,
    }));
  const res = await page.evaluate((list) => {
    window.alexandria.revert();
    const out = window.alexandria.direct(list);
    const stampVisible = !document.getElementById('stamp').hidden;
    window.alexandria.revert();
    return { out, stampVisible };
  }, orders);
  const ok = res.out.length > 0 && res.out.every((r) => r.status === 'applied') && res.stampVisible;
  return { ok, mode: 'browser', detail: ok ? '' : JSON.stringify(res) };
}

async function main() {
  const { agents, only, useBrowser } = parseArgs(process.argv.slice(2));
  const selectedCases = only ? CASES.filter((c) => only.has(c.id)) : CASES;
  const tempArchive = await fs.mkdtemp(path.join(os.tmpdir(), 'alexandria-bench-arrange-'));
  let exitCode = 1;
  let started = null;
  let browser = null;
  let page = null;

  try {
    await seedSyntheticArchive(tempArchive);
    const idx = await loadArchiveRefIndex(tempArchive);
    if (!idx.has('t-harbor-ledger-1:1')) throw new Error('Synthetic archive failed to index.');

    if (useBrowser) {
      started = await startServer({ archiveDir: tempArchive, port: 0, host: '127.0.0.1' });
      const baseUrl = `http://${started.host}:${started.port}`;
      browser = await launchBrowser();
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
      await authenticateContext(ctx, { baseUrl, token: started.token });
      page = await ctx.newPage();
      await page.goto(`${baseUrl}/ui/index.html?theme=mordant&nohint#library`, { waitUntil: 'load' });
      await page.waitForSelector('#main .page', { timeout: 10000 });
    }
    const baseUrl = started ? `http://${started.host}:${started.port}` : '';

    const summary = {};
    for (const agent of agents) {
      const info = await probeSingleAgent(agent, true);
      if (!info?.installed) {
        console.log(`\n=== ${agent}: NOT INSTALLED (skipped) ===`);
        summary[agent] = { passed: 0, total: selectedCases.length, browserPassed: 0, browserTotal: 0, skipped: true };
        continue;
      }

      console.log(`\n=== ${agent} (${selectedCases.length} requests) ===`);
      let passed = 0;
      let browserPassed = 0;
      let browserTotal = 0;
      const t0All = Date.now();

      for (const tc of selectedCases) {
        const t0 = Date.now();
        try {
          const res = await runConversationTurn(tempArchive, {
            agent,
            prompt: tc.prompt,
            place: tc.place,
            graph: tc.graph || null,
            anchor: tc.anchor || null,
            state: tc.state,
            allowRearrange: true,
            useMcp: true,
          });
          const verdict = tc.check(res);
          let uiRes = { ok: true, mode: 'none' };
          if (verdict.ok && useBrowser && Array.isArray(res.do) && res.do.length > 0) {
            uiRes = await applyInBrowser(page, baseUrl, agent, tc, res.do);
            if (uiRes.mode === 'browser') {
              browserTotal += 1;
              if (uiRes.ok) browserPassed += 1;
            }
          }
          const sec = ((Date.now() - t0) / 1000).toFixed(1);
          const tag = uiRes.mode === 'browser' ? ' [browser]' : uiRes.mode === 'server-validated' ? ' [server-validated]' : '';
          if (verdict.ok && uiRes.ok) {
            passed += 1;
            console.log(`  PASS #${String(tc.id).padStart(2, '0')} (${sec}s)${tag} ${tc.name} — ${verdict.note}`);
          } else {
            const reason = !verdict.ok ? verdict.note : `browser hand.direct refused: ${uiRes.detail}`;
            console.log(`  FAIL #${String(tc.id).padStart(2, '0')} (${sec}s)${tag} ${tc.name} — ${reason}`);
          }
        } catch (err) {
          const sec = ((Date.now() - t0) / 1000).toFixed(1);
          console.log(`  ERR  #${String(tc.id).padStart(2, '0')} (${sec}s) ${tc.name} — ${err?.message || err}`);
        }
      }

      const totalSec = ((Date.now() - t0All) / 1000).toFixed(1);
      const uiPart = browserTotal > 0 ? `, browser-applied ${browserPassed}/${browserTotal}` : '';
      console.log(`--- ${agent}: ${passed}/${selectedCases.length} passed${uiPart} (${totalSec}s) ---`);
      summary[agent] = { passed, total: selectedCases.length, browserPassed, browserTotal, skipped: false };
    }

    console.log('\n=== SUMMARY ===');
    let anyRan = false;
    let anyFailed = false;
    for (const [agent, s] of Object.entries(summary)) {
      if (s.skipped) console.log(`  ${agent}: skipped (not installed)`);
      else {
        anyRan = true;
        if (s.passed < s.total) anyFailed = true;
        const uiPart = s.browserTotal > 0 ? ` (browser-applied ${s.browserPassed}/${s.browserTotal})` : '';
        console.log(`  ${agent}: ${s.passed}/${s.total}${uiPart}`);
      }
    }
    exitCode = (!anyRan || anyFailed) ? 1 : 0;
  } finally {
    if (browser) await browser.close().catch(() => {});
    if (started && typeof started.close === 'function') await started.close().catch(() => {});
    await flushAndCloseNoteIndex(tempArchive).catch(() => {});
    await fs.rm(tempArchive, { recursive: true, force: true }).catch(() => {});
  }
  process.exit(exitCode);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
