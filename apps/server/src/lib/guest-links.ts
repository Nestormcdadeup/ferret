/**
 * Guest links: a QR code on a cabinet that shows whoever scans it what's in there — no account, no session, read-only.
 * As many as a household likes, each with a name and one area: a place (and everything inside it), a box, a
 * collection (what's owned of it, wherever it's kept), or everything. Made by owners and admins (a real sign-in). Unlike share links (lib/shares.ts) they don't run out — they're
 * printed — but each can be turned off and on again, or given a new code (the old one stops at once).
 *
 * **A guest sees a thing's name, its photo, where it is and its note for guests (`guestNote`, written for them; `notes` never),
 * and nothing else** — but for the details the link's maker ticked (how many, brand, model, and for a collection its
 * template's fields; none to start with). So:
 * - `GuestView` is built field by field, never from an ItemListing: a new item field can't end up in it.
 * - Searching happens in the guest's browser, over what's already on the page. A search here would also match notes and
 *   serial numbers, and so tell a guest about them.
 * - Photos are the small copy of one photo a thing: an original can say where it was taken. Which one is `picturesOf`:
 *   never one that was read as a receipt or a serial number label.
 * - Things marked `hiddenFromGuests`, and whatever is inside a hidden box, are left out; so are gone and wanted things, and what
 *   nobody has named yet.
 *
 * **Labels** (`guestLink.labels`, off unless switched on): someone signed out who scans the QR label on a box, a thing or a
 * place that such a link covers sees that one, and what's inside it — never the rest of the link's area. A label's code is
 * short enough to guess, so every label that doesn't open answers alike (made up, blank, hidden or not covered), and an
 * address that keeps missing has to wait (`labelMissed`).
 */
