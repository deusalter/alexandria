#!/usr/bin/env node
// UI test: Graph Find answers writer questions without new panels —
// standalone notes ("alone"), recent window ("last week"), nested subfolders ("The Weir"),
// words inside note bodies ("floodgate"), and shows each note's folder + overflow count.
import fsp from 'node:fs/promises';
import path from 'node:path';
import { startRealServer, launchBrowser, authenticateContext, createRunner, waitForCondition } from './ui-harness.mjs';

const runner = createRunner();
let srv = null;
let browser = null;

function isoDaysAgo(n) {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() - n);
  return d.toISOString().slice(0, 10);
}

async function writeNote(archiveDir, relPath, title, { date, body = '', links = [] }) {
  const full = path.join(archiveDir, 'memory', 'notes', ...relPath.split('/'));
  await fsp.mkdir(path.dirname(full), { recursive: true });
  const see = links.length ? '\n\nSee also: ' + links.map(l => `[[${l}]]`).join(', ') + '.' : '';
  await fsp.writeFile(
    full,
    `---\ntitle: "${title}"\ncreated: ${date}\n---\n\n# ${title}\n\n${body || `Notes for ${title}.`}${see}\n`,
    'utf8',
  );
}

async function waitGraphReady(page) {
  await page.waitForFunction(
    () => {
      const h = document.getElementById('graph-host');
      return h && h.dataset.state === 'ready' && h.classList.contains('on');
    },
    null,
    { timeout: 30000 },
  );
  await page.waitForTimeout(350);
}

async function queryFind(page, text, expectMatch) {
  const box = page.locator('.gfoot-find');
  await box.click();
  await box.fill(text);
  await waitForCondition(
    async () => {
      const rows = await page.evaluate(() => [...document.querySelectorAll('.gfoot-hits li')].map(li => li.textContent.trim()));
      return rows.length > 0 && expectMatch(rows);
    },
    `Expected Find "${text}" to match`,
    6000,
  );
  return page.evaluate(() => [...document.querySelectorAll('.gfoot-hits li')].map(li => li.textContent.trim()));
}

try {
  srv = await startRealServer();
  const oldDate = isoDaysAgo(90);
  const recentDate = isoDaysAgo(2);

  // Linked notes in nested folders (with one note mentioning "floodgate" only in its body)
  await writeNote(srv.archiveDir, 'Places/The Weir/The Bend Below the Weir.md', 'The Bend Below the Weir', {
    date: oldDate,
    body: 'The iron floodgate jams whenever the spring tide lifts silt against the stone sill.',
    links: ['River Crossing'],
  });
  await writeNote(srv.archiveDir, 'Places/The Weir/River Crossing.md', 'River Crossing', {
    date: oldDate,
    links: ['The Bend Below the Weir'],
  });
  await writeNote(srv.archiveDir, 'Places/Old Mill/Millstone.md', 'Millstone', {
    date: oldDate,
    links: ['River Crossing'],
  });
  // Recent note from 2 days ago
  await writeNote(srv.archiveDir, 'Themes/Water/Fresh Silt Note.md', 'Fresh Silt Note', {
    date: recentDate,
    links: ['River Crossing'],
  });
  // 11 standalone (unlinked) notes to test both "alone" and "and N more" overflow count
  for (let i = 1; i <= 11; i++) {
    await writeNote(srv.archiveDir, `Drafts/Inbox/Stray Fragment ${i}.md`, `Stray Fragment ${i}`, {
      date: oldDate,
    });
  }
  await fetch(`${srv.baseUrl}/api/graph`, { headers: srv.headers });

  browser = await launchBrowser();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();

  await page.goto(`${srv.baseUrl}/ui/index.html?theme=proof&light=night&nohint#graph`, { waitUntil: 'domcontentloaded' });
  await waitGraphReady(page);

  await runner.check('Find "alone" lights standalone notes, shows their folder, and reports overflow count', async () => {
    const rows = await queryFind(page, 'alone', r => r.some(x => x.includes('Stray Fragment')));
    if (!rows.some(r => r.includes('Drafts · Inbox'))) {
      throw new Error(`Expected folder path "Drafts · Inbox" in rows, got: ${JSON.stringify(rows)}`);
    }
    if (rows.some(r => r.includes('River Crossing'))) {
      throw new Error(`Linked note "River Crossing" should not appear for "alone": ${JSON.stringify(rows)}`);
    }
    if (!rows.some(r => /and \d+ more/.test(r))) {
      throw new Error(`Expected overflow count "and N more" for 11 standalone notes, got: ${JSON.stringify(rows)}`);
    }
  });

  await runner.check('Find "last week" surfaces recent notes from timeline', async () => {
    const rows = await queryFind(page, 'last week', r => r.some(x => x.includes('Fresh Silt Note')));
    if (!rows.some(r => r.includes('Themes · Water'))) {
      throw new Error(`Expected folder "Themes · Water" for recent note, got: ${JSON.stringify(rows)}`);
    }
  });

  await runner.check('Find "The Weir" matches subfolder as a folder hit', async () => {
    const rows = await queryFind(page, 'The Weir', r => r.some(x => x.includes('The Weir') && x.includes('folder')));
    if (!rows.some(r => r.includes('The Weir') && r.includes('folder'))) {
      throw new Error(`Expected folder hit for "The Weir", got: ${JSON.stringify(rows)}`);
    }
  });

  await runner.check('Find "floodgate" surfaces note matching only inside its body text', async () => {
    const rows = await queryFind(page, 'floodgate', r => r.some(x => x.includes('The Bend Below the Weir')));
    if (!rows.some(r => r.includes('Places · The Weir'))) {
      throw new Error(`Expected body-matched note with folder "Places · The Weir", got: ${JSON.stringify(rows)}`);
    }
  });

  await ctx.close();
} finally {
  if (browser) await browser.close().catch(() => {});
  if (srv) await srv.stop().catch(() => {});
}

runner.finish();
