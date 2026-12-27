// MCP stdio server: an append-only message board, one JSONL file per swarm.
import { randomUUID } from 'node:crypto';
import { appendFile, mkdir, readFile, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { setTimeout as sleep } from 'node:timers/promises';
import { startPage } from './page.mjs';

const DIR = process.env.SWARM_BOARD_DIR || join(homedir(), '.claude', 'swarm-board');
const POLL_MS = 300;
const NAME = /^[a-z0-9][a-z0-9-]{0,39}$/;

const board = { type: 'string', description: 'Board id the coordinator gave you: lowercase letters, digits, hyphens.' };
const TOOLS = [
  {
    name: 'post',
    description: 'Post a message to the swarm board. Write @name to call on one member, @all for everyone.',
    inputSchema: {
      type: 'object',
      properties: { board, from: { type: 'string', description: 'Your own member name.' }, text: { type: 'string', maxLength: 20000 } },
      required: ['board', 'from', 'text'],
    },
  },
  {
    name: 'read',
    description: 'Read the board, oldest first. With since, returns posts after that number; without it, the latest posts.',
    inputSchema: {
      type: 'object',
      properties: { board, since: { type: 'integer', minimum: 0 }, limit: { type: 'integer', minimum: 1, maximum: 200, description: 'Default 50.' } },
      required: ['board'],
    },
  },
  {
    name: 'wait',
    description: 'Block until another member calls on you (@you or @all) in a post after since, then return every post after since. Use only when you expect an answer soon.',
    inputSchema: {
      type: 'object',
      properties: {
        board,
        me: { type: 'string', description: 'Your own member name.' },
        since: { type: 'integer', minimum: 0, description: 'The last post number you have actually read.' },
        any: { type: 'boolean', description: 'Wake for any post by someone else, not only mentions.' },
        timeout_seconds: { type: 'integer', minimum: 1, maximum: 600, description: 'Default 240.' },
      },
      required: ['board', 'me', 'since'],
    },
  },
  {
    name: 'show',
    description: 'Get the link to a live, read-only web page of this board for the user. It works on this computer while the session is open.',
    inputSchema: { type: 'object', properties: { board }, required: ['board'] },
  },
];

function checkName(value, field) {
  if (typeof value !== 'string' || !NAME.test(value)) throw new Error(`${field} must be 1-40 lowercase letters, digits or hyphens`);
  return value;
}

function checkInt(value, field, min, max, fallback) {
  if (value === undefined && fallback !== undefined) return fallback;
  if (!Number.isInteger(value) || value < min || value > max) throw new Error(`${field} must be an integer from ${min} to ${max}`);
  return value;
}

const fileOf = (id) => join(DIR, `${checkName(id, 'board')}.jsonl`);

async function load(file) {
  let raw;
  try {
    raw = await readFile(file, 'utf8');
  } catch (e) {
    if (e.code === 'ENOENT') return [];
    throw e;
  }
  // The piece after the last newline is empty or a write still in progress.
  return raw.split('\n').slice(0, -1).map((line, i) => {
    try {
      return { ...JSON.parse(line), seq: i + 1 };
    } catch {
      return { seq: i + 1, at: '', from: '?', text: '(unreadable post)' };
    }
  });
}

const callsOn = (text, name) =>
  [...text.matchAll(/(?<![\w@.-])@([a-z0-9][a-z0-9-]*)/gi)].some(([, who]) => [name, 'all'].includes(who.toLowerCase().replace(/-+$/, '')));

function show(posts, limit) {
  if (!posts.length) return 'No posts.';
  const page = posts.slice(0, limit);
  const more = posts.length - page.length;
  return page.map((p) => `#${p.seq} ${p.at} ${p.from}: ${p.text}`).join('\n\n') + (more ? `\n\n${more} more: read with since=${page.at(-1).seq}` : '');
}

const sizeOf = (file) => stat(file).then((s) => s.size, (e) => { if (e.code === 'ENOENT') return 0; throw e; });

// Members of each board that are blocked in wait right now, in this process.
const waiting = new Map();
let page;
const openPage = (port) => (page ??= startPage({ dir: DIR, port, load: (id) => load(fileOf(id)), isBoard: (id) => NAME.test(id), waiting: (id) => [...(waiting.get(id)?.values() ?? [])] }));

const HANDLERS = {
  async post({ board, from, text }) {
    const file = fileOf(board);
    checkName(from, 'from');
    if (from === 'all') throw new Error('"all" is reserved');
    if (typeof text !== 'string' || !text.trim() || text.length > 20000) throw new Error('text must be 1 to 20000 characters');
    await mkdir(DIR, { recursive: true });
    const id = randomUUID();
    await appendFile(file, JSON.stringify({ id, at: new Date().toISOString(), from, text }) + '\n', { mode: 0o600 });
    return `Posted #${(await load(file)).find((p) => p.id === id).seq}`;
  },

  async read({ board, since, limit }) {
    const file = fileOf(board);
    const max = checkInt(limit, 'limit', 1, 200, 50);
    const posts = await load(file);
    if (since === undefined) return show(posts.slice(-max), max);
    const from = checkInt(since, 'since', 0, Number.MAX_SAFE_INTEGER);
    return show(posts.filter((p) => p.seq > from), max);
  },

  async wait({ board, me, since, any, timeout_seconds }, signal) {
    const file = fileOf(board);
    checkName(me, 'me');
    checkInt(since, 'since', 0, Number.MAX_SAFE_INTEGER);
    const deadline = Date.now() + 1000 * checkInt(timeout_seconds, 'timeout_seconds', 1, 600, 240);
    let seen = -1;
    const key = Symbol(me);
    if (!waiting.has(board)) waiting.set(board, new Map());
    waiting.get(board).set(key, me);
    try {
      for (;;) {
        const size = await sizeOf(file);
        if (size !== seen) {
          seen = size;
          const fresh = (await load(file)).filter((p) => p.seq > since);
          if (fresh.some((p) => p.from !== me && (any || callsOn(p.text, me)))) return show(fresh, 50);
        }
        if (Date.now() >= deadline) return 'Nobody called on you yet. Carry on with other work, or finish your turn and say what you are waiting for.';
        await sleep(POLL_MS, undefined, { signal });
      }
    } finally {
      waiting.get(board).delete(key);
    }
  },

  async show({ board }) {
    checkName(board, 'board');
    return `${await openPage()}/#${board}`;
  },
};

const running = new Map();
const send = (msg) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...msg }) + '\n');