import type { CategoryField, GuestAccess, GuestLinkInput, GuestLinkPatch, GuestLinkSummary, GuestView, LocationNode } from "@ferret/shared";
import { and, eq, inArray, isNotNull, isNull, like, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { attachment, collection, guestLink, item, label, location, property, rateLimit, user } from "../db/schema";
import { categoryInfo } from "./catalog";
import type { FileStore } from "./files";
import { householdLocale } from "./household-time";
import { inOrder, locationTree, type Caller, descendants, insideOf, itemScope, listLocations, logActivity, notFound } from "./inventory";
import { normalizeCode } from "./labels";
import { openLoansFor } from "./loans";
import { PHOTO_ORDER } from "./photo-order";
import { featureOn, requireFeature } from "./plan";
import { hashToken, newToken } from "./shares";
import { inList } from "./sql";
import { listTemplates } from "./templates";

type Row = typeof guestLink.$inferSelect;
const sealLabel = (id: string) => `guest:${id}`;

const thing = { id: item.id, name: item.name, locationId: item.locationId, containerItemId: item.containerItemId, collectionId: item.collectionId, hidden: item.hiddenFromGuests, awaySince: item.awaySince, missingSince: item.missingSince };

// ── Managing them ───────────────────────────────────────────────────────────

/** What a link shows, by name — null when that place, box or collection is no longer there. */
async function areaOf(v: Caller, r: Pick<Row, "locationId" | "itemId" | "collectionId" | "everything">): Promise<GuestLinkSummary["area"]> {
  if (r.everything) return { kind: "everything" };
  if (r.locationId) {
    const [l] = await v.db.select({ id: location.id, name: location.name }).from(location).where(and(eq(location.id, r.locationId), eq(location.householdId, v.householdId), isNull(location.deletedAt)));
    return l ? { kind: "place", ...l } : null;
  }
  if (r.collectionId) {
    const [c] = await v.db.select({ id: collection.id, name: collection.name }).from(collection).where(and(eq(collection.id, r.collectionId), eq(collection.householdId, v.householdId), isNull(collection.deletedAt)));
    return c ? { kind: "collection", ...c } : null;
  }
  if (!r.itemId) return null;
  const [box] = await v.db.select({ id: item.id, name: item.name }).from(item).where(and(eq(item.id, r.itemId), eq(item.isContainer, true), itemScope(v)));
  return box ? { kind: "box", ...box } : null;
}

async function summary(v: Caller, files: FileStore, r: Row, by: string | null): Promise<GuestLinkSummary> {
  return {
    id: r.id,
    name: r.name,
    area: await areaOf(v, r),
    details: r.details ?? [],
    labels: r.labels,
    on: r.on,
    token: await files.open(v.householdId, sealLabel(r.id), r.tokenSealed),
    createdAt: r.createdAt.toISOString(),
    createdBy: by,
    views: r.views,
    lastViewedAt: r.lastViewedAt?.toISOString() ?? null,
  };
}

const linkIn = (v: Caller, id: string) => and(eq(guestLink.id, id), eq(guestLink.householdId, v.householdId));

async function linkOf(v: Caller, files: FileStore, id: string) {
  const [row] = await v.db.select({ g: guestLink, by: user.name }).from(guestLink).leftJoin(user, eq(user.id, guestLink.createdBy)).where(linkIn(v, id));
  if (!row) throw notFound("Guest link");
  return summary(v, files, row.g, row.by);
}

export async function listGuestLinks(v: Caller, files: FileStore) {
  const rows = await v.db
    .select({ g: guestLink, by: user.name })
    .from(guestLink)
    .leftJoin(user, eq(user.id, guestLink.createdBy))
    .where(eq(guestLink.householdId, v.householdId))
    .orderBy(guestLink.name);
  return Promise.all(rows.map(({ g, by }) => summary(v, files, g, by)));
}

/** A template's fields are a collection's to show; how many, brand and model are any link's. */
const detailsFor = (collectionId: string | null, details: string[]) => (collectionId ? details : details.filter((d) => !d.startsWith("field:")));

export async function createGuestLink(v: Caller, files: FileStore, input: GuestLinkInput) {
  await requireFeature(v, "shareLinks");
  const area = { everything: input.everything === true, locationId: input.locationId ?? null, itemId: input.itemId ?? null, collectionId: input.collectionId ?? null };
  if (!(await areaOf(v, area))) throw notFound(area.itemId ? "Box" : area.collectionId ? "Collection" : "Place");
  const id = crypto.randomUUID();
  const token = newToken();
  await v.db.insert(guestLink).values({
    id,
    householdId: v.householdId,
    name: input.name,
    ...area,
    details: detailsFor(area.collectionId, input.details ?? []),
    labels: !area.collectionId && input.labels === true,
    tokenHash: await hashToken(token),
    tokenSealed: await files.seal(v.householdId, sealLabel(id), token),
    createdBy: v.userId,
  });
  await logActivity(v, "guest.create", id, `Made a guest link: ${input.name}`);
  return linkOf(v, files, id);
}

/** Rename it, change what a collection's shows, or turn it off and on: the printed code stays good. */
export async function updateGuestLink(v: Caller, files: FileStore, id: string, input: GuestLinkPatch) {
  const [was] = await v.db.select().from(guestLink).where(linkIn(v, id));
  if (!was) throw notFound("Guest link");
  if (input.on && !was.on) await requireFeature(v, "shareLinks");
  await v.db.update(guestLink).set({ name: input.name ?? was.name, on: input.on ?? was.on, details: detailsFor(was.collectionId, input.details ?? was.details ?? []), labels: !was.collectionId && (input.labels ?? was.labels) }).where(linkIn(v, id));
  if (input.labels !== undefined && !was.collectionId && input.labels !== was.labels) await logActivity(v, "guest.update", id, `Turned ${input.labels ? "on" : "off"} labels for guests: ${input.name ?? was.name}`);
  if (input.on !== undefined && input.on !== was.on) await logActivity(v, "guest.update", id, `Turned ${input.on ? "on" : "off"} a guest link: ${input.name ?? was.name}`);
  return linkOf(v, files, id);
}

/** A new code: every printed copy of the old one stops working now. */
export async function replaceGuestLink(v: Caller, files: FileStore, id: string) {
  const token = newToken();
  const [row] = await v.db
    .update(guestLink)
    .set({ tokenHash: await hashToken(token), tokenSealed: await files.seal(v.householdId, sealLabel(id), token) })
    .where(linkIn(v, id))
    .returning();
  if (!row) throw notFound("Guest link");
  await logActivity(v, "guest.replace", id, `Gave a guest link a new code: ${row.name}`);
  return linkOf(v, files, id);
}

export async function deleteGuestLink(v: Caller, id: string) {
  const [row] = await v.db.delete(guestLink).where(linkIn(v, id)).returning({ name: guestLink.name });
  if (!row) throw notFound("Guest link");
  await logActivity(v, "guest.delete", id, `Removed a guest link: ${row.name}`);
}

/** The details a collection's link can show: the fields of its template, and of its things' templates and categories. */
export async function guestDetailFields(v: Caller, collectionId: string): Promise<CategoryField[]> {
  const [c] = await v.db.select({ templateId: collection.templateId }).from(collection).where(and(eq(collection.id, collectionId), eq(collection.householdId, v.householdId), isNull(collection.deletedAt)));
  if (!c) throw notFound("Collection");
  const [kinds, templates, categories] = await Promise.all([
    v.db.selectDistinct({ templateId: item.templateId, categoryId: item.categoryId }).from(item).where(and(itemScope(v), eq(item.collectionId, collectionId))),
    listTemplates(v),
    categoryInfo(v),
  ]);
  const templateIds = [c.templateId, ...kinds.map((k) => k.templateId)];
  const all = [
    ...templateIds.flatMap((id) => templates.find((tpl) => tpl.id === id)?.fields ?? []),
    ...kinds.flatMap((k) => (k.categoryId ? (categories.get(k.categoryId)?.fields ?? []) : [])),
  ];
  return [...new Map(all.reverse().map((f) => [f.key, f])).values()].reverse(); // the first of each key
}

// ── What's in reach of one ──────────────────────────────────────────────────

/** A place and the ones it's inside, innermost first. */
async function placesAbove(v: Caller, locationId: string | null) {
  if (!locationId) return [];
  const byId = new Map((await listLocations(v)).map((l) => [l.id, l]));
  const ids: string[] = [];
  for (let at = byId.get(locationId); at && !ids.includes(at.id); at = at.parentId ? byId.get(at.parentId) : undefined) ids.push(at.id);
  return ids;
}

type Box = { id: string; name: string; hidden: boolean; containerItemId: string | null; gone: boolean };
const boxFields = { id: item.id, name: item.name, hidden: item.hiddenFromGuests, containerItemId: item.containerItemId, gone: sql<boolean>`${item.disposition} is not null`.mapWith(Boolean) };

/**
 * The boxes a thing is in, innermost first — sold and lost ones too: what was in a hidden safe stays hidden until it's
 * put somewhere else. (Only the ones still here are shown, or lead to a link: `here`.)
 */
async function boxesAbove(v: Caller, containerItemId: string | null) {
  const boxes: Box[] = [];
  for (let id = containerItemId; id && !boxes.some((b) => b.id === id); ) {
    const [box] = await v.db.select(boxFields).from(item).where(and(eq(item.id, id), itemScope(v, { gone: "include" })));
    if (!box) break;
    boxes.push(box);
    id = box.containerItemId;
  }
  return boxes;
}
/** The boxes up to the first that's gone. */
const here = <T extends { gone: boolean }>(boxes: T[]) => boxes.slice(0, [...boxes, { gone: true }].findIndex((b) => b.gone));

const covers = (g: Pick<Row, "everything" | "locationId" | "itemId" | "collectionId">, placeIds: string[], boxIds: string[], collectionId: string | null) =>
  g.everything || (g.collectionId != null && g.collectionId === collectionId) || (g.locationId != null && placeIds.includes(g.locationId)) || (g.itemId != null && boxIds.includes(g.itemId));

/**
 * Whether guests can see a thing, and through which links (its page says so) — or, for a box, a place or a collection, what's in it.
 * Names only: the links themselves are for owners and admins.
 */
export async function guestAccess(v: Caller, target: Target): Promise<GuestAccess> {
  const { links, hidden, hiddenIn } = await linksOver(v, target);
  return { links: await Promise.all(links.map(async (g) => ({ id: g.id, name: g.name, area: await areaOf(v, g) }))), hidden, hiddenIn };
}

type Target = { itemId: string } | { locationId: string } | { collectionId: string };

/** The links that are on and cover it, and whether it's hidden all the same. */
async function linksOver(v: Caller, target: Target): Promise<{ links: Row[]; hidden: boolean; hiddenIn: GuestAccess["hiddenIn"] }> {
  const none = { links: [], hidden: false, hiddenIn: null };
  let placeIds: string[] = [];
  let collectionId: string | null = null;
  let boxIds: string[] = [];
  let hidden = false;
  let hiddenIn: GuestAccess["hiddenIn"] = null;
  if ("itemId" in target) {
    const [it] = await v.db.select({ ...thing, isContainer: item.isContainer, disposition: item.disposition, wanted: item.wanted }).from(item).where(and(eq(item.id, target.itemId), itemScope(v, { gone: "include" })));
    if (!it) throw notFound("Item");
    hidden = it.hidden;
    if (it.disposition || it.wanted) return { ...none, hidden };
    const boxes = await boxesAbove(v, it.containerItemId);
    const by = boxes.find((b) => b.hidden);
    hiddenIn = by ? { id: by.id, name: by.name } : null;
    // A box's own link shows what's in it.
    boxIds = [...(it.isContainer ? [it.id] : []), ...here(boxes).map((b) => b.id)];
    placeIds = await placesAbove(v, it.locationId);
    collectionId = it.collectionId;
  } else if ("collectionId" in target) {
    if (!(await areaOf(v, { everything: false, locationId: null, itemId: null, collectionId: target.collectionId }))) throw notFound("Collection");
    collectionId = target.collectionId;
  } else {
    placeIds = await placesAbove(v, target.locationId);
    if (!placeIds.length) throw notFound("Location");
  }
  if (!(await featureOn(v, "shareLinks"))) return { links: [], hidden, hiddenIn };
  const links = await v.db.select().from(guestLink).where(and(eq(guestLink.householdId, v.householdId), eq(guestLink.on, true))).orderBy(guestLink.name);
  return { links: links.filter((g) => covers(g, placeIds, boxIds, collectionId)), hidden, hiddenIn };
}

/** What only paper and labels have: a photo the AI read any of these from isn't a picture of the thing. */
const ON_PAPER = ["serialNumber", "purchasePriceCents", "purchaseDate", "returnBy", "returnDays", "warrantyMonths", "orderNumber", "invoiceNumber", "lines"] as const;

/** The photo guests see of each thing: its first (PHOTO_ORDER) with a small copy that isn't of a receipt or a label. */
async function picturesOf(v: Caller, itemIds: string[]) {
  const pictures = new Map<string, { id: string; key: string }>();
  if (!itemIds.length) return pictures;
  const photos = await v.db
    .select({ id: attachment.id, itemId: attachment.itemId, key: attachment.thumbnailKey, read: attachment.analysis })
    .from(attachment)
    .where(and(eq(attachment.householdId, v.householdId), inList(attachment.itemId, itemIds), eq(attachment.kind, "photo"), isNull(attachment.deletedAt)))
    .orderBy(...PHOTO_ORDER);
  for (const p of photos) {
    if (!p.itemId || !p.key || pictures.has(p.itemId) || ON_PAPER.some((k) => p.read?.suggestions?.[k] != null)) continue;
    pictures.set(p.itemId, { id: p.id, key: p.key });
  }
  return pictures;
}

/** A thing nobody has named yet: Ferret knows it by exactly this. */
const PLACEHOLDER = "New item";

// ── Opening one (no account) ────────────────────────────────────────────────

/** The link for a token, in its household — or why it doesn't open. */
export async function openGuestLink(deps: Caller["deps"], token: string) {
  const gone = () => new HTTPException(404, { message: "This code doesn't work any more" });
  if (!/^[\w-]{20,100}$/.test(token)) throw gone();
  const [link] = await deps.db.select().from(guestLink).where(eq(guestLink.tokenHash, await hashToken(token)));
  if (!link) throw gone();
  const off = () => new HTTPException(410, { message: "This code is turned off right now" });
  if (!link.on || !(await featureOn({ deps, householdId: link.householdId }, "shareLinks"))) throw off();
  const v: Caller = { deps, db: deps.db, householdId: link.householdId, userId: link.createdBy ?? "", ...(await householdLocale(deps.db, link.householdId)), via: "web" };
  if (!(await areaOf(v, link))) throw gone(); // the place, box or collection was removed
  return { link, v };
}

/** A link, or the part of one a label shows: `single`, for a label on one thing that isn't a box. */
type Shown = Row & { single?: boolean };

/** What a QR label shows someone signed out: its box, thing or place, when a link with labels on covers it — else null. */
export async function openGuestLabel(deps: Caller["deps"], code: string): Promise<{ link: Shown; v: Caller } | null> {
  const { db } = deps;
  const [tag] = await db.select().from(label).where(eq(label.code, normalizeCode(code)));
  if (!tag || (!tag.itemId && !tag.locationId)) return null;
  const at: Caller = { deps, db, householdId: tag.householdId, userId: "", ...(await householdLocale(db, tag.householdId)), via: "web" };
  const target = tag.itemId ? { itemId: tag.itemId } : { locationId: tag.locationId! };
  const over = await linksOver(at, target).catch((err) => {
    if (err instanceof HTTPException && err.status === 404) return null; // what it was on is gone
    throw err;
  });
  const link = over && !over.hidden && !over.hiddenIn ? over.links.find((g) => g.labels) : undefined;
  if (!link) return null;
  const [on] = tag.itemId
    ? await db.select({ name: item.name, box: item.isContainer }).from(item).where(and(eq(item.id, tag.itemId), itemScope(at)))
    : await db.select({ name: location.name, box: sql<boolean>`1` }).from(location).where(and(eq(location.id, tag.locationId!), eq(location.householdId, tag.householdId), isNull(location.deletedAt)));
  if (!on || on.name === PLACEHOLDER) return null;
  // Only this one: what else the link covers isn't the label's to show.
  return {
    v: { ...at, userId: link.createdBy ?? "" },
    link: { ...link, name: on.name, everything: false, collectionId: null, details: detailsFor(null, link.details ?? []), itemId: tag.itemId, locationId: tag.itemId ? null : tag.locationId, single: !on.box },
  };
}

/** Labels that opened nothing, from one address: this many in this long, and it waits. */
const MISSES = 20;
const MISS_WINDOW_MS = 10 * 60 * 1000;
const missKey = async (address: string | null) => `guest-label:${await hashToken(address ?? "unknown")}`;

/** Whether an address has to wait before trying another label. */
export async function labelsBlocked(db: Caller["db"], address: string | null, now = Date.now()) {
  const [row] = await db.select().from(rateLimit).where(eq(rateLimit.key, await missKey(address)));
  return Boolean(row && row.count >= MISSES && now - row.lastRequest < MISS_WINDOW_MS);
}

/** Counts a label that opened nothing (kept beside the sign-in limits; `lastRequest` is when this count began). */
export async function labelMissed(db: Caller["db"], address: string | null, now = Date.now()) {
  const over = sql`${rateLimit.lastRequest} <= ${now - MISS_WINDOW_MS}`;
  await db.delete(rateLimit).where(and(like(rateLimit.key, "guest-label:%"), over)); // old counts, everyone's
  await db
    .insert(rateLimit)
    .values({ id: crypto.randomUUID(), key: await missKey(address), count: 1, lastRequest: now })
    .onConflictDoUpdate({ target: rateLimit.key, set: { count: sql`${rateLimit.count} + 1` } });
}

/** On a box's own page: the boxes inside it, not it or what it's in. On a label for one thing: none, that's not the label's to say. */
const within = (boxes: Box[], g: Shown) => {
  if (!g.itemId) return boxes;
  const at = boxes.findIndex((b) => b.id === g.itemId);
  return g.single || at < 0 ? [] : boxes.slice(0, at);
};

/** The things in a link's area that guests may see. */
async function thingsShown(v: Caller, g: Shown) {
  const where = [itemScope(v)];
  const orders = new Map<string, string[]>(); // boxes and places someone arranged
  if (g.locationId) where.push(inList(item.locationId, await descendants(v, g.locationId)));
  if (g.itemId) {
    const [box] = await v.db.select({ ...thing, order: item.contentsOrder }).from(item).where(and(eq(item.id, g.itemId), itemScope(v)));
    if (!box || box.hidden || (await boxesAbove(v, box.containerItemId)).some((b) => b.hidden)) return [];
    if (box.order) orders.set(box.id, box.order);
    where.push(g.single ? eq(item.id, g.itemId) : inList(item.id, await insideOf(v, g.itemId)));
  }
  if (g.collectionId) where.push(eq(item.collectionId, g.collectionId));
  const rows = await v.db
    .select({ ...thing, isContainer: item.isContainer, containerType: item.containerType, containerIcon: item.containerIcon, guestNote: item.guestNote, order: item.contentsOrder, quantity: item.quantity, brand: item.brand, model: item.model, customFields: item.customFields })
    .from(item)
    .where(and(...where))
    // A collection in its own order (volumes), then by name.
    .orderBy(...(g.collectionId ? [sql`${item.collectionNumber} is null`, item.collectionNumber] : []), sql`${item.name} collate nocase`);
  // The boxes they're in, wherever those are: a collection's things are in boxes that aren't part of it, and a gone one
  // still hides what was in it.
  const holders = v.db.select({ id: item.containerItemId }).from(item).where(and(eq(item.householdId, v.householdId), isNotNull(item.containerItemId)));
  const byId = new Map((await v.db.select(boxFields).from(item).where(and(itemScope(v, { gone: "include" }), inArray(item.id, holders)))).map((b) => [b.id, b]));
  const boxesOf = (r: (typeof rows)[number]) => {
    const boxes: Box[] = [];
    for (let at = byId.get(r.containerItemId ?? ""); at && !boxes.includes(at); at = byId.get(at.containerItemId ?? "")) boxes.push(at);
    return boxes;
  };
  if (!g.collectionId) {
    // An arranged box's or place's things, in its order, in the spots they have between them in the list by name.
    for (const r of rows) if (r.order) orders.set(r.id, r.order);
    if (!g.itemId) for (const l of await listLocations(v)) if (l.contentsOrder) orders.set(l.id, l.contentsOrder);
    for (const [holder, order] of orders) {
      const spots = rows.flatMap((r, i) => ((r.containerItemId ?? r.locationId) === holder ? [i] : []));
      const sorted = inOrder(spots.map((i) => rows[i]!), order);
      spots.forEach((i, n) => (rows[i] = sorted[n]!));
    }
  }
  return rows
    .map((r) => ({ ...r, boxes: boxesOf(r) }))
    .filter((r) => !r.hidden && r.name !== PLACEHOLDER && !r.boxes.some((b) => b.hidden))
    .map((r) => ({ ...r, boxes: within(here(r.boxes), g) }));
}

/** What the link shows now. Counts the opening. */
export async function guestView(v: Caller, g: Shown): Promise<GuestView> {
  const things = await thingsShown(v, g);
  const ids = things.map((r) => r.id);
  const [pictures, places, properties, loans, area, fields] = await Promise.all([
    picturesOf(v, ids),
    listLocations(v),
    v.db.select({ id: property.id, name: property.name }).from(property).where(and(eq(property.householdId, v.householdId), isNull(property.deletedAt))),
    ids.length ? openLoansFor(v, ids) : new Map<string, { direction: string }>(),
    areaOf(v, g),
    g.collectionId ? guestDetailFields(v, g.collectionId) : [],
  ]);
  // The box this is the page of isn't among the things in it: its note for guests ("Lock it after") goes at the top.
  const [box] = g.itemId && !g.single ? await v.db.select(boxFields).from(item).where(and(eq(item.id, g.itemId), itemScope(v))) : [];
  const [noted] = box && !box.hidden && !(await boxesAbove(v, box.containerItemId)).some((b) => b.hidden) ? await v.db.select({ note: item.guestNote }).from(item).where(eq(item.id, box.id)) : [];

  // Where it is, from the link's area inwards: on the garage's page, "Cabinet › Drawer 2 › Red box".
  const placeById = new Map(places.map((l) => [l.id, l]));
  const propertyName = new Map(properties.map((p) => [p.id, p.name]));
  const pathTo = (locationId: string | null) => {
    const names: string[] = [];
    const seen = new Set<string>();
    let at = placeById.get(locationId ?? "");
    while (at && at.id !== g.locationId && !seen.has(at.id)) {
      seen.add(at.id);
      names.unshift(at.name);
      if (!at.parentId && (g.everything || g.collectionId) && properties.length > 1) names.unshift(propertyName.get(at.propertyId) ?? "");
      at = placeById.get(at.parentId ?? "");
    }
    return names.filter(Boolean);
  };
  // Level by level: each thing is in the nearest box guests see, else its place; a place is in the one around it.
  const shown = new Set(ids);
  const levels = new Map<string, NonNullable<GuestView["places"]>[number]>();
  const placeIn = (locationId: string | null): string | null => {
    const at = placeById.get(locationId ?? "");
    if (!at || at.id === g.locationId || g.itemId) return null;
    if (!levels.has(at.id)) {
      const level = { id: at.id, name: at.name, in: null as string | null, ...(at.type && { type: at.type }), ...(at.icon && { icon: at.icon }) };
      levels.set(at.id, level); // before going up, so a loop ends
      if (at.parentId) level.in = placeIn(at.parentId);
      else if (g.everything && properties.length > 1 && propertyName.has(at.propertyId)) {
        levels.set(at.propertyId, { id: at.propertyId, name: propertyName.get(at.propertyId)!, in: null });
        level.in = at.propertyId;
      }
    }
    return at.id;
  };
  const inside = new Map(things.map((r) => [r.id, r.boxes.find((b) => shown.has(b.id))?.id ?? placeIn(r.locationId)]));
  await v.db.update(guestLink).set({ views: sql`${guestLink.views} + 1`, lastViewedAt: new Date() }).where(eq(guestLink.id, g.id));
  // The places in the order the household has them in.
  const placeRank = new Map<string, number>();
  const rank = (nodes: LocationNode[]) => nodes.forEach((n) => (placeRank.set(n.id, placeRank.size), rank(n.children)));
  if (levels.size) for (const p of (await locationTree(v)).properties) (placeRank.set(p.id, placeRank.size), rank(p.locations));
  const areaName = area && "name" in area && area.kind !== "collection" ? area.name : null;
  const shows = new Set(g.details); // only what was ticked
  const extras = fields.filter((f) => shows.has(`field:${f.key}`));
  return {
    name: g.name,
    ...(noted?.note && { note: noted.note }),
    ...(!g.collectionId && { places: [...levels.values()].sort((a, b) => placeRank.get(a.id)! - placeRank.get(b.id)!) }),
    things: things.map((r) => ({
      id: r.id,
      name: r.name,
      ...(!g.collectionId && { in: inside.get(r.id) ?? null, box: r.isContainer, ...(r.containerType && { containerType: r.containerType }), ...(r.containerIcon && { containerIcon: r.containerIcon }) }),
      where: [...(g.itemId ? [] : pathTo(r.locationId)), ...r.boxes.map((b) => b.name).reverse()].join(" › ") || areaName,
      photoId: pictures.get(r.id)?.id ?? null,
      // Not where it belongs just now: packed or lent out, or nobody can find it. Not why, or who has it.
      away: r.awaySince != null || r.missingSince != null || loans.get(r.id)?.direction === "lent",
      ...(r.guestNote && { note: r.guestNote }),
      ...(shows.has("quantity") && { quantity: r.quantity }),
      ...((shows.has("brand") || shows.has("model")) && { make: [shows.has("brand") && r.brand, shows.has("model") && r.model].filter(Boolean).join(" ") }),
      ...(extras.length > 0 && {
        details: extras.flatMap((f) => {
          const value = r.customFields?.[f.key];
          return value == null || value === "" ? [] : [{ label: f.label, value: f.unit ? `${value} ${f.unit}` : String(value) }];
        }),
      }),
    })),
  };
}

/** The small copy of a photo a link may show: the one picture of a thing it shows. */
export async function guestPhoto(v: Caller, g: Shown, attachmentId: string) {
  const none = () => new HTTPException(404, { message: "Not here" });
  const [file] = await v.db
    .select({ id: attachment.id, itemId: attachment.itemId })
    .from(attachment)
    .where(and(eq(attachment.id, attachmentId), eq(attachment.householdId, v.householdId)));
  if (!file?.itemId) throw none();
  const [it] = await v.db.select(thing).from(item).where(and(eq(item.id, file.itemId), itemScope(v)));
  if (!it || it.hidden || it.name === PLACEHOLDER) throw none();
  const boxes = await boxesAbove(v, it.containerItemId);
  if (boxes.some((b) => b.hidden) || !(g.single ? it.id === g.itemId : covers(g, g.locationId ? await placesAbove(v, it.locationId) : [], here(boxes).map((b) => b.id), it.collectionId))) throw none();
  const picture = (await picturesOf(v, [it.id])).get(it.id);
  if (picture?.id !== file.id) throw none();
  return { householdId: v.householdId, key: picture.key };
}
