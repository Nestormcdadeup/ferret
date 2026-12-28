/**
 * Tidy names (#/tidy-names): the names that would read differently with a capital on each word (`capitalizeWords`,
 * leaving the household's own `leaveWords`) — things here now (the want list too; not Past ones), places and categories. Only a list: a person ticks which, and
 * each is renamed the ordinary way (PATCH), so its history says what it was. Ferret never changes a name by itself.
 */
import type { CategoryNode, NameToTidy } from "@ferret/shared";
import { capitalizeWords } from "@ferret/shared/utils";
import { item } from "../db/schema";
import { householdAutomations } from "./automations";
import { categoryTree } from "./catalog";
import { type Caller, itemScope, listLocations, locationPaths } from "./inventory";

/** A thing nobody has named yet: Ferret knows it by exactly this. */
const PLACEHOLDER = "New item";

export async function namesToTidy(v: Caller): Promise<NameToTidy[]> {
  const things = await v.db.select({ id: item.id, name: item.name, locationId: item.locationId }).from(item).where(itemScope(v, { wanted: "include" }));
  const paths = await locationPaths(v);
  const flat = (nodes: CategoryNode[]): CategoryNode[] => nodes.flatMap((n) => [n, ...flat(n.children)]);
  const { leaveWords } = await householdAutomations(v.db, v.householdId);
  const names = [
    ...things.filter((i) => i.name !== PLACEHOLDER).map((i) => ({ kind: "item" as const, id: i.id, name: i.name, where: (i.locationId && paths.get(i.locationId)) || null })),
    // Only places on the tree: one in a removed property isn't on any screen.
    ...(await listLocations(v)).filter((l) => paths.has(l.id)).map((l) => ({ kind: "location" as const, id: l.id, name: l.name, where: paths.get(l.id)! })),
    ...flat(await categoryTree(v)).map((c) => ({ kind: "category" as const, id: c.id, name: c.name, where: c.path })),
  ];
  return names
    .map((n) => ({ ...n, suggested: capitalizeWords(n.name, leaveWords) }))
    .filter((n) => n.suggested !== n.name)
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" }));
}
