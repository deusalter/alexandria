// Another chapter beside the page. The words are invented.
import fs from 'node:fs';
import path from 'node:path';

const HERE = `The boat was not made for five, and Ingrid said so once, quietly, and then sat down in it.

Arne pushed them off with the oar. Behind him the slip went back to being a wet stone with a rope on it. Nobody waved, because there was nobody left on the island to wave, and the dog, which would have barked, was under the thwart with its chin on the boy’s boot.

“Four seconds,” the boy said.

“It is not lit,” said Arne.

“I know. I am counting where it would be.”

***

She had brought the log. It lay in her lap in its oilcloth, and she held it the way you hold somebody else’s child. Eleven nights were missing from it.[^1] She had looked at the stubs so often that she could have drawn them: the first cut clean, the others torn, as if whoever did it had begun carefully and then heard a step on the stair.

“You could put it over the side,” said Arne.

“I could.”

***

Half-way over the engine stopped, and it was so quiet that they heard the water being water.

[^1]: From the third to the thirteenth of November.
`, KELP = `He locked the door at six. He would say so later, to four people, and each time it would be true, and each time he would see his own hand on the key.

The kelp had come in over the lower steps and lay there in brown straps, breathing a little as the swell went under it. Arne went down as far as the ninth step and stood. From the ninth you can see the whole of the landing and none of the house.

There was a line round the ring that he had not tied.

He looked at it for some time. It was a good line, new, laid the wrong way for anyone on this coast, and it went from the ring into the water at an angle that meant there was still something at the other end.

“Ingrid,” he said, not loudly.

***

By the time she had her boots on the line was slack. He had coiled it and hung it on the nail inside the door, where it dripped on the floor of the lamp-room stair, and he was at the table with the log open in front of him, writing the hour.

“What did you put?” she said.

“That I locked the door at six.”

She read it over his shoulder. Then she read the line above it, which was in his hand too, and which she had not seen before, and which said the same thing.
`, REST = 'The Board wrote again in the second week. It regretted. It had regretted in the first week too, but now it regretted on better paper.\n\nShe put the letter with the others, under the bread tin, where the damp would have it.\n';
const TITLES = ['Skarholm', 'The Weighbridge', 'Four Seconds', 'Salt', 'The Pilot’s Wife', 'Inventory', 'Low Water', 'Oil', 'What the Log Said', 'Fog Signal', 'The Buyer', 'Winter Supply', 'Kelp', 'Night Watch', 'The Harbour Board Replies', 'The Crossing', 'Ballast', 'Names of Rocks', 'Witness', 'The Last Relief', 'Ferry', 'Morning'];
const slug = (t) => t.toLowerCase().replace(/[^a-z0-9]+/g, '-');
export async function prepare(dir) {
  const id = 'ms-the-keeper-of-skarholm', at = path.join(dir, 'manuscripts', id); fs.mkdirSync(at, { recursive: true });
  const parts = [{ n: 1, title: 'The Light' }, { n: 2, title: 'The Mainland' }], chapters = TITLES.map((title, i) => { const nn = String(i + 1).padStart(2, '0'), file = `${nn}-${slug(title)}.md`; fs.writeFileSync(path.join(at, file), title === 'Kelp' ? KELP : title === 'The Crossing' ? HERE : REST); return { id: `${id}/${nn}`, n: i + 1, title, part: i < 11 ? 1 : 2, file }; });
  fs.writeFileSync(path.join(at, 'manuscript.json'), JSON.stringify({ id, title: 'The Keeper of Skarholm', kind: 'novel', parts, chapters }, null, 2));
}
export default async ({ page, shot }) => {
  await page.waitForSelector('.writing-page .cm-content'); await page.evaluate(() => document.fonts.ready);
  await page.locator('.writing-page .cm-line', { hasText: 'Half-way over' }).click(); await page.keyboard.press('Control+ArrowDown'); await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('Alt+b'); await page.waitForSelector('.beside-book'); await page.keyboard.press('ArrowRight'); await page.waitForTimeout(200); await shot('chapters');
  await page.keyboard.type('kelp'); await page.waitForTimeout(200); await page.keyboard.press('Enter'); await page.waitForSelector('.second .cm-content'); await page.waitForTimeout(500);
  await page.keyboard.press('Escape'); await page.waitForTimeout(500); await shot('top'); await page.evaluate(() => { document.querySelector('.second .cm-scroller').scrollTop += 260; }); await page.waitForTimeout(500);
};
