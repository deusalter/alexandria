/* Before an agent looks for discoveries: what you are asked, and what Settings says of it, with the numbers the
   server keeps to in one look. */
import { agentName } from './archive.js';

const what = s => `read up to ${s.reads.own} things you wrote or marked, and up to ${s.reads.others} short passages from your books, notes and drafts, each time it looks and when it makes your morning page`;
export const question = s => `May ${agentName(s.agent)} ${what(s)}? Never private ones.`;
export const statement = s => `${agentName(s.agent)} may ${what(s)}. Never private ones.`;
/** What is on: whatever was chosen once, without a yes to this agent and this much nothing is sent. */
export const modeNow = s => (s.asks ? 'off' : s.mode);
/** The yes to exactly that: this agent, this much. */
export const yes = s => ({ agent: s.agent, own: s.reads.own, others: s.reads.others });
