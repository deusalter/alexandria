// Where a note's name stands in other notes without a link, and what making it one would write.
import assert from 'node:assert/strict';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { startServer } from '../server/index.mjs';

let failed = 0;
async function check(name, fn) {
  try {
    await fn();
    console.log(`PASS: ${name}`);
  } catch (err) {
    failed += 1;
    console.log(`FAIL: ${name} — ${err?.stack || err}`);
  }
}

const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'alexandria-mentions-'));
const srv = await startServer({ archiveDir: dir, port: 0, host: '127.0.0.1' });
const base = `http://127.0.0.1:${srv.port}`;
async function api(method, url, body) {
  const res = await fetch(base + url, {
    method,
    headers: { 'X-Alexandria-Token': srv.token || '', ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body && JSON.stringify(body),
  });
  const json = await res.json();
  assert.ok(res.ok, `${method} ${url} answered ${res.status} ${JSON.stringify(json)}`);
  return json;
}
const make = (p, content) => api('POST', '/api/notes/file', { path: p, content });
const read = async (p) => (await api('GET', `/api/notes/file?path=${encodeURIComponent(p)}`)).note;
const mentions = async (p) => (await api('GET', `/api/notes/mentions?path=${encodeURIComponent(p)}`)).mentions;
const from = (list) => list.map((m) => m.path).sort();

/** Writes what a mention says to write, as the page does. */
async function link(m) {
  const was = await read(m.path);
  assert.equal(was.rev, m.rev);
  assert.equal(was.content.slice(m.at, m.end), m.words);
  const content = was.content.slice(0, m.at) + m.link + was.content.slice(m.end);
  await api('PUT', '/api/notes/file', { path: m.path, content, expectedRev: m.rev });
  return content;
}

try {
  await make('Moby Dick.md', '---\naliases: [the white whale]\n---\n\nA whale.\n');
  await make('Plain.md', 'I have not finished Moby Dick yet. It is long.\n');
  await make('Small.md', 'They hunt The White Whale for years.\n');
  await make('Linked.md', 'See [[Moby Dick]] and [there](Moby%20Dick.md).\n');
  await make('Hidden from links.md', [
    '# Moby Dick',
    '`Moby Dick` and <!-- Moby Dick --> and %% Moby Dick %% and <b title="Moby Dick">x</b>',
    'https://example.com/Moby Dicks, #Moby-Dick, $Moby Dick$, [Moby Dick], Moby Dickens',
    '```',
    'Moby Dick',
    '```',
    '',
  ].join('\n'));

  await check('a name and another name of a note are found, and not inside links, code, headings or comments', async () => {
    const found = await mentions('Moby Dick.md');
    assert.deepEqual(from(found), ['Plain.md', 'Small.md']);
    const plain = found.find((m) => m.path === 'Plain.md');
    assert.equal(plain.text, 'I have not finished Moby Dick yet.');
    assert.equal(plain.text.slice(plain.start, plain.stop), 'Moby Dick');
    assert.equal(plain.link, '[[Moby Dick]]');
    assert.equal(found.find((m) => m.path === 'Small.md').words, 'The White Whale');
  });

  await check('making a mention a link adds only the brackets and the name it leads to', async () => {
    for (const m of await mentions('Moby Dick.md')) await link(m);
    assert.equal((await read('Plain.md')).content, 'I have not finished [[Moby Dick]] yet. It is long.\n');
    // Another name of the note leads to it as it stands.
    assert.equal((await read('Small.md')).content, 'They hunt [[The White Whale]] for years.\n');
    assert.deepEqual(await mentions('Moby Dick.md'), []);
    const back = (await read('Moby Dick.md')).backlinks.map((l) => l.path).sort();
    assert.ok(back.includes('Plain.md') && back.includes('Small.md'), back.join());
  });

  await check('a name that leads elsewhere from where it is written is given its whole address', async () => {
    await api('POST', '/api/notes/folder', { path: 'Films' });
    await api('POST', '/api/notes/folder', { path: 'Books' });
    await make('Films/Solaris.md', 'A film.\n');
    await make('Books/Solaris.md', 'A book.\n');
    await make('Films/List.md', '| Seen |\n| --- |\n| Solaris |\n');
    const [m] = (await mentions('Books/Solaris.md')).filter((x) => x.path === 'Films/List.md');
    assert.equal(m.link, '[[Books/Solaris\\|Solaris]]');
    await link(m);
    const [out] = (await read('Films/List.md')).outgoingLinks;
    assert.equal(out.resolvedPath, 'Books/Solaris.md');
  });

  await check('an ordinary word is a name only with a capital inside a sentence', async () => {
    await make('Mark.md', 'A person.\n');
    await make('Money.md', 'A mark was a coin. Mark the date. # Mark\n');
    await make('Met.md', 'Yesterday I met Mark at the door.\n');
    await make('Pear.md', 'A fruit.\n');
    await make('Fruit.md', 'One pear, two pears.\n');
    assert.deepEqual(from(await mentions('Mark.md')), ['Met.md']);
    assert.deepEqual(await mentions('Pear.md'), []);
    // A name the dictionary only knows with a capital is found however it is written.
    await make('London.md', 'A city.\n');
    await make('Trip.md', 'london, in June.\n');
    assert.deepEqual(from(await mentions('London.md')), ['Trip.md']);
  });

  await check('a private note is not quoted anywhere else', async () => {
    await make('Ishmael.md', 'The one who tells it.\n');
    await make('Secret.md', 'Call me Ishmael, she said.\n');
    assert.deepEqual(from(await mentions('Ishmael.md')), ['Secret.md']);
    await api('POST', '/api/privacy/exclusions', { ref: 'note:Secret.md', kind: 'note' });
    assert.deepEqual(await mentions('Ishmael.md'), []);
  });

  await check('a comment over a block of code moves nothing', async () => {
    await make('Narwhal.md', 'A tusk.\n');
    const text = '%% aside\n\n```\nNarwhal\n```\n\nNarwhal %% and every page of it names the Narwhal once.\n';
    await make('Commented.md', text);
    const [m] = await mentions('Narwhal.md');
    assert.equal(m.words, 'Narwhal');
    assert.equal(m.at, text.lastIndexOf('Narwhal'));
    assert.equal(await link(m), text.slice(0, m.at) + '[[Narwhal]]' + text.slice(m.end));
  });

  await check('little words, the longer of two names, and a footnote', async () => {
    for (const word of ['It', 'Or', 'Who']) await make(`${word}.md`, 'A film.\n');
    await make('Little.md', 'it is, or who knows\n');
    for (const word of ['It', 'Or', 'Who']) assert.deepEqual(await mentions(`${word}.md`), []);
    await make('Zadkiel.md', '---\naliases: [Zadkiel Quorum]\n---\n');
    await make('Foot.md', 'So it was.[^1]\n\n[^1]: said Zadkiel Quorum later.\n[ref]: http://example.com/Zadkiel\n');
    assert.deepEqual((await mentions('Zadkiel.md')).map((x) => x.words), ['Zadkiel Quorum']);
  });

  await check('many notes are answered quickly and not all at once', async () => {
    await make('Queequeg.md', 'A harpooner.\n');
    for (let i = 0; i < 45; i++) await make(`Log ${i}.md`, `Day ${i}. Queequeg slept.\n`);
    const before = Date.now();
    const answer = await api('GET', '/api/notes/mentions?path=Queequeg.md');
    assert.equal(answer.mentions.length, 30);
    assert.equal(answer.more, true);
    assert.ok(Date.now() - before < 2000, `${Date.now() - before} ms`);
  });
} finally {
  await srv.close();
  await fsp.rm(dir, { recursive: true, force: true }).catch(() => {});
}
console.log(`failed: ${failed}`);
process.exit(failed ? 1 : 0);
