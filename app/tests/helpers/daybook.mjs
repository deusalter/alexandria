// Notes can resume a note or a folder. Ask for the daybook explicitly when a test needs it.
export const DAYBOOK = '#human-memory/daybook';
export const notesAt = place => place ? '#human-memory' + place : DAYBOOK;

export async function openDaybook(page) {
  await page.evaluate(hash => { location.hash = hash; }, DAYBOOK);
  await page.waitForSelector('.nt-leaf .db');
}
