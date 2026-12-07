import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "../App.jsx";

const st = (state, extra = {}) => ({ state, lastChecked: "2026-10-21T10:00:00Z", latencyMs: 12, ...extra });
const shelf = (over = {}) => ({
  startEnabled: false,
  groups: { A: "Identity", C: "Tokens" },
  demos: [
    { id: "a", name: "Demo A", catalogId: "C1", kind: "Demo", group: "C", wave: 0, description: "token playground", url: "http://localhost:4500", composeFile: "/x/c.yml", startCommand: "docker compose -f /x/c.yml up -d", canStart: true, status: st("ready", { runtime: "offline" }) },
    { id: "b", name: "Demo B", catalogId: "A1", kind: "Tester", group: "A", wave: 1, description: "mfa checks", url: "http://localhost:4501", canStart: false, status: st("down", { reason: "unreachable", latencyMs: 3000 }) },
    { id: "c", name: "Demo C", catalogId: "A2", kind: "Tool", group: "A", wave: 1, description: "plain page", url: "http://localhost:4502", canStart: false, status: st("up-no-contract") },
  ],
  planned: [{ id: "A3", name: "Passwordless", kind: "Demo", group: "A", wave: 3, status: { state: "planned" } }],
  ...over,
});
const rowEl = (name) => screen.getByRole("heading", { name }).closest("article");
const cardOf = (name) => within(rowEl(name));
// Menus are <details class="menu">: open one as a person would before choosing an item in it.
const openMenu = (details) => { details.open = true; return within(details); };
const menu = (testId) => openMenu(screen.getByTestId(testId));
const actionsOf = (name) => openMenu(rowEl(name).querySelector("details.menu"));
const stopItem = (name) => actionsOf(name).getByRole("button", { name: /^Stop this demo/ });
// Details: from the row's Actions menu when it has one, else the row's own Details button (planned rows).
const openDetails = (name) => {
  const m = rowEl(name).querySelector("details.menu");
  fireEvent.click(m ? openMenu(m).getByRole("button", { name: /^(Details & troubleshooting|About this demo)/ }) : cardOf(name).getByRole("button", { name: /^Details/ }));
};
const presentOn = () => fireEvent.click(menu("settings").getByRole("checkbox", { name: /Presentation view/ }));
const side = () => within(screen.getByRole("navigation", { name: "Summary by status" }));
const showBtn = (label) => side().getByText(label).closest("button");
const liveRegion = () => document.querySelector('[aria-live="polite"]');
const INFO = { source: "mock", realAvailable: false, realReason: "The shelf is a launcher: it has no live mode. It starts, stops and health-checks the other demos, and each of those has its own Mock/Real toggle." };
const mockFetch = (body) => { const f = vi.fn(async (url, init = {}) => {
  if (String(url) === "/api/info") return { ok: true, json: async () => INFO };
  if (String(url) === "/api/mode" && init.method === "POST") {
    const b = JSON.parse(init.body || "{}");
    if (!["mock", "real"].includes(b.source) || Object.keys(b).length !== 1) return { ok: false, json: async () => ({ error: "bad-request", message: 'body must be exactly {source: "mock" or "real"}' }) };
    if (b.source === "real") return { ok: false, json: async () => ({ error: "real-not-available", message: INFO.realReason }) };
    return { ok: true, json: async () => INFO };
  }
  return { ok: true, json: async () => body };
}); vi.stubGlobal("fetch", f); return f; };
const stopPosts = (f) => f.mock.calls.filter(([url, init]) => init?.method === "POST" && /^\/api\/(demos|shared)\//.test(url)).map(([url]) => url);
function stopAllFixture() {
  const body = shelf({ startEnabled: true, agent: "up" });
  body.demos[1].canStart = true; // Demo B is down: must be left alone
  body.demos[2].canStart = true; // Demo C is up-no-contract: running
  body.demos.push({ ...body.demos[0], id: "d", name: "Demo D", status: st("needs-setup") });
  const f = vi.fn(async (url, init) => ({ ok: true, json: async () => (init?.method === "POST" ? { ok: true, stopped: [] } : body) }));
  vi.stubGlobal("fetch", f);
  return f;
}
beforeEach(() => { window.history.replaceState(null, "", "/"); }); // tests look at every card; the page itself opens on All
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); Object.defineProperty(document, "hidden", { value: false, configurable: true }); window.history.replaceState(null, "", "/"); }); // the filter lives in the address, so each test starts from a clean one

