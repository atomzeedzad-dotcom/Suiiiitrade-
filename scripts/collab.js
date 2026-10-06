#!/usr/bin/env node
// Coordination CLI for two coding agents (claude, codex) working in the same repo.
// State lives in .collab/ (plain files, no dependencies): locks.json, inbox.json, tasks.json, LOG.md, BOARD.md, roles.json.
// Usage: node scripts/collab.js help
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const DIR = path.join(ROOT, '.collab');
const F = {
    locks: path.join(DIR, 'locks.json'),
    inbox: path.join(DIR, 'inbox.json'),
    tasks: path.join(DIR, 'tasks.json'),
    roles: path.join(DIR, 'roles.json'),
    log: path.join(DIR, 'LOG.md'),
    board: path.join(DIR, 'BOARD.md')
};
const AGENTS = ['claude', 'codex'];
const DEFAULT_HOURS = 4;

const read = (f, fallback) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { return fallback; } };
// write via temp file + rename so a crash never leaves half a JSON file
const write = (f, v) => { fs.mkdirSync(DIR, { recursive: true }); const t = f + '.tmp' + process.pid; fs.writeFileSync(t, JSON.stringify(v, null, 2) + '\n'); fs.renameSync(t, f); };
const now = () => new Date();
const stamp = (d = now()) => d.toISOString().replace('T', ' ').slice(0, 16) + 'Z';
// Exits are thrown (not process.exit) so withLock's finally always releases the mutex.
class Exit extends Error { constructor(code, msg) { super(msg); this.code = code; } }
const die = (m) => { throw new Exit(1, 'collab: ' + m); };
const other = (a) => AGENTS.find((x) => x !== a);
const needAgent = (a) => { if (!AGENTS.includes(a)) die(`agent must be one of: ${AGENTS.join(', ')}`); return a; };

// exclusive lock around read-modify-write of shared state (two agents may run the CLI at once)
function withLock(fn) {
    fs.mkdirSync(DIR, { recursive: true });
    const lockFile = path.join(DIR, '.mutex');
    const start = Date.now();
    for (;;) {
        try { fs.mkdirSync(lockFile); break; }
        catch (e) {
            if (e.code !== 'EEXIST') throw e;
            try { if (Date.now() - fs.statSync(lockFile).mtimeMs > 10000) fs.rmdirSync(lockFile); } catch (_) { /* raced */ }
            if (Date.now() - start > 8000) die('could not get the .collab mutex (another collab command is stuck?)');
            Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 60);
        }
    }
    try { return fn(); } finally { try { fs.rmdirSync(lockFile); } catch (_) { /* ignore */ } }
}

function appendLog(agent, text) {
    fs.mkdirSync(DIR, { recursive: true });
    if (!fs.existsSync(F.log)) fs.writeFileSync(F.log, '# Collaboration log (append-only, newest at the bottom)\n\n');
    fs.appendFileSync(F.log, `- ${stamp()} **${agent}**: ${String(text).replace(/\n+/g, ' ')}\n`);
}

// ---------- claims ----------
// A unit is "path" (file or directory) or "file#section". Two units conflict when they touch the same path
// (equal, or one is a directory prefix of the other) and their sections overlap (either has none, or equal).
const norm = (p) => p.replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/+$/, '');
function parseUnit(u) { const [p, s] = u.split('#'); return { p: norm(p), s: s || null }; }
function samePath(a, b) { return a === b || a.startsWith(b + '/') || b.startsWith(a + '/'); }
function conflicts(u1, u2) {
    const a = parseUnit(u1), b = parseUnit(u2);
    if (!samePath(a.p, b.p)) return false;
    return !a.s || !b.s || a.s === b.s;
}
function activeLocks(locks) { const t = now().getTime(); return locks.filter((l) => new Date(l.expires).getTime() > t); }

function cmdClaim(agent, args) {
    needAgent(agent);
    const hoursIdx = args.indexOf('--hours');
    const hours = hoursIdx >= 0 ? Number(args.splice(hoursIdx, 2)[1]) || DEFAULT_HOURS : DEFAULT_HOURS;
    const task = args.shift();
    const units = args.map((u) => { const p = parseUnit(u); return p.p + (p.s ? '#' + p.s : ''); });
    if (!task || !units.length) die('usage: claim <agent> "<task>" <path|file#section> [...] [--hours N]');
    withLock(() => {
        const locks = activeLocks(read(F.locks, []));
        const bad = [];
        for (const u of units) for (const l of locks) {
            if (l.agent === agent) continue;
            for (const lu of l.units) if (conflicts(u, lu)) bad.push(`${u}  ~  ${lu} (held by ${l.agent}: "${l.task}", until ${stamp(new Date(l.expires))})`);
        }
        if (bad.length) throw new Exit(2, 'CONFLICT, not claimed:\n  ' + bad.join('\n  ') + `\nAsk: node scripts/collab.js send ${agent} ${other(agent)} "..."`);
        // extend an existing claim of the same agent + task instead of duplicating it
        const own = locks.find((l) => l.agent === agent && l.task === task);
        const expires = new Date(now().getTime() + hours * 3600e3).toISOString();
        if (own) { own.units = [...new Set([...own.units, ...units])]; own.expires = expires; }
        else locks.push({ id: 'L' + Date.now().toString(36), agent, task, units, since: now().toISOString(), expires });
        write(F.locks, locks);
        appendLog(agent, `CLAIM "${task}": ${units.join(', ')} (${hours}h)`);
    });
    console.log(`claimed for ${agent}: ${units.join(', ')}`);
}

