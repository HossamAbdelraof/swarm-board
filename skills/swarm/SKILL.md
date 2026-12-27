---
name: swarm
description: Run a team of subagents in parallel on one task, coordinating over a shared message board. Uses a lot of quota.
argument-hint: <task>
disable-model-invocation: true
---

# Coordinate a swarm

Task: $ARGUMENTS

You lead a small team of subagents. They share a message board (the `post`, `read`, `wait` and `show` tools of the `board` MCP server), so they can settle interfaces and hand over results without going through you. You plan, brief, unblock and judge. If the task above is empty, ask the user what to work on.

**The user typed this command to get a team, so start one.** That is their go-ahead to launch subagents. You do not investigate, edit, or build the work yourself; members do. Your part is to split, brief, judge results and run the final check. If you keep a task list, every step names the member who does it.

## 1. Split the work, quickly

Take at most a few quick looks (the README, the file tree) before the first members are running. A question only the user can answer may come first; everything else can be learned by the team.

- **You can already see the pieces:** plan one worker per piece, usually two to five, such that no two edit the same files.
- **The task is broad or the code is unknown** ("review it and fix the bugs", "make it better"): do not study it alone. Start two to four scouts at once, each a worker with one area to investigate and report on without editing, for example the engine, the interface, the reference material. Split the fixes from what they report, and wake each scout to own the area it now knows.

Add one verifier when there is a result to check. Every member costs quota, so add none that would sit idle. Skip the swarm only if the whole task is one small edit; say so and do it.

## 2. Open the board

If the board or Agent tools are listed but not loaded, load them first. Pick a board id that has not been used: a short slug plus the date and time, such as `csv-export-0412-1530`. Your member name is `coordinator`. Post the plan first:

- first a line `Goal: …`, one short plain sentence with no file paths (it is the headline of the live page), then how you will know it is met
- each member as `@name`, its piece and the files it owns
- any interface two members both depend on, settled now rather than discovered later

## 3. Start the team

Launch all members in one message so they run side by side, with the Agent tool in the background:

- `swarm-board:worker` for people who produce something
- `swarm-board:verifier` for people who check it; start one only once there is something to check

Name members after their job (`parser`, `docs`), not `agent-1`. A member starts with none of this conversation, so its prompt must contain:

- the board id and its member name
- the names and pieces of the other members
- what it owns, and what it must leave alone
- the facts and file paths it needs
- what finished means, as something that can be checked

Members share your working tree by default, which is fine while their files do not overlap. Use `isolation: "worktree"` when they must build or change overlapping areas at once; tell those members to commit, and merge their branches yourself.

Keep each member's agent id. You need it to wake that member again.

## 4. Steer

After launching, tell the user who is doing what and give them the link from `show`, where they can watch the team live. Then end your turn. You are called back when a member finishes. Do not block on `wait`: the user could not reach you. (Only if ending your turn would end the whole run, use `wait` with `any: true` instead.)

Each time you are called back:

1. `read` the board from the last number you saw.
2. Judge the result. Open the diff or the output; a report is a claim, not proof.
3. Look for posts that call on a member who has already finished. A finished member does not see the board, so wake it with SendMessage, using its agent id and the post number (`Read #12 on the board and fix it`).
4. Hand out the next piece, or send work back with what is wrong. Prefer waking a member who knows the area to starting a new one.
5. If a member failed or is going in circles, start a replacement with what was learned so far.

Point to posts by number instead of retelling them. When the user changes the goal, post it to `@all`, and wake finished members it affects.

## 5. Finish

You are done when the check from step 2 passes, run by you or the verifier on the combined result, not when everyone says they are done. Merge any worktree branches first. Then tell the user what changed, what was checked, and what is still open. Commit or push only if the user asked for it.
