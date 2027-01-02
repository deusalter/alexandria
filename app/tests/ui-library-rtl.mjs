#!/usr/bin/env node
// RTL books on the Library shelf: titles & authors right-aligned in Proof cards and bottom strip,
// and Arabic/Hebrew Author index & group letters rendered upright in a face that has their script.
import { authenticateContext, createRunner, createSampleEpub, launchBrowser, startRealServer } from './ui-harness.mjs';

const runner = createRunner();
const must = (ok, msg) => { if (!ok) throw new Error(msg); };
let srv = null, br = null;

try {
  srv = await startRealServer();
  const add = (title, author, fn) => fetch(`${srv.baseUrl}/api/import`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/epub+zip', 'x-filename': fn, 'X-Alexandria-Token': srv.token },
    body: createSampleEpub({ title, author, year: '1934', chapters: [{ title: 'Ch 1', body: ['Text.'] }] }),
  });
  for (let i = 0; i < 8; i++) {
    const res = await add(`Harbour Note ${i}`, `${String.fromCharCode(65 + i)}lfred Author`, `en-${i}.epub`);
    must(res.ok, 'seed import failed');
  }
  const rtl = await add('كتاب البحر والميناء القديم', 'الرحالة الشمالي', 'rtl-sea.epub');
  must(rtl.ok, 'rtl import failed');

  br = await launchBrowser();
  await runner.check('RTL title and author are right-aligned in Proof and Mordant, and Arabic group/index letters use an upright Arabic face', async () => {
    for (const [theme, light, w, h] of [['proof', 'night', 1920, 1080], ['mordant', 'day', 1280, 800]]) {
      const ctx = await br.newContext({ viewport: { width: w, height: h } });
      await authenticateContext(ctx, srv);
      const p = await ctx.newPage();
      await p.goto(`${srv.baseUrl}/ui/index.html?theme=${theme}&light=${light}&nohint#library`);
      await p.waitForSelector('.shelf [role=option]');
      await p.evaluate(() => document.fonts.ready);
      await p.locator('#rail-here [data-lib-sort="author"]').click();
      await p.waitForSelector('.lib-find input');
      await p.locator('.lib-find input').fill('الميناء');
      await p.waitForFunction(() => document.querySelector('.lib-title')?.textContent?.includes('كتاب'));
      await p.locator('.lib-find input').press('Escape');

      const got = await p.evaluate(() => {
        const title = document.querySelector('.lib-title');
        const by = document.querySelector('.lib-by');
        const pTitle = document.querySelector('.p-cov-title[dir=rtl], .p-title[dir=rtl]');
        const pAuthor = document.querySelector('.p-cov-author[dir=rtl], .p-author[dir=rtl]');
        const grp = [...document.querySelectorAll('.st-group, .m-name')].find(el => el.textContent.trim() === 'ا');
        return {
          titleDir: title?.dir,
          titleAlign: title ? getComputedStyle(title).textAlign : null,
          byDir: by?.dir,
          byAlign: by ? getComputedStyle(by).textAlign : null,
          pTitleAlign: pTitle ? getComputedStyle(pTitle).textAlign : null,
          pAuthorAlign: pAuthor ? getComputedStyle(pAuthor).textAlign : null,
          grpLang: grp?.lang,
          grpStyle: grp ? getComputedStyle(grp).fontStyle : null,
          grpFont: grp ? getComputedStyle(grp).fontFamily : null,
        };
      });
      must(got.titleDir === 'rtl' && got.titleAlign === 'right', `${theme}: strip title must be rtl right-aligned: ${JSON.stringify(got)}`);
      must(got.byDir === 'rtl' && got.byAlign === 'right', `${theme}: strip author must be rtl right-aligned: ${JSON.stringify(got)}`);
      if (theme === 'proof') {
        must(got.pTitleAlign === 'right' && got.pAuthorAlign === 'right', `proof: card title & author must be right-aligned: ${JSON.stringify(got)}`);
      }
      must(got.grpLang === 'ar' && got.grpStyle === 'normal', `${theme}: Arabic group letter must be upright lang=ar: ${JSON.stringify(got)}`);
      must(/arabic serif/i.test(got.grpFont || ''), `${theme}: Arabic group letter must use an Arabic serif face: ${got.grpFont}`);
      await ctx.close();
    }
  });
} finally {
  if (br) await br.close();
  if (srv) await srv.stop();
}
process.exit(runner.finish() ? 1 : 0);
