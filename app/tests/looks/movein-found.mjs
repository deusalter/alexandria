// Shows Move in with found Obsidian vaults standing as pressable lines above the path field.
// From app/: node scripts/look-on-github.mjs human-memory/movein mordant legenda zwischenraum day night 1280x800 1920x1080 empty do=tests/looks/movein-found.mjs
export default async ({ page }) => {
  await page.route('**/api/import/found*', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        obsidian: [
          { kind: 'obsidian', name: 'Marrow Sound Vault', path: '/Users/you/Documents/Marrow Sound Vault', open: true, ts: 1700000005000 },
          { kind: 'obsidian', name: 'Field Notes', path: '/Users/you/Documents/Field Notes', open: false, ts: 1700000000000 },
        ],
        calibre: [],
        zotero: [],
        books: [],
      }),
    })
  );
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.mv-found-row');
};
