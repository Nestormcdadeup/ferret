/**
 * Guest links (server: lib/guest-links.ts): a QR code to print that shows a guest what's in a place, a box or a
 * collection, or everywhere. What opens: Guest.tsx.
 * - GuestLine, on a thing's, place's or collection's page: whether guests can see it and with which links; on a
 *   collection, making one (owners and admins; a place has it in PlaceMenu.tsx). GuestMenuItems, in a thing's ⋯ menu: Hide from guests, New guest link….
 * - GuestLinksCard (Settings → Household): all of them.
 * - GuestLinkDialog: one link — its code, copy, print, on/off, a new code, remove. GuestCode (#/guest-code/:id) prints it.
 * The code holds the address Ferret is open at right now: that's the one that works from here.
 */
import type { GuestLinkInput, GuestLinkPatch, GuestLinkSummary, ItemListing } from "@ferret/shared";
import { ph, plural, t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { useCollections } from "./Collections";
import { PlacePicker } from "./Combobox";
import { HelpLink } from "./HelpLink";
import { QrCode } from "./Labels";
import { api } from "./lib/api";
import { useCanEdit } from "./lib/auth";
import { guestCodeHref, itemHref } from "./lib/route";
import { copyText } from "./lib/secure-context";
import { DialogActions, Modal } from "./Modal";
import { TopBar } from "./Nav";
import { NotInPlan, usePlanFeature } from "./PlanUsage";
import { useCanShare } from "./Shares";

const HELP = "guide/guest-links.html";
export const guestUrl = (token: string) => `${window.location.origin}/#/g/${token}`;

type Target = { itemId: string } | { locationId: string } | { collectionId: string };

function useGuestLinks(householdId: string) {
  return useQuery({ queryKey: ["guest-links", householdId], queryFn: api.guestLinks, enabled: useCanShare(householdId) });
}

function useRefresh(householdId: string) {
  const qc = useQueryClient();
  return () => Promise.all([["guest-links", householdId], ["guest-access", householdId]].map((queryKey) => qc.invalidateQueries({ queryKey })));
}

const targetId = (target: Target) => ("itemId" in target ? target.itemId : "locationId" in target ? target.locationId : target.collectionId);

/** `changed` is anything that changes with where it is (its last change), so the answer is asked for again when it moves. */
function useGuestAccess(householdId: string, target: Target, changed?: string) {
  return useQuery({ queryKey: ["guest-access", householdId, targetId(target), changed], queryFn: () => api.guestAccess(target), placeholderData: (was) => was }).data;
}

/**
 * On a thing's, place's or collection's page: whether strangers can see it, and with which links. A thing's or a
 * place's page has what to do about it in its ⋯ menu; a collection has no menu, so making a link is here.
 */
export function GuestLine({ householdId, target, name, changed }: { householdId: string; target: Target; name: string; changed?: string }) {
  const canManage = useCanShare(householdId);
  const a = useGuestAccess(householdId, target, changed);
  const [open, setOpen] = useState<{ id: string } | "new" | null>(null);
  if (!a) return null;
  const canMake = canManage && "collectionId" in target;
  const seen = a.links.length > 0 && !a.hidden && !a.hiddenIn;
  if (!seen && !a.hidden && !(a.hiddenIn && a.links.length) && !canMake) return null;
  /** What the link shows, unless its name says so already or it's this very page. */
  const areaName = (l: (typeof a.links)[number]) => {
    if (!l.area || (l.area.kind !== "everything" && l.area.id === targetId(target))) return null;
    const area = l.area.kind === "everything" ? t`everything` : l.area.name;
    return area.trim().toLowerCase() === l.name.trim().toLowerCase() ? null : area;
  };
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
      {a.hidden ? (
        <span className="flex items-center gap-1 text-base-content/80">
          <span className="icon-[tabler--eye-off] size-4 shrink-0" />
          <Trans>Hidden from guests</Trans>
        </span>
      ) : a.hiddenIn && a.links.length ? (
        <span className="flex items-center gap-1 text-base-content/80">
          <span className="icon-[tabler--eye-off] size-4 shrink-0" />
          <span>
            <Trans>
              Hidden from guests: it's in <a className="link tap" href={itemHref(a.hiddenIn.id)}>{ph({ box: a.hiddenIn.name })}</a>
            </Trans>
          </span>
        </span>
      ) : seen ? (
        <span className="flex min-w-0 items-start gap-1 text-base-content/80">
          <span className="icon-[tabler--eye] mt-0.5 size-4 shrink-0" />
          <span className="min-w-0 break-words">
            {"locationId" in target
              ? plural(a.links.length, { one: "Guests can see what's here with the guest link", other: "Guests can see what's here with the guest links" })
              : plural(a.links.length, { one: "Guests can see this with the guest link", other: "Guests can see this with the guest links" })}{" "}
            {a.links.map((l, i) => (
              <span key={l.id}>
                {i > 0 && ", "}
                {canManage ? (
                  <button type="button" className="link tap" onClick={() => setOpen({ id: l.id })}>
                    {l.name}
                  </button>
                ) : (
                  l.name
                )}
                {areaName(l) && ` (${areaName(l)})`}
              </span>
            ))}
          </span>
        </span>
      ) : null}
      {canMake && (
        <button type="button" className="link link-primary tap flex items-center gap-1" onClick={() => setOpen("new")}>
          <span className="icon-[tabler--qrcode] size-4 shrink-0" />
          <Trans>New guest link…</Trans>
        </button>
      )}
      {open && <GuestLinkDialog householdId={householdId} linkId={open === "new" ? null : open.id} target={target} name={name} onClose={() => setOpen(null)} />}
    </div>
  );
}

