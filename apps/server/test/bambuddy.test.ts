/** Bambuddy (lib/bambuddy.ts): connect, printers and what they're doing, spools and which thing each is. */
import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { NodeBambuddy } from "../src/adapters/local/bambuddy";
import { bambuddyConnection, filamentSpool, member } from "../src/db/schema";
import { BAMBUDDY_SYNC_JOB, spoolMatches } from "../src/lib/bambuddy";
import { type Bambuddy, BambuddyError, type BambuddySpool, type BambuddyTarget, type ReadingServers } from "../src/ports";
import { setup } from "./helpers";

const json = async <T>(res: Response | Promise<Response>) => (await (await res).json()) as T;
const KEY = "bb_0123456789abcdef";
type Spool = { id: string; material: string; color: string | null; gramsLeft: number; printer: string | null; item: { id: string } | null; suggestions: { id: string; sure: boolean; pack: boolean }[]; dismissed: boolean };
type Printer = { id: string; name: string; item: { id: string } | null; suggestions: { id: string }[]; status: { state: string } | null; url: string; cameraUrl: string };

const spool = (id: number, material: string, color: string, extra: Partial<BambuddySpool> = {}): BambuddySpool => ({
  id, tag: `TAG${id}`, brand: "Bambu Lab", material, color, colorHex: "#000000", gramsFull: 1000, gramsLeft: 500, printerId: null, ...extra,
});

class FakeBambuddy implements Bambuddy {
  list = [{ id: 1, name: "Slowpoke", model: "H3C" }, { id: 2, name: "Slowking", model: "H3C" }];
  filament: BambuddySpool[] = [];
  down = false;
  statusDown = false;
  targets: BambuddyTarget[] = [];
  private check(t: BambuddyTarget) {
    this.targets.push(t);
    if (this.down) throw new BambuddyError("Couldn't reach it");
    if (t.key !== KEY) throw new BambuddyError("Bambuddy refused the API key");
  }
  async printers(t: BambuddyTarget) { this.check(t); return this.list; }
  async spools(t: BambuddyTarget) { this.check(t); return this.filament; }
  async status(t: BambuddyTarget) {
    this.check(t);
    if (this.statusDown) throw new BambuddyError("busy");
    return { state: "printing" as const, job: "Benchy", progress: 40, minutesLeft: 61, layer: 4, layers: 10, plateToClear: false, problems: [] };
  }
  async picture(t: BambuddyTarget) { this.check(t); return { bytes: new Uint8Array([0xff, 0xd8, 0xff]), contentType: "image/jpeg" }; }
}

const connection = { url: "http://10.0.0.5:8000/", webUrl: "https://printers.example.com/", key: KEY };
const put = (body: object) => ({ method: "PUT", body: JSON.stringify(body) });
const post = (body: object = {}) => ({ method: "POST", body: JSON.stringify(body) });

async function start() {
  const bambuddy = new FakeBambuddy();
  const t = await setup({ bambuddy });
  const ann = await t.user("ann");
  const spools = async () => (await json<{ data: Spool[] }>(ann.as("/api/v1/bambuddy/spools"))).data;
  const printers = async () => (await json<{ data: Printer[] }>(ann.as("/api/v1/bambuddy/printers"))).data;
  return { ...t, bambuddy, ann, spools, printers };
}

