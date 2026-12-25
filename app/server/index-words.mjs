// The index's own words, in order, for whoever needs all of them. How often one stands is counted as it is read, and for
// all the words of hundreds of books that takes a second or two: so it goes in short turns, and others are heard between them.

// A rest after each turn, and not only a place in the queue: a note is saved in dozens of small steps, and every one of
// them would wait for a whole turn.
const TURN = 12, REST = 4; // ms

/** `each(word, count)` for every word. `of`: 'doc', in how many places it stands, or 'cnt', how often. */
export async function eachWord(idx, of, each) {
  const { db } = idx;
  db.exec("CREATE VIRTUAL TABLE IF NOT EXISTS temp.search_words USING fts5vocab('main', 'search_fts', 'row')");
  const from = db.prepare(`SELECT term, ${of === 'cnt' ? 'cnt' : 'doc'} AS n FROM temp.search_words WHERE term > ?`);
  for (let after = '', more = true; more;) {
    const until = performance.now() + TURN;
    more = false;
    // Begun again after each turn: nothing is left open while somebody else writes in the index.
    for (const { term, n } of from.iterate(after)) {
      each(term, n);
      after = term;
      if (performance.now() > until) { more = true; break; }
    }
    if (more) await new Promise((go) => setTimeout(go, REST));
  }
}
