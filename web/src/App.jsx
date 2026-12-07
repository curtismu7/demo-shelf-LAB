import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Card, Drawer, RowControls } from "./Card.jsx";
import { LABELS, BUCKETS, BUCKET_OF_STATE } from "./status.js";

// The live region uses the same words as the row pills.
const SAY = { ready: "Ready to open", down: "Stopped" };
import ShelfLink from "./components/ShelfLink.jsx";
import HelpDrawer from "./components/HelpDrawer.jsx";
import ChatPanel from "./components/ChatPanel.jsx";
import { isUp } from "./startAvailability.js";
import Icon from "./components/Icon.jsx";
import { Menu, MenuDivider, MenuItem, MenuLabel } from "./components/Menu.jsx";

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
// What the person came to do (concept 3). A task is a preset over the controls the shelf already has; after choosing one,
// every control still works. Present = Presentation view + running demos; Explore = everything, no bulk tools.
const TASKS = [
  { id: "present", icon: "presentation", title: "Present a demo", hint: "Running demos only, without owner tools." },
  { id: "develop", icon: "code", title: "Develop & test", hint: "Every control: start, stop, filters and starter sets." },
  { id: "explore", icon: "search", title: "Explore all demos", hint: "Browse everything on the shelf, installed or not." },
];
function storedTask() {
  try { const t = window.localStorage.getItem("shelf-task"); return TASKS.some((x) => x.id === t) ? t : "develop"; } catch { return "develop"; }
}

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
  // Older shelves stored the last version whose notes were read here; it still counts as read.
  const [releasesSeen] = useState(() => { try { return window.localStorage.getItem("shelf-releases-seen"); } catch { return null; } });
  const [notesHidden, setNotesHidden] = useState(() => {
    try { return window.localStorage.getItem("shelf-notes-hidden"); } catch { return null; }
  });
  const [releaseVersion, setReleaseVersion] = useState(null);
  const [announce, setAnnounce] = useState("");
  const [where, setWhere] = useState("all");
  // The status chips in the summary row: "all" or a bucket id from status.js. All demos goes back to the whole list.
  const [task, setTask] = useState(storedTask);
  const [status, setStatus] = useState(() => (task === "present" ? "running" : "all"));
  const [text, setText] = useState(() => fromAddress().q);
  const [picked, setPicked] = useState(() => fromAddress().tags);
  // "What's new": only demos the server marks isNew (added within its rolling newWindowHours).
  const [newOnly, setNewOnly] = useState(false);
  const present = task === "present";
  const [theme, setTheme] = useState(() => {
    try { return window.localStorage.getItem("shelf-theme") || "auto"; } catch { return "auto"; }
  });
  const [open, setOpen] = useState(null);
  const [helpOpen, setHelpOpen] = useState(false);
  const [chatOpen, setChatOpen] = useState(false);
  const [shownId, setShownId] = useState(null);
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
          .map((d) => `${d.name} is now ${SAY[d.status.state] || LABELS[d.status.state] || d.status.state}`);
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
  const dismissUpdates = () => {
    setUpdatesDismissed(updatesKey);
    try { window.localStorage.setItem("shelf-updates-dismissed", updatesKey); } catch { /* private mode */ }
  };

  // Release notes: the slim update line offers them while this version's notes were not dismissed; What's new opens them in a
  // drawer. They never auto-expand above the list (the list is the page).
  useEffect(() => {
    fetch("/api/releases").then((r) => r.json()).then((b) => {
      if (!b || !b.notes || !b.version) return;
      setReleases(b);
      setReleaseVersion(b.version);
    }).catch(() => { /* no release notes is fine */ });
  }, []);
  const notesFresh = Boolean(releases?.notes && releaseVersion && notesHidden !== releaseVersion && releasesSeen !== releaseVersion);
  const updatesFresh = hasUpdates && updatesKey !== updatesDismissed;
  // Close on the line: this set of updates and this version's notes stay quiet until either changes.
  const dismissLine = () => {
    if (hasUpdates) dismissUpdates();
    if (releaseVersion) {
      setNotesHidden(releaseVersion);
      try { window.localStorage.setItem("shelf-notes-hidden", releaseVersion); } catch { /* private mode */ }
    }
  };
  function openNotes() { opener.current = focusOrigin(); setOpen(null); setHelpOpen(false); setNotesOpen(true); }
  function closeNotes() { setNotesOpen(false); opener.current?.focus?.(); }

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
  async function startSet(id) {
    setPickedSet(id);
    const set = starterSets.find((s) => s.id === id);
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

  // Where focus goes back when a drawer closes. A menu item closes its menu as it is chosen, so return to the menu's button.
  const focusOrigin = () => { const el = document.activeElement; return el?.closest?.("details.menu")?.querySelector("summary") || el; };
  function showDetails(item) {
    opener.current = focusOrigin();
    setHelpOpen(false);
    setNotesOpen(false);
    setOpen({ planned: item.planned, id: item.id });
  }
  function closeDetails() {
    setOpen(null);
    opener.current?.focus?.();
  }
  function openHelp() { setOpen(null); setNotesOpen(false); setHelpOpen(true); }
  function closeHelp() { setHelpOpen(false); helpBtn.current?.focus?.(); }
  function openChat() { setChatOpen(true); loadChatConfig(); }
  function closeChat() { setChatOpen(false); chatBtn.current?.focus?.(); }
  async function startFromChat(id) { await act(id, "start"); }
  // A reply card in Find a demo gets the same main button and Actions menu as the demo's row, wired to the same handlers,
  // so a demo the agent found can be opened, started, stopped or copied from the answer.
  // The row's controls, for a chat reply card. key tells the cards of different replies apart. The card announces a
  // start or an error only when the demo's row is not in the list, so it is heard once.
  function controlsFor(id, key) {
    const i = items.find((x) => !x.planned && x.id === id);
    if (!i || !data) return null;
    const listed = sections.some((sec) => sec.rows.some((r) => !r.planned && r.id === id));
    return (
      <RowControls item={i} menuTestId={`chat-actions-${key}-${i.id}`} announce={!listed} present={present} startEnabled={data.startEnabled} busy={busy || data.agent === "down" || data.agent === "token-rejected"}
        starting={starting[i.id] ? (starting[i.id].stalled ? "stalled" : "starting") : null} error={cardErrors[i.id]}
        activeAction={activeAction === `${i.id}/start` ? "start" : activeAction === `${i.id}/stop` ? "stop" : activeAction === `${i.id}/deploy` ? "deploy" : null}
        onAction={act} onCopy={copy} onDetails={showDetails} />
    );
  }
  // Show in list (from a chat reply card): every filter off, the search set to that demo's name.
  // The row a chat pick asked for: scrolled into view and marked for a moment so the eye finds it.
  useEffect(() => {
    if (!shownId) return undefined;
    const row = document.querySelector(`article.row[data-id="${CSS.escape(shownId)}"]`);
    row?.scrollIntoView?.({ block: "center", behavior: "smooth" });
    const t = setTimeout(() => setShownId(null), 2500);
    return () => clearTimeout(t);
  }, [shownId, text]); // eslint-disable-line react-hooks/exhaustive-deps
  function showInList(demo) {
    // In Present only running demos are listed: a demo that is not running is shown in Explore all demos instead.
    if (present && !isUp(demo.status?.state)) chooseTask("explore");
    else { setStatus(present ? "running" : "all"); setWhere("all"); setNewOnly(false); setPicked(new Set()); }
    setText(demo.name || "");
    setShownId(demo.id);
    setAnnounce(`${demo.name || demo.id} is shown in the list`);
    // Below 600 px the panel covers the page, so step out of it to show the row.
    if (window.innerWidth < 600) setChatOpen(false);
  }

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

  const limit = data?.runningLimit;
  const limitFull = limit && limit.running != null && limit.running >= limit.max;
  const groupBusy = busy || stopAllRunning || deployAllRunning || restoreRunning || setRunning;
  const otherTagGroups = tagGroups.filter((g) => g.id !== "product");
  const otherPicked = otherTagGroups.reduce((n, g) => n + g.tags.filter((t) => picked.has(t.id)).length, 0);
  const SHOW = [
    ["all", "All demos", items.length, ""],
    ["running", "Ready to open", counts.running || 0, "ok"],
    ["offline", "Stopped", counts.offline || 0, ""],
    ["new", "Not deployed", counts.new || 0, "bad"],
  ];
  const homeStatus = present ? "running" : "all";
  const resetFilters = () => { setText(""); setPicked(new Set()); setWhere("all"); setStatus(homeStatus); setNewOnly(false); };
  function chooseTask(id) {
    setTask(id);
    try { window.localStorage.setItem("shelf-task", id); } catch { /* private mode: this session only */ }
    setNewOnly(false);
    if (id === "present") { setStatus("running"); setWhere("all"); setPicked(new Set()); }
    else if (id === "explore") { setStatus("all"); setWhere("all"); setPicked(new Set()); setText(""); }
    else setStatus("all");
  }
  // Present's collections: the Use cases tag group, one at a time, counted over the running demos.
  const useCases = tagGroups.find((g) => g.id === "usecase");
  const anyCollection = Boolean(useCases?.tags.some((t) => picked.has(t.id)));
  // Tags from other groups (an old ?tags= link) still filter in Present, so name them where they can be cleared.
  const otherInPresent = tagGroups.filter((g) => g.id !== "usecase").flatMap((g) => g.tags.filter((t) => picked.has(t.id)));
  const readyAll = items.filter((i) => passesBase(i) && passesTags(i, "usecase") && passesNew(i)).length;
  const lineText = updatesFresh && updates.apps.length
    ? `${updates.apps.length} new ${updates.apps.length === 1 ? "lab" : "labs"} in the last ${data?.newWindowHours ?? 48} hours.`
    : updatesFresh && updates.notice ? "There is news about the demos." : notesFresh ? `Shelf v${releaseVersion} is out.` : "";

  return (
    <div className="page">
      <header className="head">
        <div className="head__brand">
          <span className="head__mark"><Icon name="layers" size={24} /></span>
          <div>
            <h1>Demo Shelf</h1>
            <p className="head__sub">Every Ping demo you can run on this Mac{releaseVersion ? <> · <button type="button" className="btn--link" onClick={openNotes} aria-label={`Release notes, v${releaseVersion}`}>v{releaseVersion}</button></> : hasUpdates ? <> · <button type="button" className="btn--link" onClick={openNotes}>What's new</button></> : null}</p>
          </div>
        </div>
        <div className="seg" role="group" aria-label="Mode" data-testid="mode">
          <button type="button" aria-pressed={(modeInfo?.source || "mock") === "mock"} onClick={() => selectMode("mock")} data-testid="mode-mock">Mock</button>
          <button type="button" aria-pressed={modeInfo?.source === "real"} disabled={modeInfo?.realAvailable !== true} title={modeInfo?.realAvailable !== true ? modeInfo?.realReason : undefined} onClick={() => selectMode("real")} data-testid="mode-real">Real</button>
        </div>
        <span className="spacer" />
        {limit && !present && (
          <div className="meter" data-state={limitFull ? "full" : "room"} role="status" data-testid="running-limit"
            title="How many demos Docker has up against the start agent's limit. At the limit, Start stops the oldest; over it, Start is refused until you stop some.">
            <strong>{limit.running != null ? `${limit.running} of ${limit.max} running` : `Limit ${limit.max} running`}</strong>
            <span className="meter__bar"><i style={{ width: `${limit.running != null ? Math.min(100, Math.round((limit.running / limit.max) * 100)) : 0}%` }} /></span>
          </div>
        )}
        <div className="head__tools">
          <ShelfLink />
          <button type="button" className="btn" ref={chatBtn} onClick={openChat} aria-haspopup="dialog" aria-expanded={chatOpen} data-testid="open-chat" title="An AI agent that finds the right demo to run or learn from"><span className="btn__ai" aria-hidden="true">✨</span>Find a demo<span className="sr"> (AI agent)</span></button>
          {task === "develop" && (
            <Menu label="Group actions" icon="squares" testId="group-actions">
              <MenuLabel>Start</MenuLabel>
              <MenuItem icon="refresh" title="Bring back what was running" hint="Starts the demos that were running before the last restart (up to 10, most recent set)." onClick={restoreLast} disabled={groupBusy} busy={restoreRunning} />
              <MenuLabel>Stop</MenuLabel>
              <MenuItem icon="stop" title="Stop demos, keep shared services" hint="Stops every running demo. The shelf and the shared Ping product containers stay up." onClick={() => stopAll(false)} disabled={busy || stopAllRunning || deployAllRunning} busy={stopAllRunning} />
              <MenuItem icon="stop" danger title="Stop demos and shared services" hint="Stops every running demo and the shared Ping product containers. Only the shelf stays up." onClick={() => stopAll(true)} disabled={busy || stopAllRunning || deployAllRunning} />
              <MenuDivider />
              <MenuLabel>Keep up to date</MenuLabel>
              <MenuItem icon="download" title="Deploy every stopped demo" hint="One at a time: gets each stopped or missing demo from GitHub, then starts it. Takes a while." onClick={deployAll} disabled={busy || deployAllRunning || stopAllRunning} busy={deployAllRunning} />
              <MenuItem icon="refresh" title="Refresh status" hint="Checks every demo's health again now." onClick={refreshNow} busy={refreshing} />
            </Menu>
          )}
          <Menu label="Settings" icon="settings" testId="settings" className="menu--wide">
            {gw?.available && gw.profiles?.length > 0 && !present && (
              <fieldset className="menu__group" data-testid="gateway">
                <legend>Privilege gateway</legend>
                <p className="menu__note">Where the demo API, its agents and Claude Code send MCP calls on this Mac.</p>
                {gw.profiles.map((p) => (
                  <label key={p.name} className="menu__radio">
                    <input type="radio" name="gateway" checked={gw.current === p.name} disabled={busy || gwBusy} onChange={() => switchGw(p.name)} data-testid={`gateway-${p.name}`} />
                    <span><strong>{p.name}</strong><small className="mono">{p.bffUrl}</small></span>
                  </label>
                ))}
                <p className="menu__note">After switching: <code className="mono">docker compose up -d demo-api-server</code> in AI-DEMO2, then <code className="mono">/mcp</code> and sign in again.</p>
              </fieldset>
            )}
            <label className="menu__field">Appearance
              <select value={theme} onChange={(e) => setTheme(e.target.value)} data-testid="theme">
                {THEMES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </select>
            </label>
            <label className="menu__check"><input type="checkbox" checked={present} onChange={() => chooseTask(present ? "develop" : "present")} /><span><strong>Presentation view</strong><small>Hides owner tools, Start and Stop, and makes the list easier to read.</small></span></label>
            {!present && (
              <>
                <MenuDivider />
                <MenuItem icon="check" title="Privilege setup checks" hint="Read-only checks of the gateways, the desktop agent and console access, with the fix for each failure." testId="privilege-setup-toggle"
                  onClick={() => { setPsetupOpen(true); if (!psetup) loadPsetup(); }} busy={psetupBusy} />
                <a className="menu__item" href="#/verify"><Icon name="book" /><span><strong>Verification</strong><small>Mark demos Verified or In progress, with a note.</small></span></a>
              </>
            )}
          </Menu>
          <button type="button" className="btn btn--quiet" ref={helpBtn} onClick={openHelp} aria-haspopup="dialog" aria-expanded={helpOpen}><Icon name="help" />Help</button>
        </div>
      </header>

      <div className="tasks" role="group" aria-label="Choose your task">
        {TASKS.map((t) => (
          <button key={t.id} type="button" className="tasks__btn" aria-pressed={task === t.id} onClick={() => chooseTask(t.id)} data-testid={`task-${t.id}`}>
            <Icon name={t.icon} /><span><strong>{t.title}</strong><small>{t.hint}</small></span>
          </button>
        ))}
      </div>

      <div className="frame">
        <aside className="side" aria-label="Filters">
          {data && present && (
            <>
              <h2 className="side__h">Collections</h2>
              <nav className="side__nav" aria-label="Collections">
                <button type="button" aria-pressed={!anyCollection} onClick={() => setPicked(new Set())}>All ready demos<span className="side__n">{readyAll}</span></button>
                {(useCases?.tags || []).map((t) => {
                  const n = tagCounts[t.id] ?? 0;
                  return <button key={t.id} type="button" aria-pressed={picked.has(t.id)} disabled={!picked.has(t.id) && n === 0} title={t.hint} onClick={() => setPicked(new Set([t.id]))}>{t.label}<span className="side__n">{n}</span></button>;
                })}
              </nav>
              {otherInPresent.length > 0 && (
                <p className="side__also" data-testid="present-also">Also filtered by {otherInPresent.map((t) => t.label).join(", ")}.{" "}
                  <button type="button" className="btn--link" onClick={() => setPicked(new Set([...picked].filter((id) => useCases?.tags.some((t) => t.id === id))))}>Clear</button>
                </p>
              )}
              <h2 className="side__h">Narrow down</h2>
              <form className="side__form" role="search" onSubmit={(e) => e.preventDefault()}>
                <label className="field">Search
                  <span className="field__search"><Icon name="search" /><input type="search" value={text} onChange={(e) => setText(e.target.value)} placeholder="Name, id, description or tag" /></span>
                </label>
              </form>
            </>
          )}
          {data && !present && (
            <>
              <h2 className="side__h">Show</h2>
              <nav className="side__nav" aria-label="Summary by status" aria-busy={refreshing || undefined}>
                {SHOW.map(([id, label, n, tone]) => (
                  <button key={id} type="button" aria-pressed={status === id && !newOnly} disabled={id !== "all" && status !== id && !n}
                    onClick={() => { setNewOnly(false); setStatus(id); }}>
                    <span className="side__dot" data-tone={tone || undefined} aria-hidden="true" />{label}<span className="side__n">{n}</span>
                  </button>
                ))}
                {(newTotal > 0 || newOnly) && (
                  <button type="button" aria-pressed={newOnly} disabled={!newOnly && newCount === 0} title={`Apps added to the shelf in the last ${data.newWindowHours ?? 48} hours`}
                    onClick={() => { if (!newOnly) setStatus("all"); setNewOnly((v) => !v); }} data-testid="whats-new">
                    <span className="row__new" aria-hidden="true">New</span>Added in {data.newWindowHours ?? 48} h<span className="sr"> (the last {data.newWindowHours ?? 48} hours)</span><span className="side__n">{newCount}</span>
                  </button>
                )}
              </nav>
              <h2 className="side__h">Narrow down</h2>
              <form className="side__form" role="search" onSubmit={(e) => e.preventDefault()}>
                <label className="field">Search
                  <span className="field__search"><Icon name="search" /><input type="search" value={text} onChange={(e) => setText(e.target.value)} placeholder="Name, id, description or tag" /></span>
                </label>
                <label className="field">Where it runs
                  <select value={where} onChange={(e) => setWhere(e.target.value)} data-testid="where">
                    {WHERES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                  </select>
                </label>
                {productGroup && (
                  <label className="field">Ping product
                    <select value={productPick} onChange={(e) => setProductPick(e.target.value)}>
                      <option value="">All products</option>
                      {productGroup.tags.map((t) => (
                        <option key={t.id} value={t.id} disabled={!picked.has(t.id) && (tagCounts[t.id] ?? 0) === 0}>{t.label}</option>
                      ))}
                    </select>
                  </label>
                )}
                {otherTagGroups.length > 0 && (
                  <div className="field">Tags
                    <Menu label={otherPicked ? `${otherPicked} on` : "Any tag"} className="menu--field menu--wide" align="left" testId="tags" summaryLabel={`Filter by tag${otherPicked ? ` (${otherPicked} on)` : ""}`}>
                      <section className="tagpick" aria-label="Filter by tag">
                        {otherTagGroups.map((g) => (
                          <fieldset key={g.id} className="tagpick__group" aria-label={g.label}>
                            <legend>{g.label}</legend>
                            {g.tags.map((t) => {
                              const on = picked.has(t.id);
                              const n = tagCounts[t.id] ?? 0;
                              return (
                                <label key={t.id} className="tagpick__tag" title={t.hint}>
                                  <input type="checkbox" checked={on} disabled={!on && n === 0} onChange={() => toggleTag(t.id)} />{t.label}<span className="side__n">{n}</span>
                                </label>
                              );
                            })}
                          </fieldset>
                        ))}
                        {picked.size > 0 && <button type="button" className="btn btn--sm" onClick={() => setPicked(new Set())}>Clear tags</button>}
                      </section>
                    </Menu>
                  </div>
                )}
              </form>
              {starterSets.length > 0 && task === "develop" && (
                <>
                  <h2 className="side__h">Starter sets</h2>
                  <ul className="sets" aria-label="Start a set">
                    {starterSets.map((st) => (
                      <li key={st.id} className="sets__item">
                        <div><strong>{st.label}</strong><small>{st.demos.length} demos{st.description ? ` · ${st.description}` : ""}</small></div>
                        <button type="button" className="btn btn--sm" onClick={() => startSet(st.id)} disabled={busy || setRunning || stopAllRunning || deployAllRunning || restoreRunning}
                          aria-busy={(setRunning && pickedSet === st.id) || undefined} aria-label={`Start the ${st.label} set`} title="Starts every demo in the set, one at a time">
                          {setRunning && pickedSet === st.id ? <span className="spin" aria-hidden="true" /> : <Icon name="play" size={15} />}Start
                        </button>
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </>
          )}
        </aside>

        <main className="room">
          <div className="sr" role="status" aria-live="polite">{announce}</div>
          {(updatesFresh || notesFresh) && !present && (
            <div className="line" role="region" aria-label="Shelf update">
              <Icon name="download" />
              <span><strong>Shelf update ready.</strong> {lineText}</span>
              <span className="spacer" />
              <button type="button" className="btn btn--sm" onClick={() => { copyText(updates?.updateCommand || releases?.updateCommand || UPDATE_COMMAND); setAnnounce("Update command copied"); }}><Icon name="copy" size={15} />Copy update command</button>
              <button type="button" className="btn btn--sm" onClick={openNotes}>What's new</button>
              <button type="button" className="btn btn--sm btn--quiet" aria-label="Dismiss the update line" onClick={dismissLine}><Icon name="close" size={15} /></button>
            </div>
          )}
          {error && <div className="note" data-state="error" role="alert">Cannot reach the shelf server ({error}). {data ? "Showing the last known state." : "Is it running?"}</div>}
          {psetupOpen && (
            <section className="psetup" aria-label="Privilege setup checks" data-testid="privilege-setup">
              <div className="psetup__head">
                <b>Privilege / PingID setup</b>
                <span>
                  <button type="button" className="btn btn--sm" onClick={loadPsetup} disabled={psetupBusy}>{psetupBusy ? "Checking…" : "Re-check"}</button>{" "}
                  <button type="button" className="btn btn--sm btn--quiet" onClick={() => setPsetupOpen(false)}>Close</button>
                </span>
              </div>
              {!psetup && <p className="note" role="status">Loading checks…</p>}
              {psetup && !psetup.ok && <p className="note" data-state="error" role="alert">Checks unavailable: {psetup.error || "the host agent is not running"}</p>}
              {psetup?.ok && (
                <ul className="psetup__checks">
                  {psetup.checks.map((c) => (
                    <li key={c.name} data-state={c.status}>
                      <span className="pill psetup__chip" data-tone={c.status === "ok" ? "ok" : c.status === "down" ? "bad" : "warn"}>{c.status === "ok" ? "OK" : c.status === "down" ? "DOWN" : "CHECK"}</span>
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
          {!data && !error && <p className="list-head__count" role="status"><span className="spin" aria-hidden="true" />Loading demos…</p>}
          {data && (
            <>
              {present && <p className="tasknote" data-testid="present-note">Only running demos are shown, without owner tools. Choose Develop &amp; test or Explore all demos to see the rest.</p>}
              <div className="list-head">
                <div>
                  <h2>{newOnly ? `Added in the last ${data.newWindowHours ?? 48} h` : SHOW.find(([id]) => id === status)?.[1] || "All demos"}</h2>
                  <p className="list-head__count" role="status">{shown.length} of {items.length} shown{refreshing && <> · <span className="spin" aria-hidden="true" />Refreshing…</>}</p>
                </div>
                {(text.trim() || picked.size > 0 || where !== "all" || status !== homeStatus || newOnly) && <button type="button" className="btn--link" onClick={resetFilters}>Reset filters</button>}
              </div>
              {sections.length === 0 && (
                <p className="empty">
                  {newOnly && newCount === 0
                    ? `Nothing was added in the last ${data.newWindowHours ?? 48} hours. Press Added in ${data.newWindowHours ?? 48} h again to see every demo.`
                    : where === "mock" && !items.some((i) => i.where === "mock")
                    ? "No mock copies yet."
                    : present ? (text.trim() || picked.size ? "No running demo matches." : "No demo is running.") + " Choose Develop & test to start one, or Explore all demos to see them all."
                    : picked.size ? "Nothing matches these tags and filters. Planned ideas carry no Simulated or Real tag, so picking one of those hides them." : "No demos match these filters."}
                  {" "}<button type="button" className="btn--link" onClick={resetFilters}>Reset filters</button>
                </p>
              )}
              {sections.map((sec) => (
                <section key={sec.key} className="shelf" aria-labelledby={`g-${sec.key}`}>
                  <h2 id={`g-${sec.key}`} className="shelf__title">{sec.title}</h2>
                  <div className="shelf__rows">
                    {sec.rows.map((i) => (
                      <Card key={`${i.planned ? "p" : "r"}-${i.id}`} item={i} shown={shownId === i.id} present={present} startEnabled={data.startEnabled} busy={busy || data.agent === "down" || data.agent === "token-rejected"}
                        starting={starting[i.id] ? (starting[i.id].stalled ? "stalled" : "starting") : null} error={i.planned ? null : cardErrors[i.id]}
                        activeAction={activeAction === `${i.id}/start` ? "start" : activeAction === `${i.id}/stop` ? "stop" : activeAction === `${i.id}/deploy` ? "deploy" : null}
                        onAction={act} onCopy={copy} onDetails={showDetails} />
                    ))}
                  </div>
                </section>
              ))}
              {!present && <p className="howto">Start any demo from its folder and it adds itself to this shelf the first time. Restart the shelf to see it.</p>}
            </>
          )}
        </main>
      </div>
      {helpOpen && <HelpDrawer onClose={closeHelp} />}
      {notesOpen && (
        <aside className="drawer" role="dialog" aria-label="What's new" onKeyDown={(e) => e.key === "Escape" && closeNotes()}>
          <div className="drawer__head"><h2>What's new{releaseVersion ? ` · v${releaseVersion}` : ""}</h2><button type="button" className="btn" autoFocus onClick={closeNotes}>Close</button></div>
          {updates?.apps.length > 0 && (
            <>
              <h3 className="help__step">New labs in the last {data?.newWindowHours ?? 48} hours</h3>
              <ul className="note__list" aria-label="New labs in the last 48 hours">
                {updates.apps.map((a) => (
                  <li key={a.id}><b>{a.name}</b> <span className="note__meta">added {hoursAgo(a.addedAt)}</span>{" · "}{a.onThisMachine ? "on your shelf" : "run the update command to get it"}</li>
                ))}
              </ul>
            </>
          )}
          {updates?.notice && <div className="drawer__md" dangerouslySetInnerHTML={{ __html: mdToNodes(updates.notice) }} />}
          <h3 className="help__step">Get the updates</h3>
          <div className="drawer__cmd"><code className="mono">{updates?.updateCommand || releases?.updateCommand || UPDATE_COMMAND}</code>
            <button type="button" className="btn btn--sm" onClick={() => { copyText(updates?.updateCommand || releases?.updateCommand || UPDATE_COMMAND); setAnnounce("Update command copied"); }}>Copy</button></div>
          <p className="note__meta">Run it in a terminal. It updates the demos and keeps everything else. Safe to re-run.</p>
          {releases?.notes && (
            <>
              <h3 className="help__step">Release notes</h3>
              <div className="drawer__md" dangerouslySetInnerHTML={{ __html: mdToNodes(releases.notes.replace(/^##\s+.+\n/, "")) }} />
            </>
          )}
        </aside>
      )}
      {openItem && <Drawer item={openItem} present={present} onClose={closeDetails} closeRef={closeRef} tagGroups={tagGroups} />}
      <ChatPanel open={chatOpen} onOpen={openChat} onClose={closeChat} config={chatConfig} demos={data?.demos || []} startEnabled={data?.startEnabled} presenting={present}
        launcherBusy={busy || data?.agent === "down" || data?.agent === "token-rejected"} starting={starting} cardErrors={cardErrors} onStart={startFromChat} onShow={showInList} renderControls={controlsFor} />
    </div>
  );
}
