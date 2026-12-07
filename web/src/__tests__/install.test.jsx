import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "../App.jsx";
import { cloneCommand } from "../install.js";

const INFO = { source: "mock", realAvailable: false, realReason: "The shelf is a launcher: it has no live mode." };
const st = (state) => ({ state, lastChecked: "2026-10-21T10:00:00Z", latencyMs: 12 });
const REPO = "https://github.com/curtismu7/x-LAB";
const card = (id, name, over = {}) => ({ id, name, catalogId: id.toUpperCase(), kind: "Demo", group: "C", wave: 0, description: `${name} text`, url: "http://localhost:4500", where: "installed", composeFile: "/x/c.yml", startCommand: "docker compose -f /x/c.yml up -d", canStart: true, install: "unknown", imagesBuilt: null, repo: null, status: st("down"), ...over });
const body = (demos, over = {}) => ({ startEnabled: true, agent: "up", installPending: false, groups: { C: "Tokens" }, demos, planned: [], ...over });
const rowEl = (name) => screen.getByRole("heading", { name }).closest("article");
const cardOf = (name) => within(rowEl(name));
const mockFetch = (b) => { const f = vi.fn(async () => ({ ok: true, json: async () => b })); vi.stubGlobal("fetch", f); return f; };
const clipboard = (writeText) => Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
// Menus are <details class="menu">: open the row's Actions menu as a person would before choosing an item in it.
const actionsOf = (name) => { const d = rowEl(name).querySelector("details.menu"); d.open = true; return within(d); };
const start = (name) => cardOf(name).getByRole("button", { name: /^(Start demo|Setup needed)/ });
const queryStart = (name) => cardOf(name).queryByRole("button", { name: /^(Start demo|Setup needed)/ });
const stop = (name) => actionsOf(name).getByRole("button", { name: /^Stop this demo/ });
const queryStop = (name) => actionsOf(name).queryByRole("button", { name: /^Stop this demo/ });
const copyInstall = (name) => actionsOf(name).queryByRole("button", { name: /^Copy install command/ });
const presentOn = () => { const s = screen.getByTestId("settings"); s.open = true; fireEvent.click(within(s).getByRole("checkbox", { name: /Presentation view/ })); };
const NOT_BUILT = "Installed, not built yet: Start builds it (can take a few minutes)";
beforeEach(() => { window.history.replaceState(null, "", "/?status=all"); }); // tests look at every card; the page itself opens on Ready
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); window.history.replaceState(null, "", "/"); });

const render1 = async (demos, name, over) => { mockFetch(body(demos, over)); render(<App />); await screen.findByRole("heading", { name }); };

