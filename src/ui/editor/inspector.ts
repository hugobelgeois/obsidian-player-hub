/** The right column: the selected part's or element's settings. */
import { Notice, Setting, setIcon } from "obsidian";
import { ELEMENT_TYPES, PASSES, cloneElement, clonePart, findParent, type TextFormat, tableColumns, type ElementType, type DataSource, type LayoutElement, type LayoutPart, type MenuDef } from "../../layout/model";
import { fsToElements } from "../../layout/fantasy";
import { PIECE_KINDS, type PieceKind } from "../../vault/pieces";
import { PART_EXAMPLES, examplePart } from "../../kit/layouts";
import { layoutSwitches } from "../../layout/switches";
import { globalElementName, makeGlobalElement } from "../../layout/globals";
import type { LayoutEditor } from "../LayoutEditor";
import { drawActions, paramRows } from "./actions";
import { textField, toggleField, codeField, formatBar, visibilityField, numberField, tableField } from "./forms";
import { ELEMENT_SCRIPT_HELP, SETUP_HELP, EXPR_HELP } from "./helpers";
import { drawPalette } from "./palette";

export function drawInspector(ed: LayoutEditor) {
  const el = ed.inspectorEl;
  el.empty();
  if (!ed.sel) {
    el.createDiv({ cls: "phle-hint", text: "Select a part or an element to change it." });
    return;
  }
  const many = ed.selected();
  if (many.length > 1) {
    el.createDiv({ cls: "phle-head", text: `${many.length} elements selected` });
    el.createDiv({ cls: "phle-hint", text: "Shift+click selects a range, Ctrl+click adds or takes out one. Ctrl+C copies them, Delete removes them (Ctrl+Z undoes, Ctrl+Y redoes)." });
    new Setting(el).addButton((b) => b.setButtonText("Copy").onClick(() => ed.copy())).addButton((b) => b.setWarning().setButtonText("Delete").onClick(() => ed.deleteSelected()));
    return;
  }
  if (ed.sel.el) drawElementSettings(ed, el, ed.sel.part, ed.sel.el);
  else drawPartSettings(ed, el, ed.sel.part);
}

/** Editing a menu: its name, title and variables (what whoever opens it fills). */
function drawMenuSettings(ed: LayoutEditor, el: HTMLElement, part: LayoutPart, m: MenuDef) {
  el.createDiv({ cls: "phle-head", text: "Menu" });
  el.createDiv({ cls: "phle-hint", text: "A panel over the page, opened by an element's action \"Open a menu\". Put elements in it as in a part: Inputs for what the player fills, Buttons whose actions use them." });
  textField(ed, el, "Name", "How actions name it (Settings → Menus).", () => m.name, (v) => {
    m.name = v.trim() || m.name;
    part.name = m.name;
  });
  textField(ed, el, "Title", "Shown at its top. May hold {expressions} of its variables, e.g. {who}.", () => m.title, (v) => (m.title = v.trim() || undefined), m.name, true);
  const box = el.createDiv();
  const draw = () => {
    box.empty();
    new Setting(box)
      .setName("Variables")
      .setDesc("What whoever opens it gives (each action opening it fills them). Its elements read them by name: drag them from the Data list.")
      .addButton((b) =>
        b.setIcon("plus").setTooltip("Add a variable").onClick(() => {
          (m.vars ??= []).push({ name: `value${(m.vars?.length ?? 0) + 1}` });
          ed.changed("tree");
          draw();
        }),
      );
    for (const v of m.vars ?? []) {
      new Setting(box)
        .setClass("phle-param")
        .addText((t) =>
          t
            .setPlaceholder("name")
            .setValue(v.name)
            .onChange((x) => {
              v.name = x.trim().replace(/[^\p{L}\p{N}_$]/gu, "_");
              ed.changed("tree");
            }),
        )
        .addText((t) =>
          t
            .setPlaceholder("What it is (optional)")
            .setValue(v.desc ?? "")
            .onChange((x) => {
              v.desc = x.trim() || undefined;
              ed.changed("none");
            }),
        )
        .addExtraButton((b) =>
          b
            .setIcon("trash")
            .setTooltip("Remove")
            .onClick(() => {
              m.vars = (m.vars ?? []).filter((x) => x !== v);
              ed.changed("tree");
              draw();
            }),
        );
    }
  };
  draw();
}

