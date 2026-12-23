/* While you write, your agent may be asked for one passage. What you are asked before the first time, and
   what you answered: the margin of the Studio and Settings say and keep the same. */
import { agentName, api } from './archive.js';

export const asks = agent => `While you write, may ${agentName(agent)} read your paragraph and up to 40 short passages from your books and notes, to find one that bears on it? Never private ones.`;
/** Once you have said yes. */
export const says = agent => `${agentName(agent)} may read the paragraph you write and up to 40 short passages from your books and notes. Never private ones.`;

const now = s => ({ ...s.whileWriting, agent: s.agent });
/** { allowed: null until you answered, ceiling, usedToday, remainingToday, trouble, agent: who is asked } */
export const whileWriting = () => api('GET', '/api/discoveries/settings').then(now);
export const setWhileWriting = change => api('PUT', '/api/discoveries/settings', { whileWriting: change }).then(now);
