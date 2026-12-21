/** Writes top-level fields into a YAML block (e.g. a statblock), keeping everything else as written. */

function scalar(v: unknown): string {
  if (v === null || v === undefined) return '""';
  if (typeof v === "number" || typeof v === "boolean") return String(v);
  const s = String(v);
  // Plain when YAML would read it back as the same text.
  if (s !== "" && !/^[\s\-?:,[\]{}#&*!|>'"%@`]|[:#]\s|\s$|^(true|false|null|yes|no|~|[-+]?\d[\d.]*)$/i.test(s) && !s.includes("\n")) return s;
  return JSON.stringify(s);
}

/** The YAML lines of `key: value`. Lists of name/desc entries are written as block lists. */
export function yamlField(key: string, v: unknown): string {
  if (Array.isArray(v)) {
    if (!v.length) return `${key}: []`;
    if (v.every((x) => x === null || typeof x !== "object")) return `${key}: [${v.map((x) => JSON.stringify(x ?? "")).join(", ")}]`;
    const lines = [`${key}:`];
    for (const e of v) {
      if (e && typeof e === "object" && !Array.isArray(e)) {
        Object.entries(e as Record<string, unknown>).forEach(([k, x], i) => lines.push(`${i === 0 ? "  - " : "    "}${k}: ${scalar(x)}`));
      } else lines.push(`  - ${scalar(e)}`);
    }
    return lines.join("\n");
  }
  if (v !== null && typeof v === "object") {
    const lines = [`${key}:`];
    for (const [k, x] of Object.entries(v as Record<string, unknown>)) lines.push(`  ${k}: ${scalar(x)}`);
    return lines.join("\n");
  }
  return `${key}: ${scalar(v)}`;
}

/**
 * Sets top-level keys of a YAML body. `undefined` removes the key. A replaced key keeps its
 * place; a new one is added at the end. Comments and other keys are untouched. `write`: the YAML
 * lines of a key.
 */
export function setTopLevelKeys(body: string, values: Record<string, unknown>, write: (key: string, v: unknown) => string = yamlField): string {
  // Keep the note's line endings.
  if (body.includes("\r\n")) return setTopLevelKeys(body.replace(/\r\n/g, "\n"), values, write).replace(/\n/g, "\r\n");
  const lines = body.split("\n");
  const pending = new Map(Object.entries(values));
  const out: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const m = /^([^\s#-][^:]*?):(\s|$)/.exec(lines[i]);
    const key = m?.[1].trim().replace(/^["']|["']$/g, "");
    if (!key || !pending.has(key)) {
      out.push(lines[i]);
      continue;
    }
    // Skip the key's continuation: indented lines and "- " items at column 0, and the blank or
    // comment lines between them.
    let j = i + 1;
    for (let n = j; n < lines.length; n++) {
      if (/^\s+\S/.test(lines[n]) || /^-(\s|$)/.test(lines[n])) j = n + 1;
      else if (lines[n].trim() !== "" && !lines[n].startsWith("#")) break;
    }
    const v = pending.get(key);
    pending.delete(key);
    if (v !== undefined) out.push(write(key, v));
    i = j - 1;
  }
  const added = [...pending].filter(([, v]) => v !== undefined).map(([k, v]) => write(k, v));
  if (added.length) {
    // Before trailing blank lines.
    let end = out.length;
    while (end > 0 && out[end - 1].trim() === "") end--;
    out.splice(end, 0, ...added);
  }
  return out.join("\n");
}
