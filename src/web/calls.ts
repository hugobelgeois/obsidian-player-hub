/**
 * Actions called by parts (`ctx.get`, `ctx.call`), and which notes they read: when one of those
 * notes changes, the parts that read it run again.
 */
import { callAction, type CallResult } from "./api";
import { addTo, dropOldest, removeFrom, setLatest } from "../maps";

type Listener = (paths: string[] | null) => void;
const listeners = new Set<Listener>();

interface Cached {
  p: Promise<CallResult>;
  /** The notes the answer read (null: not back yet). */
  reads: string[] | null;
}
/** `ctx.get` answers, shared by every part on screen until a note they read changes; the latest used last. */
const cache = new Map<string, Cached>();
/** How many answers are kept (the least recently used go first: parts on screen ask theirs again when drawn). */
const MAX_CACHED = 300;
/** Note -> the answers (keys) that read it. */
const byNote = new Map<string, Set<string>>();
/** Answers not back yet: any change drops them (what they read isn't known). */
const pending = new Set<string>();

/** Drops a cached answer (and its place in byNote). */
function forget(key: string) {
  const e = cache.get(key);
  if (!e) return;
  cache.delete(key);
  pending.delete(key);
  for (const p of e.reads ?? []) removeFrom(byNote, p, key);
}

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
  if (!paths) for (const k of [...cache.keys()]) forget(k);
  else {
    const keys = new Set(pending);
    for (const p of paths) for (const k of byNote.get(p) ?? []) keys.add(k);
    for (const k of keys) forget(k);
  }
  for (const l of [...listeners]) l(paths);
}

/** What an action returns, shared with the other parts asking the same thing. */
export function get(name: string, args: unknown): Promise<CallResult> {
  const key = JSON.stringify([name, args ?? {}]);
  const hit = cache.get(key);
  if (hit) {
    // (used again: it goes last)
    setLatest(cache, key, hit, MAX_CACHED);
    return hit.p;
  }
  const entry: Cached = { p: callAction(name, args), reads: null };
  cache.set(key, entry);
  pending.add(key);
  entry.p.then(
    (r) => {
      if (cache.get(key) !== entry) return;
      pending.delete(key);
      entry.reads = r.reads;
      for (const p of r.reads) addTo(byNote, p, key);
    },
    () => cache.get(key) === entry && forget(key),
  );
  dropOldest(cache, MAX_CACHED, forget);
  return entry.p;
}

/** Runs an action; the notes it wrote are refreshed at once on this phone. */
export async function call(name: string, args: unknown): Promise<CallResult> {
  const r = await callAction(name, args);
  const now = Date.now();
  // (older entries no longer matter: only changes within ECHO_MS are skipped)
  for (const [p, t] of ownWrites) if (t <= now - ECHO_MS) ownWrites.delete(p);
  for (const p of r.writes) ownWrites.set(p, now);
  if (r.writes.length) changed(r.writes);
  return r;
}
