// three.mjs, and what Pixelfield says of itself a few seconds later.
import three, { prepare } from './three.mjs';
export { prepare };
export default async o => {
  await three(o);
  const say = () => o.page.evaluate(() => {
    const w = document.querySelector('#graph-host iframe:not([hidden])')?.contentWindow, p = w?.__pf, s = p?.state;
    return JSON.stringify({ pf: p && Object.keys(p).slice(0, 40), loaded: s?.loaded, P: s?.view?.P, titleFade: s?.sem?.titleFade, hits: s?.titleHits?.length, original: s?.original, err: w?.document.querySelector('#fail')?.hidden });
  }).catch(e => e.message);
  await o.page.waitForTimeout(1500); console.log('look-says 1', await say()); await o.shot('early');
  await o.page.waitForTimeout(9000); console.log('look-says 2', await say());
};
