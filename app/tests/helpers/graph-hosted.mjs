// What ui-graph-hosted-a and -b check: inside the app the five graphs behave alike (ui/graphs/hosted.js): choosing, following a link to both of
// its ends, going back to exactly where you were, letting some stand out, and the keys. With your own notes as with the books.
/* global last, graph, heard, send, G */ // what the page of the check has
import { createSampleEpub, startRealServer, launchBrowser, authenticateContext, createRunner } from '../ui-harness.mjs';
import { seedNotesGraphFixture } from './notes-graph-fixture.mjs';
import fs from 'node:fs/promises';
import path from 'node:path';

const PATIENCE = 100000; // a machine without a graphics card, or a busy one, draws slowly: the wait ends when the thing is there
// Without a graphics card each frame of a flight takes a good part of a second, so there the camera arrives at once.
const SLOW = process.platform !== 'win32' || !!process.env.ALEX_TEST_NO_GPU;
const SIZE = { width: 420, height: 280 },
  ROOM = { left: 0, top: 0, right: 140, bottom: 0 };

const runner = createRunner();
let srv = null,
  browser = null;

async function open(name) {
  const context = await browser.newContext({ viewport: SIZE, deviceScaleFactor: 1, reducedMotion: SLOW ? 'reduce' : 'no-preference' });
  await authenticateContext(context, srv);
  const page = await context.newPage();
  page.setDefaultTimeout(PATIENCE);
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => m.type() === 'error' && console.log('C', m.text()));
  await page.route(`${srv.baseUrl}/ui/_corpus.js`, async route => {
    const corpus = await fetch(`${srv.baseUrl}/api/corpus.js`, { headers: srv.headers });
    await route.fulfill({ contentType: 'text/javascript; charset=utf-8', body: await corpus.text() });
  });
  await page.route(`${srv.baseUrl}/ui/_host.html`, route =>
    route.fulfill({
      contentType: 'text/html; charset=utf-8',
      body: `<!doctype html><body style="margin:0"><script src="/ui/_corpus.js"></script><script>
        const heard = [], G = ALEXANDRIA.makeGraph({ nodes: 5000, seed: 1 }); const graph = () => document.getElementById('g').contentWindow;
        addEventListener('message', e => heard.push(e.data));
        const send = m => graph().postMessage({ type: 'graph.control', ...m }, location.origin);
        const last = type => heard.findLast(m => m.type === type);
      </script><iframe id="g" src="/ui/graphs/${name}/index.html?embed=1&hosted=1&calm=0.2" style="position:fixed;inset:0;width:100vw;height:100vh;border:0"></iframe>`,
    }),
  );
  await page.goto(`${srv.baseUrl}/ui/_host.html`, { waitUntil: 'commit' }); // the graph says itself when it is ready
  const until = (fn, arg) =>
    page.waitForFunction(fn, arg, { timeout: PATIENCE, polling: 50 }).catch(() => {
      throw new Error(`waited in vain for ${String(fn).replace(/\s+/g, ' ')} ${arg ?? ''}`);
    });
  await until(() => typeof last === 'function' && last('graph.ready'));
  // The camera has arrived when it is where it was a moment ago, and the drawing rests.
  const still = async () => {
    await page.evaluate(() => (window.was = null));
    await until(() => {
      const now = JSON.stringify([graph().graph.view(), graph().graph.at(0)]);
      const same = window.was === now;
      window.was = now;
      return same && (!graph().graph.resting || graph().graph.resting());
    });
  };
  const ask = async m => {
    await page.evaluate(m => {
      heard.length = 0;
      send(m);
    }, m);
    await until(op => heard.some(h => h.type === 'graph.controlled' && h.op === op), m.op);
    return page.evaluate(op => heard.find(h => h.type === 'graph.controlled' && h.op === op).ok, m.op);
  };
  return { page, context, errors, until, still, ask };
}

const near = (a, b) => {
  const [p, q] = [a, b].map(v =>
    JSON.stringify(v)
      .match(/-?\d+(\.\d+)?(e-?\d+)?/g)
      .map(Number),
  );
  return p.length === q.length && p.every((n, i) => Math.abs(n - q[i]) < 0.02 * Math.max(1, Math.abs(n)));
};
const must = (ok, what) => {
  if (!ok) throw new Error(what);
};

