import { Notice, Setting, setIcon, type TextComponent } from "obsidian";
import type { Hub } from "../hub";
import type { CapacityMode, CapacityRound, Ruleset } from "../model/ruleset";
import { checkFormula } from "../model/formula";
import { IconSuggestModal } from "./IconSuggestModal";
import { MODULES, MODULE_IDS, type ModuleId } from "../settings";

/**
 * The modules of the player page (currencies, capacity, stats, equipment, inventory tabs, trade,
 * bank, loot): only those added are in use. Every change is saved and applied at once.
 */
export class ModulesSettings {
  private timer: number | null = null;

  constructor(private hub: Hub, private apply: () => Promise<void>, private redrawAll: () => void) {}

  private get r(): Ruleset {
    return this.hub.settings.rules;
  }

  /** Saves, then reloads the rules and the catalog once the typing stops. */
  private changed = async (redraw?: () => void) => {
    await this.hub.saveSettings();
    if (this.timer !== null) window.clearTimeout(this.timer);
    this.timer = window.setTimeout(() => {
      this.timer = null;
      void this.apply();
    }, 500);
    redraw?.();
  };

  /** Modules whose group is open (kept across redraws). */
  private open = new Set<string>();

  private body(id: ModuleId, box: HTMLElement, redraw: () => void) {
    switch (id) {
      case "currencies":
        return this.currencies(box, redraw);
      case "capacity":
        return this.capacity(box, redraw);
      case "stats":
        return this.stats(box, redraw);
      case "equipment":
        return this.equipment(box);
      case "categories":
        return this.categoryTabs(box);
      case "trade":
        return this.trade(box, redraw);
      case "bank":
        return this.bank(box);
      case "loot":
        return this.loot(box);
    }
  }

  /** The modules in use, each in its own group, and a menu to add the others. */
  draw(el: HTMLElement) {
    const s = this.hub.settings;
    if (this.hub.rulesError) el.createDiv({ cls: "player-hub-error", text: this.hub.rulesError });
    el.createDiv({ cls: "setting-item-description", text: "Only the modules added here are in use: without Currencies there is no money, without Capacity no limit, without Trade no merchants…" });
    for (const id of MODULE_IDS.filter((m) => s.modules.includes(m))) {
      this.group(el, MODULES[id].name, id, (b, r) => this.body(id, b, r), async () => {
        const needed = MODULE_IDS.filter((m) => s.modules.includes(m) && MODULES[m].needs?.includes(id));
        if (needed.length) return void new Notice(`${needed.map((m) => MODULES[m].name).join(", ")} needs ${MODULES[id].name}: remove it first.`);
        s.modules = s.modules.filter((m) => m !== id);
        await this.changedNow();
        this.redrawAll();
      });
    }
    const left = MODULE_IDS.filter((m) => !s.modules.includes(m));
    if (left.length) {
      let pick: ModuleId = left[0];
      const row = new Setting(el)
        .setName("Add a module")
        .setDesc(MODULES[pick].desc)
        .addDropdown((d) => {
          for (const m of left) d.addOption(m, MODULES[m].name);
          d.setValue(pick).onChange((v) => {
            pick = v as ModuleId;
            row.setDesc(MODULES[pick].desc);
          });
        })
        .addButton((b) =>
          b
            .setButtonText("Add")
            .setCta()
            .onClick(async () => {
              s.modules = MODULE_IDS.filter((m) => s.modules.includes(m) || m === pick || MODULES[pick].needs?.includes(m));
              this.open.add(pick);
              await this.changedNow();
              this.redrawAll();
            }),
        );
    }
    this.importer(el);
  }

  /** Saves and applies at once (modules added or removed). */
  private async changedNow() {
    await this.hub.saveSettings();
    await this.apply();
    this.hub.trigger("changed", []);
    this.hub.trigger("session");
  }

