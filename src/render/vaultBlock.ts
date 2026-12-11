/**
 * Code blocks drawn in notes by global elements (`LayoutElement.vaultBlocks`): the element is drawn
 * in Obsidian as on the phone (the same renderer, the phone's CSS scoped to `.ph-vault`), alone in a
 * part reading nothing; its data source (those languages) reads the block drawn (`ctx.block`).
 * Actions run as the DM (player null); [[links]] open notes.
 */
import { MarkdownRenderChild, Modal, Notice, Setting, TFile, type App, type MarkdownPostProcessorContext } from "obsidian";
import { elementLangs, type LayoutElement, type LayoutPart } from "../layout/model";
import { globalElementName } from "../layout/globals";
import { renderPart, type BaseCtx } from "../web/layout/render";
import { h } from "../web/h";
import { scopeCss } from "../ui/scopeCss";
import type { Hub } from "../hub";
import type { Scripts } from "../scripts/runtime";
import type { SheetOptions, SheetValues } from "../web/types";
import PHONE_CSS from "../web/app.css?raw";

const SCOPE = ".ph-vault";
const STYLE_ID = "player-hub-vault-css";
/** In a note, the block follows the note's font and background (not the phone page's). */
const VAULT_CSS = `${SCOPE} { background: none; font-size: inherit; min-height: 0; margin: 0 0 var(--p-spacing, 1em); }`;

/** The global element drawing code blocks of this language, if any. */
export function elementFor(els: LayoutElement[], lang: string): LayoutElement | undefined {
  return els.find((e) => elementLangs(e).includes(lang));
}

/** The languages global elements draw. */
export function elementBlockLangs(els: LayoutElement[]): string[] {
  return [...new Set(els.flatMap(elementLangs))];
}

/** The part a code block is drawn with: the global element alone, reading nothing itself. */
export function blockPart(e: LayoutElement): LayoutPart {
  return { id: `vault-${e.id}`, name: globalElementName(e), source: "none", elements: [e] };
}

let styleText = "";
/** The phone's CSS and the global CSS, scoped to blocks in notes (one <style>, changed when the global CSS is). */
function ensureStyle(globalCss: string) {
  const text = [scopeCss(PHONE_CSS, SCOPE), VAULT_CSS, scopeCss(globalCss, SCOPE)].join("\n");
  let el = activeDocument.getElementById(STYLE_ID);
  if (!el) {
    el = activeDocument.head.createEl("style", { attr: { id: STYLE_ID } });
    styleText = "";
  }
  if (styleText !== text) el.textContent = styleText = text;
}

/** Takes the style away (plugin unloaded). */
export function removeVaultStyle() {
  activeDocument.getElementById(STYLE_ID)?.remove();
  styleText = "";
}

/** What tabs and lists remember (open tab…), per note and part, while Obsidian runs. */
const stores = new Map<string, Map<string, unknown>>();

export class PartBlock extends MarkdownRenderChild {
  private drawing = false;
  private again = false;
  private cleanup: (() => void) | null = null;

  constructor(
    el: HTMLElement,
    private hub: Hub,
    private scripts: Scripts,
    private lang: string,
    private source: string,
    private ctx: MarkdownPostProcessorContext,
  ) {
    super(el);
  }

  onload() {
    const redraw = () => void this.draw();
    for (const ev of ["session", "changed", "scripts"]) this.registerEvent(this.hub.on(ev, redraw));
    void this.draw();
  }

  onunload() {
    this.stop();
  }

  private stop() {
    try {
      this.cleanup?.();
    } catch (e) {
      console.error(e);
    }
    this.cleanup = null;
  }

  /** Draws off-screen, then swaps: the block doesn't flicker while its data comes. */
  private async draw() {
    if (this.drawing) {
      this.again = true;
      return;
    }
    this.drawing = true;
    try {
      const next = createDiv({ cls: "ph-vault player-hub-vault-block" });
      let done: (() => void) | null = null;
      const g = elementFor(this.hub.settings.globalElements, this.lang);
      const part = g ? blockPart(g) : null;
      if (!part) next.createDiv({ cls: "player-hub-muted", text: `No global element draws "${this.lang}" blocks any more (Settings → Parts).` });
      else {
        ensureStyle(this.hub.settings.globalCss);
        try {
          done = await this.render(part, next);
        } catch (e) {
          next.createDiv({ cls: "player-hub-error", text: `${part.name}: ${(e as Error).message}` });
          console.error(e);
        }
      }
      this.stop();
      this.cleanup = done;
      this.containerEl.replaceChildren(next);
    } finally {
      this.drawing = false;
      if (this.again) {
        this.again = false;
        void this.draw();
      }
    }
  }

