// Paints one sheet's washes away from the page, hands the picture over and is done.
import { Wash } from './wash.js';

addEventListener('message', ({ data }) => { const picture = Wash.picture(data); postMessage(picture, picture ? [picture] : []); });
