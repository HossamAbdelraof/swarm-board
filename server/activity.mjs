// What each member is doing, read from the subagent logs Claude Code keeps on this computer.
// The log format is not a public interface, so anything unexpected is skipped and the page falls back to posts alone.
import { open, readdir, readFile, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, join } from 'node:path';

const ROOT = join(process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude'), 'projects');
const RESCAN_MS = 5000;
const THINKING_MS = 3 * 60000; // Quiet for this long between steps still counts as working.
const LONGEST_COMMAND_MS = 12 * 60000; // A step open longer than this belongs to a session that was closed.

const KINDS = { Edit: 'edit', Write: 'edit', NotebookEdit: 'edit', Read: 'read', Grep: 'read', Glob: 'read', Bash: 'run', PowerShell: 'run' };
const short = (text, max = 90) => { const line = String(text).trim().split('\n')[0]; return line.length > max ? `${line.slice(0, max - 1)}…` : line; };

// Plain words for common programs, otherwise the program itself: "cd x && sleep 5; cargo test --all" becomes "Running cargo test".
const PLAIN = { cat: 'Reading files', head: 'Reading files', tail: 'Reading files', less: 'Reading files', ls: 'Looking through folders', find: 'Looking for files', grep: 'Searching the code', rg: 'Searching the code', sed: 'Reading files', awk: 'Reading files', wc: 'Counting lines', until: 'Waiting for a command', while: 'Waiting for a command', for: 'Running a loop of commands' };

function programOf(command) {
  const part = command.split(/&&|\|\||[;|\n]/).map((p) => p.trim().replace(/^(\w+=("[^"]*"|'[^']*'|\S*)\s*)+/, '').replace(/^timeout\s+\S+\s+/, '')).find((p) => p && !/^(cd|sleep|export|set|mkdir|echo)\b/.test(p)) ?? command.trim();
  const [program = 'a command', verb = ''] = part.split(/\s+/);
  const plain = PLAIN[program];
  if (plain) return plain;
  if (!/^[\w./\\:"'~-]+$/.test(program)) return 'Running a command';
  return `Running ${basename(program.replace(/["']/g, '').replaceAll('\\', '/'))}${/^[a-z][a-z-]*$/.test(verb) ? ` ${verb}` : ''}`;
}

function describe(name, input) {
  const boardTool = name.match(/swarm-board_board__(\w+)$/)?.[1];
  if (boardTool) return { wait: ['wait', 'Waiting on the board'], post: ['board', 'Posting to the board'], show: ['board', 'Opening the page'] }[boardTool] ?? ['board', 'Reading the board'];
  const file = input.file_path ?? input.notebook_path;
  const kind = KINDS[name] ?? 'other';
  if (kind === 'edit') return [kind, `Editing ${basename(String(file).replaceAll('\\', '/'))}`, String(file).replaceAll('\\', '/')];
  if (kind === 'read') return [kind, file ? `Reading ${basename(String(file).replaceAll('\\', '/'))}` : `Searching for ${short(input.pattern ?? '', 40)}`];
  if (kind === 'run') {
    const command = String(input.command ?? '');
    const writes = /\bsed -i|\bcat\s*>|\btee\s|Set-Content|Out-File/.test(command);
    return [writes ? 'edit' : kind, input.description ? short(input.description) : writes ? 'Editing files from the shell' : programOf(command)];
  }
  return [kind, `Using ${name.split('__').at(-1).replaceAll('_', ' ')}`];
}

class Log {
  constructor(path) { Object.assign(this, { path, offset: 0, rest: Buffer.alloc(0), steps: [], open: new Map(), board: null, name: null, ended: false, first: null, last: null }); }

  async refresh() {
    const { size, mtimeMs } = await stat(this.path);
    this.touched = mtimeMs;
    if (size > this.offset) {
      const file = await open(this.path);
      try {
        const chunk = Buffer.alloc(size - this.offset);
        const { bytesRead } = await file.read(chunk, 0, chunk.length, this.offset);
        this.offset += bytesRead;
        const data = Buffer.concat([this.rest, chunk.subarray(0, bytesRead)]);
        const end = data.lastIndexOf(10) + 1;
        this.rest = data.subarray(end);
        for (const line of data.toString('utf8', 0, end).split('\n')) if (line) this.take(line);
      } finally {
        await file.close();
      }
    }
    this.meta = JSON.parse(await readFile(this.path.replace(/\.jsonl$/, '.meta.json'), 'utf8'));
  }

  take(line) {
    let row;
    try { row = JSON.parse(line); } catch { return; }
    if (!row?.timestamp || !['user', 'assistant'].includes(row.type)) return;
    const { content, stop_reason: stop } = row.message ?? {};
    const at = row.timestamp;
    this.first ??= at;
    this.last = at;
    if (row.type === 'user' && !this.name) {
      const brief = typeof content === 'string' ? content : content?.find?.((b) => b.type === 'text')?.text;
      this.name = brief?.match(/(?:member name(?: is)?\W{0,6}|\byou are (?:member )?[`"'@*]{1,3})([a-z0-9][a-z0-9-]*)/i)?.[1].toLowerCase() ?? null;
    }
    if (row.type === 'assistant') this.ended = stop === 'end_turn';
    for (const block of Array.isArray(content) ? content : []) {
      if (block.type === 'tool_use') {
        const input = block.input ?? {};
        if (block.name.includes('swarm-board_board__')) {
          this.board ??= input.board;
          this.said ??= input.from ?? input.me;
        }
        if (block.name === 'SubagentHandback') { this.ended = true; continue; }
        const [kind, what, file] = describe(block.name, input);
        const step = { at, end: null, kind, what, file };
        this.steps.push(step);
        this.open.set(block.tool_use_id ?? block.id, step);
      } else if (block.type === 'tool_result') {
        const step = this.open.get(block.tool_use_id);
        if (step) { step.end = at; step.failed = block.is_error || undefined; this.open.delete(block.tool_use_id); }
      }
    }
  }

  // Tools can run side by side; show the most telling one.
  get current() {
    const open = [...this.open.values()];
    return open.findLast((s) => s.kind !== 'other') ?? open.at(-1);
  }

  get state() {
    const quiet = Date.now() - this.touched;
    const step = this.current;
    if (this.ended && !step) return 'finished';
    if (step && quiet < LONGEST_COMMAND_MS) return step.kind === 'wait' ? 'waiting' : 'working';
    return quiet < THINKING_MS ? 'working' : 'stopped';
  }

  view() {
    const { state } = this;
    const step = this.current;
    return {
      name: this.said ?? this.meta.name ?? this.name,
      role: this.meta.agentType.split(':').at(-1),
      job: this.meta.description ?? '',
      state,
      now: state === 'working' ? (step?.what ?? 'Thinking') : state === 'waiting' ? 'Waiting for an answer' : null,
      first: this.first, last: this.last,
      steps: this.steps,
    };
  }
}

const logs = new Map();
let scanned = 0;
const list = (dir) => readdir(dir, { withFileTypes: true }).catch(() => []);

async function scan() {
  if (Date.now() - scanned < RESCAN_MS) return;
  scanned = Date.now();
  await Promise.all((await list(ROOT)).filter((p) => p.isDirectory()).map(async (project) => {
    const sessions = (await list(join(ROOT, project.name))).filter((s) => s.isDirectory());
    await Promise.all(sessions.map(async (session) => {
      const dir = join(ROOT, project.name, session.name, 'subagents');
      for (const { name } of await list(dir)) {
        const path = join(dir, name.replace(/\.meta\.json$/, '.jsonl'));
        if (!name.endsWith('.meta.json') || logs.has(path)) continue;
        const meta = await readFile(join(dir, name), 'utf8').catch(() => '');
        logs.set(path, /"agentType"\s*:\s*"swarm-board:/.test(meta) ? new Log(path) : null);
      }
    }));
  }));
}

let queue = Promise.resolve();
// One refresh at a time, or two requests would read the same new lines twice.
export const activityOf = (board) => (queue = queue.then(() => read(board), () => read(board)));

async function read(board) {
  await scan();
  const found = [];
  for (const log of logs.values()) {
    if (!log || (log.board && log.board !== board)) continue;
    try { await log.refresh(); } catch { continue; }
    if (log.board === board) found.push(log);
  }
  const views = found.map((log) => log.view()).filter((v) => v.name).sort((a, b) => (a.first < b.first ? -1 : 1));
  return { rev: found.map((log, i) => `${log.offset}${views[i]?.state}`).join(), agents: views };
}
