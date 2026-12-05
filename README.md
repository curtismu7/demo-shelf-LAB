# Demo Shelf LAB

The launcher for every Ping demo on your machine: one page, one card per demo, a status light on each, and a Start or Stop button that works through Docker.

Tier: Tool
Repo: https://github.com/curtismu7/demo-shelf-LAB
Catalog: E2

## What is simulated

Nothing in the launcher. The shelf shows the real state of the demos running on your machine. The "planned" cards come from the catalog (`data/catalog.json`) and are ideas, not built demos. It has no mock or live mode. Its only required secret is the start agent's local token (see Safety). If the optional AI assistant is configured, its provider credential stays in the server-side `.env`; its answers are AI-generated suggestions, not verified claims about a tenant or demo.

## Run from a clone

Needs Node 26 and OrbStack (Docker). Never Docker Desktop. Two processes, both on your machine:

```
git clone https://github.com/curtismu7/demo-shelf-LAB.git
cd demo-shelf-LAB
npm install
npm run doctor          # Node, registry, Docker context
npm run agent           # starts the start agent, builds and starts the shelf container, opens https://local.ping-devops.com:8443 (the lab-proxy; direct: http://127.0.0.1:4400) in your browser
```

Leave that terminal open: it is the start agent.

The shelf runs in Docker (non-root, read-only, no Docker socket). It cannot start containers itself, so the small **start agent** on your machine does `docker compose up -d` / `down` for the demos the shelf lists, and the shelf's Start and Stop buttons call it. Every installed card has both a Start and a Stop button; the one that does not apply is greyed out, with a tooltip saying why. Stop takes down only the demo you pressed it on, and the shelf keeps running; the shelf refuses to start or stop any entry that is its own compose project. If the agent is not running, the shelf says so and disables both. `npm run agent` also runs `npm run docker` for you, which opens your browser once the shelf answers. Ctrl-C stops the agent but leaves the container running; stop that with `npm run docker:down`. If the container cannot start (for example another shelf holds port 4400), the agent stays up and says so; fix it and run `npm run docker`. Settings: `SHELF_AUTOSTART=0` makes `npm run agent` start only the agent; `SHELF_OPEN=0` stops the browser opening; both are skipped when `CI` is set, and `SHELF_AUTOSTART` is also skipped when `SHELF_DATA_DIR` is set (the container reads `./.data`).

### Running, installed but stopped, not installed

Each installed card tells you which of these it is:

- **Running.** The status light comes from the health probe, and Stop is on.
- **Installed, stopped.** The demo's compose file is on your machine and it is not answering its health check (stopped, still starting, or crashed); the card says "Installed, not answering". Start is on. If its Docker images are not built yet the card says "Installed, not built yet: Start builds it (can take a few minutes)". That is normal before the first Start; Start stays on.
- **Not installed.** The compose file is not on your machine (a fresh download of the shelf alone looks like this). The card shows a "Not installed" tag and Start is off. If the demo's entry has a `repo`, **Copy clone command** copies `git clone https://github.com/<org>/<name>.git`; clone it next to the shelf (or where `SHELF_DEMO_ROOT` points) and press Refresh (it re-checks at once).