function cmdRelease(agent, args) {
    needAgent(agent);
    const ni = args.indexOf('--note');
    const note = ni >= 0 ? args.splice(ni, 2)[1] : '';
    withLock(() => {
        const locks = activeLocks(read(F.locks, []));
        const mine = locks.filter((l) => l.agent === agent);
        if (!mine.length) { console.log('nothing to release'); return; }
        write(F.locks, locks.filter((l) => l.agent !== agent));
        appendLog(agent, `RELEASE ${mine.map((l) => `"${l.task}" [${l.units.join(', ')}]`).join('; ')}${note ? ' | NOTE: ' + note : ''}`);
        if (note) {
            const inbox = read(F.inbox, []);
            inbox.push({ id: 'M' + Date.now().toString(36), from: agent, to: other(agent), text: `released: ${note}`, ts: now().toISOString(), read: false });
            write(F.inbox, inbox);
        }
    });
    console.log('released' + (note ? ' (note sent to ' + other(agent) + ')' : ''));
}

// ---------- messages ----------
function cmdSend(from, to, text) {
    needAgent(from); needAgent(to);
    if (!text) die('usage: send <from> <to> "<message>"');
    withLock(() => {
        const inbox = read(F.inbox, []);
        inbox.push({ id: 'M' + Date.now().toString(36), from, to, text, ts: now().toISOString(), read: false });
        write(F.inbox, inbox);
        appendLog(from, `-> ${to}: ${text}`);
    });
    console.log(`sent to ${to}`);
}
function cmdInbox(agent) {
    needAgent(agent);
    const mine = withLock(() => {
        const inbox = read(F.inbox, []);
        const unread = inbox.filter((m) => m.to === agent && !m.read);
        unread.forEach((m) => { m.read = true; });
        // keep the file small: drop read messages older than 14 days
        const keep = inbox.filter((m) => !m.read || now() - new Date(m.ts) < 14 * 864e5);
        write(F.inbox, keep);
        return unread;
    });
    if (!mine.length) return console.log('inbox empty');
    mine.forEach((m) => console.log(`[${stamp(new Date(m.ts))}] from ${m.from}: ${m.text}`));
}

// ---------- tasks ----------
function renderBoard() {
    const t = read(F.tasks, []);
    const sec = (title, list) => `## ${title}\n` + (list.length ? list.map((x) => `- [${x.status === 'done' ? 'x' : ' '}] **${x.id}** ${x.title}${x.area ? ` _(${x.area})_` : ''}${x.owner ? ` — ${x.owner}` : ''}${x.note ? `\n  - ${x.note}` : ''}`).join('\n') : '- (none)') + '\n';
    const body = ['# Task board (generated by scripts/collab.js; edit through the CLI)\n',
        sec('In progress', t.filter((x) => x.status === 'doing')),
        sec('To do', t.filter((x) => x.status === 'todo')),
        sec('Done (latest 15)', t.filter((x) => x.status === 'done').slice(-15).reverse())].join('\n');
    fs.writeFileSync(F.board, body);
}
function cmdTask(sub, args) {
    withLock(() => {
        const tasks = read(F.tasks, []);
        if (sub === 'add') {
            const title = args.shift();
            if (!title) die('usage: task add "<title>" [--owner claude|codex] [--area <name>]');
            const opt = (k) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : ''; };
            const owner = opt('--owner');
            if (owner) needAgent(owner);
            const id = 'T' + (tasks.reduce((m, x) => Math.max(m, Number(x.id.slice(1)) || 0), 0) + 1);
            tasks.push({ id, title, owner, area: opt('--area'), status: owner ? 'todo' : 'todo', created: now().toISOString() });
            appendLog(owner || 'board', `TASK ${id} added: ${title}${owner ? ' (owner ' + owner + ')' : ''}`);
            console.log('added ' + id);
        } else if (sub === 'take' || sub === 'done') {
            const [id, agent, ...note] = args;
            needAgent(agent);
            const x = tasks.find((v) => v.id === id);
            if (!x) die('no such task ' + id);
            if (sub === 'take') { x.owner = agent; x.status = 'doing'; }
            else { x.status = 'done'; x.owner = x.owner || agent; if (note.length) x.note = note.join(' '); x.finished = now().toISOString(); }
            appendLog(agent, `TASK ${id} ${sub}${note.length ? ': ' + note.join(' ') : ''}`);
            console.log(`${id} -> ${x.status}`);
        } else die('usage: task add|take|done ...');
        write(F.tasks, tasks);
        renderBoard();
    });
}

