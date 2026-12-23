/** A hub running the kit's scripts on an in-memory vault, as the plugin does. */
import { parse } from "yaml";
import { mockApp } from "./mocks/obsidian";
import { Hub } from "../src/hub";
import { Scripts } from "../src/scripts/runtime";
import { defaultSettings, newPlayerTemplate, type HubSettings } from "../src/settings";
import { configScript, type ConfigValues } from "../src/kit/configScript";
import { findBlocks } from "../src/vault/markdown";

export interface KitOptions {
  config?: Partial<ConfigValues>;
  /** Characters linked to a device (the active players). */
  active?: string[];
  values?: Record<string, unknown>;
  /** Changes to the settings before the hub starts. */
  settings?: (s: HubSettings) => void;
}

export function kitHub(files: Record<string, string>, o: KitOptions = {}) {
  const app = mockApp(files);
  const settings = defaultSettings();
  // The characters are the player page's notes (no tabs: switches come only from what a test adds).
  settings.templates = [{ ...newPlayerTemplate("Players"), rules: [] }];
  settings.logPath = "log.md";
  linkDevices(settings, o.active ?? []);
  settings.session.values = { ...(o.values ?? {}) };
  settings.scripts.libs.find((d) => d.id === "config")!.code = configScript(o.config);
  o.settings?.(settings);
  const hub = new Hub(app as never, settings, async () => {});
  /** The menus actions opened (hub.menu), latest last. */
  const menus: { id: string; vars: Record<string, unknown> }[] = [];
  const scripts = new Scripts(hub, { refresh: () => {}, menu: (id, vars) => void menus.push({ id, vars }) });
  /** Runs an action for a player (null: the DM) and returns its result. */
  const run = async (name: string, args: unknown, player: string | null) => (await scripts.call(name, args, player)).result;
  /** A library of the kit. */
  const lib = <T = Record<string, (...a: never[]) => unknown>>(name: string) => scripts.require(name) as T;
  /** The YAML of a note's first block of this language. */
  const block = (path: string, lang: string) => parse(findBlocks(app.vault.files.get(path)!, lang)[0].body);
  return { app, hub, settings, scripts, run, lib, block, menus };
}

/** Links one device to each of these characters (they become the active players); other devices are forgotten. */
export function linkDevices(settings: HubSettings, paths: string[]) {
  settings.devices = Object.fromEntries(paths.map((p, i) => [`t${i}`, { token: `t${i}`, name: `Phone ${i}`, characterPath: p, lastSeen: 0 }]));
}
