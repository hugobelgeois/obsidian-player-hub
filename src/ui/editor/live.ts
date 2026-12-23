/** The middle column's live view: the tab drawn as on the phone (renderPart), elements selected and dropped on. */
import { Component, MarkdownRenderer, Notice } from "obsidian";
import { ELEMENT_TYPES, allElements, type LayoutElement, type LayoutPart } from "../../layout/model";
import { tabPieces } from "../../vault/pieces";
import { renderPart, type BaseCtx } from "../../web/layout/render";
import { scopeCss } from "../scopeCss";
import { obsidianBase, vaultFileUrl } from "../../render/obsidianCtx";
import PHONE_CSS from "../../web/app.css?raw";
import type { LayoutEditor, PreviewSource } from "../LayoutEditor";
import { isInside } from "./helpers";
import { bindDropped } from "./palette";
import { dropBeside, dropZone, dropZoneOf } from "./tree";
import { canLink, editorLinks, linkCarried, linkDropped } from "./links";

/** Draws the tab as on the phone when the layout or the note changed; otherwise only marks the selection. */
export function drawLive(ed: LayoutEditor) {
  // (the layout's version: changed() counts every change)
  const key = `${ed.version}\n${ed.liveNote ?? ""}`;
  if (key === ed.liveKey) return markLive(ed);
  ed.liveKey = key;
  window.clearTimeout(ed.liveTimer);
  // Typing in the inspector: draw once it pauses.
  ed.liveTimer = window.setTimeout(() => void renderLive(ed), ed.treeEl.hasChildNodes() ? 250 : 0);
}

export function stopLive(ed: LayoutEditor) {
  try {
    ed.liveCleanup?.();
  } catch (e) {
    console.error(e);
  }
  ed.liveCleanup = null;
}

