import { useEffect, useRef } from "react";
import Icon from "./Icon.jsx";

// A labelled drop-down built on <details>: the summary is the button, the popover holds MenuItems. Opening one closes the
// others, a click outside or Escape closes it, and choosing an item closes it and returns focus to the summary.
export function Menu({ label, icon, className = "", align = "right", testId, children, summaryLabel }) {
  const ref = useRef(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    const onToggle = () => {
      if (!el.open) return;
      document.querySelectorAll("details.menu[open]").forEach((m) => { if (m !== el) m.open = false; });
      // A menu that opens in place inside a chat reply card scrolls the panel just enough to be seen whole.
      if (el.closest(".pick__ctrl")) el.querySelector(".menu__popover")?.scrollIntoView?.({ block: "nearest" });
    };
    const onDoc = (e) => { if (el.open && !el.contains(e.target)) el.open = false; };
    el.addEventListener("toggle", onToggle);
    document.addEventListener("click", onDoc);
    return () => { el.removeEventListener("toggle", onToggle); document.removeEventListener("click", onDoc); };
  }, []);
  const onKeyDown = (e) => {
    if (e.key === "Escape" && ref.current?.open) { e.stopPropagation(); ref.current.open = false; ref.current.querySelector("summary")?.focus(); }
  };
  // Any menu item (button or link, not a form control) closes the menu once it is chosen.
  const onClick = (e) => {
    if (e.target.closest(".menu__item") && ref.current) { ref.current.open = false; ref.current.querySelector("summary")?.focus(); }
  };
  return (
    <details ref={ref} className={`menu ${className}`.trim()} data-testid={testId} onKeyDown={onKeyDown} onClick={onClick}>
      <summary aria-label={summaryLabel}>{icon && <Icon name={icon} />}<span className="menu__summary">{label}</span><span className="menu__chevron"><Icon name="chevron" size={15} /></span></summary>
      <div className={`menu__popover menu__popover--${align}`}>{children}</div>
    </details>
  );
}

// One choice: a bold title and a one-line hint, so the menu says what each item does.
export function MenuItem({ icon = "info", title, hint, onClick, disabled, danger, busy, testId }) {
  return (
    <button type="button" className={`menu__item${danger ? " menu__item--danger" : ""}`} onClick={onClick} disabled={disabled} aria-busy={busy || undefined} data-testid={testId}>
      {busy ? <span className="spin" aria-hidden="true" /> : <Icon name={icon} />}
      <span><strong>{title}</strong>{hint && <small>{hint}</small>}</span>
    </button>
  );
}

export function MenuLink({ icon = "external", title, hint, href, newTab = true }) {
  return (
    <a className="menu__item" href={href} {...(newTab ? { target: "_blank", rel: "noopener noreferrer" } : {})}>
      <Icon name={icon} />
      <span><strong>{title}</strong>{hint && <small>{hint}</small>}</span>
    </a>
  );
}

export const MenuLabel = ({ children }) => <p className="menu__label">{children}</p>;
export const MenuDivider = () => <hr className="menu__divider" />;