  /** A collapsible module group with a remove button, redrawn on its own when rows are added or removed. */
  private group(el: HTMLElement, title: string, id: string, fill: (box: HTMLElement, redraw: () => void) => void, remove: () => Promise<void>) {
    const d = el.createEl("details", { cls: "player-hub-rules-group" });
    d.open = this.open.has(id);
    d.ontoggle = () => (d.open ? this.open.add(id) : this.open.delete(id));
    const sum = d.createEl("summary");
    sum.createSpan({ text: title });
    const rm = sum.createSpan({ cls: "clickable-icon player-hub-module-remove", attr: { "aria-label": "Remove this module" } });
    setIcon(rm, "trash");
    rm.onclick = (e) => {
      e.preventDefault();
      void remove();
    };
    const box = d.createDiv();
    const redraw = () => {
      box.empty();
      fill(box, redraw);
    };
    redraw();
  }

  // ---------- field helpers ----------

  private num(t: TextComponent, get: () => number, set: (n: number) => void, opts: { min?: number; percent?: boolean } = {}) {
    const k = opts.percent ? 100 : 1;
    t.inputEl.type = "number";
    t.inputEl.addClass("player-hub-num");
    t.setValue(String(Math.round(get() * k * 1e6) / 1e6)).onChange(async (v) => {
      const n = parseFloat(v.replace(",", "."));
      const bad = isNaN(n) || (opts.min !== undefined && n < opts.min);
      t.inputEl.toggleClass("player-hub-invalid", bad);
      if (bad) return;
      set(n / k);
      await this.changed();
    });
    return t;
  }

  private txt(t: TextComponent, get: () => string, set: (v: string) => void, placeholder = "") {
    return t
      .setPlaceholder(placeholder)
      .setValue(get())
      .onChange(async (v) => {
        set(v.trim());
        await this.changed();
      });
  }

  private list(v: string[]): string {
    return v.join(", ");
  }
  private split(v: string): string[] {
    return v
      .split(",")
      .map((x) => x.trim())
      .filter(Boolean);
  }

  /** Rows being edited per map (rows without a name yet are kept here, not saved). */
  private rows = new Map<string, [string, string | number][]>();

  /**
   * Rows of name → value (sizes, market states, aliases). `value` adds the value control;
   * rows are saved without the ones that have no name.
   */
  private pairs<V extends string | number>(
    box: HTMLElement,
    redraw: () => void,
    id: string,
    map: () => Record<string, V>,
    set: (m: Record<string, V>) => void,
    labels: { key: string; add: string; blank: V },
    value: (s: Setting, get: () => V, put: (v: V) => Promise<void>) => void,
  ) {
    const rows = (this.rows.get(id) ?? Object.entries(map())) as [string, V][];
    this.rows.set(id, rows);
    const save = async () => {
      set(Object.fromEntries(rows.filter(([k]) => k)) as Record<string, V>);
      await this.changed();
    };
    rows.forEach((row, i) => {
      const s = new Setting(box).setClass("player-hub-rule").addText((t) =>
        t
          .setPlaceholder(labels.key)
          .setValue(row[0])
          .onChange(async (k) => {
            rows[i] = [k.trim(), rows[i][1]];
            await save();
          }),
      );
      value(s, () => rows[i][1], async (v) => {
        rows[i] = [rows[i][0], v];
        await save();
      });
      s.addExtraButton((b) =>
        b
          .setIcon("x")
          .setTooltip("Delete")
          .onClick(async () => {
            rows.splice(i, 1);
            await save();
            redraw();
          }),
      );
    });
    new Setting(box).addButton((b) =>
      b.setButtonText(labels.add).onClick(() => {
        rows.push(["", labels.blank]);
        redraw();
      }),
    );
  }

  /** Name → number rows. */
  private numberMap(box: HTMLElement, redraw: () => void, id: string, map: () => Record<string, number>, set: (m: Record<string, number>) => void, labels: { key: string; value: string; add: string }) {
    this.pairs<number>(box, redraw, id, map, set, { key: labels.key, add: labels.add, blank: 1 }, (s, get, put) =>
      s.addText((t) => {
        t.inputEl.type = "number";
        t.inputEl.addClass("player-hub-num");
        t.setPlaceholder(labels.value)
          .setValue(String(get()))
          .onChange(async (v) => {
            const n = parseFloat(v.replace(",", "."));
            t.inputEl.toggleClass("player-hub-invalid", isNaN(n));
            if (!isNaN(n)) await put(n);
          });
      }),
    );
  }