describe("shelf page", () => {
  it("the Mock/Real toggle is in the header: Real is disabled with the launcher's honest reason, and a mock switch reloads", async () => {
    const f = mockFetch(shelf());
    render(<App />);
    await screen.findByText("Demo A");
    expect(screen.getByTestId("mode-mock")).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByTestId("mode-real")).toBeDisabled();
    expect(screen.getByTestId("mode-real").getAttribute("title")).toContain("The shelf is a launcher");
    // Already in Mock (the shelf has no live side), so the mock click is a no-op: no POST, no reload.
    fireEvent.click(screen.getByTestId("mode-mock"));
    expect(f.mock.calls.every(([u, i]) => !(u === "/api/mode" && i?.method === "POST"))).toBe(true);
  });
  it("groups cards by catalog group and shows status as text", async () => {
    mockFetch(shelf());
    render(<App />);
    await screen.findByText("Demo A");
    expect(screen.getByRole("heading", { name: "On your shelf" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: /Planned · A · Identity/ })).toBeInTheDocument();
    const a = screen.getByText("Demo A").closest("article");
    expect(within(a).getByText("Ready to open")).toBeInTheDocument();
    expect(within(screen.getByText("Demo B").closest("article")).getByText("Stopped")).toBeInTheDocument();
    expect(within(screen.getByText("Demo C").closest("article")).getByText("Up (no health contract)")).toBeInTheDocument();
    expect(within(screen.getByText("Passwordless").closest("article")).getByText("Planned")).toBeInTheDocument();
    expect(screen.getByText(/wave 3/)).toBeInTheDocument();
  });
  it("shows summary counts in the sidebar and Open demo only when the demo is up", async () => {
    mockFetch(shelf());
    render(<App />);
    await screen.findByText("Demo A");
    expect(showBtn("All demos")).toHaveTextContent("4");
    expect(showBtn("Ready to open")).toHaveTextContent("2"); // Demo A (ready) + Demo C (up, no contract)
    expect(side().queryByText("Deployed")).toBeNull(); // no separate Deployed entry: Ready + Stopped + Not deployed add up to All
    expect(showBtn("Stopped")).toHaveTextContent("1"); // Demo B (down)
    expect(showBtn("Not deployed")).toHaveTextContent("1"); // Passwordless (planned)
    expect(side().queryByText("New")).toBeNull(); // "New" is only the recently-added badge
    expect(within(screen.getByText("Demo A").closest("article")).getByRole("link", { name: /^Open demo/ })).toHaveAttribute("target", "_blank");
    expect(within(screen.getByText("Demo B").closest("article")).queryByRole("link", { name: /^Open demo/ })).toBeNull();
  });
  it("names the app URL on Open demo and in Copy demo link, so the user knows where it goes", async () => {
    mockFetch(shelf());
    render(<App />);
    await screen.findByText("Demo A");
    const open = cardOf("Demo A").getByRole("link", { name: /^Open demo/ });
    expect(open).toHaveAttribute("href", "http://localhost:4500");
    expect(open).toHaveAttribute("title", "Opens http://localhost:4500");
    expect(actionsOf("Demo A").getByRole("button", { name: /^Copy demo link/ })).toHaveTextContent("Copy http://localhost:4500 without opening it.");
  });
  it("Details shows the repo URL when the registry has one, and nothing extra when it does not", async () => {
    mockFetch(shelf({ demos: [{ ...shelf().demos[0], repo: "https://github.com/curtismu7/id-jag-standalone-LAB" }, ...shelf().demos.slice(1)] }));
    render(<App />);
    await screen.findByText("Demo A");
    openDetails("Demo A");
    const drawer = screen.getByRole("dialog", { name: "Demo A details" });
    expect(within(drawer).getByText("Repo")).toBeInTheDocument();
    expect(within(drawer).getByText("https://github.com/curtismu7/id-jag-standalone-LAB")).toBeInTheDocument();
    fireEvent.click(within(drawer).getByRole("button", { name: "Close" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    openDetails("Demo B");
    const drawerB = screen.getByRole("dialog", { name: "Demo B details" });
    expect(within(drawerB).queryByText("Repo")).toBeNull();
  });
  it("offers Source & documentation in the Actions menu for demos with a repo; the link opens the repo URL", async () => {
    mockFetch(shelf({ startEnabled: true, demos: [{ ...shelf().demos[1], canStart: true, composeFile: "/x/c.yml", repo: "https://github.com/curtismu7/agent-kill-switch-LAB" }, ...shelf().demos.filter((d) => d.id !== "b")] }));
    render(<App />);
    await screen.findByText("Demo B");
    const repo = actionsOf("Demo B").getByRole("link", { name: /^Source & documentation/ });
    expect(repo).toHaveAttribute("href", "https://github.com/curtismu7/agent-kill-switch-LAB");
    expect(repo).toHaveAttribute("target", "_blank");
    // repo-less demo a: no source link in its menu
    expect(actionsOf("Demo A").queryByRole("link", { name: /^Source & documentation/ })).toBeNull();
  });
  it("offers Update code, then start when the app is not running and a repo is registered; not when running or repo-less", async () => {
    mockFetch(shelf({ startEnabled: true, demos: [{ ...shelf().demos[1], canStart: true, composeFile: "/x/c.yml", repo: "https://github.com/curtismu7/agent-kill-switch-LAB" }, ...shelf().demos.filter((d) => d.id !== "b")] }));
    render(<App />);
    await screen.findByText("Demo B");
    const deploy = actionsOf("Demo B").getByRole("button", { name: /^Update code, then start/ });
    // running demo a: no deploy item
    expect(actionsOf("Demo A").queryByRole("button", { name: /^Update code, then start/ })).toBeNull();
    fireEvent.click(deploy);
    await waitFor(() => expect(document.querySelector(".note")).not.toBeNull());
    expect(document.querySelector(".note").textContent).toMatch(/deploy done/i);
  });
  it("filters by text and shows the status summary in the sidebar", async () => {
    mockFetch(shelf());
    render(<App />);
    await screen.findByText("Demo A");
    fireEvent.change(screen.getByLabelText("Search"), { target: { value: "mfa" } });
    expect(screen.queryByText("Demo A")).toBeNull();
    expect(screen.getByText("Demo B")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Search"), { target: { value: "" } });
    expect(screen.getByLabelText("Summary by status")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Search"), { target: { value: "zzz" } });
    expect(screen.getByText(/^No demos match these filters\./)).toBeInTheDocument();
  });
  it("filters by where it runs and names each row's place", async () => {
    const base = shelf();
    const mock = { ...base.demos[0], id: "a-mock", where: "mock", url: "https://demos.example.com", startCommand: null, canStart: false };
    mockFetch({ ...base, demos: [{ ...base.demos[0], where: "installed" }, mock, { ...base.demos[1], where: "installed" }] });
    render(<App />);
    await screen.findByText("Demo B");
    const where = screen.getByTestId("where");
    expect(where).toHaveValue("all");
    const rows = screen.getAllByRole("article", { name: /^Demo A \(/ });
    expect(rows.map((r) => r.getAttribute("aria-label"))).toEqual(["Demo A (Installed)", "Demo A (Mock)"]);
    expect(rows[1].querySelector(".row__meta")).toHaveTextContent("Mock");
    expect(within(rows[1]).getByRole("link", { name: /^Open demo/ })).toHaveAttribute("href", "https://demos.example.com");
    fireEvent.change(where, { target: { value: "mock" } });
    expect(screen.getAllByText("Demo A")).toHaveLength(1);
    expect(screen.queryByText("Demo B")).toBeNull();
    expect(screen.queryByText("Passwordless")).toBeNull();
    fireEvent.change(where, { target: { value: "installed" } });
    expect(screen.getAllByText("Demo A")).toHaveLength(1);
    expect(screen.getByText("Demo B")).toBeInTheDocument();
  });
  it("tells the two copies of a demo apart by accessible name", async () => {
    const base = shelf();
    const mock = { ...base.demos[0], id: "a-mock", where: "mock", url: "https://demos.example.com", startCommand: null, canStart: false };
    mockFetch({ ...base, demos: [{ ...base.demos[0], where: "installed" }, mock] });
    render(<App />);
    await screen.findAllByText("Demo A");
    expect(screen.getByRole("link", { name: "Open demo Demo A (Installed) in a new tab" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open demo Demo A (Mock) in a new tab" })).toBeInTheDocument();
    expect(screen.getByRole("article", { name: "Demo A (Mock)" })).toBeInTheDocument();
    expect(screen.getByLabelText("Actions for Demo A (Mock)")).toBeInTheDocument();
  });
  it("says so when there are no mock copies", async () => {
    mockFetch(shelf());
    render(<App />);
    await screen.findByText("Demo A");
    fireEvent.change(screen.getByTestId("where"), { target: { value: "mock" } });
    expect(screen.getByText("No mock copies yet.")).toBeInTheDocument();
  });
  it("an up row offers Open demo and Stop this demo; a stopped row offers Start demo and no Stop", async () => {
    const body = shelf({ startEnabled: true, agent: "up" });
    body.demos[1].canStart = true;
    mockFetch(body);
    render(<App />);
    await screen.findByRole("heading", { name: "Demo A" });
    expect(stopItem("Demo A")).toBeEnabled();
    expect(stopItem("Demo A")).toHaveTextContent("Stops only Demo A. The shelf and other demos keep running.");
    expect(cardOf("Demo A").getByRole("link", { name: /^Open demo/ })).toBeInTheDocument();
    expect(cardOf("Demo A").queryByRole("button", { name: /^Start demo/ })).toBeNull(); // already running: open it, do not start it again
    const down = cardOf("Demo B");
    expect(down.getByRole("button", { name: /^Start demo/ })).toBeEnabled();
    expect(actionsOf("Demo B").queryByRole("button", { name: /^Stop this demo/ })).toBeNull(); // not running: nothing to stop
  });
  it("disables Start and Stop, saying why, when the demo has no compose file", async () => {
    mockFetch(shelf({ startEnabled: true, agent: "up" }));
    render(<App />);
    await screen.findByRole("heading", { name: "Demo C" });
    // Demo C is up: its Stop is disabled and the item's hint says why.
    expect(stopItem("Demo C")).toBeDisabled();
    expect(stopItem("Demo C")).toHaveTextContent("No compose file is registered for this demo.");
    // Demo B is down: its Start is disabled with the same reason as the tooltip.
    expect(cardOf("Demo B").getByRole("button", { name: /^Start demo/ })).toBeDisabled();
    expect(cardOf("Demo B").getByRole("button", { name: /^Start demo/ })).toHaveAttribute("title", "No compose file is registered for this demo");
  });
  it("Stop sends one request, for that demo only", async () => {
    const body = shelf({ startEnabled: true, agent: "up" });
    body.demos[1].canStart = true;
    const f = vi.fn(async (url, init) => ({ ok: true, json: async () => (init?.method === "POST" ? { ok: true } : body) }));
    vi.stubGlobal("fetch", f);
    render(<App />);
    await screen.findByRole("heading", { name: "Demo A" });
    fireEvent.click(stopItem("Demo A"));
    expect(await screen.findByText("a: stop done")).toBeInTheDocument();
    const posts = f.mock.calls.filter(([url, init]) => init?.method === "POST" && url.startsWith("/api/demos/")).map(([url]) => url);
    expect(posts).toEqual(["/api/demos/a/stop"]); // the follow-up /api/shelf/refresh is the page reloading, not another demo
  });
  it("Group actions: Stop demos, keep shared services stops every running demo (ready, needs-setup, up-no-contract), not the offline ones, and leaves the shared services", async () => {
    const f = stopAllFixture();
    render(<App />);
    await screen.findByRole("heading", { name: "Demo A" });
    fireEvent.click(menu("group-actions").getByRole("button", { name: /^Stop demos, keep shared services/ }));
    await screen.findByText(/Stop all: all 3 demos stopped.*Shared services were left running/);
    expect(stopPosts(f)).toEqual(["/api/demos/a/stop", "/api/demos/c/stop", "/api/demos/d/stop"]);
  });
  it("Group actions: Stop demos and shared services stops the same demos, then the shared services", async () => {
    const f = stopAllFixture();
    render(<App />);
    await screen.findByRole("heading", { name: "Demo A" });
    fireEvent.click(menu("group-actions").getByRole("button", { name: /^Stop demos and shared services/ }));
    await screen.findByText(/Shared services stopped too/);
    expect(stopPosts(f)).toEqual(["/api/demos/a/stop", "/api/demos/c/stop", "/api/demos/d/stop", "/api/shared/stop"]);
  });
  it("explains is-the-shelf in plain words", async () => {
    const body = shelf({ startEnabled: true, agent: "up" });
    vi.stubGlobal("fetch", vi.fn(async (url, init) => (init?.method === "POST" ? { ok: false, json: async () => ({ error: "is-the-shelf" }) } : { ok: true, json: async () => body })));
    render(<App />);
    await screen.findByRole("heading", { name: "Demo A" });
    fireEvent.click(stopItem("Demo A"));
    expect(await cardOf("Demo A").findByText(/that entry is the shelf itself/)).toBeInTheDocument();
  });
  it("hides Start, Stop and Update unless the server enables them, on mock rows, and in Presentation view", async () => {
    // Text queries, so an item inside a closed Actions menu counts too.
    const startStop = (within_ = screen) => within_.queryAllByText(/^(Start demo|Stop this demo|Update code, then start|Install and start)$/);
    mockFetch(shelf());
    const { unmount } = render(<App />);
    await screen.findByText("Demo A");
    expect(startStop()).toEqual([]);
    unmount();
    const body = shelf({ startEnabled: true, agent: "up" });
    body.demos.push({ id: "m", name: "Demo M", where: "mock", kind: "Demo", group: "C", wave: 0, description: "hosted copy", url: "https://m.example", canStart: false, status: st("ready") });
    mockFetch(body);
    render(<App />);
    await screen.findByRole("heading", { name: "Demo M" });
    expect(startStop(cardOf("Demo M"))).toEqual([]);
    expect(stopItem("Demo A")).toBeInTheDocument();
    presentOn();
    expect(document.documentElement.dataset.present).toBe("1");
    expect(startStop()).toEqual([]);
    expect(screen.queryByTestId("group-actions")).toBeNull(); // Group actions are owner tools too
  });
  it("warns when the start agent is down and disables Start", async () => {
    const body = shelf({ startEnabled: true, agent: "down" });
    body.demos[1].canStart = true;
    mockFetch(body);
    render(<App />);
    await screen.findByRole("heading", { name: "Demo B" });
    expect(screen.getByText(/start agent is not running/)).toBeInTheDocument();
    expect(cardOf("Demo B").getByRole("button", { name: /^Start/ })).toBeDisabled();
  });
  it("explains a refused start in plain words", async () => {
    const body = shelf({ startEnabled: true, agent: "up" });
    body.demos[1].canStart = true;
    vi.stubGlobal("fetch", vi.fn(async (url, init) => (init?.method === "POST"
      ? { ok: false, json: async () => ({ error: "agent-not-running" }) }
      : { ok: true, json: async () => body })));
    render(<App />);
    await screen.findByRole("heading", { name: "Demo B" });
    fireEvent.click(cardOf("Demo B").getByRole("button", { name: /^Start/ }));
    expect(await cardOf("Demo B").findByText(/did not run: the start agent is not running\. In the demo-shelf-LAB folder run: npm run agent/)).toBeInTheDocument();
  });
  it("tells you when the agent refuses the token, and keeps Start disabled", async () => {
    const body = shelf({ startEnabled: true, agent: "token-rejected" });
    body.demos[1].canStart = true;
    mockFetch(body);
    render(<App />);
    await screen.findByRole("heading", { name: "Demo B" });
    expect(screen.getByText(/refused the shelf's token/)).toBeInTheDocument();
    expect(cardOf("Demo B").getByRole("button", { name: /^Start/ })).toBeDisabled();
  });
  it("hides the agent warning in Present mode", async () => {
    const body = shelf({ startEnabled: true, agent: "down" });
    body.demos[1].canStart = true;
    mockFetch(body);
    render(<App />);
    await screen.findByText(/start agent is not running/);
    presentOn();
    expect(screen.queryByText(/start agent is not running/)).toBeNull();
  });
  it.each([
    ["docker-context-not-orbstack", /Docker's context is not OrbStack\. Run: docker context use orbstack/],
    ["compose-file-missing", /its compose file was not found beside the shelf/],
    ["docker-unavailable", /Docker is not running\. Start OrbStack/],
  ])("explains %s in plain words", async (code, text) => {
    const body = shelf({ startEnabled: true, agent: "up" });
    body.demos[1].canStart = true;
    vi.stubGlobal("fetch", vi.fn(async (url, init) => (init?.method === "POST" ? { ok: false, json: async () => ({ error: code }) } : { ok: true, json: async () => body })));
    render(<App />);
    await screen.findByRole("heading", { name: "Demo B" });
    fireEvent.click(cardOf("Demo B").getByRole("button", { name: /^Start/ }));
    expect(await cardOf("Demo B").findByText(text)).toBeInTheDocument();
  });
  it("copies the exact start command", async () => {
    mockFetch(shelf());
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    render(<App />);
    await screen.findByText("Demo A");
    expect(screen.queryAllByText("Copy start command")).toHaveLength(1); // only Demo A registers a start command
    fireEvent.click(actionsOf("Demo A").getByRole("button", { name: /^Copy start command/ }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith("docker compose -f /x/c.yml up -d"));
    await waitFor(() => expect(liveRegion()).toHaveTextContent("Copied the start command for Demo A"));
    expect(await cardOf("Demo A").findByText("Copied the start command")).toHaveAttribute("role", "status"); // visible, not only announced
  });
  it("opens a details drawer with the fix hint, hiding the registry path in Presentation view", async () => {
    mockFetch(shelf());
    render(<App />);
    await screen.findByText("Demo A");
    openDetails("Demo B");
    const d = screen.getByRole("dialog", { name: "Demo B details" });
    expect(within(d).getByText(/Nothing answered/)).toBeInTheDocument();
    expect(within(d).getByText("http://localhost:4501")).toBeInTheDocument();
    fireEvent.keyDown(d, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    presentOn();
    openDetails("Demo A");
    expect(screen.getByRole("dialog", { name: "Demo A details" })).toBeInTheDocument();
    expect(screen.queryByText("/x/c.yml")).toBeNull();
  });
  it("returns focus to the opener when the drawer closes", async () => {
    mockFetch(shelf());
    render(<App />);
    await screen.findByText("Demo A");
    // Demo B is down and the launcher is off, so its main button is Details.
    const opener = cardOf("Demo B").getByRole("button", { name: /^Details for Demo B/ });
    opener.focus();
    fireEvent.click(opener);
    const d = screen.getByRole("dialog", { name: "Demo B details" });
    await waitFor(() => expect(d.contains(document.activeElement)).toBe(true));
    fireEvent.click(within(d).getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(opener);
  });
  it("returns focus to the Actions button, not the closed menu's item, when Details opened from Actions closes", async () => {
    mockFetch(shelf());
    render(<App />);
    await screen.findByText("Demo A");
    const details = rowEl("Demo A").querySelector("details.menu");
    const item = actionsOf("Demo A").getByRole("button", { name: /^Details & troubleshooting/ });
    item.focus();
    fireEvent.click(item);
    expect(details.open).toBe(false);
    const d = screen.getByRole("dialog", { name: "Demo A details" });
    fireEvent.click(within(d).getByRole("button", { name: "Close" }));
    expect(document.activeElement).toBe(details.querySelector("summary"));
  });
  it("opens a Help drawer that lists the ways to start, closes on Escape and returns focus to Help", async () => {
    mockFetch(shelf());
    render(<App />);
    await screen.findByText("Demo A");
    const helpBtn = screen.getByRole("button", { name: "Help" });
    fireEvent.click(helpBtn);
    const d = screen.getByRole("dialog", { name: "How to start a demo" });
    expect(within(d).getByText("Bring back what was running")).toBeInTheDocument();
    expect(within(d).getByText("scripts/setup.sh --start-top=10")).toBeInTheDocument();
    expect(within(d).getByText("npm run agent")).toBeInTheDocument();
    expect(within(d).getByRole("button", { name: "Close" })).toHaveFocus();
    fireEvent.keyDown(d, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(helpBtn).toHaveFocus();
  });
  it("shows one drawer at a time: opening a demo's details closes Help", async () => {
    mockFetch(shelf());
    render(<App />);
    await screen.findByText("Demo A");
    fireEvent.click(screen.getByRole("button", { name: "Help" }));
    openDetails("Demo B");
    expect(screen.queryByRole("dialog", { name: "How to start a demo" })).toBeNull();
    expect(screen.getByRole("dialog", { name: "Demo B details" })).toBeInTheDocument();
  });
  it("opens the details drawer for a planned card", async () => {
    mockFetch(shelf());
    render(<App />);
    await screen.findByText("Demo A");
    fireEvent.click(within(screen.getByText("Passwordless").closest("article")).getByRole("button", { name: /Details/ }));
    const d = screen.getByRole("dialog", { name: "Passwordless details" });
    expect(within(d).getByText(/built or proposed but not registered/)).toBeInTheDocument();
    expect(within(d).getByText(/A3, wave 3/)).toBeInTheDocument();
  });
  it("shows items with no kind alongside the rest", async () => {
    const body = shelf();
    body.planned.push({ id: "Z9", name: "Mystery", kind: null, group: "A", wave: 2, status: { state: "planned" } });
    mockFetch(body);
    render(<App />);
    await screen.findByText("Demo A");
    expect(screen.getByText("Mystery")).toBeInTheDocument();
  });
  it("auto-refreshes every 30 s and pauses while the tab is hidden", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    const f = mockFetch(shelf());
    render(<App />);
    await screen.findByText("Demo A");
    await act(async () => {}); // flush the one-shot mounts (/api/notice, shelf link)
    // Mount-time calls are: the shelf + whatever one-shot services fetch (notice,
    // shelf link). The refresh schedule is what this test proves: exactly ONE more
    // fetch per visible 30 s tick, none while hidden.
    const base = f.mock.calls.length;
    await act(async () => { vi.advanceTimersByTime(30000); });
    expect(f.mock.calls.length).toBe(base + 1);
    Object.defineProperty(document, "hidden", { value: true, configurable: true });
    await act(async () => { vi.advanceTimersByTime(90000); });
    expect(f.mock.calls.length).toBe(base + 1);
    Object.defineProperty(document, "hidden", { value: false, configurable: true });
    await act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
    expect(f.mock.calls.length).toBe(base + 2);
  });
  it("Group actions: Refresh status posts to the refresh endpoint", async () => {
    const f = mockFetch(shelf());
    render(<App />);
    await screen.findByText("Demo A");
    fireEvent.click(menu("group-actions").getByRole("button", { name: /^Refresh status/ }));
    await waitFor(() => expect(f).toHaveBeenCalledWith("/api/shelf/refresh", { method: "POST" }));
  });
  it("announces status changes in a live region", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    const f = mockFetch(shelf());
    render(<App />);
    await screen.findByText("Demo A");
    const next = shelf();
    next.demos[0].status = st("broken");
    f.mockImplementation(async () => ({ ok: true, json: async () => next }));
    await act(async () => { vi.advanceTimersByTime(30000); });
    expect(liveRegion()).toHaveTextContent("Demo A is now Broken");
    expect(liveRegion()).toHaveAttribute("role", "status");
  });
  it("shows a banner, keeping the last state, when the server cannot be reached", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    const f = mockFetch(shelf());
    render(<App />);
    await screen.findByText("Demo A");
    f.mockImplementation(async () => { throw new Error("offline"); });
    await act(async () => { vi.advanceTimersByTime(30000); });
    expect(screen.getByRole("alert")).toHaveTextContent("Cannot reach the shelf server");
    expect(screen.getByText("Demo A")).toBeInTheDocument();
  });
  describe("after Start returns, until the demo answers", () => {
    const downDemo = () => shelf({ startEnabled: true, demos: [{ ...shelf().demos[1], canStart: true, composeFile: "/x/c.yml" }] });
    // Start returns at once (compose only created the containers); the shelf's health check says down for `downPolls` refreshes, then ready.
    const startFetch = (downPolls) => {
      let polls = 0;
      const f = vi.fn(async (url, init = {}) => {
        const u = String(url);
        if (u === "/api/info") return { ok: true, json: async () => INFO };
        if (u === "/api/demos/b/start" && init.method === "POST") return { ok: true, json: async () => ({ ok: true }) };
        const body = downDemo();
        if (u === "/api/shelf/refresh") { polls += 1; if (polls > downPolls) body.demos[0].status = st("ready"); }
        return { ok: true, json: async () => body };
      });
      vi.stubGlobal("fetch", f);
      return f;
    };
    const press = async () => { fireEvent.click(within(screen.getByText("Demo B").closest("article")).getByRole("button", { name: /^Start/ })); await act(async () => {}); };

    it("shows Starting with a spinner, not Stopped, and flips to Ready to open when the health check answers", async () => {
      vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "Date"] });
      startFetch(2);
      render(<App />);
      await screen.findByText("Demo B");
      await press();
      const b = () => within(screen.getByText("Demo B").closest("article"));
      expect(b().getByText("Starting")).toBeInTheDocument();
      expect(b().queryByText("Stopped")).toBeNull();
      expect(b().getByRole("button", { name: /^Start demo/ })).toBeDisabled();
      expect(b().getByRole("button", { name: /^Start demo/ }).querySelector(".spin")).not.toBeNull();
      expect(b().getByText(/waiting for Demo B to answer/)).toBeInTheDocument();
      await act(async () => { vi.advanceTimersByTime(2500); });
      expect(b().getByText("Starting")).toBeInTheDocument(); // still not answering after one look
      await act(async () => { vi.advanceTimersByTime(5000); });
      expect(b().getByText("Ready to open")).toBeInTheDocument();
      expect(b().queryByText(/waiting for Demo B/)).toBeNull();
      expect(b().getByRole("link", { name: /^Open demo/ })).toBeInTheDocument(); // the main button is now Open demo
      expect(screen.getByText("Demo B").closest("article").querySelector(".spin")).toBeNull();
      expect(document.querySelector(".note").textContent).toMatch(/Demo B: ready/);
    });
    it("gives up after 2 minutes: the spinner stops and the card says it started but is not answering", async () => {
      vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "Date"] });
      startFetch(Infinity);
      render(<App />);
      await screen.findByText("Demo B");
      await press();
      await act(async () => { vi.advanceTimersByTime(119000); });
      expect(screen.getByText("Starting")).toBeInTheDocument();
      await act(async () => { vi.advanceTimersByTime(5000); });
      const b = within(screen.getByText("Demo B").closest("article"));
      expect(b.queryByText("Starting")).toBeNull();
      expect(b.getByText("Stopped")).toBeInTheDocument();
      expect(b.getByText(/still not answering after 2 minutes/)).toBeInTheDocument();
      expect(b.getByRole("button", { name: /^Start demo/ }).querySelector(".spin")).toBeNull();
      expect(b.getByRole("button", { name: /^Start demo/ })).toBeEnabled(); // the user can try again
    });
  });
  describe("the running limit", () => {
    const downDemo = () => shelf({ startEnabled: true, demos: [{ ...shelf().demos[1], canStart: true, composeFile: "/x/c.yml", repo: "https://github.com/curtismu7/x-LAB" }] });
    const startReplies = (status, body) => {
      vi.stubGlobal("fetch", vi.fn(async (url, init = {}) => {
        const u = String(url);
        if (u === "/api/info") return { ok: true, json: async () => INFO };
        if (u === "/api/demos/b/start" && init.method === "POST") return { ok: status === 200, json: async () => body };
        return { ok: true, json: async () => downDemo() };
      }));
    };
    const pressStart = async () => { await screen.findByText("Demo B"); fireEvent.click(within(screen.getByText("Demo B").closest("article")).getByRole("button", { name: /^Start/ })); };

    it("tells the user which demo was stopped to make room", async () => {
      startReplies(200, { ok: true, stopped: [{ id: "old", name: "Oldest Lab" }], limit: 10 });
      render(<App />);
      await pressStart();
      await waitFor(() => expect(document.querySelector(".note").textContent).toMatch(/Stopped Oldest Lab \(the oldest\) to stay within 10 running/));
      expect(screen.getAllByRole("status").map((e) => e.textContent).join(" ")).toContain("Stopped Oldest Lab");
    });
    it("says how many are running when Start is refused for being over the limit", async () => {
      startReplies(409, { ok: false, error: "too-many-running:24:10", output: "24 demos are running and the limit is 10. Stop some first (Stop all stops every one)." });
      render(<App />);
      await pressStart();
      await waitFor(() => expect(document.querySelector(".note").textContent).toMatch(/did not run: 24 demos are running and the limit is 10/));
    });
  });
  describe("a refused action shows on its card", () => {
    const MSG = "13 demos are running and the limit is 10. Stop some first (Stop all stops every one).";
    const shelfB = (over = {}) => shelf({ startEnabled: true, agent: "up", demos: [{ ...shelf().demos[1], canStart: true, composeFile: "/x/c.yml", repo: "https://github.com/curtismu7/x-LAB" }, shelf().demos[0]], ...over });
    const replies = (byPath, body = shelfB()) => {
      const f = vi.fn(async (url, init = {}) => {
        const u = String(url);
        if (u === "/api/info") return { ok: true, json: async () => INFO };
        if (init.method === "POST" && byPath[u]) { const [status, b] = byPath[u](); return { ok: status === 200, status, json: async () => b }; }
        return { ok: true, json: async () => body };
      });
      vi.stubGlobal("fetch", f);
      return f;
    };
    it.each(["start", "deploy"])("a 409 too-many-running from %s puts the agent's words on the card as an alert", async (action) => {
      replies({ [`/api/demos/b/${action}`]: () => [409, { ok: false, error: "too-many-running:13:10", output: MSG }] });
      render(<App />);
      await screen.findByText("Demo B");
      fireEvent.click(action === "start"
        ? cardOf("Demo B").getByRole("button", { name: /^Start demo/ })
        : actionsOf("Demo B").getByRole("button", { name: /^Update code, then start/ }));
      const alert = await cardOf("Demo B").findByRole("alert");
      expect(alert).toHaveTextContent(`${action[0].toUpperCase()}${action.slice(1)} did not run: ${MSG}`);
      expect(cardOf("Demo A").queryByRole("alert")).toBeNull(); // only on the card that was pressed
    });
    it.each([
      ["network-pool-nearly-full:29", "Docker has too many networks (29 >= limit 28). Fix: docker network prune -f", /Docker has too many networks \(29 >= limit 28\)/],
      ["compose-failed", "service x: port is already allocated", /docker compose failed\. Its output: service x: port is already allocated/],
      ["agent-token-rejected", undefined, /rejected the shelf's token/],
      ["docker-context-not-orbstack", undefined, /Docker's context is not OrbStack/],
      ["agent-not-running", undefined, /the start agent is not running/],
    ])("%s shows on the card", async (error, output, text) => {
      replies({ "/api/demos/b/start": () => [error === "agent-not-running" ? 503 : 409, { ok: false, error, ...(output ? { output } : {}) }] });
      render(<App />);
      await screen.findByText("Demo B");
      fireEvent.click(cardOf("Demo B").getByRole("button", { name: /^Start/ }));
      expect(await cardOf("Demo B").findByRole("alert")).toHaveTextContent(text);
    });
    it("a reply with no body still says what happened", async () => {
      vi.stubGlobal("fetch", vi.fn(async (url, init = {}) => (init.method === "POST" && String(url) === "/api/demos/b/start" ? { ok: false, status: 502, json: async () => { throw new Error("not json"); } } : { ok: true, json: async () => (String(url) === "/api/info" ? INFO : shelfB()) })));
      render(<App />);
      await screen.findByText("Demo B");
      fireEvent.click(cardOf("Demo B").getByRole("button", { name: /^Start/ }));
      expect(await cardOf("Demo B").findByRole("alert")).toHaveTextContent("Start did not run: HTTP 502");
    });
    it("the message stays until that card's next action, which clears it", async () => {
      let n = 0;
      replies({ "/api/demos/b/start": () => (++n === 1 ? [409, { ok: false, error: "too-many-running:13:10", output: MSG }] : [200, { ok: true, id: "b", action: "start", output: "" }]) });
      render(<App />);
      await screen.findByText("Demo B");
      fireEvent.click(cardOf("Demo B").getByRole("button", { name: /^Start/ }));
      await cardOf("Demo B").findByRole("alert");
      await waitFor(() => expect(cardOf("Demo B").getByRole("button", { name: /^Start/ })).toBeEnabled());
      fireEvent.click(cardOf("Demo B").getByRole("button", { name: /^Start/ }));
      await waitFor(() => expect(cardOf("Demo B").queryByRole("alert")).toBeNull());
    });
    it("shows the running count against the limit, and only the limit when the count is unknown", async () => {
      mockFetch(shelfB({ runningLimit: { running: 13, max: 10 } }));
      const { unmount } = render(<App />);
      await screen.findByText("Demo B");
      expect(screen.getByTestId("running-limit")).toHaveTextContent("13 of 10 running");
      expect(screen.getByTestId("running-limit")).toHaveAttribute("data-state", "full");
      unmount();
      mockFetch(shelfB({ runningLimit: { running: null, max: 7 } }));
      render(<App />);
      await screen.findByText("Demo B");
      expect(screen.getByTestId("running-limit")).toHaveTextContent("Limit 7 running");
    });
    it("no limit line when the server sends none", async () => {
      mockFetch(shelfB());
      render(<App />);
      await screen.findByText("Demo B");
      expect(screen.queryByTestId("running-limit")).toBeNull();
    });
  });
  describe("running demos come first", () => {
    const order = () => screen.getAllByRole("heading", { level: 3 }).map((h) => h.textContent);
    const mixed = () => shelf({ demos: [
      { id: "d1", name: "Down One", catalogId: "A1", wave: 0, url: "http://localhost:4601", status: st("down") },
      { id: "r1", name: "Run One", catalogId: "A5", wave: 2, url: "http://localhost:4602", status: st("ready"), isNew: true, addedAt: "2026-11-09" },
      { id: "d2", name: "Down Two", catalogId: "A2", wave: 1, url: "http://localhost:4603", status: st("down"), isNew: true, addedAt: "2026-11-09" },
      { id: "r2", name: "Run Two", catalogId: "A3", wave: 1, url: "http://localhost:4604", status: st("needs-setup") },
      { id: "r3", name: "Run Three", catalogId: "A4", wave: 1, url: "http://localhost:4605", status: st("up-no-contract") },
    ] });
    it("lists every running card first, keeping the plan order inside each group; planned ideas stay after", async () => {
      mockFetch(mixed());
      render(<App />);
      await screen.findByText("Run One");
      expect(order()).toEqual(["Run Two", "Run Three", "Run One", "Down One", "Down Two", "Passwordless"]);
    });
    it("keeps running first under a filter and under What's new, with the New badges", async () => {
      mockFetch(mixed());
      render(<App />);
      await screen.findByText("Run One");
      fireEvent.click(screen.getByTestId("whats-new"));
      await waitFor(() => expect(order()).toEqual(["Run One", "Down Two"]));
      expect(cardOf("Run One").getByText("New")).toBeInTheDocument();
      expect(cardOf("Down Two").getByText("New")).toBeInTheDocument();
      fireEvent.click(screen.getByTestId("whats-new"));
      fireEvent.change(screen.getByLabelText("Search"), { target: { value: "One" } });
      await waitFor(() => expect(order()).toEqual(["Run One", "Down One"]));
    });
  });
  it("banner on first load failure", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("offline"); }));
    render(<App />);
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("Is it running?"));
  });
});

// ---- tags -----------------------------------------------------------------------------------------------------------------
const tagShelf = () => shelf({
  tagGroups: [
    { id: "product", label: "Ping products", tags: [{ id: "pf", label: "PingFederate" }, { id: "p1", label: "PingOne" }] },
    { id: "mode", label: "Simulated or real", tags: [{ id: "simulated", label: "Simulated", hint: "offline, fake data" }, { id: "real", label: "Real" }] },
    { id: "standard", label: "Standards and protocols", tags: [{ id: "oidc", label: "OpenID Connect" }, { id: "mcp", label: "MCP" }, { id: "unused", label: "Unused tag" }] },
  ],
  demos: [
    { id: "a", name: "Demo A", catalogId: "C1", kind: "Demo", group: "C", description: "token playground", url: "http://localhost:4500", tags: ["pf", "simulated", "real", "oidc"], status: st("ready") },
    { id: "b", name: "Demo B", catalogId: "A1", kind: "Tester", group: "A", description: "mfa checks", url: "http://localhost:4501", tags: ["p1", "simulated", "oidc"], status: st("ready") },
    { id: "c", name: "Demo C", catalogId: "A2", kind: "Tool", group: "A", description: "plain page", url: "http://localhost:4502", tags: ["pf", "simulated", "mcp"], status: st("ready") },
    { id: "d", name: "Demo D", catalogId: "A4", kind: "Demo", group: "A", description: "real only", url: "http://localhost:4503", tags: ["p1", "real", "mcp"], status: st("ready") },
  ],
});
const names = () => screen.queryAllByRole("heading", { level: 3 }).map((h) => h.textContent).sort();
// Ping products is a select in the sidebar; every other tag group is a group of checkboxes in the Tags menu.
const product = () => screen.getByLabelText("Ping product");
const pickProduct = (label) => {
  const opt = within(product()).getByRole("option", { name: label });
  fireEvent.change(product(), { target: { value: opt.value } });
};
const productOption = (label) => within(product()).getByRole("option", { name: label });
const openTags = () => menu("tags");
const chip = (label) => openTags().getByRole("checkbox", { name: new RegExp(`^${label}`) });
const count = (label) => chip(label).closest("label").querySelector(".side__n").textContent;

describe("tags", () => {

  it("shows the product select and each other tag group with a count on every checkbox", async () => {
    mockFetch(tagShelf());
    render(<App />);
    await screen.findByText("Demo A");
    expect(within(product()).getAllByRole("option").map((o) => o.textContent)).toEqual(["All products", "PingFederate", "PingOne"]);
    const tags = openTags();
    for (const g of ["Simulated or real", "Standards and protocols"]) expect(tags.getByRole("group", { name: g })).toBeInTheDocument();
    expect(tags.queryByRole("group", { name: "Ping products" })).toBeNull(); // products are the select above, not a second control
    expect(count("Simulated")).toBe("3");
    expect(count("Real")).toBe("2");
    expect(count("MCP")).toBe("2");
    expect(screen.getByText("5 of 5 shown")).toBeInTheDocument(); // 4 registered + 1 planned
  });

  it("one product filters the rows, and an untagged planned idea drops out", async () => {
    mockFetch(tagShelf());
    render(<App />);
    await screen.findByText("Demo A");
    pickProduct("PingFederate");
    expect(names()).toEqual(["Demo A", "Demo C"]);
    expect(product()).toHaveValue("pf");
    expect(screen.getByText("2 of 5 shown")).toBeInTheDocument();
    pickProduct("All products");
    expect(names()).toEqual(["Demo A", "Demo B", "Demo C", "Demo D", "Passwordless"]);
  });

  it("a tagged planned idea is filtered by its tags, and drops out when a mode tag is picked", async () => {
    const body = tagShelf();
    body.planned = [{ id: "A3", name: "Passwordless", kind: "Demo", group: "A", wave: 3, tags: ["p1", "mcp"], status: { state: "planned" } }];
    mockFetch(body);
    render(<App />);
    await screen.findByText("Demo A");
    expect(screen.getByRole("article", { name: "Passwordless (planned)" })).toBeInTheDocument();
    fireEvent.click(chip("MCP"));
    expect(names()).toEqual(["Demo C", "Demo D", "Passwordless"]);
    fireEvent.click(chip("Real"));
    expect(names()).toEqual(["Demo D"]);
  });

  it("OR inside a group: two standards show the union", async () => {
    mockFetch(tagShelf());
    render(<App />);
    await screen.findByText("Demo A");
    fireEvent.click(chip("OpenID Connect"));
    expect(names()).toEqual(["Demo A", "Demo B"]);
    fireEvent.click(chip("MCP"));
    expect(names()).toEqual(["Demo A", "Demo B", "Demo C", "Demo D"]);
  });

  it("OR inside the product group still holds for a shared ?tags=pf,p1 address", async () => {
    window.history.replaceState(null, "", "/?tags=pf,p1");
    mockFetch(tagShelf());
    render(<App />);
    await screen.findByText("Demo A");
    expect(names()).toEqual(["Demo A", "Demo B", "Demo C", "Demo D"]);
  });

  it("AND across groups: PingFederate and Real narrows to the demos that have both", async () => {
    mockFetch(tagShelf());
    render(<App />);
    await screen.findByText("Demo A");
    pickProduct("PingFederate"); fireEvent.click(chip("Real"));
    expect(names()).toEqual(["Demo A"]);
  });

  it("counts follow the other filters: after picking MCP, Simulated counts only the MCP demos that are simulated", async () => {
    mockFetch(tagShelf());
    render(<App />);
    await screen.findByText("Demo A");
    fireEvent.click(chip("MCP"));
    expect(count("Simulated")).toBe("1"); // Demo C
    expect(count("Real")).toBe("1"); // Demo D
    expect(chip("OpenID Connect")).not.toBeDisabled(); // same group as MCP: the tags in one group are alternatives, so it still counts all OIDC demos
    expect(count("OpenID Connect")).toBe("2");
  });

  it("a tag that would lead nowhere is disabled: PingOne and Real leave only Demo D, which is not OIDC", async () => {
    mockFetch(tagShelf());
    render(<App />);
    await screen.findByText("Demo A");
    pickProduct("PingOne"); fireEvent.click(chip("Real"));
    expect(names()).toEqual(["Demo D"]);
    expect(chip("OpenID Connect")).toBeDisabled();
    expect(chip("MCP")).not.toBeDisabled();
    expect(productOption("PingFederate")).not.toBeDisabled(); // Demo A is PingFederate and Real
  });

  it("a tag nothing carries is disabled; a picked tag can always be unpicked", async () => {
    mockFetch(tagShelf());
    render(<App />);
    await screen.findByText("Demo A");
    expect(chip("Unused tag")).toBeDisabled();
    pickProduct("PingFederate"); fireEvent.click(chip("OpenID Connect")); fireEvent.click(chip("Real"));
    expect(names()).toEqual(["Demo A"]);
    expect(productOption("PingOne")).toBeDisabled(); // would give nothing with the rest
  });

  it("a picked tag whose count fell to 0 stays checked and enabled, so it can be unpicked", async () => {
    window.history.replaceState(null, "", "/?tags=p1,oidc,real"); // PingOne + OIDC + Real: no demo has all three
    mockFetch(tagShelf());
    render(<App />);
    await screen.findByText(/Nothing matches these tags and filters/);
    expect(chip("Real")).toBeChecked();
    expect(count("Real")).toBe("0");
    expect(chip("Real")).not.toBeDisabled();
    fireEvent.click(chip("Real"));
    expect(names()).toEqual(["Demo B"]);
  });

  it("search also matches tag names and ids", async () => {
    mockFetch(tagShelf());
    render(<App />);
    await screen.findByText("Demo A");
    fireEvent.change(screen.getByLabelText("Search"), { target: { value: "openid" } });
    expect(names()).toEqual(["Demo A", "Demo B"]);
    fireEvent.change(screen.getByLabelText("Search"), { target: { value: "mcp" } });
    expect(names()).toEqual(["Demo C", "Demo D"]);
  });

  it("search finds a card by an extra catalog id it covers", async () => {
    const body = tagShelf();
    body.demos[0] = { ...body.demos[0], alsoCatalogIds: ["A44"] };
    mockFetch(body);
    render(<App />);
    await screen.findByText("Demo A");
    fireEvent.change(screen.getByLabelText("Search"), { target: { value: "a44" } });
    expect(names()).toEqual(["Demo A"]);
  });

  it("Clear tags resets the tags and is only offered when something is picked", async () => {
    mockFetch(tagShelf());
    render(<App />);
    await screen.findByText("Demo A");
    expect(openTags().queryByRole("button", { name: "Clear tags" })).toBeNull();
    fireEvent.click(chip("Real"));
    fireEvent.click(openTags().getByRole("button", { name: "Clear tags" }));
    expect(names()).toEqual(["Demo A", "Demo B", "Demo C", "Demo D", "Passwordless"]);
    expect(openTags().queryByRole("button", { name: "Clear tags" })).toBeNull();
  });

  it("the Tags menu says how many tags are on, and picked tags keep filtering after it closes", async () => {
    mockFetch(tagShelf());
    render(<App />);
    await screen.findByText("Demo A");
    const summary = () => screen.getByTestId("tags").querySelector("summary");
    expect(summary()).toHaveAttribute("aria-label", "Filter by tag");
    expect(summary()).toHaveTextContent("Any tag");
    fireEvent.click(chip("Real"));
    expect(names()).toEqual(["Demo A", "Demo D"]);
    const tags = screen.getByTestId("tags");
    fireEvent.keyDown(tags, { key: "Escape" });
    expect(tags.open).toBe(false);
    expect(names()).toEqual(["Demo A", "Demo D"]);
    expect(summary()).toHaveAttribute("aria-label", "Filter by tag (1 on)");
    expect(summary()).toHaveTextContent("1 on");
  });

  it("keeps the filter in the address so a filtered view can be shared", async () => {
    mockFetch(tagShelf());
    render(<App />);
    await screen.findByText("Demo A");
    pickProduct("PingFederate"); fireEvent.click(chip("Real"));
    fireEvent.change(screen.getByLabelText("Search"), { target: { value: "token" } });
    const p = new URLSearchParams(window.location.search);
    expect(p.get("tags")).toBe("pf,real");
    expect(p.get("q")).toBe("token");
    fireEvent.click(openTags().getByRole("button", { name: "Clear tags" }));
    fireEvent.change(screen.getByLabelText("Search"), { target: { value: "" } });
    expect(window.location.search).toBe(""); // the defaults need no param
  });

  it("the sidebar status buttons filter the rows, one pressed at a time; the page opens on All demos and the address stays clean", async () => {
    window.history.replaceState(null, "", "/");
    mockFetch(shelf());
    render(<App />);
    await screen.findByText("Demo A");
    const seen = () => ["Demo A", "Demo B", "Demo C", "Passwordless"].filter((n) => screen.queryByRole("heading", { name: n }));
    expect(showBtn("All demos")).toHaveAttribute("aria-pressed", "true");
    expect(seen()).toEqual(["Demo A", "Demo B", "Demo C", "Passwordless"]);

    fireEvent.click(showBtn("Ready to open"));
    expect(seen()).toEqual(["Demo A", "Demo C"]);
    expect(showBtn("Ready to open")).toHaveAttribute("aria-pressed", "true");
    expect(showBtn("All demos")).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByRole("heading", { level: 2, name: "Ready to open" })).toBeInTheDocument(); // the list says what it shows

    fireEvent.click(showBtn("Stopped"));
    expect(seen()).toEqual(["Demo B"]);
    expect(showBtn("Ready to open")).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(showBtn("Not deployed"));
    expect(seen()).toEqual(["Passwordless"]);

    fireEvent.click(showBtn("All demos"));
    expect(seen()).toEqual(["Demo A", "Demo B", "Demo C", "Passwordless"]);
    expect(showBtn("All demos")).toHaveAttribute("aria-pressed", "true");
    expect(screen.queryByLabelText("Status")).toBeNull();
    expect(window.location.search).toBe("");
  });

  it("a status button combines with search, and one with nothing behind it is disabled", async () => {
    mockFetch(shelf({ planned: [] }));
    render(<App />);
    await screen.findByText("Demo A");
    expect(showBtn("Not deployed")).toHaveTextContent("0");
    expect(showBtn("Not deployed")).toBeDisabled();
    fireEvent.click(showBtn("Ready to open"));
    fireEvent.change(screen.getByLabelText("Search"), { target: { value: "mfa" } }); // Demo B matches, but it is Stopped
    expect(screen.queryByText("Demo B")).toBeNull();
    expect(screen.getByText(/^No demos match these filters\./)).toBeInTheDocument();
  });

  it("shows a spinner until the first answer, then the sidebar summary replaces it", async () => {
    let release;
    const gate = new Promise((r) => { release = r; });
    vi.stubGlobal("fetch", vi.fn(async (url) => {
      if (String(url) === "/api/info") return { ok: true, json: async () => INFO };
      await gate; // /api/shelf is slow: 88 demos to check
      return { ok: true, json: async () => shelf() };
    }));
    render(<App />);
    const loading = await screen.findByText("Loading demos…");
    expect(loading.closest('[role="status"]')).not.toBeNull();
    expect(loading.querySelector(".spin")).toHaveAttribute("aria-hidden", "true"); // the ring is decoration; the words say it
    expect(screen.queryByRole("navigation", { name: "Summary by status" })).toBeNull(); // no zero counts while nothing is known
    await act(async () => { release(); });
    await screen.findByText("Demo A");
    expect(screen.queryByText("Loading demos…")).toBeNull();
    expect(showBtn("All demos")).toHaveTextContent("4");
  });

  it("an unreachable shelf shows the error, not a spinner that never ends", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: false, status: 503, json: async () => ({}) })));
    render(<App />);
    expect(await screen.findByText(/Cannot reach the shelf server/)).toBeInTheDocument();
    expect(screen.queryByText("Loading demos…")).toBeNull();
  });

  it("a manual Refresh status shows Refreshing… and keeps the sidebar counts until it answers", async () => {
    mockFetch(shelf());
    render(<App />);
    await screen.findByText("Demo A");
    let release;
    const gate = new Promise((r) => { release = r; });
    vi.stubGlobal("fetch", vi.fn(async (url) => {
      if (String(url) === "/api/shelf/refresh") await gate; // the forced re-check of every demo
      return { ok: true, json: async () => shelf() };
    }));
    fireEvent.click(menu("group-actions").getByRole("button", { name: /^Refresh status/ }));
    expect(await screen.findByText(/Refreshing…/)).toBeInTheDocument();
    expect(screen.getByRole("navigation", { name: "Summary by status" })).toHaveAttribute("aria-busy", "true");
    expect(showBtn("Ready to open")).toHaveTextContent("2"); // the old counts stay up
    await act(async () => { release(); });
    await waitFor(() => expect(screen.queryByText(/Refreshing…/)).toBeNull());
    expect(screen.getByRole("navigation", { name: "Summary by status" })).not.toHaveAttribute("aria-busy");
  });

  it("an old ?status= link still loads with every card shown (the param is ignored)", async () => {
    window.history.replaceState(null, "", "/?status=new");
    mockFetch(shelf());
    render(<App />);
    await screen.findByText("Demo A");
    expect(screen.getByText("Passwordless")).toBeInTheDocument();
    expect(screen.queryByLabelText("Status")).toBeNull();
  });

  it("starts from the address: ?tags=real&q=real picks the tag and the search, and unknown tags are ignored", async () => {
    window.history.replaceState(null, "", "/?tags=real,bogus&q=only");
    mockFetch(tagShelf());
    render(<App />);
    await screen.findByText("Demo D");
    expect(names()).toEqual(["Demo D"]);
    expect(chip("Real")).toBeChecked();
    expect(screen.getByLabelText("Search")).toHaveValue("only");
    await waitFor(() => expect(new URLSearchParams(window.location.search).get("tags")).toBe("real")); // bogus dropped
  });

  it("Details lists every tag under its group", async () => {
    mockFetch(tagShelf());
    render(<App />);
    await screen.findByText("Demo A");
    openDetails("Demo B");
    const dlg = screen.getByRole("dialog", { name: "Demo B details" });
    expect(within(dlg).getByText("Ping products").nextSibling).toHaveTextContent("PingOne");
    expect(within(dlg).getByText("Standards and protocols").nextSibling).toHaveTextContent("OpenID Connect");
  });
  it("a server with no tag groups (older server) shows no tag panel and still works", async () => {
    mockFetch(shelf());
    render(<App />);
    await screen.findByText("Demo A");
    expect(screen.queryByRole("region", { name: "Filter by tag" })).toBeNull();
    expect(screen.queryByTestId("tags")).toBeNull();
    expect(screen.queryByLabelText("Ping product")).toBeNull();
    expect(screen.getByText("Demo B")).toBeInTheDocument();
  });
});

