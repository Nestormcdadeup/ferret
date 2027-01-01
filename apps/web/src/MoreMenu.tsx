/** What's done with a page's own thing, in its top bar: Edit, then the ⋯ button and its menu, on a thing's page (ItemMenu.tsx) and a place's (PlaceMenu.tsx). Closes on Escape or a tap elsewhere. */
import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { type ReactNode, useEffect, useRef, useState } from "react";

/** Edit, in the same spot on every page that has one: the top bar, before the ⋯. */
export function EditButton({ onClick }: { onClick: () => void }) {
  return (
    <button type="button" className="btn btn-soft btn-primary btn-sm shrink-0" aria-label={t`Edit`} onClick={onClick}>
      <span className="icon-[tabler--pencil] size-4" />
      {/* On a phone: the pencil alone (the bar has the bell and account too). */}
      <span className="max-sm:sr-only"><Trans>Edit</Trans></span>
    </button>
  );
}

export function MoreMenu({
  id,
  className = "",
  button = { icon: "icon-[tabler--dots] size-5", label: t`More`, className: "btn-soft btn-primary btn-square" },
  width = "w-72",
  onOpen,
  children,
}: {
  id: string;
  className?: string;
  /** Another button than the ⋯: a + that asks what to add. */
  button?: { icon: string; label: string; className: string };
  width?: string;
  onOpen?: () => void;
  children: (close: () => void) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onEvent = (e: MouseEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent ? e.key === "Escape" : !root.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("click", onEvent);
    document.addEventListener("keydown", onEvent);
    return () => {
      document.removeEventListener("click", onEvent);
      document.removeEventListener("keydown", onEvent);
    };
  }, [open]);
  return (
    <div id={id} ref={root} className={`dropdown relative inline-flex ${open ? "open" : ""} ${className}`}>
      <button
        type="button"
        className={`btn btn-sm shrink-0 ${button.className}`}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={button.label}
        title={button.label}
        onClick={() => (onOpen?.(), setOpen(!open))}
      >
        <span className={`${button.icon} shrink-0`} />
      </button>
      {open && (
        <ul className={`dropdown-menu dropdown-open:opacity-100 absolute end-0 top-full z-30 mt-1 max-h-[80dvh] ${width} max-w-[calc(100vw-2rem)] overflow-y-auto [&_.dropdown-item]:whitespace-normal`} role="menu" aria-label={button.label}>
          {children(() => setOpen(false))}
        </ul>
      )}
    </div>
  );
}

export function MenuButton({ icon, onClick, danger = false, children }: { icon: string; onClick: () => void; danger?: boolean; children: ReactNode }) {
  return (
    <li>
      <button type="button" className={`dropdown-item ${danger ? "text-error" : ""}`} role="menuitem" onClick={onClick}>
        <span className={`${icon} size-5 shrink-0`} />
        {children}
      </button>
    </li>
  );
}

export const MenuLine = () => <li className="my-1 border-t border-base-content/10" role="separator" />;
