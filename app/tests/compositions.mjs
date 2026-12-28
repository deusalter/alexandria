#!/usr/bin/env node
// Compositions on the server (server/compositions.mjs) with a stand-in agent: what an agent is told and shown, that nothing
// private is among it, what comes back while it writes, and the ones that are kept as plain files.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { buildAgentInvocation, setConversationRunner } from '../server/agents/cli.mjs';
import { keepComposition } from '../server/compositions.mjs';
import { startServer } from '../server/index.mjs';
import { prepareIsolatedMcpInvocation } from '../server/mcp/setup.mjs';
import { setExclusion } from '../server/memory/index.mjs';
import { buildArrangePrompt } from '../server/arrange.mjs';
import { loadVocab, validateDirectives } from '../server/vocab/validate.mjs';
import { compose, PARTS } from '../ui/graphs/composed.js';
import { FUNCTIONS } from '../ui/graphs/formula.js';
import { again, ask, vocabulary } from '../ui/graphs/telling.js';

let failed = 0;
const test = async (name, fn) => {
  try {
    await fn();
    console.log(`PASS: ${name}`);
  } catch (e) {
    failed++;
    console.log(`FAIL: ${name} — ${String(e?.message || e).replace(/\s+/g, ' ')}`);
  }
};
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(300, 7)]);
const MADE = {
  graph: 'planet',
  title: 'Harbour in Fog',
  colours: { fog: '#8d99a3', lamp: '#ffb54a' },
  names: { near: '1 - age' },
  land: { colour: 'mix(fog, lamp, near)' },
  reason: 'What you read last burns like a lamp.',
};
const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-compositions-'));
const write = async (file, what) => {
  await fs.mkdir(path.dirname(path.join(dir, file)), { recursive: true });
  await fs.writeFile(path.join(dir, file), typeof what === 'string' ? what : JSON.stringify(what));
};
for (const [id, title] of [
  ['w-pilots', 'The Pilots of <b>Skerry</b>'],
  ['w-letters', 'Letters Nobody May See'],
]) {
  const t = `t-${id.slice(2)}-1`,
    blocks = [1, 2, 3].map(n => ({
      id: `${t}:${n}`,
      n,
      type: 'para',
      text: `Line ${n} of ${id}, long enough to be a paragraph of its own.`,
    }));
  await write(`books/${id}/meta.json`, { id, title, author: 'A. Pell', year: 1900 + title.length });
  await write(`books/${id}/text/${t}.json`, { id: t, workId: id, title: 'One', blocks });
}
const srv = await startServer({ archiveDir: dir, port: 0 }),
  base = `http://${srv.host}:${srv.port}`;
const call = (method, url, body) =>
  fetch(base + url, {
    method,
    headers: { 'X-Alexandria-Token': srv.token, 'Content-Type': 'application/json' },
    body: body && JSON.stringify(body),
  });
const events = async res =>
  (await res.text())
    .split('\n\n')
    .filter(Boolean)
    .map(f => [/event: (.*)/.exec(f)[1], JSON.parse(/data: (.*)/.exec(f)[1])]);
let given = null,
  answer = '',
  waits = null;
setConversationRunner(async o => {
  given = o;
  await waits;
  for (let i = 0; i < answer.length; i += 40) o.onDelta(answer.slice(i, i + 40));
});
const look = over => call('POST', '/api/compositions/ask', { agent: 'claude', graph: 'planet', picture: JPEG.toString('base64'), ...over });