describe("install states on a card", () => {
  it("running: Open demo, Stop on, no Start, no install text", async () => {
    await render1([card("r", "Run R", { install: "installed", imagesBuilt: true, status: st("ready") })], "Run R");
    expect(stop("Run R")).toBeEnabled();
    expect(cardOf("Run R").getByRole("link", { name: /^Open demo/ })).toBeInTheDocument();
    expect(queryStart("Run R")).toBeNull(); // already running: the main button opens it
    expect(cardOf("Run R").queryByText(/Installed, |Not installed|not built/)).toBeNull();
  });
  it("running wins even if the server said not installed", async () => {
    await render1([card("r", "Run R", { install: "not-installed", status: st("ready"), repo: REPO })], "Run R");
    expect(cardOf("Run R").queryByText("Not installed")).toBeNull();
    expect(cardOf("Run R").getByText("Ready to open")).toBeInTheDocument();
    expect(copyInstall("Run R")).toBeNull();
    expect(actionsOf("Run R").queryByRole("button", { name: /^Install and start/ })).toBeNull();
    expect(stop("Run R")).toBeEnabled();
  });
  it("installed and stopped: says Stopped and what to do next, Start demo enabled with no warning, no Stop", async () => {
    await render1([card("s", "Stopped S", { install: "installed", imagesBuilt: true })], "Stopped S");
    expect(cardOf("Stopped S").getByText("Stopped")).toHaveClass("pill");
    expect(cardOf("Stopped S").getByText("Start to use this demo")).toBeInTheDocument();
    expect(rowEl("Stopped S")).toHaveAttribute("data-install", "stopped");
    expect(start("Stopped S")).toHaveAccessibleName("Start demo Stopped S (Installed)");
    expect(start("Stopped S")).toBeEnabled();
    expect(start("Stopped S")).not.toHaveAttribute("title");
    expect(queryStop("Stopped S")).toBeNull();
  });
  it("installed but images not built: says so in text and in the tooltip, Start stays enabled", async () => {
    await render1([card("n", "Unbuilt N", { install: "installed", imagesBuilt: false })], "Unbuilt N");
    expect(cardOf("Unbuilt N").getByText(`${NOT_BUILT}.`)).toBeInTheDocument();
    expect(start("Unbuilt N")).toBeEnabled();
    expect(start("Unbuilt N")).toHaveAttribute("title", NOT_BUILT);
  });
  it("installed with images unknown: plain stopped, no not-built claim", async () => {
    await render1([card("u", "Maybe U", { install: "installed", imagesBuilt: null })], "Maybe U");
    expect(cardOf("Maybe U").queryByText(/not built/)).toBeNull();
    expect(start("Maybe U")).toBeEnabled();
  });
  it("not installed: a visible status, Setup needed disabled with a reason, no Stop, install options in Actions", async () => {
    await render1([card("i", "Absent I", { install: "not-installed", repo: REPO })], "Absent I");
    const c = cardOf("Absent I");
    expect(c.getByText("Not installed")).toHaveClass("pill");
    expect(c.getByText("Setup is needed first")).toBeInTheDocument();
    expect(c.getByText("Its Actions menu says how to install it.")).toBeInTheDocument();
    expect(start("Absent I")).toHaveAccessibleName("Setup needed for Absent I (Installed)");
    expect(start("Absent I")).toBeDisabled();
    expect(start("Absent I")).toHaveAttribute("title", expect.stringMatching(/^Not installed on this machine. Get the repo next to the shelf/));
    expect(queryStop("Absent I")).toBeNull();
    expect(copyInstall("Absent I")).toBeEnabled();
    expect(actionsOf("Absent I").getByRole("button", { name: /^Install and start/ })).toBeEnabled();
    expect(actionsOf("Absent I").getByRole("link", { name: /^Read setup instructions/ })).toHaveAttribute("href", REPO);
    expect(c.getByRole("heading", { name: "Absent I" }).closest("article")).toHaveAttribute("data-install", "not-installed");
  });
  it("not installed without a repo (or with an unusable one): tag and reason, but no Copy button", async () => {
    const bad = ["javascript:alert(1)", "http://github.com/o/n", "https://github.com/o/n?x=1", "https://evil.example/o/n", "https://github.com/o/n x", "https://github.com/../n", null];
    for (const [i, repo] of bad.entries()) {
      const { unmount } = (mockFetch(body([card("i", `Absent ${i}`, { install: "not-installed", repo })])), render(<App />));
      await screen.findByRole("heading", { name: `Absent ${i}` });
      expect(cardOf(`Absent ${i}`).getByText("Not installed")).toBeInTheDocument();
      expect(copyInstall(`Absent ${i}`)).toBeNull();
      unmount();
    }
  });
  it("unknown: exactly as before (Start enabled, no install text, no Copy clone)", async () => {
    await render1([card("k", "Unsure K", { install: "unknown", repo: REPO })], "Unsure K");
    const c = cardOf("Unsure K");
    expect(start("Unsure K")).toBeEnabled();
    expect(start("Unsure K")).not.toHaveAttribute("title");
    expect(c.queryByText(/Not installed|Installed, /)).toBeNull();
    expect(copyInstall("Unsure K")).toBeNull();
  });
  it("an older server that sends no install field behaves as unknown", async () => {
    const { install, imagesBuilt, repo, ...old } = card("o", "Old O"); // eslint-disable-line no-unused-vars
    await render1([old], "Old O");
    expect(start("Old O")).toBeEnabled();
    expect(cardOf("Old O").queryByText(/Not installed|Installed, /)).toBeNull();
  });
  it("no compose file: the existing reason, not an install claim", async () => {
    await render1([card("c", "Plain C", { composeFile: null, startCommand: null, canStart: false, install: "unknown" })], "Plain C");
    expect(start("Plain C")).toBeDisabled();
    expect(start("Plain C")).toHaveAttribute("title", "No compose file is registered for this demo");
    expect(cardOf("Plain C").queryByText(/Not installed/)).toBeNull();
  });
  it("mock and planned cards have no install state, even if the data says so", async () => {
    await render1([card("m", "Mock M", { where: "mock", composeFile: null, startCommand: null, canStart: false, install: "not-installed", repo: REPO, status: st("ready") })], "Mock M", { planned: [{ id: "A3", name: "Planned P", kind: "Demo", group: "C", wave: 1, install: "not-installed", status: { state: "planned" } }] });
    // The sidebar has a "Not installed" filter, so look inside the rows.
    for (const row of screen.getAllByRole("article")) {
      expect(within(row).queryByText("Not installed")).toBeNull();
      expect(within(row).queryByText("Copy install command")).toBeNull();
    }
  });
  it("Presentation view (Present a demo) lists running demos only, so a not-installed row and its install command are not shown", async () => {
    await render1([card("i", "Absent I", { install: "not-installed", repo: REPO }), card("r", "Run R", { status: st("ready") })], "Absent I");
    presentOn();
    expect(screen.queryByRole("heading", { name: "Absent I" })).toBeNull();
    expect(screen.queryByText("Copy install command")).toBeNull();
    expect(screen.getByRole("heading", { name: "Run R" })).toBeInTheDocument();
  });
  it("the Details drawer says it in words and shows the command as text", async () => {
    await render1([card("i", "Absent I", { install: "not-installed", repo: REPO })], "Absent I");
    fireEvent.click(actionsOf("Absent I").getByRole("button", { name: /^About this demo/ }));
    const d = screen.getByRole("dialog", { name: "Absent I details" });
    expect(within(d).getByText("On this machine").nextSibling).toHaveTextContent("Not installed");
    expect(within(d).getByText(`git clone ${REPO}.git`)).toBeInTheDocument();
  });
});

