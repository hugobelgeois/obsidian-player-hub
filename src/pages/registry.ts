import { TFile, TFolder } from "obsidian";
import type { Hub } from "../hub";
import { findBlocks, findSection, headings, normHeading } from "../vault/markdown";
import { dropLive, renderMarkdownToHtml, type LinkResolver, type RenderedHtml } from "../render/html";
import type { PageTemplate } from "../settings";
import { allElements, type LayoutPart } from "../layout/model";
import { partsShown } from "../layout/switches";
import { sessionValues } from "../scripts/runtime";
import { planTabs, tabMarkdown, titlesIn, type TabPlan } from "./tabs";
import { pieceMarkdown } from "../vault/pieces";

/** A note the phone can open as a page. */
export interface NoteRef {
  path: string;
  title: string;
  /** Folder inside the template folder ("" at its top), to group long lists. */
  group: string;
}

/** A template as the phone's menu shows it, with the notes this player may open. */
export interface TemplateInfo {
  id: string;
  name: string;
  notes: NoteRef[];
}

export interface TabInfo {
  id: string;
  title: string;
}

/** One note as the phone shows it: its tabs and the open tab's content. */
export interface PageView {
  path: string;
  title: string;
  template: string;
  tabs: TabInfo[];
  tab: string;
  content: PagePayload;
}

export interface HtmlPayload extends RenderedHtml {
  kind: "html";
}

/** A part of a layout as the phone draws it: script elements' vault files already read into `script`. */
export type PartView = LayoutPart;

/** A tab drawn by its layout's parts. */
export interface LayoutPayload {
  kind: "layout";
  parts: PartView[];
  /** The tab's text rendered (when a part shows it). */
  text: RenderedHtml | null;
  /** The tab's text under its title. */
  markdown: string;
  /** Parts may save the text (the player's own note). */
  editable: boolean;
}

export type PagePayload = LayoutPayload | HtmlPayload;

/** Raised when a script tab's text changed in the vault since the phone read it. */
export class SaveConflict extends Error {}

export class Pages {
  /** `blockLangs`: languages drawn by block views (Obsidian only: left out of the phone's text). */
  constructor(private hub: Hub, private blockLangs: () => string[]) {}

  private stripBlocks(md: string): string {
    // Blocks drawn by block views are views in Obsidian, not text for the phone.
    const langs = new Set(this.blockLangs());
    for (const b of findBlocks(md).filter((b) => langs.has(b.lang)).reverse())
      md = md.slice(0, b.start) + md.slice(b.end);
    // A title left with nothing under it (e.g. "### Bank" above its block) is dropped too.
    for (let changed = true; changed; ) {
      changed = false;
      const hs = headings(md);
      for (let i = hs.length - 1; i >= 0; i--) {
        const next = hs[i + 1];
        const end = next ? next.start : md.length;
        // Empty, and no sub-title under it.
        if (!md.slice(hs[i].bodyStart, end).trim() && (!next || next.level <= hs[i].level)) {
          md = md.slice(0, hs[i].start) + md.slice(end);
          changed = true;
          break;
        }
      }
    }
    return md;
  }

