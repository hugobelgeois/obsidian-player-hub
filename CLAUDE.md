# Player Hub — notes for working on the plugin

Obsidian plugin `obsidian-player-hub` (id in `manifest.json`, folder `.obsidian/plugins/obsidian-player-hub/`; shown as "Player Hub"), desktop only. It serves a phone web app on the local network. Players see their notes as pages and change them; changes are written into the vault. User guide: [README.md](README.md).

## Rules

- **Keep README.md and this file up to date.** After any change to behaviour, settings, elements, the editor, scripts' `ctx`, file layout or workflow, update both in the same piece of work. The README is for DMs who set up pages (how to make a page, design a tab, write element scripts); this file is for whoever changes the code.
- **The plugin is system-agnostic.** No game rule, currency, heading name or item notion in `src/` outside `src/kit/`. Game logic lives in the kit (scripts users can edit in the settings). A feature tied to a game goes into kit scripts or example parts, never into the plugin's code or `app.css`.
- Everything is in English: code, UI, settings, docs. Write UI text in plain words, without jargon.
- Don't commit or push unless asked. The plugin folder is its own git repo; the vault's repo ignores plugin folders.

## Commands

Run in this folder:

- `npx vitest run`: the tests (mock of `obsidian` in `tests/mocks/obsidian.ts`).
- `npm run build`: typecheck (`tsc`) + esbuild → `main.js`. The phone app is built into it (see `esbuild.config.mjs`, `webappPlugin`).
- `npx tsc --noEmit -skipLibCheck -p .`: typecheck only.

Nothing tests the Obsidian UI or the phone in a browser. Say so when reporting, and ask the user to reload the plugin and the phone page.

## Map

