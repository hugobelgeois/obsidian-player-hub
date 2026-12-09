/**
 * Actions called by parts (`ctx.get`, `ctx.call`), and which notes they read: when one of those
 * notes changes, the parts that read it run again.
 */
import { callAction, type CallResult } from "./api";

type Listener = (paths: string[] | null) => void;
const listeners = new Set<Listener>();

/** `ctx.get` answers, shared by every part on screen until a note they read changes. */
const cache = new Map<string, { p: Promise<CallResult>; reads: string[] | null }>();

/** Notes this phone just changed itself: the server's notice of the same change is skipped. */
const ownWrites = new Map<string, number>();
// Short: a later change of the same note (e.g. a script reacting to it in Obsidian) must still come through.
const ECHO_MS = 600;

/** Called with the changed notes (null: anything may have changed, e.g. the DM's switches). */
export function onChanged(l: Listener): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}

/** Notes changed: cached answers that read them are dropped, and parts are told. */
export function changed(paths: string[] | null, fromServer = false) {
  if (paths && fromServer) {
    const now = Date.now();
    paths = paths.filter((p) => !((ownWrites.get(p) ?? 0) > now - ECHO_MS));
    if (!paths.length) return;
  }
  const set = paths ? new Set(paths) : null;
  for (const [k, v] of cache) if (!set || !v.reads || v.reads.some((r) => set.has(r))) cache.delete(k);
  for (const l of [...listeners]) l(paths);
}

/** What an action returns, shared with the other parts asking the same thing. */
export function get(name: string, args: unknown): Promise<CallResult> {
  const key = JSON.stringify([name, args ?? {}]);
  const hit = cache.get(key);
  if (hit) return hit.p;
  const entry: { p: Promise<CallResult>; reads: string[] | null } = { p: callAction(name, args), reads: null };
  cache.set(key, entry);
  entry.p.then(
    (r) => (entry.reads = r.reads),
    () => cache.get(key) === entry && cache.delete(key),
  );
  return entry.p;
}

/** Runs an action; the notes it wrote are refreshed at once on this phone. */
export async function call(name: string, args: unknown): Promise<CallResult> {
  const r = await callAction(name, args);
  const now = Date.now();
  for (const p of r.writes) ownWrites.set(p, now);
  if (r.writes.length) changed(r.writes);
  return r;
}
