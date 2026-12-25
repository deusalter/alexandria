// Two folders with pictures of every shape, one with notes and other files too. For look-on-github.mjs, from app/:
//   human-memory/f/Attachments human-memory/f/Journey empty all do=tests/looks/prints.mjs
import fs from 'node:fs';
import path from 'node:path';

const SHAPES = [[900, 600], [600, 900], [1600, 900], [800, 800], [1200, 500], [600, 800], [1000, 700], [700, 500], [500, 700], [1500, 1000], [900, 900], [640, 480], [2000, 600], [900, 1300]],
  COLOURS = [['#c9b48a', '#6d8f8a', '#24424e'], ['#e8c7a0', '#b5654a', '#4b2f34'], ['#dfe3dc', '#8fa38f', '#3e5245'], ['#f1e3c4', '#d79b4b', '#5a3d2b']];
const view = ([w, h], i) => {
  const [sky, hill, sea] = COLOURS[i % 4];
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><rect width="100%" height="100%" fill="${sky}"/><circle cx="${w * (0.25 + ((0.05 * i) % 0.6))}" cy="${h * 0.35}" r="${Math.min(w, h) * 0.12}" fill="#fff7e2"/><path d="M0 ${h * 0.6}Q${w * 0.3} ${h * (0.4 + 0.02 * i)} ${w * 0.6} ${h * 0.62}T${w} ${h * 0.5}V${h}H0z" fill="${hill}"/><path d="M0 ${h * 0.8}Q${w * 0.4} ${h * 0.65} ${w} ${h * 0.82}V${h}H0z" fill="${sea}"/></svg>`;
};

export async function prepare(dir) {
  const put = (name, words) => {
    const at = path.join(dir, 'memory', 'notes', name);
    fs.mkdirSync(path.dirname(at), { recursive: true });
    fs.writeFileSync(at, words);
  };
  SHAPES.forEach((s, i) => put(`Attachments/View ${i + 10}.svg`, view(s, i)));
  SHAPES.slice(0, 5).forEach((s, i) => put(`Journey/View ${i}.svg`, view(s, i)));
  put('Attachments/broken.png', 'x');
  put('Journey/Morning.md', 'The road goes up behind the mill, and then the sea is there.\n');
  put('Journey/Evening.md', 'We ate by the wall. The boats came in one after another.\n');
  for (const name of ['Timetable.pdf', 'Costs.csv', 'Tide and wind.mp3']) put('Journey/' + name, 'a,b\n');
}

export default async ({ page }) => {
  await page.waitForFunction(() => document.querySelector('.fp-print img')?.naturalWidth || document.querySelector('.fp-prints')?.getBoundingClientRect().top > innerHeight);
  await page.waitForTimeout(600);
};