describe("Added in the last 48 h (sidebar)", () => {
  const withNew = () => shelf({ newWindowHours: 48, demos: shelf().demos.map((d) => ({ ...d, addedAt: d.id === "c" ? "2026-10-01" : "2026-11-09T07:06:25-06:00", isNew: d.id !== "c" })) });
  const newBtn = () => screen.getByTestId("whats-new");
  const newCount = () => newBtn().querySelector(".side__n").textContent;
  it("pressing Added after Stopped shows every new demo, running or not: only one Show choice filters", async () => {
    mockFetch(withNew());
    render(<App />);
    await screen.findByText("Demo A");
    fireEvent.click(showBtn("Stopped"));
    expect(screen.queryByText("Demo A")).toBeNull(); // Demo A is up
    fireEvent.click(newBtn());
    expect(showBtn("Stopped")).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByText("Demo A")).toBeInTheDocument();
    expect(screen.getByText("Demo B")).toBeInTheDocument();
  });
  it("shows the count of new demos; pressing it filters to them and pressing again shows all", async () => {
    mockFetch(withNew());
    render(<App />);
    await screen.findByText("Demo A");
    expect(newBtn()).toHaveTextContent("Added in 48 h");
    expect(newCount()).toBe("2");
    expect(newBtn()).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(newBtn());
    expect(newBtn()).toHaveAttribute("aria-pressed", "true");
    expect(showBtn("All demos")).toHaveAttribute("aria-pressed", "false"); // one pressed at a time
    expect(screen.getByRole("heading", { level: 2, name: "Added in the last 48 h" })).toBeInTheDocument();
    expect(screen.getByText("Demo A")).toBeInTheDocument();
    expect(screen.getByText("Demo B")).toBeInTheDocument();
    expect(screen.queryByText("Demo C")).toBeNull();
    expect(screen.queryByText("Passwordless")).toBeNull();
    fireEvent.click(newBtn());
    expect(screen.getByText("Demo C")).toBeInTheDocument();
    expect(screen.getByText("Passwordless")).toBeInTheDocument();
  });
  it("puts a New badge on the new cards only, and in their Details", async () => {
    mockFetch(withNew());
    render(<App />);
    await screen.findByText("Demo A");
    expect(cardOf("Demo A").getByText("New")).toBeInTheDocument();
    expect(cardOf("Demo B").getByText("New")).toBeInTheDocument();
    expect(cardOf("Demo C").queryByText("New")).toBeNull();
    openDetails("Demo A");
    const drawer = within(screen.getByRole("dialog", { name: "Demo A details" }));
    expect(drawer.getByText("New")).toBeInTheDocument();
    expect(drawer.getByText("2026-11-09T07:06:25-06:00")).toBeInTheDocument();
  });
  it("the count follows the other filters, like a tag", async () => {
    mockFetch(withNew());
    render(<App />);
    await screen.findByText("Demo A");
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "mfa" } });
    expect(newCount()).toBe("1");
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "plain" } });
    expect(newBtn()).toBeDisabled();
  });
  it("is hidden when nothing is new", async () => {
    mockFetch(shelf({ newWindowHours: 48 }));
    render(<App />);
    await screen.findByText("Demo A");
    expect(screen.queryByTestId("whats-new")).toBeNull();
    expect(screen.queryByText("New", { selector: ".box__new" })).toBeNull();
  });
  it("stays pressable with an empty-state line when the new demos roll out of the window while it is on", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const f = mockFetch(withNew());
    render(<App />);
    await screen.findByText("Demo A");
    fireEvent.click(newBtn());
    f.mockImplementation(async (url) => (String(url) === "/api/info" ? { ok: true, json: async () => INFO } : { ok: true, json: async () => shelf({ newWindowHours: 48 }) }));
    await act(async () => { vi.advanceTimersByTime(30000); });
    await screen.findByText(/Nothing was added in the last 48 hours/);
    expect(newCount()).toBe("0");
    expect(newBtn()).not.toBeDisabled();
    fireEvent.click(newBtn());
    expect(screen.getByText("Demo C")).toBeInTheDocument();
    expect(screen.queryByTestId("whats-new")).toBeNull();
  });
});

