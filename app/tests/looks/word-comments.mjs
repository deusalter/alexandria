// bring-in empty do=tests/looks/word-comments.mjs
import { p, says, word, head } from '../helpers/word-draft.mjs';

export default async ({ page }) => {
  const range = '<w:commentRangeStart w:id="0"/>' + says('the last boat') + '<w:commentRangeEnd w:id="0"/><w:r><w:commentReference w:id="0"/></w:r>';
  const body = head('Landfall') + p(says('It was already dark by the time we reached the harbour. We could see the lights of ') + range + says(' moving towards the point.')) +
    p(says('For the first time since our arrival the tide was running out. To the west a narrow strip of sand was already visible beneath the cliffs.'));
  const comments = '<w:comments xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:comment w:id="0" w:author="An Editor" w:date="2021-05-17T14:39:00Z">' + p(says('Is this the boat they saw that morning?')) + '</w:comment></w:comments>';
  const buffer = word(body, {}, { 'word/comments.xml': comments });
  await page.setInputFiles('.bringin input[type=file]', { name: 'The Sound.docx', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', buffer });
  await page.click('.bring-do .primary');
  await page.waitForSelector('.writing-page .margin.right .nt:has-text("the boat they saw")');
  await page.evaluate(() => document.fonts.ready);
  if (await page.locator('.writing-page .ed-mark').count() !== 1) throw Error('One mark per comment');
};
