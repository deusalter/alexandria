// Hold a count still for the picture. The import itself is exercised by ui-first-folder.
export default async ({ page }) => {
  await page.click('#to-search');
  await page.locator('#finder input').fill('Whimbrel');
  await page.waitForSelector('#finder .fi-none');
  await page.evaluate(async () => {
    const {listen}=await import('/ui/js/live.js');
    const Saved=window.EventSource;
    let stream;
    window.EventSource=class extends EventTarget { constructor(){ super(); stream=this; } };
    try {
      await listen();
      stream.dispatchEvent(new MessageEvent('reading', {data:JSON.stringify({ indexedNotes: 828, totalNotes: 4000 })}));
    } finally { window.EventSource=Saved; }
  });
  await page.waitForSelector('#finder .reading-files');
  await page.waitForSelector('#finder .fi-none',{state:'detached'});
};
