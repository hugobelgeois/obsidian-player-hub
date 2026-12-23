/** An element's actions (Actions section of the inspector). */
import { Notice, Setting, setIcon } from "obsidian";
import { ELEMENT_TYPES, EFFECTS, TRIGGERS, allElements, type ActionParam, type EffectKind, type ElementAction, type TriggerKind, type LayoutElement, type MenuVar } from "../../layout/model";
import type { LayoutEditor } from "../LayoutEditor";
import { textField, codeField, acceptData } from "./forms";
import { actionSummary, summary } from "./helpers";
import { drawInspector } from "./inspector";

/**
 * An element's actions: one card per trigger (tap, double tap, hold…), each with what it does
 * (show, hide or scroll to an element or a part, open a link, run an action) and, in Developer
 * mode, a script run after it.
 */
export function drawActions(ed: LayoutEditor, el: HTMLElement, e: LayoutElement) {
  const box = el.createDiv({ cls: "phle-actions" });
  const targets: Record<string, string> = { "": "Choose…" };
  for (const p of ed.parts) {
    targets[p.id] = `Part: ${p.name}`;
    const walk = (list: LayoutElement[], depth: number) => {
      for (const c of list) {
        if (c !== e) targets[c.id] = `${"\u00a0\u00a0".repeat(depth)}${ELEMENT_TYPES[c.type]?.name ?? c.type}${summary(c) ? `: ${summary(c)}` : ""}`;
        walk(c.children ?? [], depth + 1);
      }
    };
    walk(p.elements, 1);
  }
  const draw = () => {
    box.empty();
    new Setting(box)
      .setName("Actions")
      .setDesc("What tapping, holding… this element does on the phone (not in the live view here).")
      .addButton((b) =>
        b.setIcon("plus").setTooltip("Add an action").onClick(() => {
          const used = new Set((e.actions ?? []).map((a) => a.trigger));
          const trigger = (Object.keys(TRIGGERS) as TriggerKind[]).find((t) => !used.has(t)) ?? "tap";
          const id = Math.random().toString(36).slice(2, 10);
          // (in a menu, an action closes it once done)
          (e.actions ??= []).push({ id, trigger, effect: ed.o.menu ? "action" : "toggle", ...(ed.o.menu ? { closeMenu: true } : {}) });
          ed.openActions.add(id);
          ed.changed("tree");
          draw();
        }),
      );
    for (const a of e.actions ?? []) drawAction(ed, box, e, a, targets, draw);
  };
  draw();
}

