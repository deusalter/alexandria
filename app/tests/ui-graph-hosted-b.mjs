#!/usr/bin/env node
// UI test: inside the app the five graphs behave alike (Murmuration; Cloisonné is in ui-graph-hosted-d.mjs).
import { hostedSuite } from './helpers/graph-hosted.mjs';

await hostedSuite(['murmuration']);
