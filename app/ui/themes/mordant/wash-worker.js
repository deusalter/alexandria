// Paints washes away from the page, hands the pictures over and is done.
import { Wash } from './wash.js';

addEventListener('message', ({ data }) => Wash.soon(() => { const pictures = data.map(Wash.picture); postMessage(pictures, pictures.filter(Boolean)); }));