  // ---------- groups ----------

  private currencies(box: HTMLElement, redraw: () => void) {
    box.createDiv({
      cls: "setting-item-description",
      text: 'Value is in the smallest coin. Prices like "2 po 15 pa" use these ids. Untick "change" for coins never given as change (amounts are broken into the ticked ones).',
    });
    const list = this.r.currencies;
    list.forEach((c, i) => {
      const row = new Setting(box)
        .setClass("player-hub-rule")
        .addText((t) => this.txt(t, () => c.id, (v) => (c.id = v), "Id (e.g. gp)"))
        .addText((t) => this.num(t, () => c.value, (n) => (c.value = n), { min: 0.000001 }).setPlaceholder("Value"));
      const lab = row.controlEl.createEl("label", { cls: "player-hub-slot-check" });
      const cb = lab.createEl("input", { type: "checkbox" });
      cb.checked = c.display;
      lab.appendText("change");
      cb.onchange = async () => {
        c.display = cb.checked;
        await this.changed();
      };
      row.addExtraButton((b) =>
        b
          .setIcon("x")
          .setTooltip("Delete the currency")
          .setDisabled(list.length === 1)
          .onClick(async () => {
            list.splice(i, 1);
            await this.changed(redraw);
          }),
      );
    });
    new Setting(box).addButton((b) =>
      b.setButtonText("Add a currency").onClick(async () => {
        list.push({ id: "", value: (list[list.length - 1]?.value ?? 1) * 10, display: true });
        await this.changed(redraw);
      }),
    );
    new Setting(box).addButton((b) =>
      b.setButtonText("Sort by value").onClick(async () => {
        list.sort((a, b2) => a.value - b2.value);
        await this.changed(redraw);
      }),
    );
  }

  private capacity(box: HTMLElement, redraw: () => void) {
    const c = this.r.capacity;
    new Setting(box)
      .setName("Mode")
      .setDesc("Slots: each item uses a capacity from its size or capacity field. Weight: items count their weight. None: no limit.")
      .addDropdown((d) =>
        d
          .addOptions({ none: "None", slots: "Slots", weight: "Weight" })
          .setValue(c.mode)
          .onChange(async (v) => {
            c.mode = v as CapacityMode;
            await this.changed(redraw);
          }),
      );
    if (c.mode === "none") return;
    new Setting(box).setName("Unit").setDesc("Shown after amounts (e.g. PI, kg).").addText((t) => this.txt(t, () => c.unit, (v) => (c.unit = v)));
    new Setting(box)
      .setName("Base capacity")
      .setDesc("What a character carries; containers add their Holds value. An inventory block's `capacity:` overrides it.")
      .addText((t) => this.num(t, () => c.base, (n) => (c.base = n), { min: 0 }));
    new Setting(box)
      .setName("Equipped items are free")
      .setDesc("Equipped items don't count (their capacity is shown struck through).")
      .addToggle((t) =>
        t.setValue(c.equippedFree).onChange(async (v) => {
          c.equippedFree = v;
          await this.changed();
        }),
      );
    new Setting(box)
      .setName("Rounding")
      .setDesc("Rounds each line's capacity (or each category's, below).")
      .addDropdown((d) =>
        d
          .addOptions({ none: "No rounding", up: "Round up", down: "Round down", nearest: "Nearest" })
          .setValue(c.round)
          .onChange(async (v) => {
            c.round = v as CapacityRound;
            await this.changed();
          }),
      );
    new Setting(box)
      .setName("Stack by category")
      .setDesc("Lines of the same category are added up before rounding (e.g. 4.5 of equipment → 5).")
      .addToggle((t) =>
        t.setValue(c.stackByCategory).onChange(async (v) => {
          c.stackByCategory = v;
          await this.changed();
        }),
      );
    if (c.mode === "slots") {
      new Setting(box)
        .setName("Coins per unit")
        .setDesc("How many coins take one unit (0 = coins are free).")
        .addText((t) => this.num(t, () => c.coinsPerSlot, (n) => (c.coinsPerSlot = n), { min: 0 }));
      box.createEl("h4", { text: "Sizes" });
      box.createDiv({ cls: "setting-item-description", text: "Capacity of an item by its size, when it has no capacity of its own." });
      this.numberMap(box, redraw, "sizes", () => c.sizes, (m) => (c.sizes = m), { key: "Size (e.g. Small)", value: "Capacity", add: "Add a size" });
      new Setting(box)
        .setName("Default size")
        .setDesc("Size of items that have neither size nor capacity.")
        .addDropdown((d) => {
          d.addOption("", "—");
          for (const k of Object.keys(c.sizes)) if (k) d.addOption(k, k);
          d.setValue(c.defaultSize in c.sizes ? c.defaultSize : "").onChange(async (v) => {
            c.defaultSize = v;
            await this.changed();
          });
        });
    }
  }

