#!/usr/bin/env node
// A week of writing, folders, and settings on two computers (seeds 3-4).
import { runWeekSeeds } from './helpers/week-two-computers.mjs';

await runWeekSeeds([3, 4], { writeGapSeeds: [3], writeGapMaxMs: 150 });
