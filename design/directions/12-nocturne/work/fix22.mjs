import fs from 'fs';
let f, s;
const rep = (a, b) => { if (!s.includes(a)) throw new Error(f + ': ' + a.slice(0, 80)); s = s.split(a).join(b); };
f = 'js/app.js'; s = fs.readFileSync(f, 'utf8');
rep(`    if (opts.fall && !reduced) target.el.animate([{ opacity: 0, transform: 'scale(.9)', filter: 'blur(5px)' }, { opacity: 1, transform: 'scale(1)', filter: 'blur(0)' }], { duration: 480, easing: 'cubic-bezier(.2,.7,.3,1)' });`,
`    if (opts.fall && !reduced) { const an = target.el.animate([{ opacity: 0, transform: 'scale(.9)', filter: 'blur(5px)' }, { opacity: 1, transform: 'scale(1)', filter: 'blur(0)' }], { duration: 480, easing: 'cubic-bezier(.2,.7,.3,1)' }); anims = [an];
      an.finished.catch(() => { }).then(() => { anims = []; target.resize && target.resize(); bus.emit('relayout'); }); }`);
rep(`  const ghost = h('div', { class: 'flip-ghost', style: { left: from.x + 'px', top: from.y + 'px', width: from.w + 'px', height: from.h + 'px', background: f.col } });`,
`  const ghost = h('div', { class: 'flip-ghost', style: { left: from.x + 'px', top: from.y + 'px', width: from.w + 'px', height: from.h + 'px', '--c': f.col } });`);
rep(`    { left: from.x + 'px', top: from.y + 'px', width: from.w + 'px', height: from.h + 'px', opacity: 1, borderRadius: '1px' },
    { left: to.left - 20 + 'px', top: Math.max(0, to.top - 30) + 'px', width: to.width + 40 + 'px', height: toH + 'px', opacity: .55, offset: .6 },
    { left: to.left - 20 + 'px', top: Math.max(0, to.top - 30) + 'px', width: to.width + 40 + 'px', height: toH + 'px', opacity: 0 }]`,
`    { left: from.x + 'px', top: from.y + 'px', width: from.w + 'px', height: from.h + 'px', opacity: 1, filter: 'blur(0px)' },
    { left: to.left - 20 + 'px', top: Math.max(0, to.top - 30) + 'px', width: to.width + 40 + 'px', height: toH + 'px', opacity: .5, filter: 'blur(10px)', offset: .62 },
    { left: to.left - 20 + 'px', top: Math.max(0, to.top - 30) + 'px', width: to.width + 40 + 'px', height: toH + 'px', opacity: 0, filter: 'blur(18px)' }]`);
rep(`  ghost.remove(); a0.cancel(); prev.el.classList.remove('on'); anims = [];`, `  ghost.remove(); a0.cancel(); prev.el.classList.remove('on'); anims = []; target.resize && target.resize(); bus.emit('relayout');`);
fs.writeFileSync(f, s);
f = 'css/base.css'; s = fs.readFileSync(f, 'utf8');
rep(`.flip-ghost { position: fixed; z-index: 40; pointer-events: none; box-shadow: 0 0 60px rgba(233,169,91,.25); }`,
`.flip-ghost { position: fixed; z-index: 40; pointer-events: none; mix-blend-mode: screen; border-radius: 2px;
  background: linear-gradient(90deg, transparent, var(--c) 30%, var(--c) 70%, transparent), radial-gradient(closest-side, rgba(233,169,91,.35), transparent); }
body.day .flip-ghost { mix-blend-mode: multiply; }`);
fs.writeFileSync(f, s);
