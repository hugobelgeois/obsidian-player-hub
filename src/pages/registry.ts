import { TFile } from "obsidian";
import { inFolder, vaultFolder, type Hub } from "../hub";
import { findBlocks, frontmatterEnd, headings, normHeading } from "../vault/markdown";
import { dropLive, renderManyToHtml, renderMarkdownToHtml, type LinkResolver } from "../render/html";
import type { NoteRef, PagePayload, PageView, PartView, RenderedHtml, TemplateInfo } from "../protocol";
import type { PageTemplate } from "../settings";
import { allElements, type LayoutElement, type LayoutPart, type MenuDef } from "../layout/model";
import { partsShown } from "../layout/switches";
import { planTabs, tabMarkdown, titlesIn, type TabPlan } from "./tabs";
import { tabPieces } from "../vault/pieces";

/** Raised when a script tab's text changed in the vault since the phone read it. */
export class SaveConflict extends Error {}

export class Pages {
  /** `blockLangs`: languages drawn by block views (Obsidian only: left out of the phone's text). */
  constructor(private hub: Hub, private blockLangs: () => string[]) {}

  private stripBlocks(md: string): string {
    // Blocks drawn by block views are views in Obsidian, not text for the phone.
    const langs = new Set(this.blockLangs());
    if (!langs.size) return md;
    const blocks = findBlocks(md).filter((b) => langs.has(b.lang));
    if (!blocks.length) return md;
    for (const b of blocks.reverse()) md = md.slice(0, b.start) + md.slice(b.end);
    return dropEmptyTitles(md);
  }

  /** The notes of a template's folder (notes whose name contains the ignored text are skipped). */
  templateNotes(t: PageTemplate): NoteRef[] {
    return this.hub.folderNotes(t.folder, t.subfolders);
  }

  /** Whether a note path is one of a template's notes: a path test (the note need not exist), no folder walk. */
  inTemplate(t: PageTemplate, path: string): boolean {
    return path.endsWith(".md") && inFolder(path, vaultFolder(t.folder), t.subfolders) && !this.hub.isIgnored(path);
  }

  /** The templates a player sees, with their notes ("own" templates: only the linked note). */
  templatesFor(characterPath: string): TemplateInfo[] {
    return this.hub.settings.templates
      .map((t) => {
        const notes = this.templateNotes(t);
        return { id: t.id, name: t.name, notes: t.visibility === "own" ? notes.filter((n) => n.path === characterPath) : notes };
      })
      .filter((t) => t.notes.length > 0);
  }

  /**
   * The template through which this player may open a note as a page, if any. Several templates can
   * hold the same note: `id` says which one is open (the first that fits when it doesn't).
   */
  templateOf(path: string, characterPath: string, id?: string | null): PageTemplate | undefined {
    if (!(this.hub.app.vault.getAbstractFileByPath(path) instanceof TFile)) return undefined;
    const fits = (t: PageTemplate) => (t.visibility !== "own" || path === characterPath) && this.inTemplate(t, path);
    const all = this.hub.settings.templates;
    return (id ? all.find((t) => t.id === id && fits(t)) : undefined) ?? all.find(fits);
  }

  /** Tab titles found in a template's notes (for the settings). */
  async titles(t: PageTemplate): Promise<{ title: string; count: number; of: number }[]> {
    const notes = this.templateNotes(t);
    const texts = await Promise.all(notes.map((n) => this.hub.app.vault.cachedRead(this.hub.file(n.path)).catch(() => "")));
    return titlesIn(texts, t.tabLevel || 2).map((x) => ({ ...x, of: notes.length }));
  }

  /**
   * What the layout editor's live view draws a tab with, for one note: the tab's text (as parts get
   * it, and as Note text shows it), and the player whose actions it calls (the note's own character,
   * or the first character).
   */
  async previewOf(t: PageTemplate, title: string, path: string): Promise<{ path: string; markdown: string; text: string; tabText: string; noteText: string; player: string | null; editable: boolean } | null> {
    const { text, tabs } = await this.tabsOf(path, t);
    const cur = tabs.find((x) => normHeading(x.heading) === normHeading(title));
    if (!cur) return null;
    const chars = this.hub.characters().map((c) => c.path);
    const player = chars.includes(path) ? path : (chars[0] ?? null);
    const tabText = tabMarkdown(text, cur);
    return { path, markdown: tabText, text: this.stripBlocks(tabText), tabText, noteText: text, player, editable: player === path };
  }

