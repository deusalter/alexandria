// bring-in empty do=tests/looks/word-comments.mjs
import { p, says, word, head } from '../helpers/word-draft.mjs';

export default async ({ page, shot }) => {
  const range = '<w:commentRangeStart w:id="0"/>' + says('the last boat') + '<w:commentRangeEnd w:id="0"/><w:r><w:commentReference w:id="0"/></w:r>';
  const body = head('Landfall') + p(says('It was already dark by the time we reached the harbour. We could see the lights of ') + range + says(' moving towards the point.')) +
    p(says('For the first time since our arrival the tide was running out. To the west a narrow strip of sand was already visible beneath the cliffs.'));
  const comments = '<w:comments xmlns:w14="http://schemas.microsoft.com/office/word/2010/wordml" xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:comment w:id="0" w:author="An Editor" w:date="2021-05-17T14:39:00Z">' + p(says('Is this the boat they saw that morning?')).replace('<w:p>', '<w:p w14:paraId="00000001">') +
    '</w:comment><w:comment w:id="1" w:author="A Reader" w:date="2021-05-18T09:20:00Z">' +
    p(says('Yes, just before dawn.')).replace('<w:p>', '<w:p w14:paraId="00000002">') + '</w:comment></w:comments>';
  const replies = '<w15:commentsEx xmlns:w15="http://schemas.microsoft.com/office/word/2012/wordml"><w15:commentEx w15:paraId="00000002" w15:paraIdParent="00000001"/></w15:commentsEx>';
  const buffer = word(body, {}, { 'word/comments.xml': comments, 'word/commentsExtended.xml': replies });
  await page.setInputFiles('.bringin input[type=file]', { name: 'The Sound.docx', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', buffer });
  await page.waitForSelector('.bring-piece');
  if ((await page.locator('.bring-text').innerText()).includes('ax-word-')) throw Error('Raw anchors in preview');
  await page.click('.bring-do .primary');
  await page.waitForSelector('.writing-page .margin.right .nt:has-text("the boat they saw")');
  await page.waitForSelector('.word-reply .nt:has-text("just before dawn")');
  await page.evaluate(() => document.fonts.ready);
  if ((await page.locator('.word-signed').first().textContent()) !== 'An Editor, 17 May 2021') throw Error('Signature');
  const words = (await page.locator('.ed-commented').allTextContents()).join('');
  if (words !== 'the last boat') throw Error('Passage: ' + JSON.stringify(words));
  if (await page.locator('.writing-page .ed-mark').count() !== 1) throw Error('One mark per comment');
  await shot('margin');
  await page.setViewportSize({ width: 640, height: 800 });
  await page.waitForSelector('.writing-page.narrow .ed-mark');
  await page.click('.writing-page.narrow .ed-mark');
  await page.waitForSelector('.desk-dock .word-reply .nt:has-text("just before dawn")', { timeout: 4000 });
  const by = await page.locator('.desk-dock .word-signed').allTextContents();
  if (by.join('|') !== 'An Editor, 17 May 2021|A Reader, 18 May 2021') throw Error('Signatures: ' + by.join('|'));
};