async function behaves(name) {
  const { page, context, errors, until, still, ask } = await open(name);
  const view = () => page.evaluate(() => graph().graph.view());
  const inFree = ids =>
    page.evaluate(
      ({ ids, size, room }) => {
        const nodes = G.nodes;
        return ids.map(id => {
          const at = graph().graph.at(nodes.findIndex(n => n.id === id || n.ref === id));
          return !!at && at[0] > room.left && at[0] < size.width - room.right && at[1] > room.top && at[1] < size.height - room.bottom;
        });
      },
      { ids, size: SIZE, room: ROOM },
    );
  try {
    await still();
    const start = await view();
    must(await ask({ op: 'room', ...ROOM }), 'room was refused');

    // Choosing: it comes into the part the app leaves free, and says what it is tied to.
    const id = await page.evaluate(() => {
      const g = G,
        books = g.edges.filter(e => ![e.source, e.target].some(i => g.nodes[i].id.startsWith('note:')));
      const e = books.find(e => e.why) || books[0];
      return g.nodes[e.source].id;
    });
    must(await ask({ op: 'go', id }), 'go was refused');
    const node = await page.evaluate(() => last('graph.select').node);
    must(node.id === id && node.title && node.tied > 0 && node.ties[0].to.title, `chosen: ${JSON.stringify(node).slice(0, 200)}`);
    await still();
    must((await inFree([id]))[0], 'the chosen node is not in the free part of the window');
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/${name}-go.png` });
    must(!(await ask({ op: 'go', id: 'nothing-by-this-name' })), 'a name that is not there was accepted');

    // Following a link: both of its ends are in sight.
    const tie = node.ties.at(-1);
    must(await ask({ op: 'link', id: tie.link ?? tie.id }), 'link was refused');
    const link = await page.evaluate(() => last('graph.link').link);
    must([link.source.id, link.target.id].includes(id) && link.kind, `link: ${JSON.stringify(link)}`);
    await still();
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/${name}-link.png` });
    const ends = await inFree([link.source.id, link.target.id]);
    must(ends[0] && ends[1], `both ends of the link should be in sight: ${ends}`);

    // What a line stands on: beside the tie the keys are at, in the free part of the window, and gone with it.
    await page.evaluate(() => (heard.length = 0));
    await ask({ op: 'clear', back: true });
    await still();
    const said = () => page.evaluate(() => [...graph().document.querySelectorAll('#said p.on')].map(p => ({ words: p.firstChild.data, of: p.querySelector('span')?.textContent, box: p.getBoundingClientRect().toJSON() })));
    const telling = await page.evaluate(() => G.edges.findIndex(e => ['bridges', 'echoes'].includes(e.kind) && e.why && G.nodes[e.source].cluster !== G.nodes[e.target].cluster));
    must(telling >= 0, 'no tie between two books in this archive');
    const TWO = [{ words: '“The sea has no fixed level.”', of: 'Tide Tables' }, { words: '“A datum is only an agreement.”', of: 'Harbour Datums' }];
    must(await ask({ op: 'rest', id: telling }), 'rest was refused');
    await until(k => last('graph.rest')?.link.id === String(k), telling);
    must(await ask({ op: 'says', id: String(telling), says: TWO }), 'the words were refused');
    const there = await said();
    must(there.map(s => s.words + s.of).join() === TWO.map(s => s.words + s.of).join(), `beside the line stands ${JSON.stringify(there)}`);
    must(there.every(({ box: b }) => b.left >= ROOM.left && b.right <= SIZE.width - ROOM.right && b.top >= ROOM.top && b.bottom <= SIZE.height - ROOM.bottom), `the words are not in the free part: ${JSON.stringify(there.map(s => s.box))}`);
    const [p, q] = there.map(s => s.box);
    must(p.right <= q.left || q.right <= p.left || p.bottom <= q.top || q.bottom <= p.top, 'one sentence lies on the other');
    await ask({ op: 'rest', id: null });
    must(!(await said()).length, 'the words stayed');
    must(!(await ask({ op: 'says', id: String(telling), says: TWO })), 'words that came too late were shown');
    // And where the pointer rests on one that is drawn.
    const place = await page.evaluate(({ size, room }) => {
      const frame = graph().frameElement.getBoundingClientRect();
      for (let y = room.top + 30; y < size.height - room.bottom - 20; y += 5) for (let x = room.left + 20; x < size.width - room.right - 20; x += 5) {
        const k = graph().graph.line(x, y), at = k >= 0 && [G.edges[k].source, G.edges[k].target].map(i => graph().graph.at(i));
        if (at && at.every(p => !p || Math.hypot(p[0] - x, p[1] - y) > 24)) return [frame.left + x, frame.top + y, k];
      }
      return null;
    }, { size: SIZE, room: ROOM });
    if (place) {
      await page.evaluate(() => (heard.length = 0));
      await page.mouse.move(place[0] - 60, place[1] - 40);
      await page.mouse.move(place[0], place[1]);
      await until(() => last('graph.rest'));
      const { link } = await page.evaluate(() => last('graph.rest'));
      must(await ask({ op: 'says', id: link.id, says: [{ words: link.why, of: '' }] }), 'the words of the line under the pointer were refused');
      must((await said())[0]?.words === link.why, 'the reason is not there');
      if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/${name}-said.png` });
      await page.mouse.wheel(0, -120);
      must(!(await said()).length, 'the words stayed while the view moved');
      await page.mouse.wheel(0, 120);
      await still();
    } else must(['celestial', 'murmuration'].includes(name), 'no line between two books is under any place of the window');
    must(await ask({ op: 'go', id }), 'go was refused');
    await still();
    must(await ask({ op: 'link', id: tie.link ?? tie.id }), 'link was refused');
    await still();

    // Coming back: Esc gives back the view you had before you went anywhere.
    await page.evaluate(() => {
      heard.length = 0;
      graph().focus();
    });
    await page.keyboard.press('Escape');
    await until(() => last('graph.select')?.node === null);
    await still();
    must(near(await view(), start), `not back: ${JSON.stringify(await view())} from ${JSON.stringify(start)}`);

    // Keys: arrows move, 0 is all of it, Enter opens what is chosen.
    await page.keyboard.press('+');
    await page.keyboard.press('ArrowRight');
    await still();
    must(!near(await view(), start), 'the arrows and + did nothing');
    await page.keyboard.press('0');
    await still();
    must(near(await view(), start), 'Zero did not show all of it');
    await ask({ op: 'go', id });
    await still();
    await page.keyboard.press('Enter');
    await until(id => last('graph.open')?.id === id, id);

    // Pressing: a node where it is drawn; the letters a page once answered are silent.
    await ask({ op: 'clear', back: false });
    await still();
    const at = await page.evaluate(id => graph().graph.at(G.nodes.findIndex(n => n.id === id)), id);
    await page.evaluate(() => (heard.length = 0));
    await page.mouse.click(at[0], at[1]);
    await until(() => last('graph.select')?.node);
    await page.keyboard.press('/');
    await page.keyboard.press('l');
    must(
      !(await page.evaluate(() => [...graph().document.querySelectorAll('input')].some(i => i.offsetParent && i.getClientRects().length))),
      'the page opened its own search',
    );

    // Finding: by any of its words, accents or not.
    await ask({ op: 'find', text: node.title.toUpperCase() });
    const found = await page.evaluate(() => last('graph.found'));
    must(found.total > 0 && found.nodes.some(n => n.title === node.title), `not found by its name: ${JSON.stringify(found)}`);
    await ask({ op: 'find', text: '' });

    must(await ask({ op: 'light', ids: [id] }), 'light was refused');
    must(await ask({ op: 'light', ids: null }), 'light could not be undone');

    // Your notes: chosen, followed and opened like the books, by name and by hand.
    await ask({ op: 'clear', back: false });
    await ask({ op: 'whole' });
    await still();
    let whole = await view();
    await ask({ op: 'find', text: 'soundings' });
    const mine = await page.evaluate(() => last('graph.found').nodes[0]);
    must(mine?.id === 'note:Navigation/Soundings.md' && mine.by === 'human', `your note is not found: ${JSON.stringify(mine)}`);
    await ask({ op: 'find', text: '' });
    must(await ask({ op: 'go', id: mine.id }), 'your note was refused');
    const own = await page.evaluate(() => last('graph.select').node);
    must(
      own.ties.some(t => t.kind === 'links' && t.to.id === 'note:Navigation/Currents.md'),
      `its links: ${JSON.stringify(own.ties)}`,
    );
    await still();
    must((await inFree([mine.id]))[0], 'your note is not in the free part of the window');
    // Pressing where nothing is lets go of it. Cloisonné has no such place: every bit of the window is a pane.
    if (name !== 'cloisonne') {
      const empty = await page.evaluate(
        ({ size, room }) => {
          const all = G.nodes.map((_, i) => graph().graph.at(i)).filter(Boolean);
          let best = [0, 0],
            most = 0;
          for (let x = room.left + 20; x < size.width - room.right - 20; x += 24)
            for (let y = room.top + 20; y < size.height - room.bottom - 20; y += 24) {
              const free = Math.min(...all.map(p => Math.hypot(p[0] - x, p[1] - y)));
              if (free > most) [best, most] = [[x, y], free];
            }
          return best;
        },
        { size: SIZE, room: ROOM },
      );
      await page.evaluate(() => (heard.length = 0));
      await page.mouse.click(...empty);
      await until(() => last('graph.select')?.node === null);
      await ask({ op: 'whole' });
      await still();
      whole = await view();
      must(await ask({ op: 'go', id: mine.id }), 'your note was refused the second time');
      await still();
    }
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/${name}-note.png` });
    const between = own.ties.find(t => t.kind === 'links');
    must(await ask({ op: 'link', id: between.id }), 'a link between two notes was refused');
    await still();
    must((await inFree([mine.id, between.to.id])).every(Boolean), 'both notes of a link should be in sight');
    await ask({ op: 'clear', back: true });
    await still();
    must(near(await view(), whole), 'not back where you were before you went to your notes');
    // Books that a note is not tied to recede behind it, also when it is tied to none.
    if (name === 'pixelfield' || name === 'murmuration') {
      const books = () =>
        page.evaluate(() => {
          const light = graph().__pf?.light || graph().MURM.light;
          return Math.max(...G.nodes.flatMap((n, i) => (n.id.startsWith('note:') ? [] : [light(n.ref || n.id)])));
        });
      const before = await books(),
        high = () => page.evaluate(() => graph().__pf?.high());
      if (name === 'pixelfield') must((await high()) > 0, 'the land lies flat, seen from afar');
      await ask({ op: 'go', id: mine.id });
      const behind = await books();
      if (name === 'pixelfield') {
        await still();
        must((await high()) === 0, 'the land still stands up behind what is chosen');
      }
      await ask({ op: 'clear', back: true });
      await still();
      must(behind < before && (await books()) === before, `the books behind a note without any: ${behind}, before: ${before}`);
    }
    if (name === 'pixelfield') {
      must((await page.evaluate(() => graph().__pf.R.dustCount)) > 0, 'the dust is not drawn');
      const over = await page.evaluate(() => graph().__pf.overNotes());
      must(over?.length === 0, `${over} on the page of your notes`);
      const lost = await page.evaluate(() => {
        const [x0, y0, x1, y1] = graph().__pf.notes(),
          on = ([a, b], [c, d]) => Math.min(a, c) < x1 && Math.max(a, c) > x0 && Math.min(b, d) < y1 && Math.max(b, d) > y0;
        return graph()
          .__pf.ways()
          .filter(w => w.way?.some((q, i, all) => i > 0 && on(all[i - 1], q)))
          .map(w => w.of.join(' and '));
      });
      must(!lost.length, `the ways between these run over the page of your notes: ${lost.join(', ')}`);
      // What a chapter is tied to beyond the window is named inside the part the app leaves free.
      await ask({ op: 'go', id: link.source.id });
      for (let i = 0; i < 8 && !(await page.evaluate(() => graph().__pf.atEdge().length)); i++) {
        await ask({ op: 'nearer' });
        await still();
      }
      const edge = await page.evaluate(() => graph().__pf.atEdge());
      must(edge.length, 'what lies beyond the window has no name');
      const [w, h] = [SIZE.width - ROOM.right, SIZE.height - ROOM.bottom];
      must(
        edge.every(([x0, y0, x1, y1]) => x0 > ROOM.left + 8 && y0 > ROOM.top + 8 && x1 < w - 8 && y1 < h - 8),
        `a name at the edge is not in the free part: ${JSON.stringify(edge)}`,
      );
      await ask({ op: 'clear', back: true });
      await still();
    }
    if (name === 'planet') {
      const [ring, crossed] = await page.evaluate(() => {
        const ring = graph().__planet.S.ringed;
        return [
          ring.length,
          [...graph().document.querySelectorAll('#labels .lb .nm')]
            .filter(el => getComputedStyle(el.closest('.lb')).opacity > 0.5 && el.getClientRects().length)
            .filter(el => {
              const b = el.getBoundingClientRect();
              return ring.some(r => r[0] + 5 < b.right && r[2] - 5 > b.left && r[1] + 5 < b.bottom && r[3] - 5 > b.top);
            })
            .map(el => el.textContent),
        ];
      });
      must(ring > 0 && !crossed.length, `${ring} letters round the globe, across ${crossed.join(', ')}`);
    }
    // A link between a note and a book: both are in sight, wherever in the drawing the book lies.
    const across = await page.evaluate(() => {
      const note = i => G.nodes[i].id.startsWith('note:');
      return G.edges.flatMap((e, id) =>
        note(e.source) === note(e.target) ? [] : [{ id, ends: [G.nodes[e.source].id, G.nodes[e.target].id] }],
      );
    });
    must(across.length > 1, 'the notes of this archive share nothing with its books');
    for (const { id, ends } of across) {
      must(await ask({ op: 'link', id }), 'a link between a note and a book was refused');
      await still();
      if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/${name}-across-${id}.png` });
      const seen = await inFree(ends);
      must(seen.every(Boolean), `a note and its book should both be in sight: ${ends} ${seen}`);
    }
    await ask({ op: 'clear', back: true });
    await still();
    must(near(await view(), whole), 'not back where you were before you followed a note to its book');
    await ask({ op: 'go', id: mine.id });
    await ask({ op: 'clear', back: false });
    await still();
    const spot = await page.evaluate(id => graph().graph.at(G.nodes.findIndex(n => n.id === id)), mine.id);
    await page.evaluate(() => (heard.length = 0));
    await page.mouse.click(...spot);
    await until(id => last('graph.select')?.node?.id === id, mine.id);
    await page.evaluate(() => graph().focus());
    await page.keyboard.press('Enter');
    await until(id => last('graph.open')?.id === id, mine.id);

    // Nothing of the page's own that can be pressed is there: the app has all of that.
    const pressed = await page.evaluate(() =>
      [...graph().document.querySelectorAll('button, input, a[href]')]
        .filter(b => b.getClientRects().length && graph().getComputedStyle(b).visibility !== 'hidden' && !b.closest('#legend, #labels'))
        .map(b => b.id || b.textContent.trim()),
    );
    must(!pressed.length, `the page shows its own: ${pressed}`);

    // The legend ends above what the app shows at the foot. The keyboard is on it.
    await ask({ op: 'clear', back: false });
    await ask({ op: 'room', ...ROOM, bottom: 64 }); // for which Cloisonné moves
    await still();
    const before = await view();
    must(await ask({ op: 'legend', on: true }), 'the legend was refused');
    await until(() => graph().graph.legend() && graph().document.activeElement?.id === 'legend');
    const legend = await page.evaluate(() => {
      const l = graph().document.getElementById('legend');
      return {
        ends: l.getBoundingClientRect().bottom,
        names: [...l.querySelectorAll('li')].map(x => x.innerText.trim()),
        letters: Math.min(...[...l.querySelectorAll('li')].map(x => parseFloat(getComputedStyle(x).fontSize))),
        blank: [...l.querySelectorAll('canvas')].filter(c => {
          const d = c.width && c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
          return !d || d.every((v, i) => v === d[i % 4]);
        }).length,
      };
    });
    must(legend.ends <= SIZE.height - 64 + 0.5, `the legend ends at ${legend.ends} of ${SIZE.height}`);
    // It is a key and not a text: signs, each with its name.
    must(legend.names.length > 4, `the legend names ${legend.names.length} signs`);
    const long = legend.names.filter(x => !x || x.replace(/,/g, '').split(/\s+/).length > 4);
    must(!long.length, `more than four words, or none: ${JSON.stringify(long)}`);
    must(legend.letters >= 15, `its letters are ${legend.letters} px`);
    must(!legend.blank, `${legend.blank} signs are not drawn`);
    must(legend.names.includes('your notes'), `it does not name your notes: ${legend.names}`);
    must(name === 'cloisonne' || legend.names.includes('ties of your notes'), `it does not name their ties: ${legend.names}`);
    const red = ['discoveries in a book', 'discoveries between books'].filter(x => !legend.names.includes(x)); // its squares and its lines
    must(name !== 'pixelfield' || !red.length, `it does not name ${red}`);
    must(near(await view(), before), 'the legend moved the graph');
    // Beside the card of what you chose, all of it can be read and closed.
    await ask({ op: 'go', id: mine.id });
    const reaches = await page.evaluate(() => graph().document.getElementById('legend').getBoundingClientRect().right);
    must(reaches <= SIZE.width - ROOM.right, `the legend reaches ${reaches}, under the card at ${SIZE.width - ROOM.right}`);
    await ask({ op: 'clear', back: true });
    // By night it is dark, and as easy to read. Murmuration's goes by its own sky; the others are dark always, or drawn anew.
    if (name === 'planet' || name === 'murmuration')
      for (const night of [true, false]) {
        await ask({ op: 'room', ...ROOM, bottom: 64, night });
        const [paper, ink, lost] = await page.evaluate(night => {
          const { document: d, getComputedStyle: style } = graph(),
            l = d.getElementById('legend');
          if (graph().MURM) d.body.classList.toggle('night', night);
          const light = colour => {
            const part = v => (v /= 255) && (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
            const [r, g, b] = colour.match(/[\d.]+/g).map(Number);
            return 0.2126 * part(r) + 0.7152 * part(g) + 0.0722 * part(b);
          };
          const paper = light(style(l).backgroundColor),
            seen = c => c !== 'none' && Math.abs(light(c) - paper) > 0.15,
            lost = [...l.querySelectorAll('.ms')].filter(
              s => ![...s.querySelectorAll('*')].some(x => seen(style(x).fill) || seen(style(x).stroke)),
            );
          return [paper, light(style(l.querySelector('li')).color), lost.map(s => s.closest('li').innerText)];
        }, night);
        must(night ? paper < 0.03 : paper > 0.6, `its paper by ${night ? 'night' : 'day'}: ${paper.toFixed(3)}`);
        const apart = (Math.max(paper, ink) + 0.05) / (Math.min(paper, ink) + 0.05);
        must(!lost.length, `by ${night ? 'night' : 'day'} these signs cannot be seen: ${lost}`);
        must(apart >= 7, `by ${night ? 'night' : 'day'} its letters stand out ${apart.toFixed(1)} to 1`);
      }
    if (name === 'planet')
      await until(() => {
        const l = graph().document.getElementById('legend').getBoundingClientRect(); // its names stand beside it
        return [...graph().document.querySelectorAll('#labels .lb')]
          .filter(n => +getComputedStyle(n).opacity > 0.05 && getComputedStyle(n).visibility !== 'hidden')
          .map(n => n.getBoundingClientRect())
          .every(n => n.left >= l.right || n.top >= l.bottom || n.bottom <= l.top);
      });
    const over = await page.evaluate(async () => {
      const frame = document.getElementById('g'),
        l = graph().document.getElementById('legend');
      Object.assign(frame.style, { width: '1280px', height: '736px' }); // what the app's bar leaves of 1280×800
      while (graph().innerWidth !== 1280) await new Promise(requestAnimationFrame);
      const px = l.scrollHeight - l.clientHeight;
      Object.assign(frame.style, { width: '100vw', height: '100vh' });
      return px;
    });
    must(over <= 0, `at 1280×800 the legend is ${over} px too long`);
    await page.frameLocator('#g').locator('#legend .shut').click();
    await until(() => !graph().graph.legend());
    // The keyboard is with the graph again, not on something that cannot be seen, and does not come back to it.
    const inLegend = () => page.evaluate(() => !!graph().document.activeElement?.closest('#legend'));
    must(!(await inLegend()), 'the keyboard is still on the closed legend');
    await page.keyboard.press('Tab');
    must(!(await inLegend()), 'Tab goes into the closed legend');
    await ask({ op: 'room', ...ROOM });
    must(!errors.length, errors.join(' | '));
  } finally {
    await context.close();
  }
}

/** Notes and no book yet: the drawing is made of them, and they are found, followed and let go as they are beside books. */
async function alone(name) {
  const { page, context, errors, until, still, ask } = await open(name);
  const seen = ids => page.evaluate(({ ids, size }) => (ids || G.nodes.map(n => n.id)).filter(id => {
    const at = graph().graph.at(G.nodes.findIndex(n => n.id === id));
    return !!at && at[0] > 0 && at[0] < size.width && at[1] > 0 && at[1] < size.height;
  }).length, { ids, size: SIZE });
  try {
    await still();
    const all = await page.evaluate(() => (G.nodes.every(n => n.id.startsWith('note:')) ? G.nodes.length : 0)), there = await seen();
    must(all > 20, 'this archive has more than notes');
    must(there > all / 2, `${there} of ${all} notes are in sight`);
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/${name}-alone.png` });
    const start = await page.evaluate(() => graph().graph.view());
    await ask({ op: 'find', text: 'soundings' });
    const { id } = await page.evaluate(() => last('graph.found').nodes[0]);
    await ask({ op: 'find', text: '' });
    must(await ask({ op: 'go', id }), 'a note was refused');
    const tie = (await page.evaluate(() => last('graph.select').node)).ties.find(t => t.kind === 'links');
    await still();
    must(await ask({ op: 'link', id: tie.id }), 'a link between two notes was refused');
    await still();
    must((await seen([id, tie.to.id])) === 2, 'both notes of a link should be in sight');
    await page.evaluate(() => { heard.length = 0; graph().focus(); });
    await page.keyboard.press('Escape');
    await until(() => last('graph.select')?.node === null);
    await still();
    must(near(await page.evaluate(() => graph().graph.view()), start), 'not back where you were');
    must(!errors.length, errors.join(' | '));
  } finally {
    await context.close();
  }
}

