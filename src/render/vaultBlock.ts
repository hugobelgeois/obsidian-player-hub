/**
 * Code blocks drawn in notes by global elements (`LayoutElement.vaultBlocks`): the element is drawn
 * in Obsidian as on the phone (the same renderer, the phone's CSS scoped to `.ph-vault`), alone in a
 * part reading nothing; its data source (those languages) reads the block drawn (`ctx.block`).
 * Actions run as the DM (player null); [[links]] open notes.
 */
import { MarkdownRenderChild, Modal, Notice, Setting, TFile, type App, type MarkdownPostProcessorContext } from "obsidian";
import { BLOCKS_ACTION, LANGS_ACTION, elementLangs, type LayoutElement, type LayoutPart } from "../layout/model";
import { globalElementName } from "../layout/globals";
import { callShowing, menuPart, renderPart, type BaseCtx } from "../web/layout/render";
import { fill, type Scope } from "../layout/expr";
import { scopeCss } from "../ui/scopeCss";
import type { Hub } from "../hub";
import type { Scripts } from "../scripts/runtime";
import type { SheetOptions, SheetValues } from "../web/types";
import PHONE_CSS from "../web/app.css?raw";
import { fenced, findBlocks } from "../vault/markdown";
import { obsidianBase, vaultFileUrl } from "./obsidianCtx";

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

/** The global CSS the style was made with (null: none made). */
let styleFor: string | null = null;
/** The phone's CSS and the global CSS, scoped to blocks in notes (one <style>, changed when the global CSS is). */
function ensureStyle(globalCss: string) {
  let el = activeDocument.getElementById(STYLE_ID);
  if (el && styleFor === globalCss) return;
  el ??= activeDocument.head.createEl("style", { attr: { id: STYLE_ID } });
  el.textContent = [scopeCss(PHONE_CSS, SCOPE), VAULT_CSS, scopeCss(globalCss, SCOPE)].join("\n");
  styleFor = globalCss;
}

/** Takes the style away (plugin unloaded). */
export function removeVaultStyle() {
  activeDocument.getElementById(STYLE_ID)?.remove();
  styleFor = null;
}

/** What tabs and lists remember (open tab…), per note and part, while Obsidian runs. */
const stores = new Map<string, Map<string, unknown>>();

/**
 * A code block of a note drawn by the plugin: drawn off-screen, then swapped in (no flicker while
 * its data comes), one drawing at a time (a redraw asked meanwhile runs once after). Drawn again
 * when the session or the scripts change, and when notes change (`needsRedraw`).
 */
export abstract class DrawnBlock extends MarkdownRenderChild {
  private drawing = false;
  private again = false;

  constructor(
    el: HTMLElement,
    protected hub: Hub,
    protected scripts: Scripts,
    protected lang: string,
    protected source: string,
    protected ctx: MarkdownPostProcessorContext,
  ) {
    super(el);
  }

  onload() {
    const redraw = () => void this.draw();
    for (const ev of ["session", "scripts"]) this.registerEvent(this.hub.on(ev, redraw));
    this.registerEvent(
      this.hub.on("changed", (changed: unknown) => {
        if (this.needsRedraw(Array.isArray(changed) ? (changed as string[]) : null)) void this.draw();
      }),
    );
    void this.draw();
  }

  /** Whether these notes changing (null: unknown which) may change what it shows. */
  protected needsRedraw(_paths: string[] | null): boolean {
    return true;
  }

  /** Draws it into the block (off-screen first). */
  protected abstract paint(): Promise<void>;

  protected async draw() {
    if (this.drawing) {
      this.again = true;
      return;
    }
    this.drawing = true;
    try {
      await this.paint();
    } finally {
      this.drawing = false;
      if (this.again) {
        this.again = false;
        void this.draw();
      }
    }
  }

