<script lang="ts">
  import { onMount } from "svelte";
  import {
    ApiError,
    getMe,
    getNote,
    getPage,
    getTree,
    hello,
    interact,
    savedName,
    subscribe,
    token,
    type Interaction,
    type Me,
    type NoteView,
    type PageView,
    type TemplateInfo,
    type TreeNode,
    openLink,
    callAction,
  } from "./api";
  import HtmlPage from "./HtmlPage.svelte";
  import LayoutPage from "./LayoutPage.svelte";
    import Tree from "./Tree.svelte";
  import Toast from "./Toast.svelte";
  import DiceTray from "./DiceTray.svelte";
  import { diceText } from "./dice";
  import { toast } from "./toast";
  import { makeUi } from "./partApi";
  /** Sheets opened by links. */
  const linkUi = makeUi({ html: "", css: "" }).ui;
  import { changed } from "./calls";
  import { getNav, setNav } from "./nav";
  import { pushTo } from "../maps";
  import { dragJustEnded } from "./dnd";

  let me = $state<Me | null>(null);
  let name = $state(savedName());
  /** The template open in the menu, and the note open as a page (null: its list of notes). */
  let tpl = $state<TemplateInfo | null>(null);
  let pagePath = $state<string | null>(null);
  let view = $state<PageView | null>(null);
  let tab = $state<string | null>(getNav("s"));
  let loading = $state(false);
  let online = $state(true);
  let error = $state<string | null>(null);
  let menuOpen = $state(false);
  // The DM's CSS for every page (Settings → General → Phone), after the plugin's and the parts'.
  $effect(() => {
    const css = me?.css ?? "";
    let el = document.getElementById("ph-global-css");
    if (!css) return void el?.remove();
    if (!el) el = document.head.appendChild(Object.assign(document.createElement("style"), { id: "ph-global-css" }));
    el.textContent = css;
    // Last in <head> (parts' styles go before it): it wins over the plugin's and the parts'.
    document.head.appendChild(el);
  });

  // Vault browser
  let drawerOpen = $state(false);
  let tree = $state<TreeNode[]>([]);
  let note = $state<NoteView | null>(null);
  let expanded = $state(new Set<string>(JSON.parse(localStorage.getItem("player-hub-tree") ?? "[]")));

  const linked = $derived(me?.status === "linked");
  const templates = $derived(me?.templates ?? []);
  /** Templates in the bottom bar, in the order set in the settings. */
  const barTemplates = $derived(templates.filter((t) => t.icon && t.iconOrder >= 0).sort((a, b) => a.iconOrder - b.iconOrder));
  /** The list of notes of the open template is shown (it has several). */
  const listing = $derived(!!tpl && !pagePath);
  /** Grouped notes of the open template, for its list. */
  const groups = $derived.by(() => {
    const out = new Map<string, TemplateInfo["notes"]>();
    for (const n of tpl?.notes ?? []) pushTo(out, n.group, n);
    return [...out];
  });
  const canBrowse = $derived(!!me?.vault && tree.length > 0);

  let slide = $state<"" | "from-left" | "from-right">("");
  function animate(step: number) {
    slide = step > 0 ? "from-right" : "from-left";
    window.setTimeout(() => (slide = ""), 250);
  }

  /** Swipe: next/previous tab of the page. Past the first one, the vault browser comes in from the left. */
  function go(step: number) {
    if (note) return;
    const tabs = view?.tabs ?? [];
    const i = view ? tabs.findIndex((t) => t.id === view!.tab) : -1;
    const next = pagePath ? tabs[i + step] : undefined;
    if (!next) {
      if (step < 0 && i <= 0 && canBrowse) drawerOpen = true;
      return;
    }
    animate(step);
    openTab(next.id);
  }

  /** True when the touch started on something that scrolls sideways (tabs, wide tables). */
  function scrollsSideways(el: EventTarget | null): boolean {
    for (let n = el as HTMLElement | null; n && n !== document.body; n = n.parentElement) {
      if (n.matches("input, select, textarea")) return true;
      if (n.scrollWidth > n.clientWidth + 2) {
        const o = getComputedStyle(n).overflowX;
        if (o === "auto" || o === "scroll") return true;
      }
    }
    return false;
  }

  let touch: { x: number; y: number; t: number } | null = null;
  function onTouchStart(e: TouchEvent) {
    if (drawerOpen && e.touches.length === 1) {
      touch = { x: e.touches[0].clientX, y: e.touches[0].clientY, t: Date.now() };
      return;
    }
    const blocked = menuOpen || !!document.querySelector(".ph-sheet-bg") || e.touches.length > 1 || scrollsSideways(e.target);
    touch = blocked ? null : { x: e.touches[0].clientX, y: e.touches[0].clientY, t: Date.now() };
  }
  function onTouchEnd(e: TouchEvent) {
    if (!touch) return;
    // That gesture was dragging an item.
    if (dragJustEnded() || document.body.classList.contains("ph-dragging")) {
      touch = null;
      return;
    }
    const dx = e.changedTouches[0].clientX - touch.x;
    const dy = e.changedTouches[0].clientY - touch.y;
    const fast = Date.now() - touch.t < 800;
    touch = null;
    if (!fast || Math.abs(dx) <= 70 || Math.abs(dx) <= 2 * Math.abs(dy)) return;
    // With the vault browser open, swiping back to the left closes it.
    if (drawerOpen) {
      if (dx < 0) drawerOpen = false;
      return;
    }
    go(dx < 0 ? 1 : -1);
  }

  /** Last data received, to skip redraws when nothing changed. */
  let lastMe = "";
  let lastView = "";
  let lastNote = "";

  /** Keeps what is open when it still exists; else opens the saved place or the first template. */
  function ensurePage() {
    if (!me || me.status !== "linked" || !templates.length) {
      tpl = null;
      pagePath = null;
      view = null;
      return;
    }
    const current = tpl && templates.find((t) => t.id === tpl!.id);
    if (current && (!pagePath || current.notes.some((n) => n.path === pagePath))) {
      tpl = current;
      return;
    }
    // After a reload, come back to the template and note the player was on.
    const saved = templates.find((t) => t.id === getNav("p")) ?? templates[0];
    const q = getNav("q");
    if (q && saved.notes.some((n) => n.path === q)) {
      tpl = saved;
      setNav("p", saved.id);
      openPage(q, true);
    } else openTemplate(saved);
  }

  async function refreshMe() {
    try {
      const next = await getMe();
      error = null;
      const text = JSON.stringify(next);
      if (text === lastMe && me) return;
      lastMe = text;
      me = next;
      diceText.on = me.diceInText !== false;
      ensurePage();
      if (me.vault) void loadTree();
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) {
        localStorage.removeItem("player-hub-token");
        me = null;
      } else error = (e as Error).message;
    }
  }

  async function loadPage(quiet = false) {
    if (!pagePath) return;
    const path = pagePath;
    const wantTab = tab;
    const page = tpl?.id ?? "";
    if (!quiet) loading = true;
    try {
      const data = await getPage(path, wantTab, page);
      const text = JSON.stringify(data);
      // Only redraw when something changed: the page stays exactly as it is otherwise.
      if (pagePath === path && tab === wantTab && (tpl?.id ?? "") === page && (text !== lastView || !view)) {
        lastView = text;
        view = data;
        if (data.tab !== tab) {
          tab = data.tab;
          setNav("s", data.tabs.length && data.tab !== data.tabs[0]?.id ? data.tab : null);
        }
      }
      error = null;
    } catch (e) {
      error = (e as Error).message;
    } finally {
      loading = false;
    }
  }

  /** A checkbox / input / button of the page, replayed in Obsidian; shows the page as it is after. */
  async function interactPage(i: Interaction) {
    const at = view;
    if (!pagePath) return;
    try {
      const out = await interact({ ...i, path: pagePath, template: view?.template ?? "", tab: view?.tab ?? tab });
      if (view !== at || !view) return;
      if ("view" in out) {
        lastView = JSON.stringify(out.view);
        view = out.view;
      } else if (view.content.kind === "html") view = { ...view, content: { ...view.content, ...out } };
      else if (view.content.kind === "layout" && view.content.text) view = { ...view, content: { ...view.content, text: out } };
    } catch (e) {
      toast((e as Error).message, true);
      void loadPage(true);
    }
  }

  /** A template of the menu: its note when the player has one, else the list of its notes. */
  function openTemplate(t: TemplateInfo) {
    menuOpen = false;
    closeNote();
    tpl = t;
    setNav("p", t.id);
    if (t.notes.length === 1) {
      openPage(t.notes[0].path);
      return;
    }
    pagePath = null;
    view = null;
    lastView = "";
    setNav("q", null);
    window.scrollTo(0, 0);
  }

  function openPage(path: string, keepTab = false) {
    menuOpen = false;
    closeNote();
    // (several pages can hold the same note: another page of it is loaded)
    if (pagePath === path && view && view.template === tpl?.id) return;
    const reopenTab = keepTab ? tab : null;
    pagePath = path;
    view = null;
    lastView = "";
    setNav("q", path);
    if (reopenTab) setNav("s", reopenTab);
    // Each note comes back on the tab it was left on.
    tab = getNav("s");
    window.scrollTo(0, 0);
    void loadPage();
  }

  function openTab(id: string) {
    if (tab === id && view?.tab === id) return;
    tab = id;
    setNav("s", view?.tabs[0]?.id === id ? null : id);
    window.scrollTo(0, 0);
    void loadPage(!!view);
  }

  /** Back from a note to the list of its template's notes. */
  function backToList() {
    if (!tpl) return;
    pagePath = null;
    view = null;
    lastView = "";
    setNav("q", null);
  }

  // ---------- vault browser ----------

  async function loadTree() {
    try {
      tree = await getTree();
    } catch {
      tree = [];
    }
  }

  function toggleFolder(path: string) {
    const next = new Set(expanded);
    if (next.has(path)) next.delete(path);
    else next.add(path);
    expanded = next;
    localStorage.setItem("player-hub-tree", JSON.stringify([...next]));
  }

  async function openNote(path: string, quiet = false) {
    drawerOpen = false;
    menuOpen = false;
    try {
      const n = await getNote(path);
      // A note of a page template opens as that page.
      if (n.asPage) {
        const t = templates.find((x) => x.notes.some((y) => y.path === path));
        if (t) {
          tpl = t;
          setNav("p", t.id);
          openPage(path);
          return;
        }
      }
      const text = JSON.stringify(n);
      if (text !== lastNote || note?.path !== path) {
        lastNote = text;
        if (note?.path !== path) window.scrollTo(0, 0);
        note = n;
      }
      setNav("n", path);
      error = null;
    } catch (e) {
      if (!quiet) toast((e as Error).message, true);
      if (quiet) closeNote();
    }
  }

  function closeNote() {
    if (!note) return;
    note = null;
    lastNote = "";
    setNav("n", null);
  }

  /**
   * Links ([[...]] in pages, notes, tables, element texts): the server says what they show, an item's
   * sheet (the "link" action) or a note the player may see, opened in the vault browser.
   */
  function onClick(e: MouseEvent) {
    const a = (e.target as HTMLElement).closest<HTMLElement>("[data-ph-link], [data-ph-note]");
    if (!a) return;
    e.preventDefault();
    e.stopPropagation();
    const link = a.dataset.phLink;
    if (link === undefined) return void openNote(a.dataset.phNote!);
    void openLink(link, a.dataset.phFrom || note?.path || pagePath || "")
      .then((r) => {
        if (r.sheet) {
          const s = r.sheet;
          const page = s.page
            ? async () => (await callAction(s.page!.action, s.page!.args)).result as { html?: string; css?: string } | null
            : s.html
              ? () => ({ html: s.html, css: s.css ?? "" })
              : undefined;
          linkUi.sheet({ title: s.title ?? link, text: s.text, fields: s.fields, page });
        } else if (r.note) void openNote(r.note);
        else if (a.dataset.phNote) void openNote(a.dataset.phNote);
        else toast("Nothing to show for this link.");
      })
      .catch((err: Error) => toast(err.message, true));
  }

  async function join(e: Event) {
    e.preventDefault();
    if (!name.trim()) return;
    try {
      me = await hello(name.trim());
      diceText.on = me.diceInText !== false;
      ensurePage();
    } catch (err) {
      error = (err as Error).message;
    }
  }

  function refreshAll() {
    void refreshMe();
    void loadPage(true);
    if (note) void openNote(note.path, true);
    if (me?.vault) void loadTree();
  }

  onMount(() => {
    if (token())
      void hello(savedName())
        .then((m) => {
          me = m;
          diceText.on = m.diceInText !== false;
          lastMe = JSON.stringify(m);
          ensurePage();
          if (m.vault) void loadTree();
          const n = getNav("n");
          if (n && m.status === "linked") void openNote(n, true);
        })
        .catch(() => (me = null));
    let unsub: (() => void) | null = null;
    const startEvents = () => {
      unsub?.();
      unsub = subscribe((ev, data) => {
        if (ev === "hello") {
          online = true;
          changed(null, true);
          refreshAll();
        } else if (ev === "offline") online = false;
        else if (ev === "me") void refreshMe();
        else if (ev === "refresh") {
          // Parts run again when notes they read changed (all of them when no note is named).
          const paths = (data as { paths?: string[] }).paths;
          changed(Array.isArray(paths) ? paths : null, true);
          refreshAll();
        }
        else if (ev === "toast") toast(String((data as { message?: string }).message ?? ""));
      });
    };
    // Subscribe once we have a token.
    const timer = window.setInterval(() => {
      if (token() && !unsub) startEvents();
    }, 500);
    return () => {
      window.clearInterval(timer);
      unsub?.();
    };
  });
