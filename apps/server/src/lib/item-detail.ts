/** One thing as its own page shows it (GET /items/:id): the listing plus who added it, labels, lifespan, links and videos. */
import { and, eq } from "drizzle-orm";
import { item, user } from "../db/schema";
import { type Caller, asListing, boxesAbove, getItem, itemScope } from "./inventory";
import { ownLabelsOf } from "./own-labels";
import { itemLifespan } from "./lifespans";
import { replacementsOf } from "./repairs";
import { repairGuideFor } from "./repair-guides";
import { homeAssistantLink } from "./home-assistant";
import { inList } from "./sql";
import { itemVideosOf } from "./videos";

export async function itemDetail(v: Caller, id: string) {
  const found = await getItem(v, id);
  const [listed] = await asListing(v, [found]);
  const [by] = found.createdBy ? await v.db.select({ name: user.name }).from(user).where(eq(user.id, found.createdBy)) : [];
  // Every box around it, outermost first: its page shows the whole way there.
  const around = found.containerItemId ? await boxesAbove(v, found.id) : [];
  const names = around.length ? await v.db.select({ id: item.id, name: item.name }).from(item).where(and(itemScope(v), inList(item.id, around))) : [];
  return {
    ...listed!,
    boxes: around.toReversed().flatMap((id) => names.filter((b) => b.id === id)),
    addedBy: by?.name ?? null,
    ownLabels: await ownLabelsOf(v, found.id),
    lifespan: await itemLifespan(v, found),
    homeAssistantUrl: await homeAssistantLink(v, found),
    repairGuide: await repairGuideFor(v, found),
    videos: (await itemVideosOf(v, [found.id])).get(found.id) ?? [],
    ...(await replacementsOf(v, found)),
  };
}
