/* How finely a graph is drawn while it moves, on a computer that cannot draw all of it sixty times a second.

   Nobody sees the grain of a picture that flies past, and everybody sees it stutter. So while the camera travels a graph
   may be drawn with fewer pixels, as many as this computer manages at sixty pictures a second. While only the birds or
   the light drift slowly, fourteen are enough, and every pixel counts. At rest it always has all of them (rest.js).

     const pace = createPace();
     pace.grain('travels')              // 1: every pixel, 0.5: half as many each way
     pace.took(34, 'travels', now)      // what the last picture took, in milliseconds */
const STEPS = [1, 0.8, 0.64, 0.5, 0.4],
  LONGEST = { travels: 19.5, drifts: 70 }, // milliseconds: sixty a second and fourteen, and a little
  ENOUGH = 9, // pictures that say how it goes
  HELD = 6, // times that many, one after the other, that say fewer pixels do help
  SLOW = 8, // times that many that are slow all the same, with the fewest pixels: they do not help any more
  AT_FIRST = 30000, // before it is tried otherwise again, and twice as long each time after that
  SOON = 8000, // the same where fewer pixels seemed not to help
  AT_MOST = 60000; // that one never waits longer: the screen may be quick again

// On average, without the longest: one of them may have waited for something else.
const usual = all => (all.reduce((sum, ms) => sum + ms, 0) - Math.max(...all)) / (all.length - 1);

// The grain that should do where a picture took so long with this one: half as many pixels each way take a quarter of the time.
const enough = (takes, step, how) => {
  const should = STEPS.findIndex(k => takes * (k / STEPS[step]) ** 2 <= LONGEST[how]);
  return should < 0 ? STEPS.length - 1 : should;
};

export function createPace() {
  const ways = Object.fromEntries(
    Object.keys(LONGEST).map(how => [how, { step: 0, took: [], whole: 0, fewest: Infinity, held: 0, slow: 0, settled: 0, given: 0, wait: AT_FIRST, soon: SOON }]),
  );
  let last = null;
  return {
    grain: how => (ways[how] ? STEPS[ways[how].step] : 1),
    took(ms, how, now) {
      const way = ways[how],
        begins = last !== how;
      last = how;
      if (!way) return;
      if (begins) {
        way.took.length = 0;
        // Something else may have kept the computer busy when it was slow: now and then a finer picture is tried.
        if (way.step && now > way.settled) {
          way.step--;
          way.settled = now + (way.wait *= 2);
        }
        // What it took while only the birds drifted says how a first journey would go.
        const drifts = ways.drifts.whole;
        if (how === 'travels' && !way.whole && drifts > 2 * LONGEST.travels) {
          way.whole = drifts;
          way.step = enough(drifts, 0, how);
          way.settled = now + way.wait;
        }
        return;
      }
      if (way.took.push(ms) < ENOUGH + 2) return;
      const takes = usual(way.took.slice(2)); // the first two still hold the change itself
      way.took.length = 0;
      if (takes <= LONGEST[how]) way.slow = 0;
      if (!way.step) {
        way.whole = takes;
        if (takes <= LONGEST[how]) way.held = 0;
        if (takes * 0.85 > way.fewest) way.given = 0; // the pixels do take the time: something else did when they were few
      } else if (way.held < HELD) way.held = takes <= LONGEST[how] ? way.held + 1 : 0;
      if (takes <= LONGEST[how] || now < way.given) return;
      if (way.step < STEPS.length - 1) {
        way.step = Math.max(enough(takes, way.step, how), way.step + 1);
      } else if (way.held < HELD ? takes > way.whole * 0.85 : ++way.slow >= SLOW) {
        // It is not the pixels that take the time, or not any more: some screens go down to thirty a second on battery. So it
        // may have all of them. Or something else kept the computer busy just then, so they are tried again soon.
        way.step = way.held = way.slow = 0;
        way.fewest = takes;
        way.given = now + way.soon;
        way.soon = Math.min(AT_MOST, way.soon * 2);
        return;
      } else return;
      way.settled = now + way.wait;
    },
  };
}
