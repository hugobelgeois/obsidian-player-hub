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
| `src/layout/statblock.ts` | Read the tab's ```` ```statblock ```` YAML; write one field back (`yaml` Document, keeps formatting). |
| `src/layout/switches.ts` | Session switches come from the layouts: `layoutSwitches(layouts)` turns every `dmSwitch` of parts and elements into `SwitchDef`s (an element's is under the enclosing one's; a part's `notes` adds a notes switch). `partsShown(parts, values)` drops what is switched off. `hub.switches()` = all tabs' layouts. There is no saved switch list; `session.values` keeps their values. |
| `src/layout/fantasy.ts` | Fantasy Statblocks layouts → field list (palette) and → elements ("Place all its fields"). |
| `src/ui/LayoutEditor.ts` | The visual editor (modal): palette, tree with drag and drop, inspector. Also `fantasyLayouts(app)`. |
| `src/ui/SettingsTab.ts` | Settings: General fold, Scripts, Phone pages (tab rows with Edit). |
| `src/ui/DmView.ts` | DM side view: server, players, devices, session switches (`hub.switches()`), log. |
| `src/pages/tabs.ts` | Split a note into tabs (`planTabs`), a rule's layout (`layoutOf`). |
| `src/pages/registry.ts` | `Pages`: which notes a player sees, page payloads (HTML or layout parts; script files inlined), saving a tab's text. |
| `src/render/html.ts` | Render markdown with Obsidian, rewrite links (`data-ph-note` when visible) and media, live controls. |
| `src/server/server.ts` | Node http + SSE: `/api/me`, `/api/page`, `/api/save`, `/api/call`, `/api/file?p=` or `?l=&from=` (by link), `/api/note`, `/api/tree`. |
| `src/scripts/` | Script runtime (`Scripts`: libs, actions, block views; queued `call`, reads/writes tracking) and `HubApi` (`hub.*`). |
| `src/kit/` | The example kit. `lib/`, `actions/`, `blocks/`: TypeScript scripts bundled through `?script` (`kit-transpile.mjs`). `layouts.ts`: example parts (`PART_EXAMPLES`, `examplePart`, `defaultTabLayout`). `parts/*.setup.js` and `parts/*.css`: their setup scripts and CSS (`?raw`). |
| `src/web/` | Phone app (Svelte 5). `PartHost.svelte` runs a part through `layout/render.ts`. Other files: `partApi.ts` (`ctx.h`, `ctx.ui`: sheet, pickPlayer, style, draggable, dropTarget), `Sheet.svelte`, `calls.ts` (`ctx.get` cache, `ctx.call`), `HtmlPage.svelte` (rendered text, dice), `app.css` (generic styles only). |
| `tests/` | vitest. `kit.ts`: harness running kit scripts on fake notes. `parts.test.ts`: renders parts with a fake DOM. `fixtures/`: script parts of earlier versions and the visual places part (migration). `switches.test.ts`: switches from layouts. |

## How a tab gets to the phone

1. `planTabs` splits the note; the matching `TabRule` gives the tab's `layout`. A layout with no parts counts as none: the tab shows its text.
2. `Pages.page()` drops parts and elements whose DM switch is off (`partsShown` on `sessionValues`), then sends either `{ kind: "html" }`, or `{ kind: "layout", parts, text, markdown, editable }`. Script elements with a `file` get the file's text in `script`.
3. On the phone, `LayoutPage` → one `PartHost` per part → `renderPart(part, el, ctx, fileUrl)`:
   1. source: statblock from `ctx.markdown`, or `await ctx.get(action, args)`; nothing to show → empty;
   2. `ui.style(css)`;
   3. setup script → `part`;
   4. `when`;
   5. elements, recursively, each with its own script.
4. Parts run again when their notes change (`calls.ts` `onChanged`, reads of `ctx.get`) or when the tab's text changes.

## Gotchas

- **Example parts and migration.** `upgradePart` recognises unchanged examples of earlier versions by `codeHash` (comments and blank lines removed, lines trimmed), not by raw text. If you replace example parts again, add the hashes of the outgoing versions to `OLD_STARTERS`, computed with `codeHash`.
- **Places split.** The example "Bank, stashes and shops" (`origin: "places"`) became three parts (`bank`, `stashes`, `shops`) sharing `parts/places.setup.js` (`part.of(kind)`). `upgradePart` returns a list: an unchanged visual places part (hash in `VISUAL_PLACES`, `codeHash(JSON.stringify({ e, s, c }))`) or old places script expands into the three. Bank is no longer under the town.
- **Global CSS order.** `App.svelte` keeps `<style id="ph-global-css">` last in `<head>`; `ui.style` inserts parts' styles before it, so the DM's CSS wins.
- **Text format** (`LayoutElement.format`, `formatCss` in `model.ts`) is drawn as an inline `style` on text, field and button elements; `formatCss` drops sizes and colors that aren't plain CSS values. The editor's bar is `formatBar` in `LayoutEditor.ts`.
- **Copy/paste in the editor**: `onKey` listens on `activeDocument` (capture) while the modal is open, since clicking a row focuses nothing inside it; it skips inputs and selected text. The copy is module-level (`copied`), so it outlives one editor; pastes go through `cloneElement`/`clonePart` (new ids). Multi-selection: `picked` (tree order) counts only while it holds `sel.el` (`selected()`); `select()` clears it, `clickRow` handles Shift (range over `ordered()`, from `anchor`) and Ctrl. `remember()` snapshots the parts before key deletes, pastes and the trash button; Ctrl+Z (`undoLast()`) puts them back, Ctrl+Y / Ctrl+Shift+Z (`undoLast(false)`) goes forward again; a new `remember()` clears the redo stack. Delete on a selected part (no element) runs `deletePart`.
- **Developer mode** is UI only: `LayoutEditor` gets `developer` and hides the setup/CSS/script/file fields, an action source's Arguments, and the Script element type; `SettingsTab` hides the Scripts fold and the global CSS.
- **Saved kit scripts are not updated** when the kit changes: users keep their copies. Don't make example parts depend on new fields of kit libraries (e.g. `views`); compute what they need in their setup script instead.
- **Fantasy Statblocks** keeps `layouts` as a list but `defaultLayouts` as an object keyed by id. `fantasyLayouts()` accepts both.
- **vitest and `?raw` CSS**: Vite empties `.css` imports in tests; `vitest.config.ts` has its own `?raw` loader (its ids must not end in `.css`).
- **Expressions** are compiled with `new Function` and `with`. Keep `src/layout/expr.ts` free of `"use strict"`.
- **The renderer only makes DOM through `ctx.h` and `ctx.ui`**, so `tests/parts.test.ts` can run it on its fake `El` (append, replaceChildren, className, addEventListener, setAttribute). Don't use `classList`, `childNodes` or `document` in `render.ts`.
- **Links** in rendered text become `data-ph-note` only when the target note is visible in the vault browser (`hub.isVisible`). Otherwise they get `is-unresolved` and show as plain text.
- **Internal names keep `player-hub`**: the DM view type (`player-hub-dm`), CSS classes (`player-hub-*`, `ph-*`), the phones' storage keys (`player-hub-token`, `player-hub-part:*`). Renaming them would log phones out and lose their saved tabs; the plugin id is `obsidian-player-hub`.
- **Shell:** Python heredocs turn `\n` inside strings into real newlines. Use the Edit tool for code with escapes. Edit and Write need a Read of the file first.