function drawPartSettings(ed: LayoutEditor, el: HTMLElement, part: LayoutPart) {
  if (ed.o.menu) return drawMenuSettings(ed, el, part, ed.o.menu);
  el.createDiv({ cls: "phle-head", text: "Part" });
  if (ed.o.globalElement) {
    el.createDiv({
      cls: "phle-hint",
      text: "Only the global element is edited here; this part is the one around it in a tab, for the live view. Change the part in that tab's layout.",
    });
    return;
  }
  const i = ed.parts.indexOf(part);
  new Setting(el)
    .setName("Name")
    .addText((t) =>
      t.setValue(part.name).onChange((v) => {
        part.name = v.trim();
        ed.changed("tree");
      }),
    )
    .addExtraButton((b) =>
      b
        .setIcon("copy")
        .setTooltip("Duplicate")
        .setDisabled(!!ed.o.globalOnly)
        .onClick(() => {
          if (ed.o.globalOnly) return;
          const c = clonePart(part);
          c.name = `${part.name} (copy)`;
          ed.parts.splice(i + 1, 0, c);
          ed.sel = { part: c, el: null };
          ed.changed("all");
        }),
    )
    .addExtraButton((b) =>
      b
        .setIcon("rotate-ccw")
        .setTooltip(part.origin && PART_EXAMPLES[part.origin] ? `Reset to the "${PART_EXAMPLES[part.origin].name}" example` : "Only parts made from an example can be reset")
        .setDisabled(!(part.origin && PART_EXAMPLES[part.origin]))
        .onClick(() => {
          const ex = part.origin ? examplePart(part.origin) : null;
          if (!ex) return;
          ed.remember();
          ed.parts[i] = ex;
          ed.sel = { part: ex, el: null };
          ed.changed("all");
        }),
    )
    .addExtraButton((b) =>
      b
        .setIcon("trash")
        .setTooltip(ed.o.globalOnly ? "Delete it in Settings → Parts" : "Delete this part")
        .setDisabled(!!ed.o.globalOnly)
        .onClick(() => ed.deletePart(part)),
    );
  // What it reads is set by what is put in it (a code block's fields, an example part); its settings show here.
  if (part.source === "block") {
    new Setting(el)
      .setName("Code block")
      .setDesc("The language of the block: its YAML is the part's data (the first such block of the tab). statblock, inventory, or any other.")
      .addText((t) =>
        t
          .setPlaceholder("statblock")
          .setValue(part.block ?? "")
          .onChange((v) => {
            part.block = v.trim() || undefined;
            ed.changed("tree");
            drawPalette(ed);
          }),
      );
    new Setting(el)
      .setName("Fantasy Statblocks layout")
      .setDesc(
        ed.fsLayouts.length
          ? "Optional. Lists its fields on the left (else the block's own keys, from the drawn note), and can place them all as it arranges them."
          : "Optional; none found (is that plugin on?). The block's own keys are listed on the left.",
      )
      .addDropdown((d) => {
        d.addOption("", "None");
        for (const l of ed.fsLayouts) d.addOption(l.name, l.name);
        if (part.statblock && !ed.fsLayouts.some((l) => l.name === part.statblock)) d.addOption(part.statblock, `${part.statblock} (missing)`);
        d.setValue(part.statblock ?? "").onChange((v) => {
          part.statblock = v || undefined;
          ed.changed("all");
        });
      })
      .addButton((b) =>
        b
          .setButtonText("Place all its fields")
          .setTooltip("Adds the layout's groups and fields as elements, as Fantasy Statblocks arranges them")
          .setDisabled(!part.statblock)
          .onClick(() => {
            const fs = ed.fsLayouts.find((l) => l.name === part.statblock);
            if (!fs) return;
            const { elements, skipped } = fsToElements(fs);
            part.elements.push(...elements);
            if (skipped) new Notice(`${skipped} block(s) of "${fs.name}" have no equivalent (scripts, dice actions…): add elements with scripts for them.`);
            ed.changed("all");
          }),
      );
    el.createDiv({ cls: "phle-hint", text: "Fields marked editable are written back into the note's block when a player changes them." });
  }
  if (part.source === "action") {
    new Setting(el)
      .setName("Action")
      .setDesc("Its result is the part's data (ctx.data); its names can be used directly in expressions.")
      .addDropdown((d) => {
        d.addOption("", "Choose…");
        for (const a of ed.o.actions) d.addOption(a, a);
        if (part.action && !ed.o.actions.includes(part.action)) d.addOption(part.action, `${part.action} (missing)`);
        d.setValue(part.action ?? "").onChange((v) => {
          part.action = v || undefined;
          ed.changed("tree");
        });
      });
    if (ed.o.developer) textField(ed, el, "Arguments", "JSON, e.g. {\"page\": 2}. Empty: none.", () => part.args, (v) => (part.args = v.trim() || undefined), "{}");
  }
  toggleField(ed, el, "Only on the player's own note", "Hidden on notes of other characters.", () => !!part.ownOnly, (v) => (part.ownOnly = v || undefined));
  textField(ed, el, "Show when", `Shown only when this is true. ${EXPR_HELP}`, () => part.when, (v) => (part.when = v.trim() || undefined));
  visibilityField(ed, el, part);
  if (!ed.o.developer) {
    if (part.setup?.trim() || part.css?.trim()) el.createDiv({ cls: "phle-hint", text: "This part has a setup script or CSS: turn on Developer mode (Settings) to see them." });
    return;
  }
  codeField(ed, el, "Setup script", SETUP_HELP, () => part.setup, (v) => (part.setup = v.trim() ? v : undefined), 10);
  codeField(ed, el, "CSS", "Looks of the part's own classes (write them in the elements' Style).", () => part.css, (v) => (part.css = v.trim() ? v : undefined), 6);
}

