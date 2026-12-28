/**
 * /api/v1/bambuddy — the household's Bambuddy (lib/bambuddy.ts). Connecting it (the address and key) is for its owner
 * and admins with a real sign-in; seeing the printers and spools is for everyone in the household, linking them for
 * writers. The camera's picture needs a real sign-in: it shows a room of someone's home.
 */
import { bambuddyDismissInput, bambuddyInput, bambuddyLinkInput } from "@ferret/shared";
import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import {
  addPrinter,
  addSpool,
  connectBambuddy,
  disconnectBambuddy,
  dismissSpool,
  getBambuddy,
  itemBambuddy,
  linkPrinter,
  linkSpool,
  listPrinters,
  listSpools,
  printerPicture,
  syncNow,
} from "../lib/bambuddy";
import { type AppEnv, body, callerOf, requireHousehold, requireSession, requireUser, requireWriter } from "../lib/context";
import { isServerAdmin } from "../lib/server-admin";

export const bambuddy = new Hono<AppEnv>();
bambuddy.use(requireUser, requireHousehold);

const manager = (c: Parameters<typeof callerOf>[0]) => ({ ...callerOf(c), files: c.var.files });
const managers = async (c: Parameters<typeof callerOf>[0], next: () => Promise<void>) => {
  if (c.var.role !== "owner" && c.var.role !== "admin") throw new HTTPException(403, { message: "Only the household's owner and admins can connect Bambuddy" });
  await next();
};

bambuddy.get("/", async (c) =>
  c.json({ available: Boolean(c.var.deps.bambuddy), local: await isServerAdmin(c.var.db, c.var.user.id), connection: await getBambuddy(callerOf(c)) }),
);
bambuddy.put("/", requireSession, managers, async (c) => c.json(await connectBambuddy(manager(c), await body(c.req.raw, bambuddyInput))));
bambuddy.delete("/", requireSession, managers, async (c) => {
  await disconnectBambuddy(callerOf(c));
  return c.body(null, 204);
});
bambuddy.post("/sync", requireWriter, async (c) => c.json(await syncNow(manager(c))));

bambuddy.get("/printers", async (c) => c.json({ data: await listPrinters(manager(c)) }));
bambuddy.put("/printers/:id", requireWriter, async (c) => {
  await linkPrinter(callerOf(c), c.req.param("id"), (await body(c.req.raw, bambuddyLinkInput)).itemId);
  return c.body(null, 204);
});
bambuddy.post("/printers/:id/add", requireWriter, async (c) => c.json({ item: await addPrinter(callerOf(c), c.req.param("id")) }, 201));
bambuddy.get("/printers/:id/picture", requireSession, async (c) => {
  const picture = await printerPicture(manager(c), c.req.param("id"));
  return c.body(picture.bytes as Uint8Array<ArrayBuffer>, 200, { "Content-Type": picture.contentType, "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" });
});

bambuddy.get("/spools", async (c) => c.json({ data: await listSpools(callerOf(c)) }));
bambuddy.put("/spools/:id", requireWriter, async (c) => {
  await linkSpool(callerOf(c), c.req.param("id"), (await body(c.req.raw, bambuddyLinkInput)).itemId);
  return c.body(null, 204);
});
bambuddy.post("/spools/:id/add", requireWriter, async (c) => c.json({ item: await addSpool(callerOf(c), c.req.param("id")) }, 201));
bambuddy.post("/spools/:id/dismiss", requireWriter, async (c) => {
  await dismissSpool(callerOf(c), c.req.param("id"), (await body(c.req.raw, bambuddyDismissInput)).dismissed);
  return c.body(null, 204);
});
bambuddy.get("/items/:itemId", async (c) => c.json(await itemBambuddy(manager(c), c.req.param("itemId"))));
