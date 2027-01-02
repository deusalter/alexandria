#!/usr/bin/env node
// A week of writing, folders, and settings on two computers (seeds 9-10).
import { runWeekSeeds } from './helpers/week-two-computers.mjs';

await runWeekSeeds([9, 10], { writeGapSeeds: [9], writeGapMaxMs: 150 });
