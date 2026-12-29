#!/usr/bin/env node
// UI test: Pointing at a linked note in the Graph softly draws its threads and lights
// what hangs on it (without clicking or opening a card), and fades back quietly when leaving.
import fsp from 'node:fs/promises';
import path from 'node:path';
import { startRealServer, launchBrowser, authenticateContext, createRunner, waitForCondition } from './ui-harness.mjs';

const runner = createRunner();
let srv = null;
let browser = null;

async function writeNote(archiveDir, relPath, title, links = []) {
  const full = path.join(archiveDir, 'memory', 'notes', ...relPath.split('/'));
  await fsp.mkdir(path.dirname(full), { recursive: true });
  const see = links.length ? '\n\nSee also: ' + links.map(l => `[[${l}]]`).join(', ') + '.' : '';
  await fsp.writeFile(full, `---\ntitle: "${title}"\ncreated: 2026-12-20\n---\n\n# ${title}\n\nNotes for ${title}.${see}\n`, 'utf8');
}

async function waitGraphReady(page, gid) {
  await page.waitForFunction(
    (expected) => {
      const h = document.getElementById('graph-host');
      return h && (!expected || h.dataset.graph === expected) && h.dataset.state === 'ready' && h.classList.contains('on');
    },
    gid,
    { timeout: 30000 },
  );
  await page.waitForTimeout(350);
}

try {
  srv = await startRealServer();
  // Create >20 linked notes across folders so ambient small-note threads are off and hover-web is tested at real scale.
  await writeNote(srv.archiveDir, 'Characters/Clara Vance.md', 'Clara Vance', [
    'Thomas Halvorsen', 'Maren Lind', 'River Crossing', 'The Weir', 'Act One',
  ]);
  await writeNote(srv.archiveDir, 'Characters/Thomas Halvorsen.md', 'Thomas Halvorsen', ['Clara Vance', 'The Weir']);
  await writeNote(srv.archiveDir, 'Characters/Maren Lind.md', 'Maren Lind', ['Clara Vance', 'Act One']);
  await writeNote(srv.archiveDir, 'Places/River Crossing.md', 'River Crossing', ['Clara Vance']);
  await writeNote(srv.archiveDir, 'Places/The Weir.md', 'The Weir', ['Clara Vance', 'Thomas Halvorsen']);
  await writeNote(srv.archiveDir, 'Plot/Act One.md', 'Act One', ['Clara Vance', 'Maren Lind']);
  for (let i = 1; i <= 20; i++) {
    await writeNote(srv.archiveDir, `Research/Note ${i}.md`, `Research Note ${i}`, i > 1 ? [`Research Note ${i - 1}`] : []);
  }
  await fetch(`${srv.baseUrl}/api/graph`, { headers: srv.headers });

  browser = await launchBrowser();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();

  for (const [gid, name] of [['murmuration', 'Murmuration'], ['celestial', 'Uranographia'], ['pixelfield', 'Pixelfield']]) {
    await runner.check(`${name}: pointing at a linked note shows its web and fades back on leave`, async () => {
      await page.goto(`${srv.baseUrl}/ui/index.html?theme=proof&light=night&nohint#graph`, { waitUntil: 'domcontentloaded' });
      await waitGraphReady(page);
      const cur = await page.evaluate(() => document.getElementById('graph-host')?.dataset.graph);
      if (cur !== gid) {
        const railBtn = page.locator('#rail-here button').filter({ hasText: name }).first();
        if (await railBtn.isVisible().catch(() => false)) await railBtn.click();
        else {
          await page.locator('.gfoot-which').click();
          await page.locator('.menu-list button').filter({ hasText: name }).first().click();
        }
        await waitGraphReady(page, gid);
      }

      const target = await page.evaluate(() => {
        const f = document.querySelector('#graph-host iframe.graph-frame:not([hidden])');
        const fr = f.getBoundingClientRect();
        const w = f.contentWindow;
        const g = w.ALEXANDRIA.makeGraph();
        const idx = g.nodes.findIndex(n => n.label === 'Clara Vance');
        const pt = idx >= 0 ? w.graph.at(idx) : null;
        return pt ? { x: fr.left + pt[0], y: fr.top + pt[1], frLeft: fr.left, frTop: fr.top } : null;
      });
      if (!target) throw new Error(`Clara Vance not positioned in ${gid}`);

      await page.mouse.move(target.x, target.y);
      await waitForCondition(
        async () => {
          const st = await page.evaluate(() => {
            const f = document.querySelector('#graph-host iframe.graph-frame:not([hidden])');
            return f?.contentWindow?.graph?.yours?.() || null;
          });
          return st && st.hoverLit >= 0 && st.threads >= 5 && st.dim > 0.2;
        },
        `Expected ${gid} hover to draw Clara Vance's threads`,
        5000,
      );

      const cardStillHidden = await page.evaluate(() => !!document.querySelector('.gc')?.hidden);
      if (!cardStillHidden) throw new Error(`Hover in ${gid} unexpectedly opened the right card`);

      // Move pointer to empty corner -> web fades quietly back to 0 threads
      await page.mouse.move(target.frLeft + 12, target.frTop + 12);
      await waitForCondition(
        async () => {
          const st = await page.evaluate(() => {
            const f = document.querySelector('#graph-host iframe.graph-frame:not([hidden])');
            return f?.contentWindow?.graph?.yours?.() || null;
          });
          return st && st.hoverLit === -1 && st.threads === 0 && st.dim < 0.05;
        },
        `Expected ${gid} hover web to fade back on pointer leave`,
        5000,
      );
    });
  }

  await ctx.close();
} finally {
  if (browser) await browser.close().catch(() => {});
  if (srv) await srv.stop().catch(() => {});
}

runner.finish();