function drawElementSettings(ed: LayoutEditor, el: HTMLElement, part: LayoutPart, e: LayoutElement) {
  const info = ELEMENT_TYPES[e.type];
  const head = el.createDiv({ cls: "phle-head phle-el-head" });
  setIcon(head.createSpan({ cls: "phle-row-icon" }), info.icon);
  head.createSpan({ text: info.name });
  el.createDiv({ cls: "phle-hint", text: info.desc });

  const where = () => findParent(part.elements, e.id);
  new Setting(el)
    .setName("Element")
    .addExtraButton((b) =>
      b.setIcon("arrow-up").setTooltip("Move up").onClick(() => {
        const p = where();
        if (!p || p.index === 0) return;
        [p.list[p.index - 1], p.list[p.index]] = [p.list[p.index], p.list[p.index - 1]];
        ed.changed();
      }),
    )
    .addExtraButton((b) =>
      b.setIcon("arrow-down").setTooltip("Move down").onClick(() => {
        const p = where();
        if (!p || p.index === p.list.length - 1) return;
        [p.list[p.index + 1], p.list[p.index]] = [p.list[p.index], p.list[p.index + 1]];
        ed.changed();
      }),
    )
    .addExtraButton((b) =>
      b.setIcon("copy").setTooltip("Duplicate").onClick(() => {
        const p = where();
        if (!p || e === ed.o.globalElement) return;
        const c = cloneElement(e);
        p.list.splice(p.index + 1, 0, c);
        ed.sel = { part, el: c };
        ed.changed("all");
      }),
    )
    .addExtraButton((b) =>
      b.setIcon("trash").setTooltip(e === ed.o.globalElement ? "Delete it in Settings → Parts" : "Delete (with what is inside)").onClick(() => {
        const p = where();
        if (!p || e === ed.o.globalElement) return;
        ed.remember();
        p.list.splice(p.index, 1);
        ed.sel = { part, el: null };
        ed.changed("all");
      }),
    );
  drawGlobalSetting(ed, el, part, e);

  const t = e.type;
  const label: Partial<Record<ElementType, [string, string]>> = {
    group: ["Title", "Optional. May hold {expressions}."],
    list: ["Title", "Optional."],
    collapse: ["Title", "What is shown closed."],
    text: ["Text", "With {expressions}: \"{purse}\", \"Level {lvl}\" (names of what its parent passes down)."],
    field: ["Label", "Shown before (or above) the value."],
    button: ["Label", "May hold {expressions}."],
    row: ["Tab name", "When this is a tab of a Tabs element."],
    grid: ["Tab name", "When this is a tab of a Tabs element."],
    input: ["Label", "Shown above it. May hold {expressions}."],
  };
  if (label[t]) textField(ed, el, label[t]![0], label[t]![1], () => e.label, (v) => (e.label = v || undefined), "", t !== "row" && t !== "grid" && t !== "list");
  const value: Partial<Record<ElementType, string>> = {
    field: "Value",
    table: "Value",
    bar: "Value",
    image: "Image",
    icon: "SVG markup",
    list: "Entries",
    input: "Starting value",
  };
  if (value[t]) textField(ed, el, value[t]!, EXPR_HELP, () => e.path, (v) => (e.path = v.trim() || undefined), "hp");
  // (an Input's data is its choices: in its own settings)
  if (t !== "note" && t !== "script" && t !== "input" && t !== "page") drawSource(ed, el, e);

  if (t === "field") {
    new Setting(el)
      .setName("Display")
      .addDropdown((d) =>
        d
          .addOptions({ inline: "Label: value", stacked: "Label above the value", value: "Value only" })
          .setValue(e.display ?? "inline")
          .onChange((v) => {
            e.display = v;
            ed.changed("tree");
          }),
      );
    textField(ed, el, "When empty", "Shown when there is no value (empty: the field is hidden).", () => e.fallback, (v) => (e.fallback = v || undefined), "—");
    toggleField(ed, 
      el,
      "Editable",
      part.source === "block" ? "Players can change it from the phone; it is written into the note's code block." : "Only fields of a code block part (and named by a plain path) can be changed.",
      () => !!e.editable,
      (v) => (e.editable = v || undefined),
    );
  }
  if (t === "table") {
    drawColumns(ed, el, e);
    textField(ed, el, "When empty", "", () => e.fallback, (v) => (e.fallback = v || undefined), "—");
  }
  if (t === "bar") {
    textField(ed, el, "Maximum", EXPR_HELP, () => e.max, (v) => (e.max = v.trim() || undefined), "max");
    toggleField(ed, el, "Show the number", "\"12 / 20\" after the bar.", () => !!e.showValue, (v) => (e.showValue = v || undefined));
    toggleField(
      ed,
      el,
      "Players can change it",
      part.source === "block" ? "They hold the bar and slide to the new value, or tap its number to type it. It is written into the note's code block." : "Only bars of a code block part can be changed.",
      () => !!e.editable,
      (v) => {
        e.editable = v || undefined;
        ed.changed("all");
      },
    );
    if (e.editable) {
      textField(ed, el, "Field written", "The code block's field it changes (e.g. current_hp). Empty: its Value, when that is a field.", () => e.writes, (v) => (e.writes = v.trim() || undefined), "current_hp");
      textField(ed, el, "Smallest", "The lowest it can be slid or typed to (empty: 0).", () => e.min, (v) => (e.min = v.trim() || undefined), "0");
      textField(ed, el, "Only when", "Optional: players change it only when this is true (e.g. !part.off('hp')).", () => e.editWhen, (v) => (e.editWhen = v.trim() || undefined));
    }
  }
  if (t === "input") drawInputSettings(ed, el, e);
  if (t === "page") drawPageSettings(ed, el, e);
  if (t === "grid") numberField(ed, el, "Columns", "None: as many as fit.", () => e.columns, (v) => (e.columns = v));
  if (t === "collapse") toggleField(ed, el, "Open at first", "", () => !!e.open, (v) => (e.open = v || undefined));
  if (t === "note") {
    const [kind, n] = (e.piece ?? "").split(":");
    new Setting(el)
      .setName("Shows")
      .setDesc("The tab's whole text, or one piece of it: the same piece (e.g. the first table) of every note.")
      .addDropdown((d) => {
        d.addOption("", "The whole text");
        for (const [k, i] of Object.entries(PIECE_KINDS)) d.addOption(k, i.name);
        d.setValue(kind ?? "").onChange((v) => {
          e.piece = v ? `${v}:${Number(n) || 1}` : undefined;
          ed.changed("all");
        });
      });
    if (e.piece)
      numberField(ed, el, `Which ${PIECE_KINDS[kind as PieceKind]?.name.toLowerCase() ?? "piece"}`, "1 for the first of the tab, 2 for the second…", () => Number(n) || 1, (v) => {
        e.piece = `${kind}:${v ?? 1}`;
      });
    else toggleField(ed, el, "Hide statblocks", "When they are drawn by elements of this layout.", () => !!e.hideStatblocks, (v) => (e.hideStatblocks = v || undefined));
  }
  if (t === "list") {
    new Setting(el)
      .setName("Look")
      .addDropdown((d) =>
        d
          .addOptions({ lines: "Lines", grid: "Grid", stack: "Stacked", inline: "Side by side" })
          .setValue(e.layout ?? "lines")
          .onChange((v) => {
            e.layout = v;
            ed.changed("all");
          }),
      );
    if (e.layout === "grid") numberField(ed, el, "Columns", "None: as many as fit.", () => e.columns, (v) => (e.columns = v));
    textField(ed, el, "Keep when", "Entries for which this is true (item is the entry).", () => e.filter, (v) => (e.filter = v.trim() || undefined), "item.qty > 0");
    textField(ed, el, "Tabs by", "Groups the entries in tabs by this (e.g. item.category).", () => e.tabsBy, (v) => (e.tabsBy = v.trim() || undefined), "item.tab");
    textField(ed, el, "Tab order", "An expression giving the tab names in order.", () => e.tabOrder, (v) => (e.tabOrder = v.trim() || undefined));
    toggleField(ed, el, "\"All\" tab", "", () => e.tabAll !== false, (v) => (e.tabAll = v));
    textField(ed, el, "Next to the tabs", "Text at the right of the tabs (tab = the open one, null for All).", () => e.tabInfo, (v) => (e.tabInfo = v.trim() || undefined));
    textField(ed, el, "When empty", "Empty: nothing.", () => e.empty, (v) => (e.empty = v), "Empty");
  }
  if (t === "text" || t === "field" || t === "button") formatBar(ed, el, e);
  if (t === "script" && ed.o.developer) textField(ed, el, "Vault file", "Optional: a .js file run instead of the script below.", () => e.file, (v) => (e.file = v.trim() || undefined), "Scripts/part.js");

  textField(ed, el, "Show when", `Shown only when this is true. ${EXPR_HELP}`, () => e.when, (v) => (e.when = v.trim() || undefined), "item.equipped");
  visibilityField(ed, el, e);
  toggleField(ed, el, "Hidden at first", "Not shown until an action (of this or another element) shows it.", () => !!e.startHidden, (v) => (e.startHidden = v || undefined));
  drawActions(ed, el, e);
  textField(ed, 
    el,
    "Style",
    "card, title, muted, big, bold, accent, small, right, center, tag, end, wide, h1, h2, h3, or classes of the part's CSS. May hold {expressions}.",
    () => e.style,
    (v) => (e.style = v.trim() || undefined),
    "card",
  );
  if (!ed.o.developer) {
    if (e.script?.trim() || e.file) el.createDiv({ cls: "phle-hint", text: "This element has a script: turn on Developer mode (Settings) to see it." });
    return;
  }
  codeField(ed, el, t === "script" ? "Script" : "Script (optional)", ELEMENT_SCRIPT_HELP, () => e.script, (v) => (e.script = v.trim() ? v : undefined), t === "script" ? 14 : 6);
}

