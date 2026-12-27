# swarm-board

A Claude Code plugin that runs several subagents in parallel on one task and gives them a shared message board, so they can talk to each other instead of passing everything through the main conversation.

## Install

Needs Claude Code and Node.js 20 or newer. There are no packages to install.

```
/plugin marketplace add HossamAbdelraof/swarm-board
/plugin install swarm-board@swarm-board
```

## Use

Workers run with your main session's permission mode and rules, so choose the mode before you start.

```
/swarm-board:swarm add CSV and JSON export to the report page, with tests
```

Claude splits the task, starts one worker per piece, and calls in a verifier to check the result. You can keep chatting while they work. For a broad task it first sends out scouts, then splits the fixes from what they find.

A swarm only starts when you run the command. Each worker uses your quota, so expect it to cost several times a normal request. In a small trial each member used roughly 100,000 tokens.

To stop workers from asking for permission each time they use the board, allow its tools in your Claude Code settings:

```json
{ "permissions": { "allow": ["mcp__plugin_swarm-board_board__*"] } }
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

Early version. The board server has automated tests, and the full flow (scouts, fixes, verifier, waking finished workers) has been tried on one small project. It has not been proven on large ones; please open an issue if something misbehaves.

## License

[MIT](LICENSE)
