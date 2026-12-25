// Ids of what an agent makes: `e-` an errand, `d-` a discovery, `s-` a conversation, and a number. The number is the
// moment and four digits by chance, so that two computers that are apart do not give the same one. Older ones were
// counted from 1, and two computers could count to the same.
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import { safeResolve } from './fs-atomic.mjs';

/** Sixteen digits: this moment, and four by chance. */
export const momentNumber = () => `${new Date().toISOString().replace(/\D/g, '').slice(2, 14)}${String(crypto.randomInt(10000)).padStart(4, '0')}`;

export async function newId(archiveDir, letter, folder) {
  for (;;) {
    const id = `${letter}-${momentNumber()}`;
    if (!(await fs.stat(safeResolve(archiveDir, folder, `${id}.json`)).catch(() => null))) return id;
  }
}

export const hashOf = (value) => crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');
/** Another id for one of two that have the same. Both computers work it out by themselves, and come to the same. */
export const otherId = (letter, what) => `${letter}-9${String(BigInt(`0x${hashOf(what).slice(0, 15)}`) % 10n ** 12n).padStart(12, '0')}`;
