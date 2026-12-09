type Listener = (msg: { text: string; error: boolean } | null) => void;

const listeners = new Set<Listener>();
let timer: number | undefined;

export function toast(text: string, error = false) {
  if (!text) return;
  window.clearTimeout(timer);
  for (const l of listeners) l({ text, error });
  timer = window.setTimeout(() => {
    for (const l of listeners) l(null);
  }, error ? 5000 : 3000);
}

export function onToast(l: Listener): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}
