/* Before an agent looks for discoveries it is sent passages of yours. What you are asked before the first time:
   the page and Settings say the same, with the number the server really keeps to. */
import { agentName } from './archive.js';

const NUMBER = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];

export const asks = s => `To find something, ${agentName(s.agent)} is sent up to ${NUMBER[s.passages] || s.passages} passages you wrote or marked at a time, then up to 40 short ones from your books and notes, never private ones.`;
/** The yes to exactly that: this agent, this many. */
export const yes = s => ({ agent: s.agent, passages: s.passages });
