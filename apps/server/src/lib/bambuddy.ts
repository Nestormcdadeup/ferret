/**
 * Bambuddy (help: guide/bambuddy): the household's 3D printers and the filament in them. A household connects its
 * Bambuddy (address + an API key, owners/admins with a real sign-in); Ferret then shows what each printer is doing on
 * its thing's page, and how much is left on each spool on the filament's.
 *
 * - **Ferret only reads.** It starts, stops and changes nothing in Bambuddy.
 * - **Nothing in the inventory changes by itself.** Spools and printers are offered a thing they may be; linking one,
 *   or adding it as a new thing, takes a tap. A thing can be several spools (three of one colour, a pack of four).
 * - Synced by a job every 10 minutes: printers, spools, grams left. What a printer is *doing* is never kept: it's asked
 *   when someone looks. So is the camera's picture, which is only for people signed in (never API keys).
 * - The key is sealed with the household key and never shown again. The address may be on the server's own network only
 *   when the server admin connected it, as with Paperless. Failures go on the connection (Settings, the bell after a day).
 */
import { type BambuddyConnection, type BambuddyInput, type BambuddyPrinter, type FilamentSpool, type ItemBambuddy, itemInput } from "@ferret/shared";
import { and, asc, eq, isNotNull, isNull, or, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { bambuddyConnection, bambuddyPrinter, collection, filamentSpool, item, itemTemplate } from "../db/schema";
import { BambuddyError, type BambuddyTarget, type Deps, type JobHandler } from "../ports";
import type { FileStore } from "./files";
import { type Caller, createItem, itemScope, logActivity, notFound } from "./inventory";
import { localHostName } from "./notifications";
import { FAILING_MS } from "./paperless";
import { isServerAdmin } from "./server-admin";
import { inList } from "./sql";

export const BAMBUDDY_SYNC_JOB = "bambuddy.sync";

type Row = typeof bambuddyConnection.$inferSelect;
type PrinterRow = typeof bambuddyPrinter.$inferSelect;
type SpoolRow = typeof filamentSpool.$inferSelect;
type Manager = Caller & { files: FileStore };

const keyLabel = (householdId: string) => `bambuddy:${householdId}:key`;
const cleanUrl = (url: string) => url.trim().replace(/\/+$/, "");

function available(deps: Pick<Deps, "bambuddy">) {
  if (!deps.bambuddy) throw new HTTPException(409, { message: "This server can't connect to Bambuddy" });
  return deps.bambuddy;
}
const refused = (err: unknown) => (err instanceof BambuddyError ? new HTTPException(400, { message: err.message }) : err);

async function connectionRow(v: Pick<Caller, "db" | "householdId">) {
  const [row] = await v.db.select().from(bambuddyConnection).where(eq(bambuddyConnection.householdId, v.householdId));
  return row ?? null;
}
async function connected(v: Caller) {
  const row = await connectionRow(v);
  if (!row) throw new HTTPException(409, { message: "Connect Bambuddy first (Settings → Household)" });
  return row;
}
async function targetOf(files: FileStore, row: Row): Promise<BambuddyTarget> {
  return { url: row.url, key: await files.open(row.householdId, keyLabel(row.householdId), row.keySealed), allowLocal: row.allowLocal };
}

const summary = (row: Row): BambuddyConnection => ({
  url: row.url,
  host: new URL(row.url).host,
  webUrl: row.webUrl,
  lastSyncAt: row.lastSyncAt?.toISOString() ?? null,
  lastError: row.lastError,
  createdAt: row.createdAt.toISOString(),
});

export async function getBambuddy(v: Caller) {
  const row = await connectionRow(v);
  return row ? summary(row) : null;
}

/** Connects (or changes) the household's Bambuddy: tried first, so a mistake is said now. Then syncs. */
export async function connectBambuddy(v: Manager, input: BambuddyInput) {
  const bambuddy = available(v.deps);
  const url = cleanUrl(input.url);
  const existing = await connectionRow(v);
  // The saved key only goes on to the address it was given for.
  const key = input.key ?? (existing && existing.url === url ? (await targetOf(v.files, existing)).key : undefined);
  if (!key) throw new HTTPException(400, { message: "Paste an API key from Bambuddy (Settings → API keys)" });
  const admin = await isServerAdmin(v.db, v.userId);
  if (!admin && localHostName(new URL(url).host)) {
    throw new HTTPException(403, { message: "Only whoever runs this Ferret can connect it to an address on its own network" });
  }
  const target = { url, key, allowLocal: admin };
  try {
    await bambuddy.printers(target);
    await bambuddy.spools(target);
  } catch (err) {
    throw refused(err);
  }
  const values = {
    url,
    webUrl: input.webUrl ? cleanUrl(input.webUrl) : null,
    keySealed: await v.files.seal(v.householdId, keyLabel(v.householdId), key),
    allowLocal: admin,
    lastError: null,
    failingSince: null,
  };
  await v.db
    .insert(bambuddyConnection)
    .values({ householdId: v.householdId, ...values, createdBy: v.userId })
    .onConflictDoUpdate({ target: bambuddyConnection.householdId, set: values });
  await logActivity(v, "bambuddy.connect", v.householdId, `Connected Bambuddy at ${new URL(url).host}`);
  await syncBambuddy(v.deps, v.files, v.householdId);
  return summary((await connectionRow(v))!);
}

/** Disconnects: the key goes, and what Ferret remembered of the printers and spools. The things stay. */
export async function disconnectBambuddy(v: Caller) {
  if (!(await connectionRow(v))) throw notFound("Bambuddy connection");
  await v.db.delete(filamentSpool).where(eq(filamentSpool.householdId, v.householdId));
  await v.db.delete(bambuddyPrinter).where(eq(bambuddyPrinter.householdId, v.householdId));
  await v.db.delete(bambuddyConnection).where(eq(bambuddyConnection.householdId, v.householdId));
  await logActivity(v, "bambuddy.disconnect", v.householdId, "Disconnected Bambuddy");
}

/** One household's sync: the printers, and what's left on each spool. Links and "don't ask" stay as they were. */
export async function syncBambuddy(deps: Pick<Deps, "db" | "bambuddy">, files: FileStore, householdId: string, now = new Date()) {
  const { db, bambuddy } = deps;
  if (!bambuddy) return;
  const row = await connectionRow({ db, householdId });
  if (!row) return;
  try {
    const target = await targetOf(files, row);
    const [printers, spools] = await Promise.all([bambuddy.printers(target), bambuddy.spools(target)]);
    for (const p of printers) {
      const values = { name: p.name.slice(0, 200), model: p.model?.slice(0, 200) ?? null, goneAt: null };
      await db.insert(bambuddyPrinter).values({ householdId, remoteId: p.id, ...values }).onConflictDoUpdate({ target: [bambuddyPrinter.householdId, bambuddyPrinter.remoteId], set: values });
    }
    const keys = new Set<string>();
    for (const s of spools) {
      const remoteKey = s.tag ? `tag:${s.tag}` : `id:${s.id}`;
      keys.add(remoteKey);
      const values = {
        brand: s.brand?.slice(0, 200) ?? null,
        material: s.material.slice(0, 200),
        color: s.color?.slice(0, 200) ?? null,
        colorHex: s.colorHex,
        gramsFull: s.gramsFull,
        gramsLeft: s.gramsLeft,
        printerRemoteId: s.printerId,
        goneAt: null,
      };
      await db.insert(filamentSpool).values({ householdId, remoteKey, ...values }).onConflictDoUpdate({ target: [filamentSpool.householdId, filamentSpool.remoteKey], set: values });
    }
    const listed = new Set(printers.map((p) => p.id));
    const goneSpools = (await db.select().from(filamentSpool).where(and(eq(filamentSpool.householdId, householdId), isNull(filamentSpool.goneAt)))).filter((s) => !keys.has(s.remoteKey));
    if (goneSpools.length) await db.update(filamentSpool).set({ goneAt: now, printerRemoteId: null }).where(and(eq(filamentSpool.householdId, householdId), inList(filamentSpool.id, goneSpools.map((s) => s.id))));
    const gonePrinters = (await db.select().from(bambuddyPrinter).where(and(eq(bambuddyPrinter.householdId, householdId), isNull(bambuddyPrinter.goneAt)))).filter((p) => !listed.has(p.remoteId));
    if (gonePrinters.length) await db.update(bambuddyPrinter).set({ goneAt: now }).where(and(eq(bambuddyPrinter.householdId, householdId), inList(bambuddyPrinter.id, gonePrinters.map((p) => p.id))));
    await db.update(bambuddyConnection).set({ lastSyncAt: now, lastError: null, failingSince: null }).where(eq(bambuddyConnection.householdId, householdId));
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await db.update(bambuddyConnection).set({ lastError: message.slice(0, 300), failingSince: row.failingSince ?? now }).where(eq(bambuddyConnection.householdId, householdId));
    if (!(err instanceof BambuddyError)) throw err;
  }
}

export function bambuddySyncJob(deps: Deps, files: FileStore): JobHandler {
  return async (payload) => {
    const householdId = (payload as { householdId?: string }).householdId;
    if (householdId) await syncBambuddy(deps, files, householdId);
  };
}

/** Every connected household, for the timer. */
export async function bambuddyHouseholds(db: Deps["db"]) {
  return (await db.select({ householdId: bambuddyConnection.householdId }).from(bambuddyConnection)).map((r) => r.householdId);
}

/** The connection's trouble for the bell: syncing has failed for a day. */
export async function bambuddyTrouble(v: Pick<Caller, "db" | "householdId">, now = Date.now()) {
  const row = await connectionRow(v);
  return row?.failingSince && now - row.failingSince.getTime() >= FAILING_MS ? (row.lastError ?? "Bambuddy couldn't be reached") : null;
}

// ── Which thing is it? ─────────────────────────────────────────────────────

/** "PLA Tough+, Black" and "PLA Tough+ — Black" are the same words. "+" stays: Tough+ isn't Tough. */
const words = (s: string | null | undefined) => (s ?? "").normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}+]+/gu, " ").trim();
const PACK = /\b(pack|bundle|\d+ colou?rs)\b/;