describe("Shelf update line and What's new drawer", () => {
  const hrs = (h) => new Date(Date.now() - h * 3600000).toISOString();
  // /api/new-apps, /api/notice and /api/releases answer as given; everything else is the plain shelf.
  const withUpdates = ({ apps = [], notice = null, version = null } = {}) => {
    const base = mockFetch(shelf());
    const f = vi.fn(async (url, init) => {
      if (String(url) === "/api/new-apps") return { ok: true, json: async () => ({ windowHours: 48, since: hrs(48), apps }) };
      if (String(url) === "/api/notice") return { ok: true, json: async () => ({ notice, updateCommand: "curl -fsSL https://example.invalid/install.sh | bash" }) };
      if (String(url) === "/api/releases") return { ok: true, json: async () => (version ? { version, notes: `## ${version} (2026-11-12)\n\n- A change in ${version}`, updateCommand: "curl" } : null) };
      return base(url, init);
    });
    vi.stubGlobal("fetch", f);
    return f;
  };
  const line = () => screen.queryByRole("region", { name: "Shelf update" });
  const A = { id: "a-lab", dir: "a-LAB", name: "Alpha Lab", description: "", addedAt: hrs(5.5), onThisMachine: true };
  const B = { id: "b-lab", dir: "b-LAB", name: "Beta Lab", description: "", addedAt: hrs(30), onThisMachine: false };
  // Mount, wait for the shelf and the one-shot update fetches, so a missing line is really missing.
  const mount = async () => { const r = render(<App />); await screen.findByText("Demo A"); await act(async () => {}); return r; };
  // jsdom under Node 26 here has no window.localStorage; give the page a fresh in-memory one per test.
  let store;
  beforeEach(() => {
    store = new Map();
    vi.stubGlobal("localStorage", { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k), clear: () => store.clear() });
  });

  it("one line counts the new labs; nothing opens by itself; What's new lists them with their age and place, the notice under them", async () => {
    withUpdates({ apps: [A, B], notice: "Re-run the installer for **new labs**." });
    await mount();
    await waitFor(() => expect(line()).toHaveTextContent("Shelf update ready. 2 new labs in the last 48 hours."));
    expect(screen.queryByRole("dialog")).toBeNull(); // nothing auto-expands above the list
    expect(screen.queryByRole("list", { name: "New labs in the last 48 hours" })).toBeNull();
    fireEvent.click(within(line()).getByRole("button", { name: "What's new" }));
    const drawer = within(screen.getByRole("dialog", { name: "What's new" }));
    const items = within(drawer.getByRole("list", { name: "New labs in the last 48 hours" })).getAllByRole("listitem");
    expect(items[0]).toHaveTextContent("Alpha Lab added 5 hours ago · on your shelf");
    expect(items[1]).toHaveTextContent("Beta Lab added 30 hours ago · run the update command to get it");
    expect(drawer.getByText("new labs").tagName).toBe("STRONG");
    expect(drawer.getByText("curl -fsSL https://example.invalid/install.sh | bash")).toBeInTheDocument();
  });

  it("Copy update command on the line copies the server's command and says so", async () => {
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    withUpdates({ apps: [A] });
    await mount();
    fireEvent.click(within(await screen.findByRole("region", { name: "Shelf update" })).getByRole("button", { name: "Copy update command" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith("curl -fsSL https://example.invalid/install.sh | bash"));
    expect(liveRegion()).toHaveTextContent("Update command copied");
  });

  it("the release notes are in the What's new drawer; the version link opens it too; Close returns focus", async () => {
    withUpdates({ apps: [A], version: "2.13" });
    await mount();
    const whatsNew = within(await screen.findByRole("region", { name: "Shelf update" })).getByRole("button", { name: "What's new" });
    whatsNew.focus();
    fireEvent.click(whatsNew);
    const drawer = screen.getByRole("dialog", { name: "What's new" });
    expect(within(drawer).getByRole("heading", { name: "What's new · v2.13" })).toBeInTheDocument();
    expect(within(drawer).getByRole("heading", { name: "Release notes" })).toBeInTheDocument();
    expect(drawer).toHaveTextContent("A change in 2.13");
    fireEvent.click(within(drawer).getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(whatsNew).toHaveFocus();
    fireEvent.click(screen.getByRole("button", { name: "Release notes, v2.13" }));
    expect(screen.getByRole("dialog", { name: "What's new" })).toHaveTextContent("A change in 2.13");
    fireEvent.keyDown(screen.getByRole("dialog", { name: "What's new" }), { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("no Release notes section when the server has no notes", async () => {
    withUpdates({ apps: [A] });
    await mount();
    fireEvent.click(within(await screen.findByRole("region", { name: "Shelf update" })).getByRole("button", { name: "What's new" }));
    const drawer = within(screen.getByRole("dialog", { name: "What's new" }));
    expect(drawer.getByRole("list", { name: "New labs in the last 48 hours" })).toBeInTheDocument();
    expect(drawer.queryByRole("heading", { name: "Release notes" })).toBeNull();
    expect(screen.queryByRole("button", { name: /^Release notes, v/ })).toBeNull();
  });

  it("a new release alone shows the line with its version", async () => {
    withUpdates({ version: "2.13" });
    await mount();
    await waitFor(() => expect(line()).toHaveTextContent("Shelf update ready. Shelf v2.13 is out."));
  });

  it("dismissing the line keeps it away across a reload for the same labs and version, and the notes stay reachable", async () => {
    withUpdates({ apps: [A], version: "2.13" });
    const first = await mount();
    fireEvent.click(within(await screen.findByRole("region", { name: "Shelf update" })).getByRole("button", { name: "Dismiss the update line" }));
    expect(line()).toBeNull();
    expect(store.get("shelf-updates-dismissed")).toBe(JSON.stringify({ apps: ["a-lab"], notice: null }));
    expect(store.get("shelf-notes-hidden")).toBe("2.13");
    first.unmount();
    // A fresh mount (page reload / app restart): the line must not come back for the same set.
    withUpdates({ apps: [A], version: "2.13" });
    await mount();
    expect(line()).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Release notes, v2.13" })); // still one click away
    expect(screen.getByRole("dialog", { name: "What's new" })).toHaveTextContent("A change in 2.13");
  });

  it("comes back when a new version arrives after the user dismissed the old one", async () => {
    withUpdates({ apps: [A], version: "2.13" });
    const first = await mount();
    fireEvent.click(within(await screen.findByRole("region", { name: "Shelf update" })).getByRole("button", { name: "Dismiss the update line" }));
    first.unmount();
    withUpdates({ apps: [A], version: "2.14" });
    await mount();
    await waitFor(() => expect(line()).toHaveTextContent("Shelf v2.14 is out."));
  });

  it("comes back when a new lab is added after the user dismissed the old set", async () => {
    withUpdates({ apps: [A] });
    const first = await mount();
    fireEvent.click(within(await screen.findByRole("region", { name: "Shelf update" })).getByRole("button", { name: "Dismiss the update line" }));
    expect(line()).toBeNull();
    first.unmount();

    withUpdates({ apps: [A] });
    const second = await mount();
    expect(line()).toBeNull();
    second.unmount();

    withUpdates({ apps: [B, A] });
    await mount();
    await waitFor(() => expect(line()).toHaveTextContent("2 new labs in the last 48 hours."));
  });

  it("shows the notice alone when no lab is new, and no line when neither part has content", async () => {
    withUpdates({ notice: "Just a notice." });
    const { unmount } = await mount();
    await waitFor(() => expect(line()).toHaveTextContent("There is news about the demos."));
    fireEvent.click(within(line()).getByRole("button", { name: "What's new" }));
    const drawer = within(screen.getByRole("dialog", { name: "What's new" }));
    expect(drawer.getByText("Just a notice.")).toBeInTheDocument();
    expect(drawer.queryByRole("list", { name: "New labs in the last 48 hours" })).toBeNull();
    unmount();
    withUpdates();
    await mount();
    expect(line()).toBeNull();
  });

  it("Presentation view hides the line", async () => {
    withUpdates({ apps: [A] });
    await mount();
    await screen.findByRole("region", { name: "Shelf update" });
    presentOn();
    expect(line()).toBeNull();
  });
});

describe("task switch (concept 3): presets over the same controls", () => {
  // jsdom here has no window.localStorage (see the updates tests); a fresh in-memory one per test.
  beforeEach(() => {
    const store = new Map();
    vi.stubGlobal("localStorage", { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k), clear: () => store.clear() });
  });
  const useCaseShelf = (over = {}) => shelf({
    tagGroups: [{ id: "usecase", label: "Use cases", tags: [{ id: "agents", label: "AI agent security" }, { id: "mfa", label: "Sign-in and MFA" }, { id: "tools", label: "Tools" }] }],
    demos: shelf().demos.map((d) => ({ ...d, tags: { a: ["agents"], b: ["mfa"], c: ["tools"] }[d.id] })),
    ...over,
  });
  const taskBtn = (name) => within(screen.getByRole("group", { name: "Choose your task" })).getByRole("button", { name: new RegExp(`^${name}`) });
  const collections = () => within(screen.getByRole("navigation", { name: "Collections" }));
  const shownNames = () => screen.queryAllByRole("heading", { level: 3 }).map((h) => h.textContent).sort();

  it("offers three tasks, one pressed at a time, with Develop & test the default and the #139 shelf unchanged", async () => {
    mockFetch(useCaseShelf());
    render(<App />);
    await screen.findByText("Demo A");
    expect(taskBtn("Develop & test")).toHaveAttribute("aria-pressed", "true");
    expect(taskBtn("Present a demo")).toHaveAttribute("aria-pressed", "false");
    expect(taskBtn("Explore all demos")).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByTestId("group-actions")).toBeInTheDocument();
    expect(screen.getByRole("navigation", { name: "Summary by status" })).toBeInTheDocument();
    expect(shownNames()).toEqual(["Demo A", "Demo B", "Demo C", "Passwordless"]);
  });

  it("Present a demo turns Presentation view on, shows running demos only, and swaps the sidebar for Collections", async () => {
    mockFetch(useCaseShelf());
    render(<App />);
    await screen.findByText("Demo A");
    fireEvent.click(taskBtn("Present a demo"));
    expect(document.documentElement.dataset.present).toBe("1");
    expect(menu("settings").getByRole("checkbox", { name: /Presentation view/ })).toBeChecked();
    expect(shownNames()).toEqual(["Demo A", "Demo C"]); // B is down, Passwordless is planned
    expect(screen.queryByTestId("group-actions")).toBeNull();
    expect(screen.queryByTestId("where")).toBeNull();
    expect(screen.queryByRole("navigation", { name: "Summary by status" })).toBeNull();
    expect(screen.getByTestId("present-note")).toHaveTextContent("Only running demos are shown");
    expect(collections().getByRole("button", { name: /^All ready demos/ })).toHaveAttribute("aria-pressed", "true");
    expect(collections().getByRole("button", { name: /^All ready demos/ })).toHaveTextContent("2");
    expect(window.localStorage.getItem("shelf-task")).toBe("present");
  });

  it("a collection filters by that use case alone; one with no running demo is disabled", async () => {
    mockFetch(useCaseShelf());
    render(<App />);
    await screen.findByText("Demo A");
    fireEvent.click(taskBtn("Present a demo"));
    expect(collections().getByRole("button", { name: /^Sign-in and MFA/ })).toBeDisabled(); // only Demo B, which is down
    fireEvent.click(collections().getByRole("button", { name: /^AI agent security/ }));
    expect(shownNames()).toEqual(["Demo A"]);
    fireEvent.click(collections().getByRole("button", { name: /^Tools/ }));
    expect(shownNames()).toEqual(["Demo C"]);
    expect(collections().getByRole("button", { name: /^AI agent security/ })).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(collections().getByRole("button", { name: /^All ready demos/ }));
    expect(shownNames()).toEqual(["Demo A", "Demo C"]);
  });

  it("Reset filters in Present goes back to the running demos, not to everything", async () => {
    mockFetch(useCaseShelf());
    render(<App />);
    await screen.findByText("Demo A");
    fireEvent.click(taskBtn("Present a demo"));
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "Demo A" } });
    fireEvent.click(screen.getByRole("button", { name: "Reset filters" }));
    expect(shownNames()).toEqual(["Demo A", "Demo C"]);
    expect(screen.queryByRole("button", { name: "Reset filters" })).toBeNull();
  });

  it("Explore all demos clears the filters, shows everything, and hides the bulk tools but keeps row Actions", async () => {
    mockFetch(useCaseShelf({ starterSets: [{ id: "s", label: "Set S", description: "", demos: ["a"] }] }));
    render(<App />);
    await screen.findByText("Demo A");
    expect(screen.getByRole("button", { name: "Start the Set S set" })).toBeInTheDocument();
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "Demo A" } });
    fireEvent.click(taskBtn("Explore all demos"));
    expect(screen.getByRole("searchbox")).toHaveValue("");
    expect(shownNames()).toEqual(["Demo A", "Demo B", "Demo C", "Passwordless"]);
    expect(screen.queryByTestId("group-actions")).toBeNull();
    expect(screen.queryByRole("button", { name: "Start the Set S set" })).toBeNull();
    expect(document.documentElement.dataset.present).toBeUndefined();
    expect(rowEl("Demo A").querySelector("details.menu")).not.toBeNull();
    fireEvent.click(taskBtn("Develop & test"));
    expect(screen.getByTestId("group-actions")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Start the Set S set" })).toBeInTheDocument();
  });

  it("the Presentation view checkbox and the task stay in step", async () => {
    mockFetch(useCaseShelf());
    render(<App />);
    await screen.findByText("Demo A");
    presentOn();
    expect(taskBtn("Present a demo")).toHaveAttribute("aria-pressed", "true");
    presentOn();
    expect(taskBtn("Develop & test")).toHaveAttribute("aria-pressed", "true");
    expect(shownNames()).toEqual(["Demo A", "Demo B", "Demo C", "Passwordless"]);
  });

  it("remembers the task across a reload, and an unknown stored value falls back to Develop & test", async () => {
    window.localStorage.setItem("shelf-task", "present");
    mockFetch(useCaseShelf());
    const { unmount } = render(<App />);
    await screen.findByText("Demo A");
    expect(taskBtn("Present a demo")).toHaveAttribute("aria-pressed", "true");
    expect(shownNames()).toEqual(["Demo A", "Demo C"]);
    unmount();
    window.localStorage.setItem("shelf-task", "nonsense");
    render(<App />);
    await screen.findByText("Demo A");
    expect(taskBtn("Develop & test")).toHaveAttribute("aria-pressed", "true");
  });

  it("on load the address wins over a remembered Explore: ?q= is kept", async () => {
    window.localStorage.setItem("shelf-task", "explore");
    window.history.replaceState(null, "", "/?q=Demo%20C");
    mockFetch(useCaseShelf());
    render(<App />);
    await screen.findByText("Demo C");
    expect(taskBtn("Explore all demos")).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("searchbox")).toHaveValue("Demo C");
    expect(shownNames()).toEqual(["Demo C"]);
  });

  // The chat answers by citing one demo; the rest of the API is the shelf body.
  const chatFetch = (body, citeId, extra = {}) => vi.stubGlobal("fetch", vi.fn(async (url) => {
    if (String(url) === "/api/info") return { ok: true, json: async () => INFO };
    if (String(url) === "/api/chat/config") return { ok: true, json: async () => ({ configured: true, model: "m" }) };
    if (String(url) === "/api/chat") return { ok: true, json: async () => ({ answer: "Try this one.", demoIds: [citeId], startProposal: null, sources: [{ id: citeId, documentation: "none", documents: [] }], ...extra }) };
    return { ok: true, json: async () => body };
  }));
  const askAndShow = async () => {
    fireEvent.click(screen.getByTestId("open-chat"));
    fireEvent.click(await screen.findByRole("button", { name: "Find a short token-exchange demo" }));
    fireEvent.click(await screen.findByRole("button", { name: "Show in list" }));
  };

  it("Show in list from Present: a stopped demo is shown in Explore all demos, a running one stays in Present", async () => {
    chatFetch(useCaseShelf(), "b");
    render(<App />);
    await screen.findByText("Demo A");
    fireEvent.click(taskBtn("Present a demo"));
    await askAndShow();
    expect(taskBtn("Explore all demos")).toHaveAttribute("aria-pressed", "true");
    expect(shownNames()).toEqual(["Demo B"]);
  });

  it("Show in list from Present keeps a running demo in Present, running only", async () => {
    chatFetch(useCaseShelf(), "a");
    render(<App />);
    await screen.findByText("Demo A");
    fireEvent.click(taskBtn("Present a demo"));
    await askAndShow();
    expect(taskBtn("Present a demo")).toHaveAttribute("aria-pressed", "true");
    expect(shownNames()).toEqual(["Demo A"]);
    expect(screen.queryByRole("button", { name: "Reset filters" })).not.toBeNull(); // the search is the only change
  });

  it("the chat offers no Start while presenting, and says where to start it", async () => {
    chatFetch(useCaseShelf({ startEnabled: true, agent: "up" }), "b", { startProposal: "b" });
    render(<App />);
    await screen.findByText("Demo A");
    fireEvent.click(taskBtn("Present a demo"));
    fireEvent.click(screen.getByTestId("open-chat"));
    fireEvent.click(await screen.findByRole("button", { name: "Find a short token-exchange demo" }));
    expect(await screen.findByText(/Present a demo does not start demos/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Start (demo )?Demo B/ })).toBeNull();
  });

  it("an address tag from another group is named in Present and can be cleared; several collections show as pressed", async () => {
    window.localStorage.setItem("shelf-task", "present");
    window.history.replaceState(null, "", "/?tags=agents,tools,real");
    const body = useCaseShelf();
    body.tagGroups.push({ id: "mode", label: "Simulated or real", tags: [{ id: "real", label: "Real" }] });
    body.demos = body.demos.map((d) => ({ ...d, tags: [...(d.tags || []), ...(d.id === "a" ? ["real"] : [])] }));
    mockFetch(body);
    render(<App />);
    await screen.findByText("Demo A");
    expect(collections().getByRole("button", { name: /^AI agent security/ })).toHaveAttribute("aria-pressed", "true");
    expect(collections().getByRole("button", { name: /^Tools/ })).toHaveAttribute("aria-pressed", "true");
    expect(shownNames()).toEqual(["Demo A"]); // Real narrows it
    expect(screen.getByTestId("present-also")).toHaveTextContent("Also filtered by Real.");
    fireEvent.click(within(screen.getByTestId("present-also")).getByRole("button", { name: "Clear" }));
    expect(screen.queryByTestId("present-also")).toBeNull();
    expect(shownNames()).toEqual(["Demo A", "Demo C"]);
  });

  it("a running row in Present has no Start or Stop in its Actions", async () => {
    mockFetch(useCaseShelf({ startEnabled: true, agent: "up" }));
    render(<App />);
    await screen.findByText("Demo A");
    expect(actionsOf("Demo A").queryByRole("button", { name: /^Stop this demo/ })).not.toBeNull();
    fireEvent.click(taskBtn("Present a demo"));
    expect(actionsOf("Demo A").queryByRole("button", { name: /^Stop this demo/ })).toBeNull();
    expect(actionsOf("Demo A").queryByRole("button", { name: /^Update code/ })).toBeNull();
  });

  it("an empty collection in Present says no running demo matches, not the tag explanation", async () => {
    mockFetch(useCaseShelf());
    render(<App />);
    await screen.findByText("Demo A");
    fireEvent.click(taskBtn("Present a demo"));
    fireEvent.click(collections().getByRole("button", { name: /^AI agent security/ }));
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "zzz" } });
    expect(screen.getByText(/No running demo matches. Choose Develop & test/)).toBeInTheDocument();
    expect(screen.queryByText(/Planned ideas carry no Simulated/)).toBeNull();
  });

  it("with no Use cases group Present shows All ready demos alone; with nothing running it says where to go", async () => {
    mockFetch(shelf({ demos: shelf().demos.map((d) => ({ ...d, status: st("down") })) }));
    render(<App />);
    await screen.findByText("Demo A");
    fireEvent.click(taskBtn("Present a demo"));
    expect(collections().getAllByRole("button").map((b) => b.textContent)).toEqual(["All ready demos0"]);
    expect(screen.getByText(/No demo is running. Choose Develop & test to start one/)).toBeInTheDocument();
  });
});

