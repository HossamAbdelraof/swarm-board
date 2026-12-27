const $ = (id) => document.getElementById(id);
const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text !== undefined) n.textContent = text; return n; };
const svg = (tag, attrs, text) => { const n = document.createElementNS('http://www.w3.org/2000/svg', tag); for (const k in attrs) n.setAttribute(k, attrs[k]); if (text !== undefined) n.textContent = text; return n; };
const button = (cls, text, click) => { const n = el('button', cls, text); n.type = 'button'; n.addEventListener('click', click); return n; };
const calm = matchMedia('(prefers-reduced-motion: reduce)');
const ms = (at) => Date.parse(at);
const MINUTE = 60000;

// Same rule the server uses to decide whom a post calls on.
const MENTION = /(?<![\w@.-])@([a-z0-9][a-z0-9-]*)/gi;
const clean = (name) => name.toLowerCase().replace(/-+$/, '');
const mentions = (text) => [...new Set([...text.matchAll(MENTION)].map((m) => clean(m[1])))];
const markOf = (text) => text.match(/^\W{0,3}(done|verdict)\b/i)?.[1].toLowerCase();
const clock = (at) => new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

let board, posts, waiting, agents, rev, members, picked, generation = 0;

/* Members */

function findMembers() {
  // A name nobody has used counts only when the coordinator calls it, since posts also contain things like @types.
  const names = [...posts.map((p) => p.from), ...agents.map((a) => a.name), ...waiting, ...posts.filter((p) => p.from === 'coordinator').flatMap((p) => mentions(p.text))];
  const unique = [...new Set(names)].filter((n) => n !== 'all' && n !== '?');
  if (unique.includes('coordinator')) unique.unshift(...unique.splice(unique.indexOf('coordinator'), 1));
  let next = 0;
  const colors = new Map(unique.map((n) => [n, n === 'coordinator' ? 0 : (next++ % 8) + 1]));
  const before = [...members.keys()].join();
  members = new Map(unique.map((name) => {
    const twin = unique.some((n) => n !== name && n[0] === name[0]);
    // A member that was replaced has several logs under one name.
    const runs = agents.filter((a) => a.name === name);
    return [name, { color: `var(--m${colors.get(name)})`, badge: name.slice(0, twin ? 2 : 1).toUpperCase(), runs, steps: runs.flatMap((a) => a.steps) }];
  }));
  return before !== [...members.keys()].join();
}

const paint = (node, name) => { node.style.setProperty('--c', members.get(name)?.color ?? 'var(--soft)'); return node; };
const badge = (name, small) => { const n = paint(el('span', `badge${small ? ' small' : ''}`, members.get(name)?.badge ?? '?'), name); n.title = name; return n; };

function ago(at) {
  const min = Math.floor((Date.now() - ms(at)) / MINUTE);
  if (min < 1) return 'just now';
  if (min < 60) return `${min} min ago`;
  return min < 1440 ? `${Math.floor(min / 60)} h ago` : new Date(at).toLocaleDateString();
}

// The one line that says what a member is up to: [state, text].
function statusOf(name) {
  const run = members.get(name).runs.at(-1);
  const last = posts.findLast((p) => p.from === name);
  const call = posts.findLast((p) => p.from !== name && p.seq > (last?.seq ?? 0) && mentions(p.text).includes(name));
  if (run?.state === 'working') return ['working', run.now];
  if (run?.state === 'waiting' || waiting.includes(name)) return ['waiting', 'Waiting for an answer'];
  if (run?.state === 'finished') {
    if (call && ms(call.at) > ms(run.last)) return ['finished', `Finished, but called again by ${call.from}`];
    return ['finished', `Finished ${ago(run.last)}`];
  }
  if (run) return ['stopped', `Stopped before finishing, ${ago(run.last)}`];
  if (last) return ['', `Last post ${ago(last.at)}`];
  return ['', 'Not started yet'];
}

function drawNames() {
  const box = $('names');
  const names = [...members.keys()];
  if ([...box.children].map((n) => n.dataset.name).join() !== names.join()) {
    box.replaceChildren(...names.map((name) => {
      const node = paint(button('member', undefined, () => pick(picked === name ? null : name)), name);
      node.dataset.name = name;
      const words = el('span');
      words.append(el('span', 'name', name), el('span', 'now'));
      node.append(badge(name), words);
      return node;
    }));
  }
  for (const node of box.children) {
    const [state, text] = statusOf(node.dataset.name);
    node.className = `member ${state}`;
    node.setAttribute('aria-pressed', picked === node.dataset.name);
    const now = node.querySelector('.now');
    if (now.textContent !== text) { now.textContent = text; now.title = text; }
  }
}