type Thing = { id: string; name: string; brand: string | null; model: string | null; customFields: Record<string, unknown> | null };

/** Things that could be one of these materials: the material is in the name or in its details. */
async function filamentThings(v: Caller, materials: string[]): Promise<Thing[]> {
  // The first word ("PLA") finds them however the rest is written; spoolMatches decides.
  const first = [...new Set(materials.map((m) => words(m).split(" ")[0]!).filter(Boolean))].slice(0, 20);
  if (!first.length) return [];
  return v.db
    .select({ id: item.id, name: item.name, brand: item.brand, model: item.model, customFields: item.customFields })
    .from(item)
    .where(and(itemScope(v), eq(item.wanted, false), or(...first.flatMap((w) => [sql`instr(lower(${item.name}), ${w}) > 0`, sql`instr(lower(${item.customFields}), ${w}) > 0`]))))
    .orderBy(asc(item.createdAt)) as Promise<Thing[]>;
}

/** The things a spool may be: the same filament in the same colour (`sure`), else packs of that filament. */
export function spoolMatches(s: { brand: string | null; material: string; color: string | null }, things: Thing[]) {
  const material = words(s.material);
  const color = words(s.color);
  const sure: FilamentSpool["suggestions"] = [];
  const packs: FilamentSpool["suggestions"] = [];
  for (const t of things) {
    // Another maker's isn't it. (Receipts sometimes give the filament's own name as the brand: that says nothing.)
    const brand = words(t.brand);
    if (s.brand && brand && brand !== words(s.brand) && !` ${material} `.includes(` ${brand} `)) continue;
    const name = words(t.name);
    const fields = t.customFields ?? {};
    const itsMaterial = words(typeof fields.material === "string" ? fields.material : "");
    const itsColor = words(typeof fields.color === "string" ? fields.color : "");
    const sameMaterial = itsMaterial ? itsMaterial === material : ` ${name} `.includes(` ${material} `);
    if (!sameMaterial) continue;
    // From the name, the colour is what follows the material, to the end: "Black" isn't "Black Walnut".
    const sameColor = Boolean(color) && (itsColor ? itsColor === color : ` ${name}`.endsWith(` ${material} ${color}`));
    if (sameColor) sure.push({ id: t.id, name: t.name, sure: true, pack: false });
    else if (PACK.test(`${name} ${itsColor} ${words(String(fields.form ?? ""))}`)) packs.push({ id: t.id, name: t.name, sure: false, pack: true });
  }
  return (sure.length ? sure : packs).slice(0, 5);
}

