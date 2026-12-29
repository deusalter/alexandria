#!/usr/bin/env node
// The titles in the pixel graph stand beside their shape, not on it and not on each other: what lies under each is looked at in
// the picture itself, with one large book and with a few. The ten that come with the app are in -b, a chosen one in -c.
import { atSizes, onShelves } from './helpers/graph-names.mjs';

await onShelves(['one large book', 'one small book', 'two books', 'four books of all sizes'], atSizes);
