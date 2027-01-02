#!/usr/bin/env node
// A week of writing, folders, and settings on two computers (seeds 11-13).
import { runWeekSeeds } from './helpers/week-two-computers.mjs';

await runWeekSeeds([11, 12, 13], { passIntervalMs: 200 });