/** A Note page: the action giving it, and that action's arguments. */
function drawPageSettings(ed: LayoutEditor, el: HTMLElement, e: LayoutElement) {
  const box = el.createDiv();
  const draw = () => {
    box.empty();
    const names: Record<string, string> = { "": "Choose…" };
    for (const n of ed.o.actions) names[n] = n;
    if (e.action && !names[e.action]) names[e.action] = `${e.action} (missing)`;
    new Setting(box)
      .setName("Page from")
      .setDesc("An action giving a page ({ html, css }: a note drawn by Obsidian, through hub.render), with its arguments. Nothing is shown when it gives none.")
      .addDropdown((d) =>
        d
          .addOptions(names)
          .setValue(e.action ?? "")
          .onChange((v) => {
            e.action = v || undefined;
            ed.changed("tree");
          }),
      );
    paramRows(ed, box, e, draw);
  };
  draw();
}

/** An Input's variable, its kind, and its bounds or choices. */
function drawInputSettings(ed: LayoutEditor, el: HTMLElement, e: LayoutElement) {
  textField(ed, el, "Variable", "What buttons read: input.<this name> (drag it from the Data list). In a list, {item} makes one per entry: coins.{item} gives input.coins, one value per entry.", () => e.key, (v) => (e.key = v.trim() || undefined), "amount");
  new Setting(el).setName("Kind").addDropdown((d) =>
    d
      .addOptions({ number: "A number", slider: "A number on a slider", text: "A text", choice: "One of a list" })
      .setValue(e.inputKind ?? "number")
      .onChange((v) => {
        e.inputKind = v as LayoutElement["inputKind"];
        ed.changed("all");
      }),
  );
  if ((e.inputKind ?? "number") === "number" || e.inputKind === "slider") {
    textField(ed, el, "Smallest", "A number, or a field (e.g. 0).", () => e.min, (v) => (e.min = v.trim() || undefined), "0");
    textField(ed, el, "Largest", "A number, or a field (e.g. item.qty). Empty: no limit.", () => e.max, (v) => (e.max = v.trim() || undefined));
    textField(ed, el, "Step", "How much − and + (or a notch of the slider) change it (e.g. 5). Empty: 1.", () => e.step, (v) => (e.step = v.trim() || undefined), "1");
    if (e.inputKind === "slider")
      new Setting(el)
        .setName("Shown only")
        .setDesc("The player can't move it: it shows its starting value, worked out again whenever another Input changes (e.g. the energy left after a spell).")
        .addToggle((t) =>
          t.setValue(!!e.shownOnly).onChange((v) => {
            e.shownOnly = v || undefined;
            ed.changed("all");
          }),
        );
  }
  if (e.inputKind === "choice") {
    const fromTable = e.source?.from === "table";
    new Setting(el)
      .setName("Choices from")
      .addDropdown((d) =>
        d
          .addOptions({ data: "A list of the data", table: "A column of a table" })
          .setValue(fromTable ? "table" : "data")
          .onChange((v) => {
            if (v === "table") e.source = { lang: "", from: "table", table: { note: "" } };
            else delete e.source;
            ed.changed("all");
          }),
      );
    if (fromTable) {
      tableField(ed, el, () => e.source?.table, (r) => (e.source = { lang: "", from: "table", table: r }), { name: "Column", desc: "Each row is a choice: this cell is shown, and is what the variable gets." });
      return;
    }
    textField(ed, el, "Choices", "A list to pick from: drag one from the Data list (e.g. others).", () => e.choices, (v) => (e.choices = v.trim() || undefined), "others");
    textField(ed, el, "Shown", "What each choice shows (item is the entry). Empty: its name or title.", () => e.choiceLabel, (v) => (e.choiceLabel = v.trim() || undefined), "item.name");
    textField(ed, el, "Gives", "What the variable gets (item is the entry). Empty: its path, id or key, else the entry.", () => e.choiceValue, (v) => (e.choiceValue = v.trim() || undefined), "item.path");
  }
}

