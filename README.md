# swarm-board

A Claude Code plugin that runs several subagents in parallel on one task and gives them a shared message board, so they can talk to each other instead of passing everything through the main conversation.

## Install

Needs Claude Code and Node.js 20 or newer. There are no packages to install.

```
/plugin marketplace add HossamAbdelraof/swarm-board
/plugin install swarm-board@swarm-board
```

## Use

```
/swarm-board:swarm add CSV and JSON export to the report page, with tests
```

Claude splits the task, starts one worker per piece, and calls in a verifier to check the result. You can keep chatting while they work. If the task does not split, it says so and works normally.

A swarm only starts when you run the command. Each worker uses your quota, so expect it to cost several times a normal request.

To stop workers from asking for permission each time they use the board, allow its tools in your Claude Code settings:

```json
{ "permissions": { "allow": ["mcp__plugin_swarm-board_board"] } }
```

## What is inside

| Part | Purpose |
|---|---|
| `skills/swarm` | How the main conversation plans, briefs and checks the team |
| `agents/worker.md` | Rules for a member that owns a piece of the work |
| `agents/verifier.md` | A member that checks work and has no file-editing tools |
| `server/board.mjs` | The message board: `post`, `read` and `wait` |

## Good to know

- Boards are plain text files in `~/.claude/swarm-board` (set `SWARM_BOARD_DIR` to move them). They are never deleted automatically and never leave your machine. Do not put secrets in a brief.
- Member names are not verified. The board is for cooperating agents on one machine, not a security boundary.
- A worker that has finished does not see new posts until the coordinator wakes it.

## Develop

```
node --test server/
claude --plugin-dir .
```

## Status

Early version. The board server has automated tests, and its worker rules were tried with two live subagents. The full `/swarm-board:swarm` flow has not been tested end to end yet; please open an issue if something misbehaves.

## License

[MIT](LICENSE)
