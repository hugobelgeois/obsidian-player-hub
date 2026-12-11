/**
 * Runs the functions given to it one at a time, in order: each starts when the one before has
 * ended (whether it worked or failed). Returns what the function returns.
 */
export function serialQueue(): <T>(fn: () => Promise<T>) => Promise<T> {
  let last: Promise<unknown> = Promise.resolve();
  return <T>(fn: () => Promise<T>) => {
    const run = last.then(fn, fn);
    last = run.catch(() => undefined);
    return run;
  };
}