  private stats(box: HTMLElement, redraw: () => void) {
    const s = this.r.stats;
    new Setting(box)
      .setName("Read from")
      .setDesc("Where the character's stats are: a field of a code block (e.g. the statblock) or of the frontmatter.")
      .addDropdown((d) =>
        d
          .addOptions({ statblock: "Code block", frontmatter: "Frontmatter" })
          .setValue(s.source)
          .onChange(async (v) => {
            s.source = v as Ruleset["stats"]["source"];
            await this.changed(redraw);
          }),
      );
    if (s.source === "statblock") new Setting(box).setName("Block").setDesc("Code block language.").addText((t) => this.txt(t, () => s.block, (v) => (s.block = v || "statblock")));
    new Setting(box)
      .setName("Field")
      .setDesc("A list of values in the order of the names below (e.g. stats: [15, 12, 20]). Empty: one field per stat name.")
      .addText((t) => this.txt(t, () => s.field, (v) => (s.field = v)));
    new Setting(box)
      .setName("Stat names")
      .setDesc("Comma-separated, in the field's order. Used in formulas, loot tables and haggling.")
      .addText((t) => {
        t.inputEl.addClass("player-hub-wide");
        this.txt(t, () => this.list(s.names), (v) => (s.names = this.split(v)));
      });
    new Setting(box)
      .setName("Modifier")
      .setDesc("Formula of a stat's modifier; x is the stat value. E.g. floor((x - 10) / 2).")
      .addText((t) => {
        t.inputEl.addClass("player-hub-wide");
        this.txt(t, () => s.modifier, (v) => (s.modifier = v || "x"));
      });
    new Setting(box)
      .setName("Qualified stat factor")
      .setDesc('"Strength(Skill)" in an equipment text counts as the modifier × this (never below 0).')
      .addText((t) => this.num(t, () => s.qualifiedFactor, (n) => (s.qualifiedFactor = n)));
    box.createEl("h4", { text: "Aliases" });
    box.createDiv({ cls: "setting-item-description", text: "Other names of a stat in item texts (e.g. Force → Strength)." });
    this.pairs<string>(box, redraw, "aliases", () => s.aliases, (m) => (s.aliases = m), { key: "Alias (e.g. Force)", add: "Add an alias", blank: s.names[0] ?? "" }, (row, get, put) =>
      row.addDropdown((d) => {
        for (const n of s.names) d.addOption(n, n);
        if (get() && !s.names.includes(get())) d.addOption(get(), get());
        d.setValue(get()).onChange((v) => void put(v));
      }),
    );
  }

