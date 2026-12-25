// The same with four books.
import isles from './isles.mjs';
import three, { prepare } from './three.mjs';
export { prepare };
export default async o => { await three(o); await isles(o); };
