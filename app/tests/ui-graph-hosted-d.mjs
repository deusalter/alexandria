#!/usr/bin/env node
// UI test: inside the app the five graphs behave alike (Cloisonné; Murmuration is in ui-graph-hosted-b.mjs).
import { hostedSuite } from './helpers/graph-hosted.mjs';

await hostedSuite(['cloisonne']);
