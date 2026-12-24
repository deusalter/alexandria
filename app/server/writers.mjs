// Who wrote a file. A window skips a change that bears its own name, for it knows what it wrote: so a change may bear a
// window's name only when all of it was written in answer to that window, and by nobody else since.
import { AsyncLocalStorage } from 'node:async_hooks';
import path from 'node:path';

const answering = new AsyncLocalStorage();
const NOBODY = { clientId: null }; // the server's own work, a request that gave no name, or several who wrote one file
const writers = new Map(); // a file or folder -> { by: the request that wrote it, as: how it left it }, until the change has been told
const MOST = 5000;

const asking = () => { const request = answering.getStore(); return request?.open && request.clientId ? request : NOBODY; };

/** The window whose request is being answered, if it gave a name. */
export const askedBy = () => asking().clientId;

/** Answers a request that writes, then tells what it wrote (`tell` is given those files). What it started and goes on by itself is nobody's. */
export async function answerFor(clientId, answer, tell = null) {
  const request = { clientId, open: true };
  try {
    return await answering.run(request, answer);
  } finally {
    request.open = false;
    try {
      if (tell) await tell([...writers].filter(([, { by }]) => by === request).map(([file]) => file));
    } finally {
      for (const [file, { by }] of writers) if (by === request) writers.delete(file);
    }
  }
}

/** Said just before these files are written, moved or taken away. */
export function wrote(...files) {
  for (const file of files) note(file);
}

/** The same of one file, when it is known how it will be: `made` has its time and size. What it is after that is somebody else's. */
export function wroteAs(file, made) {
  note(file, made && stateOf(made.mtimeMs, made.size));
}

/** How a file is, in a word: the index says it the same way. */
export const stateOf = (mtimeMs, size) => `${mtimeMs} ${size}`;

function note(file, as = null) {
  const key = path.resolve(file), by = asking(), before = writers.get(key)?.by;
  writers.set(key, { by: before && before.clientId !== by.clientId ? NOBODY : by, as });
  if (writers.size > MOST) {
    for (const [file, { by }] of writers) {
      if (by === NOBODY) writers.delete(file);
      if (writers.size <= MOST * 0.8) break;
    }
  }
}

/** Said when that did not succeed: what is found there now is somebody else's. */
export function wroteNot(...files) {
  for (const file of files) writers.set(path.resolve(file), { by: NOBODY, as: null });
}

/** The window that wrote this file as it is `now`, or moved the folder it lies in; asked once, when the change is found. */
export function takeWriter(file, now = null) {
  if (writers.size === 0) return null;
  const key = path.resolve(file);
  for (let at = key, up; ; at = up) {
    const { by, as } = writers.get(at) || {};
    if (by) {
      if (as && as !== now) return null;
      if (at === key) writers.delete(key);
      return by.clientId;
    }
    up = path.dirname(at);
    if (up === at) return null;
  }
}