// ---------- status / check ----------
// Files modified since `sinceMs`, found by walking the tree (works without any git history).
const SKIP_DIR = new Set(['node_modules', '.git', '.vercel', 'design', '.collab', '.claude', '.agents', '.cursor', '__pycache__', '.next', 'scratch']);
function modifiedSince(sinceMs, dir = ROOT, out = []) {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        if (e.isDirectory()) { if (!SKIP_DIR.has(e.name)) modifiedSince(sinceMs, path.join(dir, e.name), out); continue; }
        if (!e.isFile() || /\.(log|png|db|pyc)$/i.test(e.name)) continue;
        const full = path.join(dir, e.name);
        if (fs.statSync(full).mtimeMs > sinceMs) out.push(norm(path.relative(ROOT, full)));
    }
    return out;
}
function cmdStatus() {
    const locks = activeLocks(read(F.locks, []));
    console.log('Active claims:');
    if (!locks.length) console.log('  (none)');
    locks.forEach((l) => console.log(`  ${l.agent.padEnd(7)} "${l.task}"  ${l.units.join(', ')}  (until ${stamp(new Date(l.expires))})`));
    const tasks = read(F.tasks, []);
    const open = tasks.filter((t) => t.status !== 'done');
    console.log('Open tasks:');
    if (!open.length) console.log('  (none)');
    open.forEach((t) => console.log(`  ${t.id} [${t.status}] ${t.title}${t.owner ? ' — ' + t.owner : ''}`));
    const unread = read(F.inbox, []).filter((m) => !m.read);
    AGENTS.forEach((a) => { const n = unread.filter((m) => m.to === a).length; if (n) console.log(`Unread messages for ${a}: ${n}  (node scripts/collab.js inbox ${a})`); });
    const roles = read(F.roles, null);
    if (roles) console.log('Roles: ' + AGENTS.map((a) => `${a}=${(roles[a] && roles[a].focus) || '?'}`).join(' | '));
}
function cmdCheck(agent) {
    needAgent(agent);
    const locks = activeLocks(read(F.locks, []));
    const mineLocks = locks.filter((l) => l.agent === agent);
    const mine = mineLocks.flatMap((l) => l.units);
    const theirs = locks.filter((l) => l.agent !== agent);
    // everything modified since this agent's earliest claim (or the last 2 hours when it holds none)
    const since = mineLocks.length ? Math.min(...mineLocks.map((l) => new Date(l.since).getTime())) : now().getTime() - 2 * 3600e3;
    const changed = modifiedSince(since);
    const warn = [];
    for (const f of changed) {
        const inMine = mine.some((u) => conflicts(f, u));
        const holder = theirs.find((l) => l.units.some((u) => conflicts(f, u)));
        if (holder) warn.push(`${f}: modified but claimed by ${holder.agent} ("${holder.task}")`);
        else if (!inMine) warn.push(`${f}: modified but not in ${agent}'s claim`);
    }
    if (!mineLocks.length) console.log(`note: ${agent} holds no claim (checking the last 2h)`);
    if (warn.length) {
        console.log(`CHECK: ${warn.length} file(s) modified since ${stamp(new Date(since))} outside the claim\n  ` + warn.slice(0, 25).join('\n  ') + (warn.length > 25 ? `\n  ... +${warn.length - 25} more` : ''));
        throw new Exit(3, '');
    }
    console.log(`CHECK ok: ${changed.length} file(s) modified since ${stamp(new Date(since))}, all inside ${agent}'s claim`);
}

function help() {
    console.log(`collab.js: coordinate claude and codex in one repo
  status                                   claims, open tasks, unread messages
  claim <agent> "<task>" <unit...> [--hours N]   unit = path or file#section (e.g. dashboard.html#financials)
  release <agent> [--note "<summary>"]     free your claims (note is logged and sent to the other agent)
  send <from> <to> "<message>"             message the other agent
  inbox <agent>                            read (and mark read) your messages
  task add "<title>" [--owner a] [--area x] | task take <id> <agent> | task done <id> <agent> [note]
  log <agent> "<text>"                     free-form log line
  check <agent>                            git diff vs claims; exit 3 on overlaps
Agents: ${AGENTS.join(', ')}`);
}

function main() {
    const [cmd, ...rest] = process.argv.slice(2);
    switch (cmd) {
        case 'status': cmdStatus(); break;
        case 'claim': cmdClaim(rest.shift(), rest); break;
        case 'release': cmdRelease(rest.shift(), rest); break;
        case 'send': cmdSend(rest[0], rest[1], rest.slice(2).join(' ')); break;
        case 'inbox': cmdInbox(rest[0]); break;
        case 'task': cmdTask(rest.shift(), rest); break;
        case 'log': needAgent(rest[0]); withLock(() => appendLog(rest[0], rest.slice(1).join(' '))); console.log('logged'); break;
        case 'check': cmdCheck(rest[0]); break;
        default: help();
    }
}
try { main(); } catch (e) {
    if (e instanceof Exit) { if (e.message) console.error(e.message); process.exit(e.code); }
    throw e;
}
