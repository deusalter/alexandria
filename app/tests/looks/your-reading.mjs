// Three studies with the real Reader underneath. The days, times and paces here are invented.
import fs from 'node:fs';
const novel = fs.readFileSync(new URL('../fixtures/salt-assize/README.md', import.meta.url), 'utf8').split('\n')[0].slice(2).trim();

export default async function ({ page, shot, theme, light, size }) {
  const small = size.startsWith('1280'), kinds = small ? ['garden'] : ['garden', 'orbit', 'index'];
  await page.waitForSelector('.read-n');
  for (const kind of kinds) {
    await page.evaluate(kind => {
      document.querySelector('.reading-host').classList.remove('away');
      const place = document.querySelector('.read-place');
      place.innerHTML = ({
        garden: '<span class="read-n">1 of 9</span><button style="font:italic 1em var(--f-text);color:var(--accent)">· &nbsp; 6 min left in this canto</button>',
        orbit: '<button style="font:1em var(--f-text)">Inferno, I &nbsp; 1 of 9 &nbsp; <i style="color:var(--accent)">8 h 12 min left in the book</i></button>',
        index: '<button style="font:1em var(--f-text)"><i>Inferno, I</i> &nbsp; 1 of 9 &nbsp; / &nbsp; 6 min left</button>',
      })[kind];
    }, kind);
    await shot(kind + '-foot');
  }
  for (const kind of kinds) for (const week of [true, false]) {
    await page.evaluate(async ({ kind, week, novel, pencil }) => {
      document.getElementById('proofs')?.remove();
      const box = document.createElement('section'), head = document.querySelector('#head').getBoundingClientRect();
      box.id = 'proofs';
      box.style.cssText = 'position:fixed;inset:' + head.bottom + 'px 0 0;z-index:200;background:var(--ground);color:var(--ink);padding:0 5.4vw';
      document.body.append(box);
      const year = week ? '20 – 26 December' : '2026', streak = week ? 4 : 18;
      const books = ['Phaedrus', 'Essays', 'The Divine Comedy', 'Heart of Darkness', 'Religio Medici', 'On the Origin of Species', 'Leaves of Grass', 'Frankenstein', 'Moby-Dick', novel, 'Walden'];
      const style = `<style>
        #proofs {font:1.26vw/1.36 var(--f-text);display:flex;flex-direction:column}
        #proofs * {box-sizing:border-box}
        #proofs header,#proofs footer,#proofs .row {display:flex;align-items:baseline;justify-content:space-between}
        #proofs header {padding-top:3.7vh;align-items:center}
        #proofs .title {font:italic 4.4vw/1.1 var(--f-display);letter-spacing:-.033em}
        #proofs .quiet {color:var(--ink-soft);font:1.14vw var(--f-you)}
        #proofs .nav {display:flex;align-items:center;gap:2vw;font:1.2vw var(--f-you)}
        #proofs .on {color:var(--accent);border-bottom:1px solid;padding:0 0 .23em}
        #proofs em {font:normal 3.5vw/1.2 var(--f-display);color:var(--accent)}
        #proofs .stat {font:1.55vw/1.6 var(--f-text);margin:3vh 0 0}
        #proofs .date {font:italic 2.35vw var(--f-display)}
        #proofs .art {flex:1;min-height:0;position:relative}
        #proofs svg {position:absolute;inset:0;width:100%;height:100%;overflow:visible}
        #proofs svg text {font:22px var(--f-you);fill:var(--ink-soft)}
        #proofs footer {border-top:1px solid var(--rule);padding:2.7vh 0 4.8vh;gap:2.6vw}
        #proofs footer>div {flex:1}
        #proofs footer>div:first-child {flex:1.1}
        #proofs .line {font:1.5vw var(--f-display);margin-bottom:.5vh}
        #proofs .book {font:italic 1.75vw var(--f-display)}
        #proofs .orbit {flex:1;display:flex;align-items:center;gap:4vw;margin:1vh 0 4vh}
        #proofs .orbit .art {height:100%;flex:1.22}
        #proofs .orbit aside {flex:1}
        #proofs .orbit .date {font-size:3.5vw}
        #proofs .orbit .line {border-top:1px solid var(--rule);margin-top:3vh;padding-top:2.6vh}
        #proofs .orbit .stat {font-size:1.65vw}
        #proofs .orbit .quiet {font-size:1.3vw}
      </style>`;
      const top = `<header><div class="title">Your reading</div><div class="nav"><span class="on">${year}</span><span>Pace</span><span>Books</span><span>Reading days</span></div></header>`;
      const stats = `<div class="row stat"><span><em>${streak}</em> days in a row &nbsp; <span class="quiet">Longest &nbsp; ${week ? 4 : 32}</span></span>
        <span><em>42</em> min today &nbsp; · &nbsp; 3 h 16 min this week${week ? '' : ' &nbsp; · &nbsp; 144 h this year'}</span>
        <span><em>216</em> words a minute</span></div>`;
      const detail = `<div><div class="date">26 December</div><div class="quiet">Saturday &nbsp; · &nbsp; 42 minutes</div></div>
        <div><div class="book">${novel}</div><div class="quiet">7.14 pm &nbsp; · &nbsp; Brine to The Causeway &nbsp; · &nbsp; 16 min</div></div>
        <div><div class="book">Walden</div><div class="quiet">9.32 pm &nbsp; · &nbsp; The Ponds &nbsp; · &nbsp; 26 min</div></div>
        <div><div class="line">52 pages an hour</div><div class="quiet">250 words to a page</div></div>`;
      const art = '<div class="art"><svg></svg></div>';
      box.innerHTML = style + top + (kind === 'orbit' ? `<div class="orbit">${art}<aside>
        <div class="date">Saturday, 26 December</div>
        <div class="stat"><em>42</em> minutes today, <em>${streak}</em> days in a row.</div>
        <div class="quiet">3 h 16 min this week${week ? '' : ' &nbsp; · &nbsp; 144 h this year'}</div>
        <div class="line">7.14 pm &nbsp; &nbsp; <i>${novel}</i></div><div class="quiet">Brine to The Causeway &nbsp; · &nbsp; 16 min</div>
        <div class="line">9.32 pm &nbsp; &nbsp; <i>Walden</i></div><div class="quiet">The Ponds &nbsp; · &nbsp; 26 min</div>
        <div class="line">216 words a minute &nbsp; · &nbsp; 52 pages an hour</div></aside></div>` :
        stats + art + '<footer>' + detail + '</footer>');
      const svg = box.querySelector('svg'), orbit = kind === 'orbit', index = kind === 'index';
      svg.setAttribute('viewBox', orbit ? '-450 -450 900 900' : '0 0 1700 520');
      const { leaf } = pencil ? {} : await import('/ui/themes/mordant/leaf.js');
      const { piece, painted } = pencil ? {} : await import('/ui/themes/mordant/vine.js');
      const paint = pencil ? null : { ink:'#492b1e', cells:painted(1, false), z:1 };
      const add = (tag, attrs, parent = svg) => {
        const el = document.createElementNS(svg.namespaceURI, tag);
        for (const [k,v] of Object.entries(attrs)) el.setAttribute(k, v);
        parent.append(el); return el;
      };
      const line = (d, stroke = 'var(--ink-soft)', width = 1.15, parent, opacity = 1) => add('path', { d, fill:'none', stroke, 'stroke-width':width, opacity, 'stroke-linecap':'round' }, parent);
      const label = (x,y,s,anchor='middle',css='') => { const t=add('text',{x,y,'text-anchor':anchor,style:css}); t.textContent=s; };
      const rnd = i => (Math.sin(i*17.352 + 143.67)*4317.263 % 1 + 1) % 1;
      const mark = (x,y,a,l,i,pig,chosen=false) => {
        const g = add('g',{transform:`translate(${x} ${y}) rotate(${a})`});
        if (pencil) {
          const color = ['var(--lg-cerulean)','var(--lg-pink)','var(--lg-leaf)','var(--lg-yolk)','var(--accent)'][pig];
          for(let j=0;j<(l>100 ? 21 : 7);j++) {
            const b = (rnd(i+j)-.5)*l*.16, m = rnd(i*37+j)*l*.17;
            line(`M${m} ${b} q ${l*.38} ${b*.65-5} ${l-m-rnd(i+j+20)*l*.1} ${-b*.7+3}`,color,1+rnd(j)*2,g,.35+rnd(i+j)*.5);
          }
          line(`M-1 1 Q${l*.65} -3 ${l+5} 3`,chosen ? 'var(--ink)' : 'var(--accent)',1.3,g);
        } else {
          const el=leaf(i+13,{dye:['slate','rose','green','ochre','russet'][pig],much:.86,night:false});
          el.setAttribute('transform','scale('+l/84+')'); g.append(el);
        }
        if(chosen) {
          const q=add('g',{transform:`translate(${l+14} 0)`},g);
          if(pencil) line('M-8 1L9 -2M-2 -10L2 8M-6 7L7 -6','var(--lg-yolk)',2,q);
          else q.append(piece('open',1,0,0,8,1.05,paint));
        }
      };
      const months='Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' '), days = week ? 7 : 360;
      const minutes=i=> i===days-1 ? 42 : (week ? [28,37,0,17,52,20][i] : (i===341 || (i<341 && (i%19===1 || rnd(i)<.26)) ? 0 : 8+Math.round(rnd(i+40)*51)));
      if (orbit) {
        const pos = (t,r) => [Math.sin(t*2*Math.PI)*r,-Math.cos(t*2*Math.PI)*r];
        for (let i=0;i<days;i++) {
          const a=i/(week?7:365), [x,y]=pos(a,week?178:249), m=minutes(i);
          if(m) mark(x,y,a*360-90+(week?14:12*rnd(i)),(week?58:16)+m*(week?2.4:2.2),i,i%5,i===days-1);
          else line('M'+pos(a,240)+'L'+pos(a,252),'var(--rule)');
        }
        (week ? ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'] : months).forEach((s,i,all)=>label(...pos(i/all.length,410),s));
        label(0,8,String(week?6:Array.from({length:days},(_,i)=>minutes(i)).filter(Boolean).length),'middle','font:italic 115px var(--f-display);fill:var(--ink)');
        label(0,60,week?'days this week':'days this year','middle','font:30px var(--f-text)');
      } else if(index) {
        const titles = week ? books.slice(-3) : books, h=438/titles.length;
        (week ? ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'] : months).forEach((s,i,all)=>label(357+(i+.5)*1320/all.length,36,s));
        titles.forEach((s,j)=>{
          const y=60+(j+.5)*h;
          label(0,y+7,s,'start','font:italic 25px var(--f-display);fill:var(--ink)');
          line('M350 '+y+'h1330','var(--rule)');
          for(let i=0;i<days;i++) if(minutes(i) && (i===days-1 ? j>=titles.length-2 : (week ? i%3 : Math.floor(i/36 + rnd(i)*1.7))===j))
            mark(357+(i+.45)*1320/days,y,week?-42:-62,minutes(i)*(week?1.65:.35)+(week?18:7),i,j%5,i===days-1 && j===titles.length-1);
        });
      } else if(week) {
        const stem='M20 278 C390 165 540 398 875 270 S1360 229 1680 271';
        const p=line(stem,'var(--ink)',2.4);
        for(let i=0;i<7;i++){
          const {x,y}=p.getPointAtLength(p.getTotalLength()*(.06+i*.14)), m=minutes(i);
          if(m)mark(x,y,i%2?44:-51,84+1.82*m,i,[3,2,0,4,1,2,4][i],i===6);
          label(x,484,['Sun 20','Mon 21','Tue 22','Wed 23','Thu 24','Fri 25','Sat 26'][i]);
          if(m)label(x,y+(i%2?-24:40),m+' min');
        }
      } else {
        let i=0;
        months.forEach((s,j)=>{
          const x=70+j*141.5, n=j===11?26:new Date(2026,j+1,0).getDate(), b=16*Math.sin(j*9);
          label(x,485,s,'middle',j===11?'fill:var(--accent)':'');
          const p=line(`M${x} 450 c${b*3} -126 ${-b*3} -233 ${b} ${-n*11.8-19}`,pencil?'var(--accent)':'#604334',1.6);
          for(let d=0;d<n;d++,i++) {
            const pt = p.getPointAtLength(13+11.8*d), m=minutes(i);
            if(m)mark(pt.x,pt.y,(d%2? -151:-29)+12*(rnd(i)-.5),17+.76*m,i,Math.floor(rnd(i+19)*5),i===359);
            else add('circle',{cx:pt.x,cy:pt.y,r:2.6,stroke:'var(--ink-soft)',fill:'var(--ground)'});
          }
        });
      }
      await document.fonts.ready;
    }, { kind, week, novel, pencil: theme === 'legenda' });
    if (week || kind !== kinds.at(-1)) await shot(kind + (week ? '-week' : '-year'));
  }
}
