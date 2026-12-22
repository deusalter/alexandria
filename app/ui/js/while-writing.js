/* While you write, your agent may be asked for one passage. What you are asked before the first time, and
   what you answered: the margin of the Studio and Settings say and keep the same. */
import { api } from './archive.js';

export const ASKS = 'May the paragraph you write be sent to the agent you choose, through its own program on this computer? With it go up to 40 short passages from your books and notes, none from private ones.';

/** { allowed: null until you answered, ceiling, usedToday, remainingToday, trouble } */
export const whileWriting = () => api('GET', '/api/discoveries/settings').then(s => s.whileWriting);
export const setWhileWriting = change => api('PUT', '/api/discoveries/settings', { whileWriting: change }).then(s => s.whileWriting);
