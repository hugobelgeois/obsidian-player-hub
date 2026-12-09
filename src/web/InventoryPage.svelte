<script lang="ts">
  import { act, type ContainerView, type InventoryPayload, type ItemView, type Loc, type ShopView } from "./api";
  import ContainerCard from "./ContainerCard.svelte";
  import ItemSheet from "./ItemSheet.svelte";
  import MoneySheet from "./MoneySheet.svelte";
  import PlayerPicker from "./PlayerPicker.svelte";
  import { toast } from "./toast";
  import type { MoneyTarget, SheetAction } from "./types";
  import { saveTab, savedTab } from "./nav";
  import { draggable, type DragOptions } from "./dnd";
  import HtmlPage from "./HtmlPage.svelte";
  import type { ComponentProps } from "svelte";

  let { data, reload, onInteract }: { data: InventoryPayload; reload: () => void; onInteract?: ComponentProps<typeof HtmlPage>["onInteract"] } = $props();

  /** The parts shown, in the order the DM chose. */
  const parts = $derived((data.parts?.length ? data.parts : [{ id: "equipment", show: true }, { id: "bag", show: true }, { id: "places", show: true }, { id: "notes", show: true }]).filter((p) => p.show).map((p) => p.id));

  /** The bank, stashes and shops the DM opened: shown under the bag, one at a time. */
  type Place = { id: string; label: string; kind: "stored"; c: ContainerView } | { id: string; label: string; kind: "shop"; shop: ShopView };
  const places = $derived<Place[]>([
    ...(data.bank ? [{ id: "bank", label: "Bank", kind: "stored" as const, c: data.bank }] : []),
    ...data.stashes.map((c) => ({ id: "stash:" + c.loc.path, label: c.title, kind: "stored" as const, c })),
    ...data.shops.map((shop) => ({ id: "shop:" + shop.path, label: shop.name, kind: "shop" as const, shop })),
  ]);
  let chosen = $state(savedTab());
  const place = $derived(places.find((p) => p.id === chosen) ?? places[0] ?? null);
  function pick(id: string) {
    chosen = id;
    saveTab(id);
  }

  let sheet = $state<{ item: ItemView; actions: SheetAction[]; maxQty: number; subtitle?: string } | null>(null);
  let money = $state<{ title: string; available: string; targets: MoneyTarget[] } | null>(null);
  /** "Give…" asks which player, after the quantity or amount was chosen. */
  let give = $state<{ title: string; run: (path: string) => Promise<unknown> } | null>(null);

  async function run(action: unknown) {
    try {
      const r = await act(action);
      toast(r.message);
      reload();
    } catch (e) {
      toast((e as Error).message, true);
      throw e;
    }
  }

  const meLoc = $derived(data.me.loc);
  const pct = (r: number) => `${Math.round(r * 100)}%`;
  const slots = $derived(data.equipment);
  const slotName = (id: string) => slots?.find((s) => s.id === id)?.name ?? id;

  const move = (from: Loc, to: Loc, it: ItemView) => (qty: number) => run({ type: "move", from, to, index: it.index, key: it.key, qty });
  const pay = (from: Loc, to: Loc) => (amount: string) => run({ type: "money", from, to, amount });
  /** `from`: the slot the item leaves (a line can have one unit in each of several slots). */
  const equip = (it: ItemView, slot?: string, from?: string) =>
    run({ type: "equip", path: meLoc.path, index: it.index, key: it.key, equipped: true, slot, from }).catch(() => {});
  const unequip = (it: ItemView, from?: string) => run({ type: "equip", path: meLoc.path, index: it.index, key: it.key, equipped: false, from }).catch(() => {});
  const slotNames = (ids: string[]) => ids.map(slotName).join(", ");

  // ---------- taps ----------

  /** `inSlot`: the slot it was tapped in. */
  function selectMine(it: ItemView, inSlot?: string) {
    const actions: SheetAction[] = [];
    if (it.equipped) {
      if (inSlot && it.inSlots.length > 1) actions.push({ label: `Unequip (${slotName(inSlot)})`, run: () => unequip(it, inSlot) });
      actions.push({ label: it.inSlots.length ? `Unequip (${slotNames(it.inSlots)})` : "Unequip", run: () => unequip(it) });
    }
    if (!it.equipped && !slots) actions.push({ label: "Equip", run: () => equip(it) });
    else if (slots) for (const s of it.slots.filter((x) => !it.inSlots.includes(x))) actions.push({ label: `Equip: ${slotName(s)}`, run: () => equip(it, s, inSlot) });
    if (data.others.length)
      actions.push({
        label: "Give…",
        withQty: true,
        run: async (qty) => {
          give = { title: `Give ${qty > 1 ? `${qty} × ` : ""}${it.name} to…`, run: (path) => move(meLoc, { kind: "inventory", path }, it)(qty) };
        },
      });
    if (data.bank) actions.push({ label: "Put in bank", withQty: true, run: move(meLoc, data.bank.loc, it) });
    for (const s of data.stashes) actions.push({ label: `Put in ${s.title}`, withQty: true, run: move(meLoc, s.loc, it) });
    for (const shop of data.shops) {
      const p = shop.sell[it.index];
      if (p) actions.push({ label: `Sell to ${shop.name} (${p} each)`, cta: true, withQty: true, run: (qty) => run({ type: "sell", merchant: shop.path, index: it.index, key: it.key, qty }) });
    }
    sheet = { item: it, actions, maxQty: it.qty, subtitle: it.inSlots.length ? `Equipped: ${slotNames(it.inSlots)}` : undefined };
  }

  function selectStored(c: ContainerView, it: ItemView) {
    sheet = { item: it, maxQty: it.qty, actions: [{ label: "Take", cta: true, withQty: true, run: move(c.loc, meLoc, it) }] };
  }

  function selectStock(shop: ShopView, it: ShopView["stock"][number]) {
    const affordable = it.priceValue ? Math.floor(data.me.purseValue / it.priceValue) : it.qty;
    const max = Math.max(0, Math.min(it.qty, affordable));
    const actions: SheetAction[] =
      it.price && max > 0
        ? [{ label: `Buy (${it.price} each)`, cta: true, withQty: true, run: (qty) => run({ type: "buy", merchant: shop.path, index: it.index, key: it.key, qty }) }]
        : [];
    sheet = {
      item: it,
      maxQty: Math.max(1, max),
      subtitle: !it.price ? "Not for sale" : max === 0 ? (it.qty === 0 ? "Out of stock" : "You can't afford it") : `${it.price} each`,
      actions,
    };
  }

  // ---------- drag and drop ----------

  /** `slot`: the slot it is dragged out of. */
  type Src = { from: "bag" | "slot" | "place"; item: ItemView; slot?: string };

  function canDrop(src: Src, target: string): boolean {
    if (target.startsWith("slot:")) {
      const id = target.slice(5);
      return src.from !== "place" && src.item.slots.includes(id) && !src.item.inSlots.includes(id);
    }
    if (target === "bag") return src.from !== "bag";
    if (target.startsWith("place:") && src.from !== "place" && place && target === "place:" + place.id)
      return place.kind === "stored" || !!place.shop.sell[src.item.index];
    return false;
  }

  /** One unit goes at once; for a stack, the sheet asks how many. */
  function withQty(it: ItemView, label: string, go: (qty: number) => Promise<unknown>, subtitle?: string) {
    if (it.qty > 1) sheet = { item: it, maxQty: it.qty, subtitle, actions: [{ label, cta: true, withQty: true, run: go }] };
    else void go(1).catch(() => {});
  }

  function onDrop(src: Src, target: string) {
    const it = src.item;
    if (target.startsWith("slot:")) return void equip(it, target.slice(5), src.slot);
    if (target === "bag") {
      if (src.from === "slot") return void unequip(it, src.slot);
      if (place?.kind === "stored") return withQty(it, "Take", move(place.c.loc, meLoc, it));
      if (place?.kind === "shop") return selectStock(place.shop, it as ShopView["stock"][number]);
      return;
    }
    if (!place) return;
    if (place.kind === "stored") return withQty(it, `Put in ${place.label}`, move(meLoc, place.c.loc, it));
    const shop = place.shop;
    const p = shop.sell[it.index];
    withQty(it, `Sell (${p} each)`, (qty) => run({ type: "sell", merchant: shop.path, index: it.index, key: it.key, qty }), `${shop.name} pays ${p} each`);
  }

  const dragFrom =
    (from: Src["from"], slot?: string) =>
    (it: ItemView): DragOptions<unknown> =>
      ({ source: () => ({ from, item: it, slot }), label: () => it.name, canDrop, onDrop }) as DragOptions<unknown>;

  // ---------- coins ----------

  function myCoins() {
    const targets: MoneyTarget[] = data.others.length
      ? [
          {
            label: "Give…",
            run: async (amount) => {
              give = { title: `Give ${amount} to…`, run: (path) => pay(meLoc, { kind: "inventory", path })(amount) };
            },
          },
        ]
      : [];
    if (data.bank) targets.push({ label: "Deposit in bank", run: pay(meLoc, data.bank.loc) });
    for (const s of data.stashes) targets.push({ label: `Put in ${s.title}`, run: pay(meLoc, s.loc) });
    if (!targets.length) {
      toast("Nobody to give coins to right now.");
      return;
    }
    money = { title: "Coins", available: data.me.purse, targets };
  }

  function storedCoins(c: ContainerView) {
    const fee = c.loc.kind === "bank" && data.bankFee > 0 ? `Withdrawal fee: ${pct(data.bankFee)}.` : undefined;
    money = { title: c.loc.kind === "bank" ? "Withdraw" : `Take from ${c.title}`, available: c.purse, targets: [{ label: c.loc.kind === "bank" ? "Withdraw" : "Take", note: fee, run: pay(c.loc, meLoc) }] };
  }

  async function haggle(shop: ShopView) {
    try {
      const r = await act({ type: "haggle", merchant: shop.path });
      toast(r.message);
      reload();
    } catch (e) {
      toast((e as Error).message, true);
    }
  }