function drawAction(ed: LayoutEditor, box: HTMLElement, e: LayoutElement, a: ElementAction, targets: Record<string, string>, redraw: () => void) {
  const open = ed.openActions.has(a.id);
  const card = box.createDiv({ cls: "phle-action" + (open ? " is-open" : "") });
  const effect = a.effect ?? "none";
  // The folded line: trigger → what it does; a click unfolds it.
  const head = card.createDiv({ cls: "phle-action-head" });
  setIcon(head.createSpan({ cls: "phle-action-fold" }), open ? "chevron-down" : "chevron-right");
  const menuNames = Object.fromEntries((ed.o.menus ?? []).map((m) => [m.id, m.name]));
  head.createSpan({ cls: "phle-action-sum", text: actionSummary(a, targets, menuNames) });
  const del = head.createSpan({ cls: "phle-action-del clickable-icon", attr: { "aria-label": "Remove this action" } });
  setIcon(del, "trash");
  del.onclick = (ev) => {
    ev.stopPropagation();
    e.actions = (e.actions ?? []).filter((x) => x !== a);
    if (!e.actions.length) e.actions = undefined;
    ed.openActions.delete(a.id);
    ed.changed("tree");
    redraw();
  };
  head.onclick = () => {
    if (open) ed.openActions.delete(a.id);
    else ed.openActions.add(a.id);
    redraw();
  };
  if (!open) return;
  new Setting(card).setName("When").addDropdown((d) =>
    d
      .addOptions(TRIGGERS)
      .setValue(a.trigger)
      .onChange((v) => {
        a.trigger = v as TriggerKind;
        ed.changed("none");
        redraw();
      }),
  );
  if (a.trigger === "drag") drawDropOn(ed, card, a, targets);
  else drawTriggeredBy(ed, card, e, a, targets);
  new Setting(card).setName(a.trigger === "drag" ? "When dropped" : "Does").addDropdown((d) =>
    d
      .addOptions(EFFECTS)
      .setValue(effect)
      .onChange((v) => {
        a.effect = v as EffectKind;
        ed.changed("none");
        redraw();
      }),
  );
  if (effect === "show" || effect === "hide" || effect === "toggle" || effect === "scroll") {
    const opts = { ...targets };
    if (a.target && !opts[a.target]) opts[a.target] = "(removed)";
    new Setting(card)
      .setName("Which")
      .setDesc("In a list, an element of the same entry is the one used.")
      .addDropdown((d) =>
        d
          .addOptions(opts)
          .setValue(a.target ?? "")
          .onChange((v) => {
            a.target = v || undefined;
            ed.changed("none");
          }),
      );
  }
  if (a.trigger !== "drag")
    textField(ed, card, "Only when", "Optional: done only when this is true, read at the moment (e.g. !item.off, input.name: what the player filled). Several actions on the same trigger with different conditions: one or the other.", () => a.when, (v) => (a.when = v.trim() || undefined), "!item.off");
  if (effect === "message") textField(ed, card, "Message", "Shown at the bottom of the screen; may hold {expressions}.", () => a.message, (v) => (a.message = v.trim() || undefined), "{item.name} is turned off.", true);
  if (effect === "link") textField(ed, card, "Link", "A note, an item… as [[link]]; may hold {expressions} (e.g. {item.ref}).", () => a.link, (v) => (a.link = v.trim() || undefined), "[[Note]]");
  if (effect === "action") {
    const names = Object.fromEntries([["", "Choose…"], ...ed.o.actions.map((n) => [n, n])]);
    if (a.action && !names[a.action]) names[a.action] = a.action;
    new Setting(card).setName("Action").addDropdown((d) =>
      d
        .addOptions(names)
        .setValue(a.action ?? "")
        .onChange((v) => {
          a.action = v || undefined;
          ed.changed("none");
        }),
    );
    paramRows(ed, card, a, redraw);
    if (ed.o.developer && !a.params?.length) textField(ed, card, "Arguments (as code)", "Instead of the arguments above: an expression giving them (item is the list entry).", () => a.args, (v) => (a.args = v.trim() || undefined), "{ key: item.key }");
  }
  if (effect === "menu") {
    const menus = ed.o.menus ?? [];
    const names: Record<string, string> = { "": menus.length ? "Choose…" : "None yet (Settings → Menus)" };
    // (this menu too: opened again with other values, e.g. a list shown another way)
    for (const m of menus) names[m.id] = m === ed.o.menu ? `${m.name} (this one)` : m.name;
    if (a.menu && !names[a.menu]) names[a.menu] = "(removed)";
    const m = menus.find((x) => x.id === a.menu);
    const pick = new Setting(card).setName("Menu").addDropdown((d) =>
      d
        .addOptions(names)
        .setValue(a.menu ?? "")
        .onChange((v) => {
          a.menu = v || undefined;
          // (another menu: other variables)
          a.params = undefined;
          ed.changed("none");
          redraw();
        }),
    );
    if (m && m !== ed.o.menu && ed.o.openMenu) pick.addExtraButton((b) => b.setIcon("app-window").setTooltip(`Edit the menu "${m.name}"`).onClick(() => ed.o.openMenu!(m)));
    if (m) varRows(ed, card, a, m.vars ?? []);
  }
  if (ed.o.menu && effect !== "menu" && effect !== "close")
    new Setting(card)
      .setName("Then close the menu")
      .addToggle((t) =>
        t.setValue(!!a.closeMenu).onChange((v) => {
          a.closeMenu = v || undefined;
          ed.changed("none");
        }),
      );
  if (effect === "part") {
    if (a.trigger === "drag")
      new Setting(card).setName("Function of").addDropdown((d) =>
        d
          .addOptions({ self: "This element's part", target: "The part it is dropped on" })
          .setValue(a.fnOf ?? "self")
          .onChange((v) => {
            a.fnOf = v === "target" ? "target" : undefined;
            ed.changed("none");
          }),
      );
    textField(ed, card, "Function", "A name of what the part's setup script returns (ctx.part), e.g. select.", () => a.fn, (v) => (a.fn = v.trim() || undefined), "select");
    textField(ed, card, "Arguments", "What the function gets: a value (drag a field from the Data list), or several in [brackets], e.g. [item, input.qty] (item is the list entry, parent the outer one).", () => a.args, (v) => (a.args = v.trim() || undefined), "[parent, item]");
  }
  if (ed.o.developer)
    codeField(ed, card, "Script (optional)", "Runs after it, with the element's ctx plus ctx.event, ctx.trigger and ctx.targets (the shown or hidden nodes).", () => a.script, (v) => (a.script = v.trim() ? v : undefined), 4);
  else if (a.script?.trim()) card.createDiv({ cls: "phle-hint", text: "This action has a script: turn on Developer mode (Settings) to see it." });
}

