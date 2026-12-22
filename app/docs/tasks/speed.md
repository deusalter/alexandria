# speed

Make Alexandria feel instant, on a laptop, with a real person's archive. You own the measurements and may make small changes anywhere; a large change goes to the thread that owns the file, with your numbers.

| Budget | 10 books | 500 books |
| --- | --- | --- |
| Open to a Library you can use | 0.8 s | 2 s |
| Next chapter on screen | 50 ms | 50 ms |
| Go to another place | 100 ms | 150 ms |
| First search result as you type | 50 ms | 150 ms |
| Memory, server and page together, after ten minutes (private working set) | 300 MB | 600 MB |
| Any graph while it moves, 1920×1080 | 60 frames | 60 frames |
| Processor while nothing moves | under 1% | under 1% |

Memory budgets count private working set (`WorkingSetPrivate` on Windows, as Task Manager shows it) summed across all app processes; report summed total working set (`WorkingSetSize`, which counts shared executable and system DLL pages once per process) beside it so the two numbers are never confused.

1. **Measure first.** One command, `node scripts/bench.mjs`, that prints this table for a given archive in about a minute. Run each measure enough times to give a middle value and a spread. Other threads share this computer, so write down the load, and compare two versions by alternating them, never one after the other.
2. **Then the worst number.** Profile it, fix the cause, measure again, one pull request each with both numbers. Do not trade away looks: nothing may change on screen except speed.
3. **Writing.** Typing in a chapter of 20,000 words, in a manuscript of 300,000: every key on screen within 16 ms, and saving never makes it stutter.
4. **The graph** at 500 books and 5,000 notes: 60 frames, or fewer points drawn, chosen well. At rest or hidden it draws nothing.
5. **Download.** Fonts cut to what is used, nothing shipped twice, no test files or prototypes in the installer.
6. **Keep it.** A check in `npm test` that fails when something becomes clearly slower, built so that a busy computer does not fail it.

Report every number you did not reach, with the reason.