  private trade(box: HTMLElement, redraw: () => void) {
    const t = this.r.trade;
    new Setting(box)
      .setName("Buyback")
      .setDesc("Share of the price merchants pay when buying from players (%). A merchant block can set its own.")
      .addText((x) => this.num(x, () => t.buyback, (n) => (t.buyback = n), { min: 0, percent: true }));
    new Setting(box)
      .setName("Sales tax")
      .setDesc("Added to what players pay (%).")
      .addText((x) => this.num(x, () => t.tax, (n) => (t.tax = n), { min: 0, percent: true }));
    box.createEl("h4", { text: "Market states" });
    box.createDiv({ cls: "setting-item-description", text: "Price multiplier per state; a merchant block's market: names them per category." });
    this.numberMap(box, redraw, "market", () => t.market, (m) => (t.market = Object.keys(m).length ? m : { Normal: 1 }), { key: "State (e.g. Shortage)", value: "×", add: "Add a state" });
    new Setting(box)
      .setName("Haggling")
      .setDesc("Players may roll once per merchant visit to get a better price (the DM allows it in the session).")
      .addToggle((x) =>
        x.setValue(!!t.haggle).onChange(async (v) => {
          t.haggle = v ? { roll: "1d20", dc: 15, bonus: 0.1 } : undefined;
          await this.changed(redraw);
        }),
      );
    const h = t.haggle;
    if (!h) return;
    new Setting(box)
      .setName("Haggle roll")
      .setDesc("Dice and stats, e.g. 1d20 + Charisma.")
      .addText((x) => this.txt(x, () => h.roll, (v) => (h.roll = v || "1d20")));
    new Setting(box).setName("Difficulty").addText((x) => this.num(x, () => h.dc, (n) => (h.dc = n)));
    new Setting(box)
      .setName("Bonus")
      .setDesc("Price change on success (%).")
      .addText((x) => this.num(x, () => h.bonus, (n) => (h.bonus = n), { min: 0, percent: true }));
  }

  private bank(box: HTMLElement) {
    const b = this.r.bank;
    box.createDiv({ cls: "setting-item-description", text: "Each character's bank block, opened by the DM in the session. A bank has no item limit unless its block sets capacity." });
    new Setting(box)
      .setName("Withdrawal fee")
      .setDesc("Taken on coins withdrawn from the bank (%).")
      .addText((x) => this.num(x, () => b.withdrawFee, (n) => (b.withdrawFee = n), { min: 0, percent: true }));
  }

  private loot(box: HTMLElement) {
    const l = this.r.loot;
    new Setting(box)
      .setName("Loot die")
      .setDesc("Rolled for each player, plus the table's stat modifier.")
      .addText((x) => this.txt(x, () => l.die, (v) => (l.die = v || "1d20")));
    new Setting(box)
      .setName("Default loot stat")
      .setDesc("Used when a loot table names none.")
      .addDropdown((d) => {
        d.addOption("", "— none —");
        for (const n of this.r.stats.names) d.addOption(n, n);
        if (l.defaultStat && !this.r.stats.names.includes(l.defaultStat)) d.addOption(l.defaultStat, l.defaultStat);
        d.setValue(l.defaultStat ?? "").onChange(async (v) => {
          l.defaultStat = v || undefined;
          await this.changed();
        });
      });
    new Setting(box)
      .setName("Extra draws from")
      .setDesc("Loot roll total from which extra draws start.")
      .addText((x) => this.num(x, () => l.baseline, (n) => (l.baseline = n)));
    new Setting(box)
      .setName("One more draw every")
      .setDesc("Points above that total for each extra draw (0 = never).")
      .addText((x) => this.num(x, () => l.extraDrawEvery, (n) => (l.extraDrawEvery = n), { min: 0 }));
  }

  /** Headings of the inventory and bank blocks (part of the player page, not a module). */
  headings(box: HTMLElement) {
    box.createDiv({ cls: "setting-item-description", text: "Headings of a character note under which its inventory and bank blocks are looked for, and written when missing. Comma-separated, first match wins." });
    for (const [type, label, fallback] of [
      ["inventory", "Inventory", "Inventory"],
      ["bank", "Bank", "Bank"],
    ] as const) {
      const get = () => this.r.pages.find((p) => p.type === type);
      new Setting(box).setName(label).addText((t) => {
        t.inputEl.addClass("player-hub-wide");
        this.txt(
          t,
          () => this.list(get()?.headings.filter(Boolean) ?? [fallback]),
          (v) => {
            const headings = this.split(v);
            const p = get();
            if (p) p.headings = headings.length ? headings : [fallback];
            else this.r.pages.push({ type, title: label, headings: headings.length ? headings : [fallback] });
          },
          fallback,
        );
      });
    }
  }