async function renderLive(ed: LayoutEditor) {
  const gen = ++ed.liveGen;
  const pv = ed.o.preview;
  const root = createDiv({ cls: "phle-preview" });
  const style = root.createEl("style");
  style.textContent = scopeCss(PHONE_CSS, ".phle-preview") + "\n" + scopeCss(pv?.globalCss ?? "", ".phle-preview");
  // Parts' own CSS, before the global CSS so that it still wins.
  const partStyle = createEl("style");
  root.insertBefore(partStyle, style);
  const cleanups: (() => void)[] = [];
  if (!pv || !ed.liveNote) root.createDiv({ cls: "phle-hint", text: "No note to draw this tab with: this page's folder has no notes." });
  const src = await liveSource(ed);
  if (pv && ed.liveNote) {
    if (!src) root.createDiv({ cls: "phle-hint", text: "This note has no such tab: the parts are drawn without its text." });
  }
  const markdown = src?.markdown ?? "";
  /** Draws markdown of the note into `el` as Obsidian does (undone with the live view). */
  const renderInto = (md: string, el: HTMLElement) => {
    const c = new Component();
    c.load();
    cleanups.push(() => c.unload());
    return MarkdownRenderer.render(ed.app, md, el, src?.path ?? "", c);
  };
  /** The tab's pieces by ref ("table:1"), found once when a Note text shows one. */
  let pieces: Map<string, string> | null = null;
  const store = new Map<string, unknown>();
  // Every element of the layout by id, with the one holding it (drawn nodes are mapped back through it).
  const index = indexElements(ed.parts);
  if (!ed.parts.length) root.createDiv({ cls: "phle-hint", text: "No parts: the tab shows its text as in the vault. Add a part from the list view." });
  for (const part of ed.parts) {
    const box = root.createDiv({ cls: "phle-pv-part", attr: { "data-phle-part": part.id } });
    const head = box.createDiv({ cls: "phle-pv-head", text: part.name || "(unnamed part)" });
    head.onclick = (ev) => {
      ev.stopPropagation();
      ed.select({ part, el: null });
    };
    dropZone(ed, head, (moved) => part.elements.unshift(moved), part);
    const body = box.createDiv({ cls: "phle-pv-body" });
    const ctx: BaseCtx = {
      ...obsidianBase({
        text: (el: HTMLElement, html?: string) => {
          if (html !== undefined) {
            el.innerHTML = html;
            return;
          }
          el.addClass("markdown-rendered");
          void renderInto(src?.text ?? "", el);
        },
        sheet: () => new Notice("Sheets open on the phone."),
        style: partStyle,
        scope: ".phle-preview",
      }),
      markdown,
      note: src?.path ?? "",
      tab: "",
      editable: src?.editable ?? false,
      store: { get: (k: string) => store.get(k), set: (k: string, v: unknown) => void store.set(k, v) },
      get: (name: string, args?: unknown) => pv!.get(name, args ?? {}, src?.player ?? null),
      call: async () => {
        new Notice("Actions don't run in the live view.");
        return null;
      },
      redraw: () => {
        ed.liveKey = "";
        drawLive(ed);
      },
      setMarkdown: () => {},
      save: async () => {},
      noActions: true,
      block: src?.block,
      onElement: (e: LayoutElement, node: HTMLElement) => hookLive(ed, part, e, node, index),
    };
    try {
      const fileUrl = vaultFileUrl(ed.app, src?.path ?? "");
      // Note text showing one piece: rendered here, as the server does for the phone.
      const shown = structuredClone(part);
      for (const e of allElements(shown.elements)) {
        if (e.type !== "note" || !e.piece) continue;
        if (!src) continue;
        pieces ??= new Map(tabPieces(src.tabText).map((x) => [x.ref, x.markdown]));
        const md = pieces.get(e.piece);
        if (md === undefined) continue;
        const div = createDiv();
        await renderInto(md, div);
        e.html = div.innerHTML;
      }
      cleanups.push(await renderPart(shown, body, ctx, fileUrl));
    } catch (e) {
      body.createDiv({ cls: "phle-error", text: (e as Error).message });
    }
    if (!body.hasChildNodes())
      body.createDiv({
        cls: "phle-hint",
        text: part.ownOnly && !src?.editable ? "Nothing shown: only on the player's own note." : "Nothing shown with this note (its data, or Show when).",
      });
    const end = box.createDiv({ cls: "phle-end" });
    dropZone(ed, end, (moved) => part.elements.push(moved), part);
  }
  if (gen !== ed.liveGen || ed.mode !== "live") {
    for (const f of cleanups) f();
    return;
  }
  // Clicks select (Shift and Ctrl as in the list); tabs and collapses still open.
  root.addEventListener(
    "click",
    (ev) => {
      const t = ev.target as HTMLElement;
      const node = t.closest<HTMLElement>("[data-phle-id]");
      if (!node || !root.contains(node)) return;
      const found = index.byId.get(node.dataset.phleId!);
      if (found) ed.clickRow(ev, found.part, found.e);
      if (t.closest(".ph-tabs, summary")) return;
      ev.preventDefault();
      ev.stopPropagation();
    },
    true,
  );
  stopLive(ed);
  ed.liveCleanup = () => cleanups.forEach((f) => f());
  ed.treeEl.replaceChildren(root);
  markLive(ed);
}

/** The note the live view draws (read once; ↻ reads it again). */
export async function liveSource(ed: LayoutEditor): Promise<PreviewSource | null> {
  const pv = ed.o.preview;
  if (!pv || !ed.liveNote) return null;
  if (!ed.liveData.has(ed.liveNote)) ed.liveData.set(ed.liveNote, await pv.load(ed.liveNote).catch(() => null));
  return ed.liveData.get(ed.liveNote) ?? null;
}

/** Where an element is in the layout: its part, and the element holding it (none at the top of the part). */
interface Indexed {
  part: LayoutPart;
  e: LayoutElement;
}

/** The layout's elements by id (the first use), and in each part the element holding each one (none at the top). */
interface LiveIndex {
  byId: Map<string, Indexed>;
  parents: Map<LayoutPart, Map<LayoutElement, LayoutElement | undefined>>;
}