How it is detected: the shelf in Docker cannot see your files, so the start agent looks, read-only. It checks that the registered compose file exists, then (OrbStack context only) runs `docker compose config --images` and `docker image inspect` to see whether the images are built. Answers are cached for 30 s and re-checked after a Start or Stop on that demo, and when you press Refresh (the page waits up to about 4 s for the new answer; a slower one lands on the page's next look). Loading the page never waits for it: for the first moments after it opens, and whenever the agent is not running, Docker is slow or the context is not OrbStack, a card shows no install text and behaves as before. A demo that answers its health check is never shown as not installed. Mock cards, planned ideas and entries with no compose file have no install state.

Keep this folder next to the demo folders (all under one parent, for example `~/Development`). The shelf finds demos, and demos find the shelf, by sitting side by side.

**Without the container:** `npm run build && npm start` runs the shelf directly on your machine at https://local.ping-devops.com:8443 (the lab-proxy; direct: http://127.0.0.1:4400). It runs Docker itself, so no agent is needed. Use one or the other: both want port 4400.

## Optional AI: Find a demo

**Find a demo** opens an optional assistant that recommends registered apps and explains their documented run/presentation flow. It requires both `SHELF_CHAT_URL` and `SHELF_CHAT_MODEL`, using an OpenAI-compatible JSON chat-completions endpoint. HTTPS is required except for a loopback endpoint; optionally set `SHELF_CHAT_API_KEY`. Keep the key in the git-ignored Shelf `.env`, restart the Shelf after changing it, and choose an endpoint you trust. No provider is selected by default, and there is no local AI imitation: without working settings the drawer says **AI not configured** and leaves Search, Filter and Start working.

Each question is answered using a small deterministic selection of registry/catalog entries and bounded local `README.md`, `CLAUDE.md` and selected `docs/` excerpts beneath those apps' validated compose directories (6 KB/file, 12 KB total). Your question, up to eight recent conversation turns, and those selected excerpts leave the machine to the configured model only when you press **Ask the Shelf**. The Shelf deliberately does not collect `.env`, repository trees, health status or launcher commands. Although local `.env` files are never selected, any secret copied into an allowed public Markdown/Text document would be subject to the same model-send disclosure; keep such documents free of secrets. Transcripts live only in the open drawer, are not logged by the Shelf and disappear after a refresh; the provider has its own retention policy. The model must return JSON with registered demo ids. The Shelf validates those ids, treats model output and documents as untrusted data, and renders the response as text, not model HTML or arbitrary links. A missing/unreadable app-document folder is shown honestly.

A model may offer a named Start proposal, but nothing begins until you separately press **Start <demo>**. That button uses exactly the same launcher and checks as the card. Chat can never run commands or start/stop apps itself.

For the Docker form, `SHELF_DEMO_ROOT` is mounted **read-only at the same absolute path** inside the container so these local docs exist there. The container also receives the optional three chat settings. Run `npm run docker` after setting them. An empty or absent source directory makes document evidence unavailable; the assistant must say so rather than guess.

## Settings file

The shelf reads real environment variables, not `~/Development/.env`. All are optional (`.env.example` lists them).

| Variable | Default | What it does |
| --- | --- | --- |
| `SHELF_HOST_PORT` | 4400 | Host port the container is published on (127.0.0.1 only) |
| `SHELF_PORT` | 4400 | Port when run without the container |
| `SHELF_AGENT_PORT` | 4405 | Port of the start agent (loopback only) |
| `SHELF_ALLOWED_HOSTS` | none | Extra hosts, besides loopback, a registered demo URL may use |
| `SHELF_DATA_DIR` | `.data` | Where your `demos.local.json` and the agent token live |
| `SHELF_DEMO_ROOT` | folder above the shelf | Where relative `composeFile` paths start |
| `SHELF_BIND` | 127.0.0.1 | Address to listen on without the container; anything else turns Start off |
| `SHELF_CHAT_URL` | unset | OpenAI-compatible chat-completions URL for the optional assistant |
| `SHELF_CHAT_MODEL` | unset | JSON-capable model for the assistant; both this and URL are required |
| `SHELF_CHAT_API_KEY` | unset | Optional server-only Bearer credential for that model endpoint |

## Ports, and what to do if the port is taken

Ports: the shelf listens on 4400 (set with `SHELF_HOST_PORT` for the container or `SHELF_PORT` without it, default 4400). The start agent listens on 4405 (`SHELF_AGENT_PORT`).
Port range for this app: 4400-4449.

If the port is taken:
1. Find what is using it:
   `lsof -iTCP:4400 -sTCP:LISTEN -n -P`
2. If it is an old copy of this app, stop that process: `kill <PID>`.
3. If it is something else, stop it, or start this app on another port:
   `SHELF_HOST_PORT=4491 npm run docker` (or `SHELF_PORT=4491 npm start`)
4. Do not use 8080, 5173, 3000, 4000, 4510, 4600-4601, 18080, 19080 or 19090.

## Mock and live modes

Not applicable: this is a Tool, with nothing to simulate.

## Health, doctor and reset

- `GET /api/health` returns `demo-health/1` for the shelf itself. The shelf's server polls each registered demo's `/api/health` (3 s timeout, 4 KB cap, 12 at a time). The page never waits for a poll: it gets the last result at once, a result older than 10 s is re-polled behind the request, and the server also re-polls every 30 s. Only a result older than 2 minutes (or none yet) makes a request wait. A demo with no endpoint but a page that loads shows "Up (no health contract)"; one that does not answer shows "Down". Contract in [docs/health-contract.md](docs/health-contract.md).
- `npm run doctor` prints one line per check and exits 1 on failure: Node, port, registry, catalog, Docker CLI and context, and whether the start agent is running.
- There is nothing to reset: the shelf keeps no run state. Your own entries live in `.data/demos.local.json`.

## Docker

```
npm run agent      # leave it running: starts the agent and the container, https://local.ping-devops.com:8443 (the lab-proxy; direct: http://127.0.0.1:4400)
npm run docker     # the container alone (the agent must already be running)
```

The container is published on `127.0.0.1` only. It has no Docker socket or writable demo-folder mount. The registered demo-source root is read-only, at the same absolute container path, for bounded assistant documentation (see Optional AI). `npm run docker:down` stops it.

## Tests

```
npm test
```

On Node 26: 437 server tests and 138 web tests pass. `npm run e2e` drives a real browser against fake demos (needs Playwright's Chromium, not run in CI).

## Troubleshooting

- **Start says "the start agent is not running".** In the shelf folder run `npm run agent` and leave it running.
- **"The start agent refused the shelf's token".** Run `npm run docker` again; it gives the container the current token.
- **"Docker's context is not OrbStack".** Run `docker context use orbstack`.
- **A card says "Not installed" but the demo is cloned.** The registered path is relative to the folder above the shelf (or `SHELF_DEMO_ROOT`). Put the demo there, or set `SHELF_DEMO_ROOT`, then press Refresh. The compose-file check is read fresh each time; the Docker image check is cached for up to 30 s.
- **"Its compose file was not found beside the shelf".** The registered path is relative to the folder above the shelf. Some apps (privilege-demo, privilege-map, agent-mcp-door-demo) live in `AI-DEMO-Standalone/standalone/`: put the shelf there too, or set `SHELF_DEMO_ROOT`.
- **A demo is running but shows Down.** Check its health route with `curl -H 'Host: 127.0.0.1:<port>' http://127.0.0.1:<port>/api/health`. The shelf connects through `host.docker.internal` and sends that Host header.
- **Port taken.** See the ports section above.

## Ownership

Owner: the Ping AI demo family maintainers. Licence: MIT ([LICENSE](LICENSE)). Report problems as an issue on https://github.com/curtismu7/demo-shelf-LAB.

## How demos get on the shelf

Every -LAB app ships `docs/shelf-entry.json` and a `scripts/shelf-register.mjs`. On `npm start` the app looks for a `demo-shelf-LAB` folder next to it. If its id is already on the shelf (the committed `data/demos.json` or your `.data/demos.local.json`) it does nothing. If not, it appends its entry to `.data/demos.local.json` and prints one line. Restart the shelf to see the new card. No shelf folder, or `SHELF_AUTOREGISTER=0`: it skips and the app starts as normal. An app started only with `docker compose up` cannot reach your shelf folder, so it does not register; run its `npm start` once, or add its entry by hand ([docs/registry.md](docs/registry.md)).

## Verification marks

Each tile can show a green **Verified** check or an amber **In progress** check, with a short note, so users know which demos have been checked. Set them on the **Verification** page (the header link, or `#/verify`). They are saved on your machine and shipped to everyone with `npm run verification:publish` and a pull request. See [docs/verification.md](docs/verification.md).

## Docs

- [docs/health-contract.md](docs/health-contract.md): the `demo-health/1` field table, what each light tells you, and a short example for adding `GET /api/health` to a demo.
- [docs/verification.md](docs/verification.md): the Verified / In progress marks, the Verification page, and how marks ship.
- [docs/registry.md](docs/registry.md): the registry files, every field, tags, and the catalog regeneration command.
- [docs/security.md](docs/security.md): loopback, no secrets, the Start / Stop allowlist, the read-only install check, the SSRF stance.
- [CHANGELOG.md](CHANGELOG.md).

## Gateway Suite LAB (D115): useful commands

The newest lab on the shelf, catalog D115. Repo: https://github.com/curtismu7/gateway-suite-LAB

```bash
# Open it
open https://local.ping-devops.com:8443/gateway-suite/   # through the lab-proxy (one domain)
open http://127.0.0.1:5750/                              # direct loopback

# Container state / logs / restart
docker ps --filter name=gateway-suite-lab
docker logs -f gateway-suite-lab
docker stop gateway-suite-lab && docker start gateway-suite-lab

# Rebuild from scratch
cd ~/Development/_archived-working-copies/gateway-suite-LAB
docker --context orbstack compose up --build -d

# Health + mode checks
curl -s http://127.0.0.1:5750/api/health
curl -s http://127.0.0.1:5750/api/info
curl -s -X POST -H 'Content-Type: application/json' -H 'Origin: http://127.0.0.1:5750' \
  -d '{"source":"real"}' http://127.0.0.1:5750/api/mode   # expect 409 until .env has CENTRAL_AGENT_A2A_URL

# Tests
cd ~/Development/_archived-working-copies/gateway-suite-LAB
npm test    # server 25 + web 8

# CI
gh run list --repo curtismu7/gateway-suite-LAB --limit 3
```

Real mode (owner-run): add `CENTRAL_AGENT_A2A_URL` + `CENTRAL_AGENT_A2A_BEARER` to `~/Development/.env`, then `docker restart gateway-suite-lab`; the Real button lights up.

## Registry and catalog

`data/demos.json` is the committed seed: the -LAB apps. Put your own entries or overrides in `.data/demos.local.json`, merged over the seed by `id`. Details in [docs/registry.md](docs/registry.md).

Each entry carries `addedAt`, the date (or full ISO timestamp) the app joined the shelf. A new app sets it to its registry PR's merge date. The **What's new** chip next to the Where filter shows how many demos were added in the last 48 hours (rolling, from the server's clock) and narrows the shelf to them; those cards carry a **New** badge. With nothing new, the chip is hidden.

Each demo is either installed (runs on your machine, the default), mock (a hosted mock-only copy at `mockUrl`), or both. The page has an All / Installed / Mock filter. No mock copy is registered today, so Mock is empty.

`data/catalog.json` is curated: only standalone apps and accepted proposals. To parse the whole plan into a scratch file instead (deterministic, never over the curated one):

```
npm run catalog -- /path/to/standalone-demo-family-plan.md --out /tmp/full-plan-catalog.json
```

## Tags and search

Every demo carries tags (Ping products, use cases, simulated or real, standards and protocols, and what we built, such as an MCP server we wrote). Open "Filter by tag", click chips (inside a group they are alternatives, across groups they all apply), type in the search box to match names, descriptions and tags, and share the filtered view by its address. How to add tags and groups: [docs/registry.md](docs/registry.md#tags).

## Safety

The container is published on `127.0.0.1` only and has no Docker access. Start / Stop runs only `docker compose up -d` or `down` for a registered demo, from a same-origin click, and only when Docker's context is OrbStack. The start agent listens on loopback with a token. The shelf fetches only registered URLs. Full notes, including the trust boundary, in [docs/security.md](docs/security.md).
