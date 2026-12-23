/**
 * The gestures of element actions on a drawn node: tap, double tap, hold, swipes, hover.
 * Only listens on the node (no `document`), so tests can run it on a fake DOM.
 */

export const HOLD_MS = 500;
const DOUBLE_MS = 300;
const SWIPE_PX = 50;

/**
 * Listens for the gestures `has` says are wanted and calls `go` with the trigger's name.
 * A hold or a swipe suppresses the tap that follows it; with a double tap wanted, a tap waits DOUBLE_MS.
 */
export function listenGestures(node: HTMLElement, has: (trigger: string) => boolean, go: (trigger: string, ev: Event) => void) {
  let held = false;
  let start: { x: number; y: number } | null = null;
  let holdTimer: ReturnType<typeof setTimeout> | undefined;
  let tapTimer: ReturnType<typeof setTimeout> | undefined;

  // An Input's value changed (its own fields' change events, and its − and + buttons, reach its node).
  if (has("change")) node.addEventListener("change", (ev: Event) => go("change", ev));

  if (has("tap") || has("double")) {
    node.className += " ph-tap";
    node.addEventListener("click", (ev: Event) => {
      if (held) return void (held = false);
      ev.stopPropagation();
      if (!has("double")) return go("tap", ev);
      if (tapTimer !== undefined) {
        clearTimeout(tapTimer);
        tapTimer = undefined;
        return go("double", ev);
      }
      tapTimer = setTimeout(() => {
        tapTimer = undefined;
        go("tap", ev);
      }, DOUBLE_MS);
    });
  }
  if (has("hold") || has("swipe-left") || has("swipe-right")) {
    if (has("swipe-left") || has("swipe-right")) node.setAttribute?.("style", `${node.getAttribute?.("style") ?? ""};touch-action:pan-y`);
    const stop = () => {
      if (holdTimer !== undefined) clearTimeout(holdTimer);
      holdTimer = undefined;
    };
    node.addEventListener("pointerdown", (ev: Event) => {
      const p = ev as PointerEvent;
      start = { x: p.clientX, y: p.clientY };
      held = false;
      if (has("hold"))
        holdTimer = setTimeout(() => {
          holdTimer = undefined;
          held = true;
          go("hold", ev);
        }, HOLD_MS);
    });
    node.addEventListener("pointermove", (ev: Event) => {
      const p = ev as PointerEvent;
      if (start && Math.hypot(p.clientX - start.x, p.clientY - start.y) > 10) stop();
    });
    node.addEventListener("pointerup", (ev: Event) => {
      stop();
      const p = ev as PointerEvent;
      if (!start) return;
      const dx = p.clientX - start.x;
      const dy = p.clientY - start.y;
      start = null;
      if (Math.abs(dx) >= SWIPE_PX && Math.abs(dx) > Math.abs(dy) * 2) {
        held = true; // no tap after a swipe
        go(dx < 0 ? "swipe-left" : "swipe-right", ev);
      }
    });
    node.addEventListener("pointercancel", () => {
      stop();
      start = null;
    });
    if (has("hold")) node.addEventListener("contextmenu", (ev: Event) => ev.preventDefault());
  }
  if (has("hover"))
    node.addEventListener("pointerenter", (ev: Event) => {
      if ((ev as PointerEvent).pointerType !== "touch") go("hover", ev);
    });
}