try {
  await test('an agent is told every function, every part and everything a part knows', () => {
    const graph = {
      nodes: [
        { label: 'A book', type: 'work', cluster: 0, year: 1851, provenance: 'book' },
        { label: 'A note', type: 'note', cluster: 1, year: 2026, provenance: 'human' },
      ],
      edges: [{ source: 0, target: 1 }],
      clusters: [
        { id: 'c-a', name: 'A book' },
        { id: 'c-n', name: 'Notes' },
      ],
    };
    for (const name of Object.keys(PARTS)) {
      const text = ask(name, graph);
      for (const f of Object.keys(FUNCTIONS))
        if (/^[a-z]/.test(f) && f !== 'if' && f !== 'pow') assert.match(text, new RegExp(`\\b${f}\\b`), `${name}: ${f}`);
      for (const [part, p] of Object.entries(PARTS[name]))
        for (const k of [...Object.keys(p.gives), ...Object.keys(p.knows)])
          assert.match(vocabulary(name), new RegExp(`\\b${k}\\b`), `${name}.${part}.${k}`);
      assert.match(text, /0 {2}A book \(a book\): 1 thing, age 1/);
      assert.match(text, /Notes \(the person’s own\)/);
      assert.match(ask(name, graph, { kept: { 'c-a': 7 } }), /7 {2}A book/, 'a group goes by the number it was given');
      const shut = ask(name, graph, { withheld: new Set([1]), nameless: true });
      assert.ok(!/Notes \(/.test(shut) && /keeps them private/.test(shut));
      assert.match(
        again(name, graph, { title: 'X' }, { round: 1, rounds: 2, refused: 'land.light: no' }),
        /could not draw it: land\.light: no/,
      );
    }
  });

  await test('an agent is shown the picture, told the groups, and its palette comes while it writes', async () => {
    answer = `Here it is:\n${JSON.stringify(MADE)}`;
    const said = await events(await look({ wish: 'Something like the sea in November' }));
    assert.ok(given.image.equals(JPEG) && given.agent === 'claude' && given.useMcp === false);
    assert.match(given.prompt, /Something like the sea in November/);
    assert.match(
      given.prompt,
      /<archive-material>[\s\S]*The Pilots of b Skerry[\s\S]*<\/archive-material>/,
      'a title cannot step out of its fence',
    );
    assert.deepEqual(
      said.slice(0, -1).map(([kind, d]) => [kind, d.name || d.title]),
      [
        ['asked', undefined],
        ['title', 'Harbour in Fog'],
        ['colour', 'fog'],
        ['colour', 'lamp'],
      ],
    );
    const [kind, { composition: c }] = said.at(-1);
    assert.equal(kind, 'done');
    assert.equal(c.agent, 'claude');
    assert.ok(Object.keys(c.groups).length >= 2, 'it remembers which group has which number');
    compose(c);
    const { records: items } = await (await call('GET', '/api/privacy/outbound')).json();
    assert.equal(items[0].purpose, 'graph:compose');
    assert.match(JSON.stringify(items[0]), /A picture of your graph, with the names on it/);
    assert.match(JSON.stringify(items[0]), /Letters Nobody May See/);
  });

  await test('what the app cannot draw is said in words, and a mended one is asked for with it', async () => {
    answer = JSON.stringify({ ...MADE, land: { colour: 'glow(fog)' } });
    const [[, first]] = (await events(await look())).slice(-1);
    assert.match(first.refused, /land\.colour.*glow/);
    answer = JSON.stringify({ ...MADE, sea: { colour: 'mix(fog, lamp, 0.02)' }, land: { colour: 'fog' } });
    const [[, sunk]] = (await events(await look())).slice(-1);
    assert.match(sunk.refused, /land\.colour: .*nobody would find them/, 'what hides your things goes back to be mended');
    assert.equal(sunk.attempt.title, MADE.title);
    answer = JSON.stringify(MADE);
    const [[, mended]] = (await events(await look({ ...first, round: 1, rounds: 2 }))).slice(-1);
    assert.equal(mended.composition.title, MADE.title);
    assert.match(
      given.prompt,
      /WHAT YOU HAVE MADE\n.*glow\(fog\)[\s\S]*could not draw it: land\.colour/,
      'it is told what it wrote and why it was refused',
    );
    answer = 'I would rather not.';
    assert.match((await events(await look())).at(-1)[1].refused, /JSON/);
    answer = '{"done": true}';
    const [[, last]] = (await events(await look({ composition: MADE, round: 2, rounds: 2 }))).slice(-1);
    assert.deepEqual(last, { done: true });
    assert.match(given.prompt, /This is look 2 of 2/);
    const { records: items } = await (await call('GET', '/api/privacy/outbound')).json();
    assert.match(JSON.stringify(items[0]), /What it had made.*burns like a lamp/, 'Sent says that this went too');
    for (const [over, status] of [
      [{ picture: 'aGVsbG8=' }, 400],
      [{ agent: 'nobody' }, 400],
      [{ graph: 'constructor' }, 400],
      [{ composition: { ...MADE, sea: 'blue' } }, 400],
      [{ composition: { ...MADE, graph: 'murmuration', land: undefined, bird: { colour: 'fog' } } }, 400],
    ])
      assert.equal((await look(over)).status, status, JSON.stringify(over).slice(0, 60));
  });

  await test('an agent makes one at a time, however its name is written, and you hear at once that it was asked', async () => {
    let go;
    waits = new Promise(done => (go = done));
    answer = JSON.stringify(MADE);
    const res = await look(); // comes back with its first line, while the agent has said nothing yet
    assert.equal(res.status, 200);
    for (const agent of ['claude', 'Claude', 'claude-code']) assert.equal((await look({ agent })).status, 409, agent);
    go();
    waits = null;
    assert.equal((await events(res)).at(-1)[0], 'done');
  });

  await test('an answer nested without end, or longer than anybody could use, is refused in words', async () => {
    answer = `{"land":${'{"a":'.repeat(50_000)}1${'}'.repeat(50_000)}}`;
    let [[kind, said]] = (await events(await look())).slice(-1);
    assert.deepEqual([kind, typeof said.refused, said.attempt ?? null], ['done', 'string', null]);
    answer = `{ "colours": { ${Array.from({ length: 20_000 }, (_, i) => `"c${i}": "#8d99a3"`).join(', ')} } }`;
    const from = Date.now();
    [[kind, said]] = (await events(await look())).slice(-1);
    assert.match(said.refused, /longer than/);
    assert.ok(Date.now() - from < 5000, `it took ${Date.now() - from} ms`);
  });

  await test('what is private is neither told, nor shown, nor listed', async () => {
    await setExclusion(dir, 'w-letters');
    assert.deepEqual(await (await call('GET', '/api/compositions/picture-for-agents')).json(), { names: false });
    given = null;
    assert.equal((await look()).status, 409, 'a picture with every name on it is not sent');
    assert.equal(given, null);
    answer = JSON.stringify(MADE);
    const [[kind, { composition }]] = (await events(await look({ nameless: true }))).slice(-1);
    assert.equal(kind, 'done');
    assert.ok(!/Nobody May See/.test(given.prompt) && /Skerry/.test(given.prompt));
    assert.match(JSON.stringify(composition.groups), /letters/, 'the app itself remembers its number');
    for (const over of [{ composition }, { attempt: composition, refused: 'land.colour: no' }]) {
      given = null;
      await events(await look({ nameless: true, round: 1, rounds: 2, ...over }));
      assert.match(given.prompt, /WHAT YOU HAVE MADE\n\{"graph":"planet"/);
      assert.ok(!/letters/i.test(given.prompt.split('WHAT YOU HAVE MADE')[1]), 'looking at it again tells nothing more');
    }
    // Made before it was private: what it said of your things, and its own names for them, stay here.
    const early = {
      ...MADE,
      title: 'After Letters',
      reason: 'Letters burns brightest.',
      colours: { letters: '#8d99a3', lamp: '#ffb54a' },
      names: { lettersNear: '1 - age' },
      land: { colour: 'mix(letters, lamp, lettersNear) + #facade' },
    };
    for (const over of [
      { composition: early },
      { attempt: { ...early, extra: 'Letters' }, refused: 'names.lettersNear: letters is a colour.' },
    ]) {
      await events(await look({ nameless: true, round: 1, rounds: 2, ...over }));
      const told = given.prompt.split('WHAT YOU HAVE MADE')[1];
      assert.ok(!/letters/i.test(told), told.slice(0, 400));
      assert.match(told, /"land":\{"colour":"mix\(c1, c2, n1\) \+ #facade"\}/);
      const { records: items } = await (await call('GET', '/api/privacy/outbound')).json();
      assert.ok(!/letters/i.test(JSON.stringify(items[0].items)) && !/Nobody May See/.test(JSON.stringify(items[0])));
      assert.match(JSON.stringify(items[0]), /What it had made/);
    }
  });

  await test('one is kept as two plain files, listed, handed on without your things, and thrown away into the trash', async () => {
    const keep = over =>
      call('POST', '/api/compositions', {
        composition: { ...MADE, groups: { 'c-w-pilots': 3 }, script: undefined, ...over },
        agent: 'codex',
        wish: 'The sea',
        picture: JPEG.toString('base64'),
      });
    const { composition: one } = await (await keep()).json(),
      { composition: two } = await (await keep()).json();
    assert.deepEqual([one.id, two.id], ['harbour-in-fog', 'harbour-in-fog-2']);
    const file = JSON.parse(await fs.readFile(path.join(dir, 'compositions', `${one.id}.json`), 'utf8'));
    assert.deepEqual([file.agent, file.wish, file.land.colour, file.groups], ['codex', 'The sea', MADE.land.colour, { 'c-w-pilots': 3 }]);
    assert.ok(Buffer.from(await (await call('GET', `/api/compositions/${one.id}/picture`)).arrayBuffer()).equals(JPEG));
    await fs.writeFile(path.join(dir, 'compositions', 'broken.json'), '{ "graph": "planet", ');
    const { compositions } = await (await call('GET', '/api/compositions')).json();
    assert.deepEqual(compositions.map(c => c.id).sort(), [one.id, two.id], 'a broken one is not offered');
    assert.equal((await call('GET', '/api/compositions/broken/file')).status, 422);
    const handed = await (await call('GET', `/api/compositions/${one.id}/file`)).json();
    assert.deepEqual(Object.keys(handed).sort(), ['agent', 'colours', 'graph', 'land', 'names', 'title']);
    assert.equal((await call('DELETE', `/api/compositions/${one.id}`)).status, 200);
    assert.equal((await call('GET', `/api/compositions/${one.id}/picture`)).status, 404);
    const kept = (await fs.readdir(path.join(dir, '.trash'), { recursive: true })).join(' ');
    assert.match(kept, /harbour-in-fog\.json/);
    assert.match(kept, /harbour-in-fog\.jpg/);
    assert.equal((await keep({ land: { colour: 'glow(fog)' } })).status, 400);
    assert.equal((await keep({ evil: { script: 'x' } })).status, 400);
    const sunk = await keep({ land: { colour: 'fog' }, sea: { colour: 'fog' } }); // from somebody else, it may hide things here
    assert.equal(sunk.status, 422);
    assert.match((await sunk.json()).error, /nobody would find them/);
    for (const id of ['..%2f..%2fstate', 'nothing', '%2e%2e']) assert.ok((await call('GET', `/api/compositions/${id}/file`)).status >= 400);
  });

  await test('your notes in folders are asked about only where they are drawn with the rest', async () => {
    for (const n of [1, 2, 3, 4, 5, 6]) await write(`memory/notes/Walks/Walk ${n}.md`, `# Walk ${n}\n\nAlong the harbour wall, ${n}.\n`);
    const keep = composition =>
      call('POST', '/api/compositions', {
        composition: { title: 'Age', ...composition },
        agent: 'claude',
        picture: JPEG.toString('base64'),
      });
    // what is newest lies in the dark, and that is all of the notes
    const pane = await keep({ graph: 'cloisonne', pane: { colour: 'mix(#000000, #e8e2d2, age)' } });
    assert.equal(pane.status, 422);
    assert.match((await pane.json()).error, /^pane\.colour: 6 of 6 things the person wrote/);
    const star = await keep({ graph: 'celestial', sky: { colour: '#101828' }, star: { colour: 'yours ? #101828 : #e8e2d2' } });
    assert.ok(star.ok, await star.text());
    // and where there is nothing but them, books may come
    const alone = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-compositions-'));
    await fs.cp(path.join(dir, 'memory/notes/Walks'), path.join(alone, 'memory/notes/Walks'), { recursive: true });
    const kept = keepComposition(alone, {
      composition: { graph: 'celestial', title: 'Lost', sky: { colour: '#101828' }, star: { colour: '#101828' } },
      agent: 'claude',
      picture: JPEG.toString('base64'),
    });
    await assert.rejects(kept, /^\w*:? ?star\.colour: /);
    await fs.rm(alone, { recursive: true, force: true });
    assert.equal((await call('DELETE', '/api/compositions/age')).status, 200);
  });

  await test('one that is kept can be changed: the agent gets it, without what was said of your things', async () => {
    answer = JSON.stringify(MADE);
    const from = 'harbour-in-fog-2',
      [[kind]] = (await events(await look({ from, wish: 'warmer', nameless: true }))).slice(-1);
    assert.equal(kind, 'done');
    assert.match(given.prompt, /want it changed: warmer[\s\S]*"colour":"mix\(c1, c2, n1\)"/);
    assert.ok(!/burns like a lamp|c-w-pilots|Harbour in Fog/.test(given.prompt), 'its words and titles may name what is private by now');
    const { records: items } = await (await call('GET', '/api/privacy/outbound')).json();
    assert.match(JSON.stringify(items[0]), /The picture you want changed/);
    assert.equal((await look({ from: 'nothing', nameless: true })).status, 404);
    assert.equal((await look({ from, graph: 'murmuration', nameless: true })).status, 400);
  });

  await test('five kept at the same moment under one title are five', async () => {
    const all = await Promise.all(
      ['#7d99a3', '#8d99a3', '#9d99a3', '#ad99a3', '#bd99a3'].map(fog =>
        call('POST', '/api/compositions', {
          composition: { ...MADE, title: 'Same Name', colours: { ...MADE.colours, fog } },
          agent: 'claude',
          picture: JPEG.toString('base64'),
        }).then(r => r.json()),
      ),
    );
    assert.equal(new Set(all.map(a => a.composition.id)).size, 5);
    const { compositions } = await (await call('GET', '/api/compositions')).json();
    assert.equal(new Set(compositions.filter(c => c.title === 'Same Name').map(c => c.colours.fog)).size, 5);
  });

  await test('each agent is given the picture its own way, and Antigravity may open that file and no other', async () => {
    const work = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-guard-')),
      picture = { path: path.join(work, 'graph.jpg'), data: JPEG },
      of = agent => buildAgentInvocation(agent, { executable: 'x', prefixArgs: [] }, work, 'Look.', { useMcp: false, picture });
    const { message } = JSON.parse(of('claude').stdinText);
    assert.equal(message.content[0].source.data, JPEG.toString('base64'));
    assert.equal(message.content[1].text, 'Look.');
    assert.equal(of('codex').args[of('codex').args.indexOf('-i') + 1], picture.path);
    assert.match(JSON.parse(of('antigravity').stdinText).message.content, /^The picture is the file graph\.jpg.*\nLook\.$/);
    const session = await prepareIsolatedMcpInvocation('antigravity', dir, { workDir: work, useMcp: false, mayRead: picture.path });
    try {
      const guard = (name, args) =>
        JSON.parse(
          spawnSync(process.execPath, [path.join(work, '.agents', 'alexandria-guard.mjs')], {
            input: JSON.stringify({ toolCall: { name, args } }),
            encoding: 'utf8',
          }).stdout,
        ).decision;
      assert.equal(guard('read_file', { Path: picture.path }), 'allow');
      assert.equal(guard('view_file', { AbsolutePath: 'graph.jpg', StartLine: 1, IsSkillFile: false, toolSummary: 'Looks' }), 'allow');
      assert.equal(guard('read_file', { Path: picture.path, ImageOptions: { Detail: 'high', Page: 1 } }), 'allow');
      for (const [name, args] of [
        ['read_file', { Path: picture.path, ImageOptions: { Detail: path.join(dir, 'state.json') } }],
        ['read_file', { Path: picture.path, ImageOptions: { Detail: ['state.json'] } }],
        ['read_file', { Path: picture.path, ImageOptions: 'state.json' }],
        ['read_file', { ImageOptions: { Detail: 'high' } }],
        ['read_file', { Path: path.join(dir, 'state.json') }],
        ['read_file', { Path: path.join(work, '..', 'graph.jpg') }],
        ['view_file', { Path: picture.path, AbsolutePath: path.join(dir, 'state.json') }],
        ['view_file', { AbsolutePath: picture.path, Paths: [path.join(dir, 'state.json')] }],
        ['view_file', { AbsolutePath: picture.path, Target: path.join(dir, 'state.json') }],
        ['view_file', { AbsolutePath: picture.path, Also: { it: path.join(dir, 'state.json') } }],
        ['read_file', { toolSummary: picture.path }],
        ['read_file', {}],
        ['write_file', { Path: picture.path }],
        ['run_command', { Path: picture.path }],
      ])
        assert.equal(guard(name, args), 'deny', `${name} ${JSON.stringify(args)}`);
      const { permissions } = JSON.parse(await fs.readFile(session.settingsPath, 'utf8'));
      assert.ok(permissions.deny.includes('command(*)') && permissions.deny.includes('write_file(*)'));
      // where the guard cannot run, Antigravity would open anything: it is not asked at all
      const without = over =>
        prepareIsolatedMcpInvocation('antigravity', dir, { workDir: work, useMcp: false, nodeBin: path.join(work, 'gone'), ...over });
      await assert.rejects(without({ mayRead: picture.path }), /Antigravity was not asked/);
      await (await without({})).cleanup(); // without a picture every file is refused by the settings themselves
    } finally {
      await session.cleanup();
      await fs.rm(work, { recursive: true, force: true });
    }
  });
  await test('asked in words in the Graph, an agent is told that it can paint, if the page that asks can carry it out', async () => {
    const shellVocab = loadVocab('shell'),
      vocab = loadVocab('planet'),
      told = state =>
        buildArrangePrompt({
          agent: 'claude',
          request: 'like the sea at night',
          place: 'graph',
          graph: 'planet',
          state,
          vocab,
          shellVocab,
        });
    const pictures = [{ id: 'harbour-in-fog', title: 'Harbour in Fog', graph: 'planet' }];
    const able = told({ supportedVerbs: ['graph.compose', 'graph.wear'], pictures });
    assert.ok(/graph\.compose/.test(able) && /graph\.wear/.test(able) && able.includes('harbour-in-fog'));
    assert.ok(!/graph\.(compose|wear)/.test(told({ supportedVerbs: ['theme.switch'] })), 'offered to a page that cannot');
    assert.ok(!/puts on one of/.test(told({ supportedVerbs: ['graph.compose', 'graph.wear'], pictures: [] })), 'nothing to put on');
    const elsewhere = pictures =>
      buildArrangePrompt({
        agent: 'claude',
        request: 'put the harbour on my graph',
        place: 'library',
        state: { supportedVerbs: ['graph.wear'], ...(pictures ? { pictures } : {}) },
        vocab: shellVocab,
        shellVocab,
      });
    assert.ok(elsewhere(pictures).includes('harbour-in-fog'), 'from the Library it is not told which are kept');
    assert.ok(!/graph\.wear":/.test(elsewhere(null)), 'it is offered one where none is kept');
    const read = (verb, params) => validateDirectives([{ verb, target: {}, params }], { scope: 'shell', agent: 'claude' }).valid;
    assert.equal(read('graph.compose', { graph: 'planet', wish: 'the sea at night' }).length, 1);
    assert.equal(read('graph.compose', { wish: 'the sea at night' }).length, 1, 'the open graph needs no name');
    assert.equal(read('graph.compose', { graph: 'cartography', wish: 'winter' }).length, 0, 'another graph would be painted instead');
    assert.equal(read('graph.wear', { id: 'harbour-in-fog' })[0].params.id, 'harbour-in-fog');
    assert.equal(read('graph.wear', {}).length, 0);
  });
} finally {
  setConversationRunner(null);
  await srv.close();
  await fs.rm(dir, { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
}
console.log(`failed: ${failed}`);
process.exit(failed ? 1 : 0);
