/** What places and boxes are (their icon), a place's picture, and the boxes kept right in a place. */
import type { GuestView, ItemListing, LocationNode, PlacesTree } from "@ferret/shared";
import { guessContainerType, guessPlaceType } from "@ferret/shared/utils";
import { readFileSync } from "node:fs";
import { sql } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { photo, setup } from "./helpers";

async function house() {
  const s = await setup();
  const ann = await s.user("ann");
  const send = (method: string, url: string, data?: object) => ann.as(`/api/v1${url}`, { method, ...(data ? { body: JSON.stringify(data) } : {}) });
  const add = async (url: string, data: object) => (await (await send("POST", url, data)).json()) as { id: string };
  const home = await add("/properties", { name: "Home" });
  const garage = await add("/locations", { propertyId: home.id, name: "Garage", type: "garage" });
  const shelf = await add("/locations", { propertyId: home.id, parentId: garage.id, name: "Shelf 1" });
  const tree = async () => ((await (await send("GET", "/locations/tree")).json()) as PlacesTree).properties[0]!.locations[0]! as LocationNode;
  const picture = async (locationId: string, name: string) => {
    const form = new FormData();
    form.set("file", new File([await photo()], name));
    form.set("locationId", locationId);
    return (await (await ann.as("/api/v1/attachments", { method: "POST", body: form })).json()) as { id: string };
  };
  return { ...s, ann, send, add, home, garage, shelf, tree, picture };
}

describe("what a place is", () => {
  it("has a type and an icon of its own, both taken off again", async () => {
    const { send, shelf, tree } = await house();
    expect(await tree()).toMatchObject({ type: "garage", boxCount: 0 });
    expect((await tree()).children[0]).not.toHaveProperty("type");
    expect((await send("PATCH", `/locations/${shelf.id}`, { type: "shelf", icon: "bike" })).status).toBe(200);
    expect((await tree()).children[0]).toMatchObject({ name: "Shelf 1", type: "shelf", icon: "bike" });
    await send("PATCH", `/locations/${shelf.id}`, { name: "Shelf A" }); // a rename leaves them
    expect((await tree()).children[0]).toMatchObject({ name: "Shelf A", type: "shelf", icon: "bike" });
    await send("PATCH", `/locations/${shelf.id}`, { type: null, icon: null });
    expect((await tree()).children[0]).not.toHaveProperty("icon");
    expect((await send("PATCH", `/locations/${shelf.id}`, { type: "spaceship" })).status).toBeGreaterThanOrEqual(400);
  });

  it("loses an icon from when it was free text, which would refuse every edit, and keeps one from the list", async () => {
    const { db, send, garage, shelf, tree } = await house();
    await send("PATCH", `/locations/${shelf.id}`, { icon: "hallway" });
    await db.run(sql`update location set icon = 'mdi:garage' where id = ${garage.id}`);
    await db.run(sql.raw(readFileSync(new URL("../migrations/0103_old_place_icons.sql", import.meta.url), "utf8")));
    expect(await tree()).not.toHaveProperty("icon");
    expect((await tree()).children[0]!.icon).toBe("hallway");
  });

  it("shows a photo of it only once chosen, one at a time, and its icon again without it", async () => {
    const { ann, user, send, garage, tree, picture } = await house();
    const [first, second] = [await picture(garage.id, "a.jpg"), await picture(garage.id, "b.jpg")];
    expect(await tree()).not.toHaveProperty("photoId");
    expect(await (await send("POST", `/attachments/${first.id}/main`)).json()).toMatchObject({ id: first.id, itemId: null, locationId: garage.id });
    expect((await tree()).photoId).toBe(first.id);
    await send("POST", `/attachments/${second.id}/main`);
    expect((await tree()).photoId).toBe(second.id);
    // Removed: back to the icon, not to the one before.
    await send("DELETE", `/attachments/${second.id}`);
    expect(await tree()).not.toHaveProperty("photoId");
    await send("POST", `/attachments/${first.id}/main`);
    expect((await send("DELETE", `/attachments/${first.id}/main`)).status).toBe(204);
    expect(await tree()).not.toHaveProperty("photoId");
    const files = (await (await send("GET", `/attachments?locationId=${garage.id}`)).json()) as { data: { id: string }[] };
    expect(files.data.map((f) => f.id)).toEqual([first.id]);
    // Another household's: not found.
    const bob = await user("bob");
    for (const method of ["POST", "DELETE"]) expect((await bob.as(`/api/v1/attachments/${first.id}/main`, { method })).status).toBe(404);
    // A thing's first photo is its picture again.
    const drill = await ann.addItem({ name: "Drill" });
    const [one, two] = [await ann.upload(drill.id, await photo(), "1.jpg"), await ann.upload(drill.id, await photo(), "2.jpg")];
    const shown = async () => ((await (await send("GET", `/items/${drill.id}`)).json()) as ItemListing).photoId;
    await send("POST", `/attachments/${two.id}/main`);
    expect(await shown()).toBe(two.id);
    await send("DELETE", `/attachments/${two.id}/main`);
    expect(await shown()).toBe(one.id);
  });

  it("is suggested from its name", () => {
    expect(["Garage shelf 2", "Hall closet", "Top Drawer", "Basement", "Kitchen", "Bookcase", "Back yard", "Workbench", "Workbench shelf"].map(guessPlaceType)).toEqual(["shelf", "closet", "drawer", "floor", null, "shelf", "outside", "workbench", "shelf"]);
    expect(["Blue bin", "Rolling toolbox", "Camping box", "Drill", "Chest freezer", "Suitcase", "Cabin"].map(guessContainerType)).toEqual(["bin", "toolbox", "box", null, "fridge", "suitcase", null]);
  });
});