async function namesOf(v: Caller, ids: (string | null)[]) {
  const wanted = [...new Set(ids.filter((id): id is string => Boolean(id)))];
  if (!wanted.length) return new Map<string, { id: string; name: string }>();
  const rows = await v.db.select({ id: item.id, name: item.name }).from(item).where(and(itemScope(v, { gone: "include" }), inList(item.id, wanted)));
  return new Map(rows.map((r) => [r.id, r]));
}

async function shownSpools(v: Caller, rows: SpoolRow[], suggest: boolean): Promise<FilamentSpool[]> {
  const [names, printers] = await Promise.all([
    namesOf(v, rows.map((r) => r.itemId)),
    v.db.select().from(bambuddyPrinter).where(eq(bambuddyPrinter.householdId, v.householdId)),
  ]);
  const open = suggest ? rows.filter((r) => !r.dismissedAt && !(r.itemId && names.has(r.itemId))) : [];
  const things = open.length ? await filamentThings(v, open.map((r) => r.material)) : [];
  return rows.map((r) => ({
    id: r.id,
    brand: r.brand,
    material: r.material,
    color: r.color,
    colorHex: r.colorHex,
    gramsLeft: r.gramsLeft,
    gramsFull: r.gramsFull,
    printer: printers.find((p) => p.remoteId === r.printerRemoteId)?.name ?? null,
    item: r.itemId ? (names.get(r.itemId) ?? null) : null,
    suggestions: open.includes(r) ? spoolMatches(r, things) : [],
    dismissed: Boolean(r.dismissedAt),
  }));
}

