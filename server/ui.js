const $ = (id) => document.getElementById(id);
const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text !== undefined) n.textContent = text; return n; };
const svg = (tag, attrs) => { const n = document.createElementNS('http://www.w3.org/2000/svg', tag); for (const k in attrs) n.setAttribute(k, attrs[k]); return n; };
const calm = matchMedia('(prefers-reduced-motion: reduce)');

// Same rule the server uses to decide whom a post calls on.
const MENTION = /(?<![\w@.-])@([a-z0-9][a-z0-9-]*)/gi;
const mentions = (text) => [...new Set([...text.matchAll(MENTION)].map((m) => m[1].toLowerCase().replace(/-+$/, '')))];
const markOf = (text) => text.match(/^(done|verdict)\b/i)?.[1].toLowerCase();

let board, posts, waiting, members, filter, generation = 0;

function ago(at) {
  const min = Math.floor((Date.now() - new Date(at)) / 60000);
  if (min < 1) return 'just now';
  if (min < 60) return `${min} min ago`;
  if (min < 1440) return `${Math.floor(min / 60)} h ago`;
  return new Date(at).toLocaleDateString();
}

function findMembers() {
  // A name nobody has used counts only when the coordinator calls it, since posts also contain things like @types.
  const names = [...posts.map((p) => p.from), ...waiting, ...posts.filter((p) => p.from === 'coordinator').flatMap((p) => mentions(p.text))];
  for (const name of names) if (name !== 'all' && name !== '?' && !members.has(name)) members.set(name, null);
  if (members.has('coordinator')) members = new Map([['coordinator', null], ...members]);
  let next = 0;
  for (const name of members.keys()) members.set(name, name === 'coordinator' ? '--m0' : `--m${(next++ % 8) + 1}`);
}

const paint = (node, name) => { node.style.setProperty('--c', `var(${members.get(name) ?? '--m0'})`); return node; };

function stateOf(name) {
  const last = posts.findLast((p) => p.from === name);
  const call = posts.findLast((p) => p.from !== name && p.seq > (last?.seq ?? 0) && mentions(p.text).includes(name));
  if (waiting.includes(name)) return ['Waiting for an answer', 'active'];
  if (call) return [`Called in #${call.seq}, no reply yet`, 'called'];
  if (!last) return ['No posts yet', ''];
  const mark = markOf(last.text);
  if (mark) return [`${mark === 'done' ? 'Reported done' : 'Gave a verdict'}, ${ago(last.at)}`, ''];
  return [`Posted ${ago(last.at)}`, Date.now() - new Date(last.at) < 5 * 60000 ? 'active' : ''];
}

function drawMembers() {
  const box = $('members');
  for (const name of members.keys()) {
    let node = [...box.children].find((n) => n.dataset.name === name);
    if (!node) {
      node = el('button', 'member');
      node.type = 'button';
      node.dataset.name = name;
      node.append(el('span', 'name', name), el('span', 'state'), el('span', 'socket'));
      node.addEventListener('click', () => setFilter(filter === name ? null : name));
    }
    const [text, cls] = stateOf(name);
    node.className = `member ${cls}`;
    node.setAttribute('aria-pressed', filter === name);
    const state = node.querySelector('.state');
    if (state.textContent !== text) state.textContent = text;
    paint(node, name);
    if (box.children[[...members.keys()].indexOf(name)] !== node) box.insertBefore(node, box.children[[...members.keys()].indexOf(name)] ?? null);
  }
}

