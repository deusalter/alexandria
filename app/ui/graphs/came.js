/* A graph through time: when each thing of it came into the archive, and how much of it is there at a moment.

   Only days on which something came are counted, from 0. A thing of day 3 comes somewhere between 3 and 4, one after
   another, so that a day on which much came is seen to happen; at 4 all of it is there. What has no known day was there
   ALWAYS. At EVER, which is how a graph stands while nobody looks back, everything is there.

     const came = createCame(graph, sched);
     Object.assign(window.graph, came.door);   // window.graph.came({ days, nodes: [[id, day]], edges: [day] }), window.graph.moment(4)
     came.there(i)                              // 0 … 1, for a thing; tieThere(e) for a tie
     came.at, came.version                      // for a shader, with CAME; a new version means new things and ties */
export const ALWAYS = -9,
  UNKNOWN = 1e6,
  EVER = 1e9;
const TAKES = 0.3; // of a day, for one thing to come
const smooth = t => t * t * (3 - 2 * t),
  part = (came, at) => smooth(Math.min(1, Math.max(0, (at - came) / TAKES)));

/** For a shader: how much of a thing is there, and how new it is: of this day 1, of the day before 0. */
export const CAME = `
float hasCome(float came, float at){ float t = clamp((at - came) / ${TAKES}, 0.0, 1.0); return t * t * (3.0 - 2.0 * t); }
float isNew(float came, float at){ return hasCome(came, at) * (1.0 - smoothstep(1.0, 1.7, at - came)); }
`;

export function createCame({ nodes, edges }, sched) {
  const things = new Float32Array(nodes.length).fill(ALWAYS),
    ties = new Float32Array(edges.length).fill(ALWAYS);
  const changed = [];
  const came = {
    things,
    ties,
    at: EVER,
    version: 0,
    /** Whether somebody looks back. */
    get on() {
      return came.at < EVER;
    },
    there: i => part(things[i], came.at),
    tieThere: e => part(ties[e], came.at),
    isNew: i => part(things[i], came.at) * (1 - smooth(Math.min(1, Math.max(0, (came.at - things[i] - 1) / 0.7)))),
    /** When these things came, or these ties, in order, for upTo. */
    list: some => Float32Array.from(some, i => things[i]).sort(),
    tieList: some => Float32Array.from(some, e => ties[e]).sort(),
    /** How many of a list are there, more than half. */
    upTo(list) {
      let lo = 0,
        hi = list.length;
      const till = came.at - TAKES / 2;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (list[mid] <= till) lo = mid + 1;
        else hi = mid;
      }
      return lo;
    },
    /** f('things') after the days have come in, f('moment') when it is another moment. */
    onChange: f => changed.push(f),
  };
  const tell = what => {
    changed.forEach(f => f(what));
    sched.wake();
  };
  came.door = {
    came(given) {
      const day = new Map(given ? given.nodes : []),
        of = nodes.map(n => (day.has(n.id) ? day.get(n.id) : -1));
      // In each group the greatest come first and its smaller things after them, all groups at once.
      const byGroup = new Map();
      nodes.forEach((n, i) => {
        if (of[i] === null || of[i] === UNKNOWN) return void (things[i] = UNKNOWN);
        if (of[i] < 0) return void (things[i] = ALWAYS);
        const key = of[i] + ' ' + n.cluster;
        if (!byGroup.has(key)) byGroup.set(key, []);
        byGroup.get(key).push(i);
      });
      for (const list of byGroup.values()) {
        list.sort((a, b) => (nodes[b].type === 'work') - (nodes[a].type === 'work') || nodes[b].weight - nodes[a].weight || a - b);
        list.forEach((i, k) => (things[i] = of[i] + ((1 - TAKES) * k) / list.length));
      }
      const whole = given?.edges?.length === edges.length;
      edges.forEach((e, k) => {
        const own = whole ? given.edges[k] : -1,
          ends = Math.max(things[e.source], things[e.target]);
        // A tie comes after its two ends, on its own day.
        ties[k] = own >= 0 && own > ends ? own + (1 - TAKES) * ((k * 0.618034) % 1) : ends;
      });
      came.version++;
      tell('things');
    },
    /** at: between two days, or null for how it is now. */
    moment(at) {
      at = at ?? EVER;
      if (at === came.at) return;
      came.at = at;
      tell('moment');
    },
  };
  return came;
}
