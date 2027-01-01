/**
 * Places: every property (home, cabin, storage unit…) with its rooms, closets and
 * shelves as a tree that opens and closes level by level. Add, rename, move (inside another location) and remove empty ones;
 * tap a location to see what's kept there. Property cards follow FlyonUI's card
 * pattern; the add/rename dialogs reuse the "Dashboard Modal 14" form layout.
 */
import { StarterTasksDialog } from "./StarterTasks";
import { TopBar } from "./Nav";
import type { LocationNode, PlacesTree, PropertyInput } from "@ferret/shared";
import { propertyTypes } from "@ferret/shared/utils";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, type RefObject, useEffect, useId, useRef, useState } from "react";
import { api } from "./lib/api";
import { boxIcon, OwnIconField, PictureField, type Picture, PLACE_TYPES, PlaceIcon, placeIcon, PlaceTypeField, savePicture } from "./PlaceIcon";
import { SuggestTypesDialog } from "./SuggestTypes";
import { insideText } from "./lib/words";
import { filesKey } from "./Files";
import { MenuButton, MoreMenu } from "./MoreMenu";
import { NameInput } from "./NameField";
import { QuickAdd } from "./QuickAdd";
import { useCanEdit } from "./lib/auth";
import { PlacePicker } from "./Combobox";
import { countLabel, findLocation, placesKey, trailTo, usePlaces } from "./lib/places";
import { itemHref, missingHref, placeHref, propertyHref } from "./lib/route";
import { DialogActions, Modal } from "./Modal";
import { currencySymbol, toCents, centsToInput } from "./lib/money";
import { t, ph, plural, msg } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import type { MessageDescriptor } from "@lingui/core";

type Property = PlacesTree["properties"][number];

/** What the open dialog is doing. */
type Dialog =
  | { kind: "property"; property?: Property }
  | { kind: "location"; property: Property; parentId?: string; location?: LocationNode }
  /** A box to keep in a place. */
  | { kind: "box"; location: LocationNode }
  | { kind: "types" }
  | { kind: "starter"; propertyId: string };

export const PROPERTY_TYPES: Record<(typeof propertyTypes)[number], { label: MessageDescriptor; icon: string }> = {
  home: { label: msg`Home`, icon: "icon-[tabler--home]" },
  vacation: { label: msg`Vacation home`, icon: "icon-[tabler--beach]" },
  rental: { label: msg`Rental`, icon: "icon-[tabler--building]" },
  storage: { label: msg`Storage unit`, icon: "icon-[tabler--building-warehouse]" },
  vehicle: { label: msg`Vehicle`, icon: "icon-[tabler--car]" },
  other: { label: msg`Other`, icon: "icon-[tabler--map-pin]" },
};

/** A place with something to open: places or boxes in it. */
const opens = (n: LocationNode) => n.children.length > 0 || n.boxCount > 0;
const openable = (nodes: LocationNode[]): string[] => nodes.flatMap((n) => (opens(n) ? [n.id, ...openable(n.children)] : []));

/** The places that are open, remembered on this device (so Back, and the next visit, find them as they were). */
function useOpenPlaces(householdId: string) {
  const key = `ferret.places-open.${householdId}`;
  const [open, setOpen] = useState<ReadonlySet<string>>(() => {
    try {
      const saved: unknown = JSON.parse(localStorage.getItem(key) ?? "[]");
      return new Set(Array.isArray(saved) ? saved : []);
    } catch {
      return new Set();
    }
  });
  const change = (ids: Iterable<string>) => {
    const next = new Set(ids);
    setOpen(next);
    try {
      localStorage.setItem(key, JSON.stringify([...next]));
    } catch {
      // Private browsing: until the page closes, then.
    }
  };
  return [open, change] as const;
}

