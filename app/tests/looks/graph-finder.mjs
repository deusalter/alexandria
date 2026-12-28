export default async function look({page,shot}) {
  await page.click('a.place[href="#graph"]');
  await page.waitForSelector('#graph-host.on[data-state=ready]',{timeout:65000});
  await page.click('#to-search');
  await page.fill('#finder input[role=combobox]','whale');
  await page.waitForSelector('#finder .fi-hit mark');
  await shot('Search');
  await page.keyboard.press('Escape');
  await page.waitForSelector('#graph-host.on[data-state=ready]');
  await page.waitForFunction(()=>document.querySelector('#graph-host iframe:not([hidden])').contentWindow.graph?.resting?.()??true,null,{timeout:35000});
}
