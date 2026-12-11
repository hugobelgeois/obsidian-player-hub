<script lang="ts" module>
  import type { PartView } from "./api";

  /** What a part runs with. */
  export interface PartContent {
    part: PartView;
    markdown: string;
    editable: boolean;
    html: string;
    css: string;
    /** Which use of the part this is when the tab holds it more than once ("", "#2"…). */
    instance?: string;
  }

</script>

<script lang="ts">
  /**
   * Draws one part of a tab layout (its elements, see layout/render.ts). Its setup script and its
   * elements' scripts get `ctx`:
   *   ctx.el            the element (setup: the part's)
   *   ctx.data          what the part's source gave (the tab's statblock, or an action's result)
   *   ctx.html          the tab's text rendered by Obsidian
   *   ctx.markdown      the tab's text (under its title), as changed so far
   *   ctx.note, ctx.tab the note path and tab id
   *   ctx.editable      changes can be saved (the player's own note)
   *   ctx.h(tag, props, ...children)   makes an element
   *   ctx.ui.text / sheet / pickPlayer / style / draggable / dropTarget   (see partApi.ts)
   *   await ctx.get(name, args)   what an action (Settings → Scripts → Actions) returns, shared by the
   *                     parts on screen; the part runs again when a note the action read changes
   *   await ctx.call(name, args)  runs an action for this player (its { message } is shown); the
   *                     parts that read the notes it changed run again
   *   ctx.store.get(k) / .set(k, v)   values kept on this phone, per part and note
   *   ctx.redraw()      runs the part again
   *   ctx.setMarkdown(text)  changes the tab's text; saved to the note within 15 s; ctx.save() saves now
   *   ctx.roll("1d20+3")     throws dice on screen, returns { total, dice, detail }
   *   ctx.toast(text)
   * Element scripts also get ctx.value, ctx.item, ctx.parent, ctx.index, ctx.part (what setup
   * returned), ctx.tap(fn), ctx.drag(data, label), ctx.drop({ accept, drop }), ctx.set(value).
   * A script may return a function, called when the part closes or runs again.
   */
  import { onMount } from "svelte";
  import { ApiError, linkUrl, saveTabText, type Interaction } from "./api";
  import { renderPart } from "./layout/render";
  import { throwDice } from "./DiceTray.svelte";
  import { toast } from "./toast";
  import { h, makeUi, partStore } from "./partApi";
  import { call, get, onChanged } from "./calls";

  let {
    content,
    path,
    tab,
    reload,
    onInteract,
  }: { content: PartContent; path: string; tab: string; reload: () => void; onInteract?: (i: Interaction) => Promise<void> } = $props();

  const SYNC_MS = 15000;

  let el: HTMLDivElement;
  let error = $state<string | null>(null);
  /** Text as the part changed it, and the text last read from / saved to the note. */
  let local = "";
  let base = "";
  let ranKey: string | null = null;
  let cleanup: (() => void) | null = null;
  let dispose: (() => void) | null = null;
  let warnedReadOnly = false;
  let saving: Promise<void> | null = null;
  /** Each run has a number: a run finishing after a newer one started is dropped. */
  let generation = 0;
  /** Notes read by the actions the shown run got (null: it got none). */
  let reads: Set<string> | null = null;

  const dirty = () => local !== base;
  /** What the part draws from: when only the text came back (our own save), it keeps running. */
  const keyOf = (c: PartContent) => JSON.stringify([c.part, c.html]);

  async function flush(keepalive = false): Promise<void> {
    if (!dirty() || !content.editable) return;
    if (saving) return saving;
    const text = local;
    saving = (async () => {
      try {
        await saveTabText({ path, tab, base, text }, keepalive);
        base = text;
      } catch (e) {
        toast((e as Error).message, true);
        if (e instanceof ApiError && e.status === 409) {
          // Changed in Obsidian meanwhile: the phone takes the note's version.
          local = base;
          reload();
        }
      } finally {
        saving = null;
      }
    })();
    return saving;
  }

  /**
   * Runs the part into a new element, shown when the script is done: the old drawing stays (and
   * works) while the new one waits for its data.
   */
  async function run(c: PartContent, force = false) {
    const key = keyOf(c);
    if (!force && ranKey === key && c.markdown === local) {
      base = c.markdown;
      return;
    }
    if (dirty()) await flush();
    const gen = ++generation;
    local = base = c.markdown;
    ranKey = key;
    const target = document.createElement("div");
    const made = makeUi({ html: c.html, css: c.css, onInteract });
    const got = new Set<string>();
    let usedGet = false;
    let out: unknown = null;
    let failed: string | null = null;
    const ctx = {
      el: target,
      html: c.html,
      get markdown() {
        return local;
      },
      note: path,
      tab,
      editable: c.editable,
      h,
      ui: made.ui,
      store: partStore(c.part.id + (c.instance ?? ""), path),
      instance: c.instance ?? "",
      async get(name: string, args?: unknown) {
        usedGet = true;
        const r = await get(String(name), args);
        for (const p of r.reads) got.add(p);
        return r.result;
      },
      async call(name: string, args?: unknown) {
        try {
          const r = await call(String(name), args);
          const msg = (r.result as { message?: unknown } | null)?.message;
          if (typeof msg === "string" && msg) toast(msg);
          return r.result;
        } catch (e) {
          toast((e as Error).message, true);
          throw e;
        }
      },
      redraw: () => void run(content, true),
      setMarkdown(text: string) {
        if (!c.editable && !warnedReadOnly) {
          warnedReadOnly = true;
          toast("This page is read-only: changes are not saved.", true);
        }
        local = String(text);
      },
      save: () => flush(),
      roll: (formula: string) => throwDice(formula),
      toast: (text: string) => toast(String(text)),
    };
    try {
      out = await renderPart(c.part, target, ctx as never, (link) => linkUrl(link, path));
    } catch (e) {
      failed = `${c.part.name}: ${(e as Error).message}`;
      console.error(e);
    }
    if (gen !== generation) {
      // A newer run started meanwhile: this one is not shown.
      if (typeof out === "function") (out as () => void)();
      made.dispose();
      return;
    }
    stop();
    error = failed;
    cleanup = typeof out === "function" ? (out as () => void) : null;
    dispose = made.dispose;
    reads = usedGet ? got : null;
    el.replaceChildren(target);
  }

  function stop() {
    try {
      cleanup?.();
    } catch (e) {
      console.error(e);
    }
    cleanup = null;
    dispose?.();
    dispose = null;
  }

  $effect(() => {
    void run(content);
  });

  onMount(() => {
    const timer = window.setInterval(() => void flush(), SYNC_MS);
    const hidden = () => {
      if (document.visibilityState === "hidden") void flush(true);
    };
    document.addEventListener("visibilitychange", hidden);
    // Notes changed: run again when the part read one of them through an action.
    const off = onChanged((paths) => {
      if (!reads) return;
      if (paths === null || paths.some((p) => reads!.has(p))) void run(content, true);
    });
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", hidden);
      off();
      generation++;
      void flush(true);
      stop();
    };
  });
</script>

{#if error}<div class="ph-card" style="color: var(--text-error)">{error}</div>{/if}
<div bind:this={el}></div>
