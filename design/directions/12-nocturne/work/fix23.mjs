import fs from 'fs';
// type and contrast sweep: nothing meant to be read under 13 px or under 4.5:1 against the worst well
for (const f of ['css/base.css', 'css/reader.css', 'css/surfaces.css']) {
  let s = fs.readFileSync(f, 'utf8');
  s = s.replace(/font-size: *(?:1[0-2](?:\.\d+)?|\d(?:\.\d+)?)px/g, 'font-size: 13px');
  s = s.replace(/font: (?:1[0-2](?:\.\d+)?|\d(?:\.\d+)?)px/g, 'font: 13px');
  s = s.split('color: var(--occult);').join('color: var(--occult-t);');
  if (f === 'css/base.css') {
    const rep = (a, b) => { if (!s.includes(a)) throw new Error(f + a); s = s.split(a).join(b); };
    rep(`  --dim: #8E8676;\n  --faint: #736C5F;`, `  --dim: #A39B8A;\n  --faint: #9C9483;`);
    rep(`  --latent: #6E6A62;\n  --occult: #B4472F;`, `  --latent: #9A958C;\n  --occult: #B4472F;\n  --occult-t: #E0805F;   /* the occultation as text: the mark stays #B4472F */`);
    rep(`  --dim: #6B6455;\n  --faint: #787060;`, `  --dim: #5A5446;\n  --faint: #5E5749;`);
    rep(`  --flame: #A2551C;`, `  --flame: #8A4614;`);
    rep(`  --latent: #9E9684;\n  --occult: #9C3A24;`, `  --latent: #605A4E;\n  --occult: #9C3A24;\n  --occult-t: #8E3220;`);
  }
  fs.writeFileSync(f, s);
}
for (const f of ['js/discovery.js', 'js/reader.js', 'js/agents.js', 'js/studio.js', 'js/summon.js', 'js/memory.js']) {
  let s = fs.readFileSync(f, 'utf8');
  s = s.split('color:var(--occult)').join('color:var(--occult-t)');
  if (f === 'js/memory.js') s = s.split(`ctx.font = '11px Literata'; ctx.fillStyle = day ? 'rgba(60,52,40,.65)' : 'rgba(142,134,118,.75)';`).join(`ctx.font = '13px Literata'; ctx.fillStyle = day ? 'rgba(70,62,50,.95)' : 'rgba(170,162,146,.95)';`);
  fs.writeFileSync(f, s);
}