/** Make it global, or (linked) its name and Unlink. */
/** Where a container's (or list's) data comes from: its parent, or code blocks (see DataSource). */
function drawSource(ed: LayoutEditor, el: HTMLElement, e: LayoutElement) {
  el.createDiv({ cls: "phle-head", text: "Data" });
  const src = e.source;
  const redraw = () => {
    ed.partData.clear();
    ed.contexts.clear();
    ed.changed("all");
  };
  new Setting(el)
    .setName("Data from")
    .setDesc(
      "What its elements read. Its parent: what the element around it passes down. A code block: its fields (e.g. purse, items), so its elements write `items`, not a long path. Other notes: a list, one entry per code block (each with `note` and `title`). A table: a list, one entry per row, its cells read by the column's name (item.Name).",
    )
    .addDropdown((d) =>
      d
        .addOptions({ "": "Its parent", tab: "A code block of this tab", note: "A code block of this note", notes: "Code blocks of other notes", switch: "Notes the DM picks (session switch)", table: "A table of a note" })
        .setValue(src ? (src.from ?? "tab") : "")
        .onChange((v) => {
          if (!v) delete e.source;
          else if (v === "table") e.source = { lang: "", from: "table", table: e.source?.table ?? { note: "" } };
          else {
            e.source = { ...(e.source ?? { lang: "" }), from: v as NonNullable<DataSource["from"]> };
            delete e.source.table;
          }
          if (e.source?.from === "tab") delete e.source.from;
          redraw();
        }),
    );
  if (!src) {
    if (PASSES.has(e.type)) textField(ed, el, "Reads", "Optional: one value of what its parent passes down (its elements then read inside it). Drag a field of the Data list onto it to set it.", () => e.path, (v) => (e.path = v.trim() || undefined), "items");
    return;
  }
  if (src.from === "table") {
    tableField(ed, el, () => src.table, (r) => {
      src.table = r;
      ed.partData.clear();
      ed.contexts.clear();
    });
    if (e.type === "list") el.createDiv({ cls: "phle-hint", text: "Its elements read the row's cells by column name: drag them from the Data list." });
    return;
  }
  new Setting(el)
    .setName("Code block")
    .setDesc("The language of the block: inventory for ```inventory.")
    .addText((t) =>
      t
        .setPlaceholder("inventory")
        .setValue(src.lang)
        .onChange((v) => {
          src.lang = v.trim();
          ed.changed("tree");
        }),
    );
  if (src.from === "notes")
    textField(ed, el, "Folder", "Only notes in this folder (empty: anywhere). Players get only the notes they may see.", () => src.folder, (v) => (src.folder = v.trim() || undefined), "Shops");
  if (src.from === "switch") {
    const keys = layoutSwitches([{ parts: ed.parts }]).map((x) => x.key);
    textField(ed, el, "Switch key", `The session switch whose picked notes are read${keys.length ? ` (in this tab: ${keys.join(", ")})` : ""}. Players get them even when they can't browse them.`, () => src.key, (v) => (src.key = v.trim() || undefined), "merchants");
  }
  new Setting(el)
    .setName("Read through")
    .setDesc("Optional: an action given { block: { lang, note, source } } whose result is read instead of the block's YAML (e.g. with item names and prices worked out).")
    .addDropdown((d) => {
      d.addOption("", "The block's YAML");
      for (const a of ed.o.actions) d.addOption(a, a);
      if (src.view && !ed.o.actions.includes(src.view)) d.addOption(src.view, `${src.view} (missing)`);
      d.setValue(src.view ?? "").onChange((v) => {
        src.view = v || undefined;
        redraw();
      });
    });
  if (PASSES.has(e.type) || e.type === "list") textField(ed, el, "Then reads", "Optional: one value of it (its elements read inside that).", () => e.path, (v) => (e.path = v.trim() || undefined), "items");
}