/**
 * In a thing's ⋯ menu (ItemMenu.tsx): Hide from guests / Show to guests, for writers, once a link shows it or it's
 * hidden; and New guest link…, for owners and admins, on a box that isn't hidden.
 */
export function GuestMenuItems({ item, householdId, onNewLink, onDone }: { item: ItemListing; householdId: string; onNewLink: () => void; onDone: () => void }) {
  const canManage = useCanShare(householdId);
  const canEdit = useCanEdit(householdId);
  const qc = useQueryClient();
  const a = useGuestAccess(householdId, { itemId: item.id }, String(item.updatedAt));
  const hide = useMutation({
    mutationFn: (hiddenFromGuests: boolean) => api.updateItem(item.id, { hiddenFromGuests }),
    onSuccess: async () => {
      await Promise.all([["item", householdId], ["guest-access", householdId]].map((queryKey) => qc.invalidateQueries({ queryKey })));
      onDone();
    },
  });
  if (!a) return null;
  const canHide = canEdit && (a.hidden || (a.links.length > 0 && !a.hiddenIn));
  const canMake = canManage && item.isContainer && !item.disposition && !item.wanted && !a.hidden && !a.hiddenIn;
  if (!canHide && !canMake) return null;
  return (
    <>
      {canHide && (
        <li>
          <button type="button" className="dropdown-item" role="menuitem" disabled={hide.isPending} onClick={() => hide.mutate(!a.hidden)}>
            <span className={`${a.hidden ? "icon-[tabler--eye]" : "icon-[tabler--eye-off]"} size-5 shrink-0`} />
            {a.hidden ? t`Show to guests` : t`Hide from guests`}
          </button>
        </li>
      )}
      {canMake && (
        <li>
          <button type="button" className="dropdown-item" role="menuitem" onClick={onNewLink}>
            <span className="icon-[tabler--qrcode] size-5 shrink-0" />
            <Trans>New guest link…</Trans>
          </button>
        </li>
      )}
      {hide.isError && <li className="px-3 py-1 text-sm text-error">{hide.error.message}</li>}
      <li className="my-1 border-t border-base-content/10" role="separator" />
    </>
  );
}

