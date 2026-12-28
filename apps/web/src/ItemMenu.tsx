/**
 * A thing's ⋯ menu in its top bar: what's done with it now and then, out of its details — print or export, look for
 * its manual; still here / can't find it / away for now (writers, while it's here); hide it from
 * guests, a guest link for a box; add another like it, merge with another. The page keeps what it *is*: where it's kept, when it was last seen, a missing or away banner.
 */
import type { ItemListing } from "@ferret/shared";
import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import { api } from "./lib/api";
import { GuestLinkDialog, GuestMenuItems } from "./GuestLinks";
import { itemSheetHref } from "./lib/route";
import { manualSearchUrl } from "./Links";
import { MoreMenu } from "./MoreMenu";
import { AwayDialog, useRefreshTracking } from "./Tracking";
import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";

export function ItemMenu({
  item,
  householdId,
  canEdit,
  onAddAnother,
  onMerge,
  onAddNote,
}: {
  item: ItemListing;
  householdId: string;
  canEdit: boolean;
  /** "Add another like this" (writers; not on a wanted thing). */
  onAddAnother?: () => void;
  onMerge?: () => void;
  /** A dated note on its life (writers). */
  onAddNote?: () => void;
}) {
  const [away, setAway] = useState(false);
  const [newGuestLink, setNewGuestLink] = useState(false);
  const refresh = useRefreshTracking(householdId);
  const seen = useMutation({ mutationFn: () => api.markSeen(item.id), onSuccess: refresh });
  const missing = useMutation({ mutationFn: () => api.markMissing(item.id), onSuccess: refresh });
  const tracking = canEdit && !item.disposition && !item.missingSince;
  const manual = manualSearchUrl(item);
  const error = seen.error ?? missing.error;

  return (
    <>
      <MoreMenu id="item-menu" onOpen={() => (seen.reset(), missing.reset())}>
        {(close) => (
          <>
            {tracking && (
              <>
                <li>
                  <button type="button" className="dropdown-item" role="menuitem" disabled={seen.isPending} onClick={() => seen.mutate(undefined, { onSuccess: close })}>
                    <span className="icon-[tabler--eye-check] size-5 shrink-0" />
                    {item.isContainer && item.contents ? t`Still here, with what's inside` : t`Still here`}
                  </button>
                </li>
                <li>
                  <button type="button" className="dropdown-item" role="menuitem" disabled={missing.isPending} onClick={() => missing.mutate(undefined, { onSuccess: close })}>
                    <span className="icon-[tabler--map-pin-question] size-5 shrink-0" />
                    <Trans>Can't find it</Trans>
                  </button>
                </li>
                {!item.away && !item.loan && (
                  <li>
                    <button type="button" className="dropdown-item" role="menuitem" onClick={() => (close(), setAway(true))}>
                      <span className="icon-[tabler--plane-departure] size-5 shrink-0" />
                      <Trans>Away for now…</Trans>
                    </button>
                  </li>
                )}
                <li className="my-1 border-t border-base-content/10" role="separator" />
              </>
            )}
            {onAddNote && (
              <li>
                <button type="button" className="dropdown-item" role="menuitem" onClick={() => (close(), onAddNote())}>
                  <span className="icon-[tabler--note] size-5 shrink-0" />
                  <Trans>Add a note</Trans>
                </button>
              </li>
            )}
            {onAddAnother && (
              <li>
                <button type="button" className="dropdown-item" role="menuitem" onClick={() => (close(), onAddAnother())}>
                  <span className="icon-[tabler--copy-plus] size-5 shrink-0" />
                  <Trans>Add another like this</Trans>
                </button>
              </li>
            )}
            {onMerge && (
              <li>
                <button type="button" className="dropdown-item" role="menuitem" onClick={() => (close(), onMerge())}>
                  <span className="icon-[tabler--arrow-merge] size-5 shrink-0" />
                  <Trans>Merge with…</Trans>
                </button>
              </li>
            )}
            {(onAddNote || onAddAnother || onMerge) && <li className="my-1 border-t border-base-content/10" role="separator" />}
            <GuestMenuItems item={item} householdId={householdId} onNewLink={() => (close(), setNewGuestLink(true))} onDone={close} />
            <li>
              <a className="dropdown-item" role="menuitem" href={itemSheetHref(item.id)} onClick={close}>
                <span className="icon-[tabler--file-export] size-5 shrink-0" />
                <Trans>Print or export</Trans>
              </a>
            </li>
            {manual && (
              <li>
                {/* A search link only: the browser opens it, nothing leaves Ferret. */}
                <a className="dropdown-item" role="menuitem" href={manual} target="_blank" rel="noreferrer" onClick={close}>
                  <span className="icon-[tabler--book] size-5 shrink-0" />
                  <Trans>Look for its manual on archive.org</Trans>
                </a>
              </li>
            )}
            {error && <li className="px-3 py-1 text-sm text-error">{error.message}</li>}
          </>
        )}
      </MoreMenu>
      {newGuestLink && <GuestLinkDialog householdId={householdId} linkId={null} target={{ itemId: item.id }} name={item.name} onClose={() => setNewGuestLink(false)} />}
      {away && <AwayDialog item={item} householdId={householdId} onClose={() => setAway(false)} />}
    </>
  );
}