async function handle({ id, method, params = {} }) {
  if (method === 'notifications/cancelled') running.get(params.requestId)?.abort();
  if (id === undefined) return;
  if (method === 'initialize') {
    return send({ id, result: { protocolVersion: params.protocolVersion ?? '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'swarm-board', version: '0.3.0' } } });
  }
  if (method === 'ping') return send({ id, result: {} });
  if (method === 'tools/list') return send({ id, result: { tools: TOOLS } });
  if (method !== 'tools/call' || !Object.hasOwn(HANDLERS, params.name)) return send({ id, error: { code: -32601, message: 'Unknown method or tool' } });

  const abort = new AbortController();
  running.set(id, abort);
  try {
    const text = await HANDLERS[params.name](params.arguments ?? {}, abort.signal);
    send({ id, result: { content: [{ type: 'text', text }] } });
  } catch (e) {
    if (!abort.signal.aborted) send({ id, result: { content: [{ type: 'text', text: `Error: ${e.message}` }], isError: true } });
  } finally {
    running.delete(id);
  }
}

if (process.argv[2] === '--ui') {
  console.log(await openPage(Number(process.argv[3]) || 0));
} else {
  const input = createInterface({ input: process.stdin });
  input.on('line', (line) => {
    let msg;
    try {
      msg = JSON.parse(line);
    } catch {
      return send({ id: null, error: { code: -32700, message: 'Parse error' } });
    }
    handle(msg);
  });
  input.on('close', () => process.exit(0));
}
