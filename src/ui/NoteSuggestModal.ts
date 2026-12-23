import { FuzzySuggestModal, type App, type TFile } from "obsidian";

/** Searchable list of the vault's notes; `filter` keeps some (e.g. those holding a table). */
export class NoteSuggestModal extends FuzzySuggestModal<TFile> {
  constructor(app: App, private onChoose: (f: TFile) => void, placeholder = "Search a note", private filter?: (f: TFile) => boolean) {
    super(app);
    this.setPlaceholder(placeholder);
  }

  getItems(): TFile[] {
    const all = this.app.vault.getMarkdownFiles();
    return (this.filter ? all.filter(this.filter) : all).sort((a, b) => a.path.localeCompare(b.path));
  }

  getItemText(f: TFile): string {
    return f.path.replace(/\.md$/, "");
  }

  onChooseItem(f: TFile) {
    this.onChoose(f);
  }
}
