const fs=require('fs');const f='DESIGN.md';let s=fs.readFileSync(f,'utf8');
const R=(a,b)=>{if(!s.includes(a))throw new Error('missing '+a.slice(0,50));s=s.split(a).join(b)};
R("the ground is warm umber turning to blue-black only away from the lamp.","the ground is an indigo dye, raked warm where the lamp falls.");
R("*Took:* the ground is a colour (lamp-black / far-night), not #000.","*Took:* the ground is a colour (indigo, as the Blue Qur'an's vellum is dyed), not #000.");
const a=s.indexOf('## 16. Unresolved, honestly'),b=s.indexOf('## 17. How to drive');
s=s.slice(0,a)+`## 16. Unresolved, honestly

- **Wells still read as slabs around big blocks.** Wells are built line by line, but a long paragraph or the agent-memory inspector still makes a dark shape with a soft scalloped edge. From across the room it reads as light with dark text-shapes in it, which is the intent; up close, around dense tables, it can still look like a dark card.
- **Codex's slit is thin.** Its three blades are recognisable as a slit at window scale but are far less present than Claude's moonlight. A wider, more architectural slit would cost legibility at the answer's edges.
- **Day is less developed than night.** It has its own light (window pane, burning point as a hot spot, rays by day, dust in the pane) and its own inks, but it was looked at less and its studio is the plainest frame.
- **Agent memory tags are dense.** Every trail carries its confidence and id at the right edge; with nine hypotheses the labels crowd near the half line.
- **The studio is darker than the reader.** The flame sits beside the paragraph being written; with no caret it rests low in the left margin, and the right of the studio is mostly indigo.
- **Graph rays cross the HUD.** Long rays run under the key and the honesty rule; the HUD has a dark mask but rays still pass behind its text at reduced strength.
- **Agents' answers are composed, not generated.** A summons replays a corpus summons when the agent, passage and quote match. Codex's counts are computed from the corpus. There is no live model.
- Nothing has been checked below 1280 px.

`+s.slice(b);
fs.writeFileSync(f,s);console.log('ok')
