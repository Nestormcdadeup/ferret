/** The ⋯ button and its menu, on a thing's page (ItemMenu.tsx) and a place's (PlaceMenu.tsx). Closes on Escape or a tap elsewhere. */
import { t } from "@lingui/core/macro";
import { type ReactNode, useEffect, useRef, useState } from "react";

export function MoreMenu({ id, className = "", onOpen, children }: { id: string; className?: string; onOpen?: () => void; children: (close: () => void) => ReactNode }) {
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
        className="btn btn-soft btn-primary btn-sm btn-square shrink-0"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={t`More`}
        title={t`More`}
        onClick={() => (onOpen?.(), setOpen(!open))}
      >
        <span className="icon-[tabler--dots] size-5 shrink-0" />
      </button>
      {open && (
        <ul className="dropdown-menu dropdown-open:opacity-100 absolute end-0 top-full z-30 mt-1 max-h-[80dvh] w-72 max-w-[calc(100vw-2rem)] overflow-y-auto [&_.dropdown-item]:whitespace-normal" role="menu" aria-label={t`More`}>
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
