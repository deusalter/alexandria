// A chapter's name in Vietnamese is set in one face, with its accents over their letters, and the page says its language.
import { openStudio, equal } from './helpers/studio.mjs';
import { createSampleEpub, importEpubApi } from './ui-harness.mjs';
import AdmZip from 'adm-zip';

const t = await openStudio(), { check } = t.runner;
await check('a Vietnamese title is set in one face where the face for titles has not all its letters', async () => {
  const a = await t.archive(null), zip = new AdmZip(createSampleEpub({ title: 'Truyện Kiều', chapters: [{ title: 'Hồi thứ nhất', body: ['Trăm năm trong cõi người ta, chữ tài chữ mệnh khéo là ghét nhau.'] }] }));
  const opf = zip.getEntries().find((e) => e.entryName.endsWith('.opf')); zip.updateFile(opf, Buffer.from(zip.readAsText(opf).replace(/<dc:language>[^<]*/, '<dc:language>vi')));
  const { texts: [one] } = await importEpubApi(a.base, zip.toBuffer(), 'kieu.epub'), p = t.watch(await (await t.context({})).newPage()), cdp = await p.context().newCDPSession(p);
  for (const theme of ['tacet', 'selvedge', 'zwischenraum']) {
    await p.goto(`${a.base}/ui/index.html?theme=${theme}&nohint#reader/${one}`, { timeout: 45000 }); await p.waitForSelector('.book .text-title'); await p.evaluate(() => document.fonts.ready);
    equal(await p.evaluate(() => document.querySelector('.book .text-title').closest('[lang]').lang), 'vi', theme + ': its language');
    await cdp.send('DOM.enable'); await cdp.send('CSS.enable'); const { root } = await cdp.send('DOM.getDocument'), { nodeId } = await cdp.send('DOM.querySelector', { nodeId: root.nodeId, selector: '.book .text-title' }), { fonts } = await cdp.send('CSS.getPlatformFontsForNode', { nodeId });
    equal(fonts.length, 1, `${theme}: ${fonts.map((f) => f.familyName + ' ' + f.glyphCount).join(', ')}`); equal(fonts[0].glyphCount, 12, theme + ': an accent of its own beside a letter');
  }
});
await t.finish();
