import { Wash } from './wash.js';
const now = () => performance.timeOrigin + performance.now(), up = now();
addEventListener('message', ({ data }) => Wash.soon(() => { const ready = now(), pictures = data.all.map(Wash.picture); postMessage({ id: data.id, up, ready, done: now(), pictures }, pictures.filter(Boolean)); }));
