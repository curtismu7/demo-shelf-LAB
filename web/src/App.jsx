import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Card, Drawer } from "./Card.jsx";
import { LABELS, BUCKETS, BUCKET_OF_STATE } from "./status.js";
import ShelfLink from "./components/ShelfLink.jsx";
import HelpDrawer from "./components/HelpDrawer.jsx";
import ChatDrawer from "./components/ChatDrawer.jsx";

const REFRESH_MS = 30000;
// After Start returns, compose has only created the containers. The card keeps its spinner and the shelf looks again every
// START_POLL_MS until the demo answers its health check, or START_WAIT_MS passes (then the card says it did not come up).
const START_POLL_MS = 2500;
const START_WAIT_MS = 120000;

// What a refused Start / Stop means, in words a person can act on.
const WHY = {
  "agent-not-running": "the start agent is not running. In the demo-shelf-LAB folder run: npm run agent",
  "agent-token-rejected": "the start agent rejected the shelf's token. Restart the shelf with: npm run docker",
  "compose-file-missing": "its compose file was not found beside the shelf. Check the registered path in Details",
  "docker-context-not-orbstack": "Docker's context is not OrbStack. Run: docker context use orbstack",
  "docker-unavailable": "Docker is not running. Start OrbStack",
  timeout: "Docker took too long (the first Start builds the image and may need a few minutes). Check the demo's logs",
  busy: "another start or stop for this demo is still running",
  "is-the-shelf": "that entry is the shelf itself, and Stop would take the shelf down. Stop it from a terminal with npm run docker:down",
  "no-repo": "no GitHub repo is registered for this demo. Use Start",
  "no-demo-root": "no demo root folder is set (SHELF_DEMO_ROOT); the shelf does not know where to clone",
  "git-clone-failed": "cloning the repo failed. Check the repo URL in Details and your network",
  "git-pull-failed": "updating the repo failed (it may have local changes). Update it from a terminal, then press Start",
  "detached-head": "the repo folder is on a detached HEAD that is behind main. In that folder run: git checkout main  (then press Deploy again)",
  "git-fetch-failed": "could not fetch the repo (network?). Try again, or update the folder from a terminal",
  "deploy-dir-not-a-repo": "the deploy folder exists but is not a git clone. Remove or rename it, then press Deploy again",
  "deploy-needs-host-shelf": "Deploy works when the shelf runs on the host (npm start), not in the container",
  "compose-failed": "docker compose failed. Its output:",
  "agent-bad-reply": "the start agent gave an answer the shelf could not read. Restart it: npm run agent",
  internal: "the shelf hit an internal error. Check its logs (docker compose logs)",
};

// The words for a refused action: the plain-words reason for the error code (codes like too-many-running:13:10 match on the part
// before the first colon), then the agent's own output when it sent one (the limit refusal, the network-pool fix, compose errors).
function whyText(e) {
  const reason = WHY[e.message] || WHY[String(e.message).split(":")[0]];
  const parts = [reason, e.output].filter(Boolean);
  return parts.length ? parts.join(" ") : e.message;
}

async function call(path, method = "GET", jsonBody) {
  const res = await fetch(path, {
    method,
    ...(jsonBody !== undefined ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(jsonBody) } : {}),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(body.error || `HTTP ${res.status}`), { output: body.output });
  return body;
}

// Minimal markdown for the release notes: bold, inline code, bullets, headings.
const UPDATE_COMMAND = "curl -fsSL https://raw.githubusercontent.com/curtismu7/AI-DEMO-Standalone/main/scripts/install.sh | bash";
// "added 5 hours ago" for the Updates banner's new-lab list.
function hoursAgo(at) {
  const h = Math.floor((Date.now() - Date.parse(at)) / 3600000);
  if (!(h >= 1)) return "less than an hour ago";
  return h === 1 ? "1 hour ago" : `${h} hours ago`;
}

