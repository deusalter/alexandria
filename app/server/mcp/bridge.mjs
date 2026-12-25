import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import http from 'node:http';
import readline from 'node:readline';

const LIMIT = 4 * 1024 * 1024;

/* The archive's tools at an address of this computer, for one question of one agent. Codex starts servers of its own only
   where it may also touch files; one that it asks over HTTP it may have without. Behind the address runs the same server
   that the other agents start. Only who has the key is heard, and both are gone with the answer. */
export async function bridgeMcp(command, args, env) {
  const key = crypto.randomBytes(32).toString('hex');
  const want = Buffer.from(`Bearer ${key}`);
  const waiting = new Map(); // the id of a request → what takes its answer
  let child = null;
  let closed = false;

  const giveUp = () => {
    child = null;
    for (const [id, done] of waiting) done({ jsonrpc: '2.0', id, error: { code: -32603, message: 'The archive does not answer.' } });
    waiting.clear();
  };
  const begin = () => {
    const started = spawn(command, args, { env, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
    started.on('error', giveUp);
    started.on('close', giveUp);
    started.stdin.on('error', () => {});
    readline.createInterface({ input: started.stdout, crlfDelay: Infinity }).on('line', (line) => {
      let msg;
      try { msg = JSON.parse(line); } catch { return; }
      const done = waiting.get(msg?.id);
      waiting.delete(msg?.id);
      done?.(msg);
    });
    return started;
  };

  const server = http.createServer((req, res) => {
    const end = (status, body) => {
      if (res.destroyed || res.writableEnded) return;
      res.writeHead(status, body ? { 'content-type': 'application/json' } : {});
      res.end(body ? JSON.stringify(body) : undefined);
    };
    const has = Buffer.from(String(req.headers.authorization || ''));
    if (has.length !== want.length || !crypto.timingSafeEqual(has, want)) return end(401);
    if (req.method !== 'POST') return end(405);
    const parts = [];
    let size = 0;
    req.on('data', (part) => {
      size += part.length;
      if (size > LIMIT) { end(413); req.destroy(); } else parts.push(part);
    });
    req.on('end', () => {
      let msg;
      try { msg = JSON.parse(Buffer.concat(parts).toString('utf8')); } catch { return end(400); }
      if (!msg || typeof msg !== 'object' || Array.isArray(msg)) return end(400);
      if (closed) return end(503);
      child ||= begin();
      if (msg.id === undefined || msg.id === null) end(202);
      else {
        waiting.set(msg.id, (answer) => end(200, answer));
        res.on('close', () => waiting.delete(msg.id));
      }
      child.stdin.write(JSON.stringify(msg) + '\n');
    });
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });

  return {
    url: `http://127.0.0.1:${server.address().port}/mcp`,
    key,
    async close() {
      if (closed) return;
      closed = true;
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
      if (!child) return;
      // It ends by itself when nothing more can come, and first finishes what it writes.
      const last = child;
      const gone = new Promise((resolve) => last.once('close', resolve));
      last.stdin.end();
      const late = setTimeout(() => last.kill(), 2000);
      await gone;
      clearTimeout(late);
    },
  };
}
