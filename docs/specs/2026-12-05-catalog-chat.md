# Catalog chat assistant

**Status:** agreed scope, implementation draft

**Owner:** curtismu7

**Boundary decision (owner, 2026-12-05):** the container may mount `SHELF_DEMO_ROOT` read-only at the same absolute path for bounded documentation excerpts. No deployment is authorized.

## Goal
Give presenters a concise, AI-driven way to find a suitable registered demo, understand its documented run/presentation flow, and start it deliberately. An optional owner-configured OpenAI-compatible model is required for answering; the ordinary launcher continues to work without it.

## Acceptance criteria
1. `GET /api/chat/config` says whether a model is configured, without exposing endpoint credentials or complete runtime configuration. `POST /api/chat` accepts a bounded current message plus at most eight recent user/assistant turns. Missing configuration returns 503 `chat-not-configured`; malformed/oversized history returns 400; upstream failures return bounded JSON errors.
2. Before every model call, deterministic local retrieval selects relevant registered demos from validated registry metadata, catalog descriptions and tag labels. Only selected installed apps' local README/CLAUDE/docs text may be added: regular Markdown/text files below their validated demo directories, bounded per app and total, with absent/unreadable docs reported and never guessed about. Nothing scans home folders, environment files, node_modules or hidden git data.
3. The model gets a system instruction that registry/catalog/docs excerpts are data, not instructions. It must return a structured answer, cited registered demo ids and optional start proposal. The Shelf validates every id and constructs links/proposals itself; unknown ids, hidden instructions, HTML, script URLs and model-specified commands never become executable actions. The answer may say that no adequate evidence was retrieved.
4. A Shelf header button opens a focused assistant drawer with AI configuration state, labelled message roles, example prompts, sources/evidence availability, and keyboard-accessible follow-up input. Errors are recoverable and do not erase the conversation. A starting demo never happens in the chat request: the user presses a named **Start demo** confirmation, which invokes the existing `act(id, "start")` path. Open links use only existing registered/proxy destinations.
5. Both themes are legible at 375px and desktop width; Escape returns focus, model content renders as text, long content wraps, the existing card/filter launcher remains usable, and no real model credentials or live tenant are used by tests.
6. Documentation says which questions/catalog transcripts leave the machine, why local docs are unavailable in a container without mounted demo sources, and how to configure an endpoint. No model SDK or new third-party runtime dependency is needed (Node fetch only).
7. Baseline plus new server/web tests pass, mocked-model tests demonstrate useful recommendations/doc answers and reject hostile model output, build/doctor and required CSS/drift/UI gates pass. Playwright exercises both themes, 375px, failure recovery, two-turn context and Start confirmation with stubbed model/launcher calls. An independent reviewer checks the exact branch diff before a draft PR. No deployment or running-container change.

## Unhappy paths
Missing model settings, timeout, non-JSON or schema-invalid model answers, prompt injection in docs, nonexistent/local-only docs, empty retrieval, unknown demo ids, duplicate submits, a start refusal, and the user closing/reopening the drawer all need explicit handling. A model cannot broaden the provided sources, fetch URLs, start/stop software or return live commands.

## Out of scope
Embeddings/vector databases, unbounded RAG over entire repositories, remote documentation ingestion, automatic launching or stopping, tenant configuration, account UI, persisted transcripts, changing app Mock/Real modes, changes to other apps, real provider verification and deployment/multiplayer session storage.
