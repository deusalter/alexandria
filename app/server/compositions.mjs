/* Compositions: how a graph looks when an agent made it (docs/COMPOSITIONS.md). Each is two files a person can open,
   compositions/<id>.json and the picture of it on their own graph, <id>.jpg. Asking for one sends the agent what the
   graph is, its groups in numbers, and the picture; the app draws what comes back and asks again with that picture. */
import fs from 'node:fs/promises';
import { compose, facts, hidden, numbered, PARTS } from '../ui/graphs/composed.js';
import { again, ask } from '../ui/graphs/telling.js';
import { AGENT_DISPLAY_NAME, assertAgentAllowedOnArchive, normalizeAgentId, streamAgentReply } from './agents/cli.mjs';
import { loadArchive } from './archive.mjs';
import { atomicWriteFile, atomicWriteJson, ensureDir, moveToTrash, readJsonIfExists, safeResolve, slugify } from './fs-atomic.mjs';
import { getCachedGraph } from './graph-cache.mjs';
import { getExclusions, loadArchiveExclusionMap, matchExclusion, recordOutbound } from './memory/index.mjs';

const DIR = 'compositions';
const LONGEST = 16_000; // characters of a composition; the longest an agent made so far was six thousand
const MOST_SAID = 4 * LONGEST; // characters of an answer, with whatever else it says
const PICTURE = 2 * 1024 * 1024;
const PATIENCE = 420_000; // an agent that looks at a picture and thinks about it takes from half a minute to five
export const MOST_BYTES = 4 * 1024 * 1024; // of a request that carries a picture

const refusal = (statusCode, message) => Object.assign(new Error(message), { statusCode });
const words = (v, most) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, most) : '');

/** How long it is as JSON, or Infinity when it is nested deeper than can be written. */
const lengthOf = made => {
  try {
    return JSON.stringify(made).length;
  } catch {
    return Infinity;
  }
};

/** What is kept of a composition: what the app knows, checked, and nothing else that came with it. */
export function readComposition(made) {
  if (!made || typeof made !== 'object' || Array.isArray(made)) throw refusal(400, 'That is not a composition.');
  if (lengthOf(made) > LONGEST) throw refusal(400, `A composition is at most ${LONGEST} characters long.`);
  let c;
  try {
    c = compose(made);
  } catch (e) {
    throw refusal(400, e.message);
  }
  const out = { graph: c.graph, title: c.title || 'Untitled' };
  for (const k of ['colours', 'names', ...Object.keys(PARTS[c.graph])]) if (made[k]) out[k] = { ...made[k] };
  if (Object.keys(c.groups).length) out.groups = c.groups;
  if (c.reason) out.reason = c.reason;
  return out;
}
function readPicture(data) {
  const jpeg = typeof data === 'string' ? Buffer.from(data.replace(/^data:image\/jpeg;base64,/, ''), 'base64') : null;
  if (!jpeg || jpeg.length < 100 || jpeg.length > PICTURE || jpeg.readUInt16BE(0) !== 0xffd8)
    throw refusal(400, 'A picture of it is needed, as a JPEG.');
  return jpeg;
}

// ---------- the ones that are kept ----------
const placeOf = (archiveDir, id, ext) => safeResolve(archiveDir, DIR, `${id}.${ext}`);
const there = file =>
  fs.stat(file).then(
    s => s.isFile(),
    () => false,
  );

export async function listCompositions(archiveDir) {
  const names = await fs.readdir(safeResolve(archiveDir, DIR)).catch(() => []);
  const all = await Promise.all(
    names
      .filter(n => /^[a-z0-9-]+\.json$/.test(n))
      .map(async n => {
        const id = n.slice(0, -5);
        try {
          const kept = await readJsonIfExists(placeOf(archiveDir, id, 'json'));
          return {
            id,
            agent: normalizeAgentId(kept.agent),
            made: words(kept.made, 40),
            ...readComposition(kept),
            wish: words(kept.wish, 400) || undefined,
          };
        } catch {
          return null; // written by hand, or by a later version: it stays where it is and is not offered
        }
      }),
  );
  return all.filter(Boolean).sort((a, b) => (a.made < b.made ? 1 : a.made > b.made ? -1 : a.id < b.id ? -1 : 1));
}
/** What nobody would find in it. Your notes in folders have a place of their own, which nothing an agent composed changes;
    only in the window are they panes among the panes. */