  private async tabsOf(path: string, t: PageTemplate): Promise<{ text: string; tabs: TabPlan[] }> {
    const f = this.hub.file(path);
    const text = await this.hub.app.vault.cachedRead(f);
    return { text, tabs: planTabs(text, t, f.basename) };
  }

  /**
   * A note as a page. Only the player's own note is rendered live (its controls drive the
   * block scripts) and may be changed by its parts; other notes are read-only.
   */
  async page(path: string, tabId: string | null, characterPath: string, fileUrl: (p: string) => string, resolveLink: LinkResolver, liveKey?: string, templateId?: string | null): Promise<PageView> {
    const t = this.templateOf(path, characterPath, templateId);
    if (!t) throw new Error("This page is not shared.");
    const { text, tabs } = await this.tabsOf(path, t);
    const own = path === characterPath;
    const cur = tabs.find((x) => x.id === tabId) ?? tabs[0];
    const base = { path, title: this.hub.file(path).basename, template: t.id, tabs: tabs.map((x) => ({ id: x.id, title: x.title })) };
    const layout = cur?.layout;
    if (!cur) {
      if (liveKey) dropLive(liveKey);
      return { ...base, tab: "", content: { kind: "html", html: "", css: "" } };
    }
    const tabText = tabMarkdown(text, cur);
    const md = this.stripBlocks(tabText);
    /** Rendered live for this phone (its controls drive the render kept in Obsidian). */
    let rendered = false;
    const render = (live: boolean) => {
      rendered ||= live;
      return renderMarkdownToHtml(this.hub.app, md, path, fileUrl, resolveLink, live ? liveKey : undefined);
    };
    let content: PagePayload;
    if (!layout) content = { kind: "html", ...(await render(own)) };
    else {
      // Parts and elements the DM toggles are sent only while their switch is on.
      const shown = partsShown(layout.parts, this.hub.sessionValues());
      const pieces = await this.renderPieces(shown, tabText, path, fileUrl, resolveLink);
      const parts: PartView[] = [];
      for (const p of shown) parts.push({ ...p, elements: await this.withContent(p.elements ?? [], pieces) });
      // Every part gets the same things; its data source and scripts say what it does with them.
      content = {
        kind: "layout",
        parts,
        text: !layout.parts.length ? null : md.trim() && usesTabText(parts) ? await render(own) : { html: "", css: "" },
        markdown: tabText,
        editable: own,
        ...(await this.menus()),
      };
    }
    // Nothing rendered live for this phone: forget its previous live render.
    if (liveKey && !rendered) dropLive(liveKey);
    return { ...base, tab: cur.id, content };
  }

  /** The menus (Settings → Menus) as phones get them, when there are some: script files read in. */
  private async menus(): Promise<{ menus?: MenuDef[] }> {
    const all = this.hub.settings.menus ?? [];
    if (!all.length) return {};
    return { menus: await Promise.all(all.map(async (m) => ({ ...m, elements: await this.withContent(m.elements, new Map()) }))) };
  }

  /** The pieces of the tab that Note text elements show ("table:1" → its HTML), rendered together. */
  private async renderPieces(parts: LayoutPart[], tabText: string, path: string, fileUrl: (p: string) => string, resolveLink: LinkResolver): Promise<Map<string, string>> {
    const refs = new Set<string>();
    for (const p of parts) for (const e of allElements(p.elements ?? [])) if (e.type === "note" && e.piece) refs.add(e.piece);
    const out = new Map<string, string>();
    if (!refs.size) return out;
    const all = new Map(tabPieces(tabText).map((x) => [x.ref, x.markdown]));
    const found = [...refs].filter((r) => all.has(r));
    const html = await renderManyToHtml(this.hub.app, found.map((r) => all.get(r)!), path, fileUrl, resolveLink);
    found.forEach((r, i) => out.set(r, html[i].html));
    return out;
  }