function drawCords(fresh = []) {
  const box = $('cords');
  const origin = box.getBoundingClientRect();
  const plug = (name) => {
    const r = [...$('members').children].find((n) => n.dataset.name === name).querySelector('.socket').getBoundingClientRect();
    return [r.left + r.width / 2 - origin.left, r.top + r.height / 2 - origin.top];
  };
  const pairs = new Map();
  for (const p of posts) {
    for (const to of mentions(p.text)) {
      if (to === p.from || !members.has(to) || !members.has(p.from)) continue;
      const key = [p.from, to].sort().join(' ');
      pairs.set(key, { count: (pairs.get(key)?.count ?? 0) + 1, from: p.from, to, seq: p.seq });
    }
  }
  const lastSeq = Math.max(0, ...[...pairs.values()].map((c) => c.seq));
  const freshSeqs = new Set(fresh.map((p) => p.seq));
  box.replaceChildren(...[...pairs.values()].sort((a, b) => a.seq - b.seq).flatMap(({ count, from, to, seq }) => {
    const [x1, y1] = plug(from), [x2, y2] = plug(to);
    const sag = Math.min(box.clientHeight * 1.45, 50 + Math.abs(x2 - x1) * 0.22);
    const path = paint(svg('path', { d: `M${x1} ${y1} C${x1} ${y1 + sag} ${x2} ${y2 + sag} ${x2} ${y2}`, 'stroke-width': 2 + Math.min(count, 6) }), from);
    path.classList.toggle('last', filter ? [from, to].includes(filter) : seq === lastSeq);
    path.classList.toggle('dim', !!filter && ![from, to].includes(filter));
    if (!freshSeqs.has(seq) || calm.matches) return [path];
    const dot = paint(svg('circle', { r: 6 }), from);
    const start = performance.now();
    const length = path.getTotalLength();
    const step = (now) => {
      const t = Math.min((now - start) / 1100, 1);
      const at = path.getPointAtLength(length * t);
      dot.setAttribute('cx', at.x); dot.setAttribute('cy', at.y);
      if (t < 1) requestAnimationFrame(step); else dot.remove();
    };
    requestAnimationFrame(step);
    return [path, dot];
  }));
}

function richText(text) {
  const box = el('div', 'text');
  // Posts often open with a Latin @name or `code`, which would fool dir="auto" for Arabic or Hebrew.
  const letter = text.replace(/`[^`\n]+`/g, '').replace(MENTION, '').match(/\p{L}/u)?.[0];
  box.dir = letter && /[\p{Script=Arabic}\p{Script=Hebrew}]/u.test(letter) ? 'rtl' : 'ltr';
  const add = (part) => {
    let at = 0;
    for (const m of part.matchAll(/(?<![\w@.-])@[a-z0-9][a-z0-9-]*|(?<![\w&/])#\d+\b/gi)) {
      const name = m[0].slice(1).toLowerCase().replace(/-+$/, '');
      const isRef = m[0][0] === '#';
      if (isRef ? !(+name >= 1 && +name <= posts.at(-1).seq) : !members.has(name)) continue;
      box.append(part.slice(at, m.index));
      const link = el('button', isRef ? 'ref' : 'mention', m[0]);
      link.type = 'button';
      link.dir = 'ltr';
      if (!isRef) paint(link, name);
      link.addEventListener('click', () => (isRef ? goTo(+name) : setFilter(name)));
      box.append(link);
      at = m.index + m[0].length;
    }
    box.append(part.slice(at));
  };
  text.split(/`([^`\n]+)`/).forEach((part, i) => (i % 2 ? box.append(el('code', '', part)) : add(part)));
  return box;
}

function postNode(p) {
  const node = paint(el('li', 'post'), p.from);
  node.id = `post-${p.seq}`;
  const meta = el('div', 'meta');
  const time = el('time', '', new Date(p.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }));
  time.dateTime = p.at;
  time.title = new Date(p.at).toLocaleString();
  meta.append(el('span', 'who', p.from), `#${p.seq} `, time);
  const body = el('div');
  const mark = markOf(p.text);
  if (mark) body.append(el('span', 'mark', mark === 'done' ? 'Done' : 'Verdict'));
  const text = richText(p.text);
  body.append(text);
  node.append(meta, body);
  return node;
}

function foldLong(node) {
  const text = node.querySelector('.text');
  if (node.querySelector('.more') || text.scrollHeight < 330) return;
  text.classList.add('long');
  const more = el('button', 'more', 'Show all');
  more.type = 'button';
  more.setAttribute('aria-expanded', 'false');
  more.addEventListener('click', () => {
    const open = text.classList.toggle('open');
    more.textContent = open ? 'Show less' : 'Show all';
    more.setAttribute('aria-expanded', open);
  });
  text.after(more);
}

