/**
 * Where the player is, kept in the URL hash so a refresh, a reconnection or a server
 * restart brings them back to the same place:
 * p = page template, q = note open as a page, s = tab, t = inventory tab, n = note open in the vault browser.
 */
type Key = "p" | "q" | "s" | "t" | "n";

function read(): URLSearchParams {
  return new URLSearchParams(location.hash.replace(/^#/, ""));
}

function write(p: URLSearchParams) {
  const hash = p.toString();
  history.replaceState(null, "", hash ? `#${hash}` : location.pathname + location.search);
}

export function getNav(key: Key): string | null {
  return read().get(key);
}

/**
 * The last tabs used on each note, per page ("page|path" -> { s, t }): coming back to one reopens them.
 * Several pages can hold the same note.
 */
const TABS_KEY = "player-hub-tabs";
type Tabs = Record<string, { s?: string; t?: string }>;

function loadTabs(): Tabs {
  try {
    return JSON.parse(localStorage.getItem(TABS_KEY) ?? "{}") as Tabs;
  } catch {
    return {};
  }
}

const tabsKey = (p: URLSearchParams) => `${p.get("p") ?? ""}|${p.get("q") ?? ""}`;

function rememberTab(note: string, key: "s" | "t", value: string | null) {
  const all = loadTabs();
  const entry = { ...all[note] };
  if (value) entry[key] = value;
  else delete entry[key];
  if (entry.s || entry.t) all[note] = entry;
  else delete all[note];
  localStorage.setItem(TABS_KEY, JSON.stringify(all));
}

export function setNav(key: Key, value: string | null) {
  const p = read();
  const changing = (key === "q" || key === "p") && p.get(key) !== value;
  if (value === null || value === "") p.delete(key);
  else p.set(key, value);
  if (changing) {
    // A note reopens on the tabs it was last left on, in this page.
    const last = p.get("q") ? loadTabs()[tabsKey(p)] : undefined;
    for (const k of ["s", "t"] as const) {
      if (last?.[k]) p.set(k, last[k]!);
      else p.delete(k);
    }
  }
  if ((key === "s" || key === "t") && p.get("q")) rememberTab(tabsKey(p), key, value || null);
  write(p);
}

