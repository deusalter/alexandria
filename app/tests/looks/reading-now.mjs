// Hold one event still for the pictures. The actual import is exercised in ui-first-folder.
export default async ({page,shot})=>{
  await page.addInitScript(()=>{
    const Real=window.EventSource;
    window.EventSource=class extends Real {
      constructor(...args) {
        super(...args);
        window.incoming=this;
      }
    };
  });
  await page.reload();
  await page.waitForFunction(()=>window.incoming?.readyState===1);
  await page.evaluate(()=>window.incoming.dispatchEvent(new MessageEvent('reading',{data:JSON.stringify({indexedNotes:1212,totalNotes:2300})})));
  await page.waitForSelector('#reading-files:not([hidden])');
  await shot('reading');
  await page.click('#to-search');
  await page.locator('#finder input').fill('sea');
  await page.waitForSelector('#finder .reading-files');
}
