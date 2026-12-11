/** A code field (scripts, CSS): Tab indents instead of leaving the field; `onInput` gets each change. */
export function codeArea(parent: HTMLElement, o: { value: string; rows: number; cls?: string; disabled?: boolean }, onInput: (v: string) => void): HTMLTextAreaElement {
  const box = parent.createEl("textarea", { cls: ["player-hub-code", ...(o.cls ? [o.cls] : [])], attr: { rows: String(o.rows), spellcheck: "false" } });
  box.value = o.value;
  box.disabled = !!o.disabled;
  box.onkeydown = (e) => {
    if (e.key !== "Tab") return;
    e.preventDefault();
    box.setRangeText("  ", box.selectionStart, box.selectionEnd, "end");
    box.dispatchEvent(new Event("input"));
  };
  box.oninput = () => onInput(box.value);
  return box;
}
