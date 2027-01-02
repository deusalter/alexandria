#!/usr/bin/env node
// One way of writing keyboard shortcuts everywhere a person sees them:
// space-separated ("Shift E", "Ctrl K", "Alt ←"), never plus-joined ("Shift+E", "Ctrl+K"),
// while keeping ARIA aria-keyshortcuts ("Shift+E", "Control+K") and "Alt + key" intact.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const uiRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'ui');

// Stub minimal browser globals so commands.js can be imported directly in Node.
if (typeof globalThis.navigator === 'undefined') {
  Object.defineProperty(globalThis, 'navigator', { value: { platform: 'Win32' }, configurable: true });
}
const { keyLabel, keyed, ariaKeys } = await import('../ui/js/commands.js');

let failed = 0;
function check(name, fn) {
  try {
    fn();
    console.log(`PASS ${name}`);
  } catch (err) {
    failed++;
    console.log(`FAIL ${name} — ${err?.message || err}`);
  }
}

check('keyLabel normalizes plus-joined modifier shortcuts to space-separated form', () => {
  assert.equal(keyLabel('Shift E'), 'Shift E');
  assert.equal(keyLabel('Shift+E'), 'Shift E');
  assert.equal(keyLabel('Shift+F / F11'), 'Shift F / F11');
  assert.equal(keyLabel('Ctrl+K'), 'Ctrl K');
  assert.equal(keyLabel('Ctrl+Alt+M'), 'Ctrl Alt M');
  assert.equal(keyLabel('Alt+←'), 'Alt ←');
  assert.equal(keyLabel('Alt + key'), 'Alt + key');
  assert.equal(keyed('Shift E', 'Evidence').title, 'Evidence (Shift E)');
  assert.equal(keyed('Shift+E', 'Evidence').title, 'Evidence (Shift E)');
  assert.equal(ariaKeys('Shift E'), 'Shift+E');
});

check('no user-visible string in app/ui writes plus-joined Ctrl+, Shift+, Alt+, or Cmd+ shortcuts', () => {
  const walk = (dir) => {
    const out = [];
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name !== 'vendor') out.push(...walk(full));
      } else if (/\.(js|html)$/.test(entry.name)) {
        out.push(full);
      }
    }
    return out;
  };
  const visiblePlus = /\b(?:Ctrl|Control|Shift|Alt|Cmd|Option|Command)\+[A-Za-z0-9←→↑↓/\\,.\[\]?]/;
  const bad = [];
  for (const file of walk(uiRoot)) {
    const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/);
    let inBlockComment = false;
    lines.forEach((raw, idx) => {
      let line = raw;
      if (inBlockComment) {
        const end = line.indexOf('*/');
        if (end < 0) return;
        line = line.slice(end + 2);
        inBlockComment = false;
      }
      line = line.replace(/\/\*[\s\S]*?\*\//g, '');
      const openBlock = line.indexOf('/*');
      if (openBlock >= 0) {
        line = line.slice(0, openBlock);
        inBlockComment = true;
      }
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('//') || trimmed.startsWith('*')) return;
      const code = line.replace(/\/\/.*$/, '');
      if (/aria-keyshortcuts|ariaKeys/.test(code)) return;
      if (visiblePlus.test(code)) {
        bad.push(`${path.relative(uiRoot, file).replace(/\\/g, '/')}:${idx + 1}: ${trimmed}`);
      }
    });
  }
  assert.deepEqual(bad, [], `Found inconsistent plus-joined shortcut strings in app/ui:\n${bad.join('\n')}`);
});

console.log(`failed: ${failed}`);
process.exit(failed ? 1 : 0);