export async function listSpools(v: Caller) {
  const rows = await v.db
    .select()
    .from(filamentSpool)
    .where(and(eq(filamentSpool.householdId, v.householdId), isNull(filamentSpool.goneAt)))
    .orderBy(asc(filamentSpool.material), asc(filamentSpool.color), asc(filamentSpool.createdAt));
  return shownSpools(v, rows, true);
}

async function shownPrinters(v: Manager, conn: Row, rows: PrinterRow[], suggest: boolean): Promise<BambuddyPrinter[]> {
  const names = await namesOf(v, rows.map((r) => r.itemId));
  const target = await targetOf(v.files, conn);
  const base = conn.webUrl ?? conn.url;
  return Promise.all(
    rows.map(async (r) => {
      const linked = r.itemId ? (names.get(r.itemId) ?? null) : null;
      return {
        id: r.id,
        name: r.name,
        model: r.model,
        item: linked,
        suggestions: suggest && !linked ? await printerMatches(v, r) : [],
        // One printer (or Bambuddy) not answering leaves the rest of the page as it is.
        status: await available(v.deps).status(target, r.remoteId).catch((err) => {
          if (err instanceof BambuddyError) return null;
          throw err;
        }),
        url: `${base}/`,
        cameraUrl: `${base}/camera/${r.remoteId}`,
      };
    }),
  );
}