function hides(made, graph, works) {
  const own = graph.clusters.map(c => made.graph !== 'cloisonne' && c.kind === 'folder'),
    at = own.map((is, i) => i - own.slice(0, i).filter(Boolean).length),
    now = new Map(); // where each thing went
  const nodes = graph.nodes.filter((n, i) => !own[n.cluster] && now.set(i, now.size)).map(n => ({ ...n, cluster: at[n.cluster] || 0 })),
    edges = graph.edges
      .filter(e => now.has(e.source) && now.has(e.target))
      .map(e => ({ source: now.get(e.source), target: now.get(e.target) }));
  if (!nodes.length) return null;
  const drawn = { nodes, edges, clusters: graph.clusters.filter((_, i) => !own[i]) };
  return hidden(made, facts(drawn, works, { kept: made.groups }), nodes);
}
// One after another: two of the same title at the same moment would take the same name.
let turn = Promise.resolve();
export function keepComposition(archiveDir, given) {
  const mine = turn.then(() => keepNow(archiveDir, given));
  turn = mine.catch(() => {});
  return mine;
}
async function keepNow(archiveDir, { composition, agent, wish, picture }) {
  const made = readComposition(composition),
    jpeg = readPicture(picture),
    by = normalizeAgentId(agent);
  if (!by) throw refusal(400, 'A composition is signed by the agent who made it: claude, codex or antigravity.');
  const [graph, archive] = await Promise.all([getCachedGraph(archiveDir), loadArchive(archiveDir)]),
    lost = hides(made, graph, archive.works);
  if (lost) throw refusal(422, lost);
  await ensureDir(safeResolve(archiveDir, DIR));
  const base = slugify(made.title, 'untitled');
  let id = base;
  for (let n = 2; (await there(placeOf(archiveDir, id, 'json'))) || (await there(placeOf(archiveDir, id, 'jpg'))); n++) id = `${base}-${n}`;
  const kept = { ...made, agent: by, made: new Date().toISOString(), ...(words(wish, 400) ? { wish: words(wish, 400) } : {}) };
  await atomicWriteFile(placeOf(archiveDir, id, 'jpg'), jpeg, null); // first: one without a picture could not be leafed through
  await atomicWriteJson(placeOf(archiveDir, id, 'json'), kept);
  return { id, ...kept };
}
const known = async (archiveDir, id) => {
  if (!/^[a-z0-9-]+$/.test(id) || !(await there(placeOf(archiveDir, id, 'json')))) throw refusal(404, 'There is no such composition.');
};
export async function pictureOfComposition(archiveDir, id) {
  await known(archiveDir, id);
  return fs.readFile(placeOf(archiveDir, id, 'jpg')).catch(() => {
    throw refusal(404, 'Its picture is gone.');
  });
}
export async function removeComposition(archiveDir, id) {
  await known(archiveDir, id);
  await moveToTrash(archiveDir, placeOf(archiveDir, id, 'json'));
  if (await there(placeOf(archiveDir, id, 'jpg'))) await moveToTrash(archiveDir, placeOf(archiveDir, id, 'jpg'));
}
/** The composition to hand to somebody else: how it looks, its title and who made it. What the agent said of your things,
    what you asked for, and which of your books has which number stay with you. */
export async function compositionToHandOn(archiveDir, id) {
  await known(archiveDir, id);
  const kept = await readJsonIfExists(placeOf(archiveDir, id, 'json')).catch(() => null);
  if (!kept) throw refusal(422, 'Its file cannot be read any more.');
  const { groups: _groups, reason: _reason, ...made } = readComposition(kept);
  return { agent: normalizeAgentId(kept.agent), ...made };
}

