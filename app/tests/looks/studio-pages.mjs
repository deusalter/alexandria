// The other pages of a book in the Studio (export, sources, bring in, its notes) with the book of studio-front.mjs, and nothing pressed:
//   node scripts/look-on-github.mjs export/ms-many sources bring-in all night 1920x1080 do=tests/looks/studio-pages.mjs
export { prepare } from './letters.mjs';
export default async function ({ page }) { await page.waitForLoadState('networkidle').catch(() => {}); await page.evaluate(() => document.fonts.ready); await page.waitForTimeout(900); }
