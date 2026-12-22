/* Asking an agent through the server, and reading its reply as it arrives (server-sent events). */
import { WINDOW } from './archive.js';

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

/** Sends payload to url and hands over each event: onEvent(kind, data). Events of no kind are called
    `otherwise`. Ends when onEvent returns true (it has what it needs), or with onFail(sentence) when the
    agent failed, could not be reached, or stopped before it was done. Stopping ctrl stops it silently.
    letGoBy: until then an answer you have just stopped may still be ending on the server (409), and is waited for. */
export async function askServer(url, payload, { ctrl, otherwise, onEvent, onFail, unfinished, letGoBy = 0 }) {
  const stopped = () => ctrl.signal.aborted;
  const take = raw => {
    const f = raw.trim() ? readFrame(raw, otherwise) : null;
    if (!f) return false;
    if (f.kind !== 'error') return onEvent(f.kind, f.data) === true;
    onFail((f.data && typeof f.data === 'object' ? f.data.message || f.data.error : f.data) || 'The agent could not answer.');
    return true;
  };
  try {
    const send = () => fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream, application/json', 'X-Alexandria-Client': WINDOW },
      body: JSON.stringify(payload), signal: ctrl.signal, cache: 'no-store',
    });
    let res = await send();
    while (res.status === 409 && performance.now() < letGoBy) { await new Promise(done => setTimeout(done, 200)); res = await send(); }
    const isJson = (res.headers.get('content-type') || '').includes('application/json');
    if (!res.ok) {
      const said = isJson ? await res.json().catch(() => null) : (await res.text()).trim();
      onFail((said && typeof said === 'object' ? said.message || said.error : said) || 'Request failed (' + res.status + ').');
      return;
    }
    if (isJson) {
      const data = await res.json();
      if (data.error) onFail(data.message || data.error); else onEvent('done', data);
      return;
    }
    const reader = res.body.getReader(), decoder = new TextDecoder();
    let buffer = '';
    for (;;) {
      const { value, done } = await reader.read();
      if (stopped()) return;
      buffer = (buffer + decoder.decode(value, { stream: !done })).replace(/\r\n/g, '\n');
      const frames = buffer.split('\n\n');
      buffer = done ? '' : frames.pop();
      for (const raw of frames) if (take(raw)) { reader.cancel().catch(() => {}); return; }
      if (done) break;
    }
    if (!stopped()) unfinished();
  } catch (err) {
    if (!stopped()) onFail(UNREACHABLE);
  }
}