export function Places({ householdName, householdId }: { householdName: string; householdId: string }) {
  const places = usePlaces(householdId);
  const canEdit = useCanEdit(householdId);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const qc = useQueryClient();
  const refresh = () => qc.invalidateQueries({ queryKey: placesKey(householdId) });
  const removeLocation = useMutation({ mutationFn: api.deleteLocation, onSuccess: refresh });
  const removeProperty = useMutation({ mutationFn: api.deleteProperty, onSuccess: refresh });
  const [open, setOpen] = useOpenPlaces(householdId);
  const all = (places.data?.properties ?? []).flatMap((p) => openable(p.locations));
  const toggle = (id: string) => setOpen(open.has(id) ? [...open].filter((x) => x !== id) : [...open, id]);
  // Added or moved into a place: open the way to it, so it's there to see.
  const placed = (parentId?: string | null) => {
    void refresh();
    const way = parentId ? trailTo(places.data, parentId)?.trail : undefined;
    if (way) setOpen([...open, ...way.map((n) => n.id)]);
  };
  const removeError = removeLocation.error?.message ?? removeProperty.error?.message;

  return (
    <div className="min-h-dvh bg-base-200">
      <TopBar
        title={<Trans>Places</Trans>}
        back="#/"
        actions={
          <>
          {canEdit && (
            <button type="button" className="btn btn-primary btn-sm" onClick={() => setDialog({ kind: "property" })}>
              <span className="icon-[tabler--plus] size-4" />
              <span className="max-sm:sr-only"><Trans>Property</Trans></span>
            </button>
          )}
        
          </>
        }
      />

      <main className="mx-auto flex max-w-3xl flex-col gap-4 p-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
        {places.isPending && <span className="loading loading-spinner text-primary mx-auto my-12" />}
        {places.isError && <div className="alert alert-soft alert-error">{places.error.message}</div>}
        {removeError && (
          <div className="alert alert-soft alert-warning flex items-center gap-2" role="alert">
            <span className="icon-[tabler--alert-triangle] size-5 shrink-0" />
            <span className="flex-1">{removeError}</span>
            <button
              type="button"
              className="btn btn-text btn-sm btn-circle"
              aria-label={t`Dismiss`}
              onClick={() => {
                removeLocation.reset();
                removeProperty.reset();
              }}
            >
              <span className="icon-[tabler--x] size-4" />
            </button>
          </div>
        )}

        {places.data && places.data.properties.length === 0 && (
          <div className="card">
            <div className="card-body items-center gap-3 text-center">
              <span className="icon-[tabler--home-plus] text-primary size-10" />
              <h2 className="text-lg font-semibold"><Trans>Where does {householdName} keep things?</Trans></h2>
              <p className="text-base-content/70 max-w-sm text-sm">
                <Trans>Add your home first, then its rooms, closets and shelves — so "where's the drill?" has an answer.</Trans>
              </p>
              {canEdit && (
                <button type="button" className="btn btn-primary" onClick={() => setDialog({ kind: "property" })}>
                  <span className="icon-[tabler--plus] size-5" />
                  <Trans>Add your home</Trans>
                </button>
              )}
            </div>
          </div>
        )}

        {all.length > 0 && (
          // Stays under the top bar: closing everything is most wanted a long way down.
          <div className="sticky top-(--bar-height) z-[5] -mx-4 -my-2 flex justify-end gap-1 bg-base-200/95 px-4 py-1 backdrop-blur-md">
            <button type="button" className="btn btn-text btn-sm min-h-11" disabled={all.every((id) => open.has(id))} onClick={() => setOpen(all)}>
              <span className="icon-[tabler--chevrons-down] size-4" />
              <Trans>Show all</Trans>
            </button>
            <button type="button" className="btn btn-text btn-sm min-h-11" disabled={!all.some((id) => open.has(id))} onClick={() => setOpen([])}>
              <span className="icon-[tabler--chevrons-up] size-4" />
              <Trans>Hide all</Trans>
            </button>
          </div>
        )}

        {places.data?.properties.map((p) => (
          <section key={p.id} className="card" aria-labelledby={`property-${p.id}`}>
            <div className="card-body gap-3 p-4 sm:p-6">
              <header className="flex items-center gap-3">
                <div className="avatar avatar-placeholder">
                  <div className="size-10 rounded-box bg-primary/10 text-primary">
                    <span className={`${PROPERTY_TYPES[p.type].icon} size-5`} />
                  </div>
                </div>
                <div className="min-w-0 flex-1">
                  <h2 id={`property-${p.id}`} className="truncate font-semibold text-base-content">
                    <a href={propertyHref(p.id)} className="link link-hover tap">
                      {p.name}
                    </a>
                  </h2>
                  <p className="text-base-content/70 text-sm">{t(PROPERTY_TYPES[p.type].label)}</p>
                </div>
                {canEdit && (
                  <RowActions
                    name={p.name}
                    onEdit={() => setDialog({ kind: "property", property: p })}
                    onRemove={() => removeProperty.mutate(p.id)}
                  />
                )}
              </header>

              {p.locations.length > 0 ? (
                <Tree
                  nodes={p.locations}
                  householdId={householdId}
                  canEdit={canEdit}
                  open={open}
                  onToggle={toggle}
                  onAdd={(parentId) => setDialog({ kind: "location", property: p, parentId })}
                  onAddBox={(location) => setDialog({ kind: "box", location })}
                  onEdit={(location) => setDialog({ kind: "location", property: p, location })}
                  onRemove={(location) => removeLocation.mutate(location.id)}
                />
              ) : (
                <p className="text-base-content/70 text-sm"><Trans>No rooms yet.</Trans></p>
              )}

              {canEdit && (
                <button
                  type="button"
                  className="btn btn-soft btn-primary btn-sm self-start"
                  onClick={() => setDialog({ kind: "location", property: p })}
                >
                  <span className="icon-[tabler--plus] size-4" />
                  <Trans>Add a room</Trans>
                </button>
              )}
            </div>
          </section>
        ))}

        {canEdit && places.data?.properties.some((p) => p.locations.length > 0) && (
          <button type="button" className="btn btn-text btn-sm self-center" onClick={() => setDialog({ kind: "types" })}>
            <span className="icon-[tabler--icons] size-4" />
            <Trans>Set types from names</Trans>
          </button>
        )}

        {places.data && places.data.unplacedItems > 0 && (
          <p className="text-base-content/70 text-center text-sm">
            <a href={missingHref("place")} className="link tap">
              {plural(places.data.unplacedItems, { one: "# item isn't in any place yet", other: "# items aren't in any place yet" })}
            </a>{" "}
            <Trans>— set it from the item's Edit.</Trans>
          </p>
        )}
      </main>

      {dialog?.kind === "property" && (
        <PropertyDialog
          property={dialog.property}
          onClose={() => setDialog(null)}
          onSaved={(created) => {
            void refresh();
            // A new home: offer the common upkeep (gutters, smoke alarms…) to tick.
            if (created && ["home", "vacation", "rental"].includes(created.type)) setDialog({ kind: "starter", propertyId: created.id });
          }}
        />
      )}
      {dialog?.kind === "box" && (
        <Modal id="add-box" title={t`Add a box to ${ph({ place: dialog.location.name })}`} onClose={() => setDialog(null)}>
          <QuickAdd householdId={householdId} context={{ locationId: dialog.location.id }} asBox onDone={() => setDialog(null)} onAdded={(made) => placed(made.locationId)} />
        </Modal>
      )}
      {dialog?.kind === "types" && places.data && <SuggestTypesDialog tree={places.data} householdId={householdId} onClose={() => setDialog(null)} />}
      {dialog?.kind === "starter" && <StarterTasksDialog householdId={householdId} propertyId={dialog.propertyId} onClose={() => setDialog(null)} />}
      {dialog?.kind === "location" && (
        <LocationDialog {...dialog} householdId={householdId} onClose={() => setDialog(null)} onSaved={placed} />
      )}
    </div>
  );
}

