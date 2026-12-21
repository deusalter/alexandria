# How each area works

You own one area of `app/docs/ROADMAP.md`. Read `AGENTS.md` first; it is binding.

- You are the lead of your area. Split it into pull requests in the order that gives the person something useful soonest, and merge each one before starting the next that depends on it. For parts that do not touch the same files, start helpers with your own subagent tool or `delegate_task` (model `gemini-4-neon`), each in its own worktree. Three at once at most.
- Decide for yourself. Ask the lead thread only when two areas disagree or the owner has to choose.
- Finished means: used by you in the running app the way a real person would, on real books and on an empty archive, with bad input as well as good. "Tests pass" is the start of that, not the end.
- Real agent calls (Claude Code, Codex, Antigravity command lines) cost the owner money: a handful for proving a feature, a recorded stand-in for everything automated.
- Report once, when your area is done or truly stuck, with `t3_thread_send` to thread `693b507f-0e45-40e5-b0b1-6d31a72e2b5c`: merged pull requests, what a person can now do, what is not done, what worried you. Under 250 words. Do not send progress notes.
- The internet on this machine goes off at 01:30 local time. By 01:00 everything is merged, or pushed as a draft pull request that says what is left. `master` must work at every moment.
