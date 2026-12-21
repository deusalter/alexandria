const fs=require('fs');const f='DESIGN.md';let s=fs.readFileSync(f,'utf8');
const R=(a,b)=>{if(!s.includes(a))throw new Error('missing '+a.slice(0,60));s=s.split(a).join(b)};
R("Directly behind words the light is held off: the text sits in a burnished well (lamp-black `#15120E` under the lamp, never brighter than `#272727`).","Directly behind words the light is held off by something: each block of text lies in the shadow of an object standing between the light and the plate (lamp-black `#15120E` under the lamp, never brighter than `#272727`).");
R("| `#15120E` | lamp-black — the burnished well under a measure, where the lamp falls |","| `#15120E` | lamp-black — a cast shadow under the lamp, where a block of words lies |");
R("| `#272727` | the ceiling of any well: no light behind words is brighter (luminance 0.020) |","| `#272727` | the ceiling of any shadow: no light behind words is brighter (luminance 0.020) |");
R("- **Wells still read as slabs around big blocks.** Wells are built line by line, but a long paragraph or the agent-memory inspector still makes a dark shape with a soft scalloped edge. From across the room it reads as light with dark text-shapes in it, which is the intent; up close, around dense tables, it can still look like a dark card.\n",
"- **Shadows are rectangles.** Every caster is a simple shape (frisket, leaf, shutter), so a page with many separate blocks, such as agent memory, reads as several overlapping cards in shadow. They have a cause and a direction now, but no object is ever shown, only its shadow.\n- **The far graph's lamp blows out the field it is held to.** With the lamp on Whiteness at far zoom, its book records and her flames add up to near white; the agents' moons and slits are clearest in the fields the lamp is not on.\n- **Spine titles on mid-grey spines** (Moby-Dick) are better but still only about 3:1: neither dark nor pale ink stands far from a grey of that value.\n");
R("See §16: wells around big blocks still read as slabs up close;","See §16: the shadows are plain rectangles; the far graph's lamp blows out the field it is held to;");
// add the last pass section
s += `
### The last pass: shadows with a cause, and a far graph made of light

**Cast shadows** (\`js/app.js\`, "the cast shadows"). The dark behind words used to hug each line, like a censor's smudge with no cause. Now every block of text lies in the shadow of something standing between its light and the plate. Words that stand close in a column or a row share one object, so there is one silhouette per block, never one per line. Each silhouette is drawn seven times, sliding away from its light and blurring as it goes. The edge is sharp where the object meets the plate and softens with distance, and the whole shadow moves when the light moves: move the lamp along the shelf and the shadows under the shelf swing.
| Light | Object | Shadow |
|---|---|---|
| Lamp, her flame, a burning point | a ruled frisket (the printer's mask) | firm: falls about 54 px, penumbra 3 → 33 px |
| Claude's moon | a pressed leaf, rounded | soft and long: 120 px, penumbra 10 → 100 px |
| Codex's slit | a shutter, square-cornered | hard and short: 22 px, penumbra 1 → 5 px |
| Antigravity's phosphor | almost nothing | a near-contact shadow, 6 px |

Inside the silhouette the plate is held to the same ceiling as before (\`#272727\`, Y 0.020), so the contrast table in §15 is unchanged; \`work/contrast.mjs\` was re-run and every row passes.

**The far graph** (\`js/graph.js\`).
- **Width.** The fields now spread across the whole width to the right of the key. Each field keeps its own shape; only the field centres are spread, by up to 2.4 times horizontally depending on the window.
- **Light.** Far off, each record is seen by the light it gives, so each field's light is made of its own records:
  - her things are small warm flames;
  - Claude's are moon discs with a corona;
  - Codex's are hard horizontal slit-bars with a red and blue spectral edge;
  - Antigravity's are clusters of green grains;
  - the book's own things give no light and are lit only by the lamp.
- **What the light means.** A field's size is its count. Its colour and texture tell you whose it is: Datum and The blank on the map burn warm, and Existence doubtful and Salt carry visible moons and slits. Under each name, a line says how many records are hers and how many are the agents'.
- **Bundles.** At far zoom they fall to about a fifth of their strength. They strengthen as you come closer, and a field under the lamp (hovered, or holding the selected thing) shows all of its own bundles at full strength.
- **Honesty.** Every light is a real record's, so the honesty rule stands unchanged.
- **Shots.** \`shots/08-graph-far.png\` is the first graph shot in \`meta.json\`.

**Small fixes.**
- The night-chart's label now sits under the chart instead of beside its dot, so it never overprints another point.
- The dates in agent memory's history are on one line (a 158 px column, no wrapping).
- Spine titles choose dark or pale ink from the spine as it is actually lit, measured at the middle of the spine, so the choice changes where the two inks' contrasts cross (luminance 0.176). Titles also reach full strength sooner as the lamp approaches.
`;
fs.writeFileSync(f,s);console.log('ok')
