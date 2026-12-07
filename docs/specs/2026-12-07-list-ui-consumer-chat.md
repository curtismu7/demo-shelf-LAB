# Shelf list UI + consumer "Find a demo" spec

**Status:** built (2026-12-07; owner go still needed before merge)   **Owner:** curtismu7   **Tier:** 2 (colleagues use the shelf)
**Design source:** owner picked mock B2 (`~/Development/shelf-mocks-2026-12-07/shelf-mock-B2-list-consumer-agent.html`): mock B's sidebar + list, concept 2's rows, open button and Actions menu (`docs/mockups/concept-2.html` in the ui-mockups worktree), and the consumer agent look (AI-DEMO-Standalone `docs/specs/2026-12-07-consumer-first-standard.md`, kit round 6 `consumer.css`) for Find a demo. Owner answers: use concept 2 for not-installed rows (disabled **Setup needed**, install from Actions); Story walkthrough only where a lab has a story.

## Goal
The shelf has 119 demos and 15 equal-weight header buttons. Make it easy to scan and to know what every control does: one sidebar of filters, one compact row per demo with one main button and one labelled Actions menu, two header menus, and a floating consumer-style assistant that helps pick a demo to run or learn from. Behaviour and server APIs do not change.

## Acceptance criteria (each a test in `web/src/__tests__`, or a browser check)
1. **Header.** Brand + version, the Mock/Real control (rule 19: Real disabled with the server's reason, `data-testid` mode-mock/mode-real kept), the running meter (`running-limit`, "N of MAX running"), **Find a demo**, **Group actions ▾**, **Settings ▾**, **Help**. No other buttons in the header.
2. **Group actions** (a `details` menu; every item has a bold title and a one-line hint): Bring back what was running (restore), Stop demos, keep shared services, Stop demos and shared services (danger), Deploy every stopped demo (deploy all), Refresh status. Each runs the same function as today and is disabled under the same conditions.
3. **Settings**: Privilege gateway (radio list, only when `/api/gateway` is available, current one checked, the after-switch note), Appearance (Auto/Light/Dark, `data-testid="theme"`), Presentation view (checkbox, same `present` state), Privilege setup checks (opens today's panel), Verification (link to `#/verify`).
4. **One update line.** Release notes and the Updates banner become one slim line ("Shelf update ready" with new-lab count or the notice) with **Copy update command** and **What's new**. What's new opens the release notes and new-labs list in a drawer. Nothing auto-expands above the list. Dismiss keeps today's localStorage keys and rules (comes back when the content or version changes).
5. **Sidebar.** Show: All / Ready to open (running) / Stopped (offline) / Not deployed (the `new` bucket: not installed, mock copies and planned ideas; review 2026-12-07) / Added in the last 48 h, each with its count, one pressed at a time. Then Search (same fields as today, `?q=` kept), Where it runs (select: All / Installed / Mock), Ping product (select, `?tags=` kept), Tags (a menu of checkboxes per tag group with counts, OR within a group, AND across groups, Clear tags), Starter sets (one row per set with its count, description and **Start**).
6. **Rows.** One row per demo: kind icon, name, New badge, verification badge, "catalog id · kind · runtime", one-line description; status pill (Ready to open / Needs setup / Starting / Stopped / Not installed / Planned …, from today's states); a "what to do next" line; one main button; one **Actions ▾** menu.
   - Up: main **Open demo** (link, new tab, `proxyUrl` first). Actions: Details & troubleshooting, Source & documentation (when repo), Copy start command, Copy demo link, **Stop this demo** (danger, when it can stop).
   - Installed, down: main **Start demo**. Actions: Details, Source, Update code, then start (when repo; today's Deploy), Copy start command, Copy demo link.
   - Not installed: main **Setup needed**, disabled. Actions: Install and start (deploy, when repo), Copy install command (clone command), Read setup instructions (repo), About this demo.
   - Planned: status Planned, main **Details**. Mock copies: no Start/Stop.
   - `startEnabled` false or Present on: no Start/Stop/Deploy anywhere (today's rule). Disabled reasons come from `startAvailability` as today.
   - Starting spinner, stalled note, refused-action error (`card-error`), not-built note and Needs-shared-Ping warnings show under the row, full width.
7. **Find a demo** is a floating, non-modal panel in the consumer look: launcher bottom-right and the header button both open it; dark bar with title, Expand (full page) and Close; drag by the bar on wide screens; full screen below 600 px; greeting "How can I help?" with the three example prompts; your bubble on the right; the Ping mark as the agent's avatar, dancing with "Working on it…" while a reply is pending (still under reduced motion); the answer text with citations as today; one reply card per cited demo with its status and its own main button (Open / Start / Setup needed) plus **Show in list** (sets the search to that demo); **Start over** clears the conversation; the start-proposal confirm, error + Try again and not-configured text stay. Same `/api/chat` contract.
8. **Room for the panel.** On screens ≥ 1000 px the list area makes room for the open panel, so no row sits under it.
9. **Styles.** `styles.css` uses `standalone-ui.css` colour tokens only (no colour literals, no `prefers-color-scheme`, no `!important`, no italics), BEM names; light and dark both readable.

## Unhappy paths (each needs a check)
- Empty filter result: "No demos match these filters" with Reset filters.
- Agent down / token rejected: today's warning line; main Start buttons disabled with the reason.
- Start refused: the row shows the reason; the Actions menu still opens.
- Chat not configured: the panel shows today's not-configured text, no composer.
- Chat error: inline error with Try again; the question is not lost.
- Long names and descriptions: row text clamps to one line, the name wraps, buttons never overflow (checked at 1280 and 390 px).
- Stop all / Deploy all already running: their menu items are disabled with a spinner, as today's buttons.
- Keyboard: every menu opens with Enter/Space and closes with Escape; focus returns to the summary.

## Out of scope
Server and API changes; the Verification page; the consumer kit itself (no vendoring of `shared/agent-run`); Show each step (the shelf chat has no steps); a Story walkthrough button (no story metadata on the shelf yet); sorting controls.

## Protected / must not break
Start/Stop/Deploy/Stop all/Deploy all/Restore/Start set behaviour and guards; the agent token flow; the `?q=` / `?tags=` address; localStorage keys (`shelf-theme`, `shelf-updates-dismissed`, `shelf-notes-hidden`, `shelf-releases-seen`); rule 19 control; vendored files (`standalone-ui.css`, `top-menu/*`, `VerifyMark.*`) untouched; the clone command built as text from the checked `repo`.

## Verification plan
`npm test` (server + web) on the Air via `air-test`; `npm run build`; `npm run doctor`; a browser run of the built shelf at 1440 and 390 px with the real registry (Mock; no chat question is sent, so no Polaris call); `/code-review` on the diff; owner go before merge, pin and redeploy.

## Evidence (2026-12-07)
- Air unreachable (ssh timed out), so the gate ran locally: server 30 files / 500 tests pass; web 5 files / 165 tests pass; `npm run build` OK; `npm run doctor` all ok except "port 4400 in use" (the live shelf); `npm run e2e` 17/17 checks pass.
- Browser (Playwright, Chromium, dev server against the live registry, read-only GETs only, no chat question sent): 119 rows at 1440 px light and dark and at 390 px, menus open, chat panel open, zero page errors. With the panel open, rows switch to a compact layout so Open demo and Actions stay in view.
- Keyboard: Details chosen from a row's Actions menu returns focus to that menu's summary on Close (browser check, plus a unit test that fails without the fix).
