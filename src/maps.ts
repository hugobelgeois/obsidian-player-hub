/**
 * Maps used as bounded caches (the newest kept) and as indexes (key → set, list or count).
 * No Obsidian here: the phone uses them too.
 */

/** Drops the oldest entries (first put in) until at most `max` are left; `drop` takes one out (default: delete). */
export function dropOldest<K, V>(map: Map<K, V>, max: number, drop: (key: K) => void = (k) => void map.delete(k)) {
  for (const k of map.keys()) {
    if (map.size <= max) break;
    drop(k);
  }
}

/** Puts a value as the newest (moved last if there), then keeps the latest `max`. */
export function setLatest<K, V>(map: Map<K, V>, key: K, value: V, max: number) {
  map.delete(key);
  map.set(key, value);
  dropOldest(map, max);
}

/** Adds a value to the set of `key` (made when missing); returns that set. */
export function addTo<K, V>(map: Map<K, Set<V>>, key: K, value: V): Set<V> {
  let set = map.get(key);
  if (!set) map.set(key, (set = new Set()));
  set.add(value);
  return set;
}

/** Takes a value out of the set of `key`; a set left empty leaves the map. */
export function removeFrom<K, V>(map: Map<K, Set<V>>, key: K, value: V) {
  const set = map.get(key);
  if (!set) return;
  set.delete(value);
  if (!set.size) map.delete(key);
}

/** Appends a value to the list of `key` (made when missing). */
export function pushTo<K, V>(map: Map<K, V[]>, key: K, value: V) {
  const list = map.get(key);
  if (list) list.push(value);
  else map.set(key, [value]);
}

/** Adds `by` to the count of `key`; a count down to 0 or less leaves the map. */
export function count<K>(map: Map<K, number>, key: K, by: number) {
  const n = (map.get(key) ?? 0) + by;
  if (n > 0) map.set(key, n);
  else map.delete(key);
}