function indexElements(parts: LayoutPart[]): LiveIndex {
  const byId = new Map<string, Indexed>();
  const parents = new Map<LayoutPart, Map<LayoutElement, LayoutElement | undefined>>();
  for (const part of parts) {
    const inPart = new Map<LayoutElement, LayoutElement | undefined>();
    parents.set(part, inPart);
    const walk = (list: LayoutElement[], parent?: LayoutElement) => {
      for (const e of list) {
        if (!byId.has(e.id)) byId.set(e.id, { part, e });
        if (!inPart.has(e)) inPart.set(e, parent);
        if (e.children) walk(e.children, e);
      }
    };
    walk(part.elements);
  }
  return { byId, parents };
}

/** Marks the selected elements and part in the live view, and what actions link to the selection. */
function markLive(ed: LayoutEditor) {
  const ids = new Set(ed.selected().map((e) => e.id));
  const selId = ed.sel?.el?.id ?? (ed.sel ? ed.sel.part.id : undefined);
  const linked = (selId && editorLinks(ed).get(selId)) || new Set<string>();
  for (const n of Array.from(ed.treeEl.querySelectorAll<HTMLElement>("[data-phle-id]"))) {
    n.toggleClass("phle-pv-selected", ids.has(n.dataset.phleId!));
    n.toggleClass("phle-pv-linked", linked.has(n.dataset.phleId!));
  }
  const part = ed.sel && !ed.sel.el ? ed.sel.part.id : null;
  for (const n of Array.from(ed.treeEl.querySelectorAll<HTMLElement>("[data-phle-part]"))) n.toggleClass("is-selected", n.dataset.phlePart === part);
}

/** A drawn element of the live view: dragged, and dropped on (before, after, or inside a container). */
function hookLive(ed: LayoutEditor, part: LayoutPart, drawn: LayoutElement, node: HTMLElement, index: LiveIndex) {
  // The part is drawn from a copy: changes go to the layout's own element.
  const e = index.byId.get(drawn.id)?.e ?? drawn;
  node.dataset.phleId = e.id;
  node.draggable = true;
  const info = ELEMENT_TYPES[e.type];
  // (a global element also in another part: its holder in this one)
  const parentEl = index.parents.get(part)?.get(e);
  // In a row, before and after are left and right.
  const across = parentEl?.type === "row";
  node.addEventListener("dragstart", (ev) => {
    ev.stopPropagation();
    ed.dragging = { id: e.id };
    ev.dataTransfer?.setData("text/plain", e.id);
  });
  node.addEventListener("dragend", () => (ed.dragging = null));
  // Hovered: what actions link to it lights up.
  node.addEventListener("mouseover", (ev) => {
    ev.stopPropagation();
    const linked = editorLinks(ed).get(e.id);
    for (const n of Array.from(ed.treeEl.querySelectorAll<HTMLElement>("[data-phle-id]"))) n.toggleClass("phle-pv-hover-linked", !!linked?.has(n.dataset.phleId!));
  });
  node.addEventListener("mouseleave", () => {
    for (const n of Array.from(ed.treeEl.querySelectorAll<HTMLElement>(".phle-pv-hover-linked"))) n.removeClass("phle-pv-hover-linked");
  });
  const zone = (ev: DragEvent) => dropZoneOf(node, ev, info.container, across);
  const clear = () => node.removeClass("phle-drop-before", "phle-drop-after", "phle-drop-inside", "phle-drop-across", "phle-drop-link");
  node.addEventListener("dragover", (ev) => {
    if (linkCarried(ed)) {
      if (!canLink(ed, part, e)) return;
      ev.preventDefault();
      ev.stopPropagation();
      node.addClass("phle-drop-link");
      return;
    }
    if (!ed.dragging || ("id" in ed.dragging && (ed.dragging.id === e.id || isInside(e, ed.dragging.id)))) return;
    ev.preventDefault();
    ev.stopPropagation();
    clear();
    node.addClass(`phle-drop-${zone(ev)}`);
    if (across) node.addClass("phle-drop-across");
  });
  node.addEventListener("dragleave", (ev) => {
    if (!node.contains(ev.relatedTarget as Node)) clear();
  });
  node.addEventListener("drop", (ev) => {
    if (!ed.dragging) return;
    ev.preventDefault();
    ev.stopPropagation();
    clear();
    if (linkCarried(ed)) return linkDropped(ed, part, e, ev);
    if (bindDropped(ed, part, e)) return;
    dropBeside(ed, part, e, zone(ev));
  });
}
