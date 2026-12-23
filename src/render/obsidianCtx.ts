/**
 * What parts drawn inside Obsidian (code blocks in notes, the layout editor's live view) share of
 * their `ctx`: no drag and drop, no player picker, and vault files shown from Obsidian itself.
 */
import { Notice, type App } from "obsidian";
import type { BaseCtx } from "../web/layout/render";
import { linkDest } from "../hub";
import { h } from "../web/h";
import { scopeCss } from "../ui/scopeCss";

/**
 * What a part drawn in Obsidian gets in its `ctx` whatever draws it: `h`, `ui` (`text` and `sheet`
 * given; its CSS scoped under `scope` into `style`; drags and the player picker are phone-only),
 * toasts as notices, no dice.
 */
export function obsidianBase(o: Pick<BaseCtx["ui"], "text" | "sheet" | "menu"> & { style: HTMLStyleElement; scope: string }): Pick<BaseCtx, "h" | "ui" | "toast"> & { roll: () => null } {
  return {
    h: h as BaseCtx["h"],
    ui: {
      text: o.text,
      sheet: o.sheet,
      menu: o.menu,
      style: (css: string) => {
        o.style.textContent += "\n" + scopeCss(css, o.scope);
      },
      draggable: () => {},
      dropTarget: () => {},
      pickPlayer: () => new Notice("Opens on the phone."),
    } as BaseCtx["ui"],
    toast: (t: string) => void new Notice(String(t)),
    roll: () => null,
  };
}

/** A vault file named by a link, seen from a note, as Obsidian shows it (its link as is when not found). */
export function vaultFileUrl(app: App, from: string): (link: string) => string {
  return (link) => {
    const f = linkDest(app, link, from);
    return f ? app.vault.getResourcePath(f) : link;
  };
}