  private importer(box: HTMLElement) {
    let path = "";
    new Setting(box)
      .setName("Import a ruleset file")
      .setDesc("Replaces the rules of the modules (currencies, capacity, stats, trade, bank, loot) with those of a YAML file, or a note with a ```yaml block.")
      .addText((t) => t.setPlaceholder("Player Hub/ruleset.yaml").onChange((v) => (path = v.trim())))
      .addButton((b) =>
        b.setButtonText("Import").onClick(async () => {
          try {
            await this.hub.importRules(path || "Player Hub/ruleset.yaml");
            await this.hub.saveSettings();
            await this.apply();
            new Notice("Rules imported.");
            this.rows.clear();
            this.redrawAll();
          } catch (e) {
            new Notice(`Import failed: ${(e as Error).message}`);
          }
        }),
      );
  }

  /** A formula text area, checked as it is typed. */
  private formulaBox(parent: HTMLElement, value: string, placeholder: string, onChange: (v: string) => Promise<void>) {
    const ta = parent.createEl("textarea", { cls: "player-hub-formula", attr: { rows: "2", placeholder } });
    ta.value = value;
    const err = parent.createDiv({ cls: "player-hub-formula-error" });
    const check = () => {
      try {
        if (ta.value.trim()) checkFormula(ta.value);
        err.setText("");
        ta.removeClass("player-hub-invalid");
      } catch (e) {
        err.setText((e as Error).message);
        ta.addClass("player-hub-invalid");
      }
    };
    check();
    ta.oninput = async () => {
      check();
      await onChange(ta.value);
    };
  }

  /** Inventory tabs: items sorted by category. */
  private categoryTabs(el: HTMLElement) {
    const tabs = this.hub.settings.categoryTabs;
    el.createDiv({ cls: "setting-item-description", text: 'Inventory, bank and stash lists (in Obsidian and on the phone) get one tab per entry, holding the items whose category is listed (e.g. Equipment: "body, cape, 1H, 2H, shield"). Items no tab lists go in "Other".' });
    const box = el.createDiv();
    const changed = async (redraw = false) => {
      await this.hub.saveSettings();
      this.hub.trigger("changed");
      this.hub.trigger("session");
      if (redraw) draw();
    };
    const draw = () => {
      box.empty();
      tabs.forEach((tab, i) => {
        new Setting(box)
          .setClass("player-hub-rule")
          .addText((t) =>
            t
              .setPlaceholder("Tab name")
              .setValue(tab.name)
              .onChange(async (v) => {
                tab.name = v;
                await changed();
              }),
          )
          .addText((t) => {
            t.inputEl.addClass("player-hub-wide");
            t.setPlaceholder("Categories, comma-separated")
              .setValue(tab.categories)
              .onChange(async (v) => {
                tab.categories = v;
                await changed();
              });
          })
          .addExtraButton((b) =>
            b
              .setIcon("arrow-up")
              .setTooltip("Move up")
              .setDisabled(i === 0)
              .onClick(async () => {
                [tabs[i - 1], tabs[i]] = [tabs[i], tabs[i - 1]];
                await changed(true);
              }),
          )
          .addExtraButton((b) =>
            b
              .setIcon("x")
              .setTooltip("Delete the tab")
              .onClick(async () => {
                tabs.splice(i, 1);
                await changed(true);
              }),
          );
      });
      new Setting(box).addButton((b) =>
        b.setButtonText("Add a tab").onClick(async () => {
          tabs.push({ name: "", categories: "" });
          await changed(true);
        }),
      );
    };
    draw();
  }

