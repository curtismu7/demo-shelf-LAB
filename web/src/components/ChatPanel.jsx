import { useEffect, useRef, useState } from "react";
import { installState } from "../install.js";
import { isUp, startAvailability } from "../startAvailability.js";
import { rowState } from "../Card.jsx";
import Icon from "./Icon.jsx";

// Find a demo: a floating, non-modal assistant in the consumer look (AI-DEMO-Standalone consumer-first standard,
// kit round 6 consumer.css): a launcher in the corner, a panel with a dark bar (Expand, Close), a greeting with three
// suggestions, bubbles, the Ping mark as the agent's avatar (dancing while it works) and a pill composer. It stays
// mounted while closed, so reopening keeps the conversation. Same /api/chat contract as before.
const EXAMPLES = ["Which demo shows MCP authorization?", "Find a short token-exchange demo", "How do I present the ID-JAG kit?"];

function answerNodes(text, citations, onShow) {
  // Model output is plain text. Only a server-cited registered demo gets a link; model URLs and HTML stay inert text.
  const matches = citations.flatMap((demo) => [
    { needle: `[${demo.name}]`, demo },
    { needle: `[${demo.id}]`, demo },
  ]).sort((a, b) => b.needle.length - a.needle.length);
  if (!matches.length) return text;
  const chunks = [{ text }];
  for (const { needle, demo } of matches) {
    for (let i = 0; i < chunks.length; i += 1) {
      const chunk = chunks[i];
      if (chunk.demo || typeof chunk.text !== "string") continue;
      const at = chunk.text.indexOf(needle);
      if (at < 0) continue;
      chunks.splice(i, 1,
        { text: chunk.text.slice(0, at) }, { text: demo.name, demo }, { text: chunk.text.slice(at + needle.length) });
      break;
    }
  }
  // Picking a demo named in the answer shows it in the list; the reply card below it has Open.
  return chunks.filter((chunk) => chunk.text).map((chunk, i) => chunk.demo && onShow && chunk.demo.status
    ? <button key={i} type="button" className="chat__citation" title="Show it in the list" onClick={() => onShow(chunk.demo)}>{chunk.demo.name}</button>
    : chunk.demo
    ? <a key={i} className="chat__citation" href={chunk.demo.proxyUrl || chunk.demo.url} target="_blank" rel="noreferrer">{chunk.demo.name}<span aria-hidden="true"> ↗</span></a>
    : <span key={i}>{chunk.text}</span>);
}

// One reply card per cited demo: its state in the shelf's words, Open when it is up, and Show in list.
// The Ping mark is fetched from the site root, like /assets: behind the lab-proxy the page lives at /demo-shelf/, and a
// relative path would ask for /demo-shelf/branding/..., which the proxy does not route.
const MARK = "/branding/ping-logo.png";

function PickCard({ demo, onShow, onStart, startEnabled, launcherBusy, starting, controls }) {
  // A cited source that is not on this shelf has no status: it is not up and cannot be started from here.
  const onShelf = Boolean(demo.status);
  const up = onShelf && isUp(demo.status.state);
  const inst = installState(demo, up);
  const waiting = onShelf && !up && Boolean(starting[demo.id]) && !starting[demo.id].stalled;
  const rs = onShelf ? rowState(demo, { inst, waiting }) : { pill: "Not on this shelf", tone: "" };
  const href = demo.proxyUrl || demo.url;
  const launcher = onShelf && !up && startEnabled && demo.where !== "mock" && onStart;
  const start = launcher ? startAvailability(demo, { startEnabled, busy: launcherBusy, starting: starting[demo.id] ? (starting[demo.id].stalled ? "stalled" : "starting") : null, install: inst }) : null;
  return (
    <div className="pick">
      <div className="pick__top">{onShow && onShelf ? <button type="button" className="pick__name" title="Show it in the list" onClick={() => onShow(demo)}>{demo.name}</button> : <strong>{demo.name}</strong>}<span className="pill" data-tone={rs.tone || undefined}>{rs.pill}</span></div>
      {demo.description && <p>{demo.description}</p>}
      <p className="chat__hint">{demo.documentation === "local" ? <>Local docs used: {demo.documents.join(", ")}</> : "Local documentation unavailable. Only the catalog summary was used."}</p>
      {controls && onShelf ? (
        <div className="pick__ctrl">
          {controls}
          {onShow && <button type="button" className="btn--link" onClick={() => onShow(demo)}>Show in list</button>}
        </div>
      ) : (
      <div className="pick__acts">
        {up && href && <a className="btn btn--primary btn--sm" href={href} target="_blank" rel="noreferrer">{demo.proxyUrl ? "Open via demo proxy ↗" : "Open demo ↗"}</a>}
        {launcher && inst === "not-installed" && <button type="button" className="btn btn--primary btn--sm" disabled title="Not installed on this machine. Its row's Actions menu has the install options.">Setup needed<span className="sr"> for {demo.name}</span></button>}
        {launcher && inst !== "not-installed" && <button type="button" className="btn btn--primary btn--sm" disabled={start.disabled} title={start.reason || undefined} onClick={() => onStart(demo.id)}>Start demo<span className="sr"> {demo.name}</span></button>}
        {onShow && <button type="button" className="btn--link" onClick={() => onShow(demo)}>Show in list</button>}
      </div>
      )}
    </div>
  );
}

