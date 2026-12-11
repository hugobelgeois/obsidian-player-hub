import { setLatest } from "../maps";

/**
 * Phone CSS made to apply only inside one element of Obsidian (the layout editor's live view):
 * every selector is put under `scope`; `html`, `:root` and the phone's `body.player-hub-web` become
 * the scope itself; rules for other states of the phone's body (e.g. `body.ph-dragging`) are dropped.
 */
export function scopeCss(css: string, scope: string): string {
  if (!css.trim()) return "";
  // The same CSS is scoped again and again (the phone's on each live render and block drawn): kept.
  const key = `${scope}\n${css}`;
  const hit = scoped.get(key);
  if (hit !== undefined) return hit;
  const sheet = new CSSStyleSheet();
  let out = "";
  try {
    sheet.replaceSync(css);
    out = rules(sheet.cssRules, scope);
  } catch {
    out = "";
  }
  // (the oldest go first)
  setLatest(scoped, key, out, SCOPED_KEPT);
  return out;
}

/** CSS already scoped, by scope and CSS. */
const scoped = new Map<string, string>();
const SCOPED_KEPT = 100;

function rules(list: CSSRuleList, scope: string): string {
  const out: string[] = [];
  for (const r of Array.from(list)) {
    if (r instanceof CSSStyleRule) {
      const sel = splitSelectors(r.selectorText)
        .map((x) => scopeSelector(x, scope))
        .filter((x): x is string => !!x);
      if (sel.length) out.push(`${sel.join(", ")} { ${r.style.cssText} }`);
    } else if (r instanceof CSSMediaRule) out.push(`@media ${r.conditionText} { ${rules(r.cssRules, scope)} }`);
    else if (r instanceof CSSSupportsRule) out.push(`@supports ${r.conditionText} { ${rules(r.cssRules, scope)} }`);
    else out.push(r.cssText);
  }
  return out.join("\n");
}

/** Selectors of a list, split on the commas that are not inside brackets (`:is(a, b)`). */
export function splitSelectors(text: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let cur = "";
  for (const ch of text) {
    if (ch === "(" || ch === "[") depth++;
    else if (ch === ")" || ch === "]") depth--;
    if (ch === "," && depth === 0) {
      out.push(cur.trim());
      cur = "";
    } else cur += ch;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

export function scopeSelector(sel: string, scope: string): string | null {
  const m = /^(html|:root|body)((?:\.[\w-]+)*)(?=[\s>+~:]|$)/.exec(sel);
  if (!m) return `${scope} ${sel}`;
  const classes = m[2];
  // Another state of the phone's body: not the live view's.
  if (m[1] === "body" && classes && classes !== ".player-hub-web") return null;
  return scope + sel.slice(m[0].length);
}
