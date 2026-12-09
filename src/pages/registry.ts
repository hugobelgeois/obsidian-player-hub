import { TFile, TFolder } from "obsidian";
import type { Hub } from "../hub";
import type { Actions, Loc } from "../session/actions";
import type { ContainerBlock } from "../model/blocks";
import { entryKey, entryName, linesCapacity, unitCapacity, usedCapacity, type StackEntry } from "../model/items";
import { coinsValue, formatAmount, formatCoins, formatPurse } from "../model/money";
import { buyPrice, sellPrice } from "../model/trade";
import { findBlocks, findSection, headings } from "../vault/markdown";
import { slotContents, slotList, type EquipType } from "../model/equipment";
import { iconSvg } from "../render/icon";
import { categoryTab, OTHER_TAB } from "../model/categories";
import { dropLive, renderMarkdownToHtml, type LinkResolver, type RenderedHtml } from "../render/html";
import { BLOCK_LANGS } from "../hub";
import { DEFAULT_INVENTORY_PARTS, type InventoryPart, type PageTemplate } from "../settings";
import { planTabs, tabMarkdown, titlesIn, type TabPlan } from "./tabs";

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
  /** The template's own CSS. */
  css?: string;
  /** A .js file run after the tab is shown, and its version (changes when the file changes). */
  hook?: { script: string; version: number };
}

export interface ItemView {
  /** Slots this item can be equipped in (empty: none). */
  slots: string[];
  /** The slots it is equipped in (one unit in each). */
  inSlots: string[];
  index: number;
  key: string;
  name: string;
  qty: number;
  equipped: boolean;
  rarity?: string;
  category?: string;
  /** Capacity used per unit. */
  unitCap: number;
  /** Catalog price per unit, formatted. */
  value?: string;
  hasNote: boolean;
  details: Record<string, string>;
  /** Equipment type icon (SVG markup). */
  icon?: string;
  /** Value shown at the end of the line, from the equipment type's summary formula. */
  summary?: string;
  /** Inventory tab it is listed under (Settings → Inventory tabs). */
  tab: string;
}

export interface ContainerView {
  loc: Loc;
  title: string;
  purse: string;
  purseValue: number;
  used: number;
  /** Used, counting equipped items too (differs from `used` when equipped items are free). */
  usedAll: number;
  /** Capacity of each category tab's items. */
  tabCap: Record<string, { used: number; all: number }>;
  max: number | null;
  items: ItemView[];
}

export interface ShopView {
  path: string;
  name: string;
  purse: string | null;
  stock: (ItemView & { price: string | null; priceValue: number | null })[];
  /** Sell price per unit for each of my inventory lines (by index), null when not bought. */
  sell: (string | null)[];
  haggle: { allowed: boolean; result: boolean | null; dc?: number };
}

export interface InventoryPayload {
  kind: "inventory";
  me: ContainerView;
  bank: ContainerView | null;
  bankFee: number;
  stashes: ContainerView[];
  shops: ShopView[];
  others: { path: string; name: string }[];
  modes: string[];
  unit: string;
  capacityMode: string;
  currencies: string[];
  /** Equipment slots, when the DM set them up (Settings → Equipment). */
  equipment: SlotView[] | null;
  /** Inventory tab names, in order ("Other" last); empty = no tabs. */
  categoryTabs: string[];
  /** The Currencies module is in use (purses, coins, prices). */
  money: boolean;
  /** Order and visibility of the tab's parts. */
  parts: InventoryPart[];
  /** The rest of the tab (text, statblocks...) rendered below. */
  extra?: RenderedHtml;
}

/** An equipment slot and the inventory line in it. */
export interface SlotView {
  id: string;
  name: string;
  /** Index of the equipped line in my inventory. */
  item: number | null;
  /** The item also takes other slots (e.g. two-handed): shown in each. */
  shared: boolean;
}

export interface HtmlPayload extends RenderedHtml {
  kind: "html";
}

