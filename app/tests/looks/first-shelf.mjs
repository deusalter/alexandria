import fs from 'node:fs';
export { prepare } from './team-against.mjs';
export default async ({ page, shot }) => {
  await page.evaluate(async () => {
    const { A } = await import('/ui/js/archive.js'), { store } = await import('/ui/js/store.js');
    window.opening = (await (await import('/ui/js/archive.js')).openChapter('t-moby-dick-1')).blocks.find(b => b.text?.includes('Ishmael')).text;
    A.works = A.works.filter(w => w.id === 'w-moby-dick');
    A.manuscripts = A.manuscripts.filter(w => w.id === 'ms-the-salt-assize');
    store.set('libSort', 'title');
    store.set('libSel', A.works[0].id);
    (await import('/ui/js/router.js')).redraw();
  });
  await page.waitForFunction(() => document.querySelectorAll('.shelf [role=option]').length === 2 && document.querySelector('#book-ms-the-salt-assize'));

  const dir = new URL('../fixtures/salt-assize/draft/', import.meta.url);
  const first = fs.readFileSync(new URL(fs.readdirSync(dir).sort()[0],dir),'utf8').split('\n')[0];
  await page.evaluate(async draft => {
    const { handLine } = await import('/ui/js/whole.js');
    const words = window.opening;
    const shelf = document.querySelector('.shelf'), me = document.querySelector('#book-ms-the-salt-assize');
    const style = document.createElement('style');
    document.head.append(style);
    style.textContent = `
    .shelf .lg-beast {display:none}
    .shelf .sample {position:absolute;left:12%;right:10%;top:39%;font:italic 400 clamp(15px,1.26vw,26px)/1.34 var(--f-you);text-wrap:pretty;transform:rotate(-2deg);color:var(--accent-ink)}
    [data-theme=legenda] .shelf .sample {font-family:var(--f-you);color:var(--ink-you);font-size:1.65vw}
    .shelf .verse {position:absolute;left:54%;width:38%;top:50%;transform:translateY(-50%);color:var(--ground-ink);text-wrap:balance}
    .verse strong {font:var(--title-style) var(--title-weight) 4.4vw/1.12 var(--f-display);display:block}
    .verse p {font:400 1.56vw/1.47 var(--f-text);margin:1.2vw 0 0;text-wrap:pretty;}
    .verse i {display:block;width:80%;height:2.2vw;color:var(--accent-ink)}
    .verse svg {overflow:visible;width:100%;height:100%}
    .shelf :is(.st-book,.m-book,.m-paint,.m-name,.st-group,.m-under) {left:5vw}
    .shelf[data-study=b] .verse {background:var(--leaf);color:var(--ink);height:73%;width:28%;left:30%;top:auto;bottom:42px;transform:rotate(1.8deg);padding:4vw 3.8vw;box-sizing:border-box;box-shadow: -4px 1px 0 var(--rule),0 2px 0 var(--leaf),0 3px 0 var(--rule),0 5px 0 var(--leaf),0 6px 0 var(--rule),0 8px 14px #0002;outline:1px solid var(--rule)}
    .shelf[data-study=b] strong {font-size:3vw}
    .shelf[data-study=b] p {font-size:1.32vw}
    .shelf[data-study=b] i {width:100%}
    .shelf[data-study=b] :is(.st-book,.m-book,.m-paint,.m-name,.st-group,.m-under) {left:10vw}
    .shelf[data-study=b] :is(#book-ms-the-salt-assize,.m-paint:has(+ #book-ms-the-salt-assize),.m-name:last-of-type,.st-group:last-of-type) {left:40vw}
    .shelf[data-study=c] .verse {left:6%;top:42%;width:37%;text-align:right}
    .shelf[data-study=c] .verse i {margin-left:auto}
    .shelf[data-study=c] .verse p {font-size:1.7vw;text-wrap:balance;font-style:italic}
    .shelf[data-study=c] :is(.st-book,.m-book,.m-paint,.m-name,.st-group,.m-under) {left:49vw}
    .shelf[data-study=a] [aria-selected=true], .shelf[data-study=a] .m-paint:has(+ [aria-selected=true]) {rotate:-3deg;transform-origin:0 100%;translate:-.5vw .35vw}
    `;
    const sample = document.createElement('span'); sample.className='sample'; sample.textContent=draft;me.append(sample);
    const verse = document.createElement('div');verse.className='verse';
    const strong = document.createElement('strong'), line=document.createElement('i'), p=document.createElement('p');
    strong.textContent=words.split('. ')[0]+'.';
    p.textContent=words.slice(strong.textContent.length).trim().split('. ')[0]+'.';
    verse.append(strong,line,p);shelf.append(verse);
    window.study = async name=>{ shelf.dataset.study=name; handLine(line,words);await document.fonts.ready; };
    await window.study('a');
  },first);
  await page.waitForSelector('.verse svg');
  await shot('a');
  if (page.viewportSize().width > 1500) {
    await page.evaluate(()=>window.study('b'));
    await shot('b');
  }
  await page.evaluate(()=>window.study('c'));
};