  private async render(part: LayoutPart, root: HTMLElement): Promise<() => void> {
    const app = this.hub.app;
    const path = this.ctx.sourcePath;
    const fence = "`".repeat(Math.max(3, ...[...this.source.matchAll(/`{3,}/g)].map((m) => m[0].length + 1)));
    let markdown = `${fence}${this.lang}\n${this.source}\n${fence}`;
    const partStyle = root.createEl("style");
    const key = `${path}|${part.id}`;
    const store = stores.get(key) ?? new Map<string, unknown>();
    stores.set(key, store);
    // [[links]] (and Link actions, which tap a hidden one) open notes.
    root.addEventListener("click", (ev) => {
      const a = (ev.target as HTMLElement).closest<HTMLElement>("a[data-ph-link]");
      if (!a) return;
      ev.preventDefault();
      ev.stopPropagation();
      void app.workspace.openLinkText(a.dataset.phLink ?? "", a.dataset.phFrom || path, ev.ctrlKey || ev.metaKey);
    });
    const call = async (name: string, args?: unknown) => {
      try {
        const r = await this.scripts.call(name, args ?? {}, null);
        const msg = (r.result as { message?: unknown } | null)?.message;
        if (typeof msg === "string" && msg) new Notice(msg);
        return r.result;
      } catch (e) {
        new Notice((e as Error).message);
        throw e;
      } finally {
        // What an action changed shows at once.
        void this.draw();
      }
    };
    const body = root.createDiv();
    const ctx: BaseCtx = {
      h: h as BaseCtx["h"],
      ui: {
        text: (el: HTMLElement, html?: string) => {
          if (html !== undefined) el.innerHTML = html;
        },
        sheet: (o: unknown) => new SheetModal(app, o as SheetOptions).open(),
        style: (css: string) => {
          partStyle.textContent += "\n" + scopeCss(css, SCOPE);
        },
        draggable: () => {},
        dropTarget: () => {},
        pickPlayer: () => new Notice("Opens on the phone."),
      } as BaseCtx["ui"],
      get markdown() {
        return markdown;
      },
      note: path,
      tab: "",
      editable: true,
      store: { get: (k: string) => store.get(k) ?? null, set: (k: string, v: unknown) => void store.set(k, v) },
      get: async (name: string, args?: unknown) => (await this.scripts.call(name, args ?? {}, null)).result,
      call,
      redraw: () => void this.draw(),
      setMarkdown: (text: string) => {
        markdown = String(text);
      },
      // An editable field: the block's new YAML goes back into the note.
      save: async () => {
        const inner = markdown.replace(/^`{3,}[^\n]*\n/, "").replace(/\n?`{3,}\s*$/, "");
        await this.save(inner);
      },
      toast: (t: string) => new Notice(String(t)),
      roll: () => null,
      block: { lang: this.lang, note: path, source: this.source },
    };
    const fileUrl = (link: string) => {
      const f = app.metadataCache.getFirstLinkpathDest(link, path);
      return f ? app.vault.getResourcePath(f) : link;
    };
    return renderPart(part, body, ctx, fileUrl);
  }

  /** Replaces the block's text in its note. */
  private async save(text: string) {
    const info = this.ctx.getSectionInfo(this.containerEl);
    const f = this.hub.app.vault.getAbstractFileByPath(this.ctx.sourcePath);
    if (!info || !(f instanceof TFile)) throw new Error("This block can't be saved from here.");
    await this.hub.app.vault.process(f, (t) => {
      const lines = t.split("\n");
      const body = text.replace(/\n$/, "");
      lines.splice(info.lineStart + 1, info.lineEnd - info.lineStart - 1, ...(body ? body.split("\n") : []));
      return lines.join("\n");
    });
  }
}

/** `ctx.ui.sheet` in a note: a window with the sheet's fields and buttons. */
class SheetModal extends Modal {
  constructor(
    app: App,
    private o: SheetOptions,
  ) {
    super(app);
  }

  onOpen() {
    const o = this.o;
    this.titleEl.setText(o.title ?? "");
    const el = this.contentEl;
    if (o.text) el.createDiv({ cls: "setting-item-description", text: o.text });
    for (const [label, v] of o.fields ?? []) if (v !== undefined && v !== null && v !== "") new Setting(el).setName(label).setDesc(String(v));
    const values: SheetValues = {};
    for (const i of o.inputs ?? []) {
      values[i.key] = i.value ?? null;
      new Setting(el).setName(i.label ?? "").addText((t) => {
        if (i.type !== "text") t.inputEl.type = "number";
        if (i.min !== undefined) t.inputEl.min = String(i.min);
        if (i.max !== undefined) t.inputEl.max = String(i.max);
        t.setValue(i.value === undefined ? "" : String(i.value)).onChange((v) => {
          values[i.key] = i.type === "text" ? v : Number(v);
          refresh();
        });
      });
    }
    const row = new Setting(el);
    const buttons: { a: NonNullable<SheetOptions["actions"]>[number]; b: HTMLButtonElement }[] = [];
    for (const a of o.actions ?? [])
      row.addButton((b) => {
        b.setButtonText(a.label).onClick(async () => {
          try {
            await a.run(values);
            this.close();
          } catch (e) {
            new Notice((e as Error).message);
          }
        });
        if (a.cta) b.setCta();
        buttons.push({ a, b: b.buttonEl });
      });
    const refresh = () => buttons.forEach(({ a, b }) => (b.disabled = !!a.ready && !a.ready(values)));
    refresh();
    for (const n of o.notes ?? []) if (n) el.createDiv({ cls: "setting-item-description", text: n });
  }

  onClose() {
    this.contentEl.empty();
  }
}