// ---------- asking for one ----------
/** The groups of the graph that nothing is said of, by their place: one of their things is kept from agents. */
async function privateGroups(archiveDir, graph) {
  const exclusions = await getExclusions(archiveDir),
    out = new Set();
  if (!exclusions.items.length) return out;
  const map = await loadArchiveExclusionMap(archiveDir),
    shut = ref => Boolean(ref && matchExclusion(exclusions, ref, {}, map));
  graph.clusters.forEach((c, i) => {
    if ((c.workIds || []).some(shut) || (c.folders || []).some(f => shut(`note-folder:${f || '.'}`))) out.add(i);
  });
  for (const n of graph.nodes) if (!out.has(n.cluster || 0) && shut(n.ref || n.id)) out.add(n.cluster || 0);
  return out;
}
/** Whether a picture for an agent has to be made without the names, because something in the graph is private. */
export const isNameless = async archiveDir => (await privateGroups(archiveDir, await getCachedGraph(archiveDir))).size > 0;

/** The JSON object in what an agent said, whatever stands around it. */
function objectIn(said) {
  const from = said.indexOf('{'),
    to = said.lastIndexOf('}');
  if (from < 0 || to < from) return null;
  try {
    return JSON.parse(said.slice(from, to + 1));
  } catch {
    return null;
  }
}

/** What an agent is told of a composition from before: without the list of which group has which number, for an id is made
    of a title. As soon as anything here is private it is told only how it draws: a title, a reason or a name of its own may
    be of something you have marked since. told() says the same of other words about it. */
