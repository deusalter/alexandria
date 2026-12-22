#!/usr/bin/env node
// UI test: inside the app the five graphs behave alike. What is checked is in helpers/graph-hosted.mjs.
import { hostedSuite } from './helpers/graph-hosted.mjs';

await hostedSuite(['murmuration', 'pixelfield', 'cloisonne', 'celestial']);
