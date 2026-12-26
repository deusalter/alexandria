#!/usr/bin/env node
// UI test: a drag or a key that is taken away from a graph ends there, and a flock stays down under a resting pointer. What is checked is in helpers/graph-hands.mjs.
import { handsSuite } from './helpers/graph-hands.mjs';

await handsSuite(['murmuration', 'pixelfield'], { flock: true });
