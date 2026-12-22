// The words of a note that the archive does not have yet. They are kept on this computer from the first letter until
// the archive has them, so that closing the window, or a save that fails, loses nothing.
const KEY = 'alexandria.unsaved-notes', QUIET = 8000;
const sending = new Set();   // saves on their way, also those of a book you have just left

export function makeKeep(ctx) {
  const { local, session } = ctx;
  const read = () => { try { return JSON.parse(local.getItem(KEY)) || {}; } catch { return {}; } };
  const write = (all) => { try { if (Object.keys(all).length) local.setItem(KEY, JSON.stringify(all)); else local.removeItem(KEY); } catch { /* no room: the page still has the words */ } };
  let me = 'w'; try { me = session.getItem(KEY) || Math.random().toString(36).slice(2); session.setItem(KEY, me); } catch { /* no storage */ }
  const name = (id) => me + ' ' + id;

  function put(id, words) { if (!local) return; const all = read(); all[name(id)] = { ...words, id, from: me, at: Date.now() }; write(all); }
  function drop(id) { if (!local) return; const all = read(); if (name(id) in all) { delete all[name(id)]; write(all); } }
  function during(job) { sending.add(job); job.finally(() => sending.delete(job)).catch(() => {}); return job; }

  // Puts into the archive what was left behind here, or in a window that is no longer open.
  async function recover() {
    if (!local || !Object.keys(read()).length) return 0;
    await Promise.allSettled([...sending]); let n = 0;
    for (const [key, w] of Object.entries(read())) {
      if (w.from !== me && Date.now() - w.at < QUIET) continue;
      const on = ctx.A.annotations.filter((a) => a.textId === w.textId), was = on.find((a) => a.id === w.id) || on.find((a) => a.target === w.block && a.start === w.start && a.end === w.end && w.note.startsWith(a.note || ''));
      try {
        if (was) { if (was.note !== w.note) { await ctx.api('PATCH', '/api/annotations/' + encodeURIComponent(was.id), { note: w.note, kind: 'note' }); ctx.remember?.('change', { id: was.id, note: w.note, kind: 'note' }); } }
        else { const { id, from, at, ...body } = w, { annotation } = await ctx.api('POST', '/api/annotations', { ...body, kind: 'note' }); ctx.remember?.('add', annotation); }
        const all = read(); if (all[key]?.at === w.at) { delete all[key]; write(all); } n++;
      } catch { /* still kept; tried again when a book is opened */ }
    }
    return n;
  }
  return { put, drop, during, recover };
}
