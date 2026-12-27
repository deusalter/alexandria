// Hold one event still for the pictures. The actual import is exercised in ui-first-folder.
export default async ({page,shot})=>{
  await page.addInitScript(()=>{
    const Real=window.EventSource;
    window.EventSource=class extends Real {
      addEventListener(name,fn,...opts) {
        if(name!=='ready'&&name!=='reading')return super.addEventListener(name,fn,...opts);
        const reading={indexedNotes:1212,totalNotes:2300};
        return super.addEventListener(name,e=>fn({lastEventId:e.lastEventId,data:JSON.stringify(name==='ready'?{...JSON.parse(e.data),reading}:reading)}),...opts);
      }
    };
  });
  await page.reload();
  await page.waitForSelector('#reading-files:not([hidden])');
  await shot('reading');
  await page.click('#to-search');
  await page.locator('#finder input').fill('sea');
  await page.waitForSelector('#finder .reading-files');
}
