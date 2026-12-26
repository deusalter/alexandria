/* Asking an agent through the server, and reading its reply as it arrives (server-sent events). */
import { WINDOW, api } from './archive.js';

const UNREACHABLE = 'Network unavailable — could not reach the agent.';

/** One frame of the stream as { kind, data }, or null when it says nothing. */
function readFrame(raw, otherwise) {
  let kind = '';
  const lines = [];
  for (const line of raw.split('\n')) {
    if (!line || line.startsWith(':')) continue;
    const colon = line.indexOf(':');
    const field = colon === -1 ? line : line.slice(0, colon);
    const value = colon === -1 ? '' : line.slice(colon + 1).replace(/^ /, '');
    if (field === 'event') kind = value.trim();
    else if (field === 'data') lines.push(value);
  }
  if (!kind && !lines.length) return null;
  let data = lines.join('\n') || null;
  if (data) try { data = JSON.parse(data); } catch (e) {}
  return { kind: kind || (data && typeof data === 'object' && data.type) || otherwise, data };
}

/** Hands over the frames of a stream as they arrive, until take(text) says it has enough: then true. */
async function framesOf(res, take, stopped) {
  const reader = res.body.getReader(), decoder = new TextDecoder();
  let buffer = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (stopped()) return true;
    buffer = (buffer + decoder.decode(value, { stream: !done })).replace(/\r\n/g, '\n');
    const frames = buffer.split('\n\n');
    buffer = done ? '' : frames.pop();
    for (const raw of frames) if (take(raw)) { reader.cancel().catch(() => {}); return true; }
    if (done) return false;
  }
}

/** Listens to what the server tells, onEvent(kind, data), until ctrl is stopped. When it is cut off it asks again.
    An EventSource cannot send the secret of this run. */
export async function hearServer(url, ctrl, onEvent) {
  const stopped = () => ctrl.signal.aborted;
  while (!stopped()) {
    try {
      const res = await fetch(url, { headers: { Accept: 'text/event-stream' }, signal: ctrl.signal, cache: 'no-store' });
      if (res.ok) await framesOf(res, raw => { const f = raw.trim() ? readFrame(raw, '') : null; if (f) onEvent(f.kind, f.data); }, stopped);
    } catch (e) {}
    if (!stopped()) await new Promise(r => setTimeout(r, 1500));
  }
}

/** A name for what is asked, by which it can be stopped: with one it goes on when this window is gone (server/agents/going-on.mjs). */
export const newRun = () => 'r-' + crypto.randomUUID();
/** Stops an answer by that name, or by the conversation it is given in. It is told also when this window closes now. */
export const stopRun = name => api('POST', '/api/answers/' + encodeURIComponent(name) + '/stop', null, { keepalive: true });

/** Sends payload to url, or with none only listens there, and hands over each event: onEvent(kind, data). Events of no kind are called
    `otherwise`. Ends when onEvent returns true (it has what it needs), or with onFail(sentence) when the
    agent failed, could not be reached, or stopped before it was done. Stopping ctrl stops it silently.
    onFail(sentence, data): data is what the server said of it.
    letGoBy: until then an answer you have just stopped may still be ending on the server (409), and is waited for. */
export async function askServer(url, payload, { ctrl, otherwise, onEvent, onFail, unfinished, letGoBy = 0 }) {
  const stopped = () => ctrl.signal.aborted;
  const take = raw => {
    const f = raw.trim() ? readFrame(raw, otherwise) : null;
    if (!f) return false;
    if (f.kind !== 'error') return onEvent(f.kind, f.data) === true;
    onFail((f.data && typeof f.data === 'object' ? f.data.message || f.data.error : f.data) || 'The agent could not answer.', f.data);
    return true;
  };
  try {
    const send = () => fetch(url, {
      method: payload ? 'POST' : 'GET',
      headers: { ...(payload && { 'Content-Type': 'application/json' }), Accept: 'text/event-stream, application/json', 'X-Alexandria-Client': WINDOW },
      body: payload ? JSON.stringify(payload) : undefined, signal: ctrl.signal, cache: 'no-store',
    });
    let res = await send();
    while (res.status === 409 && performance.now() < letGoBy) { await new Promise(done => setTimeout(done, 200)); res = await send(); }
    const isJson = (res.headers.get('content-type') || '').includes('application/json');
    if (!res.ok) {
      const said = isJson ? await res.json().catch(() => null) : (await res.text()).trim();
      onFail((said && typeof said === 'object' ? said.message || said.error : said) || 'Request failed (' + res.status + ').', said);
      return;
    }
    if (isJson) {
      const data = await res.json();
      if (data.error) onFail(data.message || data.error); else onEvent('done', data);
      return;
    }
    if (!await framesOf(res, take, stopped)) unfinished();
  } catch (err) {
    if (!stopped()) onFail(UNREACHABLE);
  }
}