  /** Replaces the block's text in its note. */
  protected async save(text: string) {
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

/** A code block drawn by a global element (the phone's renderer, see the top of this file). */
export class PartBlock extends DrawnBlock {
  private cleanup: (() => void) | null = null;
  /** Notes the last drawing read through its calls; null: it may depend on any note (a list of the vault's blocks…). */
  private reads: Set<string> | null = new Set();

  /** Drawn again only when it read one of the changed notes (as on the phone, see web/calls.ts). */
  protected needsRedraw(paths: string[] | null): boolean {
    const reads = this.reads;
    return !paths || !reads || paths.some((p) => p === this.ctx.sourcePath || reads.has(p));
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

  protected async paint() {
    const next = createDiv({ cls: "ph-vault player-hub-vault-block" });
    let done: (() => void) | null = null;
    const reads = new Set<string>();
    let readsAll = false;
    const g = elementFor(this.hub.settings.globalElements, this.lang);
    const part = g ? blockPart(g) : null;
    if (!part) next.createDiv({ cls: "player-hub-muted", text: `No global element draws "${this.lang}" blocks any more (Settings → Parts).` });
    else {
      ensureStyle(this.hub.settings.globalCss);
      try {
        done = await this.render(part, next, (name, args, r) => {
          for (const p of r) reads.add(p);
          // Lists of the vault's code blocks change when any note gains or loses one.
          if (name === LANGS_ACTION || (name === BLOCKS_ACTION && (args as { from?: string } | null)?.from === "notes")) readsAll = true;
        });
      } catch (e) {
        next.createDiv({ cls: "player-hub-error", text: `${part.name}: ${(e as Error).message}` });
        console.error(e);
      }
    }
    this.stop();
    this.cleanup = done;
    this.reads = readsAll ? null : reads;
    this.containerEl.replaceChildren(next);
  }

  /** `onRead`: each call's name, arguments and the notes it read. */
  private async render(part: LayoutPart, root: HTMLElement, onRead: (name: string, args: unknown, reads: string[]) => void): Promise<() => void> {
    const app = this.hub.app;
    const path = this.ctx.sourcePath;
    let markdown = fenced(this.lang, this.source);
    const partStyle = root.createEl("style");
    const key = `${path}|${part.id}`;
    // [[links]] (and Link actions, which tap a hidden one) open notes.
    root.addEventListener("click", (ev) => {
      const a = (ev.target as HTMLElement).closest<HTMLElement>("a[data-ph-link]");
      if (!a) return;
      ev.preventDefault();
      ev.stopPropagation();
      void app.workspace.openLinkText(a.dataset.phLink ?? "", a.dataset.phFrom || path, ev.ctrlKey || ev.metaKey);
    });
    /** Runs a call as the DM; what it read is reported. */
    const ask = async (name: string, args?: unknown) => {
      const r = await this.scripts.call(name, args ?? {}, null);
      onRead(name, args, r.reads);
      return r.result;
    };
    const call = async (name: string, args?: unknown) => {
      try {
        return await callShowing(() => ask(name, args), (text) => new Notice(text));
      } finally {
        // What an action changed shows at once.
        void this.draw();
      }
    };
    const body = root.createDiv();
    const ctx: BaseCtx = {
      ...obsidianBase({
        text: (el: HTMLElement, html?: string) => {
          if (html !== undefined) el.innerHTML = html;
        },
        sheet: (o: unknown) => new SheetModal(app, o as SheetOptions).open(),
        menu: (o) => new MenuModal(app, o).open(),
        style: partStyle,
        scope: SCOPE,
      }),
      get markdown() {
        return markdown;
      },
      note: path,
      tab: "",
      editable: true,
      // (a note's part gets a store only once something is remembered)
      store: {
        get: (k: string) => stores.get(key)?.get(k) ?? null,
        set: (k: string, v: unknown) => void (stores.get(key) ?? stores.set(key, new Map()).get(key)!).set(k, v),
      },
      get: ask,
      call,
      redraw: () => void this.draw(),
      setMarkdown: (text: string) => {
        markdown = String(text);
      },
      // An editable field: the block's new YAML goes back into the note.
      save: async () => {
        await this.save(findBlocks(markdown)[0]?.body ?? markdown);
      },
      block: { lang: this.lang, note: path, source: this.source },
      menus: this.hub.settings.menus,
    };
    return renderPart(part, body, ctx, vaultFileUrl(app, path));
  }
}

type MenuOptions = { title: string; draw(body: HTMLElement, close: () => void): Promise<() => void> };

/** `ctx.ui.menu` in a note: a window drawing the menu's elements (styled as blocks in notes are). */
class MenuModal extends Modal {
  private stop: (() => void) | null = null;
  closed = false;
  /** The latest drawing asked (an older one finishing later is thrown away). */
  private turn = 0;

  constructor(
    app: App,
    private o: MenuOptions,
  ) {
    super(app);
  }

  onOpen() {
    this.paint();
  }

  /** Draws the window again with these options (drawn off-screen, then swapped in; the scroll is kept). */
  replace(o: MenuOptions) {
    this.o = o;
    this.paint();
  }

  private paint() {
    const turn = ++this.turn;
    this.titleEl.setText(this.o.title);
    const body = createDiv({ cls: `${SCOPE.slice(1)} player-hub-vault-block` });
    const show = () => {
      const scroll = this.modalEl.scrollTop;
      this.contentEl.replaceChildren(body);
      this.modalEl.scrollTop = scroll;
    };
    this.o
      .draw(body, () => this.close())
      .then((f) => {
        if (this.closed || turn !== this.turn) return f();
        this.stop?.();
        this.stop = f;
        show();
      })
      .catch((e: Error) => {
        if (turn !== this.turn) return;
        body.createDiv({ cls: "ph-part-errors", text: e.message });
        show();
      });
  }

  onClose() {
    this.closed = true;
    this.stop?.();
    this.contentEl.empty();
  }
}

/**
 * Menus opened by actions run in Obsidian (`hub.menu(id, vars)`: a DM button, a button of a block in a note):
 * one window at a time, drawn with the phone's renderer, its actions run as the DM. Opening the menu already
 * shown draws it again with the new variables (a script shows what changed); another menu takes its place.
 */
export class HubMenus {
  private shown: { id: string; modal: MenuModal } | null = null;

  constructor(
    private app: App,
    private hub: Hub,
    /** (made after this: the runtime opens menus through it) */
    private scripts: () => Scripts,
  ) {}

  show(id: string, vars: Scope = {}) {
    const menus = this.hub.settings.menus;
    const m = menus.find((x) => x.id === id) ?? menus.find((x) => x.name === id);
    if (!m) throw new Error(`The menu "${id}" doesn't exist (Settings → Menus).`);
    ensureStyle(this.hub.settings.globalCss);
    const given: Scope = {};
    for (const v of m.vars ?? []) given[v.name] = undefined;
    Object.assign(given, vars);
    const o: MenuOptions = {
      title: fill(m.title ?? m.name, given, () => {}) || m.name,
      draw: (body, close) => this.draw(menuPart(m), body, given, close),
    };
    if (this.shown?.id === m.id && !this.shown.modal.closed) return this.shown.modal.replace(o);
    if (this.shown && !this.shown.modal.closed) this.shown.modal.close();
    const modal = new MenuModal(this.app, o);
    this.shown = { id: m.id, modal };
    modal.open();
  }

  private draw(part: LayoutPart, body: HTMLElement, vars: Scope, close: () => void): Promise<() => void> {
    const app = this.app;
    const style = body.createEl("style");
    const root = body.createDiv();
    const store = new Map<string, unknown>();
    const get = async (name: string, args?: unknown) => (await this.scripts().call(name, args ?? {}, null)).result;
    const ctx: BaseCtx = {
      ...obsidianBase({
        text: (el: HTMLElement, html?: string) => {
          if (html !== undefined) el.innerHTML = html;
        },
        sheet: (o: unknown) => new SheetModal(app, o as SheetOptions).open(),
        menu: (o) => new MenuModal(app, o).open(),
        style,
        scope: SCOPE,
      }),
      markdown: "",
      note: "",
      tab: "",
      editable: true,
      store: { get: (k: string) => store.get(k) ?? null, set: (k: string, v: unknown) => void store.set(k, v) },
      get,
      call: (name: string, args?: unknown) => callShowing(() => get(name, args), (text) => new Notice(text)),
      redraw: () => {},
      setMarkdown: () => {},
      save: async () => {},
      menus: this.hub.settings.menus,
    };
    return renderPart(part, root, ctx, vaultFileUrl(app, ""), { vars, api: {}, close });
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
    const go = async (run: (v: SheetValues) => unknown) => {
      try {
        await run(values);
        this.close();
      } catch (e) {
        new Notice((e as Error).message);
      }
    };
    if (o.icons?.length) {
      const row = new Setting(el);
      for (const i of o.icons)
        row.addButton((b) => {
          b.setTooltip(i.label).onClick(() => go(i.run));
          b.buttonEl.innerHTML = i.icon;
          if (i.badge) b.buttonEl.createSpan({ text: ` ${i.badge}` });
        });
    }
    if (o.text) el.createDiv({ cls: "setting-item-description", text: o.text, attr: { style: "white-space: pre-wrap; tab-size: 4" } });
    for (const [label, v] of o.fields ?? []) if (v !== undefined && v !== null && v !== "") new Setting(el).setName(label).setDesc(String(v));
    const values: SheetValues = {};
    let group: string | undefined;
    for (const i of o.list ?? []) {
      if (i.group && i.group !== group) new Setting(el).setName(i.group).setHeading();
      group = i.group;
      const line = new Setting(el).setName(i.label);
      if (i.text) line.setDesc(i.text);
      line.descEl.style.whiteSpace = "pre-line";
      if (i.dim) line.settingEl.style.opacity = "0.7";
      if (i.indent) line.settingEl.style.marginLeft = "22px";
      const run = i.run;
      if (run) line.addExtraButton((b) => b.setIcon("chevron-right").onClick(() => go(run)));
    }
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
        b.setButtonText(a.label).onClick(() => go(a.run));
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