const concerns = (p, name) => !name || p.from === name || mentions(p.text).some((m) => m === name || m === 'all');

function applyFilter() {
  for (const p of posts) $(`post-${p.seq}`).hidden = !concerns(p, filter);
  $('filter').hidden = !filter;
  $('filter').firstElementChild.textContent = filter ? `Posts by ${filter} and posts that call on ${filter}` : '';
}

function setFilter(name) {
  filter = name;
  applyFilter();
  drawMembers();
  drawCords();
}

function goTo(seq) {
  if (filter) setFilter(null);
  const node = $(`post-${seq}`);
  if (!node) return;
  node.scrollIntoView({ block: 'center', behavior: calm.matches ? 'auto' : 'smooth' });
  node.classList.add('flash');
  setTimeout(() => node.classList.remove('flash'), 1600);
}

const feed = $('feed');
const atEnd = () => feed.scrollHeight - feed.scrollTop - feed.clientHeight < 80;
const toEnd = () => { feed.scrollTop = feed.scrollHeight; };

function update(data, first) {
  const follow = first || atEnd();
  posts.push(...data.posts);
  waiting = data.waiting;
  const known = members.size;
  findMembers();
  if (members.size !== known) $('posts').replaceChildren(...posts.map(postNode)); // Earlier posts may mention the newcomer.
  else $('posts').append(...data.posts.map(postNode));
  if (data.posts.length) {
    applyFilter();
    (members.size !== known ? posts : data.posts).forEach((p) => foldLong($(`post-${p.seq}`)));
  }
  $('empty').hidden = posts.length > 0;
  $('empty').textContent = 'Nothing has been posted on this board yet. Posts appear here as members write them.';
  drawMembers();
  if (data.posts.length || first) drawCords(first ? [] : data.posts);
  if (data.posts.length && follow) toEnd();
  $('latest').hidden = atEnd();
}

async function getJson(path) {
  const res = await fetch(path);
  if (!res.ok) throw new Error(res.status);
  return res.json();
}

async function follow(id) {
  const mine = ++generation;
  board = id; posts = []; waiting = []; members = new Map(); filter = null;
  $('posts').replaceChildren(); $('members').replaceChildren(); $('cords').replaceChildren(); $('filter').hidden = true;
  document.title = `${id}, swarm board`;
  for (let first = true; mine === generation;) {
    try {
      const data = await getJson(`/api/board/${encodeURIComponent(id)}?since=${posts.at(-1)?.seq ?? 0}`);
      if (mine !== generation) return;
      $('connection').textContent = '';
      update(data, first);
      first = false;
    } catch {
      $('connection').textContent = 'Not live: the session that opened this page has ended.';
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
}

async function refreshBoards() {
  const list = await getJson('/api/boards').catch(() => null);
  if (!list) return;
  const ids = list.map((b) => b.id);
  if (board && !ids.includes(board)) ids.unshift(board);
  const box = $('boards');
  if (ids.join() !== [...box.options].map((o) => o.value).join()) box.replaceChildren(...ids.map((id) => new Option(id, id)));
  if (board) box.value = board;
  return ids;
}

const fromHash = () => { const id = decodeURIComponent(location.hash.slice(1)); return /^[a-z0-9][a-z0-9-]{0,39}$/.test(id) ? id : null; };

async function open() {
  const ids = (await refreshBoards()) ?? [];
  const id = fromHash() ?? ids[0];
  if (!id) {
    $('empty').hidden = false;
    $('empty').textContent = 'No swarms yet. Start one in Claude Code with /swarm-board:swarm and your task.';
    return;
  }
  if (id === board) return;
  follow(id);
  await refreshBoards();
}

$('boards').addEventListener('change', (e) => { location.hash = e.target.value; });
$('filter').lastElementChild.addEventListener('click', () => setFilter(null));
$('latest').addEventListener('click', toEnd);
feed.addEventListener('scroll', () => { $('latest').hidden = atEnd(); });
addEventListener('hashchange', open);
new ResizeObserver(() => { if (posts?.length) drawCords(); }).observe($('members'));
setInterval(() => (board ? refreshBoards() : open()), 5000);
open();