describe("loopback URLs stay out of sight when the lab has a lab-proxy address", () => {
  const PROXY = "https://local.ping-devops.com:8443/x/";
  it("Details shows the proxy address as the URL, not the registered loopback one", async () => {
    await render1([card("p", "Proxied P", { proxyUrl: PROXY })], "Proxied P");
    fireEvent.click(actionsOf("Proxied P").getByRole("button", { name: /^Details & troubleshooting/ }));
    const d = screen.getByRole("dialog", { name: "Proxied P details" });
    expect(within(d).getByText(PROXY)).toBeInTheDocument();
    expect(within(d).queryByText("http://localhost:4500")).toBeNull();
  });
  it("Copy demo link on a stopped lab copies the proxy address", async () => {
    const writeText = vi.fn(async () => {});
    clipboard(writeText);
    await render1([card("p", "Proxied P", { proxyUrl: PROXY })], "Proxied P");
    fireEvent.click(actionsOf("Proxied P").getByRole("button", { name: /^Copy demo link/ }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(PROXY));
  });
  it("a lab with no proxy address still shows and copies its registered URL", async () => {
    const writeText = vi.fn(async () => {});
    clipboard(writeText);
    await render1([card("n", "Plain N")], "Plain N");
    fireEvent.click(actionsOf("Plain N").getByRole("button", { name: /^Copy demo link/ }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith("http://localhost:4500"));
    expect(await cardOf("Plain N").findByText("Copied the demo link")).toHaveAttribute("role", "status");
    fireEvent.click(actionsOf("Plain N").getByRole("button", { name: /^Details & troubleshooting/ }));
    expect(within(screen.getByRole("dialog", { name: "Plain N details" })).getByText("http://localhost:4500")).toBeInTheDocument();
  });
});

describe("Copy install command (the clone command)", () => {
  it("copies exactly git clone <repo>.git inside the click and says Copied", async () => {
    const writeText = vi.fn(async () => {});
    clipboard(writeText);
    await render1([card("i", "Absent I", { install: "not-installed", repo: REPO })], "Absent I");
    fireEvent.click(copyInstall("Absent I"));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(`git clone ${REPO}.git`));
    expect(writeText).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(cardOf("Absent I").getByText("Copied the install command")).toHaveAttribute("role", "status"));
  });
  it("a repo address that already ends in .git gives the same command", () => {
    expect(cloneCommand(`${REPO}.git`)).toBe(`git clone ${REPO}.git`);
    expect(cloneCommand(REPO)).toBe(`git clone ${REPO}.git`);
  });
  it("if the browser refuses, the command is shown as text and selected, and nothing says Copied", async () => {
    clipboard(vi.fn(async () => { throw new Error("denied"); }));
    await render1([card("i", "Absent I", { install: "not-installed", repo: REPO })], "Absent I");
    fireEvent.click(copyInstall("Absent I"));
    const code = await within(screen.getByRole("heading", { name: "Absent I" }).closest("article")).findByText(`git clone ${REPO}.git`);
    expect(code.tagName).toBe("CODE");
    expect(cardOf("Absent I").queryByText(/^Copied/)).toBeNull();
    await waitFor(() => expect(window.getSelection().toString()).toBe(`git clone ${REPO}.git`));
  });
  it("if there is no clipboard at all it falls back the same way", async () => {
    Object.defineProperty(navigator, "clipboard", { value: undefined, configurable: true });
    await render1([card("i", "Absent I", { install: "not-installed", repo: REPO })], "Absent I");
    fireEvent.click(copyInstall("Absent I"));
    expect(await cardOf("Absent I").findByText(`git clone ${REPO}.git`)).toBeInTheDocument();
  });
});

