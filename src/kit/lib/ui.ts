/** Helpers for scripts run from Obsidian (e.g. the loot window). */

/** Runs an action as the DM, showing its message (or error) as a notice. */
export async function dmCall(name: string, args?: unknown): Promise<unknown> {
  try {
    const r = await hub.call(name, args, null);
    const msg = (r as { message?: unknown } | null)?.message;
    if (typeof msg === "string") hub.notice(msg);
    return r;
  } catch (e) {
    hub.notice((e as Error).message);
    return undefined;
  }
}
