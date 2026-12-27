// A chapter's name in Vietnamese is set in one face, with its accents over their letters, and the page says its language.
import { openStudio, equal } from './helpers/studio.mjs';
import { createSampleEpub, importEpubApi, patient } from './ui-harness.mjs';
import AdmZip from 'adm-zip';

const t = await openStudio(), { check } = t.runner;
/** The faces the browser drew an element with, and what `read` says of it. The page may draw it anew between two questions: then all of them are asked again. */
async function drawn(cdp, p, read) {
  for (const end = Date.now() + patient(8000); ;) {
    try {
      const said = await p.evaluate(read), { root } = await cdp.send('DOM.getDocument'), { nodeId } = await cdp.send('DOM.querySelector', { nodeId: root.nodeId, selector: '[data-title]' });
      return { said, fonts: (await cdp.send('CSS.getPlatformFontsForNode', { nodeId })).fonts };
    } catch (e) { if (Date.now() > end || !/node|null|undefined/i.test(e.message)) throw e; await new Promise((r) => setTimeout(r, 50)); }
  }
}
await check('a Vietnamese title is set in one face where the face for titles has not all its letters', async () => {
  const a = await t.archive(null), zip = new AdmZip(createSampleEpub({ title: 'Truyện Kiều', chapters: [{ title: 'Hồi thứ nhất', body: ['Trăm năm trong cõi người ta, chữ tài chữ mệnh khéo là ghét nhau.'] }] }));
  const opf = zip.getEntries().find((e) => e.entryName.endsWith('.opf')); zip.updateFile(opf, Buffer.from(zip.readAsText(opf).replace(/<dc:language>[^<]*/, '<dc:language>vi')));
  const { texts: [one] } = await importEpubApi(a.base, zip.toBuffer(), 'kieu.epub'), p = t.watch(await (await t.context({})).newPage()), cdp = await p.context().newCDPSession(p);
  for (const theme of ['tacet', 'selvedge', 'zwischenraum']) {
    await p.goto(`${a.base}/ui/index.html?theme=${theme}&nohint#reader/${one}`, { timeout: 45000 }); await p.waitForSelector('.book .text-title'); await p.evaluate(() => document.fonts.ready);
    equal(await p.evaluate(() => document.querySelector('.book .text-title').closest('[lang]').lang), 'vi', theme + ': its language');
    await cdp.send('DOM.enable'); await cdp.send('CSS.enable'); const { fonts } = await drawn(cdp, p, () => document.querySelector('.book .text-title').setAttribute('data-title', ''));
    equal(fonts.length, 1, `${theme}: ${fonts.map((f) => f.familyName + ' ' + f.glyphCount).join(', ')}`); equal(fonts[0].glyphCount, 12, theme + ': an accent of its own beside a letter');
  }
});
await check('in the Studio no accent stands beside its letter', async () => {
  const a = await t.archive({ title: 'Kiều', chapters: [{ n: 1, title: 'Hồi thứ nhất', text: 'Trăm năm.' }] }), p = t.watch(await (await t.context({})).newPage()), cdp = await p.context().newCDPSession(p);
  await cdp.send('DOM.enable'); await cdp.send('CSS.enable');
  for (const theme of ['tacet', 'habitus', 'legenda']) {
    await p.goto(`${a.base}/ui/index.html?theme=${theme}&nohint#studio/${t.MS}/01`, { timeout: 45000 }); await p.waitForSelector('.writing-page .cm-line'); await p.evaluate(() => document.fonts.ready);
    const { said: letters, fonts } = await drawn(cdp, p, () => { const x = [...document.querySelectorAll('.writing-page .cm-line')].find((l) => l.textContent.includes('Hồi thứ nhất')); x.setAttribute('data-title', ''); const label = [x, ...x.querySelectorAll('*')].flatMap((e) => ['::before', '::after'].map((w) => getComputedStyle(e, w).content)).filter((c) => /^"/.test(c)).map((c) => JSON.parse(c)).join(''); return (x.innerText.replace(/\n/g, '') + label).length; }); // with what stands over it, Chapter 1
    equal(fonts.reduce((n, f) => n + f.glyphCount, 0), letters, `${theme}: ${fonts.map((f) => f.familyName + ' ' + f.glyphCount).join(', ')}`);
  }
});
await t.finish();
