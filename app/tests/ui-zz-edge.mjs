#!/usr/bin/env node
// throwaway: where the last line stands, frame after frame, once everything else is away
import { openStudio } from './helpers/studio.mjs';
const t = await openStudio(), P = 'The lorries came down before light, one behind the other, and stood in the yard with their lamps on. Nobody spoke.';
const LONG = { title: 'The Salt Road', chapters: Array.from({ length: 5 }, (_, i) => ({ n: i + 1, title: i ? 'Part of it ' + i : 'The Weighbridge', text: Array.from({ length: 14 }, (_, k) => `Line ${i + 1}.${k} ${P}${k === 3 ? ' <!-- ask Tomas -->' : ''}`).join('\n\n') })) };
for (const slow of [1, 1, 4, 4, 8, 8]) {
  const a = await t.archive(LONG), p = t.watch(await (await t.context()).newPage()); await p.goto(`${a.base}/ui/index.html?theme=mordant&nohint#studio/${t.MS}/01`); await p.waitForFunction(() => window.AX?.state.page?.view); await p.evaluate(() => document.fonts.ready);
  const cdp = await p.context().newCDPSession(p); await cdp.send('Emulation.setCPUThrottlingRate', { rate: slow });
  await p.evaluate(() => { window.__l = []; window.__t0 = performance.now(); const v = AX.state.page.view; let last = ''; const look = () => { const page = document.querySelector('.writing-page').getBoundingClientRect(), c = v.coordsAtPos(v.state.selection.main.head), s = v.scrollDOM, now = JSON.stringify({ top: Math.round(s.scrollTop * 10) / 10, max: s.scrollHeight - s.clientHeight, h: v.contentHeight, caret: c && Math.round((page.bottom - 44 - c.bottom) * 10) / 10, only: !!document.querySelector('.desk-host.only'), last: [...document.querySelectorAll('.cm-content > *')].slice(-4).map((e) => e.className.slice(0, 40) + ' ' + Math.round(e.getBoundingClientRect().height * 10) / 10).join(' | ') }); if (now !== last) { window.__l.push(Math.round(performance.now() - window.__t0) + ' ' + now); last = now; } requestAnimationFrame(look); }; look(); });
  await p.evaluate(() => { const v = AX.state.page.view, i = v.state.doc.toString().indexOf('Line 5.13') + 9; v.dispatch({ selection: { anchor: i - 4, head: i }, scrollIntoView: true }); v.focus(); }); await p.keyboard.press('Control+End'); await p.keyboard.press('Alt+p'); await p.evaluate(() => window.__l.push('--- Alt+p came back ' + Math.round(performance.now() - window.__t0))); await p.waitForTimeout(3000);
  console.log('SLOW', slow); for (const l of await p.evaluate(() => window.__l)) console.log(l); await p.close();
}
console.log('failed: 0'); await t.finish?.(); process.exit(0);