  /** Equipment slots, equipment types, and the sheet fields computed from equipped items. */
  private equipment(el: HTMLElement) {
    const eq = this.hub.settings.equipment;
    el.createDiv({ cls: "setting-item-description", text: "Slots shown at the top of the Inventory tab. Players drag an item onto a slot its type allows; what was there goes back to the bag." });
    const box = el.createDiv();
    const changed = async (redraw = false) => {
      await this.hub.saveSettings();
      this.hub.trigger("session");
      if (redraw) draw();
    };
    const draw = () => {
      box.empty();
      new Setting(box)
        .setName("Type field")
        .setDesc("The item field (note frontmatter or data block) that gives its equipment type.")
        .addText((t) =>
          t.setValue(eq.typeField).onChange(async (v) => {
            eq.typeField = v.trim() || "category";
            await changed();
          }),
        );
      new Setting(box)
        .setName("Sheet block")
        .setDesc("Code block language of the character sheet the fields below are written to.")
        .addText((t) =>
          t.setValue(eq.sheetBlock).onChange(async (v) => {
            eq.sheetBlock = v.trim() || "statblock";
            await changed();
          }),
        );

      // Slots
      box.createEl("h4", { text: "Slots" });
      eq.slots.forEach((sl, i) => {
        new Setting(box)
          .setClass("player-hub-rule")
          .addText((t) =>
            t
              .setPlaceholder("Slot name (e.g. Main hand)")
              .setValue(sl.name)
              .onChange(async (v) => {
                sl.name = v.trim();
                await changed();
              }),
          )
          .addExtraButton((b) =>
            b
              .setIcon("arrow-up")
              .setTooltip("Move up")
              .setDisabled(i === 0)
              .onClick(async () => {
                [eq.slots[i - 1], eq.slots[i]] = [eq.slots[i], eq.slots[i - 1]];
                await changed(true);
              }),
          )
          .addExtraButton((b) =>
            b
              .setIcon("x")
              .setTooltip("Delete the slot")
              .onClick(async () => {
                eq.slots.splice(i, 1);
                for (const ty of eq.types) ty.slots = ty.slots.filter((x) => x !== sl.id);
                await changed(true);
              }),
          );
      });
      new Setting(box).addButton((b) =>
        b.setButtonText("Add a slot").onClick(async () => {
          eq.slots.push({ id: Math.random().toString(36).slice(2, 8), name: "" });
          await changed(true);
        }),
      );

      // Types
      box.createEl("h4", { text: "Equipment types" });
      box.createDiv({ cls: "setting-item-description", text: `An item whose "${eq.typeField}" matches a type can go in the slots ticked for it. "All" makes it take every ticked slot at once (e.g. a two-handed weapon). The icon and the value formula (computed on the item, with the player's stats) show on the item's line on the phone.` });
      eq.types.forEach((ty, i) => {
        const row = new Setting(box).setClass("player-hub-rule").addText((t) =>
          t
            .setPlaceholder("Type (e.g. 2H)")
            .setValue(ty.match)
            .onChange(async (v) => {
              ty.match = v.trim();
              await changed();
            }),
        );
        for (const sl of eq.slots) {
          const lab = row.controlEl.createEl("label", { cls: "player-hub-slot-check" });
          const cb = lab.createEl("input", { type: "checkbox" });
          cb.checked = ty.slots.includes(sl.id);
          lab.appendText(sl.name || "?");
          cb.onchange = async () => {
            ty.slots = eq.slots.filter((x) => (x.id === sl.id ? cb.checked : ty.slots.includes(x.id))).map((x) => x.id);
            await changed();
          };
        }
        const allLab = row.controlEl.createEl("label", { cls: "player-hub-slot-check", attr: { title: "Takes all its slots at once" } });
        const all = allLab.createEl("input", { type: "checkbox" });
        all.checked = ty.all;
        allLab.appendText("All");
        all.onchange = async () => {
          ty.all = all.checked;
          await changed();
        };
        row.addButton((b) => {
          b.setTooltip(ty.icon ? `Icon: ${ty.icon} (click to change)` : "Icon shown next to the item's name on the phone").onClick(() =>
            new IconSuggestModal(this.hub.app, async (id) => {
              ty.icon = id;
              await changed(true);
            }).open(),
          );
          b.buttonEl.addClass("player-hub-icon-button");
          if (ty.icon) setIcon(b.buttonEl, ty.icon);
          else b.setButtonText("Icon");
        });
        row.addExtraButton((b) =>
          b
            .setIcon("x")
            .setTooltip("Delete the type")
            .onClick(async () => {
              eq.types.splice(i, 1);
              await changed(true);
            }),
        );
        this.formulaBox(box, ty.summary ?? "", "Value shown at the end of the item's line on the phone, e.g. \"{sum(tag('AC', material))} AC\"", async (v) => {
          ty.summary = v.trim() ? v : undefined;
          await changed();
        });
      });
      new Setting(box).addButton((b) =>
        b.setButtonText("Add a type").onClick(async () => {
          eq.types.push({ match: "", slots: [], all: false });
          await changed(true);
        }),
      );

      // Sheet fields
      box.createEl("h4", { text: "Character sheet fields" });
      const help = box.createDiv({ cls: "setting-item-description player-hub-formula-help" });
      help.innerHTML =
        "Each field of the character's sheet is computed from the equipped items (of the listed types, or all). It is removed when none is equipped.<br>" +
        "<code>names()</code> <code>links()</code> <code>count()</code> · <code>sum(x)</code> <code>max(x)</code> <code>min(x)</code> <code>first(x)</code> <code>list(x)</code> <code>join(x, \", \")</code> · <code>merge(field)</code> merges name/desc lists · " +
        "<code>tag(\"AC\", field, …)</code> sums every \"&lt;expression&gt; AC\" written in those fields (stats count as their modifier) · <code>at(field, 1)</code> · <code>signed(x)</code> · <code>max(a, b)</code> <code>min(a, b)</code> (e.g. <code>max(x, 0)</code>: never below 0) · <code>\"text {x}\"</code>. " +
        "Inside sum/list/…, a word is a field of the item; outside, a field of the sheet.";
      eq.mappings.forEach((m, i) => {
        const wrap = box.createDiv({ cls: "player-hub-mapping" });
        new Setting(wrap)
          .setClass("player-hub-rule")
          .addText((t) =>
            t
              .setPlaceholder("Sheet field (e.g. ac)")
              .setValue(m.target)
              .onChange(async (v) => {
                m.target = v.trim();
                await changed();
              }),
          )
          .addText((t) =>
            t
              .setPlaceholder("Types (empty = all)")
              .setValue(m.types.join(", "))
              .onChange(async (v) => {
                m.types = v.split(",").map((x) => x.trim()).filter(Boolean);
                await changed();
              }),
          )
          .addExtraButton((b) =>
            b
              .setIcon("arrow-up")
              .setDisabled(i === 0)
              .onClick(async () => {
                [eq.mappings[i - 1], eq.mappings[i]] = [eq.mappings[i], eq.mappings[i - 1]];
                await changed(true);
              }),
          )
          .addExtraButton((b) =>
            b
              .setIcon("x")
              .setTooltip("Delete")
              .onClick(async () => {
                eq.mappings.splice(i, 1);
                await changed(true);
              }),
          );
        this.formulaBox(wrap, m.formula, 'Formula, e.g. sum(tag("AC", material, enchant))', async (v) => {
          m.formula = v;
          await changed();
        });
      });
      new Setting(box).addButton((b) =>
        b.setButtonText("Add a field").onClick(async () => {
          eq.mappings.push({ target: "", formula: "", types: [] });
          await changed(true);
        }),
      );

      // Preview / apply
      const chars = this.hub.characters();
      let who = chars[0]?.path ?? "";
      const out = box.createDiv({ cls: "player-hub-formula-preview" });
      new Setting(box)
        .setName("Try it")
        .setDesc("Computes the fields for a character without writing, or writes them to every character sheet.")
        .addDropdown((d) => {
          for (const c of chars) d.addOption(c.path, c.name);
          d.setValue(who).onChange((v) => (who = v));
        })
        .addButton((b) =>
          b.setButtonText("Preview").onClick(async () => {
            out.empty();
            if (!who) return;
            try {
              for (const r of await this.hub.equipment.preview(who)) out.createDiv({ text: `${r.target}: ${r.value}` });
            } catch (e) {
              out.createDiv({ text: (e as Error).message });
            }
          }),
        )
        .addButton((b) =>
          b.setButtonText("Update all sheets").onClick(async () => {
            for (const c of chars) await this.hub.equipment.applySheet(c.path).catch((e) => new Notice(`${c.name}: ${(e as Error).message}`));
            new Notice("Character sheets updated.");
          }),
        );
      box.appendChild(out);
    };
    draw();
  }

}