describe("what a box is", () => {
  it("has a kind while it's a box, in its history, and only then", async () => {
    const { ann, send, garage } = await house();
    const bin = await ann.addItem({ name: "Blue bin", isContainer: true, containerType: "bin", locationId: garage.id });
    const get = async (id: string) => (await (await send("GET", `/items/${id}`)).json()) as ItemListing;
    expect(await get(bin.id)).toMatchObject({ containerType: "bin", containerIcon: null });
    await send("PATCH", `/items/${bin.id}`, { containerType: "basket", containerIcon: "bike" });
    const history = (await (await send("GET", `/items/${bin.id}/history`)).json()) as { data: { summary: string }[] };
    expect(history.data[0]!.summary).toContain("marked as a basket; icon chosen");
    await send("PATCH", `/items/${bin.id}`, { isContainer: false });
    expect(await get(bin.id)).toMatchObject({ isContainer: false, containerType: null, containerIcon: null });
    const drill = await ann.addItem({ name: "Drill", containerType: "bin" });
    expect((await get(drill.id)).containerType).toBeNull();
  });
});

describe("the boxes in a place", () => {
  it("counts and lists the ones right there: not on its shelves, in other boxes, wanted or gone", async () => {
    const { ann, send, garage, shelf, tree } = await house();
    const red = await ann.addItem({ name: "Red box", isContainer: true, locationId: garage.id });
    await ann.addItem({ name: "Small box", isContainer: true, containerItemId: red.id });
    await ann.addItem({ name: "Drill", locationId: garage.id });
    await ann.addItem({ name: "Wanted box", isContainer: true, locationId: garage.id, wanted: true });
    const sold = await ann.addItem({ name: "Sold box", isContainer: true, locationId: garage.id });
    await send("PATCH", `/items/${sold.id}`, { disposition: "sold" });
    await ann.addItem({ name: "Shelf box", isContainer: true, locationId: shelf.id });
    const t = await tree();
    expect([t.boxCount, t.children[0]!.boxCount]).toEqual([1, 1]);
    const list = async (q: string) => ((await (await send("GET", `/items?locationId=${garage.id}&boxes=true&topLevel=true${q}`)).json()) as { data: ItemListing[] }).data.map((i) => i.name).sort();
    expect(await list("&here=true")).toEqual(["Red box"]);
    expect(await list("")).toEqual(["Red box", "Shelf box"]);
  });

  it("tells guests what a place and a box are, never a place's picture or that something's hidden in one", async () => {
    const { ann, app, send, garage, shelf, add, picture } = await house();
    await send("PATCH", `/locations/${shelf.id}`, { type: "shelf", icon: "books" });
    const shot = await picture(shelf.id, "shelf.jpg");
    await send("POST", `/attachments/${shot.id}/main`);
    const box = await ann.addItem({ name: "Red box", isContainer: true, containerType: "case", locationId: shelf.id });
    await ann.addItem({ name: "Gift", containerItemId: box.id, hiddenFromGuests: true });
    const { token } = (await add("/guest-links", { name: "Garage", locationId: garage.id })) as unknown as { token: string };
    const seen = await (await app.request(`/api/v1/guest/${token}`)).text();
    const view = JSON.parse(seen) as GuestView;
    expect(view.places).toEqual([{ id: shelf.id, name: "Shelf 1", in: null, type: "shelf", icon: "books" }]);
    expect(view.things).toEqual([expect.objectContaining({ id: box.id, box: true, containerType: "case" })]);
    expect(seen).not.toContain(shot.id);
    expect(seen).not.toContain("Gift");
    expect(seen).not.toContain("contents");
    expect((await app.request(`/api/v1/guest/${token}/photos/${shot.id}`)).status).toBe(404);
  });
});
