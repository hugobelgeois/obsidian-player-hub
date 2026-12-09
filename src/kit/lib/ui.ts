/** Small helpers for block views (drawn in Obsidian's notes). */

/** Shows an error in place of the block. */
export function showError(el: HTMLElement, msg: string) {
  el.empty();
  el.createDiv({ cls: "player-hub-error", text: msg });
}

/** A link to a note that opens it in Obsidian (plain text when there is no target). */
export function noteLink(el: HTMLElement, text: string, target: string | undefined, sourcePath: string) {
  if (!target) {
    el.appendText(text);
    return;
  }
  const a = el.createEl("a", { cls: "internal-link", text, href: target });
  a.dataset.href = target;
  a.addEventListener("click", (e) => {
    e.preventDefault();
    void hub.app.workspace.openLinkText(target, sourcePath, e.ctrlKey || e.metaKey);
  });
}

/** A block's box with its title line; returns the box and its head. */
export function box(el: HTMLElement, title: string, muted?: string) {
  const b = el.createDiv({ cls: "player-hub-block" });
  const head = b.createDiv({ cls: "player-hub-head" });
  head.createSpan({ cls: "player-hub-title", text: title });
  if (muted) head.createSpan({ cls: "player-hub-muted", text: muted });
  return { box: b, head };
}

/** A table with these column titles; returns its body. */
export function table(el: HTMLElement, columns: string[]): HTMLElement {
  const t = el.createEl("table", { cls: "player-hub-table" });
  const hr = t.createEl("thead").createEl("tr");
  for (const c of columns) hr.createEl("th", { text: c });
  return t.createEl("tbody");
}

/** Runs an action as the DM, showing its message (or error) as a notice. */
export async function dmCall(name: string, args?: unknown): Promise<unknown> {
  try {
    const r = await hub.call(name, args, null);
    const msg = (r as { message?: unknown } | null)?.message;
    if (typeof msg === "string") hub.notice(msg);
    return r;
  } catch (e) {
    hub.notice((e as Error).message);
    return undefined;
  }
}
