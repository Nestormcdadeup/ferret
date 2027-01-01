/**
 * A place's Edit and ⋯ menu, in the top bar (writers): edit or move it; what's done with it now and then — add a place inside,
 * a document or photo, review it, a guest link (owners and admins), remove it. The page keeps what's used all the time.
 */
import type { LocationNode, PlacesTree } from "@ferret/shared";
import { ph, plural, t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { GuestLinkDialog } from "./GuestLinks";
import { api } from "./lib/api";
import { placesKey, trailTo } from "./lib/places";
import { placeHref, propertyHref, reviewHref } from "./lib/route";
import { DialogActions, Modal } from "./Modal";
import { EditButton, MenuButton, MenuLine, MoreMenu } from "./MoreMenu";
import { LocationDialog, PropertyDialog } from "./Places";
import { useCanShare } from "./Shares";
import { useRoomToReview } from "./Tracking";

export function PlaceMenu({
  tree,
  node,
  property,
  householdId,
  onAddFile,
}: {
  tree: PlacesTree | undefined;
  node: LocationNode;
  property: PlacesTree["properties"][number];
  householdId: string;
  onAddFile: () => void;
}) {
  const [dialog, setDialog] = useState<"edit" | "add" | "guest" | "remove" | null>(null);
  const canShare = useCanShare(householdId);
  const room = useRoomToReview(node.id, householdId);
  const qc = useQueryClient();
  // A rename or a move changes where things say they are, everywhere.
  const saved = () => Promise.all([placesKey(householdId), ...["items", "item", "overview", "room-reviews", "guest-access"].map((k) => [k, householdId])].map((queryKey) => qc.invalidateQueries({ queryKey })));
  const close = () => setDialog(null);
  return (
    <>
      <EditButton onClick={() => setDialog("edit")} />
      <MoreMenu id="place-menu">
        {(done) => {
          const show = (d: typeof dialog) => () => (done(), setDialog(d));
          return (
            <>
              <MenuButton icon="icon-[tabler--folder-plus]" onClick={show("add")}>
                <Trans>Add a place inside…</Trans>
              </MenuButton>
              <MenuButton icon="icon-[tabler--files]" onClick={() => (done(), onAddFile())}>
                <Trans>Add a document or photo</Trans>
              </MenuButton>
              <MenuLine />
              {room && (
                <li>
                  <a className="dropdown-item" role="menuitem" href={reviewHref(node.id)} onClick={done}>
                    <span className="icon-[tabler--list-check] size-5 shrink-0" />
                    {room.open ? t`Carry on the room review` : t`Review this room`}
                  </a>
                </li>
              )}
              {canShare && (
                <MenuButton icon="icon-[tabler--qrcode]" onClick={show("guest")}>
                  <Trans>New guest link…</Trans>
                </MenuButton>
              )}
              {(room || canShare) && <MenuLine />}
              <MenuButton icon="icon-[tabler--trash]" danger onClick={show("remove")}>
                <Trans>Remove…</Trans>
              </MenuButton>
            </>
          );
        }}
      </MoreMenu>
      {dialog === "edit" && <LocationDialog property={property} location={node} householdId={householdId} onClose={close} onSaved={saved} />}
      {dialog === "add" && <LocationDialog property={property} parentId={node.id} householdId={householdId} onClose={close} onSaved={saved} />}
      {dialog === "guest" && <GuestLinkDialog householdId={householdId} linkId={null} target={{ locationId: node.id }} name={node.name} onClose={close} />}
      {dialog === "remove" && <RemovePlaceDialog tree={tree} node={node} property={property} onClose={close} onRemoved={saved} />}
    </>
  );
}

/** A property's Edit, in the top bar: its name, kind, address and worth. */
export function PropertyEdit({ property, householdId }: { property: PlacesTree["properties"][number]; householdId: string }) {
  const [editing, setEditing] = useState(false);
  const qc = useQueryClient();
  const saved = () => void Promise.all([placesKey(householdId), ...["items", "item", "overview"].map((k) => [k, householdId])].map((queryKey) => qc.invalidateQueries({ queryKey })));
  return (
    <>
      <EditButton onClick={() => setEditing(true)} />
      {editing && <PropertyDialog property={property} onClose={() => setEditing(false)} onSaved={saved} />}
    </>
  );
}

const countPlaces = (nodes: LocationNode[]): number => nodes.reduce((n, l) => n + 1 + countPlaces(l.children), 0);

/** Asks first, and says what goes with it. A place with things in it stays until they're moved (the server refuses too). */
function RemovePlaceDialog({ tree, node, property, onClose, onRemoved }: { tree: PlacesTree | undefined; node: LocationNode; property: { id: string }; onClose: () => void; onRemoved: () => void }) {
  const remove = useMutation({
    mutationFn: () => api.deleteLocation(node.id),
    onSuccess: () => {
      // Up to what it was in, in place of this page: Back shouldn't open a place that's gone.
      const parent = trailTo(tree, node.id)?.trail.at(-2);
      window.location.replace(parent ? placeHref(parent.id) : propertyHref(property.id));
      onRemoved();
    },
  });
  const held = node.totalCount;
  const inside = countPlaces(node.children);
  return (
    <Modal id="remove-place" onClose={onClose}>
      <div className="flex flex-col gap-4">
        <h3 id="remove-place-title" className="text-center text-2xl font-semibold text-base-content">
          {t`Remove ${ph({ name: node.name })}?`}
        </h3>
        <p className="text-base-content/80">
          {held > 0
            ? plural(held, { one: "# thing is still kept here. Move it somewhere else first.", other: "# things are still kept here. Move them somewhere else first." })
            : inside > 0
              ? plural(inside, { one: "The # place inside it goes too, and any documents and photos of theirs.", other: "The # places inside it go too, and any documents and photos of theirs." })
              : t`Any documents and photos of the place go with it.`}
        </p>
        {remove.isError && <div className="alert alert-soft alert-error">{remove.error.message}</div>}
        <DialogActions>
          <button type="button" className="btn btn-secondary btn-soft" onClick={onClose}>
            {held > 0 ? t`Close` : t`Cancel`}
          </button>
          {held === 0 && (
            <button type="button" className="btn btn-error" disabled={remove.isPending} onClick={() => remove.mutate()}>
              <Trans>Remove</Trans>
            </button>
          )}
        </DialogActions>
      </div>
    </Modal>
  );
}
