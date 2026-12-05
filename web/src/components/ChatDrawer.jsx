import { useEffect, useRef, useState } from "react";
import { installState } from "../install.js";
import { isUp, startAvailability } from "../startAvailability.js";

const EXAMPLES = ["Which demo shows MCP authorization?", "Find a short token-exchange demo", "How do I present the ID-JAG kit?"];

function answerNodes(text, citations) {
  // Model output is plain text. Only a server-cited registered demo gets a link; model URLs and HTML stay inert text.
  const matches = citations.flatMap((demo) => [
    { needle: `[${demo.name}]`, demo },
    { needle: `[${demo.id}]`, demo },
  ]).sort((a, b) => b.needle.length - a.needle.length);
  const needles = matches.map(({ needle }) => needle).filter(Boolean);
  if (!needles.length) return text;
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
  return chunks.filter((chunk) => chunk.text).map((chunk, i) => chunk.demo
    ? <a key={i} className="chat__citation" href={chunk.demo.proxyUrl || chunk.demo.url} target="_blank" rel="noreferrer">{chunk.demo.name}<span aria-hidden="true"> ↗</span></a>
    : <span key={i}>{chunk.text}</span>);
}

export default function ChatDrawer({ config, demos, startEnabled = true, launcherBusy = false, starting = {}, cardErrors = {}, onStart, onClose }) {
  const [messages, setMessages] = useState([]);
  const [draft, setDraft] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState(null);
  const closeRef = useRef(null);
  const inputRef = useRef(null);
  const bottomRef = useRef(null);
  const close = () => { if (!pending) onClose(); };
  useEffect(() => { (config.configured ? inputRef : closeRef).current?.focus(); }, []); // initial drawer focus only
  useEffect(() => { bottomRef.current?.scrollIntoView?.({ block: "nearest" }); }, [messages, pending]);
  function onKeys(event) {
    if (event.key === "Escape") { event.stopPropagation(); close(); return; }
    if (event.key !== "Tab") return;
    const controls = [...event.currentTarget.querySelectorAll('button:not([disabled]), a[href], textarea:not([disabled])')];
    const first = controls[0];
    const last = controls.at(-1);
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
  }

  async function ask(text) {
    if (!text.trim() || !config.configured || pending) return;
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
  const lastAssistant = [...messages].reverse().find((message) => message.role === "assistant");
  const proposed = lastAssistant?.startProposal ? demos.find((demo) => demo.id === lastAssistant.startProposal) : null;
  const start = proposed ? startAvailability(proposed, { startEnabled, busy: launcherBusy, starting: starting[proposed.id] ? (starting[proposed.id].stalled ? "stalled" : "starting") : null, install: installState(proposed, isUp(proposed.status?.state)) }) : null;
  const notConfigured = <div className="chat__empty" data-testid="chat-not-configured"><h3>AI not configured</h3><p>The optional assistant needs an OpenAI-compatible chat-completions endpoint and model in the Shelf’s <code>.env</code>. No credentials are stored in this page.</p><p>Until then, use <strong>Search</strong> and <strong>Filter by tag</strong>. Starting and opening demos still works normally.</p><p className="chat__hint">Set <code>SHELF_CHAT_URL</code> and <code>SHELF_CHAT_MODEL</code>, then restart the Shelf. Your question and relevant catalog/documentation excerpts leave the machine only when you ask.</p></div>;

  return (
    <aside className="drawer chat" role="dialog" aria-modal="true" aria-label="Demo Shelf assistant" onKeyDown={onKeys}>
      <div className="drawer__head"><div><p className="chat__eyebrow">DEMO SHELF</p><h2>Find a demo</h2></div><button type="button" ref={closeRef} onClick={close} disabled={pending}>Close</button></div>
      <p className="chat__intro">Tell me the story you need to show. I’ll match it to the apps on this shelf, then explain how to run and present them.</p>
      {!config.configured ? notConfigured : <>
        {messages.length === 0 && <div className="chat__examples"><p>Try a presenter question</p>{EXAMPLES.map((example) => <button key={example} type="button" onClick={() => ask(example)} disabled={pending}>{example}</button>)}</div>}
        <ol className="chat__messages" aria-live="polite" aria-label="Conversation">
          {messages.map((message) => <li key={message.id} className={`chat__message chat__message--${message.role}`}>
            <span className="chat__role">{message.role === "user" ? "You" : `Shelf assistant · ${config.model}`}</span>
            <p className="chat__answer">{message.role === "assistant" ? answerNodes(message.content, message.citations || []) : message.content}</p>
            {message.citations?.length > 0 && <div className="chat__sources"><h3>Relevant apps</h3>{message.citations.map((demo) => <div className="chat__source" key={demo.id}>
              <div><strong>{demo.name}</strong>{demo.catalogId && <span className="chat__id">{demo.catalogId}</span>}</div>
              <p>{demo.description}</p>
              {(demo.proxyUrl || demo.url) && <a href={demo.proxyUrl || demo.url} target="_blank" rel="noreferrer">{demo.proxyUrl ? "Open via demo proxy ↗" : "Open demo ↗"}</a>}
              <p className="chat__hint">{demo.documentation === "local" ? <>Local docs used: {demo.documents.join(", ")}</> : "Local documentation unavailable. Only the catalog summary was used."}</p>
            </div>)}</div>}
          </li>)}
        </ol>
        {proposed && <section className="chat__confirm" aria-label="Start demo confirmation"><strong>Start {proposed.name}?</strong><p>The assistant recommends this app. Nothing has been started yet.</p><button type="button" className="chat__start" disabled={start.disabled} title={start.reason || undefined} onClick={() => onStart(proposed.id)}>{start.label}</button>{start.reason && <p className="chat__hint">{start.reason}</p>}</section>}
        {pending && <p className="chat__pending" role="status"><span className="spin" aria-hidden="true" />Looking through this shelf…</p>}
        {error && <div className="chat__error" role="alert"><p>{error.message}</p><button type="button" disabled={pending} onClick={() => ask(error.question)}>Try again</button></div>}
        {proposed && cardErrors[proposed.id] && <div className="chat__error" role="alert"><p>{cardErrors[proposed.id]}</p></div>}
        <form className="chat__form" onSubmit={submit}><label htmlFor="chat-question">Your demo question</label><textarea id="chat-question" ref={inputRef} value={draft} onChange={(event) => setDraft(event.target.value)} maxLength={2000} rows={3} placeholder="e.g. I need a five-minute agent delegation demo" onKeyDown={(event) => { if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) submit(event); }} /><div className="chat__compose"><span>{draft.length}/2000 · ⌘/Ctrl + Enter to send</span><button type="submit" disabled={!draft.trim() || pending}>{pending ? "Thinking…" : "Ask the Shelf"}</button></div></form>
        <p className="chat__privacy">Answers use this Shelf’s catalog and selected local app documents. Model recommendations are suggestions; review before starting.</p>
      </>}
      <div ref={bottomRef} aria-hidden="true" />
    </aside>
  );
}