describe("Find a demo says it is an AI agent", () => {
  it("shows the sparkles mark, and its accessible name and tip call it an AI agent", async () => {
    mockFetch(shelf());
    render(<App />);
    await screen.findByText("Demo A");
    const btn = screen.getByTestId("open-chat");
    expect(btn).toHaveAccessibleName("Find a demo (AI agent)");
    expect(btn.querySelector(".btn__ai")).toHaveTextContent("✨");
    expect(btn.querySelector(".btn__ai")).toHaveAttribute("aria-hidden", "true");
    expect(btn).toHaveAttribute("title", expect.stringMatching(/AI agent/));
  });
});

describe("a demo picked in the chat shows in the list", () => {
  const chat = (body, citeId) => vi.stubGlobal("fetch", vi.fn(async (url) => {
    if (String(url) === "/api/info") return { ok: true, json: async () => INFO };
    if (String(url) === "/api/chat/config") return { ok: true, json: async () => ({ configured: true, model: "m" }) };
    if (String(url) === "/api/chat") return { ok: true, json: async () => ({ answer: "Try [Demo C].", demoIds: [citeId], startProposal: null, sources: [{ id: citeId, documentation: "none", documents: [] }] }) };
    return { ok: true, json: async () => body };
  }));
  it("filters the list to it, marks its row and announces it", async () => {
    chat(shelf(), "c");
    render(<App />);
    await screen.findByText("Demo A");
    fireEvent.click(screen.getByTestId("open-chat"));
    fireEvent.click(await screen.findByRole("button", { name: "Find a short token-exchange demo" }));
    const picks = await screen.findAllByRole("button", { name: "Demo C" });
    fireEvent.click(picks[0]); // its name in the answer
    expect(screen.queryAllByRole("heading", { level: 3 }).map((h) => h.textContent)).toEqual(["Demo C"]);
    expect(rowEl("Demo C")).toHaveAttribute("data-shown", "true");
    expect(liveRegion()).toHaveTextContent("Demo C is shown in the list");
  });
});

