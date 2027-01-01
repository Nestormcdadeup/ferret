/**
 * "Set types from names" (Places): places and boxes with no type yet whose names say what they are ("Shelf 2", "Blue
 * bin"), to set together. Only what's ticked changes; nothing sets a type by itself. The names are read in the browser
 * (guessPlaceType / guessContainerType, English only).
 */
import type { ContainerType, ItemListing, LocationNode, PlacesTree, PlaceType } from "@ferret/shared";
import { guessContainerType, guessPlaceType } from "@ferret/shared/utils";
import { ph, plural, t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { api } from "./lib/api";
import { DialogActions, Modal } from "./Modal";
import { CONTAINER_TYPES, PLACE_TYPES } from "./PlaceIcon";

type Row = { id: string; name: string; where: string | null } & ({ kind: "place"; type: PlaceType } | { kind: "box"; type: ContainerType });

async function everyBox() {
  const all: ItemListing[] = [];
  for (;;) {
    const page = await api.listItems("", { boxes: true, limit: 200, offset: all.length, sort: "name", dir: "asc" });
    all.push(...page.data);
    if (!page.data.length || all.length >= page.total) return all;
  }
}

const flat = (nodes: LocationNode[]): LocationNode[] => nodes.flatMap((n) => [n, ...flat(n.children)]);

export function SuggestTypesDialog({ tree, householdId, onClose }: { tree: PlacesTree; householdId: string; onClose: () => void }) {
  const qc = useQueryClient();
  const boxes = useQuery({ queryKey: ["items", householdId, "every-box"], queryFn: everyBox, gcTime: 0 });
  const [left, setLeft] = useState<Set<string>>(new Set()); // not wanted: unticked
  const rows: Row[] = [
    ...tree.properties.flatMap((p) => flat(p.locations)).flatMap((n): Row[] => {
      const type = n.type ? null : guessPlaceType(n.name);
      return type ? [{ kind: "place", id: n.id, name: n.name, where: n.path.split(" › ").slice(0, -1).join(" › "), type }] : [];
    }),
    ...(boxes.data ?? []).flatMap((b): Row[] => {
      const type = b.containerType ? null : guessContainerType(b.name);
      return type ? [{ kind: "box", id: b.id, name: b.name, where: b.container?.name ?? b.place, type }] : [];
    }),
  ];
  const chosen = rows.filter((r) => !left.has(r.id));
  const apply = useMutation({
    mutationFn: async (list: Row[]) => {
      for (const r of list) await (r.kind === "place" ? api.updateLocation(r.id, { type: r.type }) : api.updateItem(r.id, { containerType: r.type }));
    },
    onSuccess: onClose,
    // Stopped part way: what was set is, and leaves the list.
    onSettled: () => Promise.all(["places", "items", "item"].map((k) => qc.invalidateQueries({ queryKey: [k, householdId] }))),
  });
  return (
    <Modal id="suggest-types" title={t`Set types from names`} onClose={onClose}>
      <div className="flex flex-col gap-4">
        {boxes.isPending && <span className="loading loading-spinner mx-auto my-6 text-primary" />}
        {boxes.isError && <div className="alert alert-soft alert-error">{boxes.error.message}</div>}
        {boxes.data && rows.length === 0 && (
          <p className="text-base-content/70">
            <Trans>Nothing to suggest: every place and box has a type, or a name that doesn't say what it is.</Trans>
          </p>
        )}
        {boxes.data && rows.length > 0 && (
          <>
            <p className="text-sm text-base-content/70">
              <Trans>Their names say what these are. Untick any that's wrong. Each one's type can be changed later.</Trans>
            </p>
            <ul className="divide-y divide-base-content/10">
              {rows.map((r) => {
                const look = r.kind === "place" ? PLACE_TYPES[r.type] : CONTAINER_TYPES[r.type];
                return (
                  <li key={r.id}>
                    <label className="flex min-h-12 cursor-pointer items-center gap-3 py-2">
                      <input
                        type="checkbox"
                        className="checkbox checkbox-primary shrink-0"
                        checked={!left.has(r.id)}
                        disabled={apply.isPending}
                        onChange={(e) =>
                          setLeft((was) => {
                            const next = new Set(was);
                            if (e.target.checked) next.delete(r.id);
                            else next.add(r.id);
                            return next;
                          })
                        }
                      />
                      <span className={`${look.used ?? look.icon} size-5 shrink-0 text-primary`} />
                      <span className="min-w-0 flex-1">
                        <span className="block break-words text-base-content">{r.name}</span>
                        {r.where && <span className="block text-xs break-words text-base-content/70">{r.where}</span>}
                      </span>
                      <span className="shrink-0 text-sm text-base-content/80">{t(look.label)}</span>
                    </label>
                  </li>
                );
              })}
            </ul>
          </>
        )}
        {apply.isError && <div className="alert alert-soft alert-error">{t`Not all of them were set: ${ph({ reason: apply.error.message })}`}</div>}
        <DialogActions>
          <button type="button" className="btn btn-secondary btn-soft" onClick={onClose}>
            {rows.length ? t`Cancel` : t`Close`}
          </button>
          {boxes.data && rows.length > 0 && (
            <button type="button" className="btn btn-primary" disabled={!chosen.length || apply.isPending} onClick={() => apply.mutate(chosen)}>
              {apply.isPending && <span className="loading loading-spinner loading-sm" />}
              {plural(chosen.length, { one: "Set # type", other: "Set # types" })}
            </button>
          )}
        </DialogActions>
      </div>
    </Modal>
  );
}