</script>

<svelte:window ontouchstart={onTouchStart} ontouchend={onTouchEnd} />

<div class="ph-top">
<header class="ph-header">
  {#if linked && me?.vault}
    <button class="ph-head-btn left" class:on={drawerOpen} onclick={() => (drawerOpen = !drawerOpen)} aria-label="Browse the vault" aria-expanded={drawerOpen}>
      <span class="ph-icon">{@html me.menuIcon ?? ""}</span>
    </button>
  {/if}
  {#if note || (pagePath && tpl && tpl.notes.length > 1)}
    <button class="ph-head-btn" onclick={() => (note ? closeNote() : backToList())} aria-label="Back">
      <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m15 18-6-6 6-6" /></svg>
    </button>
  {/if}
  {#if note}
    <h1>{note.title}</h1>
  {:else}
    <h1>{linked ? (pagePath ? (view?.title ?? "") : (tpl?.name ?? me?.character ?? "")) : "Player Hub"}</h1>
  {/if}
  <span class="ph-dot" class:off={!online} title={online ? "Connected" : "Offline"}></span>
</header>

{#if !note && pagePath && view && view.tabs.length > 1}
  <div class="ph-page-tabs">
    {#each view.tabs as t (t.id)}
      <button class:on={view.tab === t.id} onclick={() => openTab(t.id)}>{t.title}</button>
    {/each}
  </div>
{/if}
</div>

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
<!-- On the document: links also work in sheets and the vault browser, shown outside <main>. -->
<svelte:document onclickcapture={onClick} />
<main class="ph-main {slide}" class:with-nav={linked}>
  {#if error}
    <div class="ph-card" style="color: var(--text-error)">{error}</div>
  {/if}

  {#if !me}
    <form class="ph-card" onsubmit={join}>
      <h2 style="margin-top:0">Join the table</h2>
      <label class="ph-field">
        Your name
        <input bind:value={name} autocomplete="name" maxlength="40" placeholder="e.g. Alex" />
      </label>
      <button class="ph-btn cta" type="submit" disabled={!name.trim()}>Join</button>
    </form>
  {:else if me.status === "pending"}
    <div class="ph-card">
      <h2 style="margin-top:0">Waiting for the DM…</h2>
      <p class="ph-muted">Hi {me.name}! The DM needs to link this phone to your character. This page updates by itself.</p>
    </div>
  {:else if note}
    <HtmlPage html={note.html} css={note.css} />
  {:else if !tpl}
    <p class="ph-empty">No pages yet.</p>
  {:else if listing}
    <div class="ph-note-list">
      {#each groups as [group, notes] (group)}
        {#if group}<div class="ph-note-group">{group}</div>{/if}
        {#each notes as n (n.path)}
          <button class="ph-note-item" onclick={() => openPage(n.path)}>{n.title}</button>
        {/each}
      {/each}
    </div>
  {:else if loading && !view}
    <p class="ph-empty">Loading…</p>
  {:else if view?.content.kind === "html"}
    <HtmlPage html={view.content.html} css={view.content.css} onInteract={interactPage} />
  {:else if view?.content.kind === "layout"}
    {#key `${view.template}|${view.path}|${view.tab}`}
      <LayoutPage content={view.content} path={view.path} template={view.template} tab={view.tab} reload={() => loadPage(true)} onInteract={interactPage} />
    {/key}
  {/if}
</main>

{#if linked && me}
  {#if drawerOpen}
    <div class="ph-drawer-bg" onclick={() => (drawerOpen = false)} role="presentation"></div>
  {/if}
  <aside class="ph-drawer" class:open={drawerOpen} aria-hidden={!drawerOpen}>
    <div class="ph-drawer-head">
      <span>Vault</span>
      <button class="ph-head-btn" onclick={() => (drawerOpen = false)} aria-label="Close">
        <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 6 6 18M6 6l12 12" /></svg>
      </button>
    </div>
    {#if tree.length}
      <Tree nodes={tree} current={note?.path ?? null} open={expanded} onOpen={(p) => openNote(p)} onToggle={toggleFolder} />
    {:else}
      <p class="ph-empty">Nothing shared yet.</p>
    {/if}
  </aside>

  {#if menuOpen}
    <div class="ph-menu-bg" onclick={() => (menuOpen = false)} role="presentation"></div>
    <nav class="ph-menu-list" aria-label="All pages">
      {#each templates as t (t.id)}
        <button class:on={!note && tpl?.id === t.id} onclick={() => openTemplate(t)}>
          <span class="ph-icon">{#if t.icon}{@html t.icon}{/if}</span>
          <span>{t.name}</span>
          {#if t.notes.length > 1}<span class="ph-muted ph-count">{t.notes.length}</span>{/if}
        </button>
      {/each}
    </nav>
  {/if}
  <nav class="ph-nav" aria-label="Pages">
    <div class="ph-nav-pages">
      {#each barTemplates as t (t.id)}
        <button class:on={!note && tpl?.id === t.id && !menuOpen} onclick={() => openTemplate(t)} aria-label={t.name} title={t.name}>
          <span class="ph-icon">{@html t.icon}</span>
        </button>
      {/each}
    </div>
    <button class="ph-nav-menu" class:on={menuOpen} onclick={() => (menuOpen = !menuOpen)} aria-label="All pages" aria-expanded={menuOpen}>
      <span class="ph-icon">{@html me.menuIcon ?? ""}</span>
    </button>
  </nav>
{/if}

<DiceTray />
<Toast />