/* The map */

const ROW = 84, TOP = 12, LEFT = 36, RIGHT = 60;
const isLive = () => [...members.values()].some((m) => ['working', 'waiting'].includes(m.runs.at(-1)?.state));

// Time runs left to right, but posts close together are spread out so every station stays readable.
function timeScale() {
  const all = [...posts.map((p) => ms(p.at)), ...agents.flatMap((a) => [ms(a.first), ms(a.last)])];
  const start = Math.min(...all), end = isLive() ? Date.now() : Math.max(...all);
  const times = [start, ...posts.map((p) => ms(p.at)).filter((t) => t > start), end].sort((a, b) => a - b);
  const xs = [LEFT];
  for (let i = 1; i < times.length; i++) xs.push(xs[i - 1] + (times[i] === times[i - 1] ? (i === times.length - 1 ? 0 : 40) : Math.min(44 + (26 * (times[i] - times[i - 1])) / MINUTE, 420)));
  const spare = $('track').clientWidth - RIGHT - xs.at(-1);
  if (spare > 0 && xs.at(-1) > LEFT) { const k = 1 + spare / (xs.at(-1) - LEFT); xs.forEach((x, i) => { xs[i] = LEFT + (x - LEFT) * k; }); }
  const x = (t) => {
    if (t <= start) return LEFT;
    const i = times.findIndex((v) => v >= t);
    if (i < 0) return xs.at(-1);
    return times[i] === times[i - 1] ? xs[i] : xs[i - 1] + ((t - times[i - 1]) / (times[i] - times[i - 1])) * (xs[i] - xs[i - 1]);
  };
  return { x, start, end, width: xs.at(-1) + RIGHT, times, xs };
}

// Stretches of work: steps with short gaps joined together, with waits left out.
function workSpans(run, end) {
  const spans = [];
  for (const s of run.steps) {
    if (s.kind === 'wait') continue;
    const from = ms(s.at), to = s.end ? ms(s.end) : run.state === 'working' ? end : from;
    const prev = spans.at(-1);
    const waited = prev && run.steps.some((w) => w.kind === 'wait' && ms(w.at) >= prev[1] && ms(w.at) <= from);
    if (prev && !waited && from - prev[1] < 3 * MINUTE) prev[1] = Math.max(prev[1], to);
    else spans.push([from, to]);
  }
  if (run.state === 'working' && spans.length && end - spans.at(-1)[1] < 3 * MINUTE) spans.at(-1)[1] = end;
  return spans;
}

