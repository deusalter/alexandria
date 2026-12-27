// reader/t-moby-dick-1 1920x1080 books
export default async ({ page, shot, theme, size }) => {
  await page.keyboard.press('Alt+y');
  await page.locator('.type-line:not([hidden])').waitFor();
  await page.addStyleTag({ content: `
    @font-face { font-family: OpenDyslexic; src: url(/ui/fonts/open-dyslexic/OpenDyslexic-Regular.woff2); }
    .type-line { z-index: 43 !important; }
    .type-line .chosen { color:var(--accent-ink); font:var(--t-3)/1.2 "Literata"; border-bottom:1px solid; }
    .type-study { position:absolute; z-index:40; color:var(--ink); background:var(--leaf) var(--paper,none); font: var(--t-3)/1.4 var(--f-label); }
    .type-study .bar { display:flex; align-items:baseline; gap:var(--s-4); }
    .type-study .bar strong { margin-right:auto; font:var(--title-style) var(--title-weight) var(--t-6)/1.2 var(--f-display); }
    .type-study .bar i { color:var(--accent-ink); font-style:normal; border-bottom:2px solid; }
    .type-study .end { display:flex; align-items:center; gap:var(--s-5); padding-top:var(--s-4); }
    .type-study .end span:last-child { margin-left:auto; }
    .type-study .rule { color:var(--accent-ink); height:var(--t-4); margin:var(--s-2) 0; }
    .type-study .rule svg { width:100%; height:100%; overflow:visible; }
    .type-study .row { display:grid; grid-template-columns:43% 1fr; align-items:baseline; padding:var(--s-3) 0; position:relative; font-family:var(--face); }
    .type-study .row + .row { border-top:1px solid var(--rule); }
    .type-study .row b { font-weight:400; }
    .type-study .row span { font-size:calc(20 * var(--u)); }
    .type-study .row em { display:block; font:var(--t-1)/1.25 var(--f-label); color:var(--ink-soft); }
    .type-study .current { color:var(--accent-ink); }
    .type-study .mark { position:absolute; top:50%; transform:translate(-120%,-50%); line-height:0; }
    .type-study.margin { inset:0 0 calc(106 * var(--u)) auto; width:40%; padding:0 3.6%; display:flex; justify-content:center; flex-direction:column; border-inline-start:1px solid var(--rule); }
    .reading-host:has(.margin.type-study) .page-run { width:60%; --f-text:"Literata",serif; }
    .type-study.compare { inset:auto 0 calc(106 * var(--u)); padding:var(--s-4) 6vw; box-shadow:0 -6px 24px #160e041a; border-top:1px solid var(--rule); }
    .type-study.compare main { display:grid; grid-template-columns:repeat(3,1fr); margin:var(--s-2) 0; }
    .type-study.compare .row { display:block; padding:0 2.1vw; }
    .type-study.compare .row + .row { border:0; border-left:1px solid var(--rule); }
    .type-study.compare .row b { font-size:var(--t-5); }
    .type-study.compare .row span { color:var(--ink); display:block; line-height:1.56; margin-top:var(--s-3); }
    .type-study.compare .mark { top:1em; }
    .type-study.story { inset:0 0 calc(106 * var(--u)); padding:2vh 17%; display:flex; flex-direction:column; justify-content:center; }
    .type-study.story .row { grid-template-columns:26% 1fr; border:0; padding:var(--s-2) 0; }
    .type-study.story .row b { text-align:right; margin-right:var(--s-6); color:var(--ink-soft); }
    .type-study.story .current b { color:inherit; }
    .type-study.story .row span { font-size:var(--t-4); line-height:1.48; }
    .type-study.story .bar, .type-study.story .end { margin-left:26%; }
    .type-study.story .mark { left:25%; }
  ` });
  const show = how => page.evaluate(async ({ how, theme }) => {
    const { handLine, handMark } = await import('/ui/js/whole.js');
    const root = document.querySelector('.reading-host');
    const first = theme === 'legenda' ? 'Junicode' : 'Libre Caslon Text';
    const families = [first, 'EB Garamond', 'Literata', 'Alegreya', 'Vollkorn', 'IBM Plex Sans', 'Courier Prime', 'OpenDyslexic'];
    const words = ['Call me Ishmael.', 'Some years ago—never mind how long precisely—having little or no money in my purse, and nothing particular to interest me on shore,', 'I thought I would sail about a little and see the watery part of the world.', 'It is a way I have of driving off the spleen and regulating the circulation.', 'Whenever I find myself growing grim about the mouth;', 'whenever it is a damp, drizzly November in my soul;', 'whenever I find myself involuntarily pausing before coffin warehouses, and bringing up the rear of every funeral I meet;', 'and especially whenever my hypos get such an upper hand of me, that it requires a strong moral principle to prevent me from deliberately stepping into the street, and methodically knocking people’s hats off—'];
    const compare = how === 'compare', story = how === 'story';
    const section = document.createElement('section');
    section.className = 'type-study even ' + how;
    root.querySelector('.type-study')?.remove();
    section.innerHTML = `<div class="bar"><strong>${story ? 'Loomings' : 'Reading'}</strong><i>All books</i><span>Only this book</span></div>
      <div class="rule"></div>
      <main>${families.map((name,i) => compare && (i<1 || i>3) ? '' : `
        <div class="row ${i===2?'current':''}" style="--face:'${name}'">${i===2?'<div class="mark"></div>':''}<b>${name}${!i?'<em>Theme</em>':''}</b>
        <span>${story ? words[i] : compare ? words.slice(0,3).join(' ') : words[0]}</span></div>`).join('')}</main>
      <div class="end">${compare?'<span>←　2 – 4 of 8　→</span>':''}<span>On this computer</span><span>Add a font</span><span>Done</span></div>`;
    root.append(section);
    const line = root.querySelector('.type-line:not([hidden])');
    if (!line.querySelector('.chosen')) line.insertAdjacentHTML('afterbegin', '<button class="chosen">Literata</button>');
    handLine(section.querySelector('.rule'), 'Loomings');
    handMark(section.querySelector('.mark'), 21);
    await document.fonts.ready;
  }, { how, theme });
  if (size.startsWith('1920')) {
    await show('story'); await shot('story');
    await show('compare'); await shot('compare');
  }
  await show('margin');
};
