/** Guest links: a printed code that shows what's in a place, a box or everywhere — name, photo and place, nothing else. */
import type { GuestAccess, GuestLinkSummary, GuestView } from "@ferret/shared";
import { eq, like } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { redactTokens } from "../src/app";
import { attachment, collection, member, rateLimit } from "../src/db/schema";
import { photo, setup } from "./helpers";

type Setup = Awaited<ReturnType<typeof setup>>;
type User = Awaited<ReturnType<Setup["user"]>>;
const json = async <T>(res: Response | Promise<Response>) => (await (await res).json()) as T;
const send = (u: User, method: string, url: string, data?: object) => u.as(url, { method, ...(data ? { body: JSON.stringify(data) } : {}) });
const make = (u: User, data: object) => json<GuestLinkSummary>(send(u, "POST", "/api/v1/guest-links", data));

async function garage() {
  const s = await setup();
  const ann = await s.user("ann");
  const add = (url: string, data: object) => json<{ id: string }>(send(ann, "POST", url, data));
  const home = await add("/api/v1/properties", { name: "Home" });
  const place = (name: string, parentId?: string) => add("/api/v1/locations", { propertyId: home.id, name, parentId });
  const garage = await place("Garage");
  const cabinet = await place("Cabinet", garage.id);
  const drawer = await place("Drawer 2", cabinet.id);
  const den = await place("Den");
  const open = (token: string, rest = "") => s.app.request(`/api/v1/guest/${token}${rest}`);
  const see = (token: string) => json<GuestView>(open(token));
  const access = (kind: "items" | "locations", id: string) => json<GuestAccess>(ann.as(`/api/v1/${kind}/${id}/guest-access`));
  return { ...s, ann, home: home.id, garage: garage.id, cabinet: cabinet.id, drawer: drawer.id, den: den.id, open, see, access };
}

