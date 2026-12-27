import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { appendFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { get } from 'node:http';
import { createInterface } from 'node:readline';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';

let dir;
const servers = [];

function start() {
  const proc = spawn(process.execPath, [fileURLToPath(new URL('./board.mjs', import.meta.url))], {
    env: { ...process.env, SWARM_BOARD_DIR: dir, CLAUDE_CONFIG_DIR: dir }, stdio: ['pipe', 'pipe', 'inherit'],
  });
  servers.push(proc);
  const pending = new Map();
  let next = 1;
  createInterface({ input: proc.stdout }).on('line', (l) => { const m = JSON.parse(l); pending.get(m.id)?.(m); });
  const write = (m) => proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...m }) + '\n');
  const rpc = (method, params) => new Promise((done) => { const id = next++; pending.set(id, done); write({ id, method, params }); });
  const call = async (name, args) => { const { result } = await rpc('tools/call', { name, arguments: args }); return { text: result.content[0].text, isError: !!result.isError }; };
  return { rpc, call };
}

let a, b;
before(async () => { dir = await mkdtemp(join(tmpdir(), 'swarm-board-')); a = start(); b = start(); });
after(async () => {
  await Promise.all(servers.map((p) => new Promise((done) => { p.on('exit', done); p.stdin.end(); })));
  await rm(dir, { recursive: true, force: true });
});

test('handshake lists the tools', async () => {
  assert.equal((await a.rpc('initialize', { protocolVersion: '2025-06-18' })).result.protocolVersion, '2025-06-18');
  assert.deepEqual((await a.rpc('tools/list')).result.tools.map((t) => t.name), ['post', 'read', 'wait', 'show']);
  assert.equal((await a.rpc('tools/call', { name: 'constructor' })).error.code, -32601);
});