describe("cloneCommand rejects anything that is not a plain github.com repo address", () => {
  it.each(["javascript:alert(1)", "http://github.com/o/n", "https://github.com/o/n?x", "https://github.com/o/n#x", "https://u@github.com/o/n", "https://github.com:443/o/n", "https://github.com/o/n;id", "https://github.com/o/n\nid", "https://github.com/o/n x", "https://github.com/o", "https://github.com/o/n/", "https://github.com/o/n.git.git", `https://github.com/o/${"n".repeat(101)}`, "", null, undefined, 5])("%j", (v) => expect(cloneCommand(v)).toBeNull());
});

describe("first load while the install check is pending", () => {
  it("looks again after a short wait, not after 30 s, then settles", async () => {
    const first = body([card("i", "Absent I", { install: "unknown" })], { installPending: true });
    const second = body([card("i", "Absent I", { install: "not-installed" })], { installPending: false });
    let shelfCalls = 0;
    const f = vi.fn(async (url) => {
      const u = String(url);
      if (u === "/api/notice") return { ok: true, json: async () => ({ notice: null }) };
      if (u === "/api/info") return { ok: true, json: async () => INFO };
      if (u === "/api/releases") return { ok: true, json: async () => null };
      if (!u.startsWith("/api/shelf")) return { ok: true, json: async () => ({}) };
      shelfCalls += 1;
      // The ShelfLink in the header also fetches /api/shelf once; only the App's own first load must answer
      // pending, so the first two shelf calls answer `first` and every later one `second`.
      const next = shelfCalls <= 2 ? first : second;
      return { ok: true, json: async () => next };
    });
    vi.stubGlobal("fetch", f);
    render(<App />);
    await screen.findByRole("heading", { name: "Absent I" });
    // The sidebar always has a "Not installed" filter, so look at the row's status.
    expect(cardOf("Absent I").queryByText("Not installed")).toBeNull();
    await waitFor(() => expect(cardOf("Absent I").getByText("Not installed")).toBeInTheDocument(), { timeout: 8000 }); // the 30 s timer has not fired: this is the quick look
    await new Promise((r) => setTimeout(r, 100)); // let mount-time one-shots (notice/shelf-link) settle
    const base = f.mock.calls.length;
    await new Promise((r) => setTimeout(r, 1500));
    expect(f.mock.calls.length).toBe(base); // no more quick looks once nothing is pending
  }, 20000);
});

describe("shared Ping products warning (rule 20)", () => {
  it("no pingProducts: no warning row", async () => {
    await render1([card("p0", "Plain P")], "Plain P");
    expect(cardOf("Plain P").queryByText(/Needs shared Ping/)).toBeNull();
  });
  it("all products ready: no warning row", async () => {
    await render1([card("p1", "Green P", { pingProducts: [{ product: "pingfederate", state: "ready", url: "x" }] })], "Green P");
    expect(cardOf("Green P").queryByText(/Needs shared Ping/)).toBeNull();
  });
  it("a down product warns with a human name", async () => {
    await render1([card("p2", "Warn P", { pingProducts: [{ product: "pingfederate", state: "down" }, { product: "pingone", state: "ready" }] })], "Warn P");
    const w = cardOf("Warn P").getByText(/Needs shared Ping/).closest(".row__msg");
    expect(w.textContent).toMatch(/PingFederate: no shared instance running/);
    expect(w.textContent).not.toMatch(/PingOne/); // ready products are not listed
  });
  it("not-configured says where to fix it", async () => {
    await render1([card("p3", "Cfg P", { pingProducts: [{ product: "pingone", state: "not-configured" }] })], "Cfg P");
    expect(cardOf("Cfg P").getByText(/not configured in the shared env file/)).toBeInTheDocument();
  });
});