describe("guest links", () => {
  it("shows a place's things — name, photo and where, and not a word more", async () => {
    const g = await garage();
    const { ann } = g;
    const pliers = await ann.addItem({ name: "Knipex pliers", locationId: g.drawer, valueCents: 4500, notes: "SECRET spare key", serialNumber: "SECRET-1", brand: "SECRET brand", description: "SECRET", tags: ["SECRET tag"], heir: "SECRET Sam" });
    const shot = await ann.upload(pliers.id, await photo(), "SECRET.jpg");
    const receipt = await ann.upload(pliers.id, await photo(), "SECRET-receipt.jpg");
    const box = await ann.addItem({ name: "Red box", isContainer: true, locationId: g.cabinet });
    await ann.addItem({ name: "Bits", containerItemId: box.id });
    const lent = await ann.addItem({ name: "Jack", locationId: g.garage });
    await send(ann, "POST", `/api/v1/items/${lent.id}/loans`, { direction: "lent", person: "SECRET Pat" });
    const tv = await ann.addItem({ name: "TV", locationId: g.den });
    const tvShot = await ann.upload(tv.id, await photo(), "tv.jpg");
    await ann.addItem({ name: "Wanted wrench", locationId: g.garage, wanted: true });
    const sold = await ann.addItem({ name: "Old saw", locationId: g.garage });
    await send(ann, "PATCH", `/api/v1/items/${sold.id}`, { disposition: "sold" });

    const link = await make(ann, { name: "Garage", locationId: g.garage });
    expect(link).toMatchObject({ name: "Garage", area: { kind: "place", id: g.garage, name: "Garage" }, on: true, views: 0 });
    const res = await g.open(link.token);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const text = await res.text();
    expect(text).not.toContain("SECRET");
    // Exactly these fields: a new one has to be added here on purpose.
    expect(JSON.parse(text)).toEqual({
      name: "Garage",
      places: [
        { id: g.cabinet, name: "Cabinet", in: null },
        { id: g.drawer, name: "Drawer 2", in: g.cabinet },
      ],
      things: [
        { id: expect.any(String), name: "Bits", in: box.id, box: false, where: "Cabinet › Red box", photoId: null, away: false },
        { id: lent.id, name: "Jack", in: null, box: false, where: "Garage", photoId: null, away: true },
        { id: pliers.id, name: "Knipex pliers", in: g.drawer, box: false, where: "Cabinet › Drawer 2", photoId: shot.id, away: false },
        { id: box.id, name: "Red box", in: g.cabinet, box: true, where: "Cabinet", photoId: null, away: false },
      ],
    });

    // Its first photo, small — not its second (it may be a receipt), nor another room's, nor the original.
    const small = await g.open(link.token, `/photos/${shot.id}`);
    expect([small.status, small.headers.get("content-type")]).toEqual([200, "image/webp"]);
    expect((await g.open(link.token, `/photos/${receipt.id}`)).status).toBe(404);
    expect((await g.open(link.token, `/photos/${tvShot.id}`)).status).toBe(404);
    expect((await g.open(link.token, `/files/${shot.id}`)).status).toBe(404);
    // The token opens nothing else.
    expect((await g.app.request(`/api/v1/shared/${link.token}`)).status).toBe(404);
    expect(await json(ann.as("/api/v1/guest-links"))).toMatchObject({ data: [{ id: link.id, views: 1, lastViewedAt: expect.any(String) }] });
    expect(redactTokens(`GET /api/v1/guest/${link.token}/photos/x`)).toBe("GET /api/v1/guest/…/photos/x");
  });

  it("never pictures a thing by its receipt or its serial number label, and leaves out what isn't named yet", async () => {
    const g = await garage();
    const { ann } = g;
    const towels = await ann.addItem({ name: "Towels", locationId: g.garage });
    await ann.addItem({ name: "New item", locationId: g.garage });
    const shots: string[] = [];
    for (const n of [1, 2, 3]) shots.push((await ann.upload(towels.id, await photo(), `${n}.jpg`)).id);
    await g.jobs.drain();
    const read = (i: number, suggestions: object) => g.db.update(attachment).set({ analysis: { description: "", text: "", suggestions } }).where(eq(attachment.id, shots[i]!));
    await read(0, { name: "Towels", purchasePriceCents: 1200 });
    await read(1, { serialNumber: "X1" });
    await read(2, { name: "Towels", brand: "Acme" });
    const link = await make(ann, { name: "Garage", locationId: g.garage });
    expect((await g.see(link.token)).things.map((t) => [t.name, t.photoId])).toEqual([["Towels", shots[2]]]);
    expect(await Promise.all(shots.map(async (id) => (await g.open(link.token, `/photos/${id}`)).status))).toEqual([404, 404, 200]);
    await read(2, { serialNumber: "X1" });
    expect((await g.see(link.token)).things[0]!.photoId).toBeNull();
  });

  it("covers a cabinet, a box or everything, each apart, and a thing says which show it", async () => {
    const g = await garage();
    const { ann } = g;
    const box = await ann.addItem({ name: "Red box", isContainer: true, locationId: g.cabinet });
    const tin = await ann.addItem({ name: "Tin", isContainer: true, containerItemId: box.id });
    const bits = await ann.addItem({ name: "Bits", containerItemId: tin.id });
    const jack = await ann.addItem({ name: "Jack", locationId: g.garage });
    const loose = await ann.addItem({ name: "Loose" });
    const names = async (l: GuestLinkSummary) => (await g.see(l.token)).things.map((t) => [t.name, t.where]);
    const cabinet = await make(ann, { name: "Cabinet", locationId: g.cabinet });
    const red = await make(ann, { name: "Red", itemId: box.id });
    const all = await make(ann, { name: "All", everything: true });
    expect(await names(cabinet)).toEqual([["Bits", "Red box › Tin"], ["Red box", "Cabinet"], ["Tin", "Red box"]]);
    expect(await names(red)).toEqual([["Bits", "Tin"], ["Tin", "Red box"]]);
    expect(await names(all)).toEqual([["Bits", "Garage › Cabinet › Red box › Tin"], ["Jack", "Garage"], ["Loose", null], ["Red box", "Garage › Cabinet"], ["Tin", "Garage › Cabinet › Red box"]]);

    const by = async (kind: "items" | "locations", id: string) => (await g.access(kind, id)).links.map((l) => l.name);
    expect(await by("items", bits.id)).toEqual(["All", "Cabinet", "Red"]);
    expect(await by("items", box.id)).toEqual(["All", "Cabinet", "Red"]);
    expect(await by("items", jack.id)).toEqual(["All"]);
    expect(await by("items", loose.id)).toEqual(["All"]);
    expect(await by("locations", g.drawer)).toEqual(["All", "Cabinet"]);
    // Taken out of the cabinet: out of its link.
    await send(ann, "PATCH", `/api/v1/items/${box.id}`, { locationId: g.den });
    expect(await names(cabinet)).toEqual([]);
    expect(await by("items", bits.id)).toEqual(["All", "Red"]);

    // Exactly one area; a thing that isn't a box has nothing in it.
    for (const bad of [{ name: "x" }, { name: "x", locationId: g.garage, everything: true }]) expect((await send(ann, "POST", "/api/v1/guest-links", bad)).status).toBe(422);
    expect((await send(ann, "POST", "/api/v1/guest-links", { name: "x", itemId: jack.id })).status).toBe(404);
  });

  it("shows a collection wherever its things are, with only the details that were ticked", async () => {
    const g = await garage();
    const { ann } = g;
    const add = (url: string, data: object) => json<{ id: string }>(send(ann, "POST", url, data));
    const fields = [{ key: "colour", label: "Colour", type: "text" }, { key: "nozzle", label: "Nozzle", type: "number", unit: "°C" }, { key: "secret", label: "Paid to", type: "text" }];
    const template = await add("/api/v1/templates", { name: "Filament", fields });
    const filament = await add("/api/v1/collections", { name: "Filament", templateId: template.id });
    const inIt = { collectionId: filament.id, templateId: template.id };
    const box = await ann.addItem({ name: "Dry box", isContainer: true, locationId: g.cabinet });
    const pla = await ann.addItem({ ...inIt, name: "PLA", containerItemId: box.id, quantity: 3, brand: "Acme", model: "Matte", customFields: { colour: "Red", nozzle: 210, secret: "SECRET" }, valueCents: 2000, notes: "SECRET" });
    const shot = await ann.upload(pla.id, await photo(), "pla.jpg");
    await ann.addItem({ ...inIt, name: "ABS", locationId: g.den, quantity: 1, serialNumber: "SECRET" });
    await ann.addItem({ ...inIt, name: "Wanted PETG", wanted: true });
    const jack = await ann.addItem({ name: "Jack", locationId: g.den });
    const jackShot = await ann.upload(jack.id, await photo(), "jack.jpg");

    const link = await make(ann, { name: "Filament", collectionId: filament.id });
    expect(link).toMatchObject({ area: { kind: "collection", id: filament.id, name: "Filament" }, details: [] });
    const plain = [
      { id: expect.any(String), name: "ABS", where: "Den", photoId: null, away: false },
      { id: pla.id, name: "PLA", where: "Garage › Cabinet › Dry box", photoId: shot.id, away: false },
    ];
    expect((await g.see(link.token)).things).toEqual(plain);
    expect([(await g.open(link.token, `/photos/${shot.id}`)).status, (await g.open(link.token, `/photos/${jackShot.id}`)).status]).toEqual([200, 404]);

    expect((await json<{ data: { key: string }[] }>(ann.as(`/api/v1/collections/${filament.id}/guest-details`))).data.map((f) => f.key)).toEqual(["colour", "nozzle", "secret"]);
    const details = ["quantity", "brand", "field:colour", "field:nozzle", "field:gone"];
    expect(await json(send(ann, "PATCH", `/api/v1/guest-links/${link.id}`, { details }))).toMatchObject({ details, on: true });
    const text = await (await g.open(link.token)).text();
    expect(text).not.toContain("SECRET");
    expect(JSON.parse(text).things).toEqual([
      { ...plain[0], quantity: 1, make: "", details: [] },
      { ...plain[1], quantity: 3, make: "Acme", details: [{ label: "Colour", value: "Red" }, { label: "Nozzle", value: "210 °C" }] },
    ]);
    expect((await send(ann, "PATCH", `/api/v1/guest-links/${link.id}`, { details: ["valueCents"] })).status).toBe(422);
    // A place's link shows how many and what make when ticked; a template's fields never, whatever is asked.
    const place = await make(ann, { name: "Garage", locationId: g.garage });
    expect(Object.keys((await g.see(place.token)).things[0]!)).toEqual(["id", "name", "in", "box", "where", "photoId", "away"]);
    expect(await json(send(ann, "PATCH", `/api/v1/guest-links/${place.id}`, { details: [...details, "model"] }))).toMatchObject({ details: ["quantity", "brand", "model"] });
    const seen = await g.see(place.token);
    expect(seen.things.find((t) => t.name === "PLA")).toEqual({ id: pla.id, name: "PLA", in: box.id, box: false, where: "Cabinet › Dry box", photoId: shot.id, away: false, quantity: 3, make: "Acme Matte" });
    expect(JSON.stringify(seen)).not.toContain("SECRET");

    expect((await g.access("items", pla.id)).links.map((l) => l.name)).toEqual(["Filament", "Garage"]);
    expect((await json<GuestAccess>(ann.as(`/api/v1/collections/${filament.id}/guest-access`))).links.map((l) => l.name)).toEqual(["Filament"]);
    // In a hidden box, though the box isn't part of the collection.
    await send(ann, "PATCH", `/api/v1/items/${box.id}`, { hiddenFromGuests: true });
    expect((await g.see(link.token)).things.map((t) => t.name)).toEqual(["ABS"]);
    expect((await g.open(link.token, `/photos/${shot.id}`)).status).toBe(404);
    await send(ann, "DELETE", `/api/v1/collections/${filament.id}`);
    expect((await g.open(link.token)).status).toBe(404);
    // Purged for good (30 days on): the link goes with it, rather than standing in the way.
    await g.db.delete(collection).where(eq(collection.id, filament.id));
    expect((await json<{ data: { name: string }[] }>(ann.as("/api/v1/guest-links"))).data.map((l) => l.name)).toEqual(["Garage"]);
  });

  it("says what each thing is directly in, from the top of the link's area down", async () => {
    const g = await garage();
    const { ann } = g;
    const box = await ann.addItem({ name: "Red box", isContainer: true, locationId: g.cabinet });
    const unnamed = await ann.addItem({ name: "New item", isContainer: true, containerItemId: box.id });
    await ann.addItem({ name: "Bits", containerItemId: unnamed.id }); // in a box guests don't see: the one around it
    await ann.addItem({ name: "Jack", locationId: g.garage });
    await ann.addItem({ name: "Loose" });
    const levels = async (area: object) => {
      const v = await g.see((await make(ann, { name: "x", ...area })).token);
      const name = (id?: string | null) => [...v.places!, ...v.things].find((x) => x.id === id)?.name ?? id;
      return [...v.places!, ...v.things].map((x) => [x.name, name(x.in)]);
    };
    expect(await levels({ locationId: g.cabinet })).toEqual([["Bits", "Red box"], ["Red box", null]]);
    expect(await levels({ itemId: box.id })).toEqual([["Bits", null]]);
    const all = [["Garage", null], ["Cabinet", "Garage"], ["Bits", "Red box"], ["Jack", "Garage"], ["Loose", null], ["Red box", "Cabinet"]];
    expect(await levels({ everything: true })).toEqual(all);
    // Two houses: they're the top level.
    const cabin = await json<{ id: string }>(send(ann, "POST", "/api/v1/properties", { name: "Cabin" }));
    const loft = await json<{ id: string }>(send(ann, "POST", "/api/v1/locations", { propertyId: cabin.id, name: "Loft" }));
    await ann.addItem({ name: "Skis", locationId: loft.id });
    expect(await levels({ everything: true })).toEqual(expect.arrayContaining([["Cabin", null], ["Home", null], ["Loft", "Cabin"], ["Garage", "Home"], ["Skis", "Loft"]]));
  });

  it("shows a note for guests, never the notes, and what's in a box in the order it was put in", async () => {
    const g = await garage();
    const { ann } = g;
    const box = await ann.addItem({ name: "Toolbox", isContainer: true, locationId: g.garage, guestNote: "Lock it after" });
    const ids: Record<string, string> = {};
    for (const name of ["Drawer 1", "Drawer 2", "Top"]) ids[name] = (await ann.addItem({ name, isContainer: true, containerItemId: box.id })).id;
    await ann.addItem({ name: "Sockets", containerItemId: ids["Top"], quantity: 9, notes: "SECRET", guestNote: "The 10 mm is missing" });
    await ann.addItem({ name: "Eel", locationId: g.garage });
    expect((await send(ann, "PUT", `/api/v1/items/${box.id}/contents-order`, { itemIds: [ids["Top"], ids["Drawer 2"]] })).status).toBe(200);
    const inOrder = ["Top", "Drawer 2", "Drawer 1"];
    const { code } = await json<{ code: string }>(send(ann, "POST", "/api/v1/labels/for", { itemId: box.id }));
    const link = await make(ann, { name: "Garage", locationId: g.garage, labels: true, details: ["quantity"] });
    const own = await make(ann, { name: "Toolbox", itemId: box.id });
    for (const view of [await g.see(link.token), await g.see(own.token), await json<GuestView>(g.open("label", `/${code}`))]) {
      expect(view.things.filter((t) => inOrder.includes(t.name)).map((t) => t.name)).toEqual(inOrder);
      expect(view.things.find((t) => t.name === "Sockets")).toMatchObject({ note: "The 10 mm is missing" });
      expect(JSON.stringify(view)).not.toContain("SECRET");
    }
    expect((await g.see(link.token)).things.find((t) => t.name === "Toolbox")).toMatchObject({ note: "Lock it after" });
    // The box's own page has the box's note at the top.
    for (const view of [await g.see(own.token), await json<GuestView>(g.open("label", `/${code}`))]) expect(view.note).toBe("Lock it after");
    expect(await g.see(link.token)).not.toHaveProperty("note");
    // A label shows the details its link does.
    expect((await json<GuestView>(g.open("label", `/${code}`))).things.find((t) => t.name === "Sockets")).toMatchObject({ quantity: 9 });
    expect((await g.see(own.token)).things.find((t) => t.name === "Sockets")).not.toHaveProperty("quantity");
  });

  it("goes through places and what's on them in the household's order", async () => {
    const g = await garage();
    const { ann } = g;
    const shelf = await json<{ id: string }>(send(ann, "POST", "/api/v1/locations", { propertyId: g.home, name: "Above", parentId: g.garage }));
    for (const locationId of [shelf.id, g.cabinet]) await ann.addItem({ name: `On ${locationId}`, locationId });
    const [a, b] = [await ann.addItem({ name: "A box", isContainer: true, locationId: g.garage }), await ann.addItem({ name: "B box", isContainer: true, locationId: g.garage })];
    await send(ann, "PUT", `/api/v1/locations/${g.garage}/places-order`, { locationIds: [g.cabinet, shelf.id] });
    await send(ann, "PUT", `/api/v1/locations/${g.garage}/contents-order`, { itemIds: [b.id, a.id] });
    const v = await g.see((await make(ann, { name: "Garage", locationId: g.garage })).token);
    expect(v.places!.map((p) => p.name)).toEqual(["Cabinet", "Above"]);
    expect(v.things.filter((t) => t.box).map((t) => t.name)).toEqual(["B box", "A box"]);
  });

  it("opens a label for someone signed out only when a link says so, and only what it's on", async () => {
    const g = await garage();
    const { ann } = g;
    const box = await ann.addItem({ name: "Red box", isContainer: true, locationId: g.cabinet });
    const tin = await ann.addItem({ name: "Tin", isContainer: true, containerItemId: box.id });
    const bits = await ann.addItem({ name: "Bits", containerItemId: tin.id, notes: "SECRET" });
    const jack = await ann.addItem({ name: "Jack", locationId: g.garage, serialNumber: "SECRET" });
    const tv = await ann.addItem({ name: "TV", locationId: g.den });
    const shot = await ann.upload(bits.id, await photo(), "bits.jpg");
    const jackShot = await ann.upload(jack.id, await photo(), "jack.jpg");
    const codeFor = async (target: object) => (await json<{ code: string }>(send(ann, "POST", "/api/v1/labels/for", target))).code;
    const codes = { box: await codeFor({ itemId: box.id }), jack: await codeFor({ itemId: jack.id }), cabinet: await codeFor({ locationId: g.cabinet }), tv: await codeFor({ itemId: tv.id }) };
    const [blank] = (await json<{ codes: string[] }>(send(ann, "POST", "/api/v1/labels/blank", { count: 1 }))).codes;
    const scan = (code: string, rest = "") => g.open("label", `/${code}${rest}`);

    const link = await make(ann, { name: "Garage", locationId: g.garage });
    expect(link.labels).toBe(false);
    expect((await scan(codes.box)).status).toBe(404); // covered by a link, but labels aren't switched on
    expect(await json(send(ann, "PATCH", `/api/v1/guest-links/${link.id}`, { labels: true }))).toMatchObject({ labels: true, on: true, name: "Garage" });

    const res = await scan(codes.box.toLowerCase());
    expect([res.status, res.headers.get("cache-control")]).toEqual([200, "no-store"]);
    const text = await res.text();
    expect(text).not.toContain("SECRET");
    expect(text).not.toContain("Garage"); // nor where it stands, nor what's around it
    expect(JSON.parse(text)).toMatchObject({ name: "Red box", places: [], things: [{ name: "Bits", in: tin.id }, { name: "Tin", in: null, box: true }] });
    expect((await json<GuestView>(scan(codes.jack))).things.map((t) => t.name)).toEqual(["Jack"]);
    expect((await json<GuestView>(scan(codes.cabinet))).things.map((t) => t.name)).toEqual(["Bits", "Red box", "Tin"]);
    // Photos: what that label shows, and no other.
    expect((await scan(codes.box, `/photos/${shot.id}`)).headers.get("content-type")).toBe("image/webp");
    expect((await scan(codes.jack, `/photos/${jackShot.id}`)).status).toBe(200);
    expect((await scan(codes.box, `/photos/${jackShot.id}`)).status).toBe(404);
    expect((await scan(codes.jack, `/photos/${shot.id}`)).status).toBe(404);

    // Not covered, blank, made up: one answer for all.
    const answers = await Promise.all([codes.tv, blank!, "ZZZZZZ"].map(async (code) => { const r = await scan(code); return [r.status, await r.text()]; }));
    expect(new Set(answers.map((a) => JSON.stringify(a))).size).toBe(1);
    expect(answers[0]![0]).toBe(404);

    // Hidden, or the link off: closed. A new code for the link leaves its labels as they are.
    await send(ann, "POST", `/api/v1/guest-links/${link.id}/replace`);
    expect((await scan(codes.box)).status).toBe(200);
    await send(ann, "PATCH", `/api/v1/items/${box.id}`, { hiddenFromGuests: true });
    expect((await scan(codes.box)).status).toBe(404);
    expect((await json<GuestView>(scan(codes.cabinet))).things).toEqual([]);
    await send(ann, "PATCH", `/api/v1/guest-links/${link.id}`, { on: false });
    expect((await scan(codes.jack)).status).toBe(404);
    // A collection's link never opens labels.
    const shelf = await json<{ id: string }>(send(ann, "POST", "/api/v1/collections", { name: "Shelf" }));
    expect(await make(ann, { name: "Shelf", collectionId: shelf.id, labels: true })).toMatchObject({ labels: false });
  });

  it("makes an address that keeps guessing labels wait, and lets it try again later", async () => {
    const g = await garage();
    const { ann } = g;
    const jack = await ann.addItem({ name: "Jack", locationId: g.garage });
    const { code } = await json<{ code: string }>(send(ann, "POST", "/api/v1/labels/for", { itemId: jack.id }));
    await make(ann, { name: "Garage", locationId: g.garage, labels: true });
    const scan = async (c: string) => (await g.open("label", `/${c}`)).status;
    for (let i = 0; i < 25; i++) expect(await scan(code)).toBe(200); // opening real ones never counts
    for (let i = 0; i < 20; i++) expect(await scan("ZZZZZ" + (i % 10))).toBe(404);
    expect([await scan("ZZZZZZ"), await scan(code)]).toEqual([429, 429]);
    await g.db.update(rateLimit).set({ lastRequest: Date.now() - 11 * 60_000 }).where(like(rateLimit.key, "guest-label:%"));
    expect(await scan(code)).toBe(200);
    expect(await scan("ZZZZZZ")).toBe(404);
    expect(await scan(code)).toBe(200); // counting from one again
  });

  it("hides what's hidden from guests, and what's in a hidden box", async () => {
    const g = await garage();
    const { ann } = g;
    const safe = await ann.addItem({ name: "Safe", isContainer: true, locationId: g.garage });
    const pouch = await ann.addItem({ name: "Pouch", isContainer: true, containerItemId: safe.id });
    const ring = await ann.addItem({ name: "Ring", containerItemId: pouch.id });
    const shot = await ann.upload(ring.id, await photo(), "ring.jpg");
    const link = await make(ann, { name: "Garage", locationId: g.garage });
    const inPouch = await make(ann, { name: "Pouch", itemId: pouch.id });
    expect((await g.see(link.token)).things).toHaveLength(3);
    expect((await send(ann, "PATCH", `/api/v1/items/${safe.id}`, { hiddenFromGuests: true })).status).toBe(200);
    expect((await g.see(link.token)).things).toEqual([]);
    expect((await g.see(inPouch.token)).things).toEqual([]); // a link on a box inside it, too
    expect((await g.open(link.token, `/photos/${shot.id}`)).status).toBe(404);
    expect(await g.access("items", safe.id)).toMatchObject({ hidden: true, hiddenIn: null });
    expect(await g.access("items", ring.id)).toMatchObject({ hidden: false, hiddenIn: { id: safe.id, name: "Safe" } });
    const history = await json<{ data: { summary: string }[] }>(ann.as(`/api/v1/items/${safe.id}/history`));
    expect(history.data[0]!.summary).toContain("hidden from guests");
  });

  it("keeps what was in a hidden box hidden when the box is sold or removed", async () => {
    const g = await garage();
    const { ann } = g;
    const link = await make(ann, { name: "Garage", locationId: g.garage });
    const all = await make(ann, { name: "All", everything: true });
    const coins = await json<{ id: string }>(send(ann, "POST", "/api/v1/collections", { name: "Coins" }));
    const collected = await make(ann, { name: "Coins", collectionId: coins.id });
    const names = async () => Promise.all([link, all, collected].map(async (l) => (await g.see(l.token)).things.map((t) => t.name)));
    const safe = async () => {
      const box = await ann.addItem({ name: "Safe", isContainer: true, locationId: g.garage, hiddenFromGuests: true, guestNote: "SECRET" });
      const pouch = await ann.addItem({ name: "Pouch", isContainer: true, containerItemId: box.id });
      const coin = await ann.addItem({ name: "Coin", containerItemId: pouch.id, collectionId: coins.id });
      return { box, pouch, coin, shot: await ann.upload(coin.id, await photo(), "coin.jpg") };
    };
    const nothing = [[], [], []];
    const sold = await safe();
    const own = await make(ann, { name: "Safe", itemId: sold.box.id });
    expect(await (await g.open(own.token)).text()).not.toContain("SECRET");
    await send(ann, "PATCH", `/api/v1/items/${sold.box.id}`, { disposition: "sold" });
    expect(await names()).toEqual(nothing);
    expect((await g.open(link.token, `/photos/${sold.shot.id}`)).status).toBe(404);
    expect(await g.access("items", sold.coin.id)).toMatchObject({ hiddenIn: { name: "Safe" } });
    // Put somewhere else: seen again.
    await send(ann, "PATCH", `/api/v1/items/${sold.pouch.id}`, { containerItemId: null });
    expect((await names())[0]).toEqual(["Coin", "Pouch"]);
    for (const id of [sold.pouch.id, sold.coin.id]) await send(ann, "DELETE", `/api/v1/items/${id}`);

    // Removed: what was in it comes loose, hidden itself now. The same for a box inside the hidden one.
    const [a, b] = [await safe(), await safe()];
    await send(ann, "DELETE", `/api/v1/items/${a.box.id}`);
    await send(ann, "DELETE", `/api/v1/items/${b.pouch.id}`);
    expect(await names()).toEqual(nothing);
    expect(await g.access("items", a.pouch.id)).toMatchObject({ hidden: true });
    expect(await g.access("items", b.coin.id)).toMatchObject({ hidden: true });
    // A box nobody hid leaves its things as they were.
    const open = await ann.addItem({ name: "Open", isContainer: true, locationId: g.garage });
    await ann.addItem({ name: "Rag", containerItemId: open.id });
    await send(ann, "DELETE", `/api/v1/items/${open.id}`);
    expect((await names())[0]).toEqual(["Rag"]);
  });

  it("goes off and on, gets a new code, and stops when its place, its maker or it goes", async () => {
    const g = await garage();
    const { ann } = g;
    const status = async (token: string) => (await g.open(token)).status;
    const link = await make(ann, { name: "Garage", locationId: g.garage });
    const other = await make(ann, { name: "Den", locationId: g.den });
    const change = (data: object) => json<GuestLinkSummary>(send(ann, "PATCH", `/api/v1/guest-links/${link.id}`, data));
    expect(await change({ on: false, name: "Shop" })).toMatchObject({ on: false, name: "Shop", token: link.token });
    expect([await status(link.token), await status(other.token)]).toEqual([410, 200]);
    await change({ on: true });
    expect(await status(link.token)).toBe(200);
    const fresh = await json<GuestLinkSummary>(send(ann, "POST", `/api/v1/guest-links/${link.id}/replace`));
    expect([await status(link.token), await status(fresh.token), await status(other.token)]).toEqual([404, 200, 200]);

    // An admin who leaves: theirs is off, and the same code comes back when someone turns it on.
    const bob = await g.user("bob");
    const bobId = (await g.db.query.user.findFirst({ where: (u, { eq }) => eq(u.name, "bob") }))!.id;
    await g.db.insert(member).values({ id: crypto.randomUUID(), organizationId: ann.householdId, userId: bobId, role: "admin", createdAt: new Date() });
    const bobs = await json<GuestLinkSummary>(bob.as("/api/v1/guest-links", { method: "POST", headers: { "X-Household-Id": ann.householdId }, body: JSON.stringify({ name: "Bob's", everything: true }) }));
    expect(await status(bobs.token)).toBe(200);
    expect((await send(ann, "POST", "/api/auth/organization/remove-member", { memberIdOrEmail: "bob@example.com", organizationId: ann.householdId })).status).toBe(200);
    expect(await status(bobs.token)).toBe(410);
    expect((await send(ann, "PATCH", `/api/v1/guest-links/${bobs.id}`, { on: true })).status).toBe(200);
    expect(await status(bobs.token)).toBe(200);

    expect((await send(ann, "DELETE", `/api/v1/locations/${g.den}`)).status).toBeLessThan(300);
    expect(await status(other.token)).toBe(404);
    expect((await send(ann, "DELETE", `/api/v1/guest-links/${link.id}`)).status).toBe(204);
    expect(await status(fresh.token)).toBe(404);
    expect(await status("not-a-real-token-at-all-0000")).toBe(404);
  });

  it("is managed by owners and admins with a real sign-in; everyone in the household sees what guests can", async () => {
    const g = await garage();
    const { ann } = g;
    const link = await make(ann, { name: "Garage", locationId: g.garage });
    const key = await json<{ key: string }>(send(ann, "POST", "/api/v1/api-keys", { name: "script" }));
    expect((await ann.as("/api/v1/guest-links", { headers: { Cookie: "", Authorization: `Bearer ${key.key}` } })).status).toBe(403);
    const bob = await g.user("bob");
    const bobId = (await g.db.query.user.findFirst({ where: (u, { eq }) => eq(u.name, "bob") }))!.id;
    await g.db.insert(member).values({ id: crypto.randomUUID(), organizationId: ann.householdId, userId: bobId, role: "member", createdAt: new Date() });
    const inAnns = (url: string) => bob.as(url, { headers: { "X-Household-Id": ann.householdId } });
    expect((await inAnns("/api/v1/guest-links")).status).toBe(403);
    const seen = await inAnns(`/api/v1/locations/${g.garage}/guest-access`);
    expect(await seen.json()).toEqual({ links: [{ id: link.id, name: "Garage", area: { kind: "place", id: g.garage, name: "Garage" } }], hidden: false, hiddenIn: null });
    await g.db.update(member).set({ role: "viewer" }).where(eq(member.userId, bobId));
    expect((await inAnns(`/api/v1/locations/${g.garage}/guest-access`)).status).toBe(200);
  });
});
