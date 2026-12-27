// Three studies of a library in use. Run with the ten classics.
import { planSyntheticArchive } from '../../scripts/seed-generator.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { prepare as novel } from './team-against.mjs';

export async function prepare(dir) {
  await novel(dir);
  const discoveries = JSON.parse(fs.readFileSync(new URL('../fixtures/discoveries-starter.json', import.meta.url)));
  fs.mkdirSync(path.join(dir, 'discoveries'), { recursive: true });
  for (const d of discoveries) fs.writeFileSync(path.join(dir, 'discoveries', d.id + '.json'), JSON.stringify(d));
}

export default async ({ page, shot, place }) => {
  const size = Number(place.split('?')[1]) || 12;
  const extra = planSyntheticArchive({ books: size - 11, chapters: 1, notes: 0, memories: 0, manuscripts: 0 }).bookPlans.map(x => x.meta);
  await page.waitForFunction(() => ALEXANDRIA.manuscripts.length && ALEXANDRIA.works.length >= 10);
  await page.evaluate(async extra => {
    const { A } = await import('/ui/js/archive.js'), { store } = await import('/ui/js/store.js');
    const w = A.works.find(b => b.id.includes('walden'));
    window.studyBooks = [...A.works.filter(w => !w.guide), ...A.manuscripts, ...extra];
    const more = new Map(extra.map(x => [x.id,x])), get = A.get;
    A.works.push(...extra); A.get = id => more.get(id) || get(id);
    const list = w.toc.filter(c => c.chars > 2000);
    store.set('libSort', 'title'); store.set('libSel', w.id);
    store.set('place.' + w.id, { book: .38, textId: list[5].textId });
    for (const [id, progress] of [['moby', .72], ['leaves', .22], ['frankenstein', 1], ['essays', .16]]) {
      const b = A.works.find(x => x.id.includes(id));
      if (b) store.set('place.' + b.id, { book: progress });
    }
    (await import('/ui/js/router.js')).redraw();
  }, extra);
  await page.waitForSelector('.lib-title:has-text("Walden")');
  await page.evaluate(async () => {
    const { handLine, handMark } = await import('/ui/js/whole.js');
    const { A } = await import('/ui/js/archive.js');
    const books = window.studyBooks.sort((a,b) => a.title.localeCompare(b.title));
    const w = books.find(b => b.id.includes('walden'));
    let page = document.querySelector('.page.library'); const hand = page.querySelector('.lib-hand'), lead = page.querySelector('.lib-lead');
    const size = books.length, first = Math.max(0, Math.min(size - 12, books.indexOf(w)-6));
    const visible = books.slice(first, first+12);
    const title = b => b.short || b.title;
    const style = document.createElement('style');
    style.textContent = `
      .study { font: var(--t-3)/1.4 var(--f-label); color:var(--ground-ink) }
      .study .lib-lead h1 { font-size:var(--t-4) }
      .study .lib-lead h1:after { content:'   ${size}'; white-space:pre; font:var(--t-2) var(--f-label); color:var(--ground-soft) }
      .study i { font-style:var(--title-style) }
      .page.study .journal.lib-hand { background:var(--leaf) var(--paper, none); color:var(--ink); display:grid; grid-template-columns: minmax(0,34fr) minmax(0,40fr) minmax(0,17fr) auto; gap:var(--s-5); align-items:center; border-top:1px solid var(--rule); box-shadow: 0 -6px 25px #0001; }
      .study .journal::before {display:none}
      .page.study[data-shelf=case] .journal h2 {font-size:var(--t-5)}
      .page.study[data-shelf=case] .journal .passage {font-size:var(--t-3);margin-top:0}
      .page.study[data-shelf=case] .journal .reply {max-height:100%;overflow:hidden}
      .page.study[data-shelf=case] .journal .lib-go {flex-direction:column;gap:var(--s-1)}
      .page.study[data-shelf=case] .journal .thread {display:none}
      .study .journal h2 {font:var(--title-style) var(--title-weight) var(--t-7)/1.05 var(--f-display);margin:0}
      .study small {font: var(--t-2)/1.4 var(--f-label); color:var(--ground-soft)}
      .study .journal small {color:var(--ink-soft)}
      .study .passage {font:var(--t-4)/1.32 var(--f-text);margin:var(--s-2) 0}
      .study .ink {font:var(--t-3)/1.38 var(--f-you); color:var(--ink-you)}
      .study .reply {border-left:1px solid var(--rule);padding-left:var(--s-4)}
      .study .ties {font:var(--title-style) var(--title-weight) var(--t-4)/1.4 var(--f-display)}
      .study .thread {display:block;width:100%;height:calc(21 * var(--u));color:var(--accent);position:relative;}
      .study .thread>svg {position:absolute;inset:0;width:100%;height:100%;overflow:visible}
      .study .thread i {position:absolute;top:50%}
      .study .thread i svg {overflow:visible}
      .study .shelf:not([data-mode=case]) [aria-selected=true] {box-shadow: 8px 12px 13px #0003}
      .study .lib-lead {margin-bottom:var(--s-3)}
      .study .find-book {margin-left:auto; width:18%;border-bottom:1px solid var(--rule);font:var(--t-3)/2 var(--f-text);color:var(--ground-soft)}
      .study .lib-do {margin-left:0}
      .study .ledger {margin:var(--s-4) var(--edge);display:grid;grid-template-columns:minmax(0,1fr);grid-template-rows:repeat(12,minmax(0,1fr));flex:1;min-height:0}
      .study .reg-row {border-top:1px solid var(--rule); display:grid; grid-template-columns:4% 33% 23% 22% auto; gap:1%;align-items:center;}
      .study .reg-row b {text-overflow:ellipsis; white-space:nowrap;overflow:hidden;font:var(--title-style) var(--title-weight) var(--t-5)/1.15 var(--f-display)}
      .study .reg-row .band {display:inline-block;height:1.1em;width:.38em;vertical-align:text-bottom;margin-right:var(--s-3)}
      .study .reg-row.on {color:var(--accent-ink)}
      .study .portrait {display:grid;grid-template-columns: minmax(0,27fr) minmax(0,36fr) minmax(0,37fr);align-items:center;gap:var(--s-6);margin:var(--s-6) var(--edge);flex:1}
      .study .catalogue {font:var(--title-style) var(--title-weight) var(--t-4)/1.25 var(--f-display)}
      .study .catalogue div {white-space:nowrap;text-overflow:ellipsis;overflow:hidden;padding:var(--s-2) 0;border-bottom:1px solid var(--rule)}
      .study .catalogue .on {color:var(--accent-ink);font-size:var(--t-5)}
      .study .volume {position:relative;background:var(--leaf);aspect-ratio:.68;box-shadow: 2px 1px 0 var(--ink), 6px 3px 0 var(--leaf), 9px 5px 0 var(--ink), 15px 14px 24px #0004;transform:rotate(-5deg);width:85%;justify-self:center}
      .study .volume img {height:100%;width:100%;object-fit:cover;display:block}
      .study .essay h2 {font:var(--title-style) var(--title-weight) var(--t-7)/1.2 var(--f-display);margin:0 0 var(--s-4)}
      .study .essay .reply {margin-block:var(--s-6)}
    `;
    document.head.append(style); page.classList.add('study'); document.documentElement.style.setProperty('--m-3','0s');
    page.querySelector('.lib-do').insertAdjacentHTML('beforebegin','<div class="find-book">Find a book</div>');
    const ribbon = '<span class="thread"></span>';
    const name = '<div><small>Henry David Thoreau · 1854</small><h2>Walden</h2>' + ribbon + '<small>38% read · 5 marks</small></div>';
    const words = '<div class="reply"><div class="passage">“The mass of men lead lives of quiet desperation.”</div><div class="ink">Quiet is the word that hurts.</div></div>';
    const ties = '<div class="ties"><small>With</small><br>Essays<br>Leaves of Grass</div>';
    const draw = (el, f = .38) => {
      handLine(el, 'Walden', { at: [.09,.12,.24,.26,.68], size:2.3 });
      const marker = document.createElement('i'); el.append(marker); marker.style.left = f * 100 + '%'; handMark(marker, 38);
    };
    const actions = hand.querySelector('.lib-go').outerHTML;
    hand.classList.add('journal'); hand.innerHTML = name + words + ties + actions; draw(hand.querySelector('.thread'));
    window.study = mode => {
      if (mode === 'ledger') {
        const main = document.getElementById('main'); page = page.cloneNode(false); page.append(lead.cloneNode(true)); main.replaceChildren(page);
        const ledger = document.createElement('div'); ledger.className = 'ledger'; page.append(ledger);
        visible.forEach((b,i) => {
          const entry = document.createElement('div'); entry.className = 'reg-row' + (b===w ? ' on' : '');
          entry.innerHTML = '<small>' + String(first+i+1).padStart(2,'0') + '</small><b><span class="band" style="background:' + (b.spineColor || 'var(--accent)') + '"></span>' + title(b) + '</b><small>' + (b.author || 'Your manuscript') + '</small>' + (b.progress ? ribbon : '<span></span>') + '<small>' + (b.progress ? Math.round(b.progress*100) + '% read' : '') + (b===w?' · 5 marks':'') + '</small>';
          ledger.append(entry); if (b.progress) draw(entry.querySelector('.thread'),b.progress);
        });
      } else {
        page.querySelector('.ledger').remove();
        const portrait = document.createElement('div'); portrait.className = 'portrait';page.append(portrait);
        portrait.innerHTML = '<div class="catalogue">' + visible.map(b => '<div class="' + (b===w?'on':'') + '">' + title(b) + '</div>').join('') + '</div><div class="volume"></div><div class="essay">' + name + words + ties + actions + '</div>';
        draw(portrait.querySelector('.thread'));
      }
    };
  });
  if (page.viewportSize().width === 1280) return;
  await page.evaluate(() => window.study('ledger')); if (await page.evaluate(() => document.documentElement.dataset.theme === 'legenda')) return;
  await page.evaluate(async () => {
    window.study('portrait');
    const { A, coverOf } = await import('/ui/js/archive.js'), { picture } = await import('/ui/js/dom.js');
    const w = A.works.find(w => w.id.includes('walden'));
    const v = document.querySelector('.volume');
    if (!v) throw Error('lost page'); if (w.cover) v.append(picture(coverOf(w), {}));
    else {
      v.style.cssText = 'background:#3a4b37;color:#ebd6a1;text-align:center;padding:8%;outline:4px double;outline-offset:-18px';
      v.innerHTML = '<div style="font:italic var(--t-6) var(--f-display)">Walden</div><br>Henry David Thoreau';
    }
  });
};
