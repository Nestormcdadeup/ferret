/**
 * Guest links (lib/guest-links.ts). `/api/v1/guest-links` manages them — the household's owner and admins, signed in (not
 * an API key). `/api/v1/guest/:token` is what one opens, with no account: names, places and small photos.
 */
import { guestLinkInput, guestLinkPatch } from "@ferret/shared";
import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { type AppEnv, body, callerOf, requireHousehold, requireSession, requireUser } from "../lib/context";
import { createGuestLink, deleteGuestLink, guestPhoto, guestView, listGuestLinks, openGuestLink, replaceGuestLink, updateGuestLink } from "../lib/guest-links";

export const guestLinks = new Hono<AppEnv>();
guestLinks.use(requireUser, requireHousehold, requireSession, async (c, next) => {
  if (c.var.role !== "owner" && c.var.role !== "admin") throw new HTTPException(403, { message: "Only the household's owner and admins can manage guest links" });
  await next();
});
guestLinks.get("/", async (c) => c.json({ data: await listGuestLinks(callerOf(c), c.var.files) }));
guestLinks.post("/", async (c) => c.json(await createGuestLink(callerOf(c), c.var.files, await body(c.req.raw, guestLinkInput)), 201));
guestLinks.patch("/:id", async (c) => c.json(await updateGuestLink(callerOf(c), c.var.files, c.req.param("id"), await body(c.req.raw, guestLinkPatch))));
guestLinks.post("/:id/replace", async (c) => c.json(await replaceGuestLink(callerOf(c), c.var.files, c.req.param("id"))));
guestLinks.delete("/:id", async (c) => {
  await deleteGuestLink(callerOf(c), c.req.param("id"));
  return c.body(null, 204);
});

/** No account: what a code opens. Never cached, never indexed, no referrer passed on. */
export const guest = new Hono<AppEnv>();
guest.use(async (c, next) => {
  await next();
  c.header("Cache-Control", "no-store");
  c.header("X-Robots-Tag", "noindex, nofollow");
  c.header("Referrer-Policy", "no-referrer");
});
guest.get("/:token", async (c) => {
  const { link, v } = await openGuestLink(c.var.deps, c.req.param("token"));
  return c.json(await guestView(v, link));
});
guest.get("/:token/photos/:id", async (c) => {
  const { link, v } = await openGuestLink(c.var.deps, c.req.param("token"));
  const photo = await guestPhoto(v, link, c.req.param("id"));
  const bytes = await c.var.files.get(photo.householdId, photo.key);
  if (!bytes) throw new HTTPException(404, { message: "That photo is missing" });
  return c.body(bytes, 200, { "Content-Type": "image/webp", "Content-Length": String(bytes.length), "X-Content-Type-Options": "nosniff" });
});