function drawGlobalSetting(ed: LayoutEditor, el: HTMLElement, part: LayoutPart, e: LayoutElement) {
  const globals = ed.o.globalElements;
  if (!globals) return;
  if (e.global) {
    const g = new Setting(el)
      .setName("Global element")
      .setDesc(
        e === ed.o.globalElement
          ? "Its name in Settings → Parts. Editing it here changes it in every tab holding it."
          : "Linked: editing it (or what is inside it) here changes it in every tab holding it. Unlink to make it a copy of its own here.",
      )
      .addText((t) =>
        t.setPlaceholder(globalElementName({ ...e, globalName: undefined })).setValue(e.globalName ?? "").onChange((v) => {
          e.globalName = v.trim() || undefined;
          ed.changed("none");
          drawPalette(ed);
        }),
      );
    if (e !== ed.o.globalElement)
      g.addButton((b) =>
        b
          .setIcon("unlink")
          .setButtonText("Unlink")
          .onClick(() => ed.unlinkElement(part, e)),
      );
    new Setting(el)
      .setName("Draws code blocks in notes")
      .setDesc(
        "Languages, comma-separated (inventory, bank, stash): such code blocks in your notes are drawn by this element, as on the phone. Give it (or an element in it) Data from a code block of these languages: it reads the block drawn. Actions run as the DM.",
      )
      .addText((t) =>
        t
          .setPlaceholder("inventory, bank")
          .setValue(e.vaultBlocks ?? "")
          .onChange((v) => {
            e.vaultBlocks = v.trim() || undefined;
            ed.changed("none");
          }),
      );
    return;
  }
  new Setting(el)
    .setName("Make it global")
    .setDesc("Saves it, with what is inside it, in Settings → Parts, so other parts and tabs can hold it too. It stays here, linked: edits change it everywhere.")
    .addButton((b) =>
      b
        .setIcon("link")
        .setButtonText("Make it global")
        .onClick(() => {
          makeGlobalElement(e, globals);
          ed.changed("all");
        }),
    );
}