</script>

{#each parts as part (part)}
  <div class="ph-part ph-part-{part}">
    {#if part === "equipment"}
{#if slots}
  <div class="ph-card">
    <div class="ph-section-title">Equipment</div>
    <div class="ph-slots">
      {#each slots as s (s.id)}
        {@const it = s.item !== null ? data.me.items[s.item] : null}
        <div class="ph-slot" class:filled={!!it} class:shared={s.shared} data-drop={"slot:" + s.id}>
          <div class="ph-slot-name">{s.name}</div>
          {#if it}
            <button class="ph-slot-item" use:draggable={dragFrom("slot", s.id)(it)} onclick={() => selectMine(it, s.id)}>
              <span class="ph-slot-label">{#if it.icon}<span class="ph-type-icon">{@html it.icon}</span>{/if}{it.name}</span>
              {#if it.summary}<span class="ph-summary">{it.summary}</span>{/if}
            </button>
          {:else}
            <div class="ph-slot-empty">Empty</div>
          {/if}
        </div>
      {/each}
    </div>
  </div>
{/if}

    {:else if part === "bag"}
<ContainerCard
  c={data.me}
  unit={data.unit}
  tabs={data.categoryTabs ?? []}
  title="Bag"
  drop="bag"
  drag={dragFrom("bag")}
  hide={slots ? (it) => it.inSlots.length > 0 : undefined}
  onSelect={selectMine}
  onCoins={data.money ? myCoins : undefined}
  coinsLabel="Coins…"
/>

    {:else if part === "places"}
{#if place}
  {#if places.length > 1}
    <div class="ph-tabs">
      {#each places as p (p.id)}
        <button class:on={place.id === p.id} onclick={() => pick(p.id)}>{p.label}</button>
      {/each}
    </div>
  {/if}
  {#if place.kind === "stored"}
    {@const c = place.c}
    <ContainerCard
      {c}
      unit={data.unit}
  tabs={data.categoryTabs ?? []}
      title={place.label}
      drop={"place:" + place.id}
      drag={dragFrom("place")}
      onSelect={(it) => selectStored(c, it)}
      onCoins={data.money ? () => storedCoins(c) : undefined}
      coinsLabel={c.loc.kind === "bank" ? "Withdraw…" : "Take coins…"}
    />
  {:else}
    {@const shop = place.shop}
    <div class="ph-card">
      <div class="ph-section-title">{shop.name}</div>
      <div class="ph-row" class:ph-hidden={!data.money}>
        <div>
          <div class="ph-muted">Your purse</div>
          <div style="font-weight:600">{data.me.purse}</div>
        </div>
        <span class="ph-spacer"></span>
        {#if shop.purse !== null}
          <div style="text-align:right">
            <div class="ph-muted">Merchant's purse</div>
            <div>{shop.purse}</div>
          </div>
        {/if}
      </div>
      {#if shop.haggle.allowed}
        <div class="ph-row" style="margin-top:10px">
          {#if shop.haggle.result === null}
            <button class="ph-btn" onclick={() => haggle(shop)}>Haggle (DC {shop.haggle.dc})</button>
          {:else}
            <span class="ph-muted">Haggle: {shop.haggle.result ? "success, better sell prices" : "failed"}</span>
          {/if}
        </div>
      {/if}
    </div>
    <ContainerCard
      c={{ loc: { kind: "stash", path: shop.path }, title: shop.name, purse: "", purseValue: 0, used: 0, usedAll: 0, max: null, items: shop.stock }}
      unit={data.unit}
  tabs={data.categoryTabs ?? []}
      drop={"place:" + place.id}
      drag={dragFrom("place")}
      onSelect={(it) => selectStock(shop, it as ShopView["stock"][number])}
      price={(it) => (it as ShopView["stock"][number]).price}
    />
  {/if}
  <p class="ph-muted ph-hint">Hold an item to drag it between your bag, your equipment and {place.label}.</p>
{:else if slots}
  <p class="ph-muted ph-hint">Hold an item to drag it onto an equipment slot.</p>
{/if}

    {:else if part === "notes" && data.extra}
      <HtmlPage html={data.extra.html} css={data.extra.css} {onInteract} />
    {/if}
  </div>
{/each}

{#if sheet}
  <ItemSheet item={sheet.item} actions={sheet.actions} maxQty={sheet.maxQty} subtitle={sheet.subtitle} onClose={() => (sheet = null)} />
{/if}
{#if money}
  <MoneySheet title={money.title} available={money.available} currencies={data.currencies} targets={money.targets} onClose={() => (money = null)} />
{/if}
{#if give}
  <PlayerPicker title={give.title} players={data.others} onPick={give.run} onClose={() => (give = null)} />
{/if}