test('a wait sleeps through chatter and wakes on a mention, across processes', async () => {
  let woke = false;
  const waiting = b.call('wait', { board: 'w', me: 'docs', since: 0, timeout_seconds: 20 }).then((r) => { woke = true; return r; });
  await a.call('post', { board: 'w', from: 'parser', text: 'mail me@docs.io, or @docs-2' });
  await new Promise((r) => setTimeout(r, 900));
  assert.equal(woke, false);
  await a.call('post', { board: 'w', from: 'parser', text: '@docs, API is ready' });
  const { text } = await waiting;
  assert.match(text, /#1 [\s\S]*#2 .*@docs, API is ready/);
});

test('own posts do not wake you, and a quiet wait times out', async () => {
  await a.call('post', { board: 'q', from: 'docs', text: '@all starting' });
  assert.match((await a.call('wait', { board: 'q', me: 'docs', since: 0, timeout_seconds: 1 })).text, /Nobody called/);
});

test('concurrent posts from two processes all get their own number', async () => {
  const posts = Array.from({ length: 40 }, (_, i) => (i % 2 ? a : b).call('post', { board: 'c', from: 'x', text: `m${i}` }));
  const seqs = (await Promise.all(posts)).map((r) => Number(r.text.match(/#(\d+)/)[1]));
  assert.deepEqual(seqs.sort((x, y) => x - y), Array.from({ length: 40 }, (_, i) => i + 1));
  const page = (await a.call('read', { board: 'c', since: 10, limit: 5 })).text;
  assert.match(page, /^#11 [\s\S]*#15 [\s\S]*25 more: read with since=15$/);
});

test('bad input is refused', async () => {
  for (const args of [{ board: '../evil', from: 'x', text: 'hi' }, { board: 'ok', from: 'all', text: 'hi' }, { board: 'ok', from: 'x', text: ' ' }]) {
    assert.equal((await a.call('post', args)).isError, true);
  }
});

test('the page serves posts and who is waiting, and refuses other hosts and paths', async () => {
  await a.call('post', { board: 'p', from: 'coordinator', text: '<b>@docs</b> start' });
  const link = new URL((await a.call('show', { board: 'p' })).text);
  assert.equal(link.hash, '#p');
  const waiting = a.call('wait', { board: 'p', me: 'docs', since: 1, timeout_seconds: 20 });
  await new Promise((r) => setTimeout(r, 100));
  const board = await (await fetch(new URL('/api/board/p', link))).json();
  assert.deepEqual([board.posts[0].text, board.waiting], ['<b>@docs</b> start', ['docs']]);
  await a.call('post', { board: 'p', from: 'cli', text: '@docs go' });
  await waiting;
  const later = await (await fetch(new URL('/api/board/p?since=1', link))).json();
  assert.deepEqual([later.posts.map((p) => p.seq), later.waiting], [[2], []]);
  assert.ok((await (await fetch(new URL('/api/boards', link))).json()).some((b) => b.id === 'p'));
  assert.match(await (await fetch(link)).text(), /<!doctype html>/i);

  const status = (path, host) => new Promise((done) => get({ port: link.port, host: '127.0.0.1', path, headers: { host } }, (r) => { r.resume(); done(r.statusCode); }));
  assert.equal(await status('/api/boards', 'evil.example'), 403);
  assert.equal(await status('/api/board/..%2fsecret', link.host), 404);
  assert.equal(await status('/board.mjs', link.host), 404);
  assert.equal((await fetch(link, { method: 'POST' })).status, 405);
});

test('the page shows what a member is doing, from its log', async () => {
  const logs = join(dir, 'projects', 'demo', 'session', 'subagents');
  const at = (sec) => new Date(Date.now() - 60000 + sec * 1000).toISOString();
  const row = (type, sec, content, stop_reason) => `${JSON.stringify({ type, timestamp: at(sec), message: { content, stop_reason } })}\n`;
  const use = (id, name, input) => [{ type: 'tool_use', id, name, input }];
  const log = join(logs, 'agent-1.jsonl');
  await mkdir(logs, { recursive: true });
  await writeFile(join(logs, 'agent-1.meta.json'), JSON.stringify({ agentType: 'swarm-board:worker', description: 'Write docs' }));
  await writeFile(join(logs, 'agent-2.meta.json'), JSON.stringify({ agentType: 'general-purpose' }));
  await writeFile(log, row('user', 0, 'Board id: act. Your member name: docs.')
    + row('assistant', 1, use('a', 'mcp__plugin_swarm-board_board__read', { board: 'act' })) + row('user', 2, [{ type: 'tool_result', tool_use_id: 'a' }])
    + 'not json\n'
    + row('assistant', 3, use('b', 'Edit', { file_path: 'C:\\\\x\\\\guide.md' })) + row('user', 4, [{ type: 'tool_result', tool_use_id: 'b' }])
    + row('assistant', 5, use('c', 'Bash', { command: 'cd /x && timeout 60 cargo test --all' })));
  // Server b has not looked for logs yet; a would wait for its next rescan.
  const link = (await b.call('show', { board: 'act' })).text;
  const look = async (rev = '') => (await fetch(new URL(`/api/board/act?rev=${encodeURIComponent(rev)}`, link))).json();

  let seen = await look();
  assert.equal(seen.agents.length, 1);
  assert.deepEqual([seen.agents[0].name, seen.agents[0].role, seen.agents[0].state, seen.agents[0].now], ['docs', 'worker', 'working', 'Running cargo test']);
  assert.match(seen.agents[0].steps[1].what, /^Editing guide\.md$/);
  assert.equal((await look(seen.rev)).agents, undefined);

  // A line arriving in two pieces is read once it is whole.
  const next = row('user', 6, [{ type: 'tool_result', tool_use_id: 'c' }]) + row('assistant', 7, use('d', 'mcp__plugin_swarm-board_board__wait', { board: 'act', me: 'docs', since: 0 }));
  await appendFile(log, next.slice(0, -20));
  assert.equal((await look()).agents[0].steps.length, 3);
  await appendFile(log, next.slice(-20));
  assert.equal((await look()).agents[0].state, 'waiting');
  await appendFile(log, row('user', 8, [{ type: 'tool_result', tool_use_id: 'd' }]) + row('assistant', 9, [{ type: 'text', text: 'All done' }], 'end_turn'));
  assert.equal((await look()).agents[0].state, 'finished');
});
