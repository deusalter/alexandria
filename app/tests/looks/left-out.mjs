// The details of a book that got the preface it lacked: the made-up book of the checks, as an earlier version left it.
import { hillAsBefore } from '../helpers/hill-book.mjs';
export async function prepare(dir) { await hillAsBefore(dir); }
export default async ({ page, shot }) => { await page.locator('.det-row:not([hidden])').filter({ hasText: 'Added later' }).waitFor({ timeout: 25000 }); await page.waitForTimeout(400); await shot('details'); };
