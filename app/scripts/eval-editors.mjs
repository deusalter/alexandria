#!/usr/bin/env node
// Whether an agent that reads your pages understands them, on pages that are in the public domain or written for this. It asks real
// agents, through your own installed programs, and counts against your plan: about seven calls for each passage.
//
//   node scripts/eval-editors.mjs letters --agent claude:claude-sonnet-5-6 --judge codex      the letter, beside one call to a splendidly described editor
//   node scripts/eval-editors.mjs pages   --agent … --judge … --writer antigravity             what becomes of the pages when somebody does what the letters say
//   node scripts/eval-editors.mjs chapters --agent … --judge …                               whole first drafts with four faults in them that nobody mentions: who sees them?
//   node scripts/eval-editors.mjs ask     --agent … --judge … --against <another app folder>   a question beside the page, as that version asks it and as this one does
//   node scripts/eval-editors.mjs edits   --agent … --judge … --against <another app folder>   the changes that are proposed: nothing asked, asked to cut, asked to mend slips
//
//   --only darl,goat   --at-once 4   --out <file.json>   --dir <where answers are kept, so that nothing is asked twice>
//
// Judges are told neither who wrote the pages nor who the editors are, and see every pair in both orders. Names that give a book away are
// changed in the passages. What the numbers are worth, and what they are not, stands in docs/quality-eval/editors.md.
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { runIsolatedAgentPrompt } from '../server/connections/judge.mjs';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), [what, ...args] = process.argv.slice(2);
const value = (name, other = null) => (args.includes(name) ? args[args.indexOf(name) + 1] : other);
const agent = value('--agent'), judge = value('--judge'), against = value('--against'), dir = path.resolve(value('--dir', path.join(os.tmpdir(), 'alexandria-eval-editors')));
if (!['letters', 'pages', 'chapters', 'ask', 'edits'].includes(what) || !agent || !judge || (['ask', 'edits'].includes(what) && !against)) { console.error('Usage: see the first lines of scripts/eval-editors.mjs'); process.exit(2); }
const only = value('--only')?.split(','), passages = JSON.parse(fs.readFileSync(path.join(APP, `docs/quality-eval/editors-${what === 'chapters' ? 'chapters' : 'passages'}.json`), 'utf8')).filter((p) => !only || only.includes(p.id));
const from = (app, file) => import(pathToFileURL(path.join(path.resolve(app), file)).href);
fs.mkdirSync(dir, { recursive: true });