/** Things with the printer's own name, else its model, that no other printer is linked to. */
async function printerMatches(v: Caller, p: PrinterRow) {
  const has = (value: string) => or(sql`instr(lower(${item.name}), ${value.toLowerCase()}) > 0`, sql`lower(coalesce(${item.model}, '')) = ${value.toLowerCase()}`);
  const taken = new Set((await v.db.select({ itemId: bambuddyPrinter.itemId }).from(bambuddyPrinter).where(and(eq(bambuddyPrinter.householdId, v.householdId), isNotNull(bambuddyPrinter.itemId)))).map((r) => r.itemId));
  const find = async (value: string) =>
    (await v.db.select({ id: item.id, name: item.name, model: item.model }).from(item).where(and(itemScope(v), eq(item.wanted, false), has(value))).orderBy(asc(item.createdAt)).limit(200)).filter((i) => !taken.has(i.id));
  const named = await find(p.name);
  if (named.length || !p.model) return named.slice(0, 3).map(({ id, name }) => ({ id, name }));
  // "H3C" is also in the names of its spare parts: a thing whose model it is, or that says it's a printer.
  const model = p.model.toLowerCase();
  return (await find(p.model)).filter((i) => i.model?.toLowerCase() === model || /printer/i.test(i.name)).slice(0, 3).map(({ id, name }) => ({ id, name }));
}

export async function listPrinters(v: Manager) {
  const conn = await connectionRow(v);
  if (!conn) return [];
  const rows = await v.db.select().from(bambuddyPrinter).where(and(eq(bambuddyPrinter.householdId, v.householdId), isNull(bambuddyPrinter.goneAt))).orderBy(asc(bambuddyPrinter.name));
  return shownPrinters(v, conn, rows, true);
}

/** What Bambuddy knows about one thing: the printer it is, or the spools of it. */
export async function itemBambuddy(v: Manager, itemId: string): Promise<ItemBambuddy> {
  const [target] = await v.db.select({ id: item.id }).from(item).where(and(eq(item.id, itemId), itemScope(v, { gone: "include" })));
  if (!target) throw notFound("Item");
  const conn = await connectionRow(v);
  if (!conn) return { printer: null, spools: [], lastSyncAt: null };
  const [printers, spools] = await Promise.all([
    v.db.select().from(bambuddyPrinter).where(and(eq(bambuddyPrinter.householdId, v.householdId), eq(bambuddyPrinter.itemId, itemId), isNull(bambuddyPrinter.goneAt))),
    v.db.select().from(filamentSpool).where(and(eq(filamentSpool.householdId, v.householdId), eq(filamentSpool.itemId, itemId), isNull(filamentSpool.goneAt))).orderBy(asc(filamentSpool.gramsLeft)),
  ]);
  return {
    printer: (await shownPrinters(v, conn, printers.slice(0, 1), false))[0] ?? null,
    spools: await shownSpools(v, spools, false),
    lastSyncAt: conn.lastSyncAt?.toISOString() ?? null,
  };
}

async function printerRow(v: Caller, id: string) {
  const [row] = await v.db.select().from(bambuddyPrinter).where(and(eq(bambuddyPrinter.id, id), eq(bambuddyPrinter.householdId, v.householdId)));
  if (!row) throw notFound("Printer");
  return row;
}
async function spoolRow(v: Caller, id: string) {
  const [row] = await v.db.select().from(filamentSpool).where(and(eq(filamentSpool.id, id), eq(filamentSpool.householdId, v.householdId)));
  if (!row) throw notFound("Spool");
  return row;
}
async function ownThing(v: Caller, id: string) {
  const [row] = await v.db.select({ id: item.id, name: item.name }).from(item).where(and(eq(item.id, id), itemScope(v)));
  if (!row) throw notFound("Item");
  return row;
}

/** Says which thing a printer is. A thing is one printer: another linked to it lets go. */
export async function linkPrinter(v: Caller, id: string, itemId: string | null) {
  const row = await printerRow(v, id);
  const thing = itemId ? await ownThing(v, itemId) : null;
  if (thing) await v.db.update(bambuddyPrinter).set({ itemId: null }).where(and(eq(bambuddyPrinter.householdId, v.householdId), eq(bambuddyPrinter.itemId, thing.id)));
  await v.db.update(bambuddyPrinter).set({ itemId: thing?.id ?? null }).where(and(eq(bambuddyPrinter.id, row.id), eq(bambuddyPrinter.householdId, v.householdId)));
  if (thing) await logActivity(v, "bambuddy.link", thing.id, `Linked ${thing.name} to the printer ${row.name}`, thing.id);
}