/** The part all drawings share (yours.js), with a drawing that only writes down what it is told. */
async function letsGo() {
  const page = await (await browser.newContext()).newPage();
  await page.goto(`${srv.baseUrl}/ui/graphs/yours.js?hosted=1`);
  const told = await page.evaluate(async () => {
    const { yours } = await import('/ui/graphs/yours.js');
    const node = (id, cluster) => ({ id, label: id, cluster, weight: 1 });
    const mine = yours({
      makeGraph: () => ({
        nodes: [node('book', 0), node('other', 0), node('note:a', 1)],
        edges: [
          { source: 2, target: 0, weight: 1 },
          { source: 0, target: 1, weight: 1 },
        ],
        clusters: [{ kind: 'book' }, { kind: 'folder', name: 'A' }],
      }),
    });
    mine.archive.makeGraph();
    const still = {
      step: () => false,
      under() {},
      dots() {},
      names() {},
      bring() {},
      view: () => 0,
      giveBack() {},
      font: px => px + 'px serif',
    };
    let where = null;
    mine.place(notes => ((where = notes), still), { after: document.body.firstChild, sched: { nudge() {} } });
    let lit = null,
      book = -1;
    const nothing = () => {};
    const app = mine.join({
      choose: i => (book = i),
      chooseLink: nothing,
      light: set => (lit = set && [...set]),
      bring: nothing,
      face: nothing,
      at: () => [0, 0],
      view: () => 0,
      giveBack: nothing,
      whole: nothing,
      zoom: nothing,
      move: nothing,
      pickLink: () => -1,
      sched: { isResting: () => true, nudge: nothing, wake: nothing },
    });
    const say = m => new Promise(done => (postMessage({ type: 'graph.control', ...m }, '*'), setTimeout(done, 30)));
    const taken = [];
    addEventListener('message', e => e.data.type === 'graph.link' && e.data.link && taken.push(e.data.link.id));
    const seen = [];
    const see = () => seen.push(JSON.stringify([lit, book, mine.held]));
    await say({ op: 'go', id: 'note:a' });
    see();
    app.pressed(1, 0, 0);
    see();
    await say({ op: 'light', ids: ['other'] });
    await say({ op: 'go', id: 'note:a' });
    app.pressed(-1, 500, 500);
    see();
    // A long thread is taken anywhere along it, close to its ends too.
    [where.x[0], where.seen[0]] = [2000, 1];
    let missed = 0;
    for (let s = 0.03; s < 0.97; s += 0.0137) {
      await say({ op: 'go', id: 'note:a' });
      const had = taken.length;
      app.pressed(-1, 2000 * (1 - s), 2 * s * (1 - s) * 240);
      await new Promise(done => setTimeout(done, 5));
      if (taken.length === had) missed++;
    }
    return seen.join(' ') + ` missed ${missed}`;
  });
  await page.close();
  must(told === '[[0],-1,true] [null,1,true] [[1],-1,false] missed 0', told);
}

