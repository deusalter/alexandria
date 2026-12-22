// The words of a note that the archive does not have yet. They are kept on this computer from the first letter until
// the archive has them, so that closing the window, or a save that fails, loses nothing.
const KEY = 'alexandria.unsaved-notes', QUIET = 8000, ARRIVES = 2500, held = (id) => KEY + ' ' + id;
const sending = new Set();   // saves on their way, also those of a book you have just left
const known = new Set();     // what this page itself has kept: it knows whether it was sent
const me = Math.random().toString(36).slice(2);   // this window, until it is closed or loaded again
let locked = false, last = Promise.resolve();
// It holds a lock with its name for as long as it is there.
function lock() { if (locked) return; locked = true; navigator.locks?.request(held(me), () => new Promise(() => {})).catch(() => {}); }
// Tells whether the window that kept some words is gone. Without locks: when it has been still for a while.
async function gone() { try { const open = new Set((await navigator.locks.query()).held.map((l) => l.name)); return (w) => !open.has(held(w.from)); } catch { return (w) => Math.abs(Date.now() - w.at) >= QUIET; /* the clock may have been set back */ } }

export function makeKeep(ctx) {
  const { local } = ctx;
  const read = () => { try { return JSON.parse(local.getItem(KEY)) || {}; } catch { return {}; } };
  const write = (all) => { try { if (Object.keys(all).length) local.setItem(KEY, JSON.stringify(all)); else local.removeItem(KEY); } catch { /* no room: the page still has the words */ } ctx.unsaved?.(); };
  lock(); const mine = (id) => me + ' ' + id, wait = (ms) => new Promise((r) => setTimeout(r, ms));

  function put(id, words) { if (!local) return; const all = read(); known.add(mine(id)); all[mine(id)] = { ...words, id, from: me, at: Date.now() }; write(all); }
  function drop(id) { if (!local) return; const all = read(); if (mine(id) in all) { delete all[mine(id)]; write(all); } }
  function during(job) { sending.add(job); job.finally(() => sending.delete(job)).catch(() => {}); return job; }

  // Puts into the archive what was left behind here, or in a window that is no longer open. Gives the notes back, and
  // how many the archive would not take. One after the other: a book opened meanwhile must not send the same words again.
  function recover() { const left = local ? Object.entries(read()) : []; return left.length ? last = last.catch(() => {}).then(() => bring(left)) : Promise.resolve({ done: [], refused: 0 }); }
  async function bring(left) {
    const done = []; let refused = 0; await Promise.allSettled([...sending]); let there = ctx.A.annotations;
    // A page that was closed may have sent its last words without hearing back. Look again before sending them twice.
    const late = left.filter(([k]) => !known.has(k)); if (late.length) { await wait(Math.min(ARRIVES, Math.max(0, ...late.map(([, w]) => w.at + ARRIVES - Date.now())))); try { there = (await ctx.api('GET', '/api/corpus.json')).annotations || there; } catch { return { done, refused }; } }
    const away = await gone(); left = left.filter(([, w]) => w.from === me || away(w));
    for (const [key, w] of left) {
      const same = (list) => list.find((a) => a.id === w.id) || list.find((a) => a.textId === w.textId && a.target === w.block && a.start === w.start && a.end === w.end && w.note.startsWith(a.note || ''));
      if (read()[key]?.at !== w.at) { const a = same(ctx.A.annotations); if (a) done.push(a); continue; }   // it arrived while we waited
      const was = same(there);
      try {
        let a = was;
        if (!was) a = (await ctx.api('POST', '/api/annotations', { textId: w.textId, block: w.block, start: w.start, end: w.end, quote: w.quote, note: w.note, kind: 'note', key })).annotation;
        if (a.note !== w.note) { await ctx.api('PATCH', '/api/annotations/' + encodeURIComponent(a.id), { note: w.note, kind: 'note' }); a = { ...a, note: w.note, kind: 'note' }; }
        ctx.remember?.(ctx.A.annotations.some((x) => x.id === a.id) ? 'change' : 'add', a); done.push(a);
        const all = read(); if (all[key]?.at === w.at) { delete all[key]; write(all); }
      } catch { refused++; /* still kept; tried again when a book is opened */ }
    }
    return { done, refused };
  }
  return { put, drop, during, recover, name: mine };
}
