/**
 * Putting things in the order they're really in: a box's drawers, a shelf's boxes, a cabinet's shelves, a house's rooms.
 * The order is kept on what holds them (server: arrangeContents and arrangePlaces, lib/inventory.ts), and guests see it too.
 */
import { ph, t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { useMutation } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { api } from "./lib/api";

export function ArrangeButton({ onClick }: { onClick: () => void }) {
  return (
    <button type="button" className="btn btn-text btn-sm shrink-0" onClick={onClick}>
      <span className="icon-[tabler--arrows-sort] size-4" />
      <Trans>Arrange</Trans>
    </button>
  );
}

export interface Arranged {
  id: string;
  name: string;
  icon: string;
  /** Its picture, shown instead of the icon. */
  photoId?: string;
}

/** Box 2 before Box 10. */
const byName = (things: Arranged[]) => [...things].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" }));

/** Moved up and down, or straight to the top; saved when done. */
export function Arrange({
  things,
  save: saveOrder,
  undo,
  onDone,
  onCancel,
}: {
  things: Arranged[];
  save: (ids: string[]) => Promise<unknown>;
  /** They have an order of their own: the button that takes it away, in words. */
  undo: string | null;
  onDone: () => Promise<void>;
  onCancel: () => void;
}) {
  const [order, setOrder] = useState(things); // as it was when this opened: a refresh doesn't undo the moves
  const [said, setSaid] = useState("");
  const list = useRef<HTMLUListElement>(null);
  const save = useMutation({ mutationFn: (ids: string[]) => saveOrder(ids), onSuccess: onDone });
  function move(from: number, to: number) {
    const next = [...order];
    const [it] = next.splice(from, 1);
    next.splice(to, 0, it!);
    setOrder(next);
    setSaid(t`${ph({ name: it!.name })}: ${ph({ position: to + 1 })} of ${ph({ total: next.length })}`);
    // The keyboard stays on the thing moved, on a button that still does something.
    const was = document.activeElement?.getAttribute("data-move");
    requestAnimationFrame(() => {
      const row = list.current?.children[to];
      (row?.querySelector<HTMLElement>(`[data-move="${was}"]:not(:disabled)`) ?? row?.querySelector<HTMLElement>("button:not(:disabled)"))?.focus();
    });
  }
  return (
    // `data-arranging`: the phone's floating + steps aside (Nav.tsx), or it would sit on Save.
    <div className="flex flex-col gap-3" data-arranging>
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <p className="min-w-0 flex-1 basis-60 text-sm text-base-content/70">
          <Trans>Put them in the order they're really in, top to bottom. Guests see the same order.</Trans>
        </p>
        <button type="button" className="btn btn-text btn-sm" disabled={save.isPending} onClick={() => (setOrder(byName(order)), setSaid(t`Sorted by name`))}>
          <span className="icon-[tabler--sort-ascending-letters] size-4" />
          <Trans>Sort by name</Trans>
        </button>
      </div>
      <ul ref={list} className="card divide-y divide-base-content/10">
        {order.map((it, i) => {
          const buttons = [
            { key: "top", label: t`Move ${ph({ name: it.name })} to the top`, icon: "icon-[tabler--arrow-bar-to-up]", to: 0, off: i === 0 },
            { key: "up", label: t`Move ${ph({ name: it.name })} up`, icon: "icon-[tabler--arrow-up]", to: i - 1, off: i === 0 },
            { key: "down", label: t`Move ${ph({ name: it.name })} down`, icon: "icon-[tabler--arrow-down]", to: i + 1, off: i === order.length - 1 },
          ];
          return (
            <li key={it.id} className="flex items-center gap-2 py-1 ps-4 pe-1">
              {it.photoId ? <img src={api.thumbnailUrl(it.photoId)} alt="" className="size-7 shrink-0 rounded-selector object-cover" /> : <span className={`${it.icon} size-5 shrink-0 text-base-content/70`} />}
              <span className="min-w-0 flex-1 break-words text-base-content">{it.name}</span>
              <span className="flex shrink-0">
                {buttons.map((b) => (
                  <button key={b.key} type="button" data-move={b.key} className="btn btn-text btn-square size-11" aria-label={b.label} disabled={b.off || save.isPending} onClick={() => move(i, b.to)}>
                    <span className={`${b.icon} size-5`} />
                  </button>
                ))}
              </span>
            </li>
          );
        })}
      </ul>
      <p className="sr-only" role="status">
        {said}
      </p>
      {save.isError && <div className="alert alert-soft alert-error text-sm">{save.error.message}</div>}
      <div className="sticky bottom-[var(--tabbar,0px)] z-[5] -mx-4 flex flex-wrap items-center justify-end gap-3 border-t border-base-300 bg-base-200/95 px-4 py-3 backdrop-blur-md">
        {undo && (
          <button type="button" className="btn btn-text me-auto" disabled={save.isPending} onClick={() => save.mutate([])}>
            {undo}
          </button>
        )}
        <button type="button" className="btn btn-secondary btn-soft" disabled={save.isPending} onClick={onCancel}>
          <Trans>Cancel</Trans>
        </button>
        <button type="button" className="btn btn-primary" disabled={save.isPending} onClick={() => save.mutate(order.map((it) => it.id))}>
          <Trans>Save the order</Trans>
        </button>
      </div>
    </div>
  );
}
