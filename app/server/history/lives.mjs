// Whose words a day has. Two notes may have one name, one after the other, or one while the other is in the trash, so a
// name alone does not say it. What is known of names is put in the order of time here: every name that was given
// (`renamed.mjs`), what was thrown away, what came back, and the times all of your archive went back to a day. From that
// follows the life of a note: the names it had, each with the time from when until when. What nothing tells is not made up:
// a note that was away for a day and is there again is the same, and where it is known that there were two, the words that
// may be of either are left alone.
import { keyOf, same, under } from './renamed.mjs';

const plain = (p) => String(p || '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '').normalize('NFC');
/** A copy made in the moment in which something came back has it already. */
const justBefore = (at) => { const t = Date.parse(at); return Number.isNaN(t) ? at : new Date(t - 1).toISOString(); };
const covers = (e, name) => under(name, e.from);
/** The name that a note had at a time, `names` as `life` gives them, or null. */
export const nameThen = (names, at) => names.find((n) => String(at) > n.since && (n.until === null || String(at) <= n.until))?.name ?? null;

/**
 * lines: what `readLines` gives. trash: `[{ at, from }]`, what lies in it now. restores: `[{ at, day, checkpoint }]`, when all of
 * your archive went back to this day, and the copy made just before, or null. forgotten: `[{ at, is(name) }]`, and gone(day, name): whether
 * this day gave up that name. days: the newest first. there(name): whether there is a file of that name, and print(name): the `sha256` of its words.
 */
export function livesOf({ lines, trash, restores, forgotten, gone, days, there, print }) {
  const inOrder = [...days].reverse();
  const byName = new Map(); // the files of a day -> the same by name: a renamed folder has many notes, and each is looked up on every day
  const fileOn = (m, name) => {
    if (!byName.has(m.files)) byName.set(m.files, new Map([...m.files].reverse().map((f) => [keyOf(plain(f.path)), f])));
    return byName.get(m.files).get(keyOf(name)) || null;
  };

  // Everything that happened, the oldest first. At the same moment, what the lines say comes in their order, and before the rest.
  const ev = [];
  for (const { since, thrown, ...l } of lines) {
    if (since === undefined) ev.push({ kind: 'name', ...l });
    else if (!thrown) ev.push({ kind: 'day', since, ...l });
    else {
      const back = { kind: 'back', since, ...l };
      ev.push(back, { kind: 'end', at: since, from: l.from, back });
    }
  }
  for (const t of trash) ev.push({ kind: 'end', at: String(t.at), from: plain(t.from) });
  for (const { at, day, checkpoint } of restores) {
    const wrote = checkpoint && new Map([...(checkpoint.changedByRestore || []), ...(checkpoint.addedByRestore || [])].map((x) => [plain(x?.path), x?.sha256 ?? null]));
    for (const [name, sha] of wrote || []) if (sha === null && under(name, 'memory/notes') !== null) ev.push({ kind: 'end', at, from: name, whole: true });
    if (!day) continue;
    // What was forgotten since is not in these copies any more, so there they say nothing.
    const had = (name) => Boolean(fileOn(day, name)) || Boolean(wrote && gone(day, name));
    const did = (name) => !wrote || gone(checkpoint, name) || [...wrote].some(([n, sha]) => sha !== null && same(n, name));
    const names = () => day.files.map((f) => plain(f.path)).filter((name) => under(name, 'memory/notes') !== null && did(name));
    ev.push({ kind: 'whole', at, since: day.at, names, checkpoint: checkpoint?.id, wrote: (name) => had(name) && did(name) });
  }
  for (const f of forgotten) ev.push({ kind: 'forgotten', at: f.at, is: f.is });
  const rank = { end: 1, whole: 2, forgotten: 3 };
  ev.forEach((e, i) => { e.nth = i; });
  ev.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : (rank[a.kind] || 0) - (rank[b.kind] || 0) || a.nth - b.nth));
  ev.forEach((e, i) => { e.i = i; });

  /** The name that a file had before a day brought it back under this one, or null. */
  const beforeDay = (e, name) => {
    if (e.kind === 'whole') return e.wrote(name) ? name : null;
    const rest = e.kind === 'day' ? under(name, e.to) : null;
    return rest === null ? null : e.from + rest;
  };
  const leaves = (e, name) => (e.kind === 'end' || (e.kind === 'name' && under(name, e.to) === null)) && covers(e, name) !== null;

  /**
   * Where the note of this name went from the event `i` on, through `last`: `{ name, i, until, thrown, back }`. until: null when nothing tells of its end.
   * told: a day still tells of it, so it is not the one that was forgotten.
   */
  async function follow(name, i, last = ev.length - 1, told = false) {
    let back = false; // it was away meanwhile, and that is known
    for (let j = i; j <= last; j += 1) {
      const e = ev[j];
      if (e.kind === 'name' && leaves(e, name)) name = e.to + covers(e, name);
      else if (e.kind === 'end' && covers(e, name) !== null) {
        const rest = covers(e, name);
        if (e.back) {
          if (e.back.i > last) return { name, i: j, until: e.at, thrown: true };
          name = e.back.to + rest;
          j = e.back.i;
          back = true;
          continue;
        }
        const again = await broughtBackFrom(name, j, last);
        if (!again) return { name, i: j, until: e.at, thrown: !e.whole };
        [name, j] = again;
        back = true;
      } else if ((e.kind === 'name' || e.kind === 'back') && under(name, e.to) !== null) return { name, i: j, until: e.at, thrown: false }; // another got its name: it was not there any more
      else if (told && e.kind === 'forgotten' && e.is(name)) return { name, i: j, until: e.at, thrown: false }; // another had it by then
      else if (beforeDay(e, name) !== null && (await gap(name, j))) return { name, i: j, until: e.at, thrown: false };
    }
    return { name, i: ev.length, until: null, thrown: false, back };
  }
  /** A day of what ended at the event `i` brought it back later: `[the name it has then, the event]`. */
  async function broughtBackFrom(name, i, last) {
    for (let k = i + 1; k <= last; k += 1) {
      const e = ev[k], rest = e.kind === 'day' ? covers(e, name) : null;
      const as = rest !== null ? [e.to + rest] : [];
      if (e.kind === 'whole') {
        if (e.wrote(name)) as.push(name);
        // Or under a name that it had on that day.
        const left = ev.slice(0, k).filter((x) => x.at >= e.since && (x.kind === 'name' || (x.kind === 'back' && !same(x.from, x.to))));
        if (left.length) as.push(...e.names().filter((n) => !same(n, name) && left.some((x) => covers(x, n) !== null)));
      }
      for (const to of as) {
        const g = await gap(to, k);
        if (g?.i === i && same(g.name, name)) return [to, k];
      }
    }
    return null;
  }

  /**
   * A day brought back what has this name since the event `i`. When it ended before that, `{ name, i, until }`, its end: another
   * may have had the name meanwhile. `{ began: true }` when it stands under another name: then this is one of its own. Null
   * when nothing tells of an end: then it was only away.
   */
  const gaps = new Map();
  async function gap(name, i) {
    const key = `${i}\0${name}`;
    if (!gaps.has(key)) {
      gaps.set(key, null); // for one that asks for itself on the way
      gaps.set(key, await findGap(name, i));
    }
    return gaps.get(key);
  }
  async function findGap(name, i) {
    const { at, since } = ev[i], had = beforeDay(ev[i], name), was = ev[i].as || had;
    if (!since) { // nobody knows from when it was: from the last that had the name
      const e = ev.slice(0, i).findLast((x) => leaves(x, had));
      return e ? { name: had, i: e.i, until: e.at } : null;
    }
    const first = ev.findIndex((e) => e.at >= since), then = await follow(was, first, i, days.some((m) => m.at === since && fileOn(m, was)));
    if (then.until !== null) return { name: then.name, i: then.i, until: then.until };
    if (!same(then.name, had)) {
      const now = await follow(then.name, i + 1);
      return now.until !== null || (await there(now.name)) ? { began: true } : { name: then.name, i, until: at };
    }
    if (then.back) return null;
    // Nobody was told: a copy without it, and later one with it, are of two notes as far as anyone can tell.
    const from = inOrder.find((m) => m.at === since && fileOn(m, had) && same(was, had));
    let last = null, missing = false;
    for (const m of inOrder) {
      if (!from || m.at < since || m.at > at || m.machineTag !== from.machineTag) continue;
      if (!fileOn(m, had)) missing = true;
      else if (missing) return { name: had, i: ev.findIndex((e) => e.at >= last.at), until: last.at };
      else last = m;
    }
    return null;
  }

  /** The one that left this name with the event `i` is nowhere, and one of this name is there: whether it has its words still. */
  async function hasItsWords(name, i, until) {
    const next = ev[i].to + covers(ev[i], name), then = ev[i].at;
    const its = new Set(inOrder.filter((m) => m.at > then).map((m) => fileOn(m, next)?.sha256));
    const last = days.find((m) => m.at <= then && fileOn(m, name));
    if (last) its.add(fileOn(last, name).sha256);
    const first = inOrder.find((m) => m.at > then && (until === null || m.at <= until) && fileOn(m, name));
    const words = first ? fileOn(first, name).sha256 : until === null ? await print(name) : null;
    return !words || its.has(words); // or there is none of this name
  }

  /**
   * The note that had this name before the event `i + 1`, until the time `until` (null: it has it now): `{ names, lines, restored }`.
   * names: the newest first, `{ name, since, until, by }`. lines: the prints of the lines that name it.
   * restored: the copies made just before all of the archive went back and brought it back, `{ id, name }`: they tell of it.
   */
  async function life(name, i, until = null) {
    const names = [], prints = [], restored = [], passed = new Set(), away = [];
    const wasThere = until !== null || (await there(name));
    const leave = (since, by) => names.push({ name, since, until, by });
    const passes = (e) => { passed.add(e); if (e.print && (same(name, e.to) || same(name, e.from))) prints.push(e.print); };
    let began = '';
    for (; i >= 0; i -= 1) {
      const e = ev[i];
      if (e.kind === 'name' || e.kind === 'back') {
        const rest = under(name, e.to);
        if (rest !== null) {
          passes(e);
          leave(e.kind === 'name' ? e.at : justBefore(e.at), e.by);
          name = e.from + rest;
          until = e.at;
          if (e.kind === 'name') continue;
          until = e.since;
          i = ev.findIndex((x) => x.back === e);
          passed.add(ev[i]);
          continue;
        }
      }
      const before = beforeDay(e, name);
      if (before !== null) {
        passes(e);
        if (e.checkpoint) restored.push({ id: e.checkpoint, name });
        const g = await gap(name, i);
        if (g?.began) {
          began = e.kind === 'day' ? justBefore(e.at) : e.at;
          break;
        }
        if (!g) away.push(e);
        if (g || before !== name) {
          leave(g && e.kind === 'day' ? justBefore(e.at) : e.at, e.by); // before all of it goes back, a copy is made
          name = g ? g.name : before;
          until = g ? g.until : e.at;
          if (g) { i = g.i; if (ev[i].at > g.until || leaves(ev[i], name)) passed.add(ev[i]); }
        }
        continue;
      }
      if (e.kind === 'name' && covers(e, name) !== null) {
        const now = await follow(e.to + covers(e, name), i + 1);
        if (!now.thrown && !(now.until === null && (await there(now.name))) && (await hasItsWords(name, i, until))) continue;
      } else if (e.kind === 'forgotten') {
        if (!e.is(name) || !days.some((m) => m.at <= e.at && fileOn(m, name))) continue; // its own days are gone: this is of another
      } else if (e.kind !== 'end' || covers(e, name) === null) continue;
      began = e.at;
      break;
    }
    leave(began, null);
    const cut = cutByOthers(names, away, wasThere);
    names.forEach((n, k) => {
      const whole = k === 0 || n.until === names[k - 1].since;
      const touched = (e) => !passed.has(e) && ((e.from && covers(e, n.name) !== null) || (e.to && under(n.name, e.to) !== null));
      n.shared = cut || Boolean(began) || !whole || (names[k + 1] && names[k + 1].until !== n.since) || ev.some(touched);
    });
    return { names, lines: prints, restored };
  }

  /**
   * Another program may have given an older one its next name, and nobody told the app. Then a day that has no note of this
   * name has its words under a new one, and what comes later under this name is another. away: what brought it back after days
   * on which it was not there. wasThere: whether it was at the end of these days.
   */
  function cutByOthers(names, away, wasThere) {
    const isNew = (f, before, after) => f.size > 0 && after.files.some((x) => x.sha256 === f.sha256 && under(plain(x.path), 'memory/notes') !== null && fileOn(before, plain(x.path))?.sha256 !== f.sha256);
    const its = names.flatMap((n, k) => days.filter((m) => m.at > n.since && (n.until === null || m.at <= n.until)).map((m) => ({ k, m, f: fileOn(m, n.name) })));
    let end = null;
    for (const tag of new Set(its.map(({ m }) => m.machineTag))) {
      const words = new Set();
      let is = wasThere, last = null, first = null, at = 0;
      for (const x of its) {
        if (x.k !== at) is ||= tag === names[x.k - 1].by; // where it got its next name, it was there until then
        at = x.k;
        if (x.m.machineTag !== tag) continue;
        if (!x.f) {
          if (is && !away.some((e) => x.m.at >= e.since && x.m.at <= e.at)) { last ??= x; first = x.m; }
          continue;
        }
        if (last && !words.has(x.f.sha256) && isNew(x.f, x.m, first)) {
          if (!end || last.m.at > end.m.at) end = last;
          break;
        }
        is = true;
        last = null;
        words.add(x.f.sha256);
      }
    }
    if (!end) return false;
    names[end.k].since = end.m.at;
    names.length = end.k + 1;
    return true;
  }

  const daysAfter = (name, at) => days.some((m) => m.at > at && fileOn(m, name));
  const lifeNow = (name) => life(name, ev.length - 1);
  let turn = Promise.resolve();
  const inTurn = (fn) => (...args) => (turn = turn.catch(() => {}).then(() => fn(...args))); // `gap` is asked by one at a time
  return {
    /** The life of the note of this name: the one that is there, or else the last that was. */
    of: inTurn(async (name) => {
      if (await there(name)) return lifeNow(name);
      for (let i = ev.length - 1; i >= 0; i -= 1) {
        const e = ev[i];
        if (!leaves(e, name)) continue;
        if (daysAfter(name, e.at)) break;
        if (e.kind === 'end') return life(name, i - 1, e.at);
        const now = await follow(e.to + covers(e, name), i + 1);
        if (now.thrown || (now.until === null && (await there(now.name)))) break;
      }
      return lifeNow(name);
    }),
    /** The path that a name leads to, which nothing has now: that of the last note that had it, unless that one is gone. */
    leadsTo: inTurn(async (name) => {
      for (let i = ev.length - 1; i >= 0; i -= 1) {
        const e = ev[i];
        if (!leaves(e, name)) continue;
        if (daysAfter(name, e.at)) return name;
        const now = await follow(name, i);
        if (now.thrown) return name;
        if (now.until === null && (await there(now.name))) return now.name;
        // None went there: only the folder got another name, after the note was moved out of it.
      }
      return name;
    }),
    /** The note that had this name at that time: `{ relPath, until, names, lines }`. until: null when it is there now. */
    on: inTurn(async (name, at) => {
      const from = ev.findIndex((e) => e.at >= at);
      const now = await follow(name, from < 0 ? ev.length : from, ev.length - 1, true);
      if (now.until !== null) return { relPath: now.name, until: now.until, ...(await life(now.name, now.i - 1, now.until)) };
      const its = await lifeNow(now.name);
      if (its.names.some((n) => at > n.since && (n.until === null || at <= n.until))) return { relPath: now.name, until: null, ...its };
      // Another has its name, and nobody was told how it ended: it was there as long as each copy has it.
      let until = at;
      const tag = days.find((m) => m.at === at)?.machineTag;
      for (const m of inOrder) {
        if (m.at <= at || m.machineTag !== tag) continue;
        if (!fileOn(m, name)) break;
        until = m.at;
      }
      const next = ev.findIndex((e) => e.at >= until);
      return { relPath: name, until, ...(await life(name, (next < 0 ? ev.length : next) - 1, until)) };
    }),
  };
}