describe("Bambuddy", () => {
  it("connects after trying the key, keeps it sealed, and never sends a saved key to another address", async () => {
    const { ann, db } = await start();
    const wrong = await ann.as("/api/v1/bambuddy", put({ ...connection, key: "wrong-key-123" }));
    expect(wrong.status).toBe(400);
    expect(await db.select().from(bambuddyConnection)).toHaveLength(0);
    const ok = await ann.as("/api/v1/bambuddy", put(connection));
    expect(ok.status).toBe(200);
    expect(await ok.text()).not.toContain(KEY);
    const [row] = await db.select().from(bambuddyConnection);
    expect(row!.keySealed).not.toContain(KEY);
    expect((await ann.as("/api/v1/bambuddy", put({ url: connection.url }))).status).toBe(200);
    expect((await ann.as("/api/v1/bambuddy", put({ url: "https://elsewhere.example.com" }))).status).toBe(400);
  });

  it("lets only the server admin use an address on the server's network, and only owners and admins connect", async () => {
    const { ann, user, db } = await start();
    const bob = await user("bob");
    expect((await bob.as("/api/v1/bambuddy", put(connection))).status).toBe(403);
    expect((await bob.as("/api/v1/bambuddy", put({ ...connection, url: "https://bambuddy.example.com" }))).status).toBe(200);
    await ann.as("/api/v1/bambuddy", put(connection));
    await db.update(member).set({ role: "viewer" }).where(eq(member.organizationId, ann.householdId));
    expect((await ann.as("/api/v1/bambuddy", put(connection))).status).toBe(403);
    const [p] = (await json<{ data: Printer[] }>(ann.as("/api/v1/bambuddy/printers"))).data;
    expect(p!.status!.state).toBe("printing"); // a viewer sees them…
    expect((await ann.as(`/api/v1/bambuddy/printers/${p!.id}/add`, post())).status).toBe(403); // …and changes nothing
  });

  it("links a printer to its thing and shows there what it's doing", async () => {
    const { ann, printers, bambuddy } = await start();
    const thing = await ann.addItem({ name: "Bambu Lab H3C 3D printer (Full Combo)", model: "H3C" });
    await ann.addItem({ name: "Nozzle for H3C" });
    await ann.as("/api/v1/bambuddy", put(connection));
    const [king, poke] = await printers();
    expect(poke).toMatchObject({ name: "Slowpoke", item: null, suggestions: [{ id: thing.id }], url: "https://printers.example.com/", cameraUrl: "https://printers.example.com/camera/1" });
    expect((await ann.as(`/api/v1/bambuddy/printers/${poke!.id}`, put({ itemId: thing.id }))).status).toBe(204);
    // Taken: the other printer isn't offered it, and is added as a new thing.
    expect((await printers())[0]!.suggestions).toEqual([]);
    const added = await json<{ item: { id: string; name: string } }>(ann.as(`/api/v1/bambuddy/printers/${king!.id}/add`, post()));
    expect(added.item.name).toBe("Slowking");
    expect(await json(ann.as(`/api/v1/items/${added.item.id}`))).toMatchObject({ brand: "Bambu Lab", model: "H3C", origin: "bambuddy" });
    expect((await ann.as(`/api/v1/bambuddy/printers/${king!.id}/add`, post())).status).toBe(409);
    expect(await json(ann.as(`/api/v1/bambuddy/items/${thing.id}`))).toMatchObject({ printer: { name: "Slowpoke", status: { state: "printing", minutesLeft: 61 } }, spools: [] });
    bambuddy.statusDown = true;
    expect(await json(ann.as(`/api/v1/bambuddy/items/${thing.id}`))).toMatchObject({ printer: { status: null } });
  });

  it("gives the camera's picture to people signed in, never to an API key", async () => {
    const { ann, printers, app } = await start();
    await ann.as("/api/v1/bambuddy", put(connection));
    const [p] = await printers();
    const res = await ann.as(`/api/v1/bambuddy/printers/${p!.id}/picture`);
    expect([res.status, res.headers.get("content-type"), res.headers.get("cache-control")]).toEqual([200, "image/jpeg", "no-store"]);
    const { key } = await json<{ key: string }>(ann.as("/api/v1/api-keys", post({ name: "script" })));
    const auth = { headers: { Authorization: `Bearer ${key}` } };
    expect((await app.request("/api/v1/bambuddy/printers", auth)).status).toBe(200);
    expect((await app.request(`/api/v1/bambuddy/printers/${p!.id}/picture`, auth)).status).toBe(403);
  });

  it("offers each spool the thing it may be, links on a tap, and adds one where the others are", async () => {
    const { ann, bambuddy, spools, db } = await start();
    const template = await json<{ id: string }>(ann.as("/api/v1/templates", post({ name: "Filament", fields: [{ key: "material", label: "Material", type: "text" }, { key: "color", label: "Colour", type: "text" }] })));
    const shelf = await json<{ id: string }>(ann.as("/api/v1/collections", post({ name: "Filament", templateId: template.id })));
    const black = await ann.addItem({ name: "PLA Basic — Black", brand: "Bambu Lab", collectionId: shelf.id, customFields: { material: "PLA Basic", color: "Black" } });
    const tough = await ann.addItem({ name: "PLA Tough+, Black", brand: "Bambu Lab" });
    const pack = await ann.addItem({ name: "PETG Basic — Classic Pack (4 colours)", brand: "Bambu Lab" });
    bambuddy.filament = [spool(1, "PLA Basic", "Black", { printerId: 1, gramsLeft: 204 }), spool(2, "PLA Tough+", "Black"), spool(3, "PETG Basic", "White"), spool(4, "PLA Palette", "Cyan")];
    await ann.as("/api/v1/bambuddy", put(connection));
    const by = async (material: string) => (await spools()).find((s) => s.material === material)!;
    expect(await by("PLA Basic")).toMatchObject({ gramsLeft: 204, printer: "Slowpoke", item: null, suggestions: [{ id: black.id, sure: true }] });
    expect((await by("PLA Tough+")).suggestions).toMatchObject([{ id: tough.id, sure: true }]);
    expect((await by("PETG Basic")).suggestions).toMatchObject([{ id: pack.id, sure: false, pack: true }]);
    expect((await by("PLA Palette")).suggestions).toEqual([]);

    await ann.as(`/api/v1/bambuddy/spools/${(await by("PLA Basic")).id}`, put({ itemId: black.id }));
    const added = await json<{ item: { id: string } }>(ann.as(`/api/v1/bambuddy/spools/${(await by("PLA Palette")).id}/add`, post()));
    expect(await json(ann.as(`/api/v1/items/${added.item.id}`))).toMatchObject({ name: "PLA Palette, Cyan", collectionId: shelf.id, customFields: { material: "PLA Palette", color: "Cyan" }, origin: "bambuddy" });
    await ann.as(`/api/v1/bambuddy/spools/${(await by("PETG Basic")).id}/dismiss`, post({ dismissed: true }));
    expect(await by("PETG Basic")).toMatchObject({ dismissed: true, suggestions: [] });

    // Used some, one gone; the links stay, and nothing about the things changed.
    bambuddy.filament = [spool(9, "PLA Basic", "Black", { tag: "TAG1", gramsLeft: 90 }), ...bambuddy.filament.slice(2)];
    expect((await ann.as("/api/v1/bambuddy/sync", post())).status).toBe(200);
    expect(await by("PLA Basic")).toMatchObject({ gramsLeft: 90, printer: null, item: { id: black.id } });
    expect(await by("PLA Tough+")).toBeUndefined();
    expect(await by("PETG Basic")).toMatchObject({ dismissed: true });
    expect(await json(ann.as(`/api/v1/items/${black.id}`))).toMatchObject({ quantity: 1 });
    expect(await json(ann.as(`/api/v1/bambuddy/items/${black.id}`))).toMatchObject({ printer: null, spools: [{ gramsLeft: 90 }] });

    expect((await ann.as("/api/v1/bambuddy", { method: "DELETE" })).status).toBe(204);
    expect(await db.select().from(filamentSpool)).toHaveLength(0);
    expect((await ann.as(`/api/v1/items/${black.id}`)).status).toBe(200);
  });

  it("keeps a failure on the connection, says it in the bell after a day, and clears it when it works again", async () => {
    const { ann, bambuddy, db, jobs } = await start();
    await ann.as("/api/v1/bambuddy", put(connection));
    bambuddy.down = true;
    await jobs.enqueue(BAMBUDDY_SYNC_JOB, { householdId: ann.householdId });
    await jobs.drain();
    expect(await json(ann.as("/api/v1/bambuddy"))).toMatchObject({ connection: { lastError: "Couldn't reach it" } });
    const bell = async () => (await json<{ data: { kind: string }[] }>(ann.as("/api/v1/attention"))).data.filter((a) => a.kind === "printers");
    expect(await bell()).toEqual([]);
    await db.update(bambuddyConnection).set({ failingSince: new Date(Date.now() - 25 * 3600_000) });
    expect(await bell()).toHaveLength(1);
    bambuddy.down = false;
    await ann.as("/api/v1/bambuddy/sync", post());
    expect(await bell()).toEqual([]);
  });

  it("tells filaments apart by their whole name", () => {
    const thing = (id: string, name: string, extra = {}) => ({ id, name, brand: "Bambu Lab", model: null, customFields: null, ...extra });
    const things = [thing("a", "PLA Tough+, Black"), thing("b", "PLA Tough, Black"), thing("c", "PLA Basic Black Walnut"), thing("d", "PLA Basic Black", { brand: "Other" }), thing("e", "Bambu Lab PLA Basic - Black"), thing("f", "PLA Silk+, White", { brand: "PLA Silk+" })];
    const ids = (material: string, color: string | null) => spoolMatches({ brand: "Bambu Lab", material, color }, things).map((m) => m.id);
    expect(ids("PLA Silk+", "White")).toEqual(["f"]); // a receipt gave the filament's name as its brand
    expect(ids("PLA Tough+", "Black")).toEqual(["a"]);
    expect(ids("PLA Tough", "Black")).toEqual(["b"]);
    expect(ids("PLA Basic", "Black")).toEqual(["e"]);
    expect(ids("PLA Basic", null)).toEqual([]);
  });
});

