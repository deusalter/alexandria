// A note beside the page. The words are invented.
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
  const n = path.join(dir, 'memory', 'notes', 'Skarholm'); fs.mkdirSync(n, { recursive: true });
  for (const [name, text] of Object.entries({ 'The rope at the landing': 'Hemp, new, laid left. Nobody on this coast lays it left.\n\n## Who could have tied it\n\n- the pilot, who learned in Bergen\n- the man from the Board, if he can tie anything\n- [[Ingrid]], but she would have said\n\n| Night | Tide | Wind |\n| --- | --- | --- |\n| 3 November | high at 5.50 | south-west |\n| 4 November | high at 6.35 | none |\n\nArne never asks. **He coils it and hangs it up**, and that is how she knows he has seen it before.\n', Ingrid: 'Counts things when she is afraid.\n', 'What the lamp costs': 'Eleven litres a night in November.\n', 'Names of rocks': 'She learned them in the order the boat meets them, going out.\n\n' + ['**The Sow** lies so low that you only hear her. Nobody has hit her in daylight.', '**The Hat** is dry for an hour at the lowest springs, and somebody once ate a meal on it to win a bet.', '**Little Skar** has grass, and a sheep was left there in the year of the long ice.', '**The Clerk** is thin and always wet. The Board had him painted white in the thirties, and he was black again by spring.', '**Two Sisters** are three rocks. Ask why and you are told to count them again.', '**The Bread** is flat. Gulls crack shells on it, and from the lamp-room you can hear them do it on a still morning.', '**Old Morten** is the last one. Past him you may put the kettle on.'].join('\n\n') + '\n\nGoing in, the order is the other way round, and so are the stories.\n', 'Tides in November': 'Springs on the fifth.\n' })) fs.writeFileSync(path.join(n, name + '.md'), text);
  fs.writeFileSync(path.join(at, 'manuscript.json'), JSON.stringify({ id, title: 'The Keeper of Skarholm', kind: 'novel', parts, chapters }, null, 2));
}
export default async ({ page, shot }) => {
  await page.waitForSelector('.writing-page .cm-content'); await page.evaluate(() => document.fonts.ready);
  await page.locator('.writing-page .cm-line', { hasText: 'Half-way over' }).click(); await page.keyboard.press('Control+ArrowDown'); await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('Alt+b'); await page.waitForSelector('.beside-book'); await page.locator('.beside-kinds button', { hasText: 'Notes' }).click(); await page.waitForTimeout(600); await shot('notes');
  await page.keyboard.type('rope'); await page.waitForTimeout(600); await page.keyboard.press('Enter'); await page.waitForSelector('.note-beside .sheet p'); await page.mouse.move(400, 300); await page.waitForTimeout(600); await shot('read');
  await page.click('.beside-name'); await page.waitForSelector('.beside-book'); await page.keyboard.type('names of rocks'); await page.waitForTimeout(600); await page.keyboard.press('Enter'); await page.waitForFunction(() => /Sow/.test(document.querySelector('.note-beside .sheet')?.textContent)); await page.mouse.move(400, 300); await page.evaluate(() => { document.querySelector('.note-beside .ns').scrollTop = 150; }); await page.waitForTimeout(500);
};