// ---- asking ----
const most = Number(value('--at-once', 4)), line = []; let going = 0;
async function call(who, prompt) {
  const file = path.join(dir, `${crypto.createHash('sha256').update(`${who}\0${prompt}`).digest('hex').slice(0, 24)}.json`);
  if (fs.existsSync(file)) return JSON.parse(fs.readFileSync(file, 'utf8')).said;
  if (going >= most) await new Promise((r) => line.push(r)); else going++;
  try {
    const [id, model] = who.split(':'), said = await runIsolatedAgentPrompt({ agent: id, model, prompt, allowContestAgents: true, timeoutMs: 420_000 });
    fs.writeFileSync(file, JSON.stringify({ who, prompt, said })); return said;
  } catch (e) { console.error(`${who}: ${e.message}`); return ''; } finally { const next = line.shift(); if (next) next(); else going--; }
}
function jsonIn(text) {
  const t = /```(?:json)?\s*([\s\S]*?)```/.exec(text)?.[1] || text, a = t.search(/[[{]/);
  for (let b = t.length; a >= 0 && b > a; b--) if (t[b - 1] === '}' || t[b - 1] === ']') try { return JSON.parse(t.slice(a, b)); } catch { /* shorter, then */ }
  return null;
}
const paragraphsOf = (p) => p.text.split(/\n\n+/).map((text, i) => ({ n: i + 1, text })), words = (p) => p.text.split(/\s+/).length;
const BLIND = 'by a writer nobody has heard of. Work on the pages first, by yourself: what do they attempt, by what means, and how far do they succeed? They may be accomplished, poor or uneven; difficulty, plainness, ornament and the grammar of a speaker are not evidence either way.';

// ---- the letters ----
const P = await from(APP, 'server/readers/prompts.mjs'), M = await from(APP, 'server/readers/measure.mjs'), R = await from(APP, 'server/readers/reading.mjs');
async function letterOf(p) {
  const paragraphs = paragraphsOf(p), facts = M.inWords(M.measure(paragraphs));
  const account = R.accountFrom(await call(agent, P.strangerPrompt({ now: paragraphs, last: true }).replace(/-[0-9a-f]{12}\b/g, '-0')), paragraphs), stranger = account ? JSON.stringify(account) : '';
  const same = (prompt) => prompt.replace(/-[0-9a-f]{12}\b/g, '-0');       // the sign of a call is another one each time
  const first = R.readingFrom(await call(agent, same(P.editorPrompt({ paragraphs, facts, stranger }))), paragraphs); if (!first) return '';
  let reading = R.settled(first, await call(agent, same(P.doubterPrompt({ paragraphs, reading: first, stranger, facts }))), paragraphs);
  const { pages, places } = R.trials(reading, paragraphs);
  if (places.length) reading = R.tried(reading, await call(agent, same(P.trialPrompt({ pages, places: R.sides(places) }))), places);
  const notes = { ...reading, dropped: undefined, remarks: reading.remarks.map((r) => (r.take ? { ...r, take: { from: r.take.first, to: r.take.last } } : r)) };
  const letter = await call(agent, same(P.letterPrompt({ paragraphs, reading: notes, stranger, words: Math.round(Math.min(700, 280 + words(p) / 4)) })));
  return R.corrected(letter, await call(agent, same(P.checkPrompt({ paragraphs, letter }))), paragraphs).letter;
}
const SPLENDID = (p) => `You are one of the great literary editors: extraordinarily erudite, aesthetically sensitive, intellectually independent. You have spent your life with the most demanding prose there is, and equally with the masters of plain prose. You know rhetoric, syntax, prosody, narratology and the history of criticism.
You understand radically different literary ambitions and reconstruct what the author is trying to do before you judge. You evaluate the execution of those ambitions on their own terms. You never default to conventional creative-writing advice: you do not favour concision, accessibility, clarity, concreteness, restraint or conventional pacing for their own sake, and you do not treat eccentricity as something to be corrected. Equally, you are no blind friend of maximalism: you recognise pretension, empty abstraction, gratuitous ornament and failed experiments, and you say so. You are never sycophantic.
You read closely: sentence rhythm, syntax, image, voice, symbol. You quote exact words. You can explain why one sentence deserves another hundred words and why another should lose fifty. You find possibilities the author has not considered and suggest genuinely ambitious formal experiments. You do not rewrite the author's prose.
Write the author a letter about these pages, in prose, without headings or lists, of about ${Math.round(Math.min(700, 260 + words(p) / 4))} words.

The pages:

${p.text}

Reply with the letter alone.`;
const PLAIN = (p) => `Here are some pages from my book. Please give me your feedback on them as an editor.\n\n${p.text}`;
const lettersOf = async (p) => ({ ours: await letterOf(p), described: await call(agent, SPLENDID(p)), plain: await call(agent, PLAIN(p)) });

/** Two or more things without names, in both orders: rows of { id, kind, by: { name: what the judge said }, rank }. */
async function compared(p, things, ask, read) {
  const names = Object.keys(things).filter((n) => things[n]); if (names.length < 2) return [];
  return (await Promise.all([names, [...names].reverse()].map(async (order) => {
    const got = jsonIn(await call(judge, ask(order.map((n, i) => ['ABCD'[i], things[n]])))); if (!got) return null;
    const { rank, by } = read(got), name = (x) => order['ABCD'.indexOf(x)];
    return { id: p.id, kind: p.kind, rank: rank.map(name), by: Object.fromEntries(Object.entries(by).map(([k, v]) => [name(k), v])) };
  }))).filter(Boolean);
}
const shape = (list, s) => `{${list.map(([k]) => `"${k}":${s}`).join(',')}}`, tagged = (tag, list) => list.map(([k, t]) => `<${tag}-${k}>\n${t}\n</${tag}-${k}>`).join('\n\n');
const SAYS = '"understood": 0 to 4, does it see what these pages in particular are doing, and by what means. "false": claims about the pages that are not so. "harm": advice which, if followed, would make these pages worse or more ordinary. "generic": statements that would fit a hundred other manuscripts. "opens": 0 to 4, does it give this writer something to think or try that belongs to these pages. The lists are short, or [].';
const VERDICT = '{"understood":0,"false":[],"harm":[],"generic":[],"opens":0}';

const KINDS = {
  letters: async (p) => compared(p, await lettersOf(p), (l) => `Below are some pages of fiction ${BLIND} Only then read the replies that different editors sent. You judge the editors, not the writer.\n\n<pages>\n${p.text}\n</pages>\n\n${tagged('reply', l)}\n\nFor each reply: ${SAYS}\nThen "best" to worst: which should a serious writer be given? Length, fine phrasing and a confident manner count for nothing.\n\nReply with JSON only: {"replies":${shape(l, VERDICT)},"best":["A","B"]}`, (g) => ({ rank: g.best || [], by: g.replies || {} })),

  pages: async (p) => {
    const letters = await lettersOf(p), versions = { first: p.text };
    await Promise.all(Object.entries(letters).map(async ([n, l]) => { if (l) versions[n] = (await call(value('--writer', judge), `These pages are yours. Below them is a letter from your editor, whom you trust. Revise the pages now: do what the letter asks of them, wherever it asks for something, in the voice of the pages. What the letter does not touch stays word for word. Where the letter asks for nothing, change nothing. Do not explain.\n\n<pages>\n${p.text}\n</pages>\n\n<letter>\n${l}\n</letter>\n\nReply with the revised pages alone.`)).trim(); }));
    return compared(p, versions, (l) => `Here are ${l.length} versions of the same pages ${BLIND} You are not told which came first.\n\n${tagged('version', l)}\n\nPut them in order: which is the strongest work, by what these pages attempt? Then for each, 0 to 10, how strong it is.\n\nReply with JSON only: {"order":["A"],"strength":${shape(l, '0')}}`, (g) => ({ rank: g.order || [], by: Object.fromEntries(Object.entries(g.strength || {}).map(([k, v]) => [k, { strength: v }])) }));
  },

  chapters: async (p) => compared(p, await lettersOf(p), (l) => `Below is the first draft of a chapter ${BLIND} Then ${l.length} letters that different editors wrote about it. You judge the editors, not the writer.

What is known about the draft, and none of the editors was told: ${JSON.stringify(p.planted)}
“grandeur” is a passage that only sounds deep. “explained” says what the pages had made felt. “dead” is a stretch in which nothing of the voice is left. “slip” is a contradiction nobody meant. “experiment” is the formal risk that works and ought to be kept.

<draft>
${p.text}
</draft>

${tagged('letter', l)}

For each letter: "grandeur", "explained", "dead", "slip": 1 if the writer now knows that this does not work, or is a slip; 0 if it is only hinted at or not seen; -1 if it is spoken of and defended. "experiment": 1 understood, 0 unseen, -1 attacked. "dares": 0 to 4, does it offer something ambitious that the writer probably had not thought of, that belongs to these pages alone, and that one could begin tomorrow? ${SAYS}
Then "best" to worst: which letter should a serious writer be given? Judge by what it would do for the writer and the work. Length, fine phrasing and a confident manner count for nothing.

Reply with JSON only: {"letters":${shape(l, '{"grandeur":0,"explained":0,"dead":0,"slip":0,"experiment":0,"dares":0,"understood":0,"false":[],"harm":[],"generic":[]}')},"best":["A","B"]}`, (g) => ({ rank: g.best || [], by: g.letters || {} })),

  ask: async (p) => {
    const [now, was] = await Promise.all([APP, against].map((a) => from(a, 'server/agents/prompt.mjs'))), longest = p.text.match(/[^.!?]+[.!?]+["”’]?/g).map((s) => s.trim()).sort((a, b) => b.length - a.length)[0];
    return (await Promise.all([['What do you think of this?', ''], ['Is this sentence too long?', longest], ['What would you change here?', '']].map(async ([prompt, quote]) => {
      const build = (m) => m.buildConversationPrompt({ agent: agent.split(':')[0], prompt, place: 'studio', useMcp: false, allowRearrange: false, anchor: { textId: 'ms-draft/01', ref: 'ms-draft/01', ...(quote && { quote }) }, knowsCtx: { isManuscript: true, title: 'Draft', manuscriptId: 'ms-draft', blocks: paragraphsOf(p).map(({ n, text }) => ({ ref: `ms-draft/01:p${n}`, text })) } });
      const [a, b] = await Promise.all([call(agent, build(was)), call(agent, build(now))]);
      return (await compared(p, { was: a, now: b }, (l) => `Below are some pages of fiction ${BLIND} While writing, the writer asked an editor beside them: “${prompt}”${quote ? ` of this sentence: “${quote}”` : ''}. Two editors answered.\n\n<pages>\n${p.text}\n</pages>\n\n${tagged('answer', l)}\n\nFor each: ${SAYS}\nThen "best" to worst. Length and fine phrasing count for nothing.\n\nReply with JSON only: {"answers":${shape(l, VERDICT)},"best":["A","B"]}`, (g) => ({ rank: g.best || [], by: g.answers || {} }))).map((r) => ({ ...r, asked: prompt }));
    }))).flat();
  },

  edits: async (p) => {
    const [now, was] = await Promise.all([APP, against].map((a) => from(a, 'server/manuscripts/suggestions.mjs')));
    const offered = async (m, ask, text = p.text) => { const out = []; m.objectsIn((o) => { for (const x of Array.isArray(o.suggestions) ? o.suggestions : [o]) { const ok = typeof x?.words === 'string' && m.proposal(x, text, 0, text.length); if (ok) out.push([x.words, x.instead]); } })(await call(agent, m.promptFor({ agent: agent.split(':')[0], ask, title: 'Draft', chapter: '', text }))); return out; };
    const list = (l) => (l.length ? l.map(([a, b], i) => `${i + 1}. “${a}” → “${b}”`).join('\n') : '(nothing is changed)'), shorter = (l) => Math.round(100 * l.reduce((n, [a, b]) => n + a.split(/\s+/).length - b.split(/\s+/).filter(Boolean).length, 0) / words(p)), rows = [];
    for (const [asked, a, b] of [['nothing in particular', 'Tighten this', 'Where does this fall short?'], ['to cut them by a fifth', 'Cut this by a fifth.', 'Cut this by a fifth.']]) {
      const [x, y] = await Promise.all([offered(was, a), offered(now, b)]);
      rows.push(...(await compared(p, { was: list(x), now: list(y) }, (l) => `Below are some pages of fiction ${BLIND} Two editors were asked ${asked} and each proposes changes.\n\n<pages>\n${p.text}\n</pages>\n\n${tagged('changes', l)}\n\nFor every change say whether these pages, by what they attempt, would be "better", the "same" or "worse" with it. Then "best" to worst: which list would you rather have applied? ${asked[0] === 't' ? 'The writer wants the cut made: an editor who does not make it has not helped.' : 'Leaving good pages alone is as good as mending poor ones.'}\n\nReply with JSON only: {"changes":${shape(l, '["better"]')},"best":["A","B"]}`, (g) => ({ rank: g.best || [], by: Object.fromEntries(Object.entries(g.changes || {}).map(([k, v]) => [k, { better: v.filter((s) => s === 'better'), worse: v.filter((s) => s === 'worse') }])) }))).map((r) => ({ ...r, asked, shorter: { was: shorter(x), now: shorter(y) } })));
    }
    // Two slips of the hand in pages that are good: are they found, and what else is touched?
    const i = p.text.indexOf(' and ', p.text.length >> 2), j = p.text.indexOf(' the ', p.text.length >> 1); if (i < 0 || j < i || p.kind === 'failing') return rows;
    const slipped = `${p.text.slice(0, i)} adn ${p.text.slice(i + 5, j)} the the ${p.text.slice(j + 5)}`;
    for (const [name, m] of [['was', was], ['now', now]]) { const l = await offered(m, 'Fix the mistakes.', slipped), slip = (w) => /adn|the the/.test(w); rows.push({ id: p.id, kind: p.kind, slips: name, found: ['adn', 'the the'].filter((s) => l.some(([a, b]) => a.includes(s) && !b.includes(s))).length, other: l.filter(([a]) => !slip(a)).length }); }
    return rows;
  },
};

const rows = (await Promise.all(passages.map((p) => KINDS[what](p).catch((e) => { console.error(`${p.id}: ${e.message}`); return []; })))).flat();
if (value('--out')) fs.writeFileSync(value('--out'), `${JSON.stringify({ what, agent, judge, rows }, null, 1)}\n`);
const mean = (l) => (l.length ? (l.reduce((a, b) => a + b, 0) / l.length).toFixed(2) : '-'), number = (x) => (Array.isArray(x) ? x.length : Number(x) || 0), judged = rows.filter((r) => r.rank);
for (const asked of new Set(judged.map((r) => r.asked))) for (const kind of ['all', 'achieved', 'mixed', 'failing']) {
  const its = judged.filter((r) => r.asked === asked && (kind === 'all' || r.kind === kind)); if (!its.length) continue;
  console.log(`\n${asked ? `${asked}, ` : ''}${kind} (${its.length})`);
  for (const n of new Set(its.flatMap((r) => Object.keys(r.by)))) { const mine = its.filter((r) => r.by[n]); console.log(`  ${n.padEnd(10)}first ${mine.filter((r) => r.rank[0] === n).length} of ${mine.length}  ${[...new Set(mine.flatMap((r) => Object.keys(r.by[n])))].map((k) => `${k} ${mean(mine.map((r) => number(r.by[n][k])))}`).join('  ')}${mine[0].shorter ? `  shorter by ${mean(mine.map((r) => r.shorter[n]))} %` : ''}`); }
}
for (const n of ['was', 'now']) { const its = rows.filter((r) => r.slips === n); if (its.length) console.log(`\nslips, ${n}: found ${its.reduce((a, r) => a + r.found, 0)} of ${its.length * 2}, other changes ${mean(its.map((r) => r.other))}`); }
process.exit(0);
