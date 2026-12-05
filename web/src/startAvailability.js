export const isUp = (state) => state !== "down" && state !== "planned";

// A confirmed chat Start goes through the same action as the card and observes the
// same concrete guards. `install` is the card's already-computed install state.
export function startAvailability(item, { startEnabled = true, busy = false, starting = null, install = item.install } = {}) {
  const up = isUp(item.status?.state);
  const waiting = starting === "starting" && !up;
  const reason = item.where === "mock" ? "A mock copy cannot be started."
    : !startEnabled ? "The Shelf launcher is unavailable."
      : !item.canStart ? "No compose file is registered for this demo"
        : up ? "This app is already running. Open its existing link instead of starting it again."
          : install === "not-installed" ? "This app is not installed. Clone and deploy its registered repository first."
            : waiting ? "This app is already starting. Wait for its health check."
              : busy ? "Wait for the other Shelf action to finish." : null;
  return { disabled: Boolean(reason), reason, waiting, label: waiting ? "Starting…" : `Start ${item.name}` };
}
