// The words of a note that the archive does not have yet. They are kept on this computer from the first letter until
// the archive has them, so that closing the window, or a save that fails, loses nothing.
const KEY = 'alexandria.unsaved-notes', QUIET = 8000, ARRIVES = 2500;
const sending = new Set();   // saves on their way, also those of a book you have just left
const known = new Set();     // what this page itself has kept: it knows whether it was sent

export function makeKeep(ctx) {
  const { local, session } = ctx;
  const read = () => { try { return JSON.parse(local.getItem(KEY)) || {}; } catch { return {}; } };
  const write = (all) => { try { if (Object.keys(all).length) local.setItem(KEY, JSON.stringify(all)); else local.removeItem(KEY); } catch { /* no room: the page still has the words */ } };
  let me = 'w'; try { me = session.getItem(KEY) || Math.random().toString(36).slice(2); session.setItem(KEY, me); } catch { /* no storage */ }
  const name = (id) => me + ' ' + id, wait = (ms) => new Promise((r) => setTimeout(r, ms));

  function put(id, words, replaceKey) {
    if (!local) return name(id);
    const all = read(), k = name(id);
    if (replaceKey && replaceKey !== k) delete all[replaceKey];
    known.add(k);
    all[k] = { ...words, id, from: me, at: Date.now() };
    write(all);
    return k;
  }
  function drop(id, extraKey, clearConflicts = false) {
    if (!local) return;
    const all = read(), k = name(id);
    let changed = false;
    if (k in all) { delete all[k]; changed = true; }
    if (extraKey && extraKey in all) { delete all[extraKey]; changed = true; }
    if (clearConflicts) {
      for (const [ek, w] of Object.entries(all)) {
        if (w && w.id === id && (w.conflict || w.from === me)) { delete all[ek]; changed = true; }
      }
    }
    if (changed) write(all);
  }
  // Finds a kept entry for an existing note: prefers this window's entry, then any unresolved conflict (or quiet orphan) from another window.
  function find(id, currentRev) {
    if (!local) return null;
    const all = read(), own = name(id);
    if (own in all) return { key: own, entry: all[own] };
    let fallback = null;
    for (const [key, w] of Object.entries(all)) {
      if (!w || w.id !== id) continue;
      if (w.conflict || (w.rev && currentRev && w.rev !== currentRev)) return { key, entry: w };
      if (!fallback && Date.now() - w.at >= QUIET) fallback = { key, entry: w };
    }
    return fallback;
  }
  function during(job) { sending.add(job); job.finally(() => sending.delete(job)).catch(() => {}); return job; }

  // Puts into the archive what was left behind here, or in a window that is no longer open. Gives the notes back.
  async function recover() {
    const left = local ? Object.entries(read()) : [], done = []; if (!left.length) return done;
    await Promise.allSettled([...sending]); let there = ctx.A.annotations;
    // A page that was closed may have sent its last words without hearing back. Look again before sending them twice.
    const late = left.filter(([k, w]) => !known.has(k) && w.from === me && !w.conflict); if (late.length) { await wait(Math.max(0, ...late.map(([, w]) => w.at + ARRIVES - Date.now()))); try { there = (await ctx.api('GET', '/api/corpus.json')).annotations || there; } catch { return done; } }
    for (const [key, w] of left) {
      const same = (list) => list.find((a) => a.id === w.id) || list.find((a) => a.textId === w.textId && a.target === w.block && a.start === w.start && a.end === w.end && w.note.startsWith(a.note || ''));
      if (read()[key]?.at !== w.at) { const a = same(ctx.A.annotations); if (a && a.note === w.note) done.push(a); continue; }   // it arrived while we waited
      if (w.from !== me && !w.conflict && Date.now() - w.at < QUIET) continue;
      const was = same(there);
      try {
        let a = was;
        if (!was) a = (await ctx.api('POST', '/api/annotations', { textId: w.textId, block: w.block, start: w.start, end: w.end, quote: w.quote, note: w.note, kind: 'note', key })).annotation;
        if (a.note !== w.note) {
          const patchRev = was ? w.rev : a.rev;
          const res = await ctx.api('PATCH', '/api/annotations/' + encodeURIComponent(a.id), { note: w.note, kind: 'note', ...(patchRev ? { rev: patchRev } : {}) });
          a = res.annotation || { ...a, note: w.note, kind: 'note' };
        }
        ctx.remember?.(ctx.A.annotations.some((x) => x.id === a.id) ? 'change' : 'add', a); done.push(a);
        const all = read(); if (all[key]?.at === w.at) { delete all[key]; write(all); }
      } catch (e) {
        if (e.status === 409 && e.data?.annotation) {
          const all = read();
          if (all[key]?.at === w.at && !all[key].conflict) { all[key] = { ...all[key], conflict: true }; write(all); }
          done.push({ conflict: true, key, id: was?.id || w.id, textId: w.textId, note: w.note, rev: w.rev || null, current: e.data.annotation });
        }
        /* still kept; tried again when a book is opened or resolved */
      }
    }
    return done;
  }
  return { put, drop, find, during, recover, name };
}