  /** The notes of a template's folder (notes whose name contains the ignored text are skipped). */
  templateNotes(t: PageTemplate): NoteRef[] {
    const root = t.folder.replace(/^\/+|\/+$/g, "");
    const ignore = this.hub.settings.ignoreNames.trim().toLowerCase();
    const folder = root ? this.hub.app.vault.getAbstractFileByPath(root) : this.hub.app.vault.getRoot();
    if (!(folder instanceof TFolder)) return [];
    const out: NoteRef[] = [];
    const walk = (f: TFolder, group: string) => {
      for (const c of f.children) {
        if (c instanceof TFile && c.extension === "md" && !(ignore && c.basename.toLowerCase().includes(ignore))) out.push({ path: c.path, title: c.basename, group });
        else if (c instanceof TFolder && t.subfolders) walk(c, group ? `${group}/${c.name}` : c.name);
      }
    };
    walk(folder, "");
    return out.sort((a, b) => a.group.localeCompare(b.group) || a.title.localeCompare(b.title));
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

  /** The template through which this player may open a note as a page, if any. */
  templateOf(path: string, characterPath: string): PageTemplate | undefined {
    return this.hub.settings.templates.find((t) => {
      if (t.visibility === "own" && path !== characterPath) return false;
      return this.templateNotes(t).some((n) => n.path === path);
    });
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
    return { path, markdown: text.slice(cur.bodyStart, cur.bodyEnd), text: this.stripBlocks(tabMarkdown(text, cur)), tabText: tabMarkdown(text, cur), noteText: text, player, editable: player === path };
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
  async page(path: string, tabId: string | null, characterPath: string, fileUrl: (p: string) => string, resolveLink: LinkResolver, liveKey?: string): Promise<PageView> {
    const t = this.templateOf(path, characterPath);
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
    const md = this.stripBlocks(tabMarkdown(text, cur));
    const render = (live: boolean) => renderMarkdownToHtml(this.hub.app, md, path, fileUrl, resolveLink, live ? liveKey : undefined);
    let content: PagePayload;
    if (!layout) content = { kind: "html", ...(await render(own)) };
    else {
      const vault = this.hub.app.vault;
      const parts: PartView[] = [];
      // Parts and elements the DM toggles are sent only while their switch is on.
      const values = sessionValues(this.hub.switches(), this.hub.settings.session.values);
      for (const p of partsShown(layout.parts, values)) {
        const part = structuredClone(p);
        for (const e of allElements(part.elements ?? [])) {
          if (e.type !== "script" || !e.file) continue;
          const f = vault.getAbstractFileByPath(e.file);
          e.script = f instanceof TFile ? await vault.cachedRead(f) : `throw new Error(${JSON.stringify(`No file ${e.file}`)});`;
        }
        // Note text showing one piece of the tab ("table:1"): that piece, rendered.
        for (const e of allElements(part.elements ?? [])) {
          if (e.type !== "note" || !e.piece) continue;
          const piece = pieceMarkdown(tabMarkdown(text, cur), e.piece);
          e.html = piece === null ? "" : (await renderMarkdownToHtml(this.hub.app, piece, path, fileUrl, resolveLink)).html;
        }
        parts.push(part);
      }
      // Every part gets the same things; its data source and scripts say what it does with them.
      content = {
        kind: "layout",
        parts,
        text: !layout.parts.length ? null : md.trim() ? await render(own) : { html: "", css: "" },
        markdown: text.slice(cur.bodyStart, cur.bodyEnd),
        editable: own,
      };
    }
    // Nothing rendered live for this phone: forget its previous live render.
    if (liveKey && !(own && (content.kind === "html" || content.text))) dropLive(liveKey);
    return { ...base, tab: cur.id, content };
  }

  /**
   * Saves a script tab's text into the player's own note. `base` is the text the phone started
   * from: if the tab changed in the vault since, nothing is written (SaveConflict).
   */
  async saveTab(path: string, tabId: string, base: string, next: string, characterPath: string): Promise<void> {
    if (path !== characterPath) throw new Error("You can only change your own note.");
    const t = this.templateOf(path, characterPath);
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

  /** Whether a vault path is the script file of a part (its changes reload the phones). */
  isScript(path: string): boolean {
    return this.hub.settings.templates.some((t) =>
      t.rules.some((r) => r.layout?.parts.some((p) => [...allElements(p.elements ?? [])].some((e) => e.type === "script" && e.file === path))),
    );
  }

  /** A whole vault note for the vault browser (visibility is checked by the caller). */
  async note(path: string, fileUrl: (p: string) => string, resolveLink: LinkResolver): Promise<RenderedHtml> {
    const text = await this.hub.app.vault.cachedRead(this.hub.file(path));
    const s = findSection(text, [""]);
    return renderMarkdownToHtml(this.hub.app, s ? text.slice(s.start) : text, path, fileUrl, resolveLink);
  }
}