interface TreeProps {
  nodes: LocationNode[];
  householdId: string;
  onAdd: (parentId: string) => void;
  onAddBox: (location: LocationNode) => void;
  onEdit: (location: LocationNode) => void;
  onRemove: (location: LocationNode) => void;
  canEdit: boolean;
  /** The places that are open, and opening or closing one. */
  open: ReadonlySet<string>;
  onToggle: (id: string) => void;
  nested?: boolean;
  /** Past the arrows of the places around it, when they have any. */
  indent?: string;
}

/** Nested locations: indented with a guide line, each with its item count and actions, and an arrow that opens what's in it. */
function Tree(props: TreeProps) {
  // Names line up: with an arrow on one, the others keep its room.
  const arrows = props.nodes.some(opens);
  return (
    <ul className={props.nested ? `${props.indent ?? "ms-4"} border-s border-base-content/15 ps-2` : ""}>
      {props.nodes.map((n) => (
        <Branch key={n.id} {...props} node={n} arrows={arrows} />
      ))}
    </ul>
  );
}

function Branch({ node: n, arrows, ...props }: TreeProps & { node: LocationNode; arrows: boolean }) {
  const inside = useId();
  const showing = opens(n) && props.open.has(n.id);
  const count = n.totalCount === n.itemCount ? n.totalCount : t`${ph({ totalCount: n.totalCount })} (${ph({ itemCount: n.itemCount })} here)`;
  return (
    <li>
      <div className="flex items-center gap-1 rounded-field hover:bg-base-200">
        {opens(n) ? (
          <button
            type="button"
            className="btn btn-text btn-sm btn-square shrink-0"
            aria-expanded={showing}
            aria-controls={showing ? inside : undefined}
            aria-label={t`Places and boxes in ${ph({ name: n.name })}`}
            title={[
              n.children.length > 0 && plural(n.children.length, { one: "# place here", other: "# places here" }),
              n.boxCount > 0 && plural(n.boxCount, { one: "# box here", other: "# boxes here" }),
            ]
              .filter(Boolean)
              .join(", ")}
            onClick={() => props.onToggle(n.id)}
          >
            <span className={`icon-[tabler--chevron-right] size-4 transition-transform ${showing ? "rotate-90" : "rtl:rotate-180"}`} />
          </button>
        ) : (
          arrows && <span className="w-8 shrink-0" />
        )}
        <a href={placeHref(n.id)} className={`flex min-w-0 flex-1 items-center gap-2 py-2 pe-2 ${arrows ? "ps-1" : "ps-2"}`}>
          <PlaceIcon node={n} className="size-5 text-base-content/70" />
          {/* On a phone the count goes under the name, which needs the row's width. */}
          <span className="flex min-w-0 flex-col sm:flex-row sm:items-center sm:gap-2">
            <span className="truncate text-base-content">{n.name}</span>
            {n.totalCount > 0 ? (
              <>
                <span className="text-xs text-base-content/70 sm:hidden">{count}</span>
                <span className="badge badge-soft badge-primary badge-sm shrink-0 max-sm:hidden" title={countLabel(n)}>
                  {count}
                </span>
              </>
            ) : (
              n.type && PLACE_TYPES[n.type]?.used && <span className="sr-only">{insideText(0)}</span>
            )}
          </span>
        </a>
        {props.canEdit && (
          <>
            <MoreMenu id={`add-${n.id}`} width="w-44" button={{ icon: "icon-[tabler--plus] size-4", label: t`Add to ${ph({ name: n.name })}`, className: "btn-text btn-circle" }}>
              {(close) => (
                <>
                  <MenuButton icon="icon-[tabler--folder-plus]" onClick={() => (close(), props.onAdd(n.id))}>
                    <Trans>A place…</Trans>
                  </MenuButton>
                  <MenuButton icon="icon-[tabler--package]" onClick={() => (close(), props.onAddBox(n))}>
                    <Trans>A box…</Trans>
                  </MenuButton>
                </>
              )}
            </MoreMenu>
            <RowActions name={n.name} onEdit={() => props.onEdit(n)} onRemove={() => props.onRemove(n)} />
          </>
        )}
      </div>
      {showing && (
        <div id={inside}>
          {n.boxCount > 0 && <BoxesHere node={n} householdId={props.householdId} />}
          {n.children.length > 0 && <Tree {...props} nodes={n.children} nested indent="ms-7" />}
        </div>
      )}
    </li>
  );
}