/** Says which thing a spool is one of. */
export async function linkSpool(v: Caller, id: string, itemId: string | null) {
  const row = await spoolRow(v, id);
  const thing = itemId ? await ownThing(v, itemId) : null;
  await v.db.update(filamentSpool).set({ itemId: thing?.id ?? null, dismissedAt: null }).where(and(eq(filamentSpool.id, row.id), eq(filamentSpool.householdId, v.householdId)));
  if (thing) await logActivity(v, "bambuddy.link", thing.id, `Linked ${thing.name} to a spool in Bambuddy`, thing.id);
}

export async function dismissSpool(v: Caller, id: string, dismissed: boolean) {
  const row = await spoolRow(v, id);
  await v.db.update(filamentSpool).set({ dismissedAt: dismissed ? new Date() : null }).where(and(eq(filamentSpool.id, row.id), eq(filamentSpool.householdId, v.householdId)));
}

/** A new thing: the schema takes only the app's own origins from clients; this one is the server's to set. */
async function make(v: Caller, fields: Record<string, unknown>) {
  const parsed = itemInput.parse(fields);
  const made = await createItem(v, { ...parsed, origin: "bambuddy" as unknown as typeof parsed.origin });
  return { id: made.id, name: made.name };
}

export async function addPrinter(v: Caller, id: string) {
  const row = await printerRow(v, id);
  if ((await namesOf(v, [row.itemId])).size) throw new HTTPException(409, { message: "That printer is already one of your things" });
  // Bambuddy runs Bambu Lab's printers; the name is the one the household gave it.
  const made = await make(v, { name: row.name, brand: "Bambu Lab", model: row.model });
  await linkPrinter(v, id, made.id);
  return made;
}

/** The collection most of the household's linked spools are in: where a new one belongs too. */
async function filamentCollection(v: Caller) {
  const rows = await v.db
    .select({ id: collection.id, templateId: collection.templateId })
    .from(filamentSpool)
    .innerJoin(item, eq(item.id, filamentSpool.itemId))
    .innerJoin(collection, eq(collection.id, item.collectionId))
    .where(and(eq(filamentSpool.householdId, v.householdId), eq(collection.householdId, v.householdId), itemScope(v), isNull(collection.deletedAt)));
  const count = new Map<string, number>();
  for (const r of rows) count.set(r.id, (count.get(r.id) ?? 0) + 1);
  return rows.sort((a, b) => count.get(b.id)! - count.get(a.id)!)[0] ?? null;
}

export async function addSpool(v: Caller, id: string) {
  const row = await spoolRow(v, id);
  if ((await namesOf(v, [row.itemId])).size) throw new HTTPException(409, { message: "That spool is already one of your things" });
  const home = await filamentCollection(v);
  const [template] = home?.templateId ? await v.db.select({ fields: itemTemplate.fields }).from(itemTemplate).where(and(eq(itemTemplate.id, home.templateId), eq(itemTemplate.householdId, v.householdId))) : [];
  const known: Record<string, string | null> = { material: row.material, color: row.color };
  const customFields = Object.fromEntries((template?.fields ?? []).flatMap((f) => (known[f.key] ? [[f.key, known[f.key]!]] : [])));
  const made = await make(v, {
    name: [row.material, row.color].filter(Boolean).join(", ").slice(0, 200),
    brand: row.brand,
    ...(home && { collectionId: home.id }),
    ...(Object.keys(customFields).length && { customFields }),
  });
  await linkSpool(v, id, made.id);
  return made;
}

/** The printer's camera, now. */
export async function printerPicture(v: Manager, id: string) {
  const row = await printerRow(v, id);
  const target = await targetOf(v.files, await connected(v));
  try {
    return await available(v.deps).picture(target, row.remoteId);
  } catch (err) {
    throw refused(err);
  }
}

export async function syncNow(v: Manager) {
  await connected(v);
  available(v.deps);
  await syncBambuddy(v.deps, v.files, v.householdId);
  return summary(await connected(v));
}
