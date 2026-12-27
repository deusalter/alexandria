#!/usr/bin/env node
// Pixelfield under your hand (ui/graphs/pixelfield): while you drag it, every name keeps its place beside its island and every way
// lies as it lay; and the land that sinks when you come nearer does not rise again before you are a good deal farther off.
// Here with a few books; with ten and with four hundred in -ten and -many. Pushed apart by an agent: -apart.
import { ALWAYS, movedSuite, starters } from './helpers/graph-moved.mjs';

await movedSuite([['four books', starters('walden', 'moby-dick', 'frankenstein', 'emerson-essays'), ALWAYS]]);
