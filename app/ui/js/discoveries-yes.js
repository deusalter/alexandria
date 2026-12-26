/* Before an agent looks for discoveries: what you are asked, and what Settings says of it, with the numbers the
   server keeps to in one look. */
import { agentName } from './archive.js';

const what = s => `read up to ${s.reads.own} passages you wrote or marked and ${s.reads.others} from your books, notes and drafts, for each look and each morning page`;
export const question = s => `May ${agentName(s.agent)} ${what(s)}? Never private ones.`;
/** The same on one line, where the look is. */
export const inShort = s => `May ${agentName(s.agent)} read up to ${s.reads.own + s.reads.others} passages from your books and your writing each time it looks? Never private ones.`;
export const statement = s => `${agentName(s.agent)} may ${what(s)}. Never private ones.`;
/** What is on: whatever was chosen once, without a yes to this agent and this much nothing is sent. */
export const modeNow = s => (s.asks ? 'off' : s.mode);
/** The yes to exactly that: this agent, this much. */
export const yes = s => ({ agent: s.agent, own: s.reads.own, others: s.reads.others });
