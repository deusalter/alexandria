#!/usr/bin/env node
// UI test: Obsidian JSON Canvas (.canvas) — read (text, file with subpath, image, safe/unsafe link,
// group, SVG edges with arrows and labels, pan/zoom), move (pointer drag, group drag, keyboard arrows,
// Ctrl+Z undo) with lossless surgical JSON save (preserving BOM, CRLF, indentation, unknown fields),
// corrupt JSON fallback, and lazy loading.
import fs from 'node:fs';
import path from 'node:path';
import { authenticateContext, createRunner, launchBrowser, startRealServer, waitForCondition } from './ui-harness.mjs';

const runner = createRunner();
const errors = [];
const must = (ok, what) => {
  if (!ok) throw new Error(what);
};
let srv = null,
  browser = null;

// Tiny valid 1x1 PNG
const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'base64',
);

const boardRaw =
  '\uFEFF' +
  [
    '{',
    '    "customTop": "keep-top",',
    '    "nodes": [',
    '        {',
    '            "id": "grp1",',
    '            "type": "group",',
    '            "label": "Field Notes",',
    '            "x": -40,',
    '            "y": -40,',
    '            "width": 340,',
    '            "height": 240,',
    '            "color": "2"',
    '        },',
    '        {',
    '            "id": "n-text",',
    '            "type": "text",',
    '            "text": "## Bearings\\n\\nCheck **compass** and [[NestedNote]].",',
    '            "x": 0,',
    '            "y": 0,',
    '            "width": 260,',
    '            "height": 150,',
    '            "color": "1",',
    '            "customMeta": "keep-me"',
    '        },',
    '        {',
    '            "id": "n-file",',
    '            "type": "file",',
    '            "file": "Companion.md",',
    '            "subpath": "#Details",',
    '            "x": 380,',
    '            "y": 0,',
    '            "width": 260,',
    '            "height": 160,',
    '            "color": "#2a6f97"',
    '        },',
    '        {',
    '            "id": "n-img",',
    '            "type": "file",',
    '            "file": "sketch.png",',
    '            "x": 380,',
    '            "y": 210,',
    '            "width": 200,',
    '            "height": 140',
    '        },',
    '        {',
    '            "id": "n-link",',
    '            "type": "link",',
    '            "url": "https://example.org/survey",',
    '            "x": 0,',
    '            "y": 240,',
    '            "width": 260,',
    '            "height": 90,',
    '            "color": "5"',
    '        },',
    '        {',
    '            "id": "n-badlink",',
    '            "type": "link",',
    '            "url": "javascript:window.__xss=1",',
    '            "x": 0,',
    '            "y": 350,',
    '            "width": 260,',
    '            "height": 80',
    '        }',
    '    ],',
    '    "edges": [',
    '        {',
    '            "id": "e1",',
    '            "fromNode": "n-text",',
    '            "fromSide": "right",',
    '            "toNode": "n-file",',
    '            "toSide": "left",',
    '            "color": "4",',
    '            "label": "cites"',
    '        }',
    '    ]',
    '}',
    '',
  ].join('\r\n');