function drawMap() {
  const names = [...members.keys()];
  const track = $('track');
  const atEnd = track.scrollWidth - track.scrollLeft - track.clientWidth < 60;
  const { x, start, end, width, times, xs } = timeScale();
  const y = (name) => TOP + ROW * names.indexOf(name) + ROW / 2;
  const height = TOP + ROW * names.length + 34;
  const back = [], links = [], front = [];
  const fade = (node, ...who) => { if (picked && !who.includes(picked)) node.classList.add('faded'); return node; };

  for (const [name, m] of members) {
    const own = posts.filter((p) => p.from === name).map((p) => p.at);
    const runs = m.runs.length ? m.runs : own.length ? [{ first: own[0], last: own.at(-1), steps: [], state: '' }] : [];
    for (const run of runs) {
      const live = ['working', 'waiting'].includes(run.state);
      const call = run === runs[0] && posts.find((p) => p.from !== name && mentions(p.text).includes(name));
      const a = x(Math.min(ms(run.first), call ? ms(call.at) : Infinity)), b = live ? x(end) : x(ms(run.last));
      const line = (cls, x1, x2, y1 = y(name), y2 = y1) => fade(paint(svg('line', { class: cls, x1, x2, y1, y2 }), name), name);
      back.push(line('base', a, b));
      for (const [from, to] of workSpans(run, end)) back.push(line('busy', x(from), Math.max(x(to), x(from) + 1)));
      for (const s of run.steps) if (s.kind === 'edit') { const at = x(ms(s.end ?? s.at)); back.push(line('cut', at, at, y(name) - 6, y(name) + 6)); }
      if (live) {
        if (run.state === 'working') front.push(fade(paint(svg('circle', { class: 'halo', cx: b, cy: y(name), r: 14 }), name), name));
        front.push(fade(paint(svg('circle', { class: 'train', cx: b, cy: y(name), r: 10 }), name), name));
      } else if (run.state === 'finished') front.push(line('end', b, b, y(name) - 13, y(name) + 13));
    }
  }
  for (const p of posts) {
    if (!members.has(p.from)) continue;
    const at = x(ms(p.at));
    const to = mentions(p.text);
    const called = (to.includes('all') ? names : to.filter((n) => members.has(n))).filter((n) => n !== p.from);
    if (called.length) {
      const ys = [p.from, ...called].map(y);
      links.push(fade(svg('line', { class: 'link', x1: at, x2: at, y1: Math.min(...ys), y2: Math.max(...ys) }), p.from, ...called));
      for (const n of called) front.push(fade(svg('circle', { class: 'called', cx: at, cy: y(n), r: 5 }), p.from, ...called));
    }
    const stop = fade(paint(svg('circle', { class: 'stop', cx: at, cy: y(p.from), r: 9 }), p.from), p.from, ...called);
    stop.dataset.seq = p.seq;
    front.push(stop);
  }
  let lastLabel = -Infinity, lastText = '';
  const labels = times.flatMap((t, i) => {
    if (clock(t) === lastText || xs[i] - lastLabel < 92 || (i === times.length - 1 && t !== end)) return [];
    lastLabel = xs[i];
    lastText = clock(t);
    return [svg('text', { x: xs[i], y: height - 12, 'text-anchor': i ? 'middle' : 'start' }, clock(t))];
  });
  const box = $('lines');
  box.setAttribute('width', width);
  box.setAttribute('height', height);
  // Keep the pulse running instead of restarting it at every refresh.
  const key = JSON.stringify([picked, posts.length, rev, Math.round(width), names, Math.floor(end / 5000)]);
  if (box.dataset.key === key) return;
  box.dataset.key = key;
  box.replaceChildren(...back, ...links, ...front, ...labels);
  if (atEnd) track.scrollLeft = track.scrollWidth;
}

/* Conversation */

