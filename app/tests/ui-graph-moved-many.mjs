#!/usr/bin/env node
// Pixelfield under your hand (ui/graphs/pixelfield): while you drag it, every name keeps its place beside its island and every way
// lies as it lay; and the land that sinks when you come nearer does not rise again before you are a good deal farther off.
// Here with four hundred books.
import { ALWAYS, movedSuite, seed } from './helpers/graph-moved.mjs';

await movedSuite([['four hundred books', seed('--books', '400'), ALWAYS]]);
