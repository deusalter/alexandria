// Answers that go on without their window. A window that names its answer when it asks may close or be opened again: the
// answer is finished here all the same, whoever comes back is told what was said so far and hears the rest, and it ends
// only when it is stopped by that name, or with the server. One without a name ends when whoever asked goes away.

import path from 'node:path';

import { untilGone } from '../http.mjs';

const NAME = /^r-[\w-]{8,64}$/;
const STOP_KEPT = 30_000; // a Stop may overtake the question it stops
const MOST_LEFT = 20;

const archives = new Map(); // archive → { closing, runs: Set, stops: Map(name → timer), left: [conversation], morning }

function at(archiveDir) {
  const key = path.resolve(archiveDir);
  if (!archives.has(key)) archives.set(key, { closing: false, runs: new Set(), stops: new Map(), left: [], morning: null });
  return archives.get(key);
}
const refuse = (statusCode, message) => Object.assign(new Error(message), { statusCode });
const named = (room, name) => [...room.runs].find((r) => r.name === name || (r.threadId && r.threadId === name) || (r.draft && r.draft === name));
const frame = (event, data) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;

/**
 * An answer begins. Take it before the first thing you wait for, and call end() when nothing more is said.
 * about: { name, threadId } of a conversation, { name, morning: { agent, request, worn } } of the morning page, or { name, draft }
 * of the manuscript it is about: that one shows what came of it by itself, and is not brought to anybody.
 */
export function goOn(archiveDir, res, { name = null, threadId = null, morning = null, draft = null } = {}) {
  const room = at(archiveDir);
  if (typeof name !== 'string' || !NAME.test(name)) name = null;
  if (name && named(room, name)) throw refuse(409, 'This was asked already.');
  const controller = name ? new AbortController() : untilGone(res), hears = new Set();
  let known, over;
  const run = {
    name, threadId, morning, draft, controller, signal: controller.signal, turn: null, text: '', stopped: false, taken: false,
    known: new Promise((ok) => { known = ok; }), done: new Promise((ok) => { over = ok; }),
    get heard() { return hears.size > 0; },
    /** Whoever asked, or came back, hears it from now on. */
    open(who) {
      if (who.destroyed || who.writableEnded) return;
      who.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
      who.flushHeaders?.();
      hears.add(who);
      who.on('close', () => { hears.delete(who); if (!hears.size) run.taken = false; });
      if (run.turn) who.write(frame('started', { ...run.turn, text: run.text }));
    },
    /** Says something to all who listen. False when nobody does. */
    tell(event, data) {
      if (event === 'started') { run.turn = data; run.threadId = data.threadId || threadId; known(); }
      if (event === 'delta') run.text += data.text;
      if (event === 'done' || event === 'error') run.last = { event, unheard: !hears.size };
      for (const who of hears) if (!who.writableEnded) who.write(frame(event, data));
      return hears.size > 0;
    },
    end() {
      if (!room.runs.delete(run)) return;
      if (name && run.last?.unheard && !run.stopped) {
        if (morning) room.morning = run.last.event === 'error' ? { ...morning, failed: true } : null; // a page is kept with what was asked (arrange.mjs)
        else if (run.threadId) room.left = [...room.left.filter((id) => id !== run.threadId), run.threadId].slice(-MOST_LEFT);
      }
      for (const who of hears) if (!who.writableEnded) who.end();
      known();
      over();
    },
  };
  room.runs.add(run);
  if (name && room.stops.has(name)) { run.stopped = true; controller.abort(); }
  if (room.closing) controller.abort(); // what you asked is kept, and no agent gets it
  return run;
}

/** Stops an answer by its name or its conversation, wherever it was asked. */
export function stopAnswer(archiveDir, name) {
  const room = at(archiveDir), run = named(room, name);
  if (run) { run.stopped = true; run.controller.abort(); return { stopped: true, ...(run.threadId ? { threadId: run.threadId } : {}) }; }
  if (NAME.test(name) && !room.stops.has(name)) room.stops.set(name, setTimeout(() => room.stops.delete(name), STOP_KEPT).unref());
  return { stopped: false };
}

/** Lets res hear an answer from where it is. False when it is not being given any more. */
export function hearAnswer(archiveDir, name, res) {
  const run = named(at(archiveDir), name);
  run?.open(res);
  return !!run;
}

/** Whether an answer is being given in this conversation now. */
export const isAnswering = (archiveDir, threadId) => [...(archives.get(path.resolve(archiveDir))?.runs || [])].some((r) => r.threadId === threadId);

/** What is being asked about a manuscript now, as it was said when it began, or null. */
export const askedOf = (archiveDir, draft) => [...(archives.get(path.resolve(archiveDir))?.runs || [])].find((r) => r.draft === draft && r.turn)?.turn || null;

/** What went on while its window was gone, each told once when it is over: { conversations: [id], morning: { run, agent, request, worn } | { failed } | null }. */
export async function takeLeft(archiveDir) {
  const room = at(archiveDir), alone = () => [...room.runs].filter((r) => r.name && !r.draft && !r.heard && !r.stopped && !r.taken);
  await Promise.all(alone().filter((r) => !r.morning && !r.threadId).map((r) => r.known)); // asked a moment ago, it has no number yet
  const going = alone(), page = going.findLast((r) => r.morning), { left, morning } = room;
  Object.assign(room, { left: [], morning: null });
  if (page) page.taken = true;
  return {
    conversations: [...new Set([...left, ...going.map((r) => r.threadId)])].filter(Boolean),
    morning: page ? { ...page.morning, run: page.name } : morning,
  };
}

/** When the app closes: the agents' programs end, and what had come is kept. */
export async function closeAnswers(archiveDir) {
  const room = at(archiveDir);
  room.closing = true;
  for (const run of room.runs) run.controller.abort();
  await Promise.all([...room.runs].map((r) => r.done));
}
export function forgetAnswers(archiveDir) {
  const key = path.resolve(archiveDir);
  for (const timer of archives.get(key)?.stops.values() || []) clearTimeout(timer);
  archives.delete(key);
}
