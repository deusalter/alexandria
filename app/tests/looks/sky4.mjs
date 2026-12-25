// The same with four books.
import sky from './sky.mjs';
import three, { prepare } from './three.mjs';
export { prepare };
export default async o => { await three(o); await sky(o); };