/** The boxes kept right in a place, each a tap away. One level: what's in a box is on its page. Asked for once it's near the screen:
 * with everything open, a big house would ask for every place's at once. */
function BoxesHere({ node, householdId }: { node: LocationNode; householdId: string }) {
  const root = useRef<HTMLDivElement>(null);
  const near = useNear(root);
  const list = useQuery({
    enabled: near,
    queryKey: ["items", householdId, "boxes-here", node.id],
    // In the order someone arranged them, else by name.
    queryFn: () => api.listItems("", { locationId: node.id, here: true, topLevel: true, boxes: true, limit: 200, ...(!node.thingsArranged && { sort: "name", dir: "asc" }) }),
  });
  const boxes = [...(list.data?.data ?? [])];
  if (!node.thingsArranged) boxes.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" })); // Box 2 before Box 10
  const more = (list.data?.total ?? 0) - boxes.length;
  return (
    // While they load, as tall as they'll be: nothing below jumps.
    <div ref={root} className="ms-9 mb-1 rounded-field bg-base-200/60" style={list.isPending ? { minHeight: `${Math.min(node.boxCount, 200) * 2.75}rem` } : undefined}>
      {list.isPending && <span className="loading loading-spinner loading-sm my-2 text-primary" />}
      {list.isError && <p className="py-2 text-sm text-error">{list.error.message}</p>}
      <ul aria-label={t`Boxes in ${ph({ name: node.name })}`}>
        {boxes.map((b) => (
          <li key={b.id}>
            <a href={itemHref(b.id)} className="flex min-h-11 items-center gap-2 rounded-field px-2 py-1.5 hover:bg-base-200">
              <span className={`${boxIcon(b)} size-5 shrink-0 text-primary`} />
              <span className="min-w-0 flex-1 truncate text-base-content">{b.name}</span>
              <span className="shrink-0 text-xs text-base-content/70">{insideText(b.contents)}</span>
            </a>
          </li>
        ))}
        {more > 0 && (
          <li>
            <a href={placeHref(node.id)} className="link tap flex min-h-11 items-center px-2 text-sm">
              {plural(more, { one: "And # more box", other: "And # more boxes" })}
            </a>
          </li>
        )}
      </ul>
    </div>
  );
}

