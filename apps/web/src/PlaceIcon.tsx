/**
 * How a place or a box is shown: a place's own picture, else the icon chosen for it, else its type's, else a door (a box:
 * today's package). Storage has two icons, empty and with something in it; "used" is whether Ferret knows of anything in
 * it, not how full it is. Rooms keep one, full or empty. The shelf, drawer, box… pairs are ours (icons/ferret.json,
 * drawn like Tabler's). Also the fields that set them, in the place dialog and the item editor.
 */
import type { Attachment, ContainerType, LocationNode, PlaceIconName, PlaceType } from "@ferret/shared";
import { containerTypes, guessContainerType, guessPlaceType, placeIcons, placeTypes } from "@ferret/shared/utils";
import { msg, ph, t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import type { MessageDescriptor } from "@lingui/core";
import { useQuery } from "@tanstack/react-query";
import { type ChangeEvent, type ReactNode, useEffect, useId, useMemo, useRef } from "react";
import { filesKey } from "./Files";
import { api } from "./lib/api";

type Look = { label: MessageDescriptor; icon: string; /** With something in it, when that looks different. */ used?: string };

const DOOR = "icon-[tabler--door]";
const PACKAGE = "icon-[tabler--package]";

export const PLACE_TYPES: Record<PlaceType, Look> = {
  room: { label: msg`Room`, icon: DOOR },
  closet: { label: msg`Closet`, icon: "icon-[tabler--hanger]" },
  shelf: { label: msg`Shelf`, icon: "icon-[ferret--shelf-empty]", used: "icon-[ferret--shelf-used]" },
  cabinet: { label: msg`Cabinet`, icon: "icon-[ferret--cabinet-empty]", used: "icon-[ferret--cabinet-used]" },
  drawer: { label: msg`Drawer`, icon: "icon-[ferret--drawer-empty]", used: "icon-[ferret--drawer-used]" },
  workbench: { label: msg`Workbench`, icon: "icon-[ferret--workbench-empty]", used: "icon-[ferret--workbench-used]" },
  floor: { label: msg`Floor`, icon: "icon-[tabler--stairs]" },
  garage: { label: msg`Garage`, icon: "icon-[tabler--car-garage]" },
  outside: { label: msg`Outside`, icon: "icon-[tabler--trees]" },
  other: { label: msg`Other`, icon: "icon-[tabler--map-pin]" },
};

export const CONTAINER_TYPES: Record<ContainerType, Look> = {
  box: { label: msg`Box`, icon: "icon-[ferret--box-empty]", used: "icon-[ferret--box-used]" },
  bin: { label: msg`Bin`, icon: "icon-[ferret--bin-empty]", used: "icon-[ferret--bin-used]" },
  drawer: { label: msg`Drawer`, icon: "icon-[ferret--drawer-empty]", used: "icon-[ferret--drawer-used]" },
  toolbox: { label: msg`Toolbox`, icon: "icon-[ferret--toolbox-empty]", used: "icon-[ferret--toolbox-used]" },
  case: { label: msg`Case`, icon: "icon-[ferret--case-empty]", used: "icon-[ferret--case-used]" },
  bag: { label: msg`Bag`, icon: "icon-[ferret--bag-empty]", used: "icon-[ferret--bag-used]" },
  basket: { label: msg`Basket`, icon: "icon-[ferret--basket-empty]", used: "icon-[ferret--basket-used]" },
  suitcase: { label: msg`Suitcase`, icon: "icon-[ferret--suitcase-empty]", used: "icon-[ferret--suitcase-used]" },
  fridge: { label: msg`Fridge or freezer`, icon: "icon-[ferret--fridge-empty]", used: "icon-[ferret--fridge-used]" },
  other: { label: msg`Other`, icon: PACKAGE },
};

const CHOSEN: Record<PlaceIconName, Look> = {
  sofa: { label: msg`Sofa`, icon: "icon-[tabler--sofa]" },
  bed: { label: msg`Bed`, icon: "icon-[tabler--bed]" },
  bath: { label: msg`Bath`, icon: "icon-[tabler--bath]" },
  kitchen: { label: msg`Kitchen`, icon: "icon-[tabler--tools-kitchen-2]" },
  laundry: { label: msg`Laundry`, icon: "icon-[tabler--wash-machine]" },
  desk: { label: msg`Desk`, icon: "icon-[tabler--desk]" },
  tv: { label: msg`TV`, icon: "icon-[tabler--device-tv]" },
  nursery: { label: msg`Nursery`, icon: "icon-[tabler--baby-carriage]" },
  gym: { label: msg`Gym`, icon: "icon-[tabler--barbell]" },
  books: { label: msg`Books`, icon: "icon-[tabler--books]" },
  workshop: { label: msg`Workshop`, icon: "icon-[tabler--hammer]" },
  bike: { label: msg`Bikes`, icon: "icon-[tabler--bike]" },
  music: { label: msg`Music`, icon: "icon-[tabler--music]" },
  art: { label: msg`Art`, icon: "icon-[tabler--palette]" },
  plants: { label: msg`Plants`, icon: "icon-[tabler--plant-2]" },
  camping: { label: msg`Camping`, icon: "icon-[tabler--tent]" },
  pool: { label: msg`Pool`, icon: "icon-[tabler--pool]" },
  grill: { label: msg`Grill`, icon: "icon-[tabler--grill]" },
  armchair: { label: msg`Armchair`, icon: "icon-[tabler--armchair]" },
  basement: { label: msg`Basement`, icon: "icon-[tabler--stairs-down]" },
  warehouse: { label: msg`Storage unit`, icon: "icon-[tabler--building-warehouse]" },
  servers: { label: msg`Servers`, icon: "icon-[tabler--server-2]" },
  games: { label: msg`Games`, icon: "icon-[tabler--device-gamepad-2]" },
  hallway: { label: msg`Hallway`, icon: "icon-[ferret--hallway]" },
};

// `?.`: a phone still on an older version of the app may meet a type it doesn't know yet.
const iconOf = (chosen: PlaceIconName | null | undefined, look: Look | undefined, used: boolean) => (chosen && CHOSEN[chosen]?.icon) || (used && look?.used) || look?.icon;

/** A place's icon. */
export const placeIcon = (n: { type?: PlaceType | null; icon?: PlaceIconName | null }, used: boolean) => iconOf(n.icon, n.type ? PLACE_TYPES[n.type] : undefined, used) ?? DOOR;
/** A box's icon; `contents`: how many things are in it. */
export const boxIcon = (b: { containerType?: ContainerType | null; containerIcon?: PlaceIconName | null; contents: number }) =>
  iconOf(b.containerIcon, b.containerType ? CONTAINER_TYPES[b.containerType] : undefined, b.contents > 0) ?? PACKAGE;
/** The icon of a thing without a photo: a box's, or a plain thing's. */
export const thingIcon = (it: Parameters<typeof boxIcon>[0] & { isContainer: boolean }) => (it.isContainer ? boxIcon(it) : "icon-[tabler--box]");

/** A place's picture or icon. Its name is always beside it, so it's only for the eye. */
export function PlaceIcon({ node: n, className = "size-5", photo = "size-7" }: { node: Pick<LocationNode, "type" | "icon" | "photoId" | "totalCount">; className?: string; /** The picture's size: larger than an icon's, or there's nothing to see. */ photo?: string }) {
  return n.photoId ? (
    <img src={api.thumbnailUrl(n.photoId)} alt="" loading="lazy" className={`${photo} shrink-0 rounded-selector object-cover`} />
  ) : (
    <span className={`${placeIcon(n, n.totalCount > 0)} ${className} shrink-0`} aria-hidden="true" />
  );
}

// ── Choosing them ───────────────────────────────────────────────────────────

/** A choice as a tile, one of a radio group. */
function Tile({ name, checked, onChoose, label, children }: { name: string; checked: boolean; onChoose: () => void; label: string; children: ReactNode }) {
  return (
    <label className="relative flex min-h-16 cursor-pointer flex-col items-center justify-center gap-1 rounded-field border border-base-content/20 p-2 text-center text-xs text-base-content hover:bg-base-200 has-checked:border-primary has-checked:bg-primary/10 has-focus-visible:outline-2 has-focus-visible:outline-primary">
      <input type="radio" name={name} className="sr-only" checked={checked} onChange={onChoose} />
      {children}
      <span className="max-w-full break-words">{label}</span>
    </label>
  );
}
const TILES = "grid grid-cols-[repeat(auto-fill,minmax(5.25rem,1fr))] gap-2";

function Kinds<K extends string>({ legend, options, looks, value, onChange, unset, suggested }: { legend: string; options: readonly K[]; looks: Record<K, Look>; value: K | null; onChange: (value: K | null) => void; unset: string; suggested: K | null }) {
  const name = useId();
  return (
    <fieldset className="space-y-2">
      <legend className="label-text">{legend}</legend>
      {suggested && !value && (
        <button type="button" className="btn btn-soft btn-primary btn-sm btn-wrap min-h-11" onClick={() => onChange(suggested)}>
          <span className={`${looks[suggested].used ?? looks[suggested].icon} size-5 shrink-0`} />
          <Trans>Sounds like: {ph({ type: t(looks[suggested].label) })}. Use it</Trans>
        </button>
      )}
      <div className={TILES}>
        <Tile name={name} checked={!value} onChoose={() => onChange(null)} label={t`Not set`}>
          <span className={`${unset} size-6`} />
        </Tile>
        {options.map((k) => (
          <Tile key={k} name={name} checked={value === k} onChoose={() => onChange(k)} label={t(looks[k].label)}>
            <span className={`${looks[k].used ?? looks[k].icon} size-6`} />
          </Tile>
        ))}
      </div>
    </fieldset>
  );
}

export function PlaceTypeField({ name, value, onChange }: { name: string; value: PlaceType | null; onChange: (value: PlaceType | null) => void }) {
  return <Kinds legend={t`What it is`} options={placeTypes} looks={PLACE_TYPES} value={value} onChange={onChange} unset={DOOR} suggested={guessPlaceType(name)} />;
}
export function ContainerTypeField({ name, value, onChange }: { name: string; value: ContainerType | null; onChange: (value: ContainerType | null) => void }) {
  return <Kinds legend={t`What kind`} options={containerTypes} looks={CONTAINER_TYPES} value={value} onChange={onChange} unset={PACKAGE} suggested={guessContainerType(name)} />;
}

/** An icon of its own: folded away until wanted, since its type's usually does. */
export function OwnIconField({ value, onChange, typeIcon }: { value: PlaceIconName | null; onChange: (value: PlaceIconName | null) => void; /** What it has without one. */ typeIcon: string }) {
  const name = useId();
  return (
    <details className="group" open={value ? true : undefined}>
      <summary className="label-text flex min-h-11 cursor-pointer list-none items-center gap-1 [&::-webkit-details-marker]:hidden">
        <span className="icon-[tabler--chevron-right] size-4 shrink-0 transition-transform group-open:rotate-90 rtl:rotate-180" aria-hidden="true" />
        <Trans>Choose another icon</Trans>
      </summary>
      <fieldset className={TILES}>
        <legend className="sr-only">
          <Trans>Icon</Trans>
        </legend>
        <Tile name={name} checked={!value} onChoose={() => onChange(null)} label={t`From its type`}>
          <span className={`${typeIcon} size-6`} />
        </Tile>
        {placeIcons.map((k) => (
          <Tile key={k} name={name} checked={value === k} onChoose={() => onChange(k)} label={t(CHOSEN[k].label)}>
            <span className={`${CHOSEN[k].icon} size-6`} />
          </Tile>
        ))}
      </fieldset>
    </details>
  );
}

/** A place's picture: one of its photos (by id), a new one (the file), or none. */
export type Picture = string | File | null;

/** Saves what was picked, if it changed. */
export async function savePicture(locationId: string, was: string | null, now: Picture) {
  if (now instanceof File) await api.setMainPhoto((await api.uploadFile({ locationId }, now, "photo")).id);
  else if (now && now !== was) await api.setMainPhoto(now);
  else if (!now && was) await api.unsetMainPhoto(was);
}

export function PictureField({ householdId, locationId, value, onChange }: { householdId: string; /** Not for a place being added: it has no photos yet. */ locationId?: string; value: Picture; onChange: (value: Picture) => void }) {
  const name = useId();
  const picker = useRef<HTMLInputElement>(null);
  const of = { locationId: locationId ?? "" };
  const files = useQuery({ queryKey: filesKey(householdId, of), queryFn: () => api.listFiles(of), enabled: Boolean(locationId) });
  const photos = (files.data?.data ?? []).filter((f: Attachment) => f.kind === "photo");
  const preview = useMemo(() => (value instanceof File ? URL.createObjectURL(value) : null), [value]);
  useEffect(() => () => void (preview && URL.revokeObjectURL(preview)), [preview]);
  return (
    <fieldset className="space-y-2">
      <legend className="label-text">
        <Trans>Picture</Trans>
      </legend>
      <p className="text-sm text-base-content/70">
        <Trans>Shown instead of its icon. Guests see the icon.</Trans>
      </p>
      {(photos.length > 0 || preview) && (
        <div className={TILES}>
          <Tile name={name} checked={!value} onChoose={() => onChange(null)} label={t`No picture`}>
            <span className="icon-[tabler--photo-off] size-6" />
          </Tile>
          {preview && (
            <Tile name={name} checked onChoose={() => {}} label={t`New picture`}>
              <img src={preview} alt="" className="size-12 rounded-selector object-cover" />
            </Tile>
          )}
          {photos.map((p, i) => (
            <Tile key={p.id} name={name} checked={value === p.id} onChoose={() => onChange(p.id)} label={t`Photo ${ph({ number: i + 1 })}`}>
              <img src={api.thumbnailUrl(p.id)} alt="" loading="lazy" className="size-12 rounded-selector object-cover" />
            </Tile>
          ))}
        </div>
      )}
      <button type="button" className="btn btn-soft btn-secondary btn-sm" onClick={() => picker.current?.click()}>
        <span className="icon-[tabler--camera-plus] size-4" />
        <Trans>Add a picture</Trans>
      </button>
      <input
        ref={picker}
        type="file"
        hidden
        accept="image/*"
        onChange={(e: ChangeEvent<HTMLInputElement>) => {
          if (e.target.files?.[0]) onChange(e.target.files[0]);
          e.target.value = ""; // the same file again
        }}
      />
    </fieldset>
  );
}
