/**
 * Drag and drop that works with fingers: press and hold an item (or drag it with the mouse),
 * then drop it on an element with `data-drop="<target id>"`. Valid targets light up.
 */

export interface DragOptions<S> {
  source: () => S;
  /** Text shown under the finger. */
  label: () => string;
  canDrop: (source: S, target: string) => boolean;
  onDrop: (source: S, target: string) => void;
}

const HOLD_MS = 320;
const SLOP = 10;
let lastDragEnd = 0;

/** True right after a drag, so the swipe and tap handlers can ignore that gesture. */
export function dragJustEnded(): boolean {
  return Date.now() - lastDragEnd < 400;
}

export function draggable<S>(node: HTMLElement, opts: DragOptions<S>) {
  let o = opts;
  let timer: number | undefined;
  let start: { x: number; y: number } | null = null;
  let active = false;
  let ghost: HTMLElement | null = null;
  let source: S;
  let targets: { el: HTMLElement; id: string; ok: boolean }[] = [];
  let hover: { el: HTMLElement; id: string; ok: boolean } | null = null;
  let pointer = { x: 0, y: 0 };
  let raf = 0;

  function begin() {
    active = true;
    source = o.source();
    navigator.vibrate?.(15);
    node.classList.add("ph-dragging-src");
    document.body.classList.add("ph-dragging");
    ghost = document.body.appendChild(document.createElement("div"));
    ghost.className = "ph-drag-ghost";
    ghost.textContent = o.label();
    targets = [...document.querySelectorAll<HTMLElement>("[data-drop]")].map((el) => {
      const id = el.dataset.drop!;
      const ok = o.canDrop(source, id);
      el.classList.add(ok ? "ph-drop-ok" : "ph-drop-no");
      return { el, id, ok };
    });
    place();
    raf = requestAnimationFrame(autoScroll);
  }

  /** Scrolls when the finger is near the top or bottom of the screen. */
  function autoScroll() {
    if (!active) return;
    const edge = 90;
    const y = pointer.y;
    if (y < edge) window.scrollBy(0, -Math.ceil((edge - y) / 6));
    else if (y > window.innerHeight - edge - 60) window.scrollBy(0, Math.ceil((y - (window.innerHeight - edge - 60)) / 6));
    findHover();
    raf = requestAnimationFrame(autoScroll);
  }

  function place() {
    if (ghost) ghost.style.transform = `translate(${pointer.x - 20}px, ${pointer.y - 52}px)`;
  }

  function findHover() {
    const el = document.elementFromPoint(pointer.x, pointer.y)?.closest<HTMLElement>("[data-drop]") ?? null;
    const t = el ? (targets.find((x) => x.el === el) ?? null) : null;
    if (t === hover) return;
    hover?.el.classList.remove("ph-drop-hover");
    hover = t;
    if (hover?.ok) hover.el.classList.add("ph-drop-hover");
  }

  function finish(drop: boolean) {
    window.clearTimeout(timer);
    timer = undefined;
    start = null;
    if (!active) return;
    active = false;
    cancelAnimationFrame(raf);
    lastDragEnd = Date.now();
    node.classList.remove("ph-dragging-src");
    document.body.classList.remove("ph-dragging");
    ghost?.remove();
    ghost = null;
    for (const t of targets) t.el.classList.remove("ph-drop-ok", "ph-drop-no", "ph-drop-hover");
    const target = hover;
    hover = null;
    targets = [];
    if (drop && target?.ok) o.onDrop(source, target.id);
  }

  // ---------- touch ----------
  function touchstart(e: TouchEvent) {
    if (e.touches.length !== 1) return finish(false);
    const t = e.touches[0];
    start = { x: t.clientX, y: t.clientY };
    pointer = { ...start };
    timer = window.setTimeout(begin, HOLD_MS);
  }
  function touchmove(e: TouchEvent) {
    const t = e.touches[0];
    pointer = { x: t.clientX, y: t.clientY };
    if (!active) {
      // Moving before the hold: it's a scroll or a swipe, not a drag.
      if (start && Math.hypot(pointer.x - start.x, pointer.y - start.y) > SLOP) finish(false);
      return;
    }
    e.preventDefault();
    place();
    findHover();
  }
  function touchend(e: TouchEvent) {
    if (active) e.preventDefault();
    finish(true);
  }

  // ---------- mouse ----------
  function mousedown(e: MouseEvent) {
    if (e.button !== 0) return;
    start = { x: e.clientX, y: e.clientY };
    pointer = { ...start };
    timer = window.setTimeout(begin, HOLD_MS);
    window.addEventListener("mousemove", mousemove);
    window.addEventListener("mouseup", mouseup, { once: true });
  }
  function mousemove(e: MouseEvent) {
    pointer = { x: e.clientX, y: e.clientY };
    if (!active && start && Math.hypot(pointer.x - start.x, pointer.y - start.y) > SLOP) {
      window.clearTimeout(timer);
      begin();
    }
    if (active) {
      e.preventDefault();
      place();
      findHover();
    }
  }
  function mouseup() {
    window.removeEventListener("mousemove", mousemove);
    finish(true);
  }

  /** A click right after a drag is not a tap. */
  function click(e: MouseEvent) {
    if (dragJustEnded()) {
      e.preventDefault();
      e.stopImmediatePropagation();
    }
  }
  const nomenu = (e: Event) => e.preventDefault();

  node.addEventListener("touchstart", touchstart, { passive: true });
  node.addEventListener("touchmove", touchmove, { passive: false });
  node.addEventListener("touchend", touchend);
  node.addEventListener("touchcancel", () => finish(false));
  node.addEventListener("mousedown", mousedown);
  node.addEventListener("click", click, true);
  node.addEventListener("contextmenu", nomenu);
  node.classList.add("ph-draggable");

  return {
    update(next: DragOptions<S>) {
      o = next;
    },
    destroy() {
      finish(false);
      node.removeEventListener("touchstart", touchstart);
      node.removeEventListener("touchmove", touchmove);
      node.removeEventListener("touchend", touchend);
      node.removeEventListener("mousedown", mousedown);
      node.removeEventListener("click", click, true);
      node.removeEventListener("contextmenu", nomenu);
      window.removeEventListener("mousemove", mousemove);
    },
  };
}