/** Drop a field of the Data list in a value box (or type it): what it gives. */
const VALUE_HINT = "Drag a field from the Data list, or type a value (\"text\" in quotes, numbers as they are).";

/** An action's arguments, one per line: a name and its value (an expression), filled by dragging Data fields. */
export function paramRows(ed: LayoutEditor, card: HTMLElement, a: { params?: ActionParam[] }, redraw: () => void) {
  new Setting(card)
    .setName("Arguments")
    .setDesc(`What the action gets, by name. ${VALUE_HINT}`)
    .addButton((b) =>
      b.setIcon("plus").setTooltip("Add an argument").onClick(() => {
        (a.params ??= []).push({ key: "", value: "" });
        ed.changed("none");
        redraw();
      }),
    );
  for (const p of a.params ?? []) {
    paramRow(ed, card, p, true, () => {
      a.params = (a.params ?? []).filter((x) => x !== p);
      if (!a.params.length) a.params = undefined;
      ed.changed("none");
      redraw();
    });
  }
}

/** The values an "Open a menu" action gives the menu's variables (one line each). */
function varRows(ed: LayoutEditor, card: HTMLElement, a: ElementAction, vars: MenuVar[]) {
  if (!vars.length) {
    card.createDiv({ cls: "phle-hint", text: "This menu has no variables." });
    return;
  }
  card.createDiv({ cls: "phle-hint", text: `What the menu gets. ${VALUE_HINT}` });
  const params = (a.params ??= []);
  for (const v of vars) {
    let p = params.find((x) => x.key === v.name);
    if (!p) params.push((p = { key: v.name, value: "" }));
    paramRow(ed, card, p, false, null, v.desc);
  }
}

/** One name = value line (the name typed when `named`); its value box takes dropped Data fields. */
function paramRow(ed: LayoutEditor, card: HTMLElement, p: ActionParam, named: boolean, remove: (() => void) | null, desc?: string) {
  const s = new Setting(card).setClass("phle-param");
  if (named)
    s.addText((t) =>
      t
        .setPlaceholder("name")
        .setValue(p.key)
        .onChange((v) => {
          p.key = v.trim();
          ed.changed("none");
        }),
    );
  else s.setName(p.key).setDesc(desc ?? "");
  s.addText((t) => {
    t.setPlaceholder("value")
      .setValue(p.value)
      .onChange((v) => {
        p.value = v;
        ed.changed("none");
      });
    acceptData(ed, t.inputEl, false, (v) => {
      p.value = v;
      ed.changed("none");
    });
  });
  if (remove) s.addExtraButton((b) => b.setIcon("trash").setTooltip("Remove").onClick(remove));
}

/** A drag action's drop places (chips, × removes one) and its condition. */
/**
 * "Triggered by": other elements of the part whose trigger does this action (with this element's data).
 * Drag an element from the Elements list or the live view onto it, or pick it in the dropdown.
 */
