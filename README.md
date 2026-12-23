# Player Hub

Player Hub puts your notes on your players' phones. Each player opens a page in their browser, sees their character note as tabs, and can change it: HP, inventory, coins, whatever the page lets them change. Changes are saved straight into the vault.

The plugin knows no game system. It is a skeleton: you choose which notes become pages, and what each tab shows. Game rules (money, capacity, trade, loot…) live in editable scripts. The plugin ships an example kit of them.

- [Getting started](#getting-started)
- [Make a new page](#make-a-new-page)
- [Design a tab](#design-a-tab)
- [Elements](#elements)
- [Expressions, texts and styles](#expressions-texts-and-styles)
- [Scripts on elements](#scripts-on-elements)
- [Shown only when the DM opens it](#shown-only-when-the-dm-opens-it)
- [Code block parts](#code-block-parts-statblocks-and-others)
- [Parts that read an action](#parts-that-read-an-action)
- [Code blocks in notes](#code-blocks-in-notes)
- [Example: a character sheet tab](#example-a-character-sheet-tab)
- [Other settings](#other-settings)

## Getting started

1. Turn the plugin on. Open **Settings → Player Hub**.
2. In **Phone pages**, open the **Character** page and choose the folder of your character notes.
3. Open the DM view: the people icon in the ribbon, or the command **Player Hub: Open DM session**. Start the server.
4. Players scan the QR code with their phone (same Wi-Fi), then type a name.
5. In the DM view, under **Devices**, link each phone to its character note. The characters linked to a phone are the active players (scripts read them with `hub.active()`, e.g. to give items to another player or roll loot for everyone).

Phone can't connect? Windows Firewall must allow Obsidian on this network: set the Wi-Fi to *Private*, and allow Obsidian when Windows asks.

## Make a new page

A **page** is a folder of notes shown on the phone. It has its own entry in the phone's ☰ menu, and in the bottom bar if it has an icon. Every note of the folder can be opened as that page.

1. **Settings → Player Hub → Phone pages → Add a page template.**
2. Open the new page and set:
   - **Name**: shown in the ☰ menu.
   - **Icon**, then tick the box next to it to show the page in the bottom bar. The arrow moves it left in the bar.
   - **Folder**: its notes are the page's notes. The switch next to it includes subfolders.
   - **Who sees its notes**:
     - *Each player: only their own linked note*, for per-player pages;
     - *Every player: all its notes*, for shared pages such as rules, a bestiary or quests.
   - **Tabs**: the title level that splits a note into tabs (`##` by default).
3. Below, every title found in the folder's notes is listed, plus *Top of the note*, the text before the first title. For each one:
   - the **switch** shows or hides that tab;
   - **Edit** opens the visual editor: what this tab shows on the phone (see below);
   - the **eraser** removes the tab's layout: the tab goes back to showing its text as in the vault.

Several pages can use the **same folder**: the same note then opens in each of them, with that page's own tabs (e.g. a *Character* page and a *Crafting* page on the character notes). For a page made of one layout only, give *Top of the note* a layout and hide the other titles. The phone remembers the last tab of a note for each page.

A tab with no layout simply shows its text, rendered like Obsidian renders it. That is often all a page needs.

Notes whose name contains the text of **Ignore notes containing** (Settings → General → Notes) are skipped, e.g. `Template`.

## Design a tab

**Edit** on a tab opens the layout editor. It has three columns:

| Column | What it holds |
| --- | --- |
| Left | Elements you can add. For a code block part, also the block's fields. **Click** one to add it to the selection, or **drag** it into the middle column. |
| Middle | **Live** (the default): the tab as the phone draws it, still editable (see [Elements or Live](#elements-or-live)). **Elements**: the tab's **parts**, top to bottom, and the elements in each. Drag elements to reorder them: drop on the top or bottom edge of a row to place it before or after; drop in the middle of a group, row or list to put it inside. **Add a part** is at the bottom. |
| Right | Settings of what is selected. |

Every change is saved at once, and the phones reload the tab.

### Parts

A tab is made of **parts**, drawn one below the other. A part has:

- **Data**: what its elements read. There is no setting for it: it comes from what you put in the part.
  - *Nothing*: a new part (texts, buttons, the note's text, the tab's markdown tables as `tables`…).
  - *A code block of the tab*: a **Code block part** (or a part reading nothing, once you add fields of a statblock layout). Its settings then show the block's language and Fantasy Statblocks layout (see [Code block parts](#code-block-parts-statblocks-and-others)).
  - *An action's result*: the inventory examples. Their settings show the action (see [Parts that read an action](#parts-that-read-an-action)).
- **Only on the player's own note**: hide it on notes of other characters.
- **Show when**: an [expression](#expressions-texts-and-styles); the part is drawn only when it is true.
- **Visibility**: *Always visible*, or *Toggleable by the DM* (see [below](#shown-only-when-the-dm-opens-it)).
- **Setup script** (optional): runs before the elements. What it returns is available to the elements as `part`.
- **CSS** (optional): the look of the classes you use in the elements' **Style**.

Setup scripts, CSS, an action's **Arguments**, element scripts and the **Script** element are shown only in **Developer mode** (top of the settings). Off, they are hidden but still run; the editor says when a part or element has one.

**Add a part** offers:
- an empty part;
- a code block part;
- the examples: *Text*, *Equipment*, *Bag*, *Bank, stashes and shops*;
- a copy of any part of another tab.

Parts are never global: what several tabs share is a [global element](#global-elements) (a part of each tab holds it).

**Reset** (↺ on a part made from an example) puts the example back.

### Global elements

What several parts or tabs share is a **global element**, **with everything inside it** (a group, a card, a list…): select it and press **Make it global** in its settings. It is saved in **Settings → Global elements** and stays where it is, **linked**: a 🔗 icon shows on its row. (Parts are never global. Older settings' global parts became global elements: each tab that held one has a part of its own, with the same data, setup and CSS, holding the element.)

- Editing it (or anything inside it) in any part or tab changes it everywhere it is used (Ctrl+Z too).
- **Global elements** (left column of the layout editor) lists them: click one to put it where Add puts an element, or drag it into the tree or the live view. It can be used **several times**, in the same tab too.
- Its settings give it a name (the one listed in Settings → Global elements), **Draws code blocks in notes** (see [Code blocks in notes](#code-blocks-in-notes)) and **Unlink** (or click the 🔗 icon): a copy of its own here; the global element is unchanged. Global elements inside it stay linked.
- In the Elements list, a linked global element is **folded** (its row says how many elements it holds): click its chevron to unfold it. It unfolds by itself when something inside it is selected. Every other element holding elements can be folded the same way (open by default).
- Global elements can hold other global elements, but never themselves.
- Duplicating, copying (Ctrl+C) or "Copy of…" makes copies of their own, not linked.
- **Settings → Global elements** lists them with the tabs holding each: add one, rename, edit (the layout editor shows only that element, inside the part around it in the first tab holding it, for the live view; that part's settings aren't changed there), or delete (the places holding it keep their own copy).

### Elements or Live

At the top of the middle column, **Live** (the editor opens on it) shows the tab as the phone draws it, with one of the page's notes (pick it next to the switch; ↻ reads it again), and **Elements** shows the list of parts and elements. The live view stays an editor:
- click an element to select it and change it on the right (Shift+click and Ctrl+click work as in the list); click a part's name to select the part;
- drag an element onto another: on its middle, it goes inside (groups, rows, grids, collapses, tabs, lists), near its edges, before or after it (left or right in a row);
- drag elements and block fields from the left into it, or onto a part's name (first in the part) or the space under a part (last);
- every change is drawn again at once.

In **Elements**, parts are folded to their title (with their number of elements): the arrow unfolds one; selecting one of its elements (in the live view, Shift+click…) unfolds it too. Dropping onto a folded part's title puts the element first in it.

Actions are read for the note's character (or the first character, for notes that aren't one), but nothing is changed: buttons and sheets don't run there. A part that shows nothing with this note says why.

**Ctrl+C / Ctrl+X / Ctrl+V** (Cmd on a Mac) copy or cut the selected element, with what is inside it, or the selected part, and paste a copy. An element is pasted where *Add* would put it: inside a selected container, or after the selected element (after itself, if it is the one copied). A part is pasted after the selected part. The copy stays while Obsidian is open, so you can paste it into another tab's layout. Typing in a field keeps the usual copy and paste.

In the tree, **Shift+click** selects every element between the last click and this one, and **Ctrl+click** (Cmd on a Mac) adds an element to the selection or takes it out. **Ctrl+C** then copies them all, and **Delete** (or Backspace) removes them with what is inside them; with a part selected (its title), it removes the part. **Ctrl+Z** undoes the last delete, cut, paste or drop, **Ctrl+Y** (or Ctrl+Shift+Z) redoes it.

## Elements

| Element | Shows | Main settings |
| --- | --- | --- |
| **Group** | Its elements stacked. | Title. Style `card` for a card. |
| **Row** | Its elements side by side. | |
| **Grid** | Its elements in columns. | Columns (empty: as many as fit). |
| **Collapse** | A title that opens to show its elements. | Title, open at first. |
| **Tabs** | One tab per element inside; the element's title is the tab's name. | |
| **List** | Its elements repeated for each entry of a list; inside, `item` is the entry. | Entries, look (lines, grid, stacked, side by side: as many on a line as fit, e.g. a list of buttons), keep when, tabs by, tab order, "All" tab, text next to the tabs, text when empty. |
| **Text** | A text, with `{expressions}`. | Text. |
| **Field** | A value with its label. | Value, display (label: value, label above, value only), text when empty, **Editable**. |
| **Table** | A list of values, or of rows, under headers. | Value; **columns** as tabs (click one to set its header, the name it reads in each row and its format; drag to reorder; **+** adds one); header row shown or not, and its format. |
| **Bar** | A value out of a maximum. | Value, maximum, **Show the number** (`12 / 20` after it), **Players can change it**: they hold the bar and slide to the new value, or tap its number and type it; written into the code block's **Field written** (e.g. `current_hp`; empty: its Value), not under **Smallest** when typed, and only when **Only when** is true (e.g. `!part.off('hp')`). |
| **Image** | An image of the vault, by file name or link (`Dara.webp`, `[[Maps/Town.png]]`). | Image. |
| **Icon** | SVG markup (e.g. an item's type icon). | SVG markup. |
| **Button** | A button. Its actions say what a tap does. | Label, actions. |
| **Input** | A number (with − and +, or on a slider showing *value / largest*; a slider set to **Shown only** can't be moved and follows its starting value, e.g. the energy left after the spell typed), a text or a choice the player fills. What is filled is `input.<its variable>`, for the buttons' actions; a Text whose label reads `input` (`P{input.power}: {input.power * 2} energy`) follows it as it changes. | Variable (may hold `{expressions}`: `coins.{item}` gives one number per currency, `input.coins` = `{ gp: 3, sp: 0 }`), kind, smallest and largest value, **Step** (how much − and + change it), starting value; a choice's entries (an expression giving a list), what each shows and what it gives. |
| **Note text** | The tab's text, as in the vault, or one piece of it (a table, code block, math block, callout, footnote, horizontal rule). The whole text's buttons and checkboxes work on the player's own note. | Shows (the whole text, or a piece and which one: 1 for the first), hide statblocks. |
| **Script** | Whatever its script draws. | Script, or a `.js` file of the vault. |
| **Note page** | A page an action gives (a note drawn as Obsidian draws it, e.g. an item's note). Nothing when it gives none. | The action, and its arguments (one row each). |

A field with no value and no "When empty" text is hidden.

An element's type is set when it is added and can't be changed: add a new element of the other type and move the children into it.

Every element also has **Show when**, **Visibility**, **Style** and an optional **Script** (Developer mode).

**Text**, **Field** and **Button** have a **Format** bar: bold, italic, underline, strikethrough, alignment, font size and color. The eraser clears it. The format is applied on top of the Style.

## Expressions, texts and styles

### Data passed down

Elements read the data of the element around them, so you rarely write full paths:

- A **group, row, grid, collapse or tabs** with a **Value** passes it down: the elements inside read its fields by name (`purse` inside a group whose value is `me`), and the value itself as `here`. Names from outside still work, unless a field hides them.
- A **list without a Value** lists what its parent passes down. Give the group around it the value `me.items` (or `item.stored.items` in a bank), or make it read a code block (below), and the same list (a global element too) lists those.
- Inside a list entry, the entry's fields are read by name: `{name}`, `{qty}`. `item` still works.

### Data from a code block

An element (usually a group, row, grid, collapse, tabs or list) can read a **code block** instead of what its parent passes down (its settings → **Data from**):

- **A code block of this tab**: the first ` ```inventory ` block (give the language; several, comma-separated, for the first of any of them) of the drawn tab. Drawn for a code block in a note (see [Code blocks in notes](#code-blocks-in-notes)), it reads that block when it is of these languages. Its elements read its fields by name: `{purse}`, a list of `items`. Without such a block in the tab, the element is not drawn.
- **A code block of this note**: the first one anywhere in the note (e.g. the ` ```bank ` block under another title).
- **Code blocks of other notes**: one entry per block, from every note that holds one and that the player may see (optionally only in a folder). Each entry also has `note` (its path) and `title` (its name). Use it on a list: e.g. every ` ```shop `.
- **Notes the DM picks (session switch)**: the blocks of the notes the DM picked for a session switch (its key, e.g. `merchants`), even notes the player can't browse.
- **A table of a note**: see [Data from a table](#data-from-a-table).
- **Read through**: optionally an action given `{ block: { lang, note, source } }`, whose result is read instead of the block's YAML. For example the kit's `inventory` (on an ```inventory block): the character's inventory with its items worked out, at the top (`purse`, `used`, `max`, `items` with `name`, `icon`…, plus `equipment`, `unit`; no `me.`); or `container-view` (inventory, bank and stash blocks of any note). **Then reads**: optionally one value of it.

### Data from a table

**Data from** → **A table of a note** reads a markdown table: **Choose a note** (search it by name), then pick the **Table** in the list (each is named by the heading above it, with its first columns; the number of rows and every column is shown under it). The element gets a list, one entry per row, each cell under its column's name: on a list, `{Name}` or `{item.Name}` shows a cell, and the Data list shows the columns to drag. A table under a heading of its own is found by that heading, so tables added above it don't change which one is read.

**Entries are** → **Its columns (read sideways)** is for a table whose names run along the top:

| | Wild | Camp |
| --- | --- | --- |
| **Effect** | Worse | Normal |

reads as two entries, `{ Name: "Wild", Effect: "Worse" }` and `{ Name: "Camp", Effect: "Normal" }` (the first header's name, or `Name` when it is empty; then each row by its first cell).

Players get the table even when they can't browse the note: the DM chose it. The phone follows changes to the note.

Tables are also choices: an **Input** "One of a list" can take **Choices from** → **A column of a table** (each row is a choice, the column's cell shown and given), and so can the DM (see [Shown only when the DM opens it](#shown-only-when-the-dm-opens-it)).

Fields read from such a block are not written back into the note (Editable works on a code block part's fields only).

The YAML is read the way Fantasy Statblocks reads it, from this tab as from other notes: a lone `-` in a list (`gem: [Simple, -, Air]`) is the text `-`, and a value starting with a link (`desc: [[Conditions]], fire`) is text.

An element reading its own data (not a list) is like a list's only entry: inside it and in its own actions, `item` is that data and `parent` the entry around it. So it can be a drop place whose `target` is that data, and the lines of a list inside it reach it as `parent` (e.g. one Bank group, no list of one bank).

**References.** In a block's YAML, a value that is only a `[[link]]` to a note holding a code block brings that block's fields: `ref: "[[Object/Equipment/Dara#Dague]]"` gives `ref.price`, `ref.damage`… The block is the one under the `#heading`, else the one whose `name` is the `#part` (`name: Dague`), else the note's first. `{ref}` still shows the link. Links are followed once (not the linked block's own links). On the phone, a player follows only links to notes they may see (Vault browser); in the editor and in notes, every link.

### The Data list

**Data** (left column of the layout editor) lists data from **code blocks and statblocks only** (not what an action returns):

1. **Where the selection is** (when it reads a code block): for a **selected group, row, list…** what it gives its elements (its own code block too: set ```inventory as its data and you see `purse`, `capacity`, `items`); for **another element**, what its parent passes down; for a code block part, its block. Paths are written from there: `purse`, `items`, never `me.` or `stored.`. **Drag a field onto an element** there: it reads it. A field of a list's entries (indented under it) goes inside a list of it.
2. **The code blocks**, by language, in this order: **in this tab**, **in this note** (elsewhere in it), **in the vault** (with how many notes hold one). Unfold one (chevron) for its fields; a reference (🔗) unfolds into the fields of the block it points to. Drag a block onto a group, row or list (the vault's: onto a list) to make it read it; drag one of its fields onto an element: the element reads that field of that block (its Data from is set).

**Click** a block or a field for a new element reading it (inside the selected container, else beside the selected element; a list for a list or for the vault's blocks). Code block languages match in any case (`Inventory` finds ```inventory).

**Value**, **Entries**, **Show when**, **Keep when** and **Tabs by** are JavaScript expressions, read with the part's data:

| Write | Means |
| --- | --- |
| `hp`, `stats[0]`, `learnings` | A field of the block (code block parts), or a name of the action's result (`me.purse`, `equipment`). |
| `data` | All of the part's data. |
| `item`, `index`, `parent` | Inside a list: the entry, its position in the whole list, and the entry of the list around this one. |
| `name`, `qty`… (the fields of `here`) | What the element around passes down: inside a list entry, the entry's fields (`{name}` is `{item.name}`); inside a group, row, grid, collapse or tabs with a **Value**, that value's fields. |
| `here` | That value itself (the entry, or the container's value). |
| `part` | What the setup script returned: `part.of('shop')`, `part.tabCap(tab)`. |
| `note`, `editable` | The note's path, and whether it is the player's own note. |
| `tables` | The markdown tables of the tab's text, in order: `tables[0]` is the first, a list of rows keyed by header (`tables[0][1].Qty`). Cells are plain text, except `[[links]]`, kept so they can be tapped. A name of the part's data called `tables` wins over it. |

A name the data lacks reads as nothing instead of an error, so `hp` works on a note with no `hp`.

In **Text**, **Label**, **Title** and **Style**, anything between braces is an expression:
- `Level {lvl}`
- `{me.used} / {me.max} {unit}`
- `{item.qty}×`
- `{hp > 10 ? 'Healthy' : 'Hurt'}`

**Style** takes these words:

| Words | Look |
| --- | --- |
| `card` | A card. |
| `title` | A small uppercase title. |
| `muted`, `small`, `big`, `bold`, `accent` | Text looks. |
| `h1`, `h2`, `h3` | Heading sizes. |
| `right`, `center` | Text alignment. |
| `end` | Pushed to the right of a row. |
| `wide` | Takes the free space of a row; a button elsewhere takes the whole width (buttons are otherwise as wide as their text). |
| `tag` | A pill. |
| `ghost`, `compact`, `cta` | On a button: no frame; small; the accent color (the main button). |
| `indent` | Set in, under the line above. |

Any other word is a class for the part's CSS: write `ph-slot` in the Style and `.ph-slot { … }` in the part's CSS.

Expression problems are listed under the part on the phone (*N problem(s) in …*), so you can see what went wrong.

## Actions on elements

Any element can react to the player: open it in the layout editor and, under **Actions**, press **+**. Actions are folded to one line (*Tap → Part's select()*): click it to unfold it, the trash removes it. Each action has:

- **When**: Tap, Double tap, Hold, Hover (mouse only), Swipe left, Swipe right, Drag and drop, or Changed (an Input whose value was changed: picked, typed, or − / +). An element can have several actions, on different triggers or on the same one.
- **Triggered by** (optional, not for drags): other elements of the same part whose tap (or other trigger) does this action. Drag an element from the Elements list or the live view onto this box, or pick it in **Add…**; ✕ on its name unlinks it. Or the other way round: in the Elements list, hold the ⚡ of the element with the action and drop it on the element that should trigger it (a row of the list, or an element of the live view); with several actions, a menu asks which one (or all). The action still runs with **this** element's data: e.g. an item line's *Tap → Call the part's function sell(item)*, triggered by a **Sell** button at the top of the part, sells the item line the player touched last (the first one if none). A button inside the same list entry triggers its own entry's line. Once linked, a tap on the element itself no longer does it. Hovering an element (in the Elements list or the live view) lights up the elements its actions link it to, both ways (what triggers it, what it triggers, what it shows or hides, where it is dropped); the selected element's links stay marked (a bar on the left of their rows, dotted in the live view).
- **Does**:
  - *Show*, *Hide* or *Show / hide* an element or a part of the page (pick it in **Which**);
  - *Scroll to* an element or a part;
  - *Open a link*: a `[[note]]` or an item, as when a link is tapped; it may hold `{expressions}`, such as `{item.ref}`;
  - *Run an action* (Settings → Scripts → Actions), with **Arguments**: one row per name the action reads, its value an expression (`item.key`, `input.amount`). Drag a field of the Data list or a menu variable onto a value box to write its name there. In Developer mode, with no rows, **Arguments** is one expression such as `{ key: item.key }`;
  - *Open a menu* (see Menus below), with a value for each of its variables;
  - *Close the menu* (in a menu);
  - *Call the part's function*: one of the functions the part's setup script returns (`ctx.part`), such as `select` in the inventory examples; **Arguments** is a value (drag a Data field), or several in brackets (`[item, input.qty]`). In a menu, a variable given a function can be called the same way (its name as the function);
  - *Show a message*: a text at the bottom of the screen, with `{expressions}` (`{item.name} is turned off.`);
  - *Only the script*.
- **Only when** (optional): an expression read at the moment; the action is done only when it is true. It reads what the player filled (`input.name`), so two actions on the same trigger with opposite conditions do one thing or the other: e.g. a stat's tap shows *"Force is turned off."* when `item.off`, else opens the *Stat* menu.
- **Then close the menu** (actions of elements of a menu): the menu closes once the action is done.
- **Script** (Developer mode): runs after it, with the element's `ctx` (see below) plus `ctx.event`, `ctx.trigger` and `ctx.targets` (the elements it showed or hid).

Turn on **Hidden at first** on an element to keep it out of sight until an action shows it. What actions show or hide stays that way when the page is drawn again.

**Drag and drop**: hold the element (or drag it with the mouse) and drop it on one of the places listed in **Drop on**: elements or whole parts, of any part of the page. The places that accept it light up. **Only when** (optional) is an expression that must be true where it is dropped; with **When dropped**, it can read what it is dropped on: `target` (its list entry, or the data of an element reading its own data), `targetParent`, `targetValue`, and `targetPart` (that part's functions). *Call the part's function* then offers **Function of**: this element's part, or the part it is dropped on. An element can have several drag actions, each with its own drop places.

The inventory examples are made with actions only:
- an item line's tap calls the part's `select` (its sheet); the Coins… button opens the *Coins* menu, Withdraw… and Take coins… the *Take coins* menu; Haggle calls `haggle`;
- a bag item drags onto an equipment slot, the bank, a stash or a shop: Only when `targetPart.accepts(target, { from: "bag", item })`, then that part's `dropped`;
- an equipped item drags onto another slot or those places the same way, and onto the bag (unequipped);
- an item of the bank, a stash or a shop drags onto the bag (its part's `toBag`: take or buy).

Layouts saved before actions are brought up to date once when the plugin loads: a script line `ctx.tap(() => ctx.part.fn(…))` becomes such an action; the examples' `ctx.drag` / `ctx.drop` scripts become drag actions onto the same places; the item line styles move from the parts' CSS to the global CSS; the Bank, Stashes and Shops parts become one global *Bank, stashes and shops* part (a tab each, the same switches and notes), so other tabs can hold it too (changes you made to those three parts are not kept).

In a list, an action acts on the element of **its own entry**: a tap on an item line shows that item's details, not every item's.

With a Double tap action, a single tap waits a moment to see whether a second one comes. Actions don't run in the editor's Live view: there, clicks select, and elements hidden at first are shown faded.

## Menus

A menu is a window the page opens over itself, made of elements like a tab: **Settings → Menus**, **Add a menu**, then **Edit** opens it in the layout editor. Any element's action can open it (*Open a menu*), from any page.

A menu has a **Name** (shown in the actions' menu list), a **Title** (may hold `{expressions}` of its variables: `Coins of {who}`) and **Variables**: what the one opening it must give (each with a description). In the action that opens it, each variable gets a value, an expression read where the action is (`me.purse`, `item`). Inside the menu, the variables are the data: the Data list shows them under **Menu variables**, to drag onto elements or into the boxes of settings, like the fields of a code block. The **Inputs** of the menu are listed there too (`input.amount`).

Inputs and buttons do the work: a button's *Run an action* gives the action what the player filled (`amount` = `input.coins`), and **Then close the menu** closes it after.

A menu opened from a menu takes its place (a **Back** button is an *Open a menu* action on the menu before it); a menu can open itself again with other values (the *Skills* menu's button showing or hiding the skills not unlocked). A setup script opens one too: `ctx.menu("bag-item", { object: it, … })` (by id or name), e.g. when what it gets depends on the part (the Container list's tap calls `part.select`, and each part's setup opens its menu). Its buttons call the opener's part functions (`part.rollCheck`), so the setup keeps the rules and the menu the looks.

The *Coins* menu (Bag tab) is the example: the variables `purse`, `from`, `currencies`, `others`, `bank`, `stashes`; three cards: *Amount*, a grid of the currencies with one Input each (`coins.{item}`); *Give*, a row with a choice of the player (style `wide`) and a **Give** button (action `pay`, `to` = `{ kind: "inventory", path: input.to }`); **Deposit in bank** (`to` = `bank.loc`); one **Put in …** button per open stash (`to` = `item.loc`), both in *Put away*, style `wide`.

On the phone a menu is a window closed by ✕ or a tap outside it; in a note's code block, an Obsidian window.

In the layout editor, an element whose action opens a menu shows a window icon in the Elements list (one per menu, its name when the mouse is over it); click it to edit that menu in its own layout editor, over the one open (close it to come back). The *Open a menu* action has the same button next to its **Menu** dropdown.

### Menus opened by scripts in Obsidian

An action run in Obsidian (a DM view button, a button of a block drawn in a note) opens a menu with `hub.menu("loot-roll", { … })`: an Obsidian window, drawn like the phone's, its buttons' actions run as the DM. Its variables may be functions: a button's *Call the part's function* names one (`reroll`, Arguments `i`). The script keeps its state and calls `hub.menu` again with the same menu to show what changed: the window is drawn again in place. A variable `input` (an object) gives the menu's Inputs their values and gets what is typed in it, so what was typed stays when the window is drawn again; an Input's **Changed** action can call a function that draws it again (e.g. to show a box only for some choices).

| Menu | Opened by |
| --- | --- |
| *Loot* (`loot-roll`) | **Roll for active players** of a loot block: a card per player (the roll, **Reroll**, each drop: coins typed, an item's quantity, ✕), **Reroll all**, **Distribute**. |
| *Import items* (`items-import`) | **Import items…** of an inventory, bank, stash or merchant block: the note to import from. |
| *Shop rarities* (`shop-rarity`) | **Rarities…** of a merchant block: a percent per rarity, **Save** (and **Save and restock** once the shop is stocked). |
| *Players: effects* (`effects`, this vault's) | The heart button of the DM view: the players picked, the effects (**Apply**, ✎, ✕), the effect being written (its changes: a field, what changes, a value), what is on each picked player (✕ takes one off). |

The first three come with the plugin (added once to existing settings); change their looks in Settings → Menus like any menu, keeping their variables' names.

Every window of this vault's pages is a menu:

| Menus | Opened by |
| --- | --- |
| *Bag item* (an item: use, equip, and **To…**), *Send an item* (the players, the bank, the stashes, the shops buying it), *Item, how many* (take, buy, put in, sell a stack), *Coins* (amounts, then **To…**), *Send coins*, *Take coins* | The Bag, Equipment and Bank, stashes and shops parts (`part.select`, drops, the Coins… and Withdraw… buttons). Both item menus hold the global element *Item details* (the item's note, else its fields). |
| *Stat*, *Skills* (the eye shows or hides the skills not unlocked), *Unlock a skill*, *Raise*, *Finals lost*, *To spend*, *Effect*, *Magic* | The Character tab (a stat, the badges, an effect, an element). Its Life and Crystal bars open no menu: players slide them or tap their number. |
| *Place*, *Harvest*, *Trade*, *Who helps*, *New recipe*, *Recipe*, *Make*, *Make again*, *Save a work*, *Abandon* | The Crafting page. |

## Scripts on elements

Turn on **Developer mode** (top of the settings) to see and write scripts.

A script on an element runs once the element is drawn, and only concerns that element. It gets `ctx`:

| `ctx.` | |
| --- | --- |
| `el` | The element. |
| `value` | Its value. |
| `item`, `parent`, `index` | In a list: the entry, the outer entry, its position. |
| `data` | The part's data. |
| `part` | What the setup script returned. |
| `tap(fn)` | Runs `fn` when the element is tapped. |
| `drag(data, label)` | Hold the element to drag `data` onto a drop target of any part. |
| `drop({ accept, drop })` | Makes the element a drop target. `accept(data)` says yes or no; `drop(data)` runs on release. |
| `set(value)` | Writes the element's field into the note's code block (code block parts). |
| `get(action, args)` | What an action returns (cached, shared by the parts on screen). |
| `call(action, args)` | Runs an action for this player; its `{ message }` is shown. |
| `menu(id, vars)` | Opens a menu (Settings → Menus) by id or name, its variables given; its buttons call this part's functions. Prefer it to `ui.sheet`: a menu can be changed in the layout editor. |
| `ui.sheet({...})` | A panel over the page: title, text (its line breaks and tabs are kept), fields, list, inputs, buttons. `list: [{ label, text?, group?, dim?, indent?, run? }]` shows lines with an explanation: `group` puts a title above, `dim` fades a line (something not owned yet), `indent` sets it in under the line above, `run` makes it tappable. `icons: [{ icon, label, badge?, run }]` puts small buttons right of the title (`icon`: SVG markup). |
| `ui.pickPlayer({...})` | Asks which player. |
| `ui.text(el, html, css)` | Shows HTML like a note (with its CSS; default the tab's). Without `html`: the tab's text as Obsidian draws it (also in `ctx.html`). Obsidian draws it only when a part has a Note text showing the whole text, or a script that mentions `html` or calls `text(`; otherwise it is empty. |
| `ui.style(css)` | Adds CSS. |
| `h(tag, props, ...children)` | Makes an element. |
| `toast(text)`, `roll("1d20+3")` | A message; dice thrown on screen. |
| `store.get(k)`, `store.set(k, v)` | Values kept on this phone. |
| `redraw()` | Draws the part again. |
| `markdown`, `setMarkdown(text)`, `save()` | The tab's text, and changing it. |

A button that rolls a check:

```js
ctx.tap(() => ctx.roll("1d20 + " + Math.floor((ctx.data.stats[0] - 10) / 2)));
```

When an action rolls the dice itself, `ctx.roll("1d20+3", [12])` throws dice on screen that show what it rolled.

An item line that opens its sheet and can be dragged (from the Bag example):

```js
ctx.tap(() => ctx.part.select(ctx.item));
ctx.drag({ from: "bag", item: ctx.item }, ctx.item.name);
```

A script may return a function: it is called when the part is drawn again or goes away.

## Shown only when the DM opens it

A part or an element can be **Toggleable by the DM** (its **Visibility** setting). It then becomes a switch in the DM view's **Session** tab, and phones get it only while the switch is on. Nothing else is needed: no settings elsewhere.

- **Switch key**: the switch's name for scripts, which read it as `hub.values[key]` (`true` or `false`). Parts and elements with the same key share one switch.
- **Label in the DM view** and **Description**: what the DM sees. An empty label uses the part's name or the element's label.
- **Buttons**: next to the switch, each running an action as the DM. One per line: `icon | tooltip | action | args as JSON`, e.g. `refresh-cw | Restock | restock`.
- **DM also picks notes**: under the switch (of a part or an element), the DM picks notes, e.g. the open merchants or stashes. Set the key (scripts read the list of note paths as `hub.values[key]`), a label, the code block the notes must hold (`merchant`), a folder, and buttons shown on each picked note (they also get `{ note }`).

**Always visible, the DM picks a value** is the other kind (same setting): the DM view shows a list instead of a switch, e.g. where the characters are. Its **Choices** are typed here (comma-separated), or **A column of a table**: pick the note, the table and the column (and *Its columns* for a table whose names run along the top), and each cell of the column is a choice (empty ones and repeats left out); the list follows the note when it changes. The Crafting page's *Lieu* reads the places of the *Lieu* table in `Rappel`, sideways. The DM's choices come first in the Session tab, right under the buttons. It hides nothing. Scripts read the choice as `hub.values[key]`: the first one until the DM picks.

An element's switch sits under the switch of its part (or of an element around it): in the DM view it is drawn inside it, and it is off while that one is off. In the tree, a toggle mark shows what the DM switches.

The example *Bank, stashes and shops* uses it on each of its tabs (a Tabs element: each child is a tab, sent only while its switch is on; the tab bar shows when more than one is open):

| Tab | Switch | Notes the DM picks |
| --- | --- | --- |
| *Bank* | `bank` | |
| *Stashes* | `stash` | `stashes` (notes with a `stash` block; a sub-tab per stash) |
| *Shops* | `town` | `merchants` (notes with a `merchant` block, Rarities and Restock buttons; a sub-tab per shop) |
| *Shops* → the Haggle row | `haggle`, under `town` (a button resets the results) | |

The kit's actions read the same values (`hub.values.bank`…) to refuse what the DM has not opened, so a crafted request can't use a closed bank.

## Code block parts (statblocks and others)

A part whose data is *a code block of the tab* reads the YAML of the first code block of its language under the tab's title. Set the language in **Code block**: `statblock` (the default, as Fantasy Statblocks uses), `inventory`, `bank`, or any block you write in YAML. The language matches in any case (`Inventory` finds ```inventory), and the YAML is read as Fantasy Statblocks reads it (`desc: [[Fire]], more` is text, `[a, -, b]` keeps its `-`), as for elements reading a code block. Editable fields need YAML that reads as written: otherwise saving says the block's YAML can't be read. For example:

````
## Personnage
```statblock
layout: Aerethios - Player
name: Dara
hp: 50
stats: [6, 20, 20, 16, 7]
```
````

The block's fields appear on the left of the editor, each ready as the element that suits it (a table for a list, an image, a list of name and description). Without a layout, they are the keys of the block in the note drawn in the live view (and one level down: `stats.str`); pick another note to see its keys.

To show one piece of the tab's text (its second table, a callout…), add a **Note text** element and choose the piece in its settings ("Table 2" is the second table of the tab, so each note shows its own). A markdown table can also be read as data: a **Table** element reading `tables[0]`, `tables[1]`….

For a statblock, you can also choose its **Fantasy Statblocks layout** (optional): its fields are then listed as that layout names them, with headings and table headers.

**Place all its fields** adds the whole layout at once, arranged as Fantasy Statblocks arranges it: groups, inline rows, headings, properties, tables, traits, image, collapse. Its JavaScript blocks have no equivalent and are skipped; the editor says how many. For values those scripts calculate, add a Text with an expression, or an element with a script.

Turn on **Editable** on a field to let the player change it. Tapping the value on the phone opens a small panel, and the new value is written into the note's block. The rest of the YAML stays as written.

Put a **Note text** element with **Hide statblocks** in the same tab to show the rest of the tab's text without the statblock again.

## Parts that read an action

Actions are scripts run inside Obsidian (Settings → Scripts → Actions). A part whose data is *an action's result* calls it when it is drawn. It is drawn again whenever a note the action read changes, in Obsidian or from another phone.

The kit's `inventory` action returns the player's inventory, their equipment slots, and what the DM opened (bank, stashes, shops). The example parts *Equipment*, *Bag* and *Bank, stashes and shops* are built on it (the last one's tabs list their kind with `part.of('bank')`…). Copy them into a tab, or open them in the editor to see how they work: lists of `me.items`, small element scripts, and a setup script that builds the item and coin sheets.

Elements can also read the code blocks themselves, read through the kit's actions (see [Data from a code block](#data-from-a-code-block)), so they write short names (`purse`, `items`, `name`, `icon`…):

| Read through | Given | Gives |
| --- | --- | --- |
| `inventory` | the player's ```inventory block | the inventory at the top: `purse`, `used`, `usedAll`, `max`, `items` (with `name`, `icon`, `rarity`, `summary`, `inSlots`…), plus `equipment` (the slots), `unit`, `money`… |
| `place-view` | a ```bank, ```stash or ```merchant block | the place as the *Bank, stashes and shops* setup knows it (its taps, drags and coins work on it), with `label`, `purse`, `used`, `max`, `items` (a shop's stock, with `price`), a shop's `name`, `haggle`, and `myPurse`; nothing when it isn't open to the player. |

A tab built this way: the Bag's card reads *A code block of this tab* `inventory` through `inventory`; the Equipment's slot list the same, then `equipment`; the Bank group (one bank: no list) *A code block of this note* `bank` through `place-view`; the Stashes list *Notes the DM picks* `stashes` (```stash) and the Shops list `merchants` (```merchant), both through `place-view`.

The items are one global **Container** list, used in the Bag, the Bank, each stash and each shop: only what it reads differs. Its actions ask the part it is in, with the place around it as `parent`: tap → `part.select(item, parent)`; drag onto the slots, the bag and the places → Only when `targetPart.accepts(target, part.carry(item, parent))`, then the target part's `dropped(target, part.carry(item, parent))`. So each setup has `select`, `carry` (what its items carry: the bag's `{ from: "bag", item }`; a place's `{ from: kind, item, place, toBag }`), `accepts`/`dropped` (the drop place's data first) and `tabCap`.

To show data of your own, write an action that returns it, then make a part that reads it.

### Using the same thing twice

The same global element can appear several times in a tab. Each use is drawn on its own and remembers its own state (an open tab, what an action showed or hid). An action aims at the target **of its own use**: a button inside a global element that shows a detail shows the detail of that use only. A target outside it is found as before.

In the editor, both uses are the same object: selecting one marks both, and editing one changes both.

## Code blocks in notes

A global element can draw code blocks **in your notes** (Obsidian's reading and live preview modes), looking as it does on the phone. In its settings, **Draws code blocks in notes** takes the block languages, comma-separated (`inventory, bank, stash`). Every such block in the vault is then drawn by this element, alone (in a part reading nothing):

- Give it (or an element inside it) **Data from** "A code block of this tab" with these languages: it reads **the block drawn**. With **Read through** an action, the action gets the block as `block: { lang, note, source }` (the note's path and the block's text), so it can compute what to show. In expressions, `block` is the block too.
- Its actions run as the DM: buttons can call actions (open a shop, roll loot…). After an action, the block is drawn again. [[Links]] open notes.
- The phone's CSS and the global CSS apply inside the block, so the item lines and cards look as on the phone (put its own CSS in the global CSS).
- **Edit** (Settings → Global elements) draws it in the live view with the blocks of your notes (when no tab holds it): pick one above the view.
- **Add a global element** (Settings → Global elements) starts a new one, to draw a code block of your own.

Blocks drawn this way are left out of the phone's page text, as before.

The kit's code blocks are drawn this way, by three global elements you can change like any other:

| Global element | Blocks | Read through | What it shows |
| --- | --- | --- | --- |
| Inventory, bank and stash block | `inventory`, `bank`, `stash` | `container-view` | Purse, capacity bar, items by category tab with their type, value and capacity (struck when equipped and free), "Not in catalog". **Import items…** (`items-import`) and a **✕** on each line (`item-remove`). |
| Merchant block | `merchant` | `merchant-view` | Open or closed, **Open shop** / **Close shop** (`shop-open`), **Restock** once rolled (`restock`), **Rarities…** (`shop-rarity`), stock and prices, buyback terms. **Import items…** and **✕** as above. |
| Loot table block | `loot` | `loot-view` | Each entry's chance, quantity and threshold, **Roll for active players** (`loot-roll` opens the *Loot* menu to edit and distribute). |

### How much of each rarity a shop has

A merchant can have fewer items of some rarities. Click **Rarities…** on its drawn block, or the sliders icon next to an open merchant in the DM view's Session tab, and set each rarity from **0%** (none) to **100%** (all that the note lists) in the *Shop rarities* menu. It is saved in the merchant's block, where you can also write it:

```yaml
rarity: { Uncommon: 0.5, Rare: 0.2, Legendary: 0 }
```

- A rarity left out counts as 1. Items without a rarity are always there.
- The rarities are those of your item catalog (its Rarity column). A stock line can have its own: `{ name: Old ring, qty: 1, rarity: Rare }`.
- Each line's quantity is multiplied by the ratio when the stock is rolled: when the shop is first opened, and at each **Restock**. What is left of a unit is its chance to be there: 2 rings at 0.2 give one ring 40% of the time.
- **Save and restock** rolls the stock again at once, so what players sold to the shop is lost; **Save for the next restock** leaves today's stock alone.

### Items written in your notes

An item can be a statblock in **any note**; a note can hold several. A line of an inventory, bank, stash or merchant block links to it by name: `{ ref: "[[path/to/note#Item name]]", qty: 1 }`. Its category, size, price and values come from that statblock. Without a `category` (or a `type`), its category is the title it is under in the note: a statblock under `## Invocations` is an "Invocations" item (a title that is only the item's own name is skipped for the one above). A category goes in the inventory tab that lists it, else in the tab of the same name. When the note has no statblock of that name (renamed, moved…), the line says "Not found". Only the config's object folder is searched for items written by name alone (`{ name: Beer }`).

In Obsidian, on the drawn block:

- **Import items…** asks for a note (the *Import items* menu), then adds a line for each of its named statblocks. Items the block already has are left alone, so you can import the same note again after adding to it. A character's own sheet is not imported.
- **✕** removes a line (the whole line, whatever its quantity). The item's statblock stays in its note.

On a merchant whose shop is open, both also change the stock being sold. These buttons are for the DM: they are not shown on phones.

Nothing calculated is written in an item's statblock. The value on its line (the type's `summary` formula in the config) is worked out each time it is shown, with the stats of the player looking at it: `+Force(Monk) DMG` follows the player's Force. The item's page (tapped on the phone) is drawn as if the player's note were open, so a Fantasy Statblocks layout that calculates with the open note's stats (`app.workspace.getActiveFile()`) shows that player's values too. The sheet fields calculated from equipped items are updated when the character's note, or the note of an equipped item, changes. A field whose items are all taken off is removed, unless its mapping says `always: true` (then it is worked out with none: `18 + sum(tag('AC', material))` gives 18), so a value typed by hand in such a field is soon replaced. In a stash or merchant block in Obsidian there is no player, so stats count for nothing there.

## Example: a character sheet tab

1. Phone pages → Character → **Personnage** → **Edit**.
2. **Add a part → Code block part** (its block is `statblock`). Choose the Fantasy Statblocks layout *Aerethios - Player*.
3. Either click **Place all its fields**, or drag fields from the left:
   1. Add a **Group** with Style `card`. Drag `name` into it, and set its Style to `h1`.
   2. Add a **Row** in the group. Drag `hp` and `mp` into it. Select `hp` and turn on **Editable**.
   3. Drag `stats` below the row: it becomes a table with the layout's headers.
   4. Drag `learnings` into a **Collapse** titled *Learnings*.
4. Select the existing *Text* part and drag it below. On its **Note text** element, turn on **Hide statblocks**.

The phone now shows the sheet, and HP can be changed from the phone.

## Links on the phone

Any `[[link]]` on the phone can be tapped: in a tab's text, a piece of it, a table (markdown tables and Table elements), a Text or a Field. The tap asks Obsidian what it shows:

1. The **`link` action** (Settings → Scripts → Actions), if there is one, gets `{ link, from }` and returns a sheet: `{ title, text?, fields?, html?, css?, page?: { action, args } }` (`page` is an action drawing the sheet's page, loaded once the sheet is open), or null.
2. Otherwise, a note the player may see (Vault browser) opens in the vault browser.
3. Otherwise, the phone says there is nothing to show.

The kit's `link` action opens items of the catalog as their sheet, like an item of the bag: `[[Object/Equipment/Dara#Dague]]`, or `[[Object/Equipment/Dara/Dague]]` (the item *Dague* in the note *Dara*, when no note has that path). An item of a note outside the object folder opens only for a player who has it, or sees it in an open stash or shop. Quotes around the link are ignored: `[["Object/Equipment/Dara/Dague"]]`. Scripts the kit gains in a new version are added to your settings once when the plugin loads; delete one and it stays deleted. Kit scripts you never changed are updated with the plugin; those you changed (and those using a library you changed) stay as they are, as does the `config`.

In Text and Field elements and table cells, a link is shown by its alias (`[[Note|alias]]`), else by the last name of its path. Links that lead to no note are drawn with a dotted underline.

## Other settings

- **Developer mode** (at the top): shows the Scripts settings, the global CSS, and in the layout editor the setup scripts, CSS, an action's arguments, element scripts and Script elements. Off, they are hidden but still run.
- **General**
  - **Notes**: ignored note names, and the log note that scripts write to.
  - **Vault browser**: which folders and notes players can read from the ☰ button. Links to notes allowed here open there (see [Links on the phone](#links-on-the-phone)).
  - **Phone**: **Application language**, the language the phone page says it is in (`<html lang>`), so the phone's browser doesn't offer a wrong translation; pick the language of your notes (phones pick it up when they reload). Dice written in notes (`1d8+2`) can be tapped to roll them. After the dice of a group (`4d6`): `kh3`/`kl3` keep the 3 highest/lowest (`2d20kh1`: advantage), `dl1`/`dh1` drop the lowest/highest, `!` explodes (each highest face rolls one more die: once the dice have landed, those showing their highest face light up and the new dice are thrown), `odd`/`even` count the odd/even dice instead of adding them, `avg` takes the dice's average without rolling. Dropped dice are faded, and in parentheses in the result. **Global CSS** (Developer mode): CSS added to every phone page, after the plugin's and the parts', so it wins over them. Phones pick it up at once. It starts with the look of the inventory examples' item lines (`.ph-itembtn`, `.ph-qty`, `.ph-name`, `.ph-type-icon`, `.ph-summary`, `.ph-price`), shared by the Bag, Bank-stashes-shops and Equipment parts: keep those rules if you use them. A part changes them with a more precise selector (the Equipment's `.ph-slot .ph-summary`).
  - **Server**: its port, starting it with Obsidian, forgetting all devices.
- **Global elements**: elements shared by parts and tabs, and those drawing code blocks in notes (see [Global elements](#global-elements)).
- **Scripts** (Developer mode): the game itself. The plugin knows no rules; everything game-specific (money, capacity, buying, selling, loot…) is JavaScript you can read and change here. They run inside Obsidian, not on the phone, and get `hub` (notes, players, the DM's switches as `hub.values`, the log…).
  - *Libraries*: shared code, loaded with `require("name")`. The kit's `config` holds the rules' values (currencies, capacity, slots…). A stat on a sheet may be written as a base plus bonuses (`16+2`): the `stats.modifier` formula gets `x` (the total, 18), `base` (16) and `bonus` (2), e.g. `floor((min(min(base, 20) + bonus, 30) - 10) / 2)` for a base counting up to 20 and bonuses up to 30. With `stats.bonusField` (a sheet field holding one bonus per stat, `"0, 2, 0, 0, 0"`, e.g. written by an equipment mapping from the items' `+2 Force`), what the stat's field says is all base (`20+5` is 25) and the bonus comes from that field.
  - *Actions*: what parts call (`ctx.get("inventory")`, `ctx.call("buy", …)`). They know which player asks and refuse what isn't allowed. An action can also put buttons at the top of the DM view's Session tab: `Object.assign(exports, { run, dmButton: { label: "Players", icon: "users" } })` (`icon`: an Obsidian icon name), or a list of them, each with its own `args`: `dmButton: [{ label: "Next turn", icon: "skip-forward", args: { op: "turn" } }, …]`. The DM view shows each button as its icon, its label when the mouse is over it. A button runs the action as the DM with its `args` (none by default); an action opening a window (`hub.menu(id, vars)`, see [Menus opened by scripts in Obsidian](#menus-opened-by-scripts-in-obsidian)) does its work there.
  - *Block views (old)*: shown only if your settings still have some. Scripts that drew code blocks in notes; global elements do this now (see [Code blocks in notes](#code-blocks-in-notes)). A global element drawing the same language wins. The kit's own block views were replaced by its block elements.
  - Examples from the kit can be added again or reset.
- What the DM opens during a session (town, merchants, bank, stashes…) is set in the tabs' layouts: see [Shown only when the DM opens it](#shown-only-when-the-dm-opens-it).
- Command **Player Hub: Reload scripts** runs every script again after editing their files outside Obsidian.
