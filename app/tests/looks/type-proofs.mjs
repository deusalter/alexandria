// Still proofs. Nothing from here is on a route in the app.
const css = `
@font-face { font-family: OpenDyslexic; src: url(/ui/fonts/open-dyslexic/OpenDyslexic-Regular.woff2); }
@font-face { font-family: "Source Sans 3"; font-weight: 200 900; src: url(/ui/fonts/source-sans-3/SourceSans3VF-Upright.ttf.woff2); }
@font-face { font-family: "Atkinson Hyperlegible"; src: url(/ui/fonts/atkinson-hyperlegible/atkinson-hyperlegible-latin-400-normal.woff2); }
.type-line { z-index:45 !important; }
html[data-theme] .page-run .book .column { font-family:var(--specimen, var(--f-text)); }
.type-line .show-face { color:var(--accent-ink); border-bottom:2px solid var(--accent); }
.proof { font:var(--t-3)/1.3 var(--f-label); box-sizing:border-box; }
.reading-host > .proof { position:absolute; z-index:35; inset:0 0 calc(111 * var(--u)) auto; width:41%;
  display:flex; flex-direction:column; justify-content:center; padding:0 3.3vw;
  color:var(--ink); background:var(--leaf) var(--paper,none); border-left:1px solid var(--rule); }
.reading-host:has(> .proof) > .page-run { width:59%; }
.proof-voices { display:flex; align-items:baseline; gap:var(--s-5); font:var(--title-style) var(--title-weight) var(--t-5)/1.25 var(--f-display); }
.proof-voices .active { color:var(--accent-ink); }
.reading-host .proof-voices { font:var(--t-3)/1.45 var(--f-label); gap:var(--s-4); }
.proof-voices strong { margin-right:auto; font:var(--title-style) var(--title-weight) var(--t-6)/1.15 var(--f-display); }
.proof-rule { color:var(--accent-ink); height:var(--t-4); margin:var(--s-2) 0; }
.proof-rule svg { width:100%; height:100%; overflow:visible; }
.proof-row { display:grid; grid-template-columns:40% 1fr; align-items:baseline; position:relative;
  padding:clamp(7px,1.05vh,17px) 0; font-family:var(--face); font-size-adjust:none; }
.proof-row + .proof-row { border-top:1px solid color-mix(in srgb,currentColor 16%,transparent); }
.proof-row span { font-size:calc(var(--t-2) * var(--match)); }
.proof-row b { font-size:calc(20 * var(--u) * var(--match)); font-weight:400; }
.proof-row.this { color:var(--accent-ink); }
.proof-mark { position:absolute; top:50%; left:calc(-16 * var(--u)); line-height:0; }
.proof-mark svg { overflow:visible; }
.proof-own { padding-top:var(--s-3); border-top:1px solid var(--rule); }
.proof-own span { color:var(--ink-soft); margin-left:var(--s-2); }
.set-look .proof { margin:var(--s-4) 0 0; color:var(--ground-ink); }
.set-look .proof-voices { gap:var(--s-6); }
.set-look .proof-row { grid-template-columns:var(--names) 1fr; }
.set-look .proof-row span { padding-left:var(--s-4); }
.set-look .proof-mark { left:var(--s-1); }
.set-look .proof-row b { font-size:calc(23 * var(--u) * var(--match)); }
.set-look .proof-row { padding:clamp(7px,1.1vh,15px) 0; }
.proof-look { display:flex; gap:var(--s-4); font:var(--t-3)/1.4 var(--f-label); border-bottom:1px solid var(--rule); padding-bottom:var(--s-4); align-items:baseline; }
.proof-look strong { font:var(--title-style) var(--title-weight) var(--t-5)/1 var(--f-display); margin-right:auto; }
.proof-look .on { color:var(--accent-ink); border-bottom:2px solid var(--accent); }
`;
export default async ({ page, shot, place }) => {
  const settings = place.startsWith('settings'), reader = place.includes('?face'), list = settings || reader;
  const route = place.split('?')[0], base = page.url().split('?')[0], shots = [];
  for (const [theme, light] of [['mordant', 'day'], ['legenda', 'night'], ['zwischenraum', 'night']]) {
    for (const [width, height] of [[1920,1080], [1280,800]]) {
      await page.setViewportSize({ width, height });
      await page.goto(base + '?fresh&theme=' + theme + '&light=' + light + '&proof=' + width + '#' + route);
      await page.locator(settings ? '.set-look .looks' : '.page-run .book .blk').first().waitFor();
      await page.addStyleTag({ content: css });
      if (reader) {
        await page.keyboard.press('Alt+y');
        await page.locator('.type-line:not([hidden])').waitFor();
      }
      if (list) await page.evaluate(async ({ settings, theme, light }) => {
        const { handLine, handMark } = await import('/ui/js/whole.js');
        const host = document.querySelector(settings ? '.set-look' : '.reading-host');
        const title = theme[0].toUpperCase() + theme.slice(1);
        if (settings) host.innerHTML = `<div class="proof-look"><strong>${title}</strong><span>Theme</span><span class="${light==='day'?'on':''}">Day</span><span class="${light==='night'?'on':''}">Night</span><span>As the computer</span></div>`;
        else {
          host.querySelector('.type-line:not([hidden])').insertAdjacentHTML('afterbegin','<button class="show-face">Face</button>');
          host.querySelector('.show-face').focus();
        }
        const families = ['As the theme', 'EB Garamond', 'Source Serif 4', 'Literata', 'Alegreya', 'Source Sans 3', 'Courier Prime', 'Atkinson Hyperlegible', 'OpenDyslexic'];
        const sample = settings ? 'Call me Ishmael. Some years ago—' : 'Call me Ishmael.';
        const proof = document.createElement('div');
        proof.className = 'proof even';
        proof.innerHTML = `<div class="proof-voices">${settings ?
          '<span class="active">Reading</span><span>Writing</span><span>Names and buttons</span>' :
          '<strong>Reading</strong><span>This book</span><span class="active">Every book</span>'}</div>
          <div class="proof-rule"></div>
          <div>${families.map((name,i) => `<div class="proof-row ${i===3?'this':''}" style="--face:${i?"'"+name+"'":'var(--f-text)'}">
            ${i===3?'<i class="proof-mark"></i>':''}<span>${name}</span><b>${sample}</b></div>`).join('')}</div>
          <div class="proof-own">On this computer<span>›</span></div>`;
        host.append(proof);
        proof.style.setProperty('--match', '1');
        proof.getBoundingClientRect();
        await document.fonts.ready;
        const context = document.createElement('canvas').getContext('2d');
        for (const row of proof.querySelectorAll('.proof-row')) {
          context.font = '200px ' + getComputedStyle(row).fontFamily;
          row.style.setProperty('--match', String(94 / context.measureText('x').actualBoundingBoxAscent));
        }
        handLine(proof.querySelector('.proof-rule'), 'Reading', { under:[proof.querySelector('.active')] });
        handMark(proof.querySelector('.proof-mark'), 21);
      }, { settings, theme, light });
      for (const face of list ? ['Literata'] : ['EB Garamond', 'OpenDyslexic']) {
        if (!settings) await page.evaluate(async face => {
          const run = document.querySelector('.page-run');
          await document.fonts.load('20px "' + face + '"');
          run.style.setProperty('--specimen', '"' + face + '", var(--f-text)');
        }, face);
        // Have the real Reader lay out the new face and its measure.
        await page.setViewportSize({ width:width-1, height });
        await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
        await page.setViewportSize({ width, height });
        if (!settings) await page.evaluate(async route => {
          await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
          const run = document.querySelector('.page-run'), page = run.querySelector('[data-text="' + route.split('/')[1] + '"]');
          run.scrollTop += page.getBoundingClientRect().top - run.getBoundingClientRect().top;
        }, route);
        const name = [theme,light,width+'x'+height,...(list ? [] : [face])].join(' ');
        await shot(name);
        shots.push({ name, data: (await page.screenshot({ type:'jpeg',quality:92 })).toString('base64') });
      }
    }
  }
  const columns = list ? 2 : 4, w = list ? 940 : 720;
  await page.setViewportSize({width:columns*(w+12)+12, height:Math.ceil(3*(w*.625+50)+14)});
  await page.setContent(`<!doctype html><style>body{background:#303031;color:#eee;margin:12px;font:18px/32px sans-serif}#main{display:grid;grid-template-columns:repeat(${columns},1fr);gap:12px}img{display:block;width:100%}</style>
    <div id="main">${shots.map(({name,data}) => '<div>'+name+'<img src="data:image/jpeg;base64,'+data+'"></div>').join('')}</div>`);
};