function drawTriggeredBy(ed: LayoutEditor, card: HTMLElement, e: LayoutElement, a: ElementAction, targets: Record<string, string>) {
  const set = new Setting(card)
    .setName("Triggered by")
    .setDesc("Empty: this element. Drag another element here (a button…): its trigger does this action, with this element's data.");
  set.settingEl.addClass("phle-by");
  const again = () => {
    card.empty();
    card.remove();
    drawInspector(ed);
  };
  // (only elements of its own part: the phone links them part by part)
  const part = ed.parts.find((p) => [...allElements(p.elements)].includes(e));
  const mine = new Set(part ? [...allElements(part.elements)].map((x) => x.id) : []);
  const put = (id: string) => {
    if (id === e.id || a.by?.includes(id)) return;
    if (!mine.has(id)) return void new Notice("Only an element of the same part can trigger it.");
    a.by = [...(a.by ?? []), id];
    ed.changed("none");
    again();
  };
  const chips = set.controlEl.createDiv({ cls: "phle-drop-chips" });
  for (const id of a.by ?? []) {
    const chip = chips.createSpan({ cls: "phle-drop-chip", text: (targets[id] ?? "(removed)").replace(/^\u00a0+/, "") });
    const x = chip.createSpan({ cls: "phle-drop-x", attr: { "aria-label": "Remove" } });
    setIcon(x, "x");
    x.onclick = () => {
      a.by = (a.by ?? []).filter((t) => t !== id);
      if (!a.by.length) a.by = undefined;
      ed.changed("none");
      again();
    };
  }
  set.addDropdown((d) => {
    d.addOption("", "Add…");
    for (const [id, name] of Object.entries(targets)) if (mine.has(id) && id !== e.id && !a.by?.includes(id)) d.addOption(id, name.replace(/^\u00a0+/, ""));
    d.onChange((v) => v && put(v));
  });
  // An element dragged from the Elements list or the live view.
  const carried = () => {
    const d = ed.dragging;
    return d && "id" in d && d.id !== e.id && targets[d.id] ? d.id : null;
  };
  const zone = set.settingEl;
  zone.addEventListener("dragover", (ev) => {
    if (!carried()) return;
    ev.preventDefault();
    zone.addClass("is-drop");
  });
  zone.addEventListener("dragleave", () => zone.removeClass("is-drop"));
  zone.addEventListener("drop", (ev) => {
    const id = carried();
    zone.removeClass("is-drop");
    if (!id) return;
    ev.preventDefault();
    ev.stopPropagation();
    ed.dragging = null;
    put(id);
  });
}

function drawDropOn(ed: LayoutEditor, card: HTMLElement, a: ElementAction, targets: Record<string, string>) {
  const set = new Setting(card).setName("Drop on").setDesc("The elements and parts it can be dropped on.");
  const chips = set.controlEl.createDiv({ cls: "phle-drop-chips" });
  for (const id of a.dropOn ?? []) {
    const chip = chips.createSpan({ cls: "phle-drop-chip", text: (targets[id] ?? "(removed)").replace(/^\u00a0+/, "") });
    const x = chip.createSpan({ cls: "phle-drop-x", attr: { "aria-label": "Remove" } });
    setIcon(x, "x");
    x.onclick = () => {
      a.dropOn = (a.dropOn ?? []).filter((t) => t !== id);
      if (!a.dropOn.length) a.dropOn = undefined;
      ed.changed("none");
      chip.remove();
    };
  }
  set.addDropdown((d) => {
    d.addOption("", "Add…");
    for (const [id, name] of Object.entries(targets)) if (id && !a.dropOn?.includes(id)) d.addOption(id, name);
    d.onChange((v) => {
      if (!v) return;
      a.dropOn = [...(a.dropOn ?? []), v];
      ed.changed("none");
      card.empty();
      card.remove();
      drawInspector(ed);
    });
  });
  textField(ed, 
    card,
    "Only when",
    "Optional: dropped only where this is true. target is the entry it is dropped on, targetPart that part's functions (e.g. targetPart.accepts(target, { from: \"bag\", item })).",
    () => a.when,
    (v) => (a.when = v.trim() || undefined),
  );
}