/**
 * A table's columns as tabs: click one to change it (header, the name it reads, its format), drag
 * them to reorder, + adds one. Then the header row: shown or not, and its format.
 */
function drawColumns(ed: LayoutEditor, el: HTMLElement, e: LayoutElement) {
  if (!e.cols) {
    // Tables made before columns: their comma separated headers become columns.
    e.cols = tableColumns(e);
    delete e.headers;
  }
  const cols = e.cols;
  const box = el.createDiv({ cls: "phle-cols" });
  let dragFrom: number | null = null;
  const draw = () => {
    box.empty();
    let open = Math.min(ed.openCol.get(e.id) ?? 0, Math.max(0, cols.length - 1));
    new Setting(box).setName("Columns").setDesc(cols.length ? "Click a column to change it, drag to reorder, + to add one." : "None: a list of values shows in one row; rows of a list show all their names. + adds a column.");
    const strip = box.createDiv({ cls: "phle-col-tabs" });
    const tabs: HTMLElement[] = [];
    cols.forEach((c, i) => {
      const tab = strip.createEl("button", { cls: "phle-col-tab" + (i === open ? " is-active" : ""), text: c.name || `Column ${i + 1}`, attr: { draggable: "true" } });
      tabs.push(tab);
      tab.onclick = () => {
        ed.openCol.set(e.id, i);
        draw();
      };
      tab.ondragstart = (ev) => {
        ev.stopPropagation();
        dragFrom = i;
        ev.dataTransfer?.setData("text/plain", c.name);
      };
      tab.ondragend = () => (dragFrom = null);
      const after = (ev: DragEvent) => {
        const r = tab.getBoundingClientRect();
        return ev.clientX > r.left + r.width / 2;
      };
      tab.ondragover = (ev) => {
        if (dragFrom === null) return;
        ev.preventDefault();
        ev.stopPropagation();
        tab.toggleClass("drop-before", !after(ev));
        tab.toggleClass("drop-after", after(ev));
      };
      tab.ondragleave = () => tab.removeClass("drop-before", "drop-after");
      tab.ondrop = (ev) => {
        if (dragFrom === null) return;
        ev.preventDefault();
        ev.stopPropagation();
        const from = dragFrom;
        dragFrom = null;
        let to = i + (after(ev) ? 1 : 0);
        const [moved] = cols.splice(from, 1);
        if (from < to) to--;
        cols.splice(to, 0, moved);
        ed.openCol.set(e.id, to);
        ed.changed("tree");
        draw();
      };
    });
    const add = strip.createEl("button", { cls: "phle-col-add", attr: { "aria-label": "Add a column" } });
    setIcon(add, "plus");
    add.onclick = () => {
      cols.push({ name: `Column ${cols.length + 1}` });
      ed.openCol.set(e.id, cols.length - 1);
      ed.changed("tree");
      draw();
    };
    const c = cols[open];
    if (!c) return;
    const panel = box.createDiv({ cls: "phle-col-panel" });
    new Setting(panel).setName("Header").addText((t) =>
      t.setValue(c.name).onChange((v) => {
        c.name = v;
        tabs[open]?.setText(v || `Column ${open + 1}`);
        ed.changed("tree");
      }),
    );
    textField(ed, panel, "Reads", "The name in each row, for rows of a list (empty: the header). A list of values goes by position.", () => c.key, (v) => (c.key = v.trim() || undefined), c.name);
    formatBar(ed, panel, c, "Format");
    new Setting(panel).addButton((b) =>
      b
        .setWarning()
        .setButtonText("Delete this column")
        .onClick(() => {
          cols.splice(open, 1);
          open = Math.max(0, open - 1);
          ed.openCol.set(e.id, open);
          ed.changed("tree");
          draw();
        }),
    );
  };
  draw();
  toggleField(ed, el, "Header row", "Shows the columns' headers above the rows.", () => !e.hideHeader, (v) => (e.hideHeader = v ? undefined : true));
  const header = {
    get format() {
      return e.headerFormat;
    },
    set format(v: TextFormat | undefined) {
      e.headerFormat = v;
    },
  };
  formatBar(ed, el, header, "Header format");
}