/** Whether it has been near the screen yet. */
function useNear(ref: RefObject<HTMLElement | null>) {
  const [near, setNear] = useState(false);
  useEffect(() => {
    if (!ref.current) return;
    const watch = new IntersectionObserver((seen) => seen.some((s) => s.isIntersecting) && (setNear(true), watch.disconnect()), { rootMargin: "400px" });
    watch.observe(ref.current);
    return () => watch.disconnect();
  }, [ref]);
  return near;
}

/** Rename/move and remove, with the remove confirmed inline (like the API key rows). */
function RowActions({ name, onEdit, onRemove }: { name: string; onEdit: () => void; onRemove: () => void }) {
  const [confirming, setConfirming] = useState(false);
  if (confirming) {
    return (
      <span className="flex items-center gap-1">
        <button
          type="button"
          className="btn btn-error btn-xs"
          onClick={() => {
            setConfirming(false);
            onRemove();
          }}
        >
          <Trans>Remove</Trans>
        </button>
        <button type="button" className="btn btn-text btn-xs" onClick={() => setConfirming(false)}>
          <Trans>Keep</Trans>
        </button>
      </span>
    );
  }
  return (
    <>
      <button type="button" className="btn btn-text btn-sm btn-circle" aria-label={t`Edit or move ${name}`} onClick={onEdit}>
        <span className="icon-[tabler--pencil] size-4" />
      </button>
      <button type="button" className="btn btn-text btn-sm btn-circle" aria-label={t`Remove ${name}`} onClick={() => setConfirming(true)}>
        <span className="icon-[tabler--trash] size-4" />
      </button>
    </>
  );
}

