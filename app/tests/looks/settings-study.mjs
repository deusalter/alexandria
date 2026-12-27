// Visual study, on the full test archive. Each pair begins with the existing page.
export default async function ({ page, shot, theme }) {
  await page.evaluate(async night => {
    const { chooseLight } = await import('/ui/js/themes.js');
    chooseLight(night ? 'night' : 'day');
    window.alexandriaDesktop = { revealArchive() {}, chooseFolder() {}, getQuickNoteShortcut: async () => ({ enabled: false }) };
  }, theme === 'legenda');
  await page.addStyleTag({ content: `
    .study .set-nav a:is([href$="/keys"],[href$="/backup"]) {display:none}
    .study .set-nav a[href$="/about"] {margin-top:var(--s-4)}
    .study .looks {height:53vh}
    .study .look[aria-checked=true] {flex-grow:9.6; background:var(--leaf) var(--paper,none);color:var(--ink)}
    .study .look-in {padding:5vh 3vw}
    .study .look-in b {font-size:3vw}
    .study .look-in i {display:block;height:24px;width:8vw;color:var(--accent);margin:1vh 0 3vh}
    .study .look-in i svg {width:100%;height:100%}
    .study .look-words {font:calc(20 * var(--u))/1.56 var(--f-text)}
    .study .set-look .set-lines {display:grid; gap:3vh;margin-top:4vh}
    .study .options {display:flex;gap:4.2vw;align-items:baseline}
    .study .options .set-line {display:flex;gap:1vw;align-items:baseline}
    .study .options .set-name {font-size:var(--t-4);padding:0}
    .study .options .set-face {font-size:var(--t-4)}
    .study .set-archive .back {border-bottom:1px solid var(--rule);padding-bottom:1.5vh;margin-bottom:1.5vh}
    .study .set-archive .set-wrong {margin-top:2vh;border-top:1px solid var(--rule);border-bottom:none}
    .study .set-archive .options {margin:1vh 0;gap:5vw}
    .study .set-sheet {columns:auto}
    .study .set-sheet section {width:49vw}
    .study .set-sheet h2 {display:none}
    .study .set-sheet dl > div {grid-template-columns:13vw 1fr;gap:2vw;line-height:4.5vh;font:1.45vw/4.5vh var(--f-text)}
    .study .set-sheet dd {font-size:1.25vw}
    .study .set-sheet dd.one {font-size:1.65vw}
    .study .finder {font:italic 2.6vw var(--f-display);display:flex;gap:6vw;align-items:baseline;margin:0 0 2vh}
    .study .finder span {font:var(--t-3) var(--f-label);color:var(--ground-soft);border-bottom:1px solid var(--rule);width:22vw}
    .study .places {float:right;width:18vw;display:grid;gap:1.3vh;font:1.42vw/1.3 var(--f-text);color:var(--ground-soft)}
    .study .next {margin-left:15vw;font:var(--t-3) var(--f-label);color:var(--accent);text-decoration:underline}
    .study .set-keys .set-lines {margin-top:4vh;border-top:1px solid var(--rule)}
  ` });
  const lamp = theme === 'legenda' ? 'night' : 'day';
  for (const [part, ready] of [['look', '.look-words'], ['archive', '.set-path'], ['keys', '.set-sheet']]) {
    await page.evaluate(part => { location.hash = '#settings/' + part; }, part);
    await page.waitForSelector(ready, { state: 'attached' });
    if (part === 'archive') await page.waitForSelector('[aria-label="Reading time"]');
    await shot(lamp + '-old-' + part);
    await page.evaluate(async part => {
      const { h } = await import('/ui/js/dom.js');
      const { handLine } = await import('/ui/js/whole.js');
      const { choice } = await import('/ui/js/pieces.js');
      const host = document.querySelector('.set-part');
      host.closest('.settings').classList.add('study');
      const line = (name, ...what) => h('div', {class:'set-line'}, h('span',{class:'set-name'},name),h('div',{class:'set-what'},what));
      if (part === 'look') {
        const [light, read, write, names, opens] = host.querySelectorAll('.set-line');
        const sample = host.querySelector('.look[aria-checked=true] .look-in'), flourish = h('i');
        sample.firstChild.after(flourish); handLine(flourish,'look');
        for (const [row,key] of [[read,'text'],[write,'you'],[names,'label']]) {
          const face = getComputedStyle(host).getPropertyValue('--f-' + key).split(',').map(x=>x.trim().replaceAll('"','')).find(x=>!x.startsWith('the ') && !x.endsWith(' signs'));
          const btn = row.querySelector('button'); btn.style.setProperty('--cut','var(--f-'+key+')'); btn.textContent = face;
        }
        const mode = line('Read',choice('Read',[['turn','Pages'],['scroll','Scroll']],'scroll',()=>{}));
        host.querySelector('.set-lines').replaceChildren(h('div',{class:'options'},light,mode,opens),h('div',{class:'options'},read,write,names));
      }
      if (part === 'archive') {
        const { backup } = await import('/ui/desk/backup.js'), { api } = await import('/ui/js/archive.js');
        const slot = h('div'); const [wrong, lines] = host.children;
        const [folder, holds, words, time, earlier, obsidian] = lines.children;
        backup(slot,{api});host.prepend(slot);host.append(wrong);
        earlier.before(h('div',{class:'options'},words,time));
        obsidian.replaceWith(line('Bring in',...['Books','Obsidian','Zotero'].map(s=>h('button',{class:'word'},s))));
        await new Promise(resolve => requestAnimationFrame(resolve));
        const last = host.querySelector('.back .set-name'); if(last)last.textContent = 'Last backup';
        folder.firstChild.textContent = 'Archive';
      }
      if (part === 'keys') {
        const nav = document.querySelector('.set-nav');nav.querySelector('.on').classList.remove('on');
        const about=nav.querySelector('[href$="/about"]'); about.classList.add('on');handLine(about,'about');
        const sheet = host.querySelector('.set-sheet'), sections = [...sheet.children];
        const studio = sections.find(s=>s.firstChild.textContent==='Studio');
        const places = h('div',{class:'places'},sections.filter(s=>s!==studio).map(s=>h('div',null,s.firstChild.textContent)));
        [...studio.querySelectorAll('dl > div')].slice(12).forEach(x=>x.remove());
        const head = h('div',{class:'finder'},'Studio',h('span',null,'Find a shortcut'));
        sheet.replaceChildren(places,head,studio,h('span',{class:'next'},'Next 12'));
        host.append(host.querySelector('.set-lines'));
      }
    },part);
    if (part === 'archive') await page.waitForSelector('.back:not([hidden])');
    if (part !== 'keys') await shot(lamp + '-new-' + part);
  }
}
