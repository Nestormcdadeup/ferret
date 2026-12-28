/** Boxes (items that hold items) and QR labels. */
import type { ItemListing, ItemSearch, Label, PlacesTree } from "@ferret/shared";
import { describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { item } from "../src/db/schema";
import { MAX_BOX_DEPTH } from "../src/lib/inventory";
import { setup } from "./helpers";

type User = Awaited<ReturnType<Awaited<ReturnType<typeof setup>>["user"]>>;
const json = async <T>(res: Response | Promise<Response>) => (await (await res).json()) as T;
const send = (u: User, method: string, url: string, data?: object) =>
  u.as(url, { method, ...(data ? { body: JSON.stringify(data) } : {}) });

async function garage(u: User) {
  const home = await json<{ id: string }>(send(u, "POST", "/api/v1/properties", { name: "Home" }));
  const shelf = await json<{ id: string }>(send(u, "POST", "/api/v1/locations", { propertyId: home.id, name: "Garage shelf" }));
  const attic = await json<{ id: string }>(send(u, "POST", "/api/v1/locations", { propertyId: home.id, name: "Attic" }));
  return { shelf: shelf.id, attic: attic.id };
}

describe("boxes", () => {
  it("list what's inside in the order it was put in", async () => {
    const { user } = await setup();
    const [ann, bob] = [await user("ann"), await user("bob")];
    const { shelf } = await garage(ann);
    const box = await ann.addItem({ name: "Toolbox", isContainer: true, locationId: shelf });
    const ids: Record<string, string> = {};
    for (const name of ["Drawer 1", "Drawer 2", "Top"]) ids[name] = (await ann.addItem({ name, isContainer: true, containerItemId: box.id })).id;
    const other = await ann.addItem({ name: "Ladder", locationId: shelf });
    const names = async (q = "") => (await json<{ data: ItemListing[] }>(ann.as(`/api/v1/items?containerItemId=${box.id}${q}`))).data.map((i) => i.name);
    const arrange = (u: User, itemIds: string[], id = box.id) => send(u, "PUT", `/api/v1/items/${id}/contents-order`, { itemIds });

    // What isn't inside is passed over, and so is saying one twice.
    expect(await json(arrange(ann, [ids["Top"]!, other.id, ids["Drawer 1"]!, ids["Top"]!, ids["Drawer 2"]!]))).toEqual({ itemIds: [ids["Top"], ids["Drawer 1"], ids["Drawer 2"]] });
    expect(await names()).toEqual(["Top", "Drawer 1", "Drawer 2"]);
    await send(ann, "PATCH", `/api/v1/items/${ids["Drawer 2"]}`, { notes: "Sticks" }); // editing one doesn't move it
    expect(await names()).toEqual(["Top", "Drawer 1", "Drawer 2"]);
    expect(await names("&sort=name&dir=desc")).toEqual(["Top", "Drawer 2", "Drawer 1"]); // an order asked for wins
    expect((await names("&limit=1&offset=1"))).toEqual(["Drawer 1"]);

    // One put in since comes after; one taken out leaves the others as they were.
    await ann.addItem({ name: "Tray", containerItemId: box.id });
    await send(ann, "PATCH", `/api/v1/items/${ids["Drawer 1"]}`, { containerItemId: null });
    expect(await names()).toEqual(["Top", "Drawer 2", "Tray"]);

    expect((await arrange(ann, [ids["Top"]!], other.id)).status).toBe(404); // not a box
    expect((await arrange(bob, [ids["Top"]!])).status).toBe(404);
    expect(await json(arrange(ann, []))).toEqual({ itemIds: [] });
    expect((await json<ItemListing>(ann.as(`/api/v1/items/${box.id}`))).contentsOrder).toBeNull();
  });

  it("hold items, which go wherever the box goes", async () => {
    const { user } = await setup();
    const ann = await user("ann");
    const { shelf, attic } = await garage(ann);
    const box = await ann.addItem({ name: "Box 12", isContainer: true, locationId: shelf });
    const lights = await ann.addItem({ name: "Christmas lights", containerItemId: box.id });
    const inner = await ann.addItem({ name: "Ornament tin", isContainer: true, containerItemId: box.id });
    const bauble = await ann.addItem({ name: "Glass bauble", containerItemId: inner.id });
    // Its page says every box around it, outermost first.
    const boxesOf = async (id: string) => (await json<ItemListing>(ann.as(`/api/v1/items/${id}`))).boxes!.map((b) => b.name);
    expect([await boxesOf(bauble.id), await boxesOf(inner.id), await boxesOf(box.id)]).toEqual([["Box 12", "Ornament tin"], ["Box 12"], []]);

    // Inside a box = in the box's place (so "what's on the garage shelf" finds it).
    const got = await json<ItemListing>(ann.as(`/api/v1/items/${lights.id}`));
    expect(got).toMatchObject({ locationId: shelf, container: { id: box.id, name: "Box 12" }, place: "Home › Garage shelf" });
    expect((await json<ItemListing>(ann.as(`/api/v1/items/${box.id}`))).contents).toBe(2);

    // A room shows its boxes, not every box's contents; a box lists what's directly in it.
    const top = await json<ItemSearch>(ann.as(`/api/v1/items?locationId=${shelf}&topLevel=true`));
    expect(top.data.map((i) => i.name)).toEqual(["Box 12"]);
    const inBox = await json<ItemSearch>(ann.as(`/api/v1/items?containerItemId=${box.id}`));
    expect(inBox.data.map((i) => i.name).sort()).toEqual(["Christmas lights", "Ornament tin"]);

    // Moving the box moves everything in it, boxes in boxes too.
    await send(ann, "PATCH", `/api/v1/items/${box.id}`, { locationId: attic });
    expect((await json<ItemListing>(ann.as(`/api/v1/items/${bauble.id}`))).locationId).toBe(attic);

    // Search: the item says which box; the box knows what's in it.
    expect((await ann.search("christmas lights")).data.map((i) => i.name)).toContain("Christmas lights");
    expect((await ann.search("box 12")).data.map((i) => i.name)).toEqual(expect.arrayContaining(["Box 12", "Christmas lights"]));

    // An ordinary edit keeps it in the box; a different place takes it out.
    await send(ann, "PATCH", `/api/v1/items/${lights.id}`, { name: "Christmas lights (warm)", locationId: attic });
    expect((await json<ItemListing>(ann.as(`/api/v1/items/${lights.id}`))).containerItemId).toBe(box.id);
    await send(ann, "PATCH", `/api/v1/items/${lights.id}`, { locationId: shelf });
    expect((await json<ItemListing>(ann.as(`/api/v1/items/${lights.id}`))).containerItemId).toBeNull();
  });

  it("refuse loops and non-boxes, and leave their contents behind when removed", async () => {
    const { user } = await setup();
    const ann = await user("ann");
    const { shelf } = await garage(ann);
    const outer = await ann.addItem({ name: "Outer", isContainer: true, locationId: shelf });
    const inner = await ann.addItem({ name: "Inner", isContainer: true, containerItemId: outer.id });
    const drill = await ann.addItem({ name: "Drill" });

    expect((await send(ann, "PATCH", `/api/v1/items/${outer.id}`, { containerItemId: inner.id })).status).toBe(422);
    expect((await send(ann, "PATCH", `/api/v1/items/${outer.id}`, { containerItemId: outer.id })).status).toBe(422);
    expect((await send(ann, "POST", "/api/v1/items", { name: "x", containerItemId: drill.id })).status).toBe(422);
    expect((await send(ann, "PATCH", `/api/v1/items/${outer.id}`, { isContainer: false })).status).toBe(409);

    expect((await send(ann, "DELETE", `/api/v1/items/${outer.id}`)).status).toBe(204);
    const left = await json<ItemListing>(ann.as(`/api/v1/items/${inner.id}`));
    expect(left).toMatchObject({ containerItemId: null, locationId: shelf });

    const bob = await user("bob");
    expect((await send(bob, "POST", "/api/v1/items", { name: "x", containerItemId: inner.id })).status).toBe(404);
  });
});

describe("boxes in boxes, deep", () => {
  it("stop at the depth limit and never let a box end up inside itself, however deep", async () => {
    const { db, user } = await setup();
    const ann = await user("ann");
    const { shelf, attic } = await garage(ann);
    // 20 levels: the most there can be.
    const boxes = [await ann.addItem({ name: "Box 1", isContainer: true, locationId: shelf })];
    for (let n = 2; n <= MAX_BOX_DEPTH; n++) {
      boxes.push(await ann.addItem({ name: `Box ${n}`, isContainer: true, containerItemId: boxes.at(-1)!.id }));
    }
    const deepest = boxes.at(-1)!;
    const tooDeep = await send(ann, "POST", "/api/v1/items", { name: "Box 21", isContainer: true, containerItemId: deepest.id });
    expect(tooDeep.status).toBe(422);
    expect((await send(ann, "PATCH", `/api/v1/items/${boxes[0]!.id}`, { containerItemId: deepest.id })).status).toBe(422);
    // A two-level box can't go where it would make 21 levels either.
    const pair = await ann.addItem({ name: "Pair", isContainer: true, locationId: shelf });
    await ann.addItem({ name: "Pair inner", isContainer: true, containerItemId: pair.id });
    expect((await send(ann, "PATCH", `/api/v1/items/${pair.id}`, { containerItemId: boxes.at(-2)!.id })).status).toBe(422);
    expect((await send(ann, "PATCH", `/api/v1/items/${pair.id}`, { containerItemId: boxes.at(-3)!.id })).status).toBe(200);

    // Deeper than the limit (made before it existed): the box at the top still can't go inside the bottom one, and
    // moving it takes every level along.
    let parent = deepest.id;
    const extra: string[] = [];
    for (let n = 21; n <= 30; n++) {
      const box = await ann.addItem({ name: `Old box ${n}`, isContainer: true, locationId: shelf });
      await db.update(item).set({ containerItemId: parent }).where(eq(item.id, box.id));
      extra.push((parent = box.id));
    }
    expect((await send(ann, "PATCH", `/api/v1/items/${boxes[0]!.id}`, { containerItemId: parent })).status).toBe(422);
    expect((await send(ann, "PATCH", `/api/v1/items/${boxes[0]!.id}`, { locationId: attic })).status).toBe(200);
    expect(await json<ItemListing>(ann.as(`/api/v1/items/${parent}`))).toMatchObject({ locationId: attic });

    // A cycle somehow already there: checks still finish.
    await db.update(item).set({ containerItemId: extra.at(-1)! }).where(eq(item.id, boxes[0]!.id));
    const loose = await ann.addItem({ name: "Loose box", isContainer: true, locationId: shelf });
    expect((await send(ann, "PATCH", `/api/v1/items/${loose.id}`, { containerItemId: boxes[5]!.id })).status).toBe(422);
  }, 30_000); // some 40 boxes, one after another: slow on a busy machine
});

describe("places in order", () => {
  it("lists rooms and shelves by name, numbers counted, or in the order they were put in", async () => {
    const { user } = await setup();
    const [ann, bob] = [await user("ann"), await user("bob")];
    const home = await json<{ id: string }>(send(ann, "POST", "/api/v1/properties", { name: "Home" }));
    const add = async (name: string, parentId?: string) => (await json<{ id: string }>(send(ann, "POST", "/api/v1/locations", { propertyId: home.id, name, parentId }))).id;
    const garage = await add("Garage");
    const attic = await add("Attic");
    const [ten, two, top] = [await add("Shelf 10", garage), await add("Shelf 2", garage), await add("Top", garage)];
    const tree = async () => (await json<PlacesTree>(ann.as("/api/v1/locations/tree"))).properties[0]!;
    const shelves = async () => (await tree()).locations.find((l) => l.id === garage)!;
    expect((await shelves()).children.map((l) => l.name)).toEqual(["Shelf 2", "Shelf 10", "Top"]);
    expect(await shelves()).not.toHaveProperty("placesArranged");

    // A shelf isn't a room of the house's: passed over there.
    expect(await json(send(ann, "PUT", `/api/v1/properties/${home.id}/places-order`, { locationIds: [garage, two, attic] }))).toEqual({ locationIds: [garage, attic] });
    expect(await json(send(ann, "PUT", `/api/v1/locations/${garage}/places-order`, { locationIds: [top, two, ten] }))).toEqual({ locationIds: [top, two, ten] });
    expect((await tree()).locations.map((l) => l.name)).toEqual(["Garage", "Attic"]);
    expect(await shelves()).toMatchObject({ placesArranged: true, children: [{ name: "Top" }, { name: "Shelf 2" }, { name: "Shelf 10" }] });
    await add("Bench", garage); // a new one comes after
    expect((await shelves()).children.map((l) => l.name)).toEqual(["Top", "Shelf 2", "Shelf 10", "Bench"]);

    expect((await send(bob, "PUT", `/api/v1/locations/${garage}/places-order`, { locationIds: [two] })).status).toBe(404);
    expect((await send(bob, "PUT", `/api/v1/properties/${home.id}/places-order`, { locationIds: [garage] })).status).toBe(404);
    await send(ann, "PUT", `/api/v1/locations/${garage}/places-order`, { locationIds: [] });
    expect((await shelves()).children.map((l) => l.name)).toEqual(["Bench", "Shelf 2", "Shelf 10", "Top"]);
  });

  it("lists what's on a shelf in the order it was put in", async () => {
    const { user } = await setup();
    const [ann, bob] = [await user("ann"), await user("bob")];
    const home = await json<{ id: string }>(send(ann, "POST", "/api/v1/properties", { name: "Home" }));
    const rack = await json<{ id: string }>(send(ann, "POST", "/api/v1/locations", { propertyId: home.id, name: "Rack" }));
    const shelf = await json<{ id: string }>(send(ann, "POST", "/api/v1/locations", { propertyId: home.id, name: "Shelf 2", parentId: rack.id }));
    const add = async (name: string, more: object) => (await ann.addItem({ name, ...more })).id;
    const [one, two, three] = [await add("Box 1", { isContainer: true, locationId: shelf.id }), await add("Box 2", { isContainer: true, locationId: shelf.id }), await add("Box 3", { isContainer: true, locationId: shelf.id })];
    const inBox = await add("Bits", { containerItemId: two });
    const names = async (q: string) => (await json<{ data: ItemListing[] }>(ann.as(`/api/v1/items?topLevel=true&locationId=${q}`))).data.map((i) => i.name);

    // Only what's right there: not what's in its boxes.
    expect(await json(send(ann, "PUT", `/api/v1/locations/${shelf.id}/contents-order`, { itemIds: [two, inBox, one, three] }))).toEqual({ itemIds: [two, one, three] });
    expect(await names(shelf.id)).toEqual(["Box 2", "Box 1", "Box 3"]);
    expect(await names(`${shelf.id}&sort=name&dir=asc`)).toEqual(["Box 1", "Box 2", "Box 3"]);
    await add("Tarp", { locationId: shelf.id });
    expect(await names(shelf.id)).toEqual(["Box 2", "Box 1", "Box 3", "Tarp"]);
    expect((await names(rack.id)).toSorted()).toEqual(["Box 1", "Box 2", "Box 3", "Tarp"]); // the whole rack: an order of its own
    expect((await send(bob, "PUT", `/api/v1/locations/${shelf.id}/contents-order`, { itemIds: [one] })).status).toBe(404);
  });
});

describe("labels", () => {
  it("are printed blank, stuck on a box, scanned, and found by search", async () => {
    const { app, user } = await setup();
    const ann = await user("ann");
    const { shelf } = await garage(ann);
    const { codes } = await json<{ codes: string[] }>(send(ann, "POST", "/api/v1/labels/blank", { count: 3 }));
    expect(codes).toHaveLength(3);
    expect(codes[0]).toMatch(/^[0-9A-HJKMNP-TV-Z]{6}$/);
    expect((await json<{ data: Label[] }>(ann.as("/api/v1/labels?blank=true"))).data).toHaveLength(3);

    // Scanning a blank label: nothing on it yet.
    expect(await json<Label>(ann.as(`/api/v1/labels/${codes[0]}`))).toMatchObject({ code: codes[0], item: null, location: null });

    const box = await ann.addItem({ name: "Kitchen box 3", isContainer: true });
    const stuck = await json<Label>(send(ann, "PUT", `/api/v1/labels/${codes[0]}`, { itemId: box.id }));
    expect(stuck.item).toMatchObject({ id: box.id, isContainer: true });
    expect((await send(ann, "PUT", `/api/v1/labels/${codes[0]}`, { itemId: box.id })).status).toBe(409);
    expect((await send(ann, "PUT", `/api/v1/labels/${codes[1]}`, { itemId: box.id })).status).toBe(409); // has one already

    // Lower case and look-alikes (O for 0, I/L for 1) still find it; the box's listing carries its code.
    expect((await json<Label>(ann.as(`/api/v1/labels/${codes[0]!.toLowerCase()}`))).item?.name).toBe("Kitchen box 3");
    expect((await json<ItemListing>(ann.as(`/api/v1/items/${box.id}`))).labelCode).toBe(codes[0]);
    expect((await ann.search(codes[0]!)).data.map((i) => i.name)).toEqual(["Kitchen box 3"]);

    // A shelf gets its own label (asking again returns the same one).
    const shelfLabel = await json<Label>(send(ann, "POST", "/api/v1/labels/for", { locationId: shelf }));
    expect(shelfLabel.location).toMatchObject({ id: shelf, path: "Home › Garage shelf" });
    expect((await json<Label>(send(ann, "POST", "/api/v1/labels/for", { locationId: shelf }))).code).toBe(shelfLabel.code);

    // The QR code's address opens the app on the label.
    const link = await app.request(`/l/${codes[0]}`);
    expect(link.status).toBe(302);
    expect(link.headers.get("Location")).toBe(`/#/l/${codes[0]}`);

    // Someone else's label doesn't exist for you.
    const bob = await user("bob");
    expect((await bob.as(`/api/v1/labels/${codes[0]}`)).status).toBe(404);
    expect((await send(bob, "PUT", `/api/v1/labels/${codes[1]}`, { itemId: box.id })).status).toBe(404);

    // Taking it off makes it blank again.
    expect((await send(ann, "DELETE", `/api/v1/labels/${codes[0]}`)).status).toBe(204);
    expect((await json<Label>(ann.as(`/api/v1/labels/${codes[0]}`))).item).toBeNull();
  });
});

describe("labels you already have", () => {
  it("an asset tag or sticker from elsewhere opens its item; codes in use are refused with what has them", async () => {
    const { user } = await setup();
    const ann = await user("ann");
    const tent = await ann.addItem({ name: "Tent", isContainer: true });
    const stove = await ann.addItem({ name: "Camp stove" });

    const put = (code: string, itemId: string) => send(ann, "POST", "/api/v1/labels/attach", { code, itemId });
    const first = await json<{ ownLabel: { id: string; code: string } }>(put("ASSET-00042", tent.id));
    expect(first.ownLabel.code).toBe("ASSET-00042");
    expect((await put("ASSET-00042", tent.id)).status).toBe(200); // again on the same thing: fine

    // On something else: refused, saying what has it.
    const taken = await put("ASSET-00042", stove.id);
    expect(taken.status).toBe(409);
    expect(await taken.json()).toMatchObject({ error: { message: "That label is already on Tent", details: { itemId: tent.id, name: "Tent" } } });

    // Scanning it opens the tent — also when scanning to add (it's a label, not a product).
    expect(await json(send(ann, "POST", "/api/v1/scan", { code: "ASSET-00042" }))).toMatchObject({ action: "open", item: { id: tent.id } });
    expect(await json(send(ann, "POST", "/api/v1/scan", { code: "ASSET-00042", mode: "add" }))).toMatchObject({ action: "open", item: { id: tent.id } });
    // On its page, and searchable.
    expect((await json<ItemListing>(ann.as(`/api/v1/items/${tent.id}`))).ownLabels).toEqual([first.ownLabel]);
    expect((await ann.search("ASSET-00042")).data.map((i) => i.name)).toEqual(["Tent"]);

    // Another household can use the same roll of stickers.
    const bob = await user("bob");
    const bobs = await bob.addItem({ name: "Bob's tent" });
    expect((await send(bob, "POST", "/api/v1/labels/attach", { code: "ASSET-00042", itemId: bobs.id })).status).toBe(200);
    expect((await send(bob, "DELETE", `/api/v1/labels/own/${first.ownLabel.id}`)).status).toBe(404);

    // Another item's product barcode can't be a sticker; a blank Ferret label goes through as one.
    await ann.addItem({ name: "Lantern", barcode: "036000291452" });
    expect((await put("036000291452", stove.id)).status).toBe(409);
    const { codes } = await json<{ codes: string[] }>(send(ann, "POST", "/api/v1/labels/blank", { count: 1 }));
    expect(await json(put(`https://ferret.example/l/${codes[0]}`, stove.id))).toMatchObject({ label: { code: codes[0], item: { id: stove.id } } });
    // Rooms take Ferret's own labels only.
    const { shelf } = await garage(ann);
    expect((await send(ann, "POST", "/api/v1/labels/attach", { code: "ASSET-00043", locationId: shelf })).status).toBe(422);

    // Taken off: the code opens nothing, and is free for something else.
    expect((await send(ann, "DELETE", `/api/v1/labels/own/${first.ownLabel.id}`)).status).toBe(204);
    expect(await json(send(ann, "POST", "/api/v1/scan", { code: "ASSET-00042" }))).toEqual({ action: "unknown", code: "ASSET-00042" });
    expect((await put("ASSET-00042", stove.id)).status).toBe(200);
  });

  it("an item's label keeps its code: asking again never makes a new one", async () => {
    const { user } = await setup();
    const ann = await user("ann");
    const box = await ann.addItem({ name: "Box", isContainer: true });
    const a = await json<Label>(send(ann, "POST", "/api/v1/labels/for", { itemId: box.id }));
    await send(ann, "PATCH", `/api/v1/items/${box.id}`, { name: "Box of cables" });
    expect((await json<Label>(send(ann, "POST", "/api/v1/labels/for", { itemId: box.id }))).code).toBe(a.code);
  });

  it("with an API key, a scanned label opens only in the key's household", async () => {
    const { app, user } = await setup();
    const ann = await user("ann");
    const cabin = ((await (await ann.as("/api/auth/organization/create", { method: "POST", body: JSON.stringify({ name: "Cabin", slug: "ann-cabin" }) })).json()) as { id: string }).id;
    const inCabin = (url: string, init: RequestInit = {}) => ann.as(url, { ...init, headers: { "X-Household-Id": cabin } });
    const { codes } = (await (await inCabin("/api/v1/labels/blank", { method: "POST", body: JSON.stringify({ count: 1 }) })).json()) as { codes: string[] };
    expect((await ann.as(`/api/v1/labels/${codes[0]}`)).status).toBe(200); // signed in: any of your households
    const atHome = (url: string, init: RequestInit = {}) => ann.as(url, { ...init, headers: { "X-Household-Id": ann.householdId } });
    const { key } = (await (await atHome("/api/v1/api-keys", { method: "POST", body: JSON.stringify({ name: "home only" }) })).json()) as { key: string };
    const byKey = (code: string) => app.request(`/api/v1/labels/${code}`, { headers: { Authorization: `Bearer ${key}` } });
    expect((await byKey(codes[0]!)).status).toBe(404);
    const { codes: home } = (await (await atHome("/api/v1/labels/blank", { method: "POST", body: JSON.stringify({ count: 1 }) })).json()) as { codes: string[] };
    expect((await byKey(home[0]!)).status).toBe(200);
  });
});
