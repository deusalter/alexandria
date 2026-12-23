#!/usr/bin/env node
// A chapter that changed here and in Obsidian exists twice after the next move. Both are shown: as two versions of
// one chapter, and where nobody can say of which, as a chapter of its own.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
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
    console.log(`FAIL: ${name} — ${String(err?.message || err).replace(/\s+/g, ' ').trim()}`);
  }
}

const root = await fs.mkdtemp(path.join(os.tmpdir(), 'alexandria-kept-'));
const dir = path.join(root, 'archive');
const vault = path.join(root, 'vault');
const inVault = async (name, text) => {
  await fs.mkdir(path.join(vault, 'Novel'), { recursive: true });
  await fs.writeFile(path.join(vault, 'Novel', `${name}.md`), text);
};

let srv = null;
try {
  srv = await startServer({ archiveDir: dir, port: 0 });
  const base = `http://127.0.0.1:${srv.port}`;
  const ask = async (method, url, body) => {
    const res = await fetch(base + url, {
      method,
      headers: { 'X-Alexandria-Token': srv.token, Origin: base, 'Content-Type': 'application/json' },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    assert.ok(res.ok, `${method} ${url}: ${res.status} ${res.ok ? '' : await res.text()}`);
    return res.json();
  };
  const moveIn = async () =>
    (await ask('POST', '/api/notes/import/obsidian/run', { vaultPath: vault, folders: [{ path: 'Novel', action: 'manuscript' }] })).report;
  await inVault('01 Arrival', 'The ship came in.\n');
  await inVault('02 Harbour', 'Ropes and salt.\n');
  await inVault('03 Storm', 'It broke at night.\n');
  await moveIn();
  const [ms] = await fs.readdir(path.join(dir, 'manuscripts'));
  const files = async () => (await fs.readdir(path.join(dir, 'manuscripts', ms))).filter((n) => n.endsWith('.md'));
  const draft = async () => {
    const d = await ask('GET', `/api/manuscripts/${ms}/draft`);
    return d.manuscript.chapters.map((c) => [c.title, d.texts[String(c.n).padStart(2, '0')]?.text ?? null]);
  };
  const write = async (n, text, title) => ask('PUT', `/api/manuscripts/${ms}/chapters/${n}`, { text, ...(title ? { title } : {}) });
  const versions = async () => (await ask('GET', '/api/sync/conflicts')).conflicts;
  const titles = async () => (await draft()).map(([t]) => t);

  await check('it is shown as the other version of its chapter, each time it changed', async () => {
    await write(2, 'Ropes, salt, and me.\n');
    await inVault('02 Harbour', 'Ropes, salt, and tar.\n');
    assert.equal((await moveIn()).conflicts.length, 1);
    await inVault('02 Harbour', 'Ropes, salt, tar, and gulls.\n');
    assert.equal((await moveIn()).conflicts.length, 1);
    const two = await versions();
    assert.equal(two.length, 2, JSON.stringify(two.map((c) => c.otherRelPath)));
    for (const c of two) assert.deepEqual([c.provider, c.openRoute, c.domain], ['obsidian', `#studio/${ms}/02`, 'manuscript']);
    const words = [];
    for (const c of two) {
      const { conflict } = await ask('GET', `/api/sync/conflicts/${c.id}`);
      assert.deepEqual([conflict.current.text, conflict.other.by], ['Ropes, salt, and me.\n', 'Obsidian']);
      words.push(conflict.other.text);
    }
    assert.deepEqual(words.sort(), ['Ropes, salt, and tar.\n', 'Ropes, salt, tar, and gulls.\n']);
    assert.deepEqual(await draft(), [['Arrival', 'The ship came in.\n'], ['Harbour', 'Ropes, salt, and me.\n'], ['Storm', 'It broke at night.\n']], 'The draft is as you left it');
  });

  await check('each can be kept: one as a page of its own, one in place of yours', async () => {
    const [a, b] = await versions();
    await ask('POST', `/api/sync/conflicts/${a.id}/resolve`, { choice: 'keep-both' });
    assert.equal((await draft()).length, 4);
    await ask('POST', `/api/sync/conflicts/${b.id}/resolve`, { choice: 'keep-other' });
    assert.deepEqual(await versions(), []);
    const all = (await draft()).map(([, text]) => text).sort();
    assert.deepEqual(all, ['It broke at night.\n', 'Ropes, salt, and tar.\n', 'Ropes, salt, tar, and gulls.\n', 'The ship came in.\n']);
    assert.ok((await fs.readdir(path.join(dir, '.trash'), { recursive: true })).length > 0, 'What you wrote is in the trash');
  });

  await check('it stays beside its chapter when a chapter put in before it changes the numbers', async () => {
    await write(3, 'It broke at noon.\n');
    await inVault('03 Storm', 'It broke at dawn.\n');
    assert.equal((await moveIn()).conflicts.length, 1);
    await inVault('00 Before', 'Nobody knew yet.\n');
    await moveIn();
    const [c, ...more] = await versions();
    assert.equal(more.length, 0);
    const { conflict } = await ask('GET', `/api/sync/conflicts/${c.id}`);
    assert.deepEqual([conflict.current.text, conflict.other.text], ['It broke at noon.\n', 'It broke at dawn.\n']);
  });

  await check('it stays when its chapter gets another title; when that is removed, it is a chapter of its own and can be written on', async () => {
    const before = await titles();
    const storm = before.indexOf('Storm') + 1;
    await write(storm, 'It broke at noon.\n', 'The Gale');
    assert.deepEqual((await versions()).map((c) => c.openRoute), [`#studio/${ms}/${String(storm).padStart(2, '0')}`]);
    assert.deepEqual(await titles(), before.map((t) => (t === 'Storm' ? 'The Gale' : t)));
    await write(1, (await draft())[0][1], 'Storm');
    const whole = await ask('GET', `/api/manuscripts/${ms}/draft`);
    await ask('PUT', `/api/manuscripts/${ms}/draft`, {
      base: Object.fromEntries(Object.entries(whole.texts).map(([k, t]) => [k, t.rev])),
      order: whole.manuscript.chapters.filter((c) => c.n !== storm).map((c) => ({ n: c.n, title: c.title })),
      texts: {},
    });
    assert.deepEqual(await versions(), []);
    const now = await draft();
    assert.equal(now.length, before.length);
    const at = now.findIndex(([, text]) => text === 'It broke at dawn.\n');
    assert.ok(at >= 0, JSON.stringify(now));
    const d = await ask('GET', `/api/manuscripts/${ms}/draft`);
    // As the Studio saves it.
    const nn = (c) => String(c.n).padStart(2, '0');
    await ask('PUT', `/api/manuscripts/${ms}/draft`, {
      base: Object.fromEntries(Object.entries(d.texts).map(([k, t]) => [k, t.rev])),
      order: d.manuscript.chapters.map((c) => ({ n: c.n, title: c.title })),
      texts: { [nn(d.manuscript.chapters[at])]: 'It broke at dawn, and again.\n' },
    });
    const after = await draft();
    assert.equal(after.length, now.length, JSON.stringify([after, await files()]));
    assert.ok(after.some(([, text]) => text === 'It broke at dawn, and again.\n'));
    assert.ok(after.some(([title, text]) => title === 'Storm' && text === 'Nobody knew yet.\n'), 'And the others are as they were');
  });

  // Chapters whose files have no title in their names, or the same one, are only told apart by their numbers.
  const other = async (folder, chapters) => {
    const own = await fs.mkdtemp(path.join(root, 'vault-'));
    const put = async (name, text) => {
      await fs.mkdir(path.join(own, folder), { recursive: true });
      await fs.writeFile(path.join(own, folder, `${name}.md`), text);
    };
    const move = async () =>
      (await ask('POST', '/api/notes/import/obsidian/run', { vaultPath: own, folders: [{ path: folder, action: 'manuscript' }] })).report;
    const before = new Set(await fs.readdir(path.join(dir, 'manuscripts')));
    for (const [name, text] of chapters) await put(name, text);
    await move();
    const id = (await fs.readdir(path.join(dir, 'manuscripts'))).find((n) => !before.has(n));
    const get = () => ask('GET', `/api/manuscripts/${id}/draft`);
    const save = async (change) => {
      const d = await get();
      const order = d.manuscript.chapters.map((c) => ({ n: c.n, title: c.title }));
      await ask('PUT', `/api/manuscripts/${id}/draft`, { base: Object.fromEntries(Object.entries(d.texts).map(([k, t]) => [k, t.rev])), order, texts: {}, ...change(d, order) });
    };
    const pairs = async () => {
      const out = [];
      for (const c of (await versions()).filter((v) => v.relPath.startsWith(`manuscripts/${id}/`))) {
        const { conflict } = await ask('GET', `/api/sync/conflicts/${c.id}`);
        out.push([conflict.current.text, conflict.other.text, c.openRoute]);
      }
      return out.sort();
    };
    const texts = async () => { const d = await get(); return d.manuscript.chapters.map((c) => d.texts[String(c.n).padStart(2, '0')]?.text); };
    const drop = (name) => fs.unlink(path.join(own, folder, `${name}.md`));
    return { put, drop, move, save, get, pairs, texts, id };
  };

  for (const [what, folder, one, two, three] of [
    ['titles without Latin letters', 'Роман', 'Война', 'Мир', 'Дом'],
    ['the same title', 'Interludes', 'Interlude', 'Interlude', 'Interlude'],
  ]) {
    await check(`it stays with its own chapter among chapters with ${what}`, async () => {
      const m = await other(folder, [[`01 ${one}`, 'One.\n'], [`02 ${two}`, 'Two.\n'], [`03 ${three}`, 'Three.\n']]);
      await m.save(() => ({ texts: { '02': 'Two, mine.\n', '03': 'Three, mine.\n' } }));
      await m.put(`02 ${two}`, 'Two, theirs.\n');
      await m.put(`03 ${three}`, 'Three, theirs.\n');
      assert.equal((await m.move()).conflicts.length, 2);
      await m.put(`00 ${one}`, 'Before.\n');
      // The same move renumbers the chapters and keeps one more: its result says where that one is now.
      await m.put(`02 ${two}`, 'Two, theirs again.\n');
      const { conflicts } = await m.move();
      assert.deepEqual(conflicts.map((c) => /\/(\d+)-/.exec(c.kept)?.[1]), ['03']);
      await fs.access(path.join(dir, ...conflicts[0].kept.split('/')));
      assert.deepEqual(await m.pairs(), [
        ['Three, mine.\n', 'Three, theirs.\n', `#studio/${m.id}/04`],
        ['Two, mine.\n', 'Two, theirs again.\n', `#studio/${m.id}/03`],
        ['Two, mine.\n', 'Two, theirs.\n', `#studio/${m.id}/03`],
      ]);
      assert.deepEqual(await m.texts(), ['Before.\n', 'One.\n', 'Two, mine.\n', 'Three, mine.\n']);
    });

    await check(`also when you write on, give another title or remove a chapter, among chapters with ${what}`, async () => {
      const m = await other(`${folder} 2`, [[`01 ${one}`, 'One.\n'], [`02 ${two}`, 'Two.\n'], [`03 ${three}`, 'Three.\n']]);
      await m.save(() => ({ texts: { '03': 'Three, mine.\n' } }));
      await m.put(`03 ${three}`, 'Three, theirs.\n');
      await m.move();
      const pair = [['Three, mine.\n', 'Three, theirs.\n', `#studio/${m.id}/03`]];
      assert.deepEqual(await m.pairs(), pair);
      await m.save(() => ({ texts: { '01': 'One, and more.\n' } }));
      assert.deepEqual(await m.pairs(), pair, 'You wrote on in another chapter');
      await m.save((d, order) => ({ order: order.map((c) => (c.n === 3 ? { ...c, title: 'Кода' } : c)) }));
      assert.deepEqual(await m.pairs(), pair, 'It got another title');
      const whole = await m.get();
      await m.save((d, order) => ({ order: order.filter((c) => c.n !== 3) }));
      assert.deepEqual(await m.pairs(), [], 'It was removed');
      assert.deepEqual(await m.texts(), ['One, and more.\n', 'Two.\n', 'Three, theirs.\n']);
      // Taken back in the Studio, which has not loaded the draft again in between.
      const back = [...whole.manuscript.chapters.map((c) => ({ n: c.n, title: c.title }))];
      await m.save((d) => ({ base: Object.fromEntries(['01', '02'].map((k) => [k, d.texts[k].rev])), order: back, texts: { '03': 'Three, mine.\n' } }));
      assert.deepEqual(await m.pairs(), pair, 'It came back');
      assert.deepEqual(await m.texts(), ['One, and more.\n', 'Two.\n', 'Three, mine.\n']);
      // And when the Studio has seen what was kept as a chapter meanwhile: then both are chapters.
      await m.save((d, order) => ({ order: order.filter((c) => c.n !== 3) }));
      await m.save((d, order) => ({ order: [...back, ...order.filter((c) => c.n > 3)], texts: { '03': 'Three, mine.\n' } }));
      assert.deepEqual(await m.pairs(), []);
      assert.deepEqual(await m.texts(), ['One, and more.\n', 'Two.\n', 'Three, mine.\n', 'Three, theirs.\n']);
    });
  }

  await check('when its chapter was removed, it is never laid beside the one that gets its name', async () => {
    const m = await other('Повесть', [['01 Лес', 'One.\n'], ['02 Река', 'Two.\n'], ['03 Поле', 'Three.\n']]);
    await m.save(() => ({ texts: { '02': 'Two, mine.\n' } }));
    await m.put('02 Река', 'Two, theirs.\n');
    await m.move();
    await m.save((d, order) => ({ order: order.filter((c) => c.n !== 2) }));
    assert.deepEqual(await m.pairs(), []);
    await m.drop('02 Река');
    await m.put('04 Дом', 'Four.\n');
    await m.move();
    assert.deepEqual(await m.pairs(), []);
    const all = await m.texts();
    for (const t of ['One.\n', 'Two, theirs.\n', 'Three.\n', 'Four.\n']) assert.ok(all.includes(t), JSON.stringify([t, all]));
  });

  for (const [title, inVaultStill] of [['1 Year Later', false], ['1 Year Later', true], ['1. The Return', false], ['2', false], ['Gamma', true]]) {
    await check(`a chapter called "${title}" that was removed stays so${inVaultStill ? ' while the vault has it' : ''}, and what was kept of it is a chapter of its own`, async () => {
      const m = await other(`Numbers ${title} ${inVaultStill}`, [['01 Alpha', 'One.\n'], ['02 Beta', 'Two.\n'], [`03 ${title}`, 'Three.\n']]);
      await m.save(() => ({ texts: { '03': 'Three, mine.\n' } }));
      await m.put(`03 ${title}`, 'Three, theirs.\n');
      await m.move();
      assert.equal((await m.pairs()).length, 1);
      await m.save((d, order) => ({ order: order.filter((c) => c.n !== 3) }));
      if (!inVaultStill) await m.drop(`03 ${title}`);
      const all = ['One.\n', 'Three, theirs.\n', 'Two.\n'];
      for (let i = 0; i < 2; i += 1) {
        await m.move();
        assert.deepEqual(await m.pairs(), []);
        assert.deepEqual((await m.texts()).sort(), all);
      }
      if (!inVaultStill) return;
      // A new chapter gets its number, and it comes back itself once it was written on in the vault.
      await m.put('04 Delta', 'Four.\n');
      await m.move();
      assert.deepEqual((await m.texts()).sort(), ['Four.\n', ...all]);
      await m.put(`03 ${title}`, 'Three, again.\n');
      await m.move();
      assert.deepEqual(await m.pairs(), []);
      assert.deepEqual((await m.texts()).sort(), ['Four.\n', 'One.\n', 'Three, again.\n', 'Three, theirs.\n', 'Two.\n']);
    });
  }

  await check('one from an earlier version, whose name ends in 2, is shown too', async () => {
    const file = (await files()).find((n) => /arrival/.test(n));
    await fs.writeFile(path.join(dir, 'manuscripts', ms, file.replace('.md', ' (from Obsidian 2025-06-01) 2.md')), 'The ship did not come.\n');
    const two = (await versions()).filter((c) => c.relPath.startsWith(`manuscripts/${ms}/`));
    assert.deepEqual(two.map((c) => [c.provider, path.posix.basename(c.relPath)]), [['obsidian', file]]);
  });
} finally {
  if (srv) await srv.close();
  await fs.rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch(() => {});
}
console.log(`failed: ${failed}`);
process.exit(failed ? 1 : 0);