try {
  srv = await startRealServer();
  const root = path.join(srv.archiveDir, 'memory', 'notes');
  fs.mkdirSync(root, { recursive: true });
  const plainFile = path.join(root, 'Plain.md');
  const compFile = path.join(root, 'Companion.md');
  const boardFile = path.join(root, 'Board.canvas');
  const brokenFile = path.join(root, 'Broken.canvas');

  fs.mkdirSync(path.join(root, 'Sub'), { recursive: true });
  fs.writeFileSync(path.join(root, 'Sub', 'NestedNote.md'), '# Nested Note\n\nInside a subfolder.\n', 'utf8');
  fs.writeFileSync(plainFile, '# Plain\n\nNo canvas here.\n', 'utf8');
  fs.writeFileSync(compFile, '# Companion\n\nIntro line linking [[Board.canvas]].\n\n## Details\n\nSounding depth is seven fathoms.\n', 'utf8');
  fs.writeFileSync(path.join(root, 'sketch.png'), TINY_PNG);
  fs.writeFileSync(boardFile, boardRaw, 'utf8');
  fs.writeFileSync(brokenFile, '{ "nodes": [ broken json', 'utf8');

  browser = await launchBrowser();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();
  page.setDefaultTimeout(20000);
  page.on('pageerror', e => errors.push(e.message));

  const canvasModuleHits = [];
  page.on('request', req => {
    if (req.url().includes('/mind/canvas.js')) canvasModuleHits.push(req.url());
  });

  await runner.check('ordinary note does not load canvas.js', async () => {
    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant#human-memory/n/Plain.md`, {
      waitUntil: 'domcontentloaded',
      timeout: 30000,
    });
    await page.waitForSelector('.sheet p');
    must(canvasModuleHits.length === 0, 'canvas.js should not load on a plain note');
  });

  await runner.check('renders all node kinds, data-color attributes without inline colors, SVG edges, and keeps file untouched when reading/panning/zooming', async () => {
    const before = fs.readFileSync(boardFile, 'utf8');
    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant#human-memory/n/Board.canvas`);
    await page.waitForSelector('.cv .cv-node[data-node-id="n-text"]');
    await page.waitForFunction(() =>
      (document.querySelector('.cv-node[data-node-id="n-file"] .cv-body')?.textContent || '').includes('seven fathoms'),
    );

    const state = await page.evaluate(() => {
      const grp = document.querySelector('.cv-group[data-kind="group"][data-node-id="grp1"]');
      const txt = document.querySelector('.cv-node[data-kind="text"][data-node-id="n-text"]');
      const file = document.querySelector('.cv-node[data-kind="file"][data-node-id="n-file"]');
      const img = document.querySelector('.cv-node[data-kind="file"][data-node-id="n-img"] img.cv-img');
      const link = document.querySelector('.cv-node[data-kind="link"][data-node-id="n-link"] a');
      const badLink = document.querySelector('.cv-node[data-kind="link"][data-node-id="n-badlink"]');
      const edge = document.querySelector('.cv-edge[data-edge-id="e1"]');
      const edgeLabel = document.querySelector('.cv-edge-labels .cv-edge-label');
      const sidebarItem = document.querySelector('.nc-note:not(.file)[data-id="Board.canvas"]');
      const zoomBtnClass = document.querySelector('.cv-tools button[aria-label="Zoom in"]')?.className || '';
      return {
        grpColor: grp?.dataset.color,
        grpLabel: grp?.querySelector('.cv-group-label')?.textContent,
        txtColor: txt?.dataset.color,
        txtInlineBg: txt?.style.backgroundColor || '',
        txtInlineBorder: txt?.style.borderColor || '',
        txtHasBold: !!txt?.querySelector('strong'),
        fileColor: file?.dataset.color || '',
        fileCvVar: file?.style.getPropertyValue('--cv') || '',
        fileBody: file?.querySelector('.cv-body')?.textContent || '',
        fileTitle: file?.querySelector('.cv-file-title')?.textContent || '',
        hasImg: !!img,
        safeHref: link?.getAttribute('href') || '',
        badLinkAnchors: badLink?.querySelectorAll('a').length ?? -1,
        edgeColor: edge?.dataset.color,
        edgePath: edge?.querySelector('path')?.getAttribute('d') || '',
        edgeLabel: edgeLabel?.textContent || '',
        sidebarLabel: sidebarItem?.textContent || '',
        zoomBtnClass,
      };
    });
    must(state.grpColor === '2' && state.grpLabel === 'Field Notes', 'group node mismatch: ' + JSON.stringify(state));
    must(state.txtColor === '1' && !state.txtInlineBg && !state.txtInlineBorder && state.txtHasBold, 'text node mismatch: ' + JSON.stringify(state));
    must(state.fileColor === 'custom' && state.fileCvVar.includes('#2a6f97'), 'custom hex color missing: ' + JSON.stringify(state));
    must(state.fileBody.includes('seven fathoms') && !state.fileBody.includes('Intro line'), 'file subpath slice failed: ' + state.fileBody);
    must(state.hasImg, 'image file node did not render');
    must(state.safeHref === 'https://example.org/survey', 'safe link href mismatch: ' + state.safeHref);
    must(state.badLinkAnchors === 0, 'javascript: link must never render as <a>');
    must(state.edgeColor === '4' && state.edgePath.startsWith('M ') && state.edgeLabel === 'cites', 'edge mismatch: ' + JSON.stringify(state));
    must(state.sidebarLabel === 'Board', 'sidebar should omit .canvas suffix and .file class, got: ' + state.sidebarLabel);
    must(!state.zoomBtnClass.includes('null'), 'zoom button class contained null: ' + state.zoomBtnClass);

    // Backlink appears in canvas menu as "Linked from"
    await page.locator('.ns.is-canvas .nc-more').click();
    const menuText = await page.locator('.mind-menu').textContent();
    must(menuText.includes('Linked from: Companion'), 'canvas menu missing backlink: ' + menuText);
    await page.keyboard.press('Escape');

    // Pan & zoom controls work without modifying disk; trackpad micro-deltas zoom proportionally and horizontal swipes do not zoom
    await page.locator('.cv-tools button[aria-label="Zoom in"]').click();
    await page.locator('.cv-tools button', { hasText: 'Fit' }).click();
    const zoomTrackpad = await page.evaluate(() => {
      const vp = document.querySelector('.cv-stage');
      const pct = () => parseInt(document.querySelector('.cv-tools .cv-zoom-read')?.textContent || '0', 10);
      const beforeZoom = pct();
      vp.dispatchEvent(new WheelEvent('wheel', { deltaX: 40, deltaY: 0, bubbles: true, cancelable: true }));
      vp.dispatchEvent(new WheelEvent('wheel', { deltaX: 50, deltaY: 6, bubbles: true, cancelable: true }));
      const afterHoriz = pct();
      for (let i = 0; i < 10; i++) vp.dispatchEvent(new WheelEvent('wheel', { deltaY: -4, bubbles: true, cancelable: true }));
      const afterBurst = pct();
      for (let i = 0; i < 6; i++) vp.dispatchEvent(new WheelEvent('wheel', { deltaY: -10, ctrlKey: true, bubbles: true, cancelable: true }));
      const afterPinch = pct();
      return { beforeZoom, afterHoriz, afterBurst, afterPinch };
    });
    must(zoomTrackpad.afterHoriz === zoomTrackpad.beforeZoom, 'horizontal wheel must not change canvas zoom: ' + JSON.stringify(zoomTrackpad));
    must(zoomTrackpad.afterBurst > zoomTrackpad.beforeZoom && zoomTrackpad.afterBurst <= zoomTrackpad.beforeZoom + 12, 'small trackpad wheel burst must zoom proportionally, not jump: ' + JSON.stringify(zoomTrackpad));
    must(zoomTrackpad.afterPinch >= zoomTrackpad.afterBurst + 25, 'trackpad pinch (ctrlKey) zooms canvas responsively: ' + JSON.stringify(zoomTrackpad));
    await page.locator('.cv-tools button', { hasText: 'Fit' }).click();
    must(fs.readFileSync(boardFile, 'utf8') === before, 'reading/zooming canvas modified file on disk');
  });

  await runner.check('keyboard move and Ctrl+Z undo update edges live and save losslessly (preserving BOM, CRLF, 4-space indent, unknown fields)', async () => {
    const fileNode = page.locator('.cv-node[data-node-id="n-file"]');
    const beforePath = await page.locator('.cv-edge[data-edge-id="e1"] path').getAttribute('d');
    await fileNode.focus();
    await page.keyboard.press('Shift+ArrowRight');
    await page.keyboard.press('ArrowDown');

    const afterPath = await page.locator('.cv-edge[data-edge-id="e1"] path').getAttribute('d');
    must(afterPath !== beforePath, 'edge path did not update live when moving node by keyboard');

    await waitForCondition(() => fs.readFileSync(boardFile, 'utf8').includes('"x": 420'), 'keyboard move did not save', 6000);
    const saved = fs.readFileSync(boardFile, 'utf8');
    must(saved.startsWith('\uFEFF'), 'UTF-8 BOM was lost');
    must(saved.includes('\r\n') && !/(^|[^\r])\n/.test(saved), 'CRLF line endings were lost');
    must(saved.includes('    "customTop": "keep-top"'), '4-space indentation or custom top key was lost');
    must(saved.includes('"customMeta": "keep-me"'), 'unknown node field was lost');
    const obj = JSON.parse(saved.slice(1));
    const moved = obj.nodes.find(x => x.id === 'n-file');
    must(moved.x === 420 && moved.y === 10, `expected (420, 10), got (${moved.x}, ${moved.y})`);

    // Two Ctrl+Z presses undo both keyboard steps cleanly back to (380, 0)
    await page.keyboard.press('Control+z');
    await page.keyboard.press('Control+z');
    await waitForCondition(() => {
      const o = JSON.parse(fs.readFileSync(boardFile, 'utf8').replace(/^\uFEFF/, ''));
      const m = o.nodes.find(x => x.id === 'n-file');
      return m.x === 380 && m.y === 0;
    }, 'Ctrl+Z undo did not restore position', 6000);
  });

  await runner.check('dragging a group moves both the group and its enclosed card and saves losslessly', async () => {
    const grp = page.locator('.cv-group[data-node-id="grp1"]');
    const box = await grp.boundingBox();
    // Drag near the top-left corner of the group frame (outside n-text)
    const startX = box.x + 10;
    const startY = box.y + 10;
    await page.mouse.move(startX, startY);
    await page.mouse.down();
    await page.mouse.move(startX + 60, startY + 40, { steps: 6 });
    await page.mouse.up();

    await waitForCondition(() => {
      const o = JSON.parse(fs.readFileSync(boardFile, 'utf8').replace(/^\uFEFF/, ''));
      const g = o.nodes.find(x => x.id === 'grp1');
      const t = o.nodes.find(x => x.id === 'n-text');
      return g.x > -40 && t.x > 0 && g.y > -40 && t.y > 0;
    }, 'dragging group did not move group and enclosed node', 6000);
  });

  await runner.check('a word pressed twice opens a card for reading: its words are selected, the card stays, and Esc gives it back', async () => {
    const node = page.locator('.cv-node[data-node-id="n-text"]');
    const place = () => page.evaluate(() => { const s = document.querySelector('.cv-node[data-node-id="n-text"]').style; return [s.left, s.top, s.transform].join(); });
    const at = await node.locator('strong').first().boundingBox();
    const y = at.y + at.height / 2;
    const was = await place();
    const chosen = () => page.evaluate(() => String(getSelection()).trim());
    await page.mouse.dblclick(at.x + 6, y);
    const word = await chosen();
    must(word && !/\s/.test(word), 'one word: ' + word);
    const line = await node.locator('.cv-body p').first().boundingBox();
    await page.mouse.click(line.x + 3, y);
    must((await chosen()) === '', 'one press lets the word go');
    await page.mouse.move(line.x + 3, y);
    await page.mouse.down();
    await page.mouse.move(at.x + at.width, y, { steps: 6 });
    await page.mouse.up();
    must((await chosen()).startsWith('Check') && (await chosen()).length > word.length, 'a drag selects from where it begins: ' + (await chosen()));
    must((await place()) === was, 'the card moved');
    await page.keyboard.press('Escape');
    must((await chosen()) === '', 'nothing is selected after Esc');
    await page.mouse.move(at.x + 6, y);
    await page.mouse.down();
    await page.mouse.move(at.x + 46, y + 20, { steps: 6 });
    await page.mouse.up();
    const moved = await place();
    must(moved !== was, 'and the card can be moved again');

    const word2 = await node.locator('strong').first().boundingBox();
    await page.mouse.dblclick(word2.x + 6, word2.y + word2.height / 2);
    const card = await node.boundingBox();
    await page.mouse.move(card.x + 4, card.y + card.height / 2);
    await page.mouse.down();
    await page.mouse.move(card.x - 36, card.y + card.height / 2 - 20, { steps: 6 });
    await page.mouse.up();
    must((await place()) !== moved && (await chosen()) === '', 'by its edge it moves, also while it is read');

    await node.focus();
    await page.keyboard.press('Enter');
    must(/^Bearings\s+Check compass and NestedNote\.$/.test(await chosen()), 'Enter chooses all its words: ' + (await chosen()));
    const still = await place();
    await page.keyboard.press('Shift+ArrowLeft');
    must((await place()) === still, 'the arrows are for the words now');
    await page.keyboard.press('Escape');
    await page.keyboard.press('ArrowLeft');
    must((await chosen()) === '' && (await place()) !== still, 'and for the card again after Esc');
  });

  await runner.check('in a small window its name is whole, and every tool beside or below it is in the window', async () => {
    fs.writeFileSync(path.join(root, 'Correspondences of the harbour.canvas'), boardRaw, 'utf8');
    for (const width of [600, 760, 900, 1280]) {
      await page.setViewportSize({ width, height: 800 });
      await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant#human-memory/n/Correspondences%20of%20the%20harbour.canvas`);
      await page.waitForFunction(() => /^Correspondences/.test(document.querySelector('.is-canvas .ns-title')?.textContent) && document.querySelector('.cv-node') && document.querySelector('.is-canvas .nc-more'));
      const cut = await page.evaluate(async () => {
        await document.fonts.ready;
        const { setTheme, themeOrder } = await import('/ui/js/themes.js'), cut = [], word = document.createRange(), title = document.querySelector('.is-canvas .ns-title');
        for (const theme of themeOrder) {
          setTheme(theme); await new Promise(r => setTimeout(r, 60)); await document.fonts.ready; word.setStart(title.firstChild, 0); word.setEnd(title.firstChild, 'Correspondences'.length);
          if (title.scrollWidth > title.clientWidth || word.getClientRects().length > 1) cut.push(theme + ', its name');
          for (const b of document.querySelectorAll('.is-canvas .ns-head button')) { const r = b.getBoundingClientRect(); if (!r.width || r.left < 0 || r.right > innerWidth) cut.push(theme + ', ' + (b.textContent || 'its menu')); }
        }
        return cut;
      });
      must(!cut.length, `${width}: ${cut.join(', ')} cut`);
      await page.waitForFunction(() => document.querySelector('.is-canvas .cv-tools') && document.querySelector('.is-canvas .nc-more')); // a theme draws the page again
      const alone = await page.evaluate(() => { const at = sel => document.querySelector('.is-canvas ' + sel).getBoundingClientRect(), a = at('.cv-tools'), b = at('.nc-more'); return b.top > a.bottom || b.bottom < a.top; });
      must(!alone, `${width}: its menu stands alone in a row`);
    }
    await page.setViewportSize({ width: 600, height: 480 });
    await waitForCondition(() => page.evaluate(() => { const r = document.querySelector('.cv').getBoundingClientRect(); return r.bottom <= innerHeight + 1 && r.height > 100; }), 'its lower edge lies outside a low window');
    await page.setViewportSize({ width: 1280, height: 800 });
  });

  await runner.check('corrupt .canvas JSON falls back gracefully without crashing or altering the file', async () => {
    const before = fs.readFileSync(brokenFile, 'utf8');
    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant#human-memory/n/Broken.canvas`);
    await page.waitForSelector('.is-canvas-error');
    const txt = await page.locator('.is-canvas-error').textContent();
    must(txt.includes('This canvas could not be read.') && txt.includes('broken json'), 'broken canvas fallback missing text');
    must(fs.readFileSync(brokenFile, 'utf8') === before, 'corrupt canvas file was modified');
  });

  await runner.check('regression: quick reload within 500ms saves via keepalive, failed save signals data-keeping=failed and warns on beforeunload, and [[Name]] resolves into subfolders', async () => {
    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant#human-memory/n/Board.canvas`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.cv-node[data-node-id="n-link"]');

    // 1. Move n-link and reload IMMEDIATELY (well before 500ms debounce) — keepalive must save it
    const linkNode = page.locator('.cv-node[data-node-id="n-link"]');
    await linkNode.focus();
    await page.keyboard.press('Shift+ArrowRight');
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.cv-node[data-node-id="n-link"]');
    await waitForCondition(() => {
      const o = JSON.parse(fs.readFileSync(boardFile, 'utf8').replace(/^\uFEFF/, ''));
      return o.nodes.find(x => x.id === 'n-link').x === 40;
    }, 'quick reload within 500ms dropped canvas move', 6000);

    // 2. Failed save must report data-keeping="failed" on alexandria:keep and call preventDefault on beforeunload
    let failWrites = true;
    await page.route('**/api/notes/file', route => {
      if (failWrites && route.request().method() === 'PUT') {
        return route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: 'File locked.' }) });
      }
      return route.continue();
    });
    await page.locator('.cv-node[data-node-id="n-link"]').focus();
    await page.keyboard.press('Shift+ArrowRight');
    await page.evaluate(() => dispatchEvent(new Event('alexandria:keep')));
    await page.waitForFunction(() => document.documentElement.dataset.keeping === 'failed');
    const prevented = await page.evaluate(() => {
      const ev = new Event('beforeunload', { cancelable: true });
      dispatchEvent(ev);
      return ev.defaultPrevented;
    });
    must(prevented, 'beforeunload did not prevent closing after a failed canvas save');

    // Once the server recovers, alexandria:keep saves cleanly and clears data-keeping
    failWrites = false;
    await page.unroute('**/api/notes/file');
    await page.evaluate(() => dispatchEvent(new Event('alexandria:keep')));
    await page.waitForFunction(() => !document.documentElement.dataset.keeping);
    const recovered = JSON.parse(fs.readFileSync(boardFile, 'utf8').replace(/^\uFEFF/, ''));
    must(recovered.nodes.find(x => x.id === 'n-link').x === 80, 'recovered save did not persist x=80');

    // 3. Wiki-link [[NestedNote]] inside a text card resolves into Sub/NestedNote.md
    await page.locator('.cv-node[data-node-id="n-text"] a.wl', { hasText: 'NestedNote' }).click();
    await page.waitForSelector('.sheet p');
    const bodyText = await page.locator('.sheet').textContent();
    must(bodyText.includes('Inside a subfolder.'), 'wiki-link inside canvas text card did not open Sub/NestedNote.md: ' + bodyText);
  });

  await runner.check('an open canvas follows its file: what another program wrote and the cards you moved are both there, where you were looking', async () => {
    const file = path.join(root, 'Shared.canvas');
    const card = (id, x, text, more = {}) => ({ id, type: 'text', text, x, y: 0, width: 200, height: 100, ...more });
    const put = (...nodes) => fs.writeFileSync(file, JSON.stringify({ nodes, edges: [] }, null, 2) + '\n');
    const on = () => new Map(JSON.parse(fs.readFileSync(file, 'utf8')).nodes.map(n => [n.id, n]));
    const says = (id, text) => page.locator(`.cv-node[data-node-id="${id}"]`, { hasText: text }).waitFor();
    const left = id => page.locator(`.cv-node[data-node-id="${id}"]`).evaluate(el => parseInt(el.style.left, 10));
    const open = async name => { await page.evaluate(n => { location.hash = '#human-memory/n/' + n; }, name); await page.waitForSelector(name.endsWith('.canvas') ? '.cv-node' : '.sheet p'); };
    put(card('a', 0, 'Ebb.'), card('b', 300, 'Flood.'));
    await fetch(`${srv.baseUrl}/api/notes/tree?sync=1`, { headers: srv.headers });
    await open('Shared.canvas');
    await says('a', 'Ebb.');
    // Nothing of yours is unsaved: it is simply there, at the size you had, with the focus on its card.
    await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)))); // it is fitted in the frame after it came
    await page.locator('.cv').focus();
    for (const k of ['-', '-']) await page.keyboard.press(k);
    await page.locator('.cv-node[data-node-id="b"]').focus();
    const view = await page.locator('.cv-stage').evaluate(el => el.style.transform);
    put(card('a', 0, 'Ebb, they said.'), card('b', 300, 'Flood.'), card('c', 600, 'New.'));
    await says('a', 'they said');
    await says('c', 'New.');
    must((await page.locator('.cv-stage').evaluate(el => el.style.transform)) === view, 'the view moved');
    must(await page.evaluate(() => document.activeElement.dataset.nodeId === 'b'), 'the card lost the focus');
    must((await page.locator('.ns.is-canvas').count()) === 1 && (await page.locator('.mg').count()) === 1, 'the canvas stands there twice');
    // A move on its way meets what was written meanwhile: both are kept, and a card that is gone stays gone.
    let hold = true;
    await page.route('**/api/notes/file', async r => {
      while (hold && r.request().method() === 'PUT') await new Promise(done => setTimeout(done, 40));
      await r.continue().catch(() => {});
    });
    await page.keyboard.press('Shift+ArrowRight');
    await page.waitForTimeout(700);
    put(card('a', 50, 'Ebb again.'), card('b', 300, 'Flood, they said.'));
    hold = false;
    await waitForCondition(() => on().get('b').x === 340, 'your move is not in the file');
    must(on().get('b').text === 'Flood, they said.' && on().get('a').x === 50 && on().size === 2, 'the other changes are gone: ' + fs.readFileSync(file, 'utf8'));
    await says('b', 'they said');
    must((await left('b')) === 340 && (await left('a')) === 50, 'the page shows other places');
    await page.evaluate(() => dispatchEvent(new Event('alexandria:keep')));
    await page.waitForFunction(() => !document.documentElement.dataset.keeping);
    // Left while it could not be saved, and opened again: your move is still there, and is saved once it can be.
    let fail = true;
    await page.unroute('**/api/notes/file');
    await page.route('**/api/notes/file', r => (fail && r.request().method() === 'PUT' ? r.fulfill({ status: 503, contentType: 'application/json', body: '{"error":"File locked."}' }) : r.continue()));
    await page.locator('.cv-node[data-node-id="b"]').focus();
    await page.keyboard.press('Shift+ArrowRight');
    await open('Plain.md');
    await open('Shared.canvas');
    await says('b', 'they said');
    must((await left('b')) === 380, 'your move is not on the page: ' + (await left('b')));
    fail = false;
    await waitForCondition(() => on().get('b').x === 380, 'your move was not saved', 9000);
    await page.unroute('**/api/notes/file');
    // A read that began before the save is not what is shown.
    const old = await (await fetch(`${srv.baseUrl}/api/notes/file?path=Shared.canvas`, { headers: srv.headers })).text();
    await page.locator('.cv-node[data-node-id="b"]').focus();
    await page.keyboard.press('Shift+ArrowRight');
    await waitForCondition(() => on().get('b').x === 420, 'the move was not saved');
    await open('Plain.md');
    await page.route('**/api/notes/file?path=Shared.canvas', r => r.fulfill({ contentType: 'application/json', body: old }), { times: 1 });
    await open('Shared.canvas');
    must((await left('b')) === 420, 'the place before the save is shown: ' + (await left('b')));
    // Moved and put back at once: nothing of yours is left to keep, and what another program moves afterwards stays there.
    await page.locator('.cv-node[data-node-id="b"]').focus();
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowLeft');
    await page.waitForTimeout(700);
    fs.writeFileSync(path.join(root, 'Buoy.md'), 'It rings.\n');
    put(card('a', 50, 'Ebb again.'), card('b', 90, 'Flood, they said.'), { id: 'd', type: 'file', file: 'Buoy.md', x: 700, y: 0, width: 200, height: 100 });
    await says('d', 'It rings.');
    must((await left('b')) === 90, 'the page puts it back: ' + (await left('b')));
    await page.locator('.cv-node[data-node-id="a"]').focus();
    await page.keyboard.press('ArrowRight');
    await waitForCondition(() => on().get('a').x === 60, 'the move was not saved');
    must(on().get('b').x === 90, 'the other move is undone');
    // A card of a note does not keep the words of one that is gone.
    fs.unlinkSync(path.join(root, 'Buoy.md'));
    await page.waitForFunction(() => !document.querySelector('.cv-node[data-node-id="d"]').textContent.includes('It rings.'));
  });

  await runner.check('the links and pictures in a card are meant from the words they stand in, and a card is dragged by its name too', async () => {
    const put = (name, words) => { fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true }); fs.writeFileSync(path.join(root, name), words); };
    put('Coast/Log.md', '# Log\n\nSee [[#Soundings]], [the pilot](./Pilot.md) and [[Pilot]].\n\n## Soundings\n\nSeven.\n');
    put('Coast/Pilot.md', 'The pilot of the coast.\n');
    put('Attic/Pilot.md', 'Another pilot.\n');
    put('Coast/chart.png', TINY_PNG);
    const card = (id, x, more) => ({ id, x, y: 0, width: 260, height: 160, ...more });
    const file = path.join(root, 'Coast.canvas');
    fs.writeFileSync(file, JSON.stringify({ nodes: [card('t', 0, { type: 'text', text: 'In [[#Here]] and [the log](Coast/Log.md), [far]( https://example.org/far).\n\n![[chart.png|40]]\n\n![[chart.png|50x20]]' }), card('f', 320, { type: 'file', file: 'Coast/Log.md' })], edges: [] }) + '\n');
    await fetch(srv.baseUrl + '/api/notes/tree?sync=1', { headers: srv.headers });
    const at = () => page.evaluate(() => decodeURIComponent(location.hash)), a = (id, text) => page.locator('.cv-node[data-node-id="' + id + '"] a', { hasText: text });
    const open = async () => { await page.evaluate(() => { location.hash = '#human-memory/n/Coast.canvas'; }); await a('f', /^Pilot$/).waitFor(); };
    await open();
    await page.locator('.cv-node[data-node-id="t"]', { hasText: 'In Here' }).waitFor();
    must((await a('t', 'Here').count()) === 0, 'a heading the canvas does not have is a link');
    await page.waitForFunction(() => document.querySelector('.cv-node[data-node-id="t"] img[width="40"]')?.naturalWidth > 0);
    await page.waitForFunction(() => document.querySelector('.cv-node[data-node-id="t"] img[width="50"]')?.naturalWidth > 0);
    const sized = await page.locator('.cv-node[data-node-id="t"] img[width="50"]').evaluate((e) => [e.offsetWidth, e.offsetHeight].join('x'));
    must(sized === '50x20', 'the size written in the card is ' + sized);
    must((await a('t', 'far').getAttribute('href')) === 'https://example.org/far', 'an address after a space leads into the notes');
    for (const [id, text, to] of [['t', 'the log', '#human-memory/n/Coast/Log.md'], ['f', 'Soundings', '#human-memory/n/Coast/Log.md?at=Soundings'], ['f', 'the pilot', '#human-memory/n/Coast/Pilot.md'], ['f', /^Pilot$/, '#human-memory/n/Coast/Pilot.md']]) {
      await a(id, text).click();
      await page.waitForFunction(() => !document.querySelector('.cv'));
      must((await at()) === to, text + ' leads to ' + (await at()));
      await open();
    }
    // Dragged by the letters of its name it moves, and does not open; pressed, it opens.
    const name = a('f', 'Log').first(), x = () => JSON.parse(fs.readFileSync(file, 'utf8')).nodes[1].x, box = await name.boundingBox();
    await page.mouse.move(box.x + 6, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + 66, box.y + box.height / 2 + 30, { steps: 6 });
    await page.mouse.up();
    await waitForCondition(() => x() > 320, 'the card did not move', 6000);
    must((await at()) === '#human-memory/n/Coast.canvas', 'the note opened when its card was put down');
    // Drawn anew, the keyboard stays on the button it was on.
    await page.locator('.cv-tools button', { hasText: 'Fit' }).focus();
    const now = JSON.parse(fs.readFileSync(file, 'utf8'));
    now.nodes[0].text = 'Drawn anew.';
    fs.writeFileSync(file, JSON.stringify(now) + '\n');
    await page.locator('.cv-node[data-node-id="t"]', { hasText: 'Drawn anew.' }).waitFor();
    must((await page.evaluate(() => document.activeElement.textContent)) === 'Fit', 'the keyboard left its button');
    await name.click();
    await page.waitForFunction(() => decodeURIComponent(location.hash) === '#human-memory/n/Coast/Log.md');
  });

  await runner.check('the words of an arrow lie on no card, and a picture is whole in its card with its name under it', async () => {
    const card = (id, x, more) => ({ id, x, y: 0, width: 260, height: 160, ...more });
    fs.writeFileSync(path.join(root, 'Row.canvas'), JSON.stringify({ nodes: [card('a', 0, { type: 'text', text: 'One' }), card('b', 300, { type: 'file', file: 'sketch.png' }), card('c', 860, { type: 'text', text: 'Three' })], edges: [{ id: 'e', fromNode: 'a', fromSide: 'right', toNode: 'c', toSide: 'left', label: 'goes a long way round' }] }) + '\n');
    await fetch(srv.baseUrl + '/api/notes/tree?sync=1', { headers: srv.headers });
    for (const where of ['Row.canvas', 'Still.md']) {
      if (where === 'Still.md') fs.writeFileSync(path.join(root, where), '![[Row.canvas]]\n');
      await page.evaluate((w) => { location.hash = '#human-memory/n/' + w; }, where);
      const words = page.locator(where === 'Still.md' ? '.cv-still .cv-said' : '.cv .cv-edge-label');
      await words.waitFor();
      const at = () => words.evaluate((el) => { const a = el.getBoundingClientRect(); return [...el.closest('.cv, .cv-still').querySelectorAll('.cv-node')].filter((x) => { const b = x.getBoundingClientRect(); return a.right > b.left && a.left < b.right && a.bottom > b.top && a.top < b.bottom; }).length; });
      await waitForCondition(async () => (await at()) === 0, where + ': its words lie on a card'); // their typeface may still be on its way
      const img = page.locator('.cv-node.is-picture img');
      await img.waitFor();
      must(await img.evaluate((el) => { const a = el.getBoundingClientRect(), b = el.closest('.cv-node').getBoundingClientRect(), body = el.closest('.cv-body'); return a.bottom <= b.bottom && a.right <= b.right && a.width > b.width * 0.8 && body.scrollHeight <= body.clientHeight + 1; }), where + ': the picture is not whole in its card');
      if (where === 'Row.canvas') {
        must((await page.locator('.cv-node.is-picture').innerText()).trim() === 'sketch', 'its name');
        const size = page.viewportSize(), within = () => page.evaluate(() => document.querySelector('.cv-edge-label').getComputedTextLength() + 10 < +document.querySelector('.cv-edge-label-bg').getAttribute('width'));
        for (const next of [{ width: 2300, height: 1300 }, size]) {
          await page.setViewportSize(next);
          await page.waitForTimeout(150);
          await waitForCondition(within, next.width + ': the words are wider than what is under them');
        }
      }
    }
  });

  await runner.check('where the words of an arrow have no room of their own, they lie on as little of a card as can be', async () => {
    const x = await page.evaluate(async () => {
      const { edgeGeometry } = await import('/ui/js/mind/canvas.js'),
        card = (x) => ({ x, y: 0, width: 260, height: 160 }),
        all = [card(0), card(300), card(660)]; // a hundred between the last two, and the words are 130 wide
      return edgeGeometry(all[0], all[2], {}, all, 130, 26).midX;
    });
    must(Math.abs(x - 610) <= 16, 'at ' + x);
  });

  await runner.check('the last line of a full card fades until you come to its end; one with room has all its words', async () => {
    const card = (id, x, text) => ({ id, type: 'text', x, y: 0, width: 260, height: 160, text });
    fs.writeFileSync(path.join(root, 'Full.canvas'), JSON.stringify({ nodes: [card('long', 0, 'The harbour lay under grey rain. '.repeat(30)), card('short', 320, 'Rain.')], edges: [] }));
    fs.writeFileSync(path.join(root, 'Shows.md'), '![[Full.canvas]]\n');
    const soft = (all, long, down) => page.evaluate(([s, l, d]) => { const el = [...document.querySelectorAll(s + ' .cv-body')].find((x) => x.textContent.length > 100 === l); if (!el) return NaN; if (d) el.scrollTop = el.scrollHeight; return parseFloat(getComputedStyle(el).getPropertyValue('--cv-more')); }, [all, long, down]); // looked for each time, for a page may be drawn once more
    await page.emulateMedia({ reducedMotion: 'reduce' });
    for (const [name, all, theme] of [['Full.canvas', '.cv', 'mordant'], ['Shows.md', '.cv-still', 'mordant'], ['Full.canvas', '.cv', 'tacet']]) {
      await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=${theme}#human-memory/n/${name}`);
      await page.waitForSelector(all + ' .cv-node:nth-of-type(2) .cv-body, ' + all + ' [data-node-id=short] .cv-body', { state: 'attached' });
      await waitForCondition(async () => (await soft(all, true)) > 8, name + ': its last line is cut');
      must((await soft(all, false)) === 0, name + ': the short one fades');
      await waitForCondition(async () => (await soft(all, true, true)) < 1, name + ': its end fades too');
    }
  });

  await runner.check('zero uncaught page errors', async () => must(!errors.length, errors.join(' | ')));
} finally {
  if (browser) await browser.close();
  if (srv) await srv.stop();
}
process.exit(runner.finish() ? 1 : 0);
