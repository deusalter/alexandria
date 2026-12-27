// Use with library, 1920x1080 and the normal ten books. Measure through first content, before the screenshot settles.
import { prepare as importVault } from '../fixtures/tidal-atlas.mjs';

let fixture;
export async function prepare(dir) { fixture = await importVault(dir); }

export default async function ({ page: p, shot }) {
  const { ms, folders, importMs } = fixture;
  p.setDefaultTimeout(15000);
  await p.route('**/api/agents', r => r.fulfill({ json: ['claude', 'codex', 'antigravity'].map(id => ({ id, installed: true })) }));
  await p.route('**/asked', r => r.request().method() === 'POST' ? r.abort() : r.continue());
  const go = hash => p.evaluate(value => { location.hash = value; }, '#' + hash);
  const wait = selector => p.locator(selector).first().waitFor({ state: 'visible' });
  async function tryView(name, act) {
    const t = Date.now();
    let label = '';
    try { label = await act() || ''; } catch (e) { label = 'miss-' + String(e.message).split('\n')[0].slice(0, 50); }
    await shot(name + '-' + (Date.now() - t) + 'ms' + (label ? '-' + label : ''));
  }
  await wait('.lib-lead');
  await shot('01-library-' + folders + 'folders-import' + Math.round(importMs) + 'ms');
  await tryView('02-folders', async () => { await go('human-memory'); await wait('.nc-dir'); });
  const project = 'The Tidal Atlas';
  for (const [i, folder] of [[3, project], [4, project + '/Research']]) {
    await tryView('0' + i + '-' + folder.split('/').at(-1), async () => {
      const link = p.locator('.nc-dir[data-id="' + folder + '"]');
      if (await link.isVisible()) await link.click(); else await go('human-memory/f/' + folder);
      await wait(i === 3 ? '.nc-dir[data-id$="/Research"]' : '.fp-row');
      return (await p.locator('.fp-row').count()) + 'rows';
    });
  }
  const note = async name => {
    const path = project + '/' + name + '.md';
    const target = p.locator('a.nc-note[data-id="' + path + '"]');
    if (await target.isVisible()) await target.click(); else await go('human-memory/n/' + path);
    await wait('.nt-leaf .sheet .md-block');
  };
  await tryView('05-long', async () => {
    await note('Research/A pilot’s account of the winter flood');
    await p.waitForFunction(() => document.querySelector('.sheet')?.textContent.length > 20000);
    return (await p.locator('.sheet .md-block').count()) + 'blocks';
  });
  await tryView('06-pictures', async () => {
    await note('Research/The river at half tide');
    await wait('.sheet .md-prop');
    await p.waitForFunction(() => document.querySelector('.sheet img')?.naturalWidth > 0);
    return await p.locator('.mg-from').count() + 'backlinks';
  });
  await tryView('07-links', async () => {
    await note('Characters/Mara Venn');
    await wait('.mg-from');
    return await p.locator('.mg-from').count() + 'backlinks';
  });
  await p.keyboard.press('Control+k');
  for (const [name, query] of [['08-common', 'tide'], ['09-name', 'Mara Venn'], ['10-folder', 'Research']]) {
    await tryView(name, async () => {
      await p.locator('#finder input').fill(query);
      await p.waitForFunction(q => document.querySelector('#finder input')?.value === q && document.querySelector('#hits[aria-busy=false] .fi-hit') && document.querySelector('#hits').textContent.toLowerCase().includes(q.toLowerCase()), query);
      return await p.locator('#hits .fi-hit').count() + 'hits';
    });
  }
  await p.keyboard.press('Escape');
  await tryView('11-studio', async () => {
    await go('studio/' + ms + '/home?ch=3');
    await wait('.studio-home .sh-chapter');
    await wait('.sh-note-find');
    return await p.locator('.sh-folder-line').count() + 'folders';
  });
  await tryView('12-research', async () => {
    await p.locator('.sh-folder-line').filter({ hasText: /^Research400$/ }).first().click({ timeout: 4000 });
    await wait('.sh-folder-contents .sh-note-title');
  });
  await tryView('13-ask-novel', async () => {
    await go('studio/' + ms + '/03');
    await p.waitForFunction(() => window.AX?.state.page?.view);
    await p.evaluate(() => AX.state.page.view.focus());
    await p.keyboard.press('Alt+k');
    await wait('.thr-with button');
    await p.click('.thr-asking .thr-name');
    await p.click('.thr-could .is-novel');
    await wait('.thr-against');
    await p.locator('.thr-ask').fill('When does Mara first learn who drew the second island?');
  });
  await tryView('14-ask-notes', async () => {
    await p.locator('.thr-with button').first().click({ timeout: 4000 });
    await wait('.thr-nums');
    return await p.locator('.thr-pick [role=checkbox]').count() + 'choices';
  });
  await p.keyboard.press('Escape');
  await p.keyboard.press('Escape');
  await tryView('15-graph', async () => {
    await go('graph');
    await p.waitForFunction(() => {
      const host = document.querySelector('#graph-host'), win = host?.querySelector('iframe:not([hidden])')?.contentWindow;
      return host?.dataset.state === 'ready' && win?.graph && (!win.graph.resting || win.graph.resting());
    }, null, { timeout: 75000, polling: 180 });
  });
}
