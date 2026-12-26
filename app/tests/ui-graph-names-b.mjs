#!/usr/bin/env node
// The titles in the pixel graph with the ten books that come with the app, also when an agent pushes two of them together.
import { SMALL, TOGETHER, atSizes, look, onShelves } from './helpers/graph-names.mjs';

await onShelves(['the ten books of the app'], async (on) => {
  await atSizes(on);
  await on.check(`${on.shelf}, two of them pushed together by an agent: no title on another`, () => look(on.srv, SMALL, 8, TOGETHER));
});
