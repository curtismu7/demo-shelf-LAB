# HTTPS loopback probe spec

**Status:** built (criteria 1-6 verified; 7 waits for the merge and shelf redeploy)   **Owner:** curtismu7 (merge on the owner's go)

## Goal
Two registered labs, `poppy-demo` (5450) and `poppy-verification` (7821), serve HTTPS only, with a self-signed certificate. The shelf registers them as `http://localhost:<port>`, so the probe never gets an answer: the tile stays Down while the lab runs, Stop stays disabled, and the copied start command's health wait always runs its full 2 minutes (shelf controls sweep, 2026-12-06). Register them as `https://` and teach the probe and the start command to read a loopback HTTPS demo.

## Acceptance criteria
1. In a container (`SHELF_PROBE_HOST` set), an `https://localhost|127.0.0.1|[::1]:<port>` URL connects over TLS to the probe host on that port, sends the registered Host header, and accepts the demo's self-signed certificate. Test: a real HTTPS server with a self-signed certificate answers 200 through `createProbeFetch`, and the server saw the registered Host.
2. Host-run (no `SHELF_PROBE_HOST`), the same URL connects to the registered loopback name itself and accepts the self-signed certificate. Test: as in 1, with no probe host.
3. Certificate checks stay on for every non-loopback URL: an `https://<allowed SE host>` still goes through plain `fetch`. Test: the existing "plain fetch for anything that is not loopback" test, extended.
4. Loopback `http` behaves as before: rewritten to the probe host in a container, plain `fetch` host-run. Existing tests unchanged and passing.
5. The start command's health wait uses `curl -k` for a loopback `https` URL only. Test: `startScript` with `https://localhost:5450` contains `curl -ksfso /dev/null https://localhost:5450/api/health`; with `http://` it is unchanged.
6. `data/demos.json`: `poppy-demo` and `poppy-verification` `url` become `https://localhost:5450` and `https://localhost:7821`. Registry validation passes.
7. Live, after merge and a shelf rebuild: both tiles show Ready while the labs run, Stop is enabled, and the copied command's health wait ends as soon as the lab is healthy.

## Unhappy paths
- Lab stopped: TLS connect refused, so Down / unreachable, as for `http` today. Test: closed port gives a rejected probe.
- A plain-HTTP server on a port registered as `https`: the TLS handshake fails, so the probe fails (Down), never a crash.
- Hung TLS handshake: the existing per-request timeout (`AbortSignal`) still applies, because the signal is passed to the request.
- A status outside 200-599 over TLS: still a failed probe (same response code path as `http`).
- Redirects: still handed back unfollowed and checked against the registered origin (`https://localhost:5450`).

## Out of scope
- Other labs (the 2026-12-06 scan found only these two HTTPS-only labs among 118).
- The local override `.data/demos.local.json` on this Mac: it overrides `url` by id, so after merge both entries are edited by hand (backup first), not in this PR.
- Changing either lab to serve HTTP.

## Protected / must not break
- SSRF stance: the probe still fetches only the registered `url` + `healthPath` (and `/`); no request can choose the host. Certificate checks are skipped only for the three loopback names, whose traffic never leaves the machine. The health probe is an unauthenticated `GET`; the optional notice and metadata URLs share the fetch, so a loopback `https` value there is read the same way (documented in `docs/security.md`).
- `docs/security.md` is updated to say loopback `https` is rewritten too, without certificate checks.

## Verification plan
`npm test` (server + web) and `npm run doctor` on the Air (fallback local if unreachable, said so). Independent `/code-review` of the diff. After the owner's go: merge, redeploy both shelf parts (container and start agent), fix the two local override entries, and recheck criterion 7 on both tiles, then update `SHELF-START-SWEEP.md`.

## Evidence (2026-12-06, local: the Air was unreachable)
- Criteria 1-5 and the unhappy paths: `server/test/probe.test.js` ("probe fetch for a loopback https demo", 7 tests, a throwaway self-signed certificate made by `openssl` per run) and `server/test/openPath.test.js` (curl -k). Five of them failed before the change (self-signed refused, https sent to plain fetch, no `-k`) and pass after.
- Criterion 6: `npm run doctor`: registry valid (116 demos).
- Gate: `npm test` server 495 + web 158 pass; `npm run build` OK; `scripts/check-no-ai-attribution.sh` 0.
- Live, read-only, before merge: `probeDemo` with the new probe against the running labs: `poppy-demo` and `poppy-verification` read `ready` host-run and container-style; the old `http://localhost:5450` reads `down / unreachable`, as on the shelf today. `curl -ksfso` exits 0 on both health URLs. (On this Mac plain `curl` also trusts the labs' certificate through the system keychain; Node's `fetch` does not read that store, so the probe needs the change either way, and `-k` covers machines without that trust.)
