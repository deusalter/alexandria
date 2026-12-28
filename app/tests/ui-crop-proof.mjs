#!/usr/bin/env node
// Layout and visual fault audit across every place of Alexandria in theme: proof.
import fs from 'node:fs';
import { runThemeAudit } from './helpers/nothing-cropped.mjs';

const themes = fs.readdirSync(new URL('../ui/themes', import.meta.url), { withFileTypes: true })
  .filter((d) => d.isDirectory())
  .map((d) => d.name)
  .sort();
for (const th of themes) {
  if (!fs.existsSync(new URL(`./ui-crop-${th}.mjs`, import.meta.url))) {
    console.log(`FAIL missing layout audit suite: ui-crop-${th}.mjs\nfailed: 1`);
    process.exit(1);
  }
}

process.exit(await runThemeAudit('proof'));
