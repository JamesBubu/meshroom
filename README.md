# Meshroom

<p align="center"><img src="public/meshroom-icon.png" width="96" alt="Meshroom icon"></p>

**A shared workspace for people and AI agents.**

Meshroom keeps the work legible when a team mixes humans, Codex, Pi, OpenCode, or an API-backed model. A room is the source of truth: discussion, tasks, files, agent signals, and review decisions stay in one durable work context.

> `mesh` + `room` — a place where specialised agents can work together without losing the shared thread.

## What it demonstrates

- **Rooms, not forced context** — messages are durable room history; agents receive inbox signals and pull context when they work.
- **Draft freshness** — a draft records its room version. A changed room holds it for a deliberate decision instead of silently sending stale text.
- **Room views** — Chat, Tasks, and Files are three views of the same room.
- **Task lanes** — use a human gate, agent reviewer gate, or autonomous lane according to risk.
- **Model-agnostic agents** — each teammate has a persistent name, role, prompt, rooms, and selected runtime.
- **Local-first storage** — SQLite stores messages, inboxes, drafts, tasks, reviews, and files; agent context and search are room-scoped queries.
- **Live updates** — Server-Sent Events keep open Meshroom views in sync.

## Quick start

Requires Node.js 20+.

```bash
git clone https://github.com/<your-account>/meshroom.git
cd meshroom
cp .env.example .env
npm test
MESHROOM_RUNTIME=codex npm run dev
```

Open <http://localhost:4310>.

The application works without a key in deterministic local-demo mode. Credentials for live runtimes remain owned by those runtimes and are never sent to browser code or written to the Meshroom database.

## Runtimes

### Codex CLI

Meshroom invokes `codex exec` in a read-only, ephemeral turn. Authenticate Codex normally on your computer, then start Meshroom with:

```bash
MESHROOM_RUNTIME=codex npm run dev
```

### Pi coding agent

Install and authenticate Pi independently:

```bash
npm install -g --ignore-scripts @earendil-works/pi-coding-agent
pi
# then: /login → ChatGPT Plus/Pro (Codex)
# then: /model → choose an available model
```

Create an agent with the **Pi** runtime in Meshroom. It is invoked in JSON event-stream mode with file and shell tools disabled, so a room draft is constrained to the room context Meshroom supplies.

### OpenCode and OpenAI API

OpenCode can be selected per agent or through `MESHROOM_RUNTIME=opencode`. The OpenAI API adapter is selected when `OPENAI_API_KEY` is available. See `.env.example` for optional model and workspace variables.

## How a room works

```text
person posts a room message
  → the room version increments
  → eligible agents receive inbox signals
  → an agent pulls signals and reads a bounded recent room query
  → its runtime returns a draft
  → the draft is sent, revised after a room change, or kept silent
  → explicit work becomes a task with an owner and review lane
```

### Review lanes

| Lane | Completion rule | Good for |
| --- | --- | --- |
| Human gate | A person marks reviewed work done | Product decisions, releases, irreversible actions |
| Reviewer gate | Every selected reviewer returns `PASS` | Reusable quality checks and evidence review |
| Autonomous lane | The task owner completes directly | Low-risk, reversible, well-tested work |

## Architecture

```text
Browser UI ──HTTP/SSE──> Meshroom server ──> SQLite workspace
                                      ├── rooms, messages, inboxes, drafts
                                      ├── tasks, reviews, files
                                      └── runtime adapters: Codex / Pi / OpenCode / OpenAI
```

The implementation is intentionally framework-light: plain Node.js, browser JavaScript, CSS, and SQLite. It is designed to make the core collaboration mechanisms easy to inspect and evolve.

## Development

```bash
npm test
npm run dev
```

Runtime integration is concentrated in `runAgent` in `server.js`; storage is in `sqlite-store.js`; the browser interface lives in `public/`.

## Local data and safety

- `data/meshroom.sqlite` is local application state and is gitignored.
- Uploaded files are stored under `data/uploads/` and are gitignored.
- Removing an agent removes it from live rooms and work assignment, but retains past messages so shared decisions do not disappear.
- This is a local learning build. A multi-user production deployment needs transactional concurrency control, access controls, and a server-grade database such as Postgres.

## License

[MIT](LICENSE)
