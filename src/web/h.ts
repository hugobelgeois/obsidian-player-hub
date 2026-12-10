/** `ctx.h`: makes DOM elements. No Svelte here, so Obsidian (the layout editor's live view) can use it too. */

type Child = Node | string | number | false | null | undefined | Child[];

/**
 * Makes an element: h("button", { class: "ph-btn", text: "Go", onclick: () => … }, ...children).
 * Props: class, text, html (markup), style (text), on<event> handlers, anything else is an attribute.
 * Falsy children are skipped, arrays are flattened.
 */
export function h(tag: string, props: Record<string, unknown> | null = {}, ...children: Child[]): HTMLElement {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props ?? {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k === "class") el.className = String(v);
    else if (k === "text") el.textContent = String(v);
    else if (k === "html") el.innerHTML = String(v);
    else if (k === "style") el.setAttribute("style", String(v));
    else if (k.startsWith("on") && typeof v === "function") el.addEventListener(k.slice(2), v as EventListener);
    else el.setAttribute(k, v === true ? "" : String(v));
  }
  const add = (c: Child) => {
    if (Array.isArray(c)) c.forEach(add);
    else if (c instanceof Node) el.append(c);
    else if (c !== null && c !== undefined && c !== false) el.append(String(c));
  };
  children.forEach(add);
  return el;
}