/** Pixelfield's page for your notes, given folders of any names: none runs into the next one, or out of the page. */
async function folderNames() {
  const page = await (await browser.newContext()).newPage();
  await page.goto(`${srv.baseUrl}/ui/graphs/yours.js?hosted=1`);
  const wrong = await page.evaluate(async () => {
    const sheet = (await import('/ui/graphs/pixelfield/js/yours.js')).page;
    const long = 'Zusammenfassungen der Vorlesungen über die Geschichte der Seefahrt';
    const sets = {
      four: ['Navigation', 'Reading', 'Essays', 'Fieldnotes'],
      long: ['Navigation and Dead Reckoning', 'Reading', long, 'Fieldnotes from the Salt Marsh, 1908'],
      unbroken: ['x'.repeat(90), 'Reading', '航海日誌'.repeat(9)],
      one: ['Notes'],
      many: Array.from({ length: 34 }, (_, i) => ['Letters', 'Commonplace books', 'Harbours of the northern coast'][i % 3] + ' ' + i),
    };
    const wrong = [];
    for (const [which, names] of Object.entries(sets))
      for (const [w, h] of [
        [1280, 800],
        [1920, 1080],
        [900, 560],
      ]) {
        const list = names.map((name, f) => ({ name, notes: Array.from({ length: 1 + ((f * 7) % 5) }, (_, q) => f * 5 + q) })),
          count = names.length * 5,
          many = () => new Float32Array(count),
          size = { x: 0, y: 0, z: 1, w, h, home: 1 };
        const clouds = Array.from({ length: 9 }, (_, i) => ({
          x: Math.cos(i * 0.698) * w * 0.4,
          y: Math.sin(i * 0.698) * h * 0.4,
          r: h * 0.1,
        }));
        const painter = sheet({ eye: () => size, clouds: () => clouds, sea: () => ({ x: 0, y: 0, w: size.w / size.home, h: size.h / size.home }), ink: () => ({ id: 1, ink: '#123', paper: '#fff' }), bring() {} })({
          count,
          folders: list,
          weight: many(),
          x: many(),
          y: many(),
          r: many(),
          seen: many(),
          begun: names.map(() => 1),
          title: k => `A note, the ${k}th of them`,
        });
        await document.fonts.load('20px "La Belle Aurore"');
        // as it is, and in a window that has become smaller
        for (const z of [1, 0.9, 0.5]) {
          Object.assign(size, { z, home: z, w: w * z, h: h * z });
          painter.step(0, 0, size);
          const at = [];
          let f = 0,
            paper = null;
          const pen = {
            fillRect: (x, y, w, h) => (paper = [x, y, x + w, y + h]),
            drawImage: (c, x, y, w, h) => at.push([f, x, y + h * 0.27, x + w, y + h * 0.73]),
          };
          painter.under(pen);
          painter.names(pen, k => ((f = k), 1));
          const say = what => wrong.push(`${which} ${w}x${h} at ${z}: ${what}`);
          if (new Set(at.map(a => a[0])).size < names.length) say('a folder has no name');
          for (const [i, a] of at.entries()) {
            if (a[1] < paper[0] || a[2] < paper[1] || a[3] > paper[2] || a[4] > paper[3])
              say(`${names[a[0]].slice(0, 12)} leaves the page`);
            for (const b of at.slice(0, i))
              if (a[0] !== b[0] && a[1] < b[3] && b[1] < a[3] && a[2] < b[4] && b[2] < a[4])
                say(`${names[a[0]].slice(0, 12)} lies on ${names[b[0]].slice(0, 12)}`);
          }
        }
      }
    return wrong;
  });
  await page.close();
  must(!wrong.length, `${wrong.length}: ${wrong.slice(0, 6).join('; ')}`);
}