function richText(text) {
  const box = el('div', 'text');
  // Posts often open with a Latin @name or `code`, which would fool dir="auto" for Arabic or Hebrew.
  const letter = text.replace(/`[^`\n]+`/g, '').replace(MENTION, '').match(/\p{L}/u)?.[0];
  box.dir = letter && /[\p{Script=Arabic}\p{Script=Hebrew}]/u.test(letter) ? 'rtl' : 'ltr';
  const add = (part) => {
    let at = 0;
    for (const m of part.matchAll(/(?<![\w@.-])@[a-z0-9][a-z0-9-]*|(?<![\w&/])#\d+\b/gi)) {
      const isRef = m[0][0] === '#', name = clean(m[0].slice(1));
      if (isRef ? !(+name >= 1 && +name <= posts.at(-1).seq) : !members.has(name)) continue;
      const link = button(isRef ? 'ref' : 'mention', isRef ? m[0] : m[0].slice(1), () => (isRef ? goTo(+name) : pick(name)));
      link.dir = 'ltr';
      box.append(part.slice(at, m.index), isRef ? link : paint(link, name));
      at = m.index + m[0].length;
    }
    box.append(part.slice(at));
  };
  text.split(/`([^`\n]+)`/).forEach((part, i) => (i % 2 ? box.append(el('code', '', part)) : add(part)));
  return box;
}

function postNode(p) {
  const mark = markOf(p.text);
  const node = paint(el('li', `post${mark ? ' report' : ''}`), p.from);
  node.id = `post-${p.seq}`;
  const to = mentions(p.text);
  const head = el('div', 'head');
  head.append(el('span', 'name', p.from));
  if (mark) head.append(el('span', 'tag', mark === 'done' ? 'reported done' : 'gave a verdict'));
  const called = to.filter((n) => members.has(n) && n !== p.from);
  if (to.includes('all')) head.append(el('span', 'to', 'to everyone'));
  else if (called.length) { const line = el('span', 'to', 'to'); line.append(...called.map((n) => badge(n, true))); head.append(line); }
  const when = el('time', 'when', `#${p.seq}, ${clock(p.at)}`);
  when.dateTime = p.at;
  head.append(when);
  const body = el('div');
  body.append(head, richText(p.text));
  node.append(badge(p.from), body);
  return node;
}

function foldLong(node) {
  const text = node.querySelector('.text');
  if (node.hidden || node.querySelector('.more') || text.scrollHeight < 150) return;
  text.classList.add('long');
  const more = button('more', 'Read all', () => {
    const open = text.classList.toggle('open');
    more.textContent = open ? 'Show less' : 'Read all';
    more.setAttribute('aria-expanded', open);
  });
  more.setAttribute('aria-expanded', 'false');
  text.after(more);
}

const concerns = (p) => !picked || p.from === picked || mentions(p.text).some((m) => m === picked || m === 'all');

function drawPosts(fresh, rebuild) {
  if (rebuild) $('posts').replaceChildren(...posts.map(postNode).reverse()); // Earlier posts may mention the newcomer.
  else $('posts').prepend(...fresh.map(postNode).reverse());
  filterPosts();
}

function filterPosts() {
  for (const p of posts) { const node = $(`post-${p.seq}`); node.hidden = !concerns(p); foldLong(node); }
  $('talk-title').textContent = picked ? `Conversation with ${picked}` : 'Conversation';
  $('clear').hidden = !picked;
}

function goTo(seq) {
  if (!concerns(posts[seq - 1])) pick(null);
  const node = $(`post-${seq}`);
  node.scrollIntoView({ block: 'center', behavior: calm.matches ? 'auto' : 'smooth' });
  node.classList.add('flash');
  setTimeout(() => node.classList.remove('flash'), 1800);
}

/* Work */

function drawWork() {
  const steps = [...members].filter(([n]) => !picked || n === picked).flatMap(([name, m]) => m.steps.map((s) => ({ ...s, name })));
  const shown = steps.filter((s) => s.kind !== 'board' && s.kind !== 'other').sort((a, b) => ms(b.at) - ms(a.at)).slice(0, picked ? 20 : 8);
  $('work').hidden = !shown.length;
  $('work-title').textContent = picked ? `Latest steps by ${picked}` : 'Latest steps';
  $('steps').replaceChildren(...shown.map((s) => {
    const row = el('li');
    row.append(badge(s.name, true), el('span', '', s.what), el('time', '', clock(s.at)));
    return row;
  }));

  const files = new Map();
  for (const s of steps) if (s.file) { const f = files.get(s.file) ?? { who: new Set(), count: 0, at: 0 }; f.who.add(s.name); f.count++; f.at = Math.max(f.at, ms(s.at)); files.set(s.file, f); }
  $('changes').hidden = !files.size;
  $('files').replaceChildren(...[...files].sort((a, b) => b[1].at - a[1].at).map(([path, f]) => {
    const row = el('li'), words = el('span', '', path.split('/').at(-1)), who = el('span', 'who');
    words.title = path;
    words.append(el('small', '', `${path.split('/').slice(-3, -1).join('/')}, ${f.count === 1 ? 'saved once' : `saved ${f.count} times`}`));
    if (f.who.size > 1) words.append(el('small', 'clash', 'Changed by more than one member'));
    who.append(...[...f.who].map((n) => badge(n, true)));
    row.append(words, who);
    return row;
  }));
}

/* Page */

function drawHeader() {
  const plan = posts[0]?.text ?? '';
  const goal = plan.match(/\bgoal\b\W{0,4}([\s\S]+)/i)?.[1] ?? plan.replace(/^\W*(?:@all\W*)?(?:plan\W+)?/i, '');
  // Paths make a poor headline: drop asides that contain one, and keep only the last part of the others.
  const tidy = goal.replace(/[`*]/g, '').replace(/\s+/g, ' ').replace(/ ?\([^()]*[\\/][^()]*\)/g, '').replace(/(?:[a-z]:)?(?:[\\/][\w.@-]+){2,}/gi, (path) => path.split(/[\\/]/).at(-1));
  const sentence = tidy.match(/^.{12,}?(?:[.!?؟](?=\s|$)|$)/)?.[0] ?? tidy;
  $('goal').textContent = sentence.charAt(0).toUpperCase() + sentence.slice(1) || board;
  $('goal').dir = 'auto';
  $('goal').title = sentence;
  const count = {};
  for (const name of members.keys()) { const [state] = statusOf(name); if (state) count[state] = (count[state] ?? 0) + 1; }
  const parts = ['working', 'waiting', 'finished', 'stopped'].filter((s) => count[s]).map((s) => `${count[s]} ${s}`);
  const times = [...posts.map((p) => ms(p.at)), ...agents.flatMap((a) => [ms(a.first), ms(a.last)])];
  const min = times.length ? Math.max(1, Math.round(((isLive() ? Date.now() : Math.max(...times)) - Math.min(...times)) / MINUTE)) : 0;
  const spent = min < 60 ? `${min} min` : `${Math.floor(min / 60)} h ${min % 60} min`;
  $('summary').className = '';
  $('summary').textContent = min ? `${parts.length ? `${parts.join(', ')}. ` : ''}${isLive() ? `Running for ${spent}.` : `Ran for ${spent}.`}` : '';
}

function pick(name) {
  picked = name;
  filterPosts();
  drawNames(); drawMap(); drawWork();
}

function update(data, first) {
  posts.push(...data.posts);
  waiting = data.waiting;
  const newWork = data.agents !== undefined;
  if (newWork) { agents = data.agents; rev = data.rev; }
  const regrouped = findMembers();
  if (data.posts.length || regrouped) drawPosts(data.posts, regrouped);
  $('map').hidden = $('legend').hidden = !members.size;
  $('empty').hidden = posts.length > 0;
  $('empty').textContent = 'Nothing has been posted yet. Posts appear here as members write them.';
  drawHeader();
  if (!members.size) return;
  drawNames();
  drawMap();
  if (newWork || first) drawWork();
}

async function getJson(path) {
  const res = await fetch(path);
  if (!res.ok) throw new Error(res.status);
  return res.json();
}

async function follow(id) {
  const mine = ++generation;
  board = id; posts = []; waiting = []; agents = []; rev = null; members = new Map(); picked = null;
  for (const n of ['posts', 'names', 'lines', 'steps', 'files']) $(n).replaceChildren();
  delete $('lines').dataset.key;
  document.title = `${id}, swarm board`;
  for (let first = true; mine === generation;) {
    let data;
    try {
      data = await getJson(`/api/board/${encodeURIComponent(id)}?since=${posts.at(-1)?.seq ?? 0}&rev=${encodeURIComponent(rev ?? '')}`);
    } catch {
      $('summary').className = 'lost';
      $('summary').textContent = 'No longer live: the session that opened this page has ended.';
    }
    if (mine !== generation) return;
    if (data) { update(data, first); first = false; }
    await new Promise((r) => setTimeout(r, 1000));
  }
}

async function refreshBoards() {
  const list = await getJson('/api/boards').catch(() => null);
  if (!list) return [];
  const ids = list.map((b) => b.id);
  if (board && !ids.includes(board)) ids.unshift(board);
  const box = $('boards');
  if (ids.join() !== [...box.options].map((o) => o.value).join()) box.replaceChildren(...ids.map((id) => new Option(id, id)));
  if (board) box.value = board;
  return ids;
}

async function open() {
  const ids = await refreshBoards();
  const wanted = location.hash.slice(1);
  const id = /^[a-z0-9][a-z0-9-]{0,39}$/.test(wanted) ? wanted : ids[0];
  if (!id) {
    $('empty').hidden = false;
    $('empty').textContent = 'No swarms yet. Start one in Claude Code with /swarm-board:swarm and your task.';
    return;
  }
  if (id === board) return;
  follow(id);
  await refreshBoards();
}

const tip = $('tip');
$('lines').addEventListener('pointermove', (e) => {
  const p = posts[(e.target.dataset.seq ?? 0) - 1];
  tip.hidden = !p;
  if (!p) return;
  const line = p.text.replace(/\s+/g, ' ');
  tip.textContent = `${p.from}: ${line.length > 170 ? `${line.slice(0, 170)}…` : line}`;
  tip.style.left = `${Math.min(e.clientX + 14, innerWidth - 360)}px`;
  tip.style.top = `${e.clientY + 16}px`;
});
$('lines').addEventListener('pointerleave', () => { tip.hidden = true; });
$('lines').addEventListener('click', (e) => { if (e.target.dataset.seq) goTo(+e.target.dataset.seq); });
$('boards').addEventListener('change', (e) => { location.hash = e.target.value; });
$('clear').addEventListener('click', () => pick(null));
addEventListener('hashchange', open);
addEventListener('resize', () => { if (members?.size) drawMap(); });
setInterval(() => (board ? refreshBoards() : open()), 5000);
open();