function mdToNodes(md) {
  const inline = (t) => t
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
    .replace(/`([^`]+)`/g, "<code>$1</code>");
  const out = [];
  for (const raw of md.split("\n")) {
    const line = raw.trim();
    if (!line) { out.push("<div style='height:6px'></div>"); continue; }
    if (line.startsWith("- ")) { out.push(`<div style='margin:2px 0 2px 14px;text-indent:-10px'>• ${inline(line.slice(2))}</div>`); continue; }
    if (/^\*\*[^*]+\*\*$/.test(line)) { out.push(`<div style='font-weight:700;margin-top:8px'>${inline(line)}</div>`); continue; }
    out.push(`<div>${inline(line)}</div>`);
  }
  return out.join("");
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

function toItems(data) {
  // Every item lands in exactly one bucket. A demo that answers health is Running;
  // one in the catalog/GitHub but not deployed here is Not deployed; everything else
  // (cloned/installed but not answering) is Offline.
  const reg = data.demos.map((d) => {
    const stateBucket = BUCKET_OF_STATE[d.status?.state] || "offline";
    const installed = d.where === "installed" || d.install === "installed" || !("where" in d);
    let bucket;
    if (stateBucket === "running") bucket = "running";
    else if (!installed || d.install === "not-installed") bucket = "new";
    else bucket = stateBucket === "new" ? "new" : "offline";
    return { ...d, planned: false, bucket };
  });
  const planned = data.planned.map((p) => ({ ...p, catalogId: p.id, planned: true, bucket: "new" }));
  return [...reg, ...planned];
}

const THEMES = [["auto", "Auto"], ["light", "Light"], ["dark", "Dark"]];
const WHERES = [["all", "All"], ["installed", "Installed"], ["mock", "Mock"]];

// Filter state that is worth sharing lives in the address: ?q=oidc&tags=pingfederate,real
function fromAddress() {
  try {
    const p = new URLSearchParams(window.location.search);
    return {
      q: p.get("q") || "",
      tags: new Set((p.get("tags") || "").split(",").map((t) => t.trim()).filter(Boolean)),
    };
  } catch {
    return { q: "", tags: new Set() };
  }
}

export default function App() {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  // A manual Refresh is waiting on the server (it re-checks every demo, so it can take seconds). The chips keep their old counts meanwhile.
  const [refreshing, setRefreshing] = useState(false);
  const [busy, setBusy] = useState(false);
  // Which card action is in flight, as "id/action", so that card can show a spinner while it waits.
  const [activeAction, setActiveAction] = useState(null);
  const [note, setNote] = useState(null);
  // A refused Start / Stop / Deploy, shown on that card until its next action: { [id]: "Start did not run: ..." }.
  const [cardErrors, setCardErrors] = useState({});
  // The Updates banner: labs added to the family in the last 48 hours (/api/new-apps) plus the UPDATES.md notice
  // (/api/notice). null until both answered. Closing it stores what it showed and leaves a one-line strip
  // (Show re-opens it for this visit only); it opens again by itself when that content changes.
  const [updates, setUpdates] = useState(null);
  const [updatesExpanded, setUpdatesExpanded] = useState(false);
  const [updatesDismissed, setUpdatesDismissed] = useState(() => {
    try { return window.localStorage.getItem("shelf-updates-dismissed"); } catch { return null; }
  });
  // Release notes: { version, notes, updateCommand } from /api/releases.
  // Open by default when `version` differs from the last one the user dismissed;
  // the dismissal persists in localStorage until the next version appears.
  // notesHidden records the user closing the panel THIS version showed; once set,
  // even the auto-open and the strips' Show buttons leave it closed until the
  // version changes — the choice survives reloads and restarts.
  const [releases, setReleases] = useState(null);
  const [notesOpen, setNotesOpen] = useState(false);
  const [notesHidden, setNotesHidden] = useState(() => {
    try { return window.localStorage.getItem("shelf-notes-hidden"); } catch { return null; }
  });
  const [releaseVersion, setReleaseVersion] = useState(null);
  const [announce, setAnnounce] = useState("");
  const [where, setWhere] = useState("all");
  // The status chips in the summary row: "all" or a bucket id from status.js. Clicking the active one clears it.
  const [status, setStatus] = useState("all");
  const [text, setText] = useState(() => fromAddress().q);
  const [picked, setPicked] = useState(() => fromAddress().tags);
  // "What's new": only demos the server marks isNew (added within its rolling newWindowHours).
  const [newOnly, setNewOnly] = useState(false);
  const [present, setPresent] = useState(false);
  const [tagsOpen, setTagsOpen] = useState(false);
  // The tag panel's Close button: once closed it stays closed across reloads until Filter by tag opens it again.
  // Picked tags keep filtering while it is closed; the collapsed line says how many are on.
  const [tagsClosed, setTagsClosed] = useState(() => {
    try { return window.localStorage.getItem("shelf-tags-closed") === "1"; } catch { return false; }
  });
  const setTagsPanel = (closed) => {
    setTagsClosed(closed);
    setTagsOpen(!closed);
    try { window.localStorage[closed ? "setItem" : "removeItem"]("shelf-tags-closed", "1"); } catch { /* the choice is a convenience */ }
  };
  const [theme, setTheme] = useState(() => {
    try { return window.localStorage.getItem("shelf-theme") || "auto"; } catch { return "auto"; }
  });
  const [open, setOpen] = useState(null);
  const [helpOpen, setHelpOpen] = useState(false);
  const [chatOpen, setChatOpen] = useState(false);
  const [chatConfig, setChatConfig] = useState(null);
  const chatBtn = useRef(null);
  const helpBtn = useRef(null);
  const loadChatConfig = useCallback(() => call("/api/chat/config").then(setChatConfig).catch(() => setChatConfig({ configured: false })), []);
  useEffect(() => { loadChatConfig(); }, [loadChatConfig]);
  const prev = useRef(null);
  const opener = useRef(null);
  const closeRef = useRef(null);

  const load = useCallback(async (refresh) => {
    try {
      const next = await call(refresh ? "/api/shelf/refresh" : "/api/shelf", refresh ? "POST" : "GET");
      if (prev.current) {
        const changes = next.demos
          .filter((d) => prev.current[d.id] && prev.current[d.id] !== d.status.state)
          .map((d) => `${d.name} is now ${LABELS[d.status.state] || d.status.state}`);
        if (changes.length) setAnnounce(changes.join(". "));
      }
      prev.current = Object.fromEntries(next.demos.map((d) => [d.id, d.status.state]));
      setData(next);
      setError(null);
    } catch (e) {
      setError(e.message);
    }
  }, []);
  const refreshNow = useCallback(async () => {
    setRefreshing(true);
    try { await load(true); } finally { setRefreshing(false); }
  }, [load]);

  // Rule 19: the Mock/Real toggle. The shelf is a launcher with no live mode, so Real is always disabled
  // with the server's reason; the control still exists in the header and reports the honest answer.
  const [modeInfo, setModeInfo] = useState(null);
  useEffect(() => { call("/api/info").then(setModeInfo).catch(() => {}); }, []);
  // Gateway target switch (owner tool): which Privilege gateway the demo app points at.
  // Load once; refresh after a switch. Available only when the host has the profiles file.
  const [gw, setGw] = useState(null);
  const [gwBusy, setGwBusy] = useState(false);
  const loadGw = useCallback(() => { call("/api/gateway").then(setGw).catch(() => setGw({ available: false })); }, []);
  useEffect(() => { loadGw(); }, [loadGw]);
  // Privilege/PingID setup + debug (owner tool): read-only checks + runbook.
  const [psetup, setPsetup] = useState(null);
  const [psetupOpen, setPsetupOpen] = useState(false);
  const [psetupBusy, setPsetupBusy] = useState(false);
  const loadPsetup = useCallback(() => {
    setPsetupBusy(true);
    call("/api/privilege-setup").then(setPsetup).catch(() => setPsetup({ ok: false, error: "unavailable" })).finally(() => setPsetupBusy(false));
  }, []);
  async function switchGw(profile) {
    if (!profile || gwBusy) return;
    setGwBusy(true);
    setNote(`Switching the gateway target to ${profile}...`);
    try {
      const r = await call(`/api/gateway/${encodeURIComponent(profile)}`, "POST");
      const parts = [`Gateway target switched to ${profile}`];
      if (r.bff === "written") parts.push("BFF .env updated — run: cd ~/Development/AI-DEMO2 && docker compose up -d demo-api-server (up -d, not restart)");
      if (r.agents === "written") parts.push(r.recreate === "ok" ? "agent containers recreated" : `agent .env written, but the recreate failed (${r.recreate})`);
      if (r.claude === "written") parts.push("Claude Code entry updated — run /mcp to re-auth");
      setNote(parts.join(" · "));
      setAnnounce(`Gateway switched to ${profile}`);
    } catch (e) {
      const why = e.message === "no-profiles-file" ? "no gateway profiles file on this host" : e.message;
      setNote(`Gateway switch did not run: ${why}`);
    }
    setGwBusy(false);
    loadGw();
  }
  const selectMode = useCallback(async (source) => {
    if (source === (modeInfo?.source || "mock")) return;
    try {
      const r = await call("/api/mode", "POST");
      // call() only throws on !ok: a mock switch returns 200 and the info is refreshed.
      void r;
      setModeInfo(await call("/api/info"));
      load(true);
    } catch (e) {
      setAnnounce(e.message);
    }
  }, [modeInfo, load]);

  useEffect(() => {
    load(false);
    const tick = () => { if (!document.hidden) load(false); };
    const t = setInterval(tick, REFRESH_MS);
    document.addEventListener("visibilitychange", tick);
    return () => { clearInterval(t); document.removeEventListener("visibilitychange", tick); };
  }, [load]);

  // Updates banner: fetched once per page load; the server caches upstream (notice 5 min, new apps 10 min).
  useEffect(() => {
    const get = (u) => fetch(u).then((r) => r.json()).catch(() => null);
    Promise.all([get("/api/new-apps"), get("/api/notice")]).then(([n, b]) => {
      const apps = Array.isArray(n?.apps) ? n.apps.filter((a) => a && typeof a.id === "string" && typeof a.name === "string") : [];
      const notice = b && typeof b.notice === "string" && b.notice.trim() ? b.notice : null;
      setUpdates({ apps, notice, updateCommand: (b && typeof b.updateCommand === "string" && b.updateCommand) || UPDATE_COMMAND });
    });
  }, []);
  const updatesKey = updates ? JSON.stringify({ apps: updates.apps.map((a) => a.id).sort(), notice: updates.notice }) : null;
  const hasUpdates = Boolean(updates && (updates.apps.length || updates.notice));
  const showUpdates = hasUpdates && (updatesKey !== updatesDismissed || updatesExpanded);
  const dismissUpdates = () => {
    setUpdatesExpanded(false);
    setUpdatesDismissed(updatesKey);
    try { window.localStorage.setItem("shelf-updates-dismissed", updatesKey); } catch { /* private mode */ }
  };

  // Release notes: open automatically when a NEW version appears (one the user
  // has not dismissed); stay closed once dismissed until the version changes.
  useEffect(() => {
    fetch("/api/releases").then((r) => r.json()).then((b) => {
      if (!b || !b.notes || !b.version) return;
      setReleases(b);
      setReleaseVersion(b.version);
      let seen = null;
      try { seen = window.localStorage.getItem("shelf-releases-seen"); } catch { /* private mode */ }
      setNotesOpen(seen !== b.version && notesHidden !== b.version);
    }).catch(() => { /* no release notes is fine */ });
  }, []);

  const dismissNotes = () => {
    setNotesOpen(false);
    // Remember "this user closed it for this version" so a reload or restart
    // does not pop the panel open again; a new release clears it by version.
    if (releaseVersion) {
      setNotesHidden(releaseVersion);
      try { window.localStorage.setItem("shelf-notes-hidden", releaseVersion); } catch { /* private mode */ }
    }
  };

  const showNotes = () => {
    setNotesHidden(null);
    try { window.localStorage.removeItem("shelf-notes-hidden"); } catch { /* private mode */ }
    setNotesOpen(true);
  };

  useEffect(() => {
    if (present) document.documentElement.dataset.present = "1";
    else delete document.documentElement.dataset.present;
    return () => { delete document.documentElement.dataset.present; };
  }, [present]);

  useEffect(() => {
    if (theme === "auto") delete document.documentElement.dataset.theme;
    else document.documentElement.dataset.theme = theme;
    try { window.localStorage.setItem("shelf-theme", theme); } catch { /* the choice is a convenience */ }
  }, [theme]);

  // The server checks what is installed in the background. Until the first answer is in, look again soon instead of in 30 s.
  const pendingTries = useRef(0);
  useEffect(() => {
    if (!data?.installPending) { pendingTries.current = 0; return undefined; }
    if (pendingTries.current >= 12) return undefined;
    const t = setTimeout(() => { pendingTries.current += 1; load(false); }, 2500);
    return () => clearTimeout(t);
  }, [data, load]);

  useEffect(() => { if (open) closeRef.current?.focus(); }, [open]);

  // Demos that were started and are not answering yet: { [id]: { at, stalled } }. A card in here keeps its spinner.
  const [starting, setStarting] = useState({});
  const startingIds = Object.keys(starting).filter((id) => !starting[id].stalled).join(",");
  useEffect(() => {
    if (!startingIds) return undefined;
    const t = setInterval(() => {
      load(true);
      setStarting((s) => Object.fromEntries(Object.entries(s).map(([id, v]) => [id, !v.stalled && Date.now() - v.at >= START_WAIT_MS ? { ...v, stalled: true } : v])));
    }, START_POLL_MS);
    return () => clearInterval(t);
  }, [startingIds, load]);
  // The demo answered: the spinner is done.
  useEffect(() => {
    if (!data) return;
    const up = Object.keys(starting).filter((id) => { const d = data.demos.find((x) => x.id === id); return !d || (d.status && d.status.state !== "down"); });
    if (!up.length) return;
    setStarting((s) => Object.fromEntries(Object.entries(s).filter(([id]) => !up.includes(id))));
    setNote(`${up.map((id) => data.demos.find((x) => x.id === id)?.name || id).join(", ")}: ready`);
  }, [data, starting]);

  async function act(id, action) {
    setBusy(true);
    setActiveAction(`${id}/${action}`);
    setNote(`${action} ${id}...`);
    setCardErrors((m) => { const { [id]: _old, ...rest } = m; return rest; });
    try {
      const r = await call(`/api/demos/${encodeURIComponent(id)}/${action}`, "POST");
      const bumped = r.stopped?.length ? ` Stopped ${r.stopped.map((d) => d.name).join(", ")} (the oldest) to stay within ${r.limit} running.` : "";
      setNote(`${id}: ${action} done${bumped ? `.${bumped}` : ""}`);
      if (bumped) setAnnounce(bumped.trim());
      setStarting((s) => {
        const { [id]: _gone, ...rest } = s;
        return action === "stop" ? rest : { ...rest, [id]: { at: Date.now(), stalled: false } };
      });
    } catch (e) {
      const why = whyText(e);
      setNote(`${id}: ${action} did not run: ${why}`);
      setCardErrors((m) => ({ ...m, [id]: `${action[0].toUpperCase()}${action.slice(1)} did not run: ${why}` }));
    }
    setBusy(false);
    setActiveAction(null);
    load(true);
  }

  async function copy(item) {
    const ok = await copyText(item.startCommand);
    setAnnounce(ok ? `Copied the start command for ${item.name}` : "Copy was blocked by the browser. Select the command in Details instead.");
    return ok;
  }

  // Deploy-all: bring every down/not-installed demo up, one at a time (the start
  // agent is serial anyway). Progress lands in the note line as each finishes.
  const [deployAllRunning, setDeployAllRunning] = useState(false);
  async function deployAll() {
    if (!data || deployAllRunning) return;
    const targets = data.demos.filter((d) => !d.isShelf && ["down", "not-installed", "broken"].includes(d.status?.state));
    if (!targets.length) { setAnnounce("Everything is already up"); setNote("Nothing to deploy — every demo is up."); return; }
    setDeployAllRunning(true);
    let okCount = 0; let limitHit = null; const failed = [];
    for (const d of targets) {
      setNote(`deploy-all: ${d.name} (${okCount}/${targets.length} done)...`);
      try {
        const r = await call(`/api/demos/${encodeURIComponent(d.id)}/deploy`, "POST");
        okCount += 1;
        if (r.stopped?.length) { limitHit = r.limit; break; } // the next one would stop another running demo
      } catch (e) {
        failed.push(d.name);
        setNote(`deploy-all: ${d.name} failed — continuing (${WHY[e.message] || e.message})`);
      }
    }
    setDeployAllRunning(false);
    setAnnounce(`Deploy all finished: ${okCount} up, ${failed.length} failed`);
    setNote(limitHit
      ? `Deploy all stopped at the limit of ${limitHit} running demos (${okCount} started). Stop some, then run it again for the rest.`
      : failed.length
        ? `Deploy all: ${okCount} up, ${failed.length} failed (${failed.join(", ")}). Check the failed demo's Details for the reason.`
        : `Deploy all: all ${okCount} demos are up.`);
    load(true);
  }

  // Stop all: stop every running demo, serially. Skips the shelf itself (stopping the
  // shelf from the shelf would take the page down mid-run). The shared Ping product
  // containers stay up unless withShared is true (the "Stop all + shared services" button).
  const [stopAllRunning, setStopAllRunning] = useState(false);
  async function stopAll(withShared = false) {
    if (!data || stopAllRunning) return;
    const targets = data.demos.filter((d) => !d.isShelf && BUCKET_OF_STATE[d.status?.state] === "running" && d.canStart);
    if (!targets.length && !withShared) { setAnnounce("Nothing is running"); setNote("Nothing to stop — no demos are up."); return; }
    setStopAllRunning(true);
    let okCount = 0; const failed = [];
    for (const d of targets) {
      setNote(`stop-all: ${d.name} (${okCount}/${targets.length} done)...`);
      try {
        await call(`/api/demos/${encodeURIComponent(d.id)}/stop`, "POST");
        okCount += 1;
      } catch (e) {
        failed.push(d.name);
        setNote(`stop-all: ${d.name} failed — continuing (${WHY[e.message] || e.message})`);
      }
    }
    // Shared Ping product containers go down only on request (Start brings them back when a demo needs them).
    let sharedCount = 0; let sharedFailed = false;
    if (withShared) {
      try {
        const r = await call("/api/shared/stop", "POST");
        sharedCount = (r.stopped || []).length;
      } catch { sharedFailed = true; }
    }
    setStopAllRunning(false);
    setAnnounce(`Stop all finished: ${okCount} stopped, ${failed.length} failed`);
    const sharedNote = !withShared
      ? " Shared services were left running."
      : sharedFailed
        ? " Shared services could not be stopped."
        : ` Shared services stopped too (${sharedCount}).`;
    setNote(failed.length
      ? `Stop all: ${okCount} stopped, ${failed.length} failed (${failed.join(", ")}).${sharedNote}`
      : `Stop all: all ${okCount} demos stopped. The shelf stays up.${sharedNote}`);
    load(true);
  }

  // Starter sets: named groups from the server (data/starter-sets.json). Start every demo in
  // the picked set, serially, through the same /start route as the card buttons.
  const starterSets = data?.starterSets || [];
  const [pickedSet, setPickedSet] = useState("");
  const [setRunning, setSetRunning] = useState(false);
  async function startSet() {
    const set = starterSets.find((s) => s.id === pickedSet);
    if (!data || !set || setRunning) return;
    const targets = set.demos.map((id) => data.demos.find((d) => d.id === id)).filter(Boolean);
    const todo = targets.filter((d) => !d.isShelf && d.canStart && d.status?.state !== "up");
    if (!todo.length) { setAnnounce(`${set.label}: already up`); setNote(`Nothing to start — every demo in "${set.label}" is already up.`); return; }
    setSetRunning(true);
    let okCount = 0; const failed = [];
    for (const d of todo) {
      setNote(`${set.label}: ${d.name} (${okCount}/${todo.length} done)...`);
      try {
        await call(`/api/demos/${encodeURIComponent(d.id)}/start`, "POST");
        okCount += 1;
      } catch (e) {
        failed.push(d.name);
        setNote(`${set.label}: ${d.name} failed — continuing (${WHY[e.message] || e.message})`);
      }
    }
    setSetRunning(false);
    setAnnounce(`${set.label} finished: ${okCount} started, ${failed.length} failed`);
    setNote(failed.length
      ? `${set.label}: ${okCount} started, ${failed.length} failed (${failed.join(", ")}).`
      : `${set.label}: all ${okCount} demos are up.`);
    load(true);
  }

  // Restore last set: start the demos that were running before the machine restarted,
  // most recent set first (the server caps and orders them). Skips the shelf itself.
  const [restoreRunning, setRestoreRunning] = useState(false);
  async function restoreLast() {
    if (!data || restoreRunning) return;
    setRestoreRunning(true);
    setNote("restore: starting the last-running set...");
    try {
      const last = await call("/api/last-running");
      const ids = last.ids || [];
      if (!ids.length) { setNote("restore: nothing was running before the restart."); setRestoreRunning(false); return; }
      let okCount = 0; const failed = [];
      for (const id of ids) {
        const name = data.demos.find((d) => d.id === id)?.name || id;
        setNote(`restore: ${name} (${okCount}/${ids.length} done)...`);
        try {
          await call(`/api/demos/${encodeURIComponent(id)}/start`, "POST");
          okCount += 1;
        } catch (e) {
          failed.push(name);
          setNote(`restore: ${name} failed — continuing (${WHY[e.message] || e.message})`);
        }
      }
      setAnnounce(`Restore finished: ${okCount} started, ${failed.length} failed`);
      setNote(failed.length
        ? `Restore: ${okCount} started, ${failed.length} failed (${failed.join(", ")}).`
        : `Restore: all ${okCount} demos started.`);
      load(true);
    } catch (e) {
      setNote(`restore failed (${WHY[e.message] || e.message})`);
    }
    setRestoreRunning(false);
  }

  function showDetails(item) {
    opener.current = document.activeElement;
    setHelpOpen(false);
    setChatOpen(false);
    setOpen({ planned: item.planned, id: item.id });
  }
  function closeDetails() {
    setOpen(null);
    opener.current?.focus?.();
  }
  function openHelp() { setOpen(null); setChatOpen(false); setHelpOpen(true); }
  function closeHelp() { setHelpOpen(false); helpBtn.current?.focus?.(); }
  function openChat() { setOpen(null); setHelpOpen(false); setChatOpen(true); loadChatConfig(); }
  function closeChat() { setChatOpen(false); chatBtn.current?.focus?.(); }
  async function startFromChat(id) { await act(id, "start"); }

  const items = useMemo(() => (data ? toItems(data) : []), [data]);
  const openItem = open && items.find((i) => i.planned === open.planned && i.id === open.id);
  const counts = useMemo(() => {
    const c = Object.fromEntries(BUCKETS.map((b) => [b.id, 0]));
    for (const i of items) c[i.bucket] = (c[i.bucket] || 0) + 1;
    return c;
  }, [items]);

  const tagGroups = data?.tagGroups || [];
  const tagInfo = useMemo(() => new Map(tagGroups.flatMap((g) => g.tags.map((t) => [t.id, { ...t, group: g.id }]))), [data]); // eslint-disable-line react-hooks/exhaustive-deps

  // A picked tag the server does not know (an old link) is dropped once the taxonomy has arrived.
  useEffect(() => {
    if (data && picked.size && [...picked].some((t) => !tagInfo.has(t))) setPicked(new Set([...picked].filter((t) => tagInfo.has(t))));
  }, [data, tagInfo, picked]);

  useEffect(() => {
    try {
      const p = new URLSearchParams();
      if (text.trim()) p.set("q", text.trim());
      if (picked.size) p.set("tags", [...picked].join(","));
      window.history.replaceState(null, "", p.toString() ? `?${p}` : window.location.pathname);
    } catch { /* the address is a convenience */ }
  }, [text, picked]);

  const toggleTag = useCallback((id) => setPicked((prev) => { const n = new Set(prev); if (n.has(id)) n.delete(id); else n.add(id); return n; }), []);

  // Ping products dropdown: a single-select view over the picked tags restricted to the
  // "product" group. Choosing a product replaces any previously picked product tag (the
  // group is OR), and "all" clears them; tags from other groups are untouched.
  const productGroup = tagGroups.find((g) => g.id === "product");
  const productPick = productGroup ? productGroup.tags.find((t) => picked.has(t.id))?.id ?? "" : "";
  const setProductPick = useCallback((id) => setPicked((prev) => {
    if (!productGroup) return prev;
    const n = new Set(prev);
    for (const t of productGroup.tags) n.delete(t.id);
    if (id) n.add(id);
    return n;
  }), [productGroup]);

  // Within one tag group the picked tags are alternatives (OR); across groups they all have to hold (AND).
  const passesBase = (i) => {
    const q = text.trim().toLowerCase();
    return (where === "all" || i.where === where) &&
      (status === "all" || i.bucket === status) &&
      (!q || [i.name, i.catalogId, ...(i.alsoCatalogIds || []), i.description, ...(i.tags || []).flatMap((t) => [t, tagInfo.get(t)?.label])].some((f) => (f || "").toLowerCase().includes(q)));
  };
  const passesTags = (i, skip) => tagGroups.every((g) => {
    if (g.id === skip) return true;
    const mine = g.tags.filter((t) => picked.has(t.id));
    return !mine.length || mine.some((t) => i.tags?.includes(t.id));
  });
  const passesNew = (i) => !newOnly || i.isNew === true;
  const shown = useMemo(() => items.filter((i) => passesBase(i) && passesTags(i) && passesNew(i)), [items, where, status, text, picked, tagGroups, newOnly]); // eslint-disable-line react-hooks/exhaustive-deps
  // The What's new chip counts like a tag chip: every other filter applied, its own left out.
  const newTotal = items.filter((i) => i.isNew === true).length;
  const newCount = useMemo(() => items.filter((i) => i.isNew === true && passesBase(i) && passesTags(i)).length, [items, where, status, text, picked, tagGroups]); // eslint-disable-line react-hooks/exhaustive-deps
  // How many cards each chip would give, with every other filter (and the other tag groups) applied.
  const tagCounts = useMemo(() => {
    const out = {};
    for (const g of tagGroups) {
      const pool = items.filter((i) => passesBase(i) && passesTags(i, g.id) && passesNew(i));
      for (const t of g.tags) out[t.id] = pool.filter((i) => i.tags?.includes(t.id)).length;
    }
    return out;
  }, [items, where, status, text, picked, tagGroups, newOnly]); // eslint-disable-line react-hooks/exhaustive-deps

  // Registered demos stand on the first shelf. Planned ideas follow, one shelf per catalog group.
  const byPlan = (a, b) => (a.wave ?? 99) - (b.wave ?? 99) || String(a.catalogId).localeCompare(String(b.catalogId), undefined, { numeric: true });
  const sections = useMemo(() => {
    const groups = data?.groups || {};
    const letters = [...Object.keys(groups).sort(), "other"];
    // Running demos come first; the plan order holds inside the running group and inside the rest.
    // When the user is filtering (search text or tags), name matches rank above pure plan order so the
    // thing they asked for is the first card they see.
    const q = text.trim().toLowerCase();
    const byRelevance = (a, b) => {
      if (!q && !picked.size) return 0;
      // Newest first inside a match: a lab just added for this search (e.g. a new Privilege index) leads.
      const recency = (Number.isFinite(Date.parse(b.addedAt)) ? Date.parse(b.addedAt) : 0) - (Number.isFinite(Date.parse(a.addedAt)) ? Date.parse(a.addedAt) : 0);
      const score = (i) => (i.name?.toLowerCase().startsWith(q) ? 0 : i.name?.toLowerCase().includes(q) ? 1 : 2);
      return score(a) - score(b) || recency;
    };
    const sorted = shown.filter((i) => !i.planned).sort((a, b) => byRelevance(a, b) || byPlan(a, b));
    const mine = [...sorted.filter((i) => i.bucket === "running"), ...sorted.filter((i) => i.bucket !== "running")];
    const planned = letters.map((g) => ({
      key: g,
      title: g === "other" ? "Planned · Other" : `Planned · ${g} · ${groups[g]}`,
      rows: shown.filter((i) => i.planned && (i.group && groups[i.group] ? i.group : "other") === g).sort(byPlan),
    }));
    return [{ key: "mine", title: "On your shelf", rows: mine }, ...planned].filter((sec) => sec.rows.length);
  }, [shown, data, text, picked]);

  return (
    <>
      <header className="top">
        <div className="top__name">
          <h1>Demo<span className="top__dot">.</span> Shelf</h1>
          <p className="top__sub">Every Ping demo you can run on your laptop. Green is up. Grey is waiting for you to start it.{releaseVersion && <span className="top__version"> · v{releaseVersion}</span>}</p>
        </div>
        <div className="top__tools">
            <ShelfLink />
          <div className="seg" role="group" aria-label="Gateway target" data-testid="gateway">
            {gw?.available && gw.profiles?.length > 0 && gw.profiles.map((p) => (
              <button key={p.name} type="button" data-testid={`gateway-${p.name}`}
                aria-pressed={gw.current === p.name || undefined}
                title={`Point the demo app, agents and Claude at ${p.bffUrl}. After switching: docker compose up -d demo-api-server, then /mcp re-auth and a fresh sign-in.`}
                disabled={busy || gwBusy || gw.current === p.name}
                aria-busy={gwBusy && gw.current !== p.name ? undefined : undefined}
                onClick={() => switchGw(p.name)}>
                {gwBusy ? <span className="spin" aria-hidden="true" /> : null}{p.name}
              </button>
            ))}
          </div>
          <div className="seg" role="group" aria-label="Mode" data-testid="mode">
            <button type="button" aria-pressed={(modeInfo?.source || "mock") === "mock"} onClick={() => selectMode("mock")} data-testid="mode-mock">Mock</button>
            <button type="button" aria-pressed={modeInfo?.source === "real"} disabled={modeInfo?.realAvailable !== true} title={modeInfo?.realAvailable !== true ? modeInfo?.realReason : undefined} onClick={() => selectMode("real")} data-testid="mode-real">Real</button>
          </div>
          <label className="inline">Theme
            <select value={theme} onChange={(e) => setTheme(e.target.value)} data-testid="theme">
              {THEMES.map(([v, label]) => <option key={v} value={v}>{label}</option>)}
            </select>
          </label>
          <button type="button" aria-pressed={present} onClick={() => setPresent((p) => !p)}>Present</button>
          {!present && (
            <button type="button" aria-expanded={psetupOpen || undefined} data-testid="privilege-setup-toggle"
              title="Privilege/PingID setup checks: gateways, desktop agent, console access — with the fix for each failure"
              onClick={() => { setPsetupOpen((o) => !o); if (!psetup) loadPsetup(); }}>
              {psetupBusy ? <span className="spin" aria-hidden="true" /> : null}Privilege setup
            </button>
          )}
          {starterSets.length > 0 && (
            <span className="inline" role="group" aria-label="Start a set">
              <select value={pickedSet} onChange={(e) => setPickedSet(e.target.value)} data-testid="starter-set" aria-label="Starter set">
                <option value="">Start a set…</option>
                {starterSets.map((s) => <option key={s.id} value={s.id}>{s.label} ({s.demos.length})</option>)}
              </select>
              <button type="button" onClick={startSet} disabled={busy || setRunning || !pickedSet || stopAllRunning || deployAllRunning || restoreRunning} aria-busy={setRunning || undefined} title="Starts every demo in the picked set, one at a time">
                {setRunning && <span className="spin" aria-hidden="true" />}Start
              </button>
            </span>
          )}
          <button type="button" onClick={restoreLast} disabled={busy || restoreRunning || stopAllRunning || deployAllRunning} aria-busy={restoreRunning || undefined} title="Starts the demos that were running before the last restart (up to 10, most recent set)">
            {restoreRunning && <span className="spin" aria-hidden="true" />}Restore last set
          </button>
          <button type="button" onClick={() => stopAll(false)} disabled={busy || stopAllRunning || deployAllRunning} aria-busy={stopAllRunning || undefined} title="Stops every running demo; the shelf and the shared services stay up">
            {stopAllRunning && <span className="spin" aria-hidden="true" />}Stop all, keep shared
          </button>
          <button type="button" onClick={() => stopAll(true)} disabled={busy || stopAllRunning || deployAllRunning} title="Stops every running demo and the shared Ping product containers; only the shelf stays up">
            Stop all + shared services
          </button>
          <button type="button" onClick={deployAll} disabled={busy || deployAllRunning || stopAllRunning} aria-busy={deployAllRunning || undefined}>
            {deployAllRunning && <span className="spin" aria-hidden="true" />}Deploy all
          </button>
          <button type="button" onClick={refreshNow}>Refresh</button>
          <a className="top__link" href="#/verify" title="Mark demos Verified or In progress, with a note">Verification</a>
          <button type="button" className="chat__open" ref={chatBtn} onClick={openChat} aria-haspopup="dialog" aria-expanded={chatOpen} data-testid="open-chat"><span className="chat__spark" aria-hidden="true">✦</span> Find a demo</button>
          <button type="button" ref={helpBtn} onClick={openHelp} aria-haspopup="dialog" aria-expanded={helpOpen}>Help</button>
        </div>
      </header>
      <main className="room">
        <div className="sr" role="status" aria-live="polite">{announce}</div>
        {notesOpen && releases && (
          <div className="note" data-state="info" role="region" aria-label="Release notes">
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 8 }}>
              <strong>Release notes — every update to the shelf{releaseVersion ? `, currently v${releaseVersion}` : ""}</strong>
              <button type="button" aria-label="Close release notes" onClick={dismissNotes}>Close</button>
            </div>
            <div style={{ margin: "8px 0 0" }} dangerouslySetInnerHTML={{ __html: mdToNodes(releases.notes.replace(/^##\s+.+\n/, "")) }} />
            <div style={{ marginTop: 8, display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
              <code style={{ fontSize: "0.85em", wordBreak: "break-all" }}>{releases.updateCommand}</code>
              <button type="button" onClick={() => { copyText(releases.updateCommand); setAnnounce("Update command copied"); }}>Copy</button>
            </div>
            <p style={{ marginTop: 6, marginBottom: 0 }}>Run it in a terminal to get these updates. Safe to re-run. This panel stays closed until the next release.</p>
          </div>
        )}
        {!notesOpen && notesHidden !== releaseVersion && releases?.notes && (
          <div className="note note--strip" data-state="info" role="region" aria-label="Release notes">
            <strong>Release notes — every update to the shelf{releaseVersion ? `, currently v${releaseVersion}` : ""}.</strong>
            <button type="button" aria-label="Show release notes" onClick={showNotes}>Show release notes</button>
          </div>
        )}
        {hasUpdates && !showUpdates && (
          <div className="note note--strip" data-state="warn" role="status">
            <strong>Updates available.</strong>
            <button type="button" aria-label="Show update banner" onClick={() => setUpdatesExpanded(true)}>Show</button>
          </div>
        )}
        {showUpdates && (
          <div className="note" data-state="warn" role="status">
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 8 }}>
              <strong>Updates available.</strong>
              <button type="button" aria-label="Dismiss update banner" onClick={() => { dismissUpdates(); dismissNotes(); }}>Close</button>
            </div>
            {updates.apps.length > 0 && (
              <>
                <p className="note__lead">New labs in the last 48 hours:</p>
                <ul className="note__list" aria-label="New labs in the last 48 hours">
                  {updates.apps.map((a) => (
                    <li key={a.id}>
                      <b>{a.name}</b> <span className="note__meta">added {hoursAgo(a.addedAt)}</span>
                      {" · "}{a.onThisMachine ? "on your shelf" : "run the update command to get it"}
                    </li>
                  ))}
                </ul>
              </>
            )}
            {updates.notice && <div dangerouslySetInnerHTML={{ __html: mdToNodes(updates.notice) }} style={{ marginTop: 4 }} />}
            {releases?.notes && (
              <p style={{ marginTop: 8, marginBottom: 0 }}>
                {notesOpen
                  ? <span className="note__meta">Full release notes are open above.</span>
                  : <button type="button" aria-label="Show all release notes" onClick={showNotes}>See all release notes</button>}
              </p>
            )}
            {/* One update command on screen at a time: the What's-new panel owns it
                while open; the banner shows its own copy only when the panel is closed. */}
            {!notesOpen && (
              <>
                <div style={{ marginTop: 8, display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                  <code style={{ fontSize: "0.85em", wordBreak: "break-all" }}>{updates.updateCommand}</code>
                  <button type="button" onClick={() => { copyText(updates.updateCommand); setAnnounce("Update command copied"); }}>Copy</button>
                </div>
                <p style={{ marginTop: 6, marginBottom: 0 }}>Run it in a terminal — it updates the demos and keeps everything else. Safe to re-run.</p>
              </>
            )}
          </div>
        )}
        {error && <div className="note" data-state="error" role="alert">Cannot reach the shelf server ({error}). {data ? "Showing the last known state." : "Is it running?"}</div>}
        {psetupOpen && (
          <section className="psetup" aria-label="Privilege setup checks" data-testid="privilege-setup">
            <div className="psetup__head">
              <b>Privilege / PingID setup</b>
              <button type="button" onClick={loadPsetup} disabled={psetupBusy}>{psetupBusy ? "Checking…" : "Re-check"}</button>
            </div>
            {!psetup && <p className="note" role="status">Loading checks…</p>}
            {psetup && !psetup.ok && <p className="note" data-state="error" role="alert">Checks unavailable: {psetup.error || "the host agent is not running"}</p>}
            {psetup?.ok && (
              <ul className="psetup__checks">
                {psetup.checks.map((c) => (
                  <li key={c.name} data-state={c.status}>
                    <span className={`chip psetup__chip`} data-state={c.status}>{c.status === "ok" ? "OK" : c.status === "down" ? "DOWN" : "CHECK"}</span>
                    <span className="psetup__name">{c.name}</span>
                    <span className="psetup__detail mono">{c.detail}</span>
                    {c.status !== "ok" && psetup.runbook[c.id]?.fix && (
                      <div className="psetup__fix">
                        <b>{psetup.runbook[c.id].title}</b>
                        <ol>{psetup.runbook[c.id].fix.map((f, i) => <li key={i}>{f}</li>)}</ol>
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            )}
            <p className="psetup__foot">Checks are read-only. Full runbook: <code className="mono">~/Development/PRIVILEGE-CONSOLE-ACCESS-RUNBOOK.md</code></p>
          </section>
        )}
        {note && !present && <div className="note" role="status">{note}</div>}
        {data?.agent === "token-rejected" && !present && (
          <div className="note" role="status" data-state="warn">The start agent is running but refused the shelf's token, so Start and Stop cannot work. In the demo-shelf-LAB folder run <code className="mono">npm run docker</code> again to give the shelf the current token.</div>
        )}
        {data?.agent === "down" && !present && (
          <div className="note" role="status" data-state="warn">The start agent is not running, so Start and Stop cannot work. In the demo-shelf-LAB folder run <code className="mono">npm run agent</code> and leave it running.</div>
        )}
        {data && !present && (
          <p className="howto">Start any demo from its folder and it adds itself to this shelf the first time. Restart the shelf to see the new card.</p>
        )}
        {!data && !error && (
          <section className="lights" aria-label="Summary by status" aria-busy="true">
            <span className="chip chip--loading" role="status"><span className="spin" aria-hidden="true" />Loading demos…</span>
          </section>
        )}
        {data && (
          <>
            <section className="lights" aria-label="Summary by status" aria-busy={refreshing || undefined}>
              <button type="button" className="chip" data-state="all" aria-pressed={status === "all"} onClick={() => setStatus("all")}>
                <b>{items.length}</b> All
              </button>
              {BUCKETS.map((b) => (
                <button key={b.id} type="button" className="chip" data-state={b.id} aria-pressed={status === b.id}
                  disabled={status !== b.id && !counts[b.id]} onClick={() => setStatus(status === b.id ? "all" : b.id)}>
                  <b>{counts[b.id] || 0}</b> {b.label}
                </button>
              ))}
              {data.runningLimit && !present && (
                <span className="chip chip--limit" data-state={data.runningLimit.running != null && data.runningLimit.running >= data.runningLimit.max ? "full" : "room"} role="status" data-testid="running-limit"
                  title="How many demos Docker has up against the start agent's limit. At the limit, Start stops the oldest; over it, Start is refused until you stop some.">
                  {data.runningLimit.running != null ? <><b>{data.runningLimit.running}</b> running · limit {data.runningLimit.max}</> : <>Limit {data.runningLimit.max} running</>}
                </span>
              )}
              {refreshing && <span className="chip chip--loading" role="status"><span className="spin" aria-hidden="true" />Refreshing…</span>}
            </section>
            <form className="filters" role="search" onSubmit={(e) => e.preventDefault()}>
              <label>Search<input type="search" value={text} onChange={(e) => setText(e.target.value)} placeholder="Name, id, description or tag" /></label>
              <div role="group" aria-label="Where it runs" className="filters__where">
                {WHERES.map(([v, label]) => (
                  <button key={v} type="button" className="chip" aria-pressed={where === v} onClick={() => setWhere(v)}>{label}</button>
                ))}
              </div>
              {(newTotal > 0 || newOnly) && (
                <div role="group" aria-label="What's new" className="filters__where">
                  <button type="button" className="chip tag-chip chip--new" aria-pressed={newOnly} disabled={!newOnly && newCount === 0} title={`Apps added to the shelf in the last ${data.newWindowHours ?? 48} hours`} onClick={() => setNewOnly((v) => !v)} data-testid="whats-new">
                    What's new · <small>{newCount}</small>
                  </button>
                </div>
              )}
              {productGroup && (
                <label>Ping products
                  <select value={productPick} onChange={(e) => setProductPick(e.target.value)}>
                    <option value="">All products</option>
                    {productGroup.tags.map((t) => (
                      <option key={t.id} value={t.id} disabled={!picked.has(t.id) && (tagCounts[t.id] ?? 0) === 0}>{t.label}</option>
                    ))}
                  </select>
                </label>
              )}
            </form>
            {tagGroups.length > 0 && (tagsClosed || (!tagsOpen && !picked.size)) && (
              <p className="tag-toggle"><button type="button" aria-expanded="false" onClick={() => setTagsPanel(false)}>Filter by tag{picked.size > 0 ? ` (${picked.size} on)` : ""}</button> <span className="tag-filters__count" role="status">{shown.length} of {items.length} shown</span></p>
            )}
            {tagGroups.length > 0 && !tagsClosed && (tagsOpen || picked.size > 0) && (
              <section className="tag-filters" aria-label="Filter by tag">
                {tagGroups.map((g) => (
                  <div key={g.id} role="group" aria-label={g.label} className="tag-filters__row">
                    <span className="tag-filters__group">{g.label}</span>
                    {g.tags.map((t) => {
                      const on = picked.has(t.id);
                      const n = tagCounts[t.id] ?? 0;
                      return (
                        <button key={t.id} type="button" className="chip tag-chip" aria-pressed={on} disabled={!on && n === 0} title={t.hint} onClick={() => toggleTag(t.id)}>
                          {t.label} <small>{n}</small>
                        </button>
                      );
                    })}
                  </div>
                ))}
                <div className="tag-filters__bar">
                  <span className="tag-filters__count" role="status">{shown.length} of {items.length} shown</span>
                  <span className="tag-filters__actions">
                    {picked.size > 0 && <button type="button" onClick={() => setPicked(new Set())}>Clear tags</button>}
                    <button type="button" aria-expanded="true" onClick={() => setTagsPanel(true)}>Close</button>
                  </span>
                </div>
              </section>
            )}
            {sections.length === 0 && (
              <p className="empty">
                {newOnly && newCount === 0
                  ? `Nothing was added in the last ${data.newWindowHours ?? 48} hours. Press What's new again to see every demo.`
                  : where === "mock" && !items.some((i) => i.where === "mock")
                  ? "No mock copies yet."
                  : picked.size ? "Nothing matches these tags and filters. Planned ideas carry no Simulated or Real tag, so picking one of those hides them." : "Nothing matches these filters."}
              </p>
            )}
            {sections.map((sec) => (
              <section key={sec.key} className="shelf" aria-labelledby={`g-${sec.key}`}>
                <h2 id={`g-${sec.key}`} className="shelf__title">{sec.title}</h2>
                <div className="shelf__row">
                  {sec.rows.map((i) => (
                    <Card key={`${i.planned ? "p" : "r"}-${i.id}`} item={i} present={present} startEnabled={data.startEnabled} busy={busy || data.agent === "down" || data.agent === "token-rejected"}
                      starting={starting[i.id] ? (starting[i.id].stalled ? "stalled" : "starting") : null} error={i.planned ? null : cardErrors[i.id]}
                      activeAction={activeAction === `${i.id}/start` ? "start" : activeAction === `${i.id}/stop` ? "stop" : activeAction === `${i.id}/deploy` ? "deploy" : null}
                      onAction={act} onCopy={copy} onDetails={showDetails} tagInfo={tagInfo} picked={picked} onTag={toggleTag} />
                  ))}
                </div>
              </section>
            ))}
          </>
        )}
      </main>
      {helpOpen && <HelpDrawer onClose={closeHelp} />}
      {chatOpen && chatConfig && <ChatDrawer config={chatConfig} demos={data?.demos || []} startEnabled={data?.startEnabled} launcherBusy={busy || data?.agent === "down" || data?.agent === "token-rejected"} starting={starting} cardErrors={cardErrors} onStart={startFromChat} onClose={closeChat} />}
      {openItem && <Drawer item={openItem} present={present} onClose={closeDetails} closeRef={closeRef} tagGroups={tagGroups} />}
    </>
  );
}