export function PropertyDialog({ property, onClose, onSaved }: { property?: Property; onClose: () => void; onSaved: (created?: { id: string; type: Property["type"] }) => void }) {
  const d = property?.details;
  const save = useMutation({
    mutationFn: async (input: PropertyInput) => (property ? (await api.updateProperty(property.id, input), null) : { id: (await api.createProperty(input)).id, type: input.type }),
    onSuccess: (created) => {
      onClose();
      onSaved(created ?? undefined);
    },
  });
  function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const text = (name: string) => String(f.get(name) ?? "").trim() || null;
    const year = Number.parseInt(String(f.get("yearBuilt") || ""), 10);
    save.mutate({
      name: String(f.get("name")).trim(),
      type: String(f.get("type")) as Property["type"],
      street: text("street"),
      city: text("city"),
      region: text("region"),
      postalCode: text("postalCode"),
      country: text("country"),
      yearBuilt: Number.isFinite(year) ? year : null,
      valueCents: toCents(f.get("value")),
      notes: text("notes"),
    });
  }
  const field = (name: keyof NonNullable<typeof d>, label: string, props: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <div>
      <label className="label-text" htmlFor={`property-${name}`}>
        {label}
      </label>
      <input id={`property-${name}`} name={name} className="input" defaultValue={(d?.[name] as string | number | null | undefined) ?? ""} {...props} />
    </div>
  );
  return (
    <Modal id="property-dialog" title={property ? t`Edit ${ph({ name: property.name })}` : t`Add a property`} onClose={onClose}>
      <form className="flex flex-col gap-6" onSubmit={onSubmit}>
        <div className="space-y-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="label-text" htmlFor="property-name">
                <Trans>Name</Trans>
              </label>
              <input id="property-name" name="name" className="input" placeholder={t`e.g. Highland House`} defaultValue={property?.name} maxLength={120} required autoFocus />
            </div>
            <div>
              <label className="label-text" htmlFor="property-type">
                <Trans>Kind</Trans>
              </label>
              <select id="property-type" name="type" className="select" defaultValue={property?.type ?? "home"}>
                {propertyTypes.map((type) => (
                  <option key={type} value={type}>
                    {t(PROPERTY_TYPES[type].label)}
                  </option>
                ))}
              </select>
            </div>
          </div>
          {field("street", t`Street address`, { autoComplete: "street-address", maxLength: 200 })}
          <div className="grid grid-cols-2 gap-4">
            {field("city", t`City`, { autoComplete: "address-level2", maxLength: 120 })}
            {field("region", t`State / region`, { autoComplete: "address-level1", maxLength: 120 })}
            {field("postalCode", t`ZIP / postal code`, { autoComplete: "postal-code", maxLength: 20 })}
            {field("country", t`Country`, { autoComplete: "country-name", maxLength: 80 })}
          </div>
          <div className="grid grid-cols-2 gap-4">
            {field("yearBuilt", t`Year built`, { type: "number", min: 1600, max: 2200, inputMode: "numeric" })}
            <div>
              <label className="label-text" htmlFor="property-value">
                <Trans>Worth</Trans>
              </label>
              <div className="input">
                <span className="my-auto me-1 text-base-content/70">{currencySymbol()}</span>
                <input
                  id="property-value"
                  name="value"
                  className="grow"
                  inputMode="decimal"
                  defaultValue={centsToInput(d?.valueCents, true)}
                  placeholder={t`for insurance`}
                />
              </div>
            </div>
          </div>
          <div>
            <label className="label-text" htmlFor="property-notes">
              <Trans>Notes</Trans>
            </label>
            <textarea id="property-notes" name="notes" className="textarea" rows={2} defaultValue={d?.notes ?? ""} maxLength={5000} placeholder={t`Policy number, gate code, who has keys…`} />
          </div>
        </div>
        <DialogFooter error={save.error?.message} busy={save.isPending} submit={property ? t`Save` : t`Add property`} onCancel={onClose} />
      </form>
    </Modal>
  );
}