| Path | What |
| --- | --- |
| `src/main.ts` | Plugin: commands, settings tab, DM view, server, scripts. |
| `src/hub.ts` | Shared state: settings, characters, vault visibility (`isVisible`, `visibleTree`). |
| `src/settings.ts` | `HubSettings` (incl. `globalCss`, sent to phones in `me()` as `css`; `developer`, which only hides script/CSS fields in the UI, never stops them running), page templates (`PageTemplate`, `TabRule` with its own `layout`), defaults. |
| `src/migrate.ts` | `loadSettings(saved)`: any saved version → this one (old modules → kit + `config` library; shared layouts → per-tab layouts; script parts → visual parts). |
| `src/layout/model.ts` | Visual layouts: `TabLayout { parts }`, `LayoutPart` (source, setup, css, elements), `LayoutElement`, `ELEMENT_TYPES`, helpers. Shared by Obsidian and the phone. |
| `src/layout/expr.ts` | Expressions (`with`-scope proxy: missing names are undefined), `{…}` templates. |
| `src/layout/statblock.ts` | Read the YAML of the tab's first ```` ```lang ```` block (`statblock` by default; parts with `source: "block"` and `block: lang`); write one field back (`yaml` Document, keeps formatting). |
| `src/layout/switches.ts` | Session switches come from the layouts: `layoutSwitches(layouts)` turns every `dmSwitch` of parts and elements into `SwitchDef`s (an element's is under the enclosing one's; a part's `notes` adds a notes switch). `partsShown(parts, values)` drops what is switched off. `hub.switches()` = all tabs' layouts. There is no saved switch list; `session.values` keeps their values. |
| `src/layout/fantasy.ts` | Fantasy Statblocks layouts → field list (palette) and → elements ("Place all its fields"). `blockFields(data)`: the palette's fields from a block's own keys (no layout), read from the live view's note. |
| `src/ui/LayoutEditor.ts` | The visual editor (modal): palette, middle column (Elements list or Live view, `mode`), inspector. Also `fantasyLayouts(app)`. |
| `src/ui/scopeCss.ts` | Phone CSS put under one selector (the live view): `html`/`body.player-hub-web` become the scope, other body states are dropped. |
| `src/ui/SettingsTab.ts` | Settings: General fold, Scripts, Phone pages (tab rows with Edit). |
| `src/ui/DmView.ts` | DM side view: server, players, devices, session switches (`hub.switches()`), log. |
| `src/vault/pieces.ts` | Pieces of a tab's text for Note text elements (tables, code, math, callouts, footnotes, rules). |
| `src/pages/tabs.ts` | Split a note into tabs (`planTabs`), a rule's layout (`layoutOf`). |
| `src/pages/registry.ts` | `Pages`: which notes a player sees, page payloads (HTML or layout parts; script files inlined), saving a tab's text. |
| `src/render/html.ts` | Render markdown with Obsidian, rewrite links (`data-ph-note` when visible) and media, live controls. |
| `src/server/server.ts` | Node http + SSE: `/api/me`, `/api/page`, `/api/save`, `/api/call`, `/api/file?p=` or `?l=&from=` (by link), `/api/note`, `/api/tree`. |
| `src/scripts/` | Script runtime (`Scripts`: libs, actions, block views; queued `call`, reads/writes tracking) and `HubApi` (`hub.*`). |
| `src/kit/` | The example kit. `lib/`, `actions/`, `blocks/`: TypeScript scripts bundled through `?script` (`kit-transpile.mjs`). `layouts.ts`: example parts (`PART_EXAMPLES`, `examplePart`, `defaultTabLayout`). `parts/*.setup.js` and `parts/equipment.css`: setup scripts and CSS (`?raw`); `parts/global.css`: `KIT_GLOBAL_CSS`, the default global CSS (item lines shared by the inventory parts). |
| `src/web/` | Phone app (Svelte 5). `PartHost.svelte` runs a part through `layout/render.ts`. Other files: `h.ts` (`ctx.h`, no Svelte), `partApi.ts` (`ctx.ui`: sheet, pickPlayer, style, draggable, dropTarget), `Sheet.svelte`, `calls.ts` (`ctx.get` cache, `ctx.call`), `HtmlPage.svelte` (rendered text, dice), `app.css` (generic styles only). |
| `tests/` | vitest. `kit.ts`: harness running kit scripts on fake notes. `parts.test.ts`: renders parts with a fake DOM. `fixtures/`: script parts of earlier versions and the visual places part (migration). `switches.test.ts`: switches from layouts. |

## How a tab gets to the phone

1. `planTabs` splits the note; the matching `TabRule` gives the tab's `layout`. A layout with no parts counts as none: the tab shows its text.
2. `Pages.page()` drops parts and elements whose DM switch is off (`partsShown` on `sessionValues`), then sends either `{ kind: "html" }`, or `{ kind: "layout", parts, text, markdown, editable }`. Script elements with a `file` get the file's text in `script`.
3. On the phone, `LayoutPage` → one `PartHost` per part → `renderPart(part, el, ctx, fileUrl)`:
   1. source: a code block (`part.block`, default `statblock`) from `ctx.markdown`, or `await ctx.get(action, args)`; nothing to show → empty;
   2. `ui.style(css)`;
   3. setup script → `part`;
   4. `when`;
   5. elements, recursively, each with its own script.
4. Parts run again when their notes change (`calls.ts` `onChanged`, reads of `ctx.get`) or when the tab's text changes.

## Gotchas

- **Example parts and migration.** `upgradePart` recognises unchanged examples of earlier versions by `codeHash` (comments and blank lines removed, lines trimmed), not by raw text. If you replace example parts again, add the hashes of the outgoing versions to `OLD_STARTERS`, computed with `codeHash`.
- **Source `statblock` → `block`.** Saved parts with `source: "statblock"` become `source: "block", block: "statblock"` in `upgradePart`.
- **Places split.** The example "Bank, stashes and shops" (`origin: "places"`) became three parts (`bank`, `stashes`, `shops`) sharing `parts/places.setup.js` (`part.of(kind)`). `upgradePart` returns a list: an unchanged visual places part (hash in `VISUAL_PLACES`, `codeHash(JSON.stringify({ e, s, c }))`) or old places script expands into the three. Bank is no longer under the town.
- **Global CSS order.** `App.svelte` keeps `<style id="ph-global-css">` last in `<head>`; `ui.style` inserts parts' styles before it, so the DM's CSS wins.
- **Text format** (`LayoutElement.format`, `formatCss` in `model.ts`) is drawn as an inline `style` on text, field and button elements; `formatCss` drops sizes and colors that aren't plain CSS values. The editor's bar is `formatBar` in `LayoutEditor.ts`.
- **Live view** (`renderLive`) runs the phone's `renderPart` inside Obsidian: `h` comes from `src/web/h.ts` (no Svelte: the main bundle has no Svelte plugin, so never import `partApi.ts` or `.svelte` from `src/ui/`). Its `ctx`: `get` runs actions through `Scripts.call` as `PreviewSource.player` (`Pages.previewOf`), `call`/`sheet`/`setMarkdown` do nothing, `ui.text` uses `MarkdownRenderer`. `app.css` (`?raw`) and the global CSS are scoped to `.phle-preview`. `BaseCtx.onElement(e, node)` lets `hookLive` tag nodes (`data-phle-id`) for click selection (capture phase) and drag and drop. It re-renders only when `JSON.stringify([parts, note])` changes (debounced); selection only re-marks.
- **Pieces** (`src/vault/pieces.ts`): `tabPieces(md)` finds tables, code blocks, math, callouts, footnotes, rules (refs `kind:n`, numbered per kind); `pieceMarkdown(md, ref)`. A Note text with `piece` gets `e.html` from the server (`Pages.page` renders `pieceMarkdown(tabMarkdown(text, cur), piece)`) or from the live view (`MarkdownRenderer` into a copy of the part: `hookLive` maps drawn copies back with `findById`). `html` is never saved.
- **Markdown tables as data**: `renderPart` puts `tables` (`tabTables(base.markdown)`: rows keyed by header, cells through `plain()`) in every part's scope. Keep regexes in `src/vault/pieces.ts` and the phone code free of lookbehind (older iOS Safari can't parse the bundle).
- **Elements in this tab** (palette, `drawTabBlocks`): the pieces of `PreviewSource.tabText`; a table of the tab's own text becomes a Table element (`path: tables[i]`, its headers); other pieces make a Note text with that piece, except the first YAML code block of a language, which brings its fields; chips carry `block`, and `add`/`drop` call `useBlock` (a `none` part becomes `block`; another source gets a Notice). A `layout:` matching a Fantasy Statblocks layout uses `fsToElements`.
- **Table columns**: `cols: TableColumn[]` (`name`, `key`, `format`), `headerFormat`, `hideHeader`. `headers` (comma separated) is still what imports write; `tableColumns(e)` reads either, and the editor's `drawColumns` turns `headers` into `cols` when the table is opened. `formatBar(el, holder, name)` edits `holder.format` (an element, a column, or an accessor object for `headerFormat`).
- **No Data dropdown** on parts: `source` is set by imports (`useBlock`), the Code block part, and examples; the part's settings show its source's settings only.
- **Element types are fixed** once placed: the inspector has no type selector (removed on purpose).
- **Copy/paste in the editor**: `onKey` listens on `activeDocument` (capture) while the modal is open, since clicking a row focuses nothing inside it; it skips inputs and selected text. The copy is module-level (`copied`), so it outlives one editor; pastes go through `cloneElement`/`clonePart` (new ids). Multi-selection: `picked` (tree order) counts only while it holds `sel.el` (`selected()`); `select()` clears it, `clickRow` handles Shift (range over `ordered()`, from `anchor`) and Ctrl. `remember()` snapshots the parts before key deletes, pastes and the trash button; Ctrl+Z (`undoLast()`) puts them back, Ctrl+Y / Ctrl+Shift+Z (`undoLast(false)`) goes forward again; a new `remember()` clears the redo stack. Delete on a selected part (no element) runs `deletePart`.
- **Developer mode** is UI only: `LayoutEditor` gets `developer` and hides the setup/CSS/script/file fields, an action source's Arguments, and the Script element type; `SettingsTab` hides the Scripts fold and the global CSS.
- **New kit scripts reach old settings once**: `kitOffered` lists the kit ids already added; `loadSettings` adds kit scripts not in it (and not already there by id or name), then records them all. Settings saved before `kitOffered` count as having every kit id but `KIT_BEFORE_OFFERED`'s exceptions (`link`).
- **Saved kit scripts are not updated** when the kit changes: users keep their copies. Don't make example parts depend on new fields of kit libraries (e.g. `views`); compute what they need in their setup script instead.
- **Fantasy Statblocks** keeps `layouts` as a list but `defaultLayouts` as an object keyed by id. `fantasyLayouts()` accepts both.
- **vitest and `?raw` CSS**: Vite empties `.css` imports in tests; `vitest.config.ts` has its own `?raw` loader (its ids must not end in `.css`).
- **Expressions** are compiled with `new Function` and `with`. Keep `src/layout/expr.ts` free of `"use strict"`.
- **The renderer only makes DOM through `ctx.h` and `ctx.ui`**, so `tests/parts.test.ts` can run it on its fake `El` (append, replaceChildren, className, addEventListener, setAttribute). Don't use `classList`, `childNodes` or `document` in `render.ts`.
- **Element actions** (`LayoutElement.actions: ElementAction[]`, `startHidden`; labels in `TRIGGERS`/`EFFECTS` in `model.ts`): `render.ts` tags each drawn element with `data-ph-el` and keeps a module-level `drawn` map (id → `{node, item}`; parts too, by `part.id`), cleaned by the part's cleanups. `targetsOf(id, item)` prefers nodes of the same list entry. Show/hide toggles the `ph-hidden` class (string `className`, no `classList`); the state is kept in `hiddenBy` (`note|id|entry key`) and re-applied on redraw. `attach()` listens to click (tap; with a double tap trigger, taps wait `DOUBLE_MS`), pointerdown/move/up/cancel (hold after `HOLD_MS`, swipes ≥ `SWIPE_PX` horizontal; both suppress the next tap), pointerenter (hover, not touch). Link effect: a hidden `a[data-ph-link]` is appended and clicked so `App.svelte`'s capture handler opens it. Action effect: `base.call(name, evaluate(args))`. `BaseCtx.noActions` (the live view) attaches nothing and shows `startHidden` elements as `ph-start-hidden`. `elementCtx()` builds the ctx for element and action scripts. `cloneElement`/`clonePart` remap action targets to the copies. Editor: `drawActions`/`drawAction`; tree marks `zap`, `eye-off`. Tests: `resetActionState()`.
- **Drag actions** (`trigger: "drag"`, `dropOn` ids, `when`, `fnOf`): `attach` calls `ui.draggable(node, { data: ActionDrag })`; `ActionDrag.phDrag.canDrop/drop(id, Drawn)` check `dropOn` and `when` with `target`/`targetParent`/`targetValue`/`targetPart` (the drop place's `Drawn` record: entry, outer entry, value, part api), then `fire(a, null, …, extra)`. Drop places: module-level `wantDrop` (id → count of drag sources on screen); a drawn element or part whose id is wanted becomes a drop target (`dropHere`) with **its own part's** `ui` (kept in `Drawn.ui`), whichever is drawn first. `addDrop` keeps one partApi drop target per node (`dropLists`), shared with `ctx.drop` handlers. Editor: `drawDropOn` (chips + "Add…"); action cards are folded (`openActions` holds the unfolded ids, a new action starts unfolded; `actionSummary` is the folded line). Kit: `DROP` ids, `itemDrags(from, id, to)` builds the inventory drags (used by the examples and by `upgradeDrags`).
- **Part function effect** (`effect: "part"`, `fn`, `args`): calls `api[fn]` (what the setup returned) with `this` = api; `args` is evaluated with `{...scope, value}`, an array is spread. The kit's examples use it for every tap (`tapCalls()` in `kit/layouts.ts`); drag/drop stay element scripts.
- **Layouts upgrade** (`layoutsVersion`, `LAYOUTS_VERSION` in `settings.ts`; `upgradeLayouts` in `migrate.ts`, run by `loadSettings` for every saved version): once, `tapAction()` turns `ctx.tap(() => ctx.part.fn(args));` lines into part-function tap actions (`ctx.item`/`ctx.parent`/… and `const x = ctx.parent;` names become `item`/`parent`; anything else stays a script; the `// Tap: … Hold:` comment loses its Tap); part CSS lines equal to `OLD_SHARED_CSS` are removed (the equipment's summary becomes `.ph-slot .ph-summary`), and if a layout uses a kit item class (`KIT_CLASSES`) the global CSS gets `KIT_GLOBAL_CSS` (`kit/parts/global.css`) in front. Step 2 (`upgradeDrags`, per tab layout): elements whose script (without comments, `bareCode`) is an example `ctx.drop` (`OLD_DROPS`) are the drop places; example `ctx.drag` scripts (`OLD_DRAGS`) become `itemDrags` onto them; the drop scripts go once no `ctx.drag` is left. Steps are guarded by `from < n`. Bump `LAYOUTS_VERSION` and add a step for the next layout change.
- **Global CSS is last**: `KIT_GLOBAL_CSS` (the default `globalCss`) uses plain classes, not `:where()`, which would lose against `app.css` (`.ph-flex`…). Parts override it with more specific selectors.
- **Links**: rendered internal links get `data-ph-link` (the raw link) and `data-ph-from`, plus `data-ph-note` when the note is visible (`hub.isVisible`), else `is-unresolved`. `render.ts` `linked()` turns `[[...]]` in Text/Field values and table cells into `a.ph-link[data-ph-link]`. `App.svelte` catches taps on the document (capture) and POSTs `/api/link`: the server runs the `link` action if one exists (its `{ title, fields, html?, page?: { action, args } }` becomes a sheet; `page` is loaded with `callAction`), else resolves a visible note. The kit's `link` (`src/kit/actions/link.ts`) maps catalog items (incl. `Note/Item` → `Note#Item`) to the `item-note` action.
- **Internal names keep `player-hub`**: the DM view type (`player-hub-dm`), CSS classes (`player-hub-*`, `ph-*`), the phones' storage keys (`player-hub-token`, `player-hub-part:*`). Renaming them would log phones out and lose their saved tabs; the plugin id is `obsidian-player-hub`.
- **Shell:** Python heredocs turn `\n` inside strings into real newlines. Use the Edit tool for code with escapes. Edit and Write need a Read of the file first.