/** Settings → Household: every guest link. */
export function GuestLinksCard({ householdId }: { householdId: string }) {
  const canManage = useCanShare(householdId);
  const links = useGuestLinks(householdId);
  const feature = usePlanFeature(householdId, "shareLinks");
  const [open, setOpen] = useState<string | "new" | null>(null);
  if (!canManage) return null;
  const rows = links.data?.data ?? [];
  return (
    <section className="card" aria-labelledby="guest-links">
      <div className="card-body gap-3">
        <h2 id="guest-links" className="card-title flex items-center gap-2">
          <span className="icon-[tabler--qrcode] size-5 text-primary" />
          <Trans>Guest links</Trans>
          <HelpLink page={HELP} label={t`Guest links`} />
        </h2>
        <p className="text-sm text-base-content/70">
          <Trans>A QR code or link for a room, a cabinet, a box or a collection: a guest opens it and sees what's in there, without an account. They see names, photos, where things are and your notes for guests, and only the other details you pick.</Trans>
        </p>
        {!feature.on && <NotInPlan feature="shareLinks" planName={feature.planName} />}
        {links.isError && <div className="alert alert-soft alert-error">{links.error.message}</div>}
        {rows.length > 0 && (
          <ul className="divide-y divide-base-content/10">
            {rows.map((l) => (
              <li key={l.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 py-3">
                <div className="min-w-0 flex-1 basis-48">
                  <p className="flex flex-wrap items-center gap-2 font-medium">
                    <span className="min-w-0 break-words">{l.name}</span>
                    {!l.on && (
                      <span className="badge badge-soft badge-sm">
                        <Trans>Off</Trans>
                      </span>
                    )}
                  </p>
                  <p className="text-sm text-base-content/70">
                    {areaText(l)} · {l.views ? plural(l.views, { one: "opened # time", other: "opened # times" }) : t`not opened yet`}
                  </p>
                </div>
                <button type="button" className="btn btn-soft btn-sm" onClick={() => setOpen(l.id)} aria-label={t`Show or change ${ph({ name: l.name })}`}>
                  <Trans>Show or change…</Trans>
                </button>
              </li>
            ))}
          </ul>
        )}
        {feature.on && (
          <button type="button" className="btn btn-soft btn-primary btn-wrap self-start" onClick={() => setOpen("new")}>
            <span className="icon-[tabler--plus] size-5" />
            <Trans>New guest link…</Trans>
          </button>
        )}
      </div>
      {open && <GuestLinkDialog householdId={householdId} linkId={open === "new" ? null : open} onClose={() => setOpen(null)} />}
    </section>
  );
}

const areaText = (l: GuestLinkSummary) =>
  !l.area ? t`What it showed was removed, so it shows nothing` : l.area.kind === "everything" ? t`Everything` : l.area.kind === "box" ? t`In the box ${ph({ name: l.area.name })}` : l.area.kind === "collection" ? t`The collection ${ph({ name: l.area.name })}` : t`In ${ph({ name: l.area.name })}`;

export function GuestLinkDialog({ householdId, linkId, target, name = "", onClose }: { householdId: string; linkId: string | null; target?: Target; name?: string; onClose: () => void }) {
  const [made, setMade] = useState<string | null>(linkId);
  const links = useGuestLinks(householdId);
  const link = made ? links.data?.data.find((l) => l.id === made) : undefined;
  return (
    <Modal id="guest-link" title={made ? (link?.name ?? t`Guest link`) : t`New guest link`} onClose={onClose}>
      {!made ? (
        <NewGuestLink householdId={householdId} target={target} name={name} onMade={(l) => setMade(l.id)} onClose={onClose} />
      ) : link ? (
        <OneGuestLink householdId={householdId} link={link} onClose={onClose} />
      ) : links.isError ? (
        <div className="alert alert-soft alert-error">{links.error.message}</div>
      ) : (
        <span className="loading loading-spinner mx-auto my-8 text-primary" />
      )}
    </Modal>
  );
}

function NewGuestLink({ householdId, target, name, onMade, onClose }: { householdId: string; target?: Target; name: string; onMade: (l: GuestLinkSummary) => void; onClose: () => void }) {
  const feature = usePlanFeature(householdId, "shareLinks");
  const refresh = useRefresh(householdId);
  const [kind, setKind] = useState<"place" | "collection" | "everything">("place");
  const [collectionId, setCollectionId] = useState("");
  const collections = useCollections(householdId);
  const [details, setDetails] = useState<string[]>([]);
  const [labels, setLabels] = useState(false);
  const [place, setPlace] = useState<string | null>(null);
  const create = useMutation({
    mutationFn: (input: GuestLinkInput) => api.createGuestLink(input),
    onSuccess: async (l) => {
      await refresh();
      onMade(l);
    },
  });
  if (!feature.on) return <NotInPlan feature="shareLinks" planName={feature.planName} />;
  const picked = kind === "everything" ? { everything: true } : kind === "collection" ? collectionId && { collectionId } : place && { locationId: place };
  const area = target ?? (picked || null);
  const inCollection = (area && "collectionId" in area && area.collectionId) || null;
  function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const typed = String(new FormData(e.currentTarget).get("name") ?? "").trim();
    if (area && typed) create.mutate({ name: typed, ...area, details: inCollection ? details : details.filter((d) => !d.startsWith("field:")), ...(!inCollection && { labels }) });
  }
  return (
    <form className="flex flex-col gap-4" onSubmit={onSubmit}>
      <p className="text-base-content/80">
        <Trans>Makes a QR code to print and a link to send. Anyone who opens it sees what's in there: names, photos, where things are and your notes for guests. Not values, your own notes, serial numbers or files, and they can't change anything.</Trans>
      </p>
      {!target && (
        <fieldset className="flex flex-col gap-2">
          <legend className="label-text">
            <Trans>What it shows</Trans>
          </legend>
          <label className="flex min-h-11 cursor-pointer items-center gap-3">
            <input type="radio" name="area" className="radio radio-primary" checked={kind === "place"} onChange={() => setKind("place")} />
            <Trans>One place, and everything inside it</Trans>
          </label>
          {kind === "place" && <PlacePicker householdId={householdId} id="guest-place" name="locationId" label={t`Place`} noneLabel={t`Pick a place`} value={place} onChange={setPlace} />}
          {(collections.data?.length ?? 0) > 0 && (
            <label className="flex min-h-11 cursor-pointer items-center gap-3">
              <input type="radio" name="area" className="radio radio-primary" checked={kind === "collection"} onChange={() => setKind("collection")} />
              <Trans>A collection, wherever its things are</Trans>
            </label>
          )}
          {kind === "collection" && (
            <select
              className="select"
              aria-label={t`Collection`}
              value={collectionId}
              onChange={(e) => {
                setCollectionId(e.target.value);
                setDetails([]); // another collection has other details
              }}
            >
              <option value="">{t`Pick a collection`}</option>
              {collections.data?.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          )}
          <label className="flex min-h-11 cursor-pointer items-center gap-3">
            <input type="radio" name="area" className="radio radio-primary" checked={kind === "everything"} onChange={() => setKind("everything")} />
            <Trans>Everything in this household</Trans>
          </label>
          <p className="text-sm text-base-content/70">
            <Trans>For a box, open its page and make the link there.</Trans>
          </p>
        </fieldset>
      )}
      <div>
        <label className="label-text" htmlFor="guest-name">
          <Trans>Name (guests see it)</Trans>
        </label>
        <input id="guest-name" name="name" className="input" defaultValue={name.slice(0, 80)} maxLength={80} required placeholder={t`e.g. Garage cabinet`} />
      </div>
      <DetailChoices householdId={householdId} collectionId={inCollection} value={details} onChange={setDetails} />
      {!inCollection && <LabelsSwitch on={labels} onChange={setLabels} />}
      {create.isError && <div className="alert alert-soft alert-error">{create.error.message}</div>}
      <DialogActions>
        <button type="button" className="btn btn-secondary btn-soft" onClick={onClose}>
          <Trans>Cancel</Trans>
        </button>
        <button type="submit" className="btn btn-primary" disabled={create.isPending || !area}>
          {create.isPending && <span className="loading loading-spinner loading-sm" />}
          <Trans>Make the link</Trans>
        </button>
      </DialogActions>
    </form>
  );
}

/** What else guests see of each thing. None to start with. */
function DetailChoices({ householdId, collectionId, value, onChange, disabled }: { householdId: string; /** Its things' own details can be shown too. */ collectionId: string | null; value: string[]; onChange: (details: string[]) => void; disabled?: boolean }) {
  const fields = useQuery({ queryKey: ["guest-details", householdId, collectionId], queryFn: () => api.guestDetails(collectionId!), enabled: Boolean(collectionId) });
  const choices = [
    { key: "quantity", label: t`How many` },
    { key: "brand", label: t`Brand` },
    { key: "model", label: t`Model` },
    ...(fields.data?.data ?? []).map((f) => ({ key: `field:${f.key}`, label: f.label })),
  ];
  return (
    <fieldset className="flex flex-col">
      <legend className="label-text">
        <Trans>Guests also see</Trans>
      </legend>
      <div className="grid gap-x-4 sm:grid-cols-2">
        {choices.map((c) => (
          <label key={c.key} className="flex min-h-11 cursor-pointer items-center gap-3">
            <input
              type="checkbox"
              className="checkbox checkbox-primary"
              checked={value.includes(c.key)}
              disabled={disabled}
              onChange={(e) => onChange(e.target.checked ? [...value, c.key] : value.filter((k) => k !== c.key))}
            />
            <span className="min-w-0 break-words">{c.label}</span>
          </label>
        ))}
      </div>
      {fields.isError && <p className="text-sm text-error">{fields.error.message}</p>}
    </fieldset>
  );
}

/** Labels already stuck on things: open for guests too? Not for a collection (its things are all over). */
function LabelsSwitch({ on, onChange, disabled }: { on: boolean; onChange: (on: boolean) => void; disabled?: boolean }) {
  return (
    <label className="flex cursor-pointer items-start gap-3">
      <input type="checkbox" className="switch switch-primary mt-0.5" checked={on} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      <span>
        <span className="block font-medium">
          <Trans>Labels open for guests too</Trans>
        </span>
        <span className="block text-sm text-base-content/70">
          <Trans>Someone who isn't signed in and scans a QR label here sees what that label is on and what's inside it, not the rest. For you, labels work as always.</Trans>
        </span>
      </span>
    </label>
  );
}

function OneGuestLink({ householdId, link, onClose }: { householdId: string; link: GuestLinkSummary; onClose: () => void }) {
  const refresh = useRefresh(householdId);
  const [copied, setCopied] = useState(false);
  const [asking, setAsking] = useState<"replace" | "remove" | null>(null);
  const [name, setName] = useState(link.name);
  const change = useMutation({ mutationFn: (patch: GuestLinkPatch) => api.updateGuestLink(link.id, patch), onSuccess: refresh });
  const replace = useMutation({
    mutationFn: () => api.replaceGuestLink(link.id),
    onSuccess: async () => {
      await refresh();
      setAsking(null);
    },
  });
  const remove = useMutation({
    mutationFn: () => api.deleteGuestLink(link.id),
    onSuccess: async () => {
      onClose();
      await refresh();
    },
  });
  const url = guestUrl(link.token);
  const error = change.error ?? replace.error ?? remove.error;
  const busy = change.isPending || replace.isPending || remove.isPending;
  const host = window.location.host;
  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-col items-center gap-3 text-center">
        <QrCode value={url} className={`size-52 rounded-box border border-base-content/10 p-2 ${link.on ? "" : "opacity-30"}`} />
        <p className="text-sm text-base-content/70">{areaText(link)}</p>
        <div className="flex flex-wrap justify-center gap-2">
          <a href={guestCodeHref(link.id)} className="btn btn-primary" onClick={onClose}>
            <span className="icon-[tabler--printer] size-5" />
            <Trans>Print…</Trans>
          </a>
          <button
            type="button"
            className="btn btn-soft"
            onClick={() =>
              void copyText(url).then(() => {
                setCopied(true);
                setTimeout(() => setCopied(false), 2000);
              })
            }
          >
            <span className={`${copied ? "icon-[tabler--check]" : "icon-[tabler--copy]"} size-5`} />
            {copied ? t`Copied` : t`Copy link`}
          </button>
          <a href={url} target="_blank" rel="noreferrer" className="btn btn-soft">
            <span className="icon-[tabler--eye] size-5" />
            <Trans>See what guests see</Trans>
          </a>
        </div>
        <p className="max-w-md text-sm text-base-content/70">
          <Trans>The code opens {ph({ address: host })}, the address you're using now. A guest's phone has to be able to reach it, so on a home network they need to be on your Wi-Fi.</Trans>
        </p>
      </div>
      <label className="flex cursor-pointer items-start gap-3">
        <input type="checkbox" className="switch switch-primary mt-0.5" checked={link.on} disabled={busy} onChange={(e) => change.mutate({ on: e.target.checked })} />
        <span>
          <span className="block font-medium">
            <Trans>On</Trans>
          </span>
          <span className="block text-sm text-base-content/70">
            <Trans>Off, the code stops working until you turn it on again. No need to print a new one.</Trans>
          </span>
        </span>
      </label>
      {link.area && link.area.kind !== "collection" && <LabelsSwitch on={link.labels} disabled={busy} onChange={(labels) => change.mutate({ labels })} />}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (name.trim()) change.mutate({ name: name.trim() });
        }}
      >
        <label className="label-text" htmlFor="guest-rename">
          <Trans>Name (guests see it)</Trans>
        </label>
        <div className="flex flex-wrap gap-2">
          <input id="guest-rename" className="input min-w-0 flex-1 basis-48" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} />
          {name.trim() && name.trim() !== link.name && (
            <button type="submit" className="btn btn-primary" disabled={busy}>
              <Trans>Save</Trans>
            </button>
          )}
        </div>
      </form>
      {link.area && (
        <DetailChoices householdId={householdId} collectionId={link.area.kind === "collection" ? link.area.id : null} value={link.details} disabled={busy} onChange={(details) => change.mutate({ details })} />
      )}
      {error && <div className="alert alert-soft alert-error">{error.message}</div>}
      <div className="flex flex-wrap items-center gap-3 border-t border-base-300 pt-4">
        {asking ? (
          <>
            <span className="text-sm text-base-content/80">
              {asking === "replace" ? (link.labels ? t`Every printed copy of this code stops working, and you print a new one. Labels keep opening for guests until you switch that off.` : t`Every printed copy of this code stops working, and you print a new one.`) : t`Every printed copy of this code stops working for good.`}
            </span>
            <button type="button" className="btn btn-error btn-sm" disabled={busy} onClick={() => (asking === "replace" ? replace.mutate() : remove.mutate())}>
              {asking === "replace" ? t`Make a new code` : t`Remove`}
            </button>
            <button type="button" className="btn btn-text btn-sm" onClick={() => setAsking(null)}>
              <Trans>Keep it</Trans>
            </button>
          </>
        ) : (
          <>
            <button type="button" className="btn btn-text btn-sm" onClick={() => setAsking("replace")}>
              <Trans>New code…</Trans>
            </button>
            <button type="button" className="btn btn-text btn-error btn-sm" onClick={() => setAsking("remove")}>
              <Trans>Remove…</Trans>
            </button>
          </>
        )}
      </div>
    </div>
  );
}