export async function hostedSuite(graphs) {
  try {
    srv = await startRealServer();
    await seedNotesGraphFixture(srv.archiveDir);
    await fs.writeFile(
      path.join(srv.archiveDir, 'memory', 'notes', 'Fieldnotes', 'Benchmarks.md'),
      '# Benchmarks\n\nThe hydrographer cut a benchmark into the stone above the highest tide. A conscientious one draws no shoal he has not sounded, and leaves the doubt visible.\n',
    );
    browser = await launchBrowser();
    for (const name of graphs) await runner.check(`${name}: notes and no book yet`, () => alone(name));
    const second = {
      title: 'Letters from the Salt Marsh',
      author: 'Thomas Aldridge',
      year: '1908',
      chapters: [
        {
          title: 'Letter I. Winter Tides',
          body: ['Every coast begins with a benchmark cut into stone above the highest tide, where salt cannot blur the line.'],
        },
        {
          title: 'Letter II. Bearings',
          body: ['A conscientious hydrographer leaves doubt visible on white paper rather than inventing a shoal.'],
        },
      ],
    };
    for (const [file, book] of [
      ['one.epub', undefined],
      ['two.epub', second],
    ]) {
      const res = await fetch(`${srv.baseUrl}/api/import`, {
        method: 'POST',
        headers: { ...srv.headers, 'Content-Type': 'application/epub+zip', 'x-filename': file },
        body: createSampleEpub(book),
      });
      if (!res.ok) throw new Error(`import failed: ${await res.text()}`);
    }
    await runner.check('what a note lights among the books goes out with it', letsGo);
    if (graphs.includes('pixelfield')) await runner.check('the name of a folder stands over its own notes alone', folderNames);
    // One at a time where the processor draws: two would only keep each other waiting.
    const queue = [...graphs];
    const lane = async () => {
      for (let name; (name = queue.shift());) await runner.check(`${name}: choosing, following, coming back, keys`, () => behaves(name));
    };
    await Promise.all(SLOW ? [lane()] : [lane(), lane()]);
  } finally {
    if (browser) await browser.close();
    if (srv) await srv.stop();
  }
  process.exit(runner.finish() ? 1 : 0);
}
