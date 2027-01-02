import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import { contentRevision } from '../../server/fs-atomic.mjs';

const day = new Date().toISOString().slice(0, 10);
export const dayFile = `memory/yours/${day}-shore.md`;
export const dayHead = `---\nid: h-${day}-shore\ndate: ${day}\ntitle: Shore\n---\n\n`;
const ms = 'manuscripts/ms-estuary';
const draft = `/api/${ms}/draft`;
const dayUrl = `/api/memory/h-${day}-shore`;
const noteUrl = '/api/notes/file';
const vaultUrl = '/api/notes/import/obsidian/run?stream=1';
const read = (dir, file) => fs.readFileSync(path.join(dir, file), 'utf8');

async function save(dir, api, measure, phase) {
  const order = JSON.parse(read(dir, ms + '/manuscript.json')).chapters.map(({ n, title }) => ({ n, title }));
  const chapter = ms + '/01-tide-1.md';
  const file = 'Field 0.md';
  const notes = 'memory/notes/' + file;
  const before = read(dir, chapter);
  const old = read(dir, notes);
  const was = read(dir, dayFile).slice(dayHead.length);
  // A punctuation edit keeps the word count unchanged.
  const text = before + '!';
  const content = old + ' A new line.';
  const body = was + ' High water.';
  async function put(name, url, payload, rel, expected) {
    // Observe the atomic replacement separately from the HTTP response.
    const file = path.join(dir, rel);
    let disk;
    const watcher = fs.watch(path.dirname(file), (_, name) => {
      if (name === path.basename(file) && !disk && fs.existsSync(file) && read(dir, rel) === expected) disk = performance.now();
    });
    const start = performance.now();
    try {
      const res = await api(url, 'PUT', payload);
      await res.json();
      const end = performance.now();
      assert.ok(read(dir, rel) === expected, name + ' not on disk at the reply');
      measure(phase + ' ' + name + ' disk by', (disk || end) - start);
      measure(phase + ' ' + name + ' reply', end - start);
    } finally { watcher.close(); }
  }
  await Promise.all([
    put('chapter', draft, { order, texts: { '01': text }, base: { '01': contentRevision(before) } }, chapter, text),
    put('note', noteUrl, { path: file, expectedRev: contentRevision(old), content }, notes, content),
    put('day', dayUrl, { was, body }, dayFile, dayHead + body),
  ]);
}

async function duringImport(dir, api, measure, vaultPath) {
  const start = performance.now();
  const res = await api(vaultUrl, 'POST', { vaultPath, folders: [{ path: 'Coast', action: 'notes' }] });
  let buffer = '', saved = false, copied;
  for await (const chunk of res.body.pipeThrough(new TextDecoderStream())) {
    buffer += chunk;
    const events = buffer.split('\n\n');
    buffer = events.pop();
    for (const event of events) {
      const data = event.split('\ndata: ')[1];
      if (!data) continue;
      const value = JSON.parse(data);
      if (event.startsWith('event: error')) throw new Error(value.message);
      if (event.startsWith('event: done')) copied = value.report.copied;
      if (!saved && event.startsWith('event: progress') && value.done >= 50 && value.done < value.total) {
        saved = true;
        await save(dir, api, measure, 'import');
      }
    }
  }
  assert.equal(copied, 1000);
  measure('import total', performance.now() - start);
}

async function studio(dir, page, measure) {
  const file = ms + '/01-tide-1.md';
  const original = read(dir, file);
  const open = await page.evaluate(async () => {
    const start = performance.now();
    location.hash = '#studio/ms-estuary/01';
    const frame = () => new Promise(r => requestAnimationFrame(r));
    while (!document.querySelector('.writing-page .cm-content .cm-line') || !window.AX?.state.page?.view) {
      if (performance.now() - start > 30000) throw new Error('The novel never opened');
      await frame();
    }
    await frame();
    return performance.now() - start;
  });
  measure('Studio', open);
  const typed = 'westward';
  await page.evaluate(() => {
    const view = window.AX.state.page.view;
    const pos = view.state.doc.toString().indexOf('The tide reached');
    if (pos < 0) throw new Error('First chapter missing');
    view.dispatch({ selection: { anchor: pos }, scrollIntoView: true });
    view.focus();
    window.keys = [];
    addEventListener('keydown', () => {
      const start = performance.now();
      // A task posted from the frame with the new text runs after rendering.
      requestAnimationFrame(() => setTimeout(() => window.keys.push(performance.now() - start), 0));
    }, true);
  });
  const saved = page.waitForResponse(r => r.url().endsWith(draft) && r.request().method() === 'PUT' && r.request().postData().includes(typed));
  await page.keyboard.type(typed, { delay: 65 });
  await page.waitForFunction(n => window.keys.length >= n, typed.length);
  const keys = await page.evaluate(() => window.keys);
  keys.forEach(ms => measure('key to frame', ms));
  assert.ok((await saved).ok());
  assert.ok(read(dir, file) === typed + original, 'The novel did not keep what was typed');
}

export async function load(dir, counts, measure, vault, browser) {
  const page = await browser.newPage();
  const start = performance.now();
  const proc = fork(new URL('./archive-clock.mjs', import.meta.url), [dir]);
  const exited = once(proc, 'exit').then(([code]) => code);
  async function ask(msg) {
    const reply = once(proc, 'message');
    if (msg) proc.send(msg);
    const answer = await Promise.race([reply, exited]);
    assert.ok(Array.isArray(answer), 'server exited ' + answer);
    return answer[0];
  }
  try {
    const { base, token } = await ask();
    measure('cold listen', performance.now() - start);
    const api = async (url, method, data) => {
      const res = await fetch(base + url, { method, headers: { 'X-Alexandria-Token': token, 'Content-Type': 'application/json' }, body: JSON.stringify(data) });
      if (!res.ok) throw new Error(url + ' ' + res.status + ' ' + (await res.text()).slice(0, 200));
      return res;
    };
    const open = async () => {
      await page.goto(base + '/?token=' + token + '&theme=mordant&fresh=1', { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('.page.library .shelf [role=option]:is([aria-selected=true], [data-cursor=true])');
      await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
      measure('cold Library', performance.now() - start);
    };
    const indexed = async () => {
      const result = await ask('index');
      measure('cold index', performance.now() - start);
      assert.deepEqual(result.counts, { book_text: counts.texts, linked_note: 5000 });
    };
    await Promise.all([indexed(), open(), save(dir, api, measure, 'cold')]);
    const cold = await ask('sample');
    measure('cold max delay', cold.pause);
    assert.deepEqual(cold.overlap.cold.sort(), [draft, noteUrl, dayUrl].sort());
    await studio(dir, page, measure);
    measure('Studio max delay', (await ask('sample')).pause);
    await page.close();
    await duringImport(dir, api, measure, vault);
    const imported = await ask('sample');
    measure('import max delay', imported.pause);
    assert.deepEqual(imported.overlap.importing.sort(), [draft, noteUrl, dayUrl].sort());
  } finally {
    if (!page.isClosed()) await page.close();
    if (proc.connected) proc.send('close');
    assert.equal(await exited, 0);
  }
}