function fromBefore(made, graph, careful) {
  const { groups: _groups, ...rest } = made || {};
  if (!careful) return { made: rest, told: text => text };
  const plain = new Map();
  for (const [k, letter] of [
    ['colours', 'c'],
    ['names', 'n'],
  ])
    Object.keys(rest[k] || {}).forEach((name, i) => plain.set(name, letter + (i + 1)));
  const told = text => String(text).replace(/(?<![#\w])[A-Za-z_]\w*/g, word => plain.get(word) ?? word),
    values = (of, name = k => k) =>
      Object.fromEntries(Object.entries(of || {}).map(([k, v]) => [name(k), typeof v === 'number' ? v : told(v)])),
    out = { graph };
  for (const k of ['colours', 'names']) if (rest[k]) out[k] = values(rest[k], told);
  for (const [k, part] of Object.entries(PARTS[graph]))
    if (rest[k]) out[k] = Object.fromEntries(Object.entries(values(rest[k])).filter(([gives]) => Object.hasOwn(part.gives, gives)));
  return { made: out, told };
}

/** Asks an agent for a composition, or, with { composition, picture } of what it made, to look at it and mend it. from: the id
    of a kept one that is to be changed.
    tell(event, data): 'colour' { name, hex } and 'title' { title } while it is still writing. Resolves to
    { composition }, { refused, attempt } when the app cannot draw what it wrote (attempt goes along when it is asked to mend it), or { done: true } when it leaves it as it is. */
export async function askForComposition(archiveDir, body, { signal, tell = () => {}, runner = null } = {}) {
  const agent = normalizeAgentId(body.agent);
  if (!agent) throw refusal(400, 'Invalid agent. Expected claude, codex, or antigravity.');
  if (!Object.hasOwn(PARTS, body.graph)) throw refusal(400, `Graph must be one of ${Object.keys(PARTS).join(', ')}.`);
  const picture = readPicture(body.picture),
    before = body.composition ? readComposition(body.composition) : null,
    refused = words(body.refused, 600), // why the app could not draw the one before
    attempt = refused && body.attempt && lengthOf(body.attempt) <= LONGEST ? body.attempt : before, // its own words, back to it
    wish = words(body.wish, 400),
    rounds = Math.min(4, Math.max(1, Number(body.rounds) || 2)),
    round = Math.min(rounds, Math.max(1, Number(body.round) || 1));
  if (before && before.graph !== body.graph)
    throw refusal(400, `That composition is for the ${before.graph}, and not for the ${body.graph}.`);
  await assertAgentAllowedOnArchive(archiveDir, agent);
  const [graph, archive] = await Promise.all([getCachedGraph(archiveDir), loadArchive(archiveDir)]);
  if (body.from) await known(archiveDir, String(body.from));
  const had = body.from ? readComposition(await readJsonIfExists(placeOf(archiveDir, String(body.from), 'json'))) : null;
  if (had && had.graph !== body.graph) throw refusal(400, 'That picture is of another graph.');
  const withheld = await privateGroups(archiveDir, graph);
  if (withheld.size && !body.nameless) throw refusal(409, 'Something here is private: the picture has to be made without the names.');
  // As soon as anything here is private, nothing that was said of your things goes along: it may name what is private by now.
  const careful = (await getExclusions(archiveDir)).items.length > 0,
    was = fromBefore(attempt, body.graph, careful),
    why = refused && was.told(refused),
    have = had && fromBefore({ ...had, reason: undefined }, body.graph, careful).made;
  const groups = numbered(graph, (before || had)?.groups),
    how = { works: archive.works, kept: groups, withheld, nameless: Boolean(body.nameless), wish, have };
  const prompt =
    before || refused ? again(body.graph, graph, was.made, { ...how, round, rounds, refused: why }) : ask(body.graph, graph, how);
  const told = graph.clusters.map((c, i) => (withheld.has(i) ? null : c.name)).filter(Boolean);
  await recordOutbound(archiveDir, {
    agent,
    purpose: 'graph:compose',
    place: 'graph',
    items: [
      { ref: null, kind: 'graph', title: 'The groups of your graph, in numbers', text: told.join('\n') },
      {
        ref: null,
        kind: 'picture',
        title: how.nameless ? 'A picture of your graph, without the names' : 'A picture of your graph, with the names on it',
        text: how.nameless ? '' : told.join('\n'),
      },
      ...(had ? [{ ref: null, kind: 'composition', title: 'The picture you want changed', text: JSON.stringify(have) }] : []),
      ...(wish ? [{ ref: null, kind: 'wish', title: 'What you asked for', text: wish }] : []),
      ...(before || refused
        ? [{ ref: null, kind: 'composition', title: 'What it had made', text: [JSON.stringify(was.made), why].filter(Boolean).join('\n') }]
        : []),
    ],
    excluded: [...withheld].slice(0, 30).map(i => ({ ref: graph.clusters[i].id, reason: 'Marked never to be sent.' })),
    promptChars: prompt.length,
  });

  tell('asked', {});
  let said = '',
    title = '';
  const mixed = new Set(),
    enough = new AbortController(); // it says more than anybody could use
  const whole = await streamAgentReply({
    agent,
    prompt,
    typed: wish,
    archiveDir,
    signal: signal ? AbortSignal.any([signal, enough.signal]) : enough.signal,
    useMcp: false,
    timeoutMs: PATIENCE,
    image: picture,
    runner,
    onDelta(chunk) {
      if (enough.signal.aborted) return;
      const from = Math.max(0, said.length - 80); // a colour may be cut in two
      said += chunk;
      if (said.length > MOST_SAID) return enough.abort();
      for (const [, name, hex] of said.slice(from).matchAll(/"(\w{1,24})"\s*:\s*"(#[0-9a-fA-F]{6})"/g)) {
        if (mixed.has(name)) continue;
        mixed.add(name);
        tell('colour', { name, hex });
      }
      const named = !title && /"title"\s*:\s*"([^"\\]{1,80})"/.exec(said);
      if (named) tell('title', { title: (title = named[1]) });
    },
  }).catch(e => {
    if (enough.signal.aborted && !signal?.aborted) return '';
    throw e;
  });
  if (enough.signal.aborted) return { refused: `It was longer than ${MOST_SAID} characters.`, attempt };
  const made = objectIn(whole);
  if (!made) return { refused: 'It was not one JSON object.', attempt };
  if (made.done && before) return { done: true };
  try {
    const read = readComposition({ ...made, graph: body.graph, groups }),
      lost = hides(read, graph, archive.works);
    if (lost) return { refused: lost, attempt: made };
    return { composition: { ...read, agent, ...(wish ? { wish } : {}) } };
  } catch (e) {
    return { refused: e.message, ...(lengthOf(made) <= LONGEST ? { attempt: made } : {}) };
  }
}
export const nameOf = agent => AGENT_DISPLAY_NAME[normalizeAgentId(agent)] || 'The agent';
