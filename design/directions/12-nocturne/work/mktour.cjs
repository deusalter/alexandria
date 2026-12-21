const fs = require('fs');
const P = 'design/directions/12-nocturne';
const S = n => ({ shot: `${P}/shots/${n}.png` });
const G = (h, w = 2500) => ({ goto: `${P}/index.html${h}`, waitAfter: w });
const txt = fs.readFileSync('work/tour-reader-part.txt', 'utf8').trim().replace(/\]\s*$/, '').trim().replace(/,\s*$/, '');
const all = JSON.parse('[' + txt + ']');
const end = all.findIndex(s => s.shot && s.shot.includes('02f-reader')) + 1;
const readerPart = all.slice(0, end);
const steps = [
  G('#library'), { move: [800, 300] }, { wait: 800 }, S('01-library'),
  { clickAt: [545, 420] }, { wait: 260 }, S('01c-library-spine-opens'), { wait: 1400 },
  G('#library'), { key: 'ArrowRight' }, { key: 'ArrowRight' }, { key: 'ArrowRight' }, { move: [1000, 320] }, { wait: 900 }, S('01b-library-sorted-lamp'),
  ...readerPart,
  G('#summon'), S('04-summon-claude-answered'), { wait: 6000 },
  { eval: "(()=>{const f=document.querySelector('.answer.open .ans-voice:last-child');f&&f.scrollIntoView({block:'center'});return !!f})()" }, { wait: 900 }, S('04b-summon-codex-turn'),
  G('#studio'), S('03-studio'),
  { eval: "(()=>{const ps=[...document.querySelectorAll('.st-col p')];const p=ps.find(x=>x.textContent.startsWith('It made things worse'));p.scrollIntoView({block:'center'});p.closest('.st-col').focus();const r=document.createRange();r.selectNodeContents(p);r.collapse(false);const s=getSelection();s.removeAllRanges();s.addRange(r);return 'ok'})()" },
  { type: ' @claude is this paragraph earning its place or am I explaining', delay: 40 }, { wait: 300 }, S('03b-studio-typing-mention'),
  { key: 'Enter' }, { wait: 9500 }, S('03c-studio-claude-answers'), { key: 'k' }, { wait: 2000 }, S('03d-studio-kept-gloss'),
  G('#human-memory'), S('05-human-memory'), { key: 'ArrowRight' }, { key: 'ArrowRight' }, { key: 'ArrowRight' }, { wait: 1200 }, S('05b-human-memory-stepped'),
  G('#agent-memory'), S('06-agent-memory-claude'), { key: 'x' }, { wait: 1200 }, S('06b-agent-memory-codex'), { key: 'a' }, { wait: 1200 }, S('06c-agent-memory-antigravity'),
  G('#discovery'), S('07-discovery'), { key: 'ArrowLeft' }, { wait: 1400 }, S('07b-discovery-previous'), { key: 'o' }, { wait: 1600 }, S('07c-discovery-contested'),
  { eval: "(()=>{LUC.go('discovery',{id:'d-30'});return 'd-30'})()" }, { wait: 1800 }, S('07d-discovery-new'),
  G('?zoom=far#graph', 3000), { move: [900, 520] }, { wait: 800 }, S('08-graph-far'),
  G('#reader'), { eval: "(()=>{const p=document.querySelector('[data-block=\"t-moby-dick-42:26\"]');p.scrollIntoView({block:'start'});return 'ok'})()" }, { wait: 600 },
  { key: '8' }, { wait: 650 }, S('08b-graph-arrives-on-what-was-read'), { wait: 2200 }, S('08c-graph-pulled-back'),
  { eval: 'LUC_graph.hub()' }, { wait: 1800 }, S('08e-graph-hub-forty-rays'),
  { eval: 'LUC_graph.grown()' }, { wait: 1400 }, { key: 'Enter' }, { wait: 600 }, S('08f-graph-grown-answers'),
  { eval: "LUC_graph.pick('t-moby-dick-42:26')" }, { wait: 1500 }, { key: 'Enter' }, { wait: 260 }, S('08g-graph-falling-into-page'), { wait: 1600 }, S('08h-graph-fallen-into-reader'),
  G('?n=10000&ambient=1&hud=0#graph', 14000), S('08d-graph-ambient-10000'), { fps: 2000 },
  G('#reader'), { key: 'n' }, { move: [330, 470] }, { wait: 1200 }, S('09-overview-whole-night'), { key: 'Escape' }, { wait: 400 },
  { key: 'd' }, { wait: 1600 }, S('10-day-reader'),
  { key: '3' }, { wait: 2200 }, S('10b-day-studio'),
  { key: 'Alt+5' }, { wait: 2200 }, S('10c-day-human-memory'),
  { key: '7' }, { wait: 2400 }, S('10e-day-discovery'),
  { key: '8' }, { wait: 2500 }, S('10d-day-graph'),
  { key: 'd' }, { wait: 1200 }
];
fs.writeFileSync('shots/tour.json', '[\n' + steps.map(s => ' ' + JSON.stringify(s)).join(',\n') + '\n]\n');
console.log(steps.length, 'steps', steps.filter(s => s.shot).length, 'shots');
