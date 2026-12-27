// Read-only web page for the boards, reachable from this computer only.
import { readdir, readFile, stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { activityOf } from './activity.mjs';

const FILES = {
  '/': ['ui.html', 'text/html'],
  '/ui.css': ['ui.css', 'text/css'],
  '/ui.js': ['ui.js', 'text/javascript'],
};

async function listBoards(dir, isBoard) {
  const names = await readdir(dir).catch((e) => { if (e.code === 'ENOENT') return []; throw e; });
  const ids = names.filter((n) => n.endsWith('.jsonl')).map((n) => n.slice(0, -6)).filter(isBoard);
  const boards = await Promise.all(ids.map(async (id) => ({ id, at: (await stat(join(dir, `${id}.jsonl`))).mtime })));
  return boards.sort((a, b) => b.at - a.at);
}

export async function startPage({ dir, port = 0, load, isBoard, waiting }) {
  async function answer(url) {
    if (url.pathname === '/api/boards') return ['application/json', JSON.stringify(await listBoards(dir, isBoard))];
    const id = url.pathname.match(/^\/api\/board\/([^/]+)$/)?.[1];
    if (id && isBoard(id)) {
      const since = Number(url.searchParams.get('since')) || 0;
      const posts = (await load(id)).filter((p) => p.seq > since).map(({ seq, at, from, text }) => ({ seq, at, from, text }));
      const { rev, agents } = await activityOf(id);
      return ['application/json', JSON.stringify({ posts, waiting: waiting(id), rev, agents: rev === url.searchParams.get('rev') ? undefined : agents })];
    }
    if (!Object.hasOwn(FILES, url.pathname)) return null;
    const [file, type] = FILES[url.pathname];
    return [type, await readFile(new URL(file, import.meta.url))];
  }

  const server = createServer(async (req, res) => {
    const reply = (status, type, body) => res.writeHead(status, {
      'content-type': `${type}; charset=utf-8`,
      'cache-control': 'no-store',
      'content-security-policy': "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src data:; base-uri 'none'; form-action 'none'",
      'x-content-type-options': 'nosniff',
      'cross-origin-resource-policy': 'same-origin',
    }).end(body);
    // A foreign Host means another website is pointing its own name at this port.
    if (!/^(127\.0\.0\.1|localhost):\d+$/.test(req.headers.host ?? '')) return reply(403, 'text/plain', 'Forbidden');
    if (req.method !== 'GET') return reply(405, 'text/plain', 'Read-only');
    try {
      const found = await answer(new URL(req.url, 'http://localhost'));
      return found ? reply(200, ...found) : reply(404, 'text/plain', 'Not found');
    } catch (e) {
      return reply(500, 'text/plain', e.message);
    }
  });
  await new Promise((done, fail) => server.once('error', fail).listen(port, '127.0.0.1', done));
  return `http://127.0.0.1:${server.address().port}`;
}