/** How wide the printed card is, in inches. */
const SIZES = { small: 2, medium: 3, large: 5 } as const;
type Size = keyof typeof SIZES;

/** #/guest-code/:id — one guest link's code on a card to print, cut out and stick up. */
export function GuestCode({ householdId, id }: { householdId: string; id: string }) {
  const links = useGuestLinks(householdId);
  const canManage = useCanShare(householdId);
  const [size, setSize] = useState<Size>("medium");
  const link = links.data?.data.find((l) => l.id === id);
  const w = SIZES[size];
  return (
    <div className="min-h-dvh bg-base-200 print:bg-white">
      <TopBar title={<Trans>Print a guest code</Trans>} back="#/settings" help={<HelpLink page={HELP} label={t`Guest links`} />} />
      <main className="mx-auto flex max-w-3xl flex-col gap-4 p-4 print:max-w-none print:p-0">
        {!canManage && (
          <div className="alert alert-soft alert-info print:hidden">
            <Trans>Only the household's owner and admins can manage guest links.</Trans>
          </div>
        )}
        {links.isError && <div className="alert alert-soft alert-error print:hidden">{links.error.message}</div>}
        {links.data && !link && (
          <div className="alert alert-soft alert-warning print:hidden">
            <Trans>That guest link was removed.</Trans>
          </div>
        )}
        {link && (
          <>
            <section className="card print:hidden">
              <div className="card-body flex-row flex-wrap items-end gap-3 p-4 sm:p-6">
                <div className="min-w-0 flex-1 basis-40">
                  <label className="label-text" htmlFor="guest-size">
                    <Trans>Size</Trans>
                  </label>
                  <select id="guest-size" className="select" value={size} onChange={(e) => setSize(e.target.value as Size)}>
                    <option value="small">{t`Small — 2 in (5 cm) wide`}</option>
                    <option value="medium">{t`Medium — 3 in (7.5 cm) wide`}</option>
                    <option value="large">{t`Large — 5 in (12.5 cm) wide`}</option>
                  </select>
                </div>
                <button type="button" className="btn btn-primary btn-wrap" onClick={() => window.print()}>
                  <span className="icon-[tabler--printer] size-5" />
                  <Trans>Print or save as PDF</Trans>
                </button>
              </div>
            </section>
            {/* Paper: always black on white, in inches. */}
            <div className="max-w-full self-center rounded-box border border-dashed border-black/40 bg-white text-center text-black print:self-start" style={{ width: `${w}in`, padding: `${w * 0.06}in` }}>
              <p className="font-bold break-words" style={{ fontSize: `${w * 0.085}in`, lineHeight: 1.2 }}>
                {link.name}
              </p>
              {/* White all round the code: scanners need it. */}
              <div style={{ padding: `${w * 0.05}in` }}>
                <QrCode value={guestUrl(link.token)} className="w-full" />
              </div>
              <p style={{ fontSize: `${w * 0.055}in`, lineHeight: 1.3 }}>
                <Trans>Guests: scan to see what's here</Trans>
              </p>
            </div>
          </>
        )}
      </main>
    </div>
  );
}