describe("a reply card in Find a demo has the row's controls", () => {
  const launcherShelf = () => { const b = shelf({ startEnabled: true, agent: "up" }); b.demos[1].canStart = true; b.demos[1].composeFile = "/x/b.yml"; return b; };
  const chatWith = (body, citeId) => { const f = vi.fn(async (url, init = {}) => {
    if (String(url) === "/api/info") return { ok: true, json: async () => INFO };
    if (String(url) === "/api/chat/config") return { ok: true, json: async () => ({ configured: true, model: "m" }) };
    if (String(url) === "/api/chat") return { ok: true, json: async () => ({ answer: "Here you go.", demoIds: [citeId], startProposal: null, sources: [{ id: citeId, documentation: "none", documents: [] }] }) };
    if (init.method === "POST") return { ok: true, json: async () => ({ ok: true }) };
    return { ok: true, json: async () => body };
  }); vi.stubGlobal("fetch", f); return f; };
  const ask = async () => {
    fireEvent.click(screen.getByTestId("open-chat"));
    fireEvent.click(await screen.findByRole("button", { name: "Find a short token-exchange demo" }));
    return within(await screen.findByTestId("chat-panel")).findByTestId(/^chat-actions-/);
  };
  it("a stopped demo gets Start demo and an Actions menu; Start runs the same start as the row", async () => {
    const f = chatWith(launcherShelf(), "b");
    render(<App />);
    await screen.findByText("Demo A");
    const menuEl = await ask();
    expect(menuEl.getAttribute("data-testid")).toMatch(/^chat-actions-\d+-b$/);
    const panel = within(screen.getByTestId("chat-panel"));
    fireEvent.click(panel.getByRole("button", { name: /^Start demo Demo B/ }));
    await waitFor(() => expect(f.mock.calls.some(([url, init]) => init?.method === "POST" && String(url) === "/api/demos/b/start")).toBe(true));
    expect(within(menuEl).getByRole("button", { name: /^Details & troubleshooting/ })).toBeInTheDocument();
  });
  it("a running demo gets Open demo, and Actions can stop it", async () => {
    const f = chatWith(launcherShelf(), "a");
    render(<App />);
    await screen.findByText("Demo A");
    const menuEl = await ask();
    const panel = within(screen.getByTestId("chat-panel"));
    expect(panel.getByRole("link", { name: /^Open demo Demo A/ })).toHaveAttribute("href", "http://localhost:4500");
    menuEl.open = true;
    fireEvent.click(within(menuEl).getByRole("button", { name: /^Stop this demo/ }));
    await waitFor(() => expect(f.mock.calls.some(([url, init]) => init?.method === "POST" && String(url) === "/api/demos/a/stop")).toBe(true));
  });
  it("the card's pill follows the demo's live state after a start, not the state when the question was asked", async () => {
    const body = launcherShelf();
    const f = vi.fn(async (url, init = {}) => {
      if (String(url) === "/api/info") return { ok: true, json: async () => INFO };
      if (String(url) === "/api/chat/config") return { ok: true, json: async () => ({ configured: true, model: "m" }) };
      if (String(url) === "/api/chat") return { ok: true, json: async () => ({ answer: "Here you go.", demoIds: ["b"], startProposal: null, sources: [{ id: "b", documentation: "none", documents: [] }] }) };
      if (String(url) === "/api/demos/b/start") { body.demos[1].status = { ...body.demos[1].status, state: "ready" }; return { ok: true, json: async () => ({ ok: true }) }; }
      return { ok: true, json: async () => structuredClone(body) };
    });
    vi.stubGlobal("fetch", f);
    render(<App />);
    await screen.findByText("Demo A");
    const menuEl = await ask();
    const card = menuEl.closest(".pick");
    expect(within(card).getByText("Stopped")).toBeInTheDocument();
    fireEvent.click(within(card).getByRole("button", { name: /^Start demo Demo B/ }));
    await waitFor(() => expect(within(card).getByText("Ready to open")).toBeInTheDocument(), { timeout: 4000 });
    expect(within(card).queryByText("Stopped")).toBeNull();
    expect(card.querySelector("a.btn--primary")).toHaveTextContent(/^Open demo/);
  });
  it("a failed start from the card is announced by the row, not again by the chat card", async () => {
    const body = launcherShelf();
    const f = vi.fn(async (url, init = {}) => {
      if (String(url) === "/api/info") return { ok: true, json: async () => INFO };
      if (String(url) === "/api/chat/config") return { ok: true, json: async () => ({ configured: true, model: "m" }) };
      if (String(url) === "/api/chat") return { ok: true, json: async () => ({ answer: "Here you go.", demoIds: ["b"], startProposal: "b", sources: [{ id: "b", documentation: "none", documents: [] }] }) };
      if (init.method === "POST") return { ok: false, status: 409, json: async () => ({ error: "Port 4501 is taken." }) };
      return { ok: true, json: async () => body };
    });
    vi.stubGlobal("fetch", f);
    render(<App />);
    await screen.findByText("Demo A");
    const menuEl = await ask();
    fireEvent.click(within(menuEl.closest(".pick")).getByRole("button", { name: /^Start demo Demo B/ }));
    await waitFor(() => expect(screen.getAllByText(/Port 4501 is taken/).length).toBeGreaterThan(0));
    // The shelf's note line announces every action result; besides it, only the row's message is a live alert.
    expect(screen.getAllByRole("alert").filter((n) => !n.classList.contains("note") && /Port 4501 is taken/.test(n.textContent))).toHaveLength(1);
    expect(within(menuEl.closest(".pick")).getByTestId("chat-card-error")).toHaveTextContent(/Port 4501 is taken/);
  });
});
