import { Fragment, useEffect, useRef, useState } from "react";
import { cloneCommand, installState, NOT_BUILT, NOT_INSTALLED_HINT } from "./install.js";
import Icon from "./components/Icon.jsx";
import { Menu, MenuDivider, MenuItem, MenuLabel, MenuLink } from "./components/Menu.jsx";
import { LABELS, HINTS } from "./status.js";
import { VerifyBadge } from "./components/VerifyMark.jsx";
import { isUp, startAvailability } from "./startAvailability.js";

export function StatusLight({ state }) {
  return <span className="light" data-state={state}>{LABELS[state] || state}</span>;
}

export { isUp };
export const clock = (iso) => (iso ? new Date(iso).toLocaleTimeString([], { hour12: false }) : null);

// Copying runs inside the click. The answer shows under the row: "Copied", or, when the browser refuses, the text itself, selected,
// so Ctrl/Cmd+C finishes the job.
async function tryCopy(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

function CopyResult({ result }) {
  const codeRef = useRef(null);
  useEffect(() => {
    if (!result?.blocked || !codeRef.current) return;
    try {
      const range = document.createRange();
      range.selectNodeContents(codeRef.current);
      const sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
    } catch { /* the text is still on screen */ }
  }, [result]);
  if (!result) return null;
  return result.blocked
    ? <p className="row__msg">Copy was blocked by the browser. Select it here: <code className="row__code mono" ref={codeRef}>{result.text}</code></p>
    : <p className="row__msg row__msg--ok" role="status">Copied {result.what}</p>;
}

const PING_LABELS = {
  pingfederate: "PingFederate",
  pinggateway: "PingGateway",
  "privilege-gateway": "Privilege Agent Gateway",
  pingone: "PingOne",
  "pingone-privilege": "PingOne Privilege",
};

// Rule 20: shared Ping products this demo needs, and whether each is shared-and-healthy.
// Only shown when something is not ready: a row of green pills is noise.
function PingProducts({ products, live }) {
  const problems = products.filter((p) => p.state !== "ready");
  if (!problems.length) return null;
  const say = (p) => {
    const name = PING_LABELS[p.product] || p.product;
    if (p.state === "not-configured") return `${name}: not configured in the shared env file`;
    if (p.state === "down") return `${name}: no shared instance running`;
    if (p.state === "unhealthy") return `${name}: shared instance is up but not healthy`;
    return `${name}: state unknown`;
  };
  return (
    <div className="row__msg row__msg--warn">
      <span className="row__tag">Needs shared Ping</span>{" "}
      <ul className="row__pinglist">
        {problems.map((p) => (
          <li key={p.product}>{say(p)}{live ? "" : " (the app is down anyway)"}</li>
        ))}
      </ul>
    </div>
  );
}

const KIND_ICON = { Demo: "presentation", Tester: "sliders", Tool: "code" };

// The pill and the "what to do next" line, from the server's state and the install state. One place, so the row,
// the chat's reply cards and the tests agree on the words.
export function rowState(item, { inst, waiting }) {
  if (item.planned) return { pill: "Planned", tone: "", next: "Not on this shelf yet", why: "A planned or built app that is not registered here. See Details." };
  const s = item.status?.state;
  if (waiting) return { pill: "Starting", tone: "info", next: "Please wait", why: "Waiting for it to answer. The first start can take a few minutes." };
  if (s === "ready") return { pill: "Ready to open", tone: "ok", next: "Open the demo", why: "Launches in a new browser tab." };
  if (s === "needs-setup") return { pill: "Needs setup", tone: "warn", next: "You can open it now", why: "It says its setup is not finished. Its doctor page says what is missing." };
  if (s === "broken") return { pill: "Broken", tone: "bad", next: "It reports a problem", why: "Open Details for the fix." };
  if (s === "up-no-contract") return { pill: "Up (no health contract)", tone: "ok", next: "Open the demo", why: "It answers, but has no health check, so the shelf cannot tell if it is set up." };
  if (s === "unknown") return { pill: "Unknown", tone: "warn", next: "Open the demo", why: "It answered with a health reply the shelf could not read." };
  if (item.where === "mock") return { pill: "Stopped", tone: "", next: "A hosted copy", why: "Open it when it is up." };
  if (inst === "not-installed") return { pill: "Not installed", tone: "bad", next: "Setup is needed first", why: "Its Actions menu says how to install it." };
  if (inst === "not-built") return { pill: "Stopped", tone: "", next: "Start to use this demo", why: "The first start builds it and can take a few minutes." };
  return { pill: "Stopped", tone: "", next: "Start to use this demo", why: "Starts it in Docker." };
}

// The row's controls: one main button (Open demo / Start demo / Setup needed / Details), the Actions menu, and the notes
// under them. The list row and Find a demo's reply cards both use it, so a demo found in the chat can be run from there.
export function RowControls({ item, startEnabled, present, busy, activeAction, starting, error, onAction, onCopy, onDetails, menuTestId, announce = true }) {
  // announce: false for a second copy of a row's controls (a chat reply card while the row is in the list), so a
  // screen reader hears a start or an error once, from the row.
  const [copied, setCopied] = useState(null);
  useEffect(() => {
    if (!copied || copied.blocked) return undefined;
    const t = setTimeout(() => setCopied(null), 2500);
    return () => clearTimeout(t);
  }, [copied]);
  const details = (title = "Details & troubleshooting", hint = "What its state means, the fix, its address, ports and tags.") => (
    <MenuItem icon="info" title={title} hint={hint} onClick={() => onDetails(item)} />
  );

  const s = item.status;
  const place = item.where === "mock" ? "Mock" : "Installed";
  const label = `${item.name} (${place})`;
  const up = isUp(s.state);
  const inst = present ? "unknown" : installState(item, up);
  // Started, and the app has not answered its health check yet: show Starting with a spinner instead of Stopped.
  const waiting = !present && starting === "starting" && !up;
  const stalled = !present && starting === "stalled" && !up;
  const clone = inst === "not-installed" ? cloneCommand(item.repo) : null;
  const href = item.proxyUrl || item.url;
  const launcher = !present && startEnabled && item.where !== "mock";
  const start = startAvailability(item, { startEnabled, busy, starting, install: inst });
  const copy = async (text, what) => setCopied((await tryCopy(text)) ? { what } : { blocked: true, text });

  let main;
  if (up) {
    main = <a className="btn btn--primary" href={href} target="_blank" rel="noopener noreferrer" title={item.proxyUrl ? `Opens ${href} through the lab-proxy` : `Opens ${href}`}><Icon name="external" />Open demo<span className="sr"> {label} in a new tab</span></a>;
  } else if (launcher && inst === "not-installed") {
    main = <button type="button" className="btn btn--primary" disabled title={NOT_INSTALLED_HINT}><Icon name="play" />Setup needed<span className="sr"> for {label}</span></button>;
  } else if (launcher) {
    const title = !item.canStart ? start.reason : inst === "not-built" ? NOT_BUILT : start.reason || undefined;
    main = <button type="button" className="btn btn--primary" aria-busy={activeAction === "start" || waiting || undefined} disabled={start.disabled} title={title} onClick={() => onAction(item.id, "start")}>{(activeAction === "start" || waiting) ? <span className="spin" aria-hidden="true" /> : <Icon name="play" />}Start demo<span className="sr"> {label}</span></button>;
  } else {
    main = <button type="button" className="btn" onClick={() => onDetails(item)}><Icon name="info" />Details<span className="sr"> for {label}</span></button>;
  }

  return (
    <>
      <div className="row__acts">
        {main}
        <Menu label="Actions" testId={menuTestId || `actions-${item.id}`} summaryLabel={`Actions for ${label}`}>
          <MenuLabel>Actions for {item.name}</MenuLabel>
          {launcher && inst === "not-installed" ? (
            <>
              {item.repo && <MenuItem icon="download" title="Install and start" hint="Download the code from GitHub and start it in one step." disabled={busy || waiting} busy={activeAction === "deploy"} onClick={() => onAction(item.id, "deploy")} />}
              {clone && <MenuItem icon="copy" title="Copy install command" hint="git clone, to download it yourself. Runs nothing." onClick={() => copy(clone, "the install command")} />}
              {item.repo && <MenuLink icon="code" title="Read setup instructions" hint="Check its requirements on GitHub before installing." href={item.repo} />}
              <MenuDivider />
              {details("About this demo", "Purpose, requirements and current status.")}
            </>
          ) : (
            <>
              {details()}
              {item.repo && <MenuLink icon="code" title="Source & documentation" hint="Open the demo's GitHub repository." href={item.repo} />}
              {clone && <MenuItem icon="copy" title="Copy install command" hint="git clone, to download it yourself. Runs nothing." onClick={() => copy(clone, "the install command")} />}
              <MenuDivider />
              {launcher && item.repo && !up && <MenuItem icon="download" title="Update code, then start" hint="Get the latest code (fast-forward only), then start it." disabled={busy || waiting} busy={activeAction === "deploy"} onClick={() => onAction(item.id, "deploy")} />}
              {item.startCommand && <MenuItem icon="copy" title="Copy start command" hint="For running this demo in a terminal yourself." onClick={async () => { const ok = await onCopy(item); setCopied(ok ? { what: "the start command" } : { blocked: true, text: item.startCommand }); }} />}
              {href && <MenuItem icon="link" title="Copy demo link" hint={`Copy ${href} without opening it.`} onClick={() => copy(href, "the demo link")} />}
              {launcher && up && (
                <>
                  <MenuDivider />
                  <MenuItem icon="stop" danger title="Stop this demo" hint={item.canStart ? `Stops only ${item.name}. The shelf and other demos keep running.` : "No compose file is registered for this demo."} disabled={busy || !item.canStart} busy={activeAction === "stop"} onClick={() => onAction(item.id, "stop")} />
                </>
              )}
            </>
          )}
        </Menu>
      </div>
      {(waiting || stalled || error || copied || (item.pingProducts || []).length > 0 || inst === "not-built") && (
        <div className="row__notes">
          {waiting && <p className="row__msg" role={announce ? "status" : undefined}><span className="spin" aria-hidden="true" />Starting: waiting for {item.name} to answer. The first start can take a few minutes.</p>}
          {stalled && <p className="row__msg row__msg--warn">Started, but it is still not answering after 2 minutes. Check its container logs (docker compose logs).</p>}
          {!waiting && !stalled && inst === "not-built" && <p className="row__msg">{NOT_BUILT}.</p>}
          {error && <p className="row__msg row__msg--bad" role={announce ? "alert" : undefined} data-testid={announce ? "card-error" : "chat-card-error"}>{error}</p>}
          <CopyResult result={copied} />
          {(item.pingProducts || []).length > 0 && <PingProducts products={item.pingProducts} live={s.state !== "down"} />}
        </div>
      )}
    </>
  );
}

export function Card({ item, shown, startEnabled, present, busy, activeAction, starting, error, onAction, onCopy, onDetails }) {
  if (item.planned) {
    const rs = rowState(item, {});
    return (
      <article className="row" data-planned="true" data-kind={item.kind || "none"} aria-label={`${item.name} (planned)`}>
        <div className="row__id"><Icon name={KIND_ICON[item.kind] || "info"} /><div>
          <h3>{item.name}</h3>
          <p className="row__meta">{item.id} · {item.kind || "Item"} · wave {item.wave ?? "?"}</p>
        </div></div>
        <span className="pill">{rs.pill}</span>
        <div className="row__next"><strong>{rs.next}</strong>{rs.why}</div>
        <div className="row__acts">
          <button type="button" className="btn" onClick={() => onDetails(item)}><Icon name="info" />Details<span className="sr"> for {item.name}</span></button>
        </div>
      </article>
    );
  }

  const s = item.status;
  const place = item.where === "mock" ? "Mock" : "Installed";
  const label = `${item.name} (${place})`;
  const up = isUp(s.state);
  const inst = present ? "unknown" : installState(item, up);
  const waiting = !present && starting === "starting" && !up;
  const rs = rowState(item, { inst, waiting });

  return (
    <article className="row" data-id={item.id} data-shown={shown || undefined} data-state={s.state} data-kind={item.kind || "none"} data-install={inst} aria-label={label}>
      <div className="row__id"><Icon name={KIND_ICON[item.kind] || "info"} /><div>
        <div className="row__title"><h3>{item.name}</h3>{item.isNew && <span className="row__new" title={item.addedAt ? `Added ${item.addedAt}` : undefined}>New</span>}<VerifyBadge mark={item.verification} /></div>
        <p className="row__meta">{item.catalogId ?? "unlisted"} · {item.kind || "Item"} · {place}{s.runtime ? ` · ${s.runtime}` : ""}</p>
        <p className="row__desc">{item.description}</p>
      </div></div>
      <span className="pill" data-tone={rs.tone || undefined}>{rs.pill}</span>
      <div className="row__next"><strong>{rs.next}</strong>{rs.why}</div>
      <RowControls item={item} startEnabled={startEnabled} present={present} busy={busy} activeAction={activeAction} starting={starting} error={error} onAction={onAction} onCopy={onCopy} onDetails={onDetails} />
    </article>
  );
}

export function Drawer({ item, present, onClose, closeRef, tagGroups = [] }) {
  const s = item.status;
  const hint = HINTS[s.state];
  return (
    <aside className="drawer" role="dialog" aria-label={`${item.name} details`} onKeyDown={(e) => e.key === "Escape" && onClose()}>
      <div className="drawer__head">
        <h2>{item.name}{item.isNew && <span className="box__new">New</span>}</h2>
        <button type="button" ref={closeRef} onClick={onClose}>Close</button>
      </div>
      <p><StatusLight state={s.state} /></p>
      <dl>
        <dt>What this state means</dt>
        <dd>{hint.means}</dd>
        <dt>Fix</dt>
        <dd>{hint.fix}</dd>
        {item.verification && item.verification.status !== "none" && (<><dt>Verification</dt><dd><VerifyBadge mark={item.verification} /></dd></>)}
        {s.reason && (<><dt>Reason reported</dt><dd>{s.reason}</dd></>)}
        {s.demo?.version && (<><dt>Version</dt><dd>{s.demo.version}</dd></>)}
        {!item.planned && (<><dt>Last checked</dt><dd>{s.lastChecked ? clock(s.lastChecked) : "Not checked"}{s.latencyMs != null && s.state !== "down" ? ` · ${s.latencyMs} ms` : ""}{s.runtime ? ` · ${s.runtime}` : ""}</dd></>)}
        {!item.planned && (<><dt>URL</dt><dd className="mono">{item.proxyUrl || item.url}</dd></>)}
        {!item.planned && item.addedAt && (<><dt>Added to the shelf</dt><dd>{item.addedAt}</dd></>)}
        {!item.planned && item.repo && (<><dt>Repo</dt><dd className="mono">{item.repo}</dd></>)}
        {!present && item.install && item.install !== "unknown" && !item.planned && (<><dt>On this machine</dt><dd>{item.install === "not-installed" ? "Not installed" : item.imagesBuilt === false ? NOT_BUILT : "Installed"}</dd></>)}
        {!present && item.install === "not-installed" && cloneCommand(item.repo) && (<><dt>Clone command</dt><dd className="mono">{cloneCommand(item.repo)}</dd></>)}
        {!present && item.composeFile && (<><dt>Compose file</dt><dd className="mono">{item.composeFile}</dd></>)}
        {item.startCommand && (<><dt>Start command</dt><dd className="mono">{item.startCommand}</dd></>)}
        {item.tags?.length > 0 && tagGroups.map((g) => {
          const mine = g.tags.filter((t) => item.tags.includes(t.id));
          return mine.length ? (<Fragment key={g.id}><dt>{g.label}</dt><dd>{mine.map((t) => t.label).join(", ")}</dd></Fragment>) : null;
        })}
        <dt>Plan row</dt>
        <dd>{item.catalogId ?? item.id}, wave {item.wave ?? "?"}, in standalone-demo-family-plan.md</dd>
      </dl>
    </aside>
  );
}
