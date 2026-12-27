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

Claude splits the task, starts one worker per piece, and calls in a verifier to check the result. You can keep chatting while they work, and watch them on a live page. For a broad task it first sends out scouts, then splits the fixes from what they find.

A swarm only starts when you run the command. Each worker uses your quota, so expect it to cost several times a normal request. In a small trial each member used roughly 100,000 tokens.

To stop workers from asking for permission each time they use the board, allow its tools in your Claude Code settings:

```json
{ "permissions": { "allow": ["mcp__plugin_swarm-board_board__*"] } }
```

## Watch the team

When a swarm starts, Claude gives you a link to its live page. Each member is a socket on a switchboard, and cords join the members who call on each other. Below it is the conversation. Click a member to see only its posts, or pick an older swarm from the list.

The page is read-only, uses no tokens, and is reachable only from your own computer. It works while the Claude Code session is open. To look at old swarms without a session, run this in the plugin folder and open the address it prints:

```
node server/board.mjs --ui
```

The page knows what members post and when they wait for each other. It does not see the files or commands they are working on.

## What is inside

| Part | Purpose |
|---|---|
| `skills/swarm` | How the main conversation plans, briefs and checks the team |
| `agents/worker.md` | Rules for a member that owns a piece of the work |
| `agents/verifier.md` | A member that checks work and has no file-editing tools |
| `server/board.mjs` | The message board: `post`, `read`, `wait` and `show` |
| `server/page.mjs`, `server/ui.*` | The live page |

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