export function LocationDialog(props: {
  property: Property;
  parentId?: string;
  location?: LocationNode;
  householdId: string;
  onClose: () => void;
  /** With the place it went into, once saved. */
  onSaved: (parentId?: string | null) => void;
}) {
  const { property, location, onClose } = props;
  // Moving: anywhere in the same property except inside itself.
  const [parent, setParent] = useState<string | null>(
    (location ? parentOf(property.locations, location.id) : props.parentId) ?? null,
  );
  const [name, setName] = useState(location?.name ?? "");
  const [type, setType] = useState(location?.type ?? null);
  const [icon, setIcon] = useState(location?.icon ?? null);
  const [picture, setPicture] = useState<Picture>(location?.photoId ?? null);
  const made = useRef<string | null>(null); // added, but its picture failed: Add again doesn't add it twice
  const qc = useQueryClient();
  const save = useMutation({
    mutationFn: async (input: { name: string; parentId: string | null }) => {
      const id = location?.id ?? made.current;
      if (id) await api.updateLocation(id, { ...input, type, icon });
      else made.current = (await api.createLocation({ ...input, type, icon, propertyId: property.id })).id;
      await savePicture(id ?? made.current!, location?.photoId ?? null, picture);
    },
    onSuccess: () => onClose(),
    onSettled: (_, error, input) => {
      props.onSaved(error ? undefined : input.parentId);
      void qc.invalidateQueries({ queryKey: filesKey(props.householdId) });
    },
  });
  function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    save.mutate({ name: String(f.get("name")).trim(), parentId: String(f.get("parentId")) || null });
  }
  const parentName = props.parentId ? findLocation({ properties: [property], unplacedItems: 0, maps: false }, props.parentId)?.node.name : undefined;
  return (
    <Modal id="location-dialog" onClose={onClose}>
      <form className="flex flex-col gap-6" onSubmit={onSubmit}>
        <DialogHeading
          id="location-dialog"
          title={location ? t`Edit ${ph({ name: location.name })}` : parentName ? t`Add a place in ${parentName}` : t`Add a room to ${ph({ name: property.name })}`}
          subtitle={t`Rooms, closets, shelves — as fine as you like`}
        />
        <div className="space-y-4">
          <div>
            <label className="label-text" htmlFor="location-name">
              <Trans>Name</Trans>
            </label>
            <NameInput
              id="location-name"
              placeholder={parent ? t`e.g. Top shelf` : t`e.g. Garage`}
              defaultValue={location?.name}
              onChange={(e) => setName(e.target.value)}
              maxLength={120}
              required
              autoFocus
            />
          </div>
          <PlacePicker
            householdId={props.householdId}
            id="location-parent"
            name="parentId"
            label={t`Inside`}
            value={parent}
            onChange={setParent}
            noneLabel={t`${ph({ property: property.name })} (a room)`}
            propertyId={property.id}
            skip={location?.id}
          />
          <PlaceTypeField name={name} value={type} onChange={setType} />
          <OwnIconField value={icon} onChange={setIcon} typeIcon={placeIcon({ type }, true)} />
          <PictureField householdId={props.householdId} locationId={location?.id} value={picture} onChange={setPicture} />
        </div>
        <DialogFooter error={save.error?.message} busy={save.isPending} submit={location ? t`Save` : t`Add`} onCancel={onClose} />
      </form>
    </Modal>
  );
}

function parentOf(nodes: LocationNode[], id: string, parent?: string): string | undefined {
  for (const n of nodes) {
    if (n.id === id) return parent;
    const found = parentOf(n.children, id, n.id);
    if (found) return found;
  }
}

function DialogHeading({ id, title, subtitle }: { id: string; title: string; subtitle: string }) {
  return (
    <div className="space-y-1 text-center">
      <h3 id={`${id}-title`} className="text-2xl font-semibold text-base-content">
        {title}
      </h3>
      <p className="text-base-content/80">{subtitle}</p>
    </div>
  );
}

function DialogFooter({ error, busy, submit, onCancel }: { error?: string; busy: boolean; submit: string; onCancel: () => void }) {
  return (
    <>
      {error && <div className="alert alert-soft alert-error">{error}</div>}
      <DialogActions>
        <button type="button" className="btn btn-secondary btn-soft" onClick={onCancel}>
          <Trans>Cancel</Trans>
        </button>
        <button type="submit" className="btn btn-primary" disabled={busy}>
          {busy && <span className="loading loading-spinner loading-sm" />}
          {submit}
        </button>
      </DialogActions>
    </>
  );
}
