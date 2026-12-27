// Compare the filter and one repeat drawn from it on the same screen.
export default async ({page,light}) => {
  await page.keyboard.press('Control+k');
  const input=page.locator('#finder input');
  await input.fill('the');
  await page.waitForSelector('.fi-hit mark');
  await input.blur();
  await page.waitForFunction(()=>document.querySelectorAll('.fi-group[data-count]').length>=3);
  await page.evaluate(()=>new Promise(resolve=>{
    let timer;
    const watch=new MutationObserver(still);
    function still(){clearTimeout(timer);timer=setTimeout(()=>{watch.disconnect();resolve()},650)}
    watch.observe(document.querySelector('#finder'),{childList:true,subtree:true});
    still();
  }));
  await page.evaluate(async()=>{ await document.fonts.ready; await Promise.all(document.getAnimations().filter(a=>a.effect.getComputedTiming().endTime<10000).map(a=>a.finished.catch(()=>{}))); });
  const shot = async () => 'data:image/png;base64,'+(await page.screenshot({clip:{x:36,y:8,width:600,height:540},animations:'disabled'})).toString('base64');
  const before=await shot();
  if(light === "day"){
  await page.evaluate(async()=>{
    const root=document.documentElement;
    root.style.setProperty('--grain',getComputedStyle(document.body).backgroundImage);
    // A single repeat of the original SVG at this screen's resolution.
let paperScale = 0, tile;
async function paper() {
  const root = document.documentElement;
  const scale = Math.min(3, devicePixelRatio);
  if (paperScale === scale) return;
  paperScale = scale;
  const original = getComputedStyle(root).getPropertyValue('--grain').trim();
  const source = new Image();
  source.src = original.slice(5, -2);
  await source.decode();
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = Math.round(220 * scale);
  canvas.getContext('2d', { willReadFrequently: true }).drawImage(source, 0, 0, canvas.width, canvas.height);
  canvas.toBlob(blob => {
    if (!blob || scale !== paperScale) return;
    const old = tile;
    tile = URL.createObjectURL(blob);
    root.style.setProperty('--tile', 'image-set(url("' + tile + '") ' + (canvas.width / 220) + 'x)');
    if (old) URL.revokeObjectURL(old);
  });
}
    await paper();
  });
  await page.waitForFunction(()=>document.documentElement.style.getPropertyValue('--tile'));
  await page.evaluate(async light=>{
    document.body.style.backgroundImage='var(--tile)';
    if(light==='day')document.documentElement.style.setProperty('--paper','var(--tile)');
    await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
  },light);
  }
  const after=await shot();
  await page.evaluate(async({before,after,light})=>{
    const panel=document.createElement('div');
    panel.style.cssText='position:fixed;inset:0;z-index:999999;display:flex;align-items:center;justify-content:center;gap:20px;background:var(--ground);color:var(--ink);font-family:var(--f-label);font-size:20px';
    document.body.append(panel);
    for(const [title,src] of [['Before',before],['After',after]]){
      const piece=document.createElement('div'), img=new Image();
      piece.textContent=title+' · Mordant · '+light+' · 1×';
      img.src=src;
      img.style.cssText='display:block;width:600px;height:540px;margin-top:14px';
      await img.decode();piece.append(img);panel.append(piece);
    }
  },{before,after,light});
}
