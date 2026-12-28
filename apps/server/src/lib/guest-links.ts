/**
 * Guest links: a QR code on a cabinet that shows whoever scans it what's in there — no account, no session, read-only.
 * As many as a household likes, each with a name and one area: a place (and everything inside it), a box, or
 * everything. Made by owners and admins (a real sign-in). Unlike share links (lib/shares.ts) they don't run out — they're
 * printed — but each can be turned off and on again, or given a new code (the old one stops at once).
 *
 * **A guest sees a thing's name, its photo and where it is, and nothing else.** So:
 * - `GuestView` is built field by field, never from an ItemListing: a new item field can't end up in it.
 * - Searching happens in the guest's browser, over what's already on the page. A search here would also match notes and
 *   serial numbers, and so tell a guest about them.
 * - Photos are the small copy of one photo a thing: an original can say where it was taken. Which one is `picturesOf`:
 *   never one that was read as a receipt or a serial number label.
 * - Things marked `hiddenFromGuests`, and whatever is inside a hidden box, are left out; so are gone and wanted things, and what
 *   nobody has named yet.
 */
import type { GuestAccess, GuestLinkInput, GuestLinkPatch, GuestLinkSummary, GuestView } from "@ferret/shared";
import { and, eq, isNull, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { attachment, guestLink, item, location, property, user } from "../db/schema";
import type { FileStore } from "./files";
import { householdLocale } from "./household-time";
import { type Caller, descendants, insideOf, itemScope, listLocations, logActivity, notFound } from "./inventory";
import { openLoansFor } from "./loans";
import { PHOTO_ORDER } from "./photo-order";
import { featureOn, requireFeature } from "./plan";
import { hashToken, newToken } from "./shares";
import { inList } from "./sql";

type Row = typeof guestLink.$inferSelect;
const sealLabel = (id: string) => `guest:${id}`;

const thing = { id: item.id, name: item.name, locationId: item.locationId, containerItemId: item.containerItemId, hidden: item.hiddenFromGuests, awaySince: item.awaySince, missingSince: item.missingSince };

// ── Managing them ───────────────────────────────────────────────────────────

/** What a link shows, by name — null when that place or box is no longer there. */
async function areaOf(v: Caller, r: Pick<Row, "locationId" | "itemId" | "everything">): Promise<GuestLinkSummary["area"]> {
  if (r.everything) return { kind: "everything" };
  if (r.locationId) {
    const [l] = await v.db.select({ id: location.id, name: location.name }).from(location).where(and(eq(location.id, r.locationId), eq(location.householdId, v.householdId), isNull(location.deletedAt)));
    return l ? { kind: "place", ...l } : null;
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

export async function createGuestLink(v: Caller, files: FileStore, input: GuestLinkInput) {
  await requireFeature(v, "shareLinks");
  const area = { everything: input.everything === true, locationId: input.locationId ?? null, itemId: input.itemId ?? null };
  if (!(await areaOf(v, area))) throw notFound(area.itemId ? "Box" : "Place");
  const id = crypto.randomUUID();
  const token = newToken();
  await v.db.insert(guestLink).values({
    id,
    householdId: v.householdId,
    name: input.name,
    ...area,
    tokenHash: await hashToken(token),
    tokenSealed: await files.seal(v.householdId, sealLabel(id), token),
    createdBy: v.userId,
  });
  await logActivity(v, "guest.create", id, `Made a guest link: ${input.name}`);
  return linkOf(v, files, id);
}

/** Rename it, or turn it off and on: the printed code stays good. */
export async function updateGuestLink(v: Caller, files: FileStore, id: string, input: GuestLinkPatch) {
  const [was] = await v.db.select().from(guestLink).where(linkIn(v, id));
  if (!was) throw notFound("Guest link");
  if (input.on && !was.on) await requireFeature(v, "shareLinks");
  await v.db.update(guestLink).set({ name: input.name ?? was.name, on: input.on ?? was.on }).where(linkIn(v, id));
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

// ── What's in reach of one ──────────────────────────────────────────────────

/** A place and the ones it's inside, innermost first. */
async function placesAbove(v: Caller, locationId: string | null) {
  if (!locationId) return [];
  const byId = new Map((await listLocations(v)).map((l) => [l.id, l]));
  const ids: string[] = [];
  for (let at = byId.get(locationId); at && !ids.includes(at.id); at = at.parentId ? byId.get(at.parentId) : undefined) ids.push(at.id);
  return ids;
}

/** The boxes a thing is in, innermost first. */
async function boxesAbove(v: Caller, containerItemId: string | null) {
  const boxes: { id: string; name: string; hidden: boolean }[] = [];
  for (let id = containerItemId; id && !boxes.some((b) => b.id === id); ) {
    const [box] = await v.db.select(thing).from(item).where(and(eq(item.id, id), itemScope(v)));
    if (!box) break;
    boxes.push(box);
    id = box.containerItemId;
  }
  return boxes;
}

const covers = (g: Pick<Row, "everything" | "locationId" | "itemId">, placeIds: string[], boxIds: string[]) =>
  g.everything || (g.locationId != null && placeIds.includes(g.locationId)) || (g.itemId != null && boxIds.includes(g.itemId));

/**
 * Whether guests can see a thing, and through which links (its page says so) — or, for a box or a place, what's in it.
 * Names only: the links themselves are for owners and admins.
 */
export async function guestAccess(v: Caller, target: { itemId: string } | { locationId: string }): Promise<GuestAccess> {
  const none = { links: [], hidden: false, hiddenIn: null };
  let placeIds: string[];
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
    boxIds = [...(it.isContainer ? [it.id] : []), ...boxes.map((b) => b.id)];
    placeIds = await placesAbove(v, it.locationId);
  } else {
    placeIds = await placesAbove(v, target.locationId);
    if (!placeIds.length) throw notFound("Location");
  }
  if (!(await featureOn(v, "shareLinks"))) return { links: [], hidden, hiddenIn };
  const links = await v.db.select().from(guestLink).where(and(eq(guestLink.householdId, v.householdId), eq(guestLink.on, true))).orderBy(guestLink.name);
  return { links: links.filter((g) => covers(g, placeIds, boxIds)).map((g) => ({ id: g.id, name: g.name })), hidden, hiddenIn };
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
  if (!(await areaOf(v, link))) throw gone(); // the place or box was removed
  return { link, v };
}

/** The things in a link's area that guests may see. */
async function thingsShown(v: Caller, g: Row) {
  const where = [itemScope(v)];
  if (g.locationId) where.push(inList(item.locationId, await descendants(v, g.locationId)));
  if (g.itemId) {
    const [box] = await v.db.select(thing).from(item).where(and(eq(item.id, g.itemId), itemScope(v)));
    if (!box || box.hidden || (await boxesAbove(v, box.containerItemId)).some((b) => b.hidden)) return [];
    where.push(inList(item.id, await insideOf(v, g.itemId)));
  }
  const rows = await v.db.select(thing).from(item).where(and(...where)).orderBy(sql`${item.name} collate nocase`);
  const byId = new Map(rows.map((r) => [r.id, r]));
  const boxesOf = (r: (typeof rows)[number]) => {
    const boxes: (typeof rows)[number][] = [];
    for (let at = byId.get(r.containerItemId ?? ""); at && !boxes.includes(at); at = byId.get(at.containerItemId ?? "")) boxes.push(at);
    return boxes;
  };
  return rows.map((r) => ({ ...r, boxes: boxesOf(r) })).filter((r) => !r.hidden && r.name !== PLACEHOLDER && !r.boxes.some((b) => b.hidden));
}

/** What the link shows now. Counts the opening. */
export async function guestView(v: Caller, g: Row): Promise<GuestView> {
  const things = await thingsShown(v, g);
  const ids = things.map((r) => r.id);
  const [pictures, places, properties, loans, area] = await Promise.all([
    picturesOf(v, ids),
    listLocations(v),
    v.db.select({ id: property.id, name: property.name }).from(property).where(and(eq(property.householdId, v.householdId), isNull(property.deletedAt))),
    ids.length ? openLoansFor(v, ids) : new Map<string, { direction: string }>(),
    areaOf(v, g),
  ]);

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
      if (!at.parentId && g.everything && properties.length > 1) names.unshift(propertyName.get(at.propertyId) ?? "");
      at = placeById.get(at.parentId ?? "");
    }
    return names.filter(Boolean);
  };
  await v.db.update(guestLink).set({ views: sql`${guestLink.views} + 1`, lastViewedAt: new Date() }).where(eq(guestLink.id, g.id));
  const areaName = area && "name" in area ? area.name : null;
  return {
    name: g.name,
    things: things.map((r) => ({
      id: r.id,
      name: r.name,
      where: [...(g.itemId ? [] : pathTo(r.locationId)), ...r.boxes.map((b) => b.name).reverse()].join(" › ") || areaName,
      photoId: pictures.get(r.id)?.id ?? null,
      // Not where it belongs just now: packed or lent out, or nobody can find it. Not why, or who has it.
      away: r.awaySince != null || r.missingSince != null || loans.get(r.id)?.direction === "lent",
    })),
  };
}

/** The small copy of a photo a link may show: the one picture of a thing it shows. */
export async function guestPhoto(v: Caller, g: Row, attachmentId: string) {
  const none = () => new HTTPException(404, { message: "Not here" });
  const [file] = await v.db
    .select({ id: attachment.id, itemId: attachment.itemId })
    .from(attachment)
    .where(and(eq(attachment.id, attachmentId), eq(attachment.householdId, v.householdId)));
  if (!file?.itemId) throw none();
  const [it] = await v.db.select(thing).from(item).where(and(eq(item.id, file.itemId), itemScope(v)));
  if (!it || it.hidden || it.name === PLACEHOLDER) throw none();
  const boxes = await boxesAbove(v, it.containerItemId);
  if (boxes.some((b) => b.hidden) || !covers(g, g.locationId ? await placesAbove(v, it.locationId) : [], boxes.map((b) => b.id))) throw none();
  const picture = (await picturesOf(v, [it.id])).get(it.id);
  if (picture?.id !== file.id) throw none();
  return { householdId: v.householdId, key: picture.key };
}