/** A tab run by a vault .js file on the phone. */
export interface ScriptPayload extends RenderedHtml {
  kind: "script";
  /** Vault path of the script (fetched from /api/script). */
  script: string;
  /** Changes when the script file changes (the phone reloads it). */
  version: number;
  /** The tab's own text (under its title); the script may change it. */
  markdown: string;
  /** Changes are saved to the note (only for the player's own note). */
  editable: boolean;
}

export type PagePayload = InventoryPayload | HtmlPayload | ScriptPayload;

/** Raised when a script tab's text changed in the vault since the phone read it. */
export class SaveConflict extends Error {}

export class Pages {
  constructor(private hub: Hub, private actions: Actions) {}

  private stripBlocks(md: string): string {
    // The plugin's own blocks are interactive views, not rendered text.
    for (const b of findBlocks(md).filter((b) => (BLOCK_LANGS as readonly string[]).includes(b.lang)).reverse())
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

  private async tabsOf(path: string, t: PageTemplate): Promise<{ text: string; tabs: TabPlan[] }> {
    const f = this.hub.file(path);
    const text = await this.hub.app.vault.cachedRead(f);
    return { text, tabs: planTabs(text, t, f.basename) };
  }

  /**
   * A note as a page. Only the player's own note is rendered live (its controls drive the
   * block scripts) and gets the interactive inventory/bank; other notes are read-only.
   */
  async page(path: string, tabId: string | null, characterPath: string, fileUrl: (p: string) => string, resolveLink: LinkResolver, liveKey?: string): Promise<PageView> {
    const t = this.templateOf(path, characterPath);
    if (!t) throw new Error("This page is not shared.");
    const { text, tabs } = await this.tabsOf(path, t);
    const own = path === characterPath;
    const cur = tabs.find((x) => x.id === tabId) ?? tabs[0];
    const base = { path, title: this.hub.file(path).basename, template: t.id, tabs: tabs.map((x) => ({ id: x.id, title: x.title })), css: t.css?.trim() || undefined };
    if (!cur) {
      if (liveKey) dropLive(liveKey);
      return { ...base, tab: "", content: { kind: "html", html: "", css: "" } };
    }
    const md = this.stripBlocks(tabMarkdown(text, cur));
    const render = (live: boolean) => renderMarkdownToHtml(this.hub.app, md, path, fileUrl, resolveLink, live ? liveKey : undefined);
    const extra = async () => (md.trim() ? await render(true) : undefined);
    let content: PagePayload;
    if (cur.type === "inventory" && own) content = { ...(await this.inventory(characterPath)), parts: t.inventoryParts ?? DEFAULT_INVENTORY_PARTS, extra: await extra() };
    else if (cur.type === "script" && cur.rule?.script) {
      const own_md = text.slice(cur.bodyStart, cur.bodyEnd);
      const sf = this.hub.app.vault.getAbstractFileByPath(cur.rule.script);
      content = { kind: "script", script: cur.rule.script, version: sf instanceof TFile ? sf.stat.mtime : 0, markdown: own_md, editable: own, ...(await render(false)) };
    } else content = { kind: "html", ...(await render(own)) };
    // Nothing rendered live for this phone: forget its previous live render.
    if (liveKey && !(own && (content.kind === "html" || ("extra" in content && content.extra)))) dropLive(liveKey);
    const hookPath = cur.type !== "script" ? cur.rule?.hook : undefined;
    const hf = hookPath ? this.hub.app.vault.getAbstractFileByPath(hookPath) : null;
    const hook = hf instanceof TFile ? { script: hf.path, version: hf.stat.mtime } : undefined;
    return { ...base, tab: cur.id, content, hook };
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
      if (!tab || tab.type !== "script") throw new Error("This tab no longer exists.");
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

  /** Whether a vault path is a script used by a template (only those are served). */
  isScript(path: string): boolean {
    return this.hub.settings.templates.some((t) => t.rules.some((r) => (r.type === "script" && r.script === path) || r.hook === path));
  }

  /** A whole vault note for the vault browser (visibility is checked by the caller). */
  async note(path: string, fileUrl: (p: string) => string, resolveLink: LinkResolver): Promise<RenderedHtml> {
    const text = await this.hub.app.vault.cachedRead(this.hub.file(path));
    const s = findSection(text, [""]);
    return renderMarkdownToHtml(this.hub.app, s ? text.slice(s.start) : text, path, fileUrl, resolveLink);
  }

  async itemNote(key: string, ref: string | undefined, fileUrl: (p: string) => string): Promise<RenderedHtml | null> {
    const path = this.hub.itemSheetPath({ ref, name: key });
    if (!path) return null;
    const text = await this.hub.app.vault.cachedRead(this.hub.file(path));
    // An item written as a data block: only that block.
    const info = this.hub.lookup(key);
    const own = info?.block && info.notePath === path ? this.hub.equipment.itemBlock(text, info.block) : null;
    if (own) return renderMarkdownToHtml(this.hub.app, text.slice(own.block.start, own.block.end), path, fileUrl);
    const s = findSection(text, [""]);
    return renderMarkdownToHtml(this.hub.app, s ? text.slice(s.start) : text, path, fileUrl);
  }

  itemView(e: StackEntry, index: number, typeOf?: (e: StackEntry) => EquipType | undefined): ItemView {
    const rules = this.hub.rules;
    const info = this.hub.lookup(entryKey(e));
    const details: Record<string, string> = { ...(info?.details ?? {}) };
    delete details["Catalog"];
    for (const [k, v] of Object.entries(e)) {
      if (["ref", "name", "qty", "equipped", "slot"].includes(k) || v === undefined || v === null || typeof v === "object") continue;
      details[k[0].toUpperCase() + k.slice(1)] = String(v);
    }
    if (info?.size) details["Size"] ??= info.size;
    const type = typeOf?.(e);
    const category = (e.category as string) ?? info?.category;
    return {
      slots: type ? type.slots : [],
      inSlots: e.equipped ? slotList(e) : [],
      index,
      key: entryKey(e),
      name: entryName(e, info),
      qty: e.qty,
      equipped: !!e.equipped,
      rarity: (e.rarity as string) ?? info?.rarity,
      category,
      tab: categoryTab(this.hub.categoryTabs(), category),
      unitCap: unitCapacity(rules, e, info),
      value: info?.price !== undefined && this.hub.has("currencies") ? formatAmount(rules, info.price) : undefined,
      hasNote: !!this.hub.itemSheetPath(e),
      details,
    };
  }

  view(loc: Loc, c: ContainerBlock, title?: string, typeOf?: (e: StackEntry) => EquipType | undefined): ContainerView {
    const rules = this.hub.rules;
    return {
      loc,
      title: title ?? (loc.kind === "stash" ? (c.name ?? this.hub.characterName(loc.path)) : loc.kind === "bank" ? "Bank" : "Inventory"),
      purse: this.hub.has("currencies") ? formatPurse(rules, c.purse, c.kind === "bank") : "",
      purseValue: coinsValue(rules, c.purse),
      used: usedCapacity(rules, c, this.hub.lookup),
      usedAll: usedCapacity(rules, c, this.hub.lookup, true),
      tabCap: this.tabCapacity(c.items),
      max: this.hub.capacityOf(c),
      items: c.items.map((e, i) => this.itemView(e, i, typeOf)),
    };
  }

  /** Capacity of each category tab's items. */
  tabCapacity(items: StackEntry[]): Record<string, { used: number; all: number }> {
    const tabs = this.hub.categoryTabs();
    if (!tabs.length || this.hub.rules.capacity.mode === "none") return {};
    const by = new Map<string, StackEntry[]>();
    for (const e of items) {
      const t = categoryTab(tabs, (e.category as string | undefined) ?? this.hub.lookup(entryKey(e))?.category);
      by.set(t, [...(by.get(t) ?? []), e]);
    }
    return Object.fromEntries([...by].map(([t, es]) => [t, linesCapacity(this.hub.rules, es, this.hub.lookup)]));
  }

  /** Adds the equipment type icon and value of each line (values use this character's stats). */
  private async decorate(views: ItemView[], entries: StackEntry[], me: string): Promise<void> {
    const lines = await this.hub.equipment.lines(entries, me);
    views.forEach((v, i) => {
      const l = lines[i];
      if (!l) return;
      if (l.type?.icon) v.icon = iconSvg(l.type.icon, 16) ?? undefined;
      if (l.summary) v.summary = l.summary;
    });
  }

  async inventory(me: string): Promise<InventoryPayload> {
    const hub = this.hub;
    const rules = hub.rules;
    const s = hub.settings.session;
    const inv = await hub.readContainer(me, "inventory");
    const eq = hub.settings.equipment;
    const typeOf = hub.equipment.hasSlots ? await hub.equipment.typeResolver(inv.items) : undefined;
    let equipment: SlotView[] | null = null;
    if (typeOf) {
      const inSlot = slotContents(inv.items, eq.slots, typeOf);
      equipment = eq.slots.map((sl) => {
        const i = inSlot.get(sl.id);
        return { id: sl.id, name: sl.name, item: i ?? null, shared: i !== undefined && !!typeOf(inv.items[i])?.all && slotList(inv.items[i])[0] !== sl.id };
      });
    }
    const out: InventoryPayload = {
      kind: "inventory",
      equipment,
      me: this.view({ kind: "inventory", path: me }, inv, undefined, typeOf),
      bank: null,
      bankFee: rules.bank.withdrawFee,
      stashes: [],
      shops: [],
      others: hub.activeCharacters().filter((c) => c.path !== me),
      modes: hub.openModes(),
      unit: rules.capacity.unit,
      capacityMode: rules.capacity.mode,
      currencies: rules.currencies.filter((c) => c.display).map((c) => c.id).reverse(),
      money: hub.has("currencies"),
      parts: DEFAULT_INVENTORY_PARTS,
      categoryTabs: hub.categoryTabs().some((t) => t.name.trim()) ? [...new Set([...hub.categoryTabs().map((t) => t.name.trim()).filter(Boolean), OTHER_TAB])] : [],
    };
    await this.decorate(out.me.items, inv.items, me);
    if (hub.modeOpen("bank")) {
      const bank = await hub.readContainer(me, "bank");
      out.bank = this.view({ kind: "bank", path: me }, bank);
      await this.decorate(out.bank.items, bank.items, me);
    }
    if (hub.modeOpen("stash")) {
      for (const path of s.stashes) {
        try {
          const st = await hub.readContainer(path, "stash");
          if (hub.stashAllows(st, me)) {
            const v = this.view({ kind: "stash", path }, st);
            await this.decorate(v.items, st.items, me);
            out.stashes.push(v);
          }
        } catch {
          /* stash note gone */
        }
      }
    }
    if (hub.modeOpen("town")) {
      for (const path of s.merchants) {
        try {
          const shop = await this.actions.shop(path);
          const hagKey = `${me}|${path}`;
          const stock = shop.stock.map((line, i) => {
            const p = buyPrice(rules, shop, line, hub.lookup);
            return { ...this.itemView(line, i), price: p === undefined ? null : formatAmount(rules, p), priceValue: p ?? null };
          });
          await this.decorate(stock, shop.stock, me);
          const haggled = hagKey in s.haggled ? s.haggled[hagKey] : null;
          out.shops.push({
            path,
            name: shop.name,
            purse: shop.purse === null ? null : formatAmount(rules, shop.purse),
            stock,
            sell: inv.items.map((e) => {
              const p = sellPrice(rules, shop, e, hub.lookup, !!haggled);
              return p === undefined ? null : formatAmount(rules, p);
            }),
            haggle: { allowed: !!rules.trade.haggle && s.haggle, result: haggled, dc: rules.trade.haggle?.dc },
          });
        } catch {
          /* merchant note gone */
        }
      }
    }
    return out;
  }
}
