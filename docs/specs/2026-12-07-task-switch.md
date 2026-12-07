# Task switch (concept 3) spec

**Status:** built (2026-12-07; owner go needed before merge)   **Owner:** curtismu7   **Tier:** 2 (colleagues use the shelf)

## Goal
Add concept 3's "What would you like to do?" choice to the list shelf from #139 without losing anything it has. A task is a preset over the controls the shelf already has (Presentation view, Show, filters). After choosing one, every control still works as before.

## Acceptance criteria
1. **Task switch.** Under the header there is a group "Choose your task" with three buttons, one pressed at a time: **Present a demo**, **Develop & test** (the default) and **Explore all demos**. Each has a one-line hint under it.
2. **Develop & test** is the #139 shelf exactly. Choosing it turns Presentation view off and sets Show to All demos. Search and tags stay as they are.
3. **Present a demo** turns Presentation view on (as today, this hides Start, Stop, Group actions and owner notes) and sets Show to Ready to open.
   - In the sidebar, the Show list, Where it runs, Ping product, Tags and Starter sets are replaced by **Collections**. These are the **Use cases** tag group as single-choice buttons, with "All ready demos" first. Each shows its count of ready demos, and a collection with none is disabled.
   - Choosing a collection filters by that tag alone. Search stays.
   - A line over the list says that only running demos are shown, and that Develop & test or Explore all demos shows the rest.
4. **Explore all demos** turns Presentation view off, sets Show to All demos, and clears search, tags and Where it runs. It keeps the full sidebar, but hides Starter sets and Group actions, because bulk start and stop is a Develop task. Row Actions stay.
5. **Linked to Settings.** Ticking Presentation view in Settings selects Present a demo, and unticking it selects Develop & test. The task is the only new state.
6. **Remembered.** The task is stored in localStorage as `shelf-task` and restored on load. On load the preset is not re-applied over a `?q=` or `?tags=` address: the address wins, and Present then keeps Show at its preset.
7. **No new tokens.** Styles use `standalone-ui.css` tokens only, with the demo-shelf-LAB CLAUDE.md rules.

## Unhappy paths
- No Use cases tag group in the data: Present shows "All ready demos" alone, with no error.
- Nothing is running: Present shows the empty state, plus the hint to switch to Develop & test.
- An unknown `shelf-task` value: Develop & test.
- localStorage blocked (private mode): the task works for the session and is not remembered.
- At 390 px the switch wraps to a column, and each button stays at least 44 px tall.

## Out of scope
- A `?task=` address parameter.
- Bigger presenter cards or a new card layout. Present uses the existing rows and Presentation view.
- Talking points or a walkthrough item, since the shelf has no story metadata.
- Server changes.

## Protected / must not break
Everything in `2026-12-07-list-ui-consumer-chat.md` "Protected"; the `?q=` / `?tags=` address; the Presentation view behaviour; the Find a demo panel; the vendored files.

## Verification plan
- Unit tests for criteria 1–6 and the unhappy paths. `npm test` runs on the Air via `air-test`, or locally if the Air is down, saying so.
- `npm run build`, `npm run doctor` and `npm run e2e`.
- A Playwright look at 1440 and 390 px, light and dark, in each task.
- `/code-review` on the diff.
- Owner go before merge and redeploy.

## Evidence (2026-12-07)
- The gate ran locally because the Air was unreachable:
  - server: 500 tests pass;
  - web: 182 tests pass, 15 of them new task-switch tests (6 added for the review fixes);
  - `npm run build`: OK;
  - `npm run e2e`: 17/17;
  - `npm run doctor`: all ok except "port 4400 in use", which is the live shelf.
- Browser check: Playwright against the live registry, using only read-only GETs.
  - Develop & test: 119 rows.
  - Present: 41 running rows, Collections from the Use cases group, no Group actions. Checked in light and dark.
  - Explore: 119 rows, no Group actions.
  - 390 px: the switch stacks and drops its hints.
  - No page errors.
