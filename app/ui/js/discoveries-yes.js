/* Before an agent looks for discoveries: what you are asked, and what Settings says of it, with the numbers the
   server keeps to in one look. */
import { agentName } from './archive.js';

const what = s => `read up to ${s.reads.own} things you wrote or marked, and up to ${s.reads.others} short passages from your books and notes, each time it looks`;
export const question = s => `May ${agentName(s.agent)} ${what(s)}? Never private ones.`;
export const statement = s => `${agentName(s.agent)} may ${what(s)}. Never private ones.`;
/** The yes to exactly that: this agent, this much. */
export const yes = s => ({ agent: s.agent, own: s.reads.own, others: s.reads.others });
