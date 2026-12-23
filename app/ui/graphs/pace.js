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
  AT_FIRST = 30000; // before it is tried otherwise again, and twice as long each time after that

// On average, without the longest: one of them may have waited for something else.
const usual = all => (all.reduce((sum, ms) => sum + ms, 0) - Math.max(...all)) / (all.length - 1);

export function createPace() {
  const ways = Object.fromEntries(
    Object.keys(LONGEST).map(how => [how, { step: 0, took: [], whole: 0, settled: 0, given: 0, wait: AT_FIRST }]),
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
        return;
      }
      if (way.took.push(ms) < ENOUGH + 2) return;
      const takes = usual(way.took.slice(2)); // the first two still hold the change itself
      way.took.length = 0;
      if (!way.step) way.whole = takes;
      if (takes <= LONGEST[how] || now < way.given) return;
      if (way.step < STEPS.length - 1) {
        // Straight to the grain that should do, as a picture with half as many pixels each way takes a quarter of the time.
        const should = STEPS.findIndex(k => takes * (k / STEPS[way.step]) ** 2 <= LONGEST[how]);
        way.step = should < 0 ? STEPS.length - 1 : Math.max(should, way.step + 1);
      } else if (takes > way.whole * 0.85) {
        // It is not the pixels that take the time, so it may have all of them.
        way.step = 0;
        way.given = now + (way.wait *= 2);
        return;
      } else return;
      way.settled = now + way.wait;
    },
  };
}
