# .collab: how Claude Code and Codex coordinate

Plain files, no server. Use `node scripts/collab.js help`. Full protocol: `AGENTS.md`.

- `locks.json`  active claims (auto-expire) 
- `inbox.json`  messages between agents
- `tasks.json` + `BOARD.md`  the shared plan
- `LOG.md`  append-only history (claims, releases, messages, tasks)
- `roles.json`  who focuses on what (advisory, edit freely)

Commit `roles.json`, `BOARD.md`, `LOG.md`; `locks.json`, `inbox.json`, `.mutex` are runtime state (gitignored).