  /**
   * The elements as the phone gets them: script elements with a file get its text, Note text
   * showing a piece gets its HTML. Only those (and the containers above them) are copies: the
   * others are sent as they are in the settings, which are never changed here.
   */
  private async withContent(list: LayoutElement[], pieces: Map<string, string>): Promise<LayoutElement[]> {
    const vault = this.hub.app.vault;
    const out: LayoutElement[] = [];
    for (const e of list) {
      let c = e;
      if (e.type === "script" && e.file) {
        const f = vault.getAbstractFileByPath(e.file);
        c = { ...e, script: f instanceof TFile ? await vault.cachedRead(f) : `throw new Error(${JSON.stringify(`No file ${e.file}`)});` };
      } else if (e.type === "note" && e.piece) c = { ...e, html: pieces.get(e.piece) ?? "" };
      if (e.children) c = { ...c, children: await this.withContent(e.children, pieces) };
      out.push(c);
    }
    return out;
  }

  /**
   * Saves a script tab's text into the player's own note. `base` is the text the phone started
   * from: if the tab changed in the vault since, nothing is written (SaveConflict).
   */
  async saveTab(path: string, tabId: string, base: string, next: string, characterPath: string, templateId?: string | null): Promise<void> {
    if (path !== characterPath) throw new Error("You can only change your own note.");
    const t = this.templateOf(path, characterPath, templateId);
    if (!t) throw new Error("This page is not shared.");
    let conflict = false;
    await this.hub.app.vault.process(this.hub.file(path), (text) => {
      const tab = planTabs(text, t, "").find((x) => x.id === tabId);
      if (!tab?.layout?.parts.length) throw new Error("This tab no longer exists.");
      const cur = text.slice(tab.bodyStart, tab.bodyEnd);
      if (cur === next) return text;
      if (cur !== base) {
        conflict = true;
        return text;
      }
      // Keep the blank line before the next title.
      const body = next.endsWith("\n") || tab.bodyEnd === text.length ? next : next + "\n";
      return text.slice(0, tab.bodyStart) + body + text.slice(tab.bodyEnd);
    });
    if (conflict) throw new SaveConflict("This tab changed in Obsidian. Reloaded.");
  }

  /** A whole vault note for the vault browser (visibility is checked by the caller). */
  async note(path: string, fileUrl: (p: string) => string, resolveLink: LinkResolver): Promise<RenderedHtml> {
    const text = await this.hub.app.vault.cachedRead(this.hub.file(path));
    return renderMarkdownToHtml(this.hub.app, text.slice(frontmatterEnd(text)), path, fileUrl, resolveLink);
  }
}

/** Script code that may draw the tab's rendered text (`ctx.html`, `ctx.ui.text(el)`). */
const DRAWS_TEXT = /\bhtml\b|\btext\s*\(/;

/**
 * Whether these parts may show the tab's text rendered by Obsidian: a Note text showing all of it,
 * or a script (setup, element, action) naming `html` or calling `text(`. Otherwise the text is not
 * rendered (a render waits for other plugins' renderers, one at a time for all phones).
 */
export function usesTabText(parts: LayoutPart[]): boolean {
  const may = (code: string | undefined) => !!code && DRAWS_TEXT.test(code);
  return parts.some(
    (p) => may(p.setup) || [...allElements(p.elements ?? [])].some((e) => (e.type === "note" && !e.piece) || may(e.script) || (e.actions ?? []).some((a) => may(a.script))),
  );
}

/**
 * The text without the titles left with nothing under them (e.g. "### Bank" above a block taken
 * out): no text of their own and no kept sub-title. One pass from the bottom.
 */
export function dropEmptyTitles(md: string): string {
  const hs = headings(md);
  const cuts: [number, number][] = [];
  /** By level: a kept title of that level was seen below, since the last title of a higher level. */
  const kept: boolean[] = [];
  let end = md.length;
  for (let i = hs.length - 1; i >= 0; i--) {
    const h = hs[i];
    let sub = false;
    for (let l = h.level + 1; l <= 6; l++) {
      sub ||= !!kept[l];
      kept[l] = false;
    }
    if (md.slice(h.bodyStart, end).trim() || sub) kept[h.level] = true;
    else cuts.push([h.start, end]);
    end = h.start;
  }
  // (cuts run bottom to top: earlier offsets stay right)
  for (const [a, b] of cuts) md = md.slice(0, a) + md.slice(b);
  return md;
}
