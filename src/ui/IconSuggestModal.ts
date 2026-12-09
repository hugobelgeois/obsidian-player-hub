import { FuzzySuggestModal, getIconIds, setIcon, type App, type FuzzyMatch } from "obsidian";

/** Searchable list of Obsidian's built-in line icons (Lucide). */
export class IconSuggestModal extends FuzzySuggestModal<string> {
  constructor(app: App, private onChoose: (id: string) => void) {
    super(app);
    this.setPlaceholder("Search an icon (e.g. user, backpack, sword, scroll, coins)");
  }

  /** "" = no icon (the page is then only in the ☰ list). */
  getItems(): string[] {
    return [""].concat(getIconIds()
      .filter((id) => id.startsWith("lucide-"))
      .map((id) => id.slice("lucide-".length))
      .sort());
  }

  getItemText(id: string): string {
    return id || "No icon (remove)";
  }

  renderSuggestion(match: FuzzyMatch<string>, el: HTMLElement) {
    el.addClass("player-hub-icon-suggestion");
    const preview = el.createSpan({ cls: "player-hub-icon-preview" });
    if (match.item) setIcon(preview, match.item);
    else setIcon(preview, "ban");
    el.createSpan({ text: match.item || "No icon (remove)" });
  }

  onChooseItem(id: string) {
    this.onChoose(id);
  }
}