describe("reading Bambuddy's answers", () => {
  const target = { url: "http://10.0.0.5:8000", key: KEY, allowLocal: true };
  const answers = (map: Record<string, { status?: number; body: unknown }>) => {
    const asked: { method: string; path: string; key?: string }[] = [];
    const http: ReadingServers = {
      request: async (_t, req) => {
        asked.push({ method: req.method, path: req.path, key: req.headers?.["X-API-Key"] });
        const a = map[req.path.split("?")[0]!] ?? { status: 404, body: {} };
        return { status: a.status ?? 200, headers: {}, body: a.body instanceof Uint8Array ? a.body : new TextEncoder().encode(JSON.stringify(a.body)) };
      },
    };
    return { asked, bambuddy: new NodeBambuddy(http) };
  };

  it("spools: grams left, the printer each is in, archived ones left out", async () => {
    const base = { material: "PETG", subtype: "Basic", color_name: "White", rgba: "FFFFFFFF", brand: "Bambu Lab", label_weight: 1000, weight_used: 530, tray_uuid: "AB12", archived_at: null };
    const { bambuddy } = answers({
      "api/v1/inventory/spools": { body: [{ ...base, id: 4 }, { ...base, id: 5, tray_uuid: "0000", subtype: null, weight_used: 1200 }, { ...base, id: 6, archived_at: "2026-12-01" }] },
      "api/v1/inventory/assignments": { body: [{ spool_id: 4, printer_id: 2 }] },
    });
    expect(await bambuddy.spools(target)).toEqual([
      { id: 4, tag: "AB12", brand: "Bambu Lab", material: "PETG Basic", color: "White", colorHex: "#ffffff", gramsFull: 1000, gramsLeft: 470, printerId: 2 },
      { id: 5, tag: null, brand: "Bambu Lab", material: "PETG", color: "White", colorHex: "#ffffff", gramsFull: 1000, gramsLeft: 0, printerId: null },
    ]);
  });

  it("status: finished, stopped with a reason, switched off", async () => {
    const of = async (s: object) => answers({ "api/v1/printers/1/status": { body: { connected: true, state: "IDLE", hms_errors: [], ...s } } }).bambuddy.status(target, 1);
    expect(await of({ state: "FINISH", subtask_name: "Benchy", progress: 100, awaiting_plate_clear: true })).toMatchObject({ state: "finished", job: "Benchy", progress: null, plateToClear: true });
    const faults = [{ severity: 2, description: "The filament ran out.", full_code: "0700" }, { severity: 3, description: "A notice" }, { severity: 1, description: null, full_code: "0300ABCD" }];
    expect(await of({ state: "PAUSE", progress: 12, hms_errors: faults })).toMatchObject({ state: "paused", progress: 12, problems: ["The filament ran out.", "0300ABCD"] });
    expect(await of({ connected: false, state: "RUNNING" })).toMatchObject({ state: "offline", progress: null });
    expect((await of({ state: "SOMETHING" })).state).toBe("unknown");
  });

  it("the camera: a token first, then a JPEG and nothing else", async () => {
    const shot = (body: Uint8Array) => answers({ "api/v1/printers/camera/stream-token": { body: { token: "t k" } }, "api/v1/printers/1/camera/snapshot": { body } });
    const good = shot(new Uint8Array([0xff, 0xd8, 0xff]));
    expect((await good.bambuddy.picture(target, 1)).contentType).toBe("image/jpeg");
    expect(good.asked).toMatchObject([{ method: "POST", key: KEY }, { method: "GET", path: "api/v1/printers/1/camera/snapshot?token=t%20k" }]);
    await expect(shot(new TextEncoder().encode("<html>")).bambuddy.picture(target, 1)).rejects.toThrow("wasn't a picture");
  });

  it("says what's wrong: the key, its permissions, not Bambuddy", async () => {
    const as = (status: number, body: unknown = {}) => answers({ "api/v1/printers/": { status, body } }).bambuddy.printers(target);
    await expect(as(401)).rejects.toThrow("refused the API key");
    await expect(as(403)).rejects.toThrow("Read status");
    await expect(as(200, { hello: 1 })).rejects.toThrow("didn't answer like Bambuddy");
  });
});