export default function ChatPanel({ open, onOpen, onClose, config, demos, renderControls, presenting = false, startEnabled = true, launcherBusy = false, starting = {}, cardErrors = {}, onStart, onShow }) {
  const [messages, setMessages] = useState([]);
  const [draft, setDraft] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState(null);
  const [full, setFull] = useState(false);
  const [pos, setPos] = useState(null); // { x, y } once dragged; null = the corner
  const panelRef = useRef(null);
  const inputRef = useRef(null);
  const closeRef = useRef(null);
  const bottomRef = useRef(null);
  const drag = useRef(null);
  useEffect(() => { if (open) (config?.configured ? inputRef : closeRef).current?.focus(); }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { bottomRef.current?.scrollIntoView?.({ block: "nearest" }); }, [messages, pending]);
  // A dragged panel goes back to its corner when the window is resized, so it is never left off screen.
  useEffect(() => { const back = () => setPos(null); window.addEventListener("resize", back); return () => window.removeEventListener("resize", back); }, []);

  async function ask(text) {
    if (!text.trim() || !config?.configured || pending) return;
    const message = text.trim().slice(0, 2000);
    const history = messages.slice(-8).map(({ role, content }) => ({ role, content }));
    const exchange = Date.now();
    setMessages((current) => [...current, { id: exchange, role: "user", content: message }]);
    setDraft(""); setPending(true); setError(null);
    try {
      const response = await fetch("/api/chat", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ message, history }) });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.message || "The assistant could not answer.");
      const cited = new Set(body.demoIds || []);
      const citations = (body.sources || []).filter((source) => cited.has(source.id) || source.id === body.startProposal).map((source) => ({
        ...source, ...demos.find((demo) => demo.id === source.id),
      }));
      setMessages((current) => [...current, { id: exchange + 1, role: "assistant", content: body.answer, citations, startProposal: body.startProposal }]);
    } catch (cause) { setError({ message: cause.message || "The assistant could not answer. Your question is above; try again.", question: message }); }
    finally { setPending(false); }
  }

  function submit(event) { event.preventDefault(); ask(draft); }
  function startOver() { if (!pending) { setMessages([]); setError(null); setDraft(""); inputRef.current?.focus(); } }

  // Drag by the bar on wide screens; clamped to the window. Expand and Close keep working.
  function onPointerDown(e) {
    if (e.target.closest("button") || full || window.innerWidth < 600 || !panelRef.current) return;
    const r = panelRef.current.getBoundingClientRect();
    drag.current = { dx: e.clientX - r.left, dy: e.clientY - r.top };
    e.currentTarget.setPointerCapture?.(e.pointerId);
  }
  function onPointerMove(e) {
    if (!drag.current || !panelRef.current) return;
    const w = panelRef.current.offsetWidth; const h = panelRef.current.offsetHeight;
    setPos({ x: Math.min(Math.max(8, e.clientX - drag.current.dx), window.innerWidth - w - 8), y: Math.min(Math.max(8, e.clientY - drag.current.dy), window.innerHeight - h - 8) });
  }
  const onPointerUp = () => { drag.current = null; };

  const lastAssistant = [...messages].reverse().find((message) => message.role === "assistant");
  const proposed = lastAssistant?.startProposal ? demos.find((demo) => demo.id === lastAssistant.startProposal) : null;
  const start = proposed ? startAvailability(proposed, { startEnabled, busy: launcherBusy, starting: starting[proposed.id] ? (starting[proposed.id].stalled ? "stalled" : "starting") : null, install: installState(proposed, isUp(proposed.status?.state)) }) : null;
  const where = pos && !full && window.innerWidth >= 600 ? { left: pos.x, top: pos.y, right: "auto", bottom: "auto" } : undefined;

  return (
    <>
      {!open && <button type="button" className="chat-launcher" onClick={onOpen} aria-label="Open Find a demo (AI agent)" title="An AI agent that finds the right demo to run or learn from" data-testid="chat-launcher"><Icon name="chat" size={24} /><span className="chat-launcher__ai" aria-hidden="true">✨</span></button>}
      <aside ref={panelRef} className={`chat${full ? " chat--full" : ""}`} hidden={!open} role="dialog" aria-modal="false" aria-label="Demo Shelf assistant" style={where} data-testid="chat-panel"
        onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); if (!pending) onClose(); } }}>
        <div className="chat__bar" onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp}>
          <span className="chat__title"><strong>Find a demo</strong><span>Ask what you want to show or learn</span></span>
          <button type="button" className="chat__icon" onClick={() => setFull((f) => !f)} aria-label={full ? "Back to the corner panel" : "Expand the assistant to the full page"} title={full ? "Back to the corner" : "Expand"}><Icon name="expand" size={16} /></button>
          <button type="button" className="chat__icon" ref={closeRef} onClick={onClose} disabled={pending} aria-label="Close" title="Close"><Icon name="close" size={16} /></button>
        </div>
        {!config ? <p className="chat__body chat__pending" role="status"><span className="spin" aria-hidden="true" />Loading…</p> : !config.configured ? (
          <div className="chat__body" data-testid="chat-not-configured">
            <h2 className="chat__hello">AI not configured</h2>
            <p>The optional assistant needs an OpenAI-compatible chat-completions endpoint and model in the Shelf’s <code>.env</code>. No credentials are stored in this page.</p>
            <p>Until then, use <strong>Search</strong> and the filters on the left. Starting and opening demos still works normally.</p>
            <p className="chat__hint">Set <code>SHELF_CHAT_URL</code> and <code>SHELF_CHAT_MODEL</code>, then restart the Shelf. Your question and relevant catalog/documentation excerpts leave the machine only when you ask.</p>
          </div>
        ) : (
          <>
            <div className="chat__body">
              {messages.length === 0 && (
                <div className="chat__greeting">
                  <h2 className="chat__hello">How can I help?</h2>
                  <p>Tell me who you're presenting to, or what you want to learn. I'll pick from the apps on this shelf and say how to run and present them.</p>
                  <ul className="chat__chips" aria-label="Suggestions">
                    {EXAMPLES.map((example) => <li key={example}><button type="button" onClick={() => ask(example)} disabled={pending}>{example}</button></li>)}
                  </ul>
                </div>
              )}
              <ol className="chat__turns" aria-live="polite" aria-label="Conversation">
                {messages.map((message) => message.role === "user"
                  ? <li key={message.id} className="chat__you"><p>{message.content}</p></li>
                  : (
                    <li key={message.id} className="chat__agent">
                      <span className="chat__avatar"><img src={MARK} alt="" className="chat__mark" /></span>
                      <div className="chat__answer">
                        <span className="sr">Shelf assistant · {config.model}</span>
                        <p>{answerNodes(message.content, message.citations || [], onShow)}</p>
                        {message.citations?.length > 0 && <div className="chat__picks" aria-label="Relevant apps">{message.citations.map((cited) => {
                          // The card follows the demo's live state, not the snapshot taken when the question was asked.
                          const live = demos.find((d) => d.id === cited.id);
                          const demo = live ? { ...cited, ...live } : cited;
                          return <PickCard key={demo.id} demo={demo} controls={renderControls?.(demo.id, message.id)} onShow={onShow} onStart={presenting ? undefined : onStart} startEnabled={startEnabled} launcherBusy={launcherBusy} starting={starting} />;
                        })}</div>}
                      </div>
                    </li>
                  ))}
                {pending && (
                  <li className="chat__agent">
                    <span className="chat__avatar is-working"><img src={MARK} alt="" className="chat__mark" /></span>
                    <p className="chat__pending" role="status">Working on it…</p>
                  </li>
                )}
              </ol>
              {proposed && <section className="chat__confirm" aria-label="Start demo confirmation"><strong>Start {proposed.name}?</strong><p>The assistant recommends this app. Nothing has been started yet.</p>{presenting ? <p className="chat__hint">Present a demo does not start demos. Choose Develop &amp; test to start it.</p> : <><button type="button" className="btn btn--primary btn--sm" disabled={start.disabled} title={start.reason || undefined} onClick={() => onStart(proposed.id)}>{start.label}</button>{start.reason && <p className="chat__hint">{start.reason}</p>}</>}</section>}
              {error && <div className="chat__error" role="alert"><p>{error.message}</p><button type="button" className="btn btn--sm" disabled={pending} onClick={() => ask(error.question)}>Try again</button></div>}
              {proposed && cardErrors[proposed.id] && !renderControls && <div className="chat__error" role="alert"><p>{cardErrors[proposed.id]}</p></div>}
              <div ref={bottomRef} aria-hidden="true" />
            </div>
            <div className="chat__dock">
              <div className="chat__controls"><button type="button" className="chat__startover" onClick={startOver} disabled={pending || messages.length === 0}>Start over</button></div>
              <form className="chat__composer" onSubmit={submit}>
                <label className="sr" htmlFor="chat-question">Your demo question</label>
                <input id="chat-question" ref={inputRef} value={draft} onChange={(event) => setDraft(event.target.value)} maxLength={2000} autoComplete="off" placeholder="Ask about a topic, product or audience" />
                <button type="submit" className="chat__send" disabled={!draft.trim() || pending}>{pending ? "Thinking…" : "Send"}</button>
              </form>
              <p className="chat__privacy">Answers use this Shelf’s catalog and selected local app documents ({config.model}). Recommendations are suggestions; review before starting.</p>
            </div>
          </>
        )}
      </aside>
    </>
  );
}
