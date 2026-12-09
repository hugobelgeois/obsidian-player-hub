<script lang="ts">
  /**
   * A tab run by a .js file of the vault, on the phone. The script gets `ctx`:
   *   ctx.el            the tab's element (filled with the tab rendered by Obsidian)
   *   ctx.markdown      the tab's text (under its title), as changed so far
   *   ctx.html          the tab rendered by Obsidian
   *   ctx.note, ctx.tab the note path and tab id
   *   ctx.editable      changes can be saved (the player's own note)
   *   ctx.setMarkdown(text)  changes the tab's text; saved to the note within 15 s
   *   ctx.save()        saves now
   *   ctx.roll("1d20+3")     throws dice on screen, returns { total, dice, detail }
   *   ctx.toast(text)
   * It may return a function, called when the tab closes or reloads.
   */
  import { onMount } from "svelte";
  import { ApiError, getScript, saveTabText, type ScriptPayload } from "./api";
  import { throwDice } from "./DiceTray.svelte";
  import { toast } from "./toast";

  let { content, path, tab, reload }: { content: ScriptPayload; path: string; tab: string; reload: () => void } = $props();

  const SYNC_MS = 15000;

  let host: HTMLDivElement;
  let el: HTMLDivElement;
  let error = $state<string | null>(null);
  /** Text as the script changed it, and the text last read from / saved to the note. */
  let local = "";
  let base = "";
  let ran: { script: string; version: number } | null = null;
  let cleanup: (() => void) | null = null;
  let warnedReadOnly = false;
  let saving: Promise<void> | null = null;

  const dirty = () => local !== base;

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

  async function run(c: ScriptPayload) {
    // Our own save coming back from Obsidian: the script keeps running as it is.
    if (ran && ran.script === c.script && ran.version === c.version && c.markdown === local) {
      base = c.markdown;
      return;
    }
    if (dirty()) await flush();
    stop();
    error = null;
    local = base = c.markdown;
    ran = { script: c.script, version: c.version };
    el.innerHTML = c.html;
    try {
      const code = await getScript(c.script, c.version);
      const ctx = {
        el,
        get markdown() {
          return local;
        },
        html: c.html,
        note: path,
        tab,
        editable: c.editable,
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
      const out = new Function("ctx", code)(ctx);
      cleanup = typeof out === "function" ? out : null;
    } catch (e) {
      error = `Script ${c.script}: ${(e as Error).message}`;
      console.error(e);
    }
  }

  function stop() {
    try {
      cleanup?.();
    } catch (e) {
      console.error(e);
    }
    cleanup = null;
  }

  // The CSS of Obsidian's render of the tab.
  $effect(() => {
    const style = document.createElement("style");
    style.textContent = content.css;
    host.prepend(style);
    return () => style.remove();
  });

  $effect(() => {
    void run(content);
  });

  onMount(() => {
    const timer = window.setInterval(() => void flush(), SYNC_MS);
    const hidden = () => {
      if (document.visibilityState === "hidden") void flush(true);
    };
    document.addEventListener("visibilitychange", hidden);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", hidden);
      void flush(true);
      stop();
    };
  });
</script>

<div bind:this={host}>
  {#if error}<div class="ph-card" style="color: var(--text-error)">{error}</div>{/if}
  <div class="ph-html markdown-rendered markdown-preview-view" bind:this={el}></div>
</div>
