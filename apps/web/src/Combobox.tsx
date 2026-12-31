/**
 * Type-to-filter pickers, for lists that grow too long for a <select>: items
 * (the 10 most recently changed until you type, then a search) and places
 * (filtered by their path). The chosen id goes in a hidden input named `name`,
 * so forms read it from FormData like any field. FlyonUI input + dropdown menu,
 * opened by React; keyboard: ↑/↓, Enter, Escape.
 *
 * What's typed isn't chosen until it's picked, so Save mustn't drop it. While text is left in one, its input is invalid
 * (`setCustomValidity`), and the browser stops the form's submit for it — no form has to check. `onInvalid` then takes
 * the one choice with that name and saves, asks (`onUnknown`), or says to pick one. A Save button that isn't its
 * form's submit calls `pickersReady` first.
 */
import { useQuery } from "@tanstack/react-query";
import { type ReactNode, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { api } from "./lib/api";
import { usePlaces } from "./lib/places";
import { t, ph } from "@lingui/core/macro";

export interface Choice {
  id: string;
  label: string;
  /** A second line, e.g. where an item is kept. */
  detail?: string | null;
  /** A thumbnail, for items with a photo. */
  image?: string;
  /** Does something new (e.g. "Create …") rather than picking what's there: Enter takes it only once ↑/↓ or the mouse is on it. */
  action?: boolean;
}

/** The Save button `pickersReady` is checking for, to press again once the picker is settled. */
let pressed: HTMLElement | null = null;

/**
 * For a Save button that doesn't submit the pickers' form: false when something typed in one isn't settled yet. The
 * picker takes it from there, and presses the button again itself. Looks in the button's dialog, else the page.
 */
export function pickersReady(button: HTMLElement, within: Element = button.closest('[role="dialog"]') ?? document.body) {
  pressed = button;
  try {
    return [...within.querySelectorAll<HTMLInputElement>("input[data-picker]")].every((input) => input.checkValidity());
  } finally {
    pressed = null;
  }
}

export function Combobox(props: {
  id: string;
  name: string;
  label: string;
  placeholder: string;
  value: Choice | null;
  onChange: (choice: Choice | null) => void;
  /** Choices for what's been typed so far. */
  choices: Choice[];
  onQuery: (query: string) => void;
  loading?: boolean;
  /** Above the choices, e.g. "Recently changed" before anything is typed. */
  heading?: string;
  /** What "nothing chosen" means here, e.g. "No particular place" (offered as the first choice). */
  noneLabel?: string;
  empty?: ReactNode;
  disabled?: boolean;
  /** Where what's typed can become a name (lib/name-caps.ts). */
  autoCapitalize?: string;
  /** On Save, what's typed is nobody's name: ask what to do, then `save` (it drops the text). Without it, Save stops and says to pick one. */
  onUnknown?: (typed: string, save: () => void) => void;
  /** Not part of what the form saves (it has its own button), so what's typed here never stops Save. */
  separate?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  /** The highlighted choice; null until ↑/↓ or the mouse moves it. */
  const [moved, setActive] = useState<number | null>(null);
  const listId = useId();
  const box = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  /** Why Save stopped here. */
  const [problem, setProblem] = useState<string | null>(null);
  /** Save was pressed while the choices were still loading: what to run once they're here. */
  const [waiting, setWaiting] = useState<(() => void) | null>(null);
  /** What was typed is settled: save again. */
  const [again, setAgain] = useState<(() => void) | null>(null);
  const options: (Choice | null)[] = [...(props.noneLabel && !text ? [null] : []), ...props.choices];
  // The first choice, unless it would make something: a typo and Enter mustn't.
  const active = moved ?? (options[0]?.action ? -1 : 0);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open]);

  useLayoutEffect(() => {
    input.current?.setCustomValidity(text.trim() && !props.separate ? t`Pick one from the list, or clear what you typed.` : "");
  });

  useEffect(() => {
    if (!waiting || props.loading) return;
    setWaiting(null);
    settle(waiting);
  });

  useEffect(() => {
    if (!again) return;
    setAgain(null);
    // After every effect of this render: a form's mutation takes the new choice in an effect that runs after this one.
    setTimeout(again);
  }, [again]);

  /** Save was pressed with text left here. */
  function onInvalid(e: React.FormEvent<HTMLInputElement>) {
    e.preventDefault(); // the browser's own bubble would cover the choices
    const button = pressed;
    const form = e.currentTarget.form;
    if (button) return settle(() => button.click());
    if (!form) return;
    const invalid = [...form.elements].filter((el) => el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement).filter((el) => el.willValidate && !el.validity.valid);
    // An ordinary field first (the browser shows it), then one picker at a time.
    if (invalid.some((el) => !el.hasAttribute("data-picker")) || invalid[0] !== e.currentTarget) return;
    settle(() => form.requestSubmit());
  }

  function settle(save: () => void) {
    if (props.loading) return setWaiting(() => save);
    const typed = text.trim();
    const same = props.choices.filter((c) => !c.action && c.label.trim().toLowerCase() === typed.toLowerCase());
    if (same.length === 1) {
      choose(same[0]!);
      setAgain(() => save);
    } else if (!same.length && props.onUnknown) {
      setOpen(false);
      props.onUnknown(typed, () => {
        clear();
        setAgain(() => save);
      });
    } else {
      setProblem(same.length ? t`More than one is called "${ph({ name: typed })}". Pick the one you mean.` : t`Nothing here is called "${ph({ name: typed })}". Pick one from the list, or clear what you typed.`);
      setOpen(true);
      input.current?.focus();
      input.current?.scrollIntoView({ block: "center" });
    }
  }

  function clear() {
    setText("");
    setProblem(null);
    setWaiting(null);
    props.onQuery("");
  }

  function type(value: string) {
    setText(value);
    setProblem(null);
    setWaiting(null);
    setActive(null);
    setOpen(true);
    props.onQuery(value);
  }

  function choose(choice: Choice | null) {
    props.onChange(choice);
    clear();
    setOpen(false);
  }

  function onKeyDown(e: React.KeyboardEvent) {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (!open) return setOpen(true);
      const next = e.key === "ArrowDown" ? active + 1 : active < 0 ? options.length - 1 : active - 1;
      setActive((next + options.length) % Math.max(options.length, 1));
    } else if (e.key === "Enter" && open) {
      e.preventDefault(); // don't submit the form
      if (options[active] !== undefined) choose(options[active]!);
    } else if (e.key === "Escape" && open) {
      e.stopPropagation(); // close the list, not the dialog
      setOpen(false);
    }
  }

  const showing = open && !props.disabled;
  return (
    <div ref={box} className={`dropdown relative w-full ${showing ? "open" : ""}`}>
      <label className="label-text" htmlFor={props.id}>
        {props.label}
      </label>
      <input type="hidden" name={props.name} value={props.value?.id ?? ""} />
      <div className={`input ${problem ? "is-invalid" : ""}`}>
        <span className="icon-[tabler--search] my-auto me-2 size-4 shrink-0 text-base-content/70" />
        <input
          ref={input}
          id={props.id}
          data-picker
          onInvalid={onInvalid}
          aria-invalid={problem ? true : undefined}
          aria-describedby={problem ? `${listId}-problem` : undefined}
          // A chosen value shows as the placeholder (typing searches); in full colour so it reads as chosen.
          className={`grow ${props.value ? "placeholder:text-base-content" : ""}`}
          role="combobox"
          aria-expanded={showing}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={showing && options[active] !== undefined ? `${listId}-${active}` : undefined}
          autoComplete="off"
          autoCapitalize={props.autoCapitalize}
          disabled={props.disabled}
          placeholder={props.value ? props.value.label : props.placeholder}
          value={text}
          onChange={(e) => type(e.target.value)}
          onFocus={() => setOpen(true)}
          onKeyDown={onKeyDown}
        />
        {props.loading && (showing || waiting) && <span className="loading loading-spinner loading-xs my-auto" />}
        {props.value && !text && (
          <button type="button" className="btn btn-text btn-xs btn-circle my-auto" aria-label={t`Clear ${ph({ label: props.label })}`} onClick={() => choose(null)}>
            <span className="icon-[tabler--x] size-4" />
          </button>
        )}
        {text && !props.disabled && (
          <button type="button" className="btn btn-text btn-xs btn-circle my-auto" aria-label={t`Clear what you typed`} onClick={() => (clear(), input.current?.focus())}>
            <span className="icon-[tabler--x] size-4" />
          </button>
        )}
      </div>
      {problem && (
        <p id={`${listId}-problem`} className="mt-1 text-sm text-error" role="alert">
          {problem}
        </p>
      )}
      {props.value && !showing && props.value.detail && <p className="helper-text truncate">{props.value.detail}</p>}
      {showing && (
        <ul
          id={listId}
          role="listbox"
          aria-label={props.label}
          className="dropdown-menu dropdown-open:opacity-100 absolute start-0 top-full z-20 mt-1 max-h-72 w-full min-w-0 overflow-y-auto"
        >
          {props.heading && <li className="dropdown-title px-3 text-xs">{props.heading}</li>}
          {options.map((o, i) => (
            <li
              key={o?.id ?? "none"}
              id={`${listId}-${i}`}
              role="option"
              aria-selected={i === active}
              className={`dropdown-item cursor-pointer gap-3 px-3 ${i === active ? "dropdown-active bg-base-content/10" : ""}`}
              onMouseEnter={() => setActive(i)}
              onMouseDown={(e) => e.preventDefault()} // keep focus in the input
              onClick={() => choose(o)}
            >
              {o?.image ? (
                <img src={o.image} alt="" className="size-8 shrink-0 rounded-field object-cover" />
              ) : props.choices.some((c) => c.image) ? (
                <span className="flex size-8 shrink-0 items-center justify-center rounded-field bg-base-200 text-base-content/40">
                  <span className={`${o ? "icon-[tabler--box]" : "icon-[tabler--circle-off]"} size-4`} />
                </span>
              ) : null}
              {o?.action && <span className="icon-[tabler--plus] size-4 shrink-0 text-primary" />}
              <span className="min-w-0 flex-1">
                <span className={`block truncate ${o ? "text-base-content" : "text-base-content/70"}`}>{o ? o.label : props.noneLabel}</span>
                {o?.detail && <span className="block truncate text-xs text-base-content/70">{o.detail}</span>}
              </span>
              {o?.id === props.value?.id && <span className="icon-[tabler--check] size-4 shrink-0 text-primary" />}
            </li>
          ))}
          {options.length === 0 && !props.loading && <li className="px-3 py-2 text-sm text-base-content/70">{props.empty ?? t`No matches`}</li>}
        </ul>
      )}
    </div>
  );
}

/** Pick an item: the 10 most recently changed until you type, then a search (names, brands, meaning…). */
export function ItemPicker(props: {
  householdId: string;
  id: string;
  name: string;
  label: string;
  value: Choice | null;
  onChange: (choice: Choice | null) => void;
  noneLabel?: string;
  /** Only boxes (for "put it in a box"). */
  boxes?: boolean;
  /** Leave these out (e.g. the item itself). */
  exclude?: string[];
}) {
  const [query, setQuery] = useState("");
  const q = useDebounced(query.trim(), 250);
  const results = useQuery({
    queryKey: ["items", props.householdId, "picker", q, props.boxes],
    queryFn: () => api.listItems(q, { limit: 10, boxes: props.boxes }),
    placeholderData: (previous) => previous,
  });
  const choices = (results.data?.data ?? []).filter((it) => !props.exclude?.includes(it.id)).map((it) => ({
    id: it.id,
    label: it.name,
    detail: [it.brand, it.place].filter(Boolean).join(" · ") || null,
    image: it.photoId ? api.thumbnailUrl(it.photoId) : undefined,
  }));
  return (
    <Combobox
      {...props}
      placeholder={props.boxes ? t`Type to find a box` : t`Type to find an item`}
      choices={choices}
      onQuery={setQuery}
      // Still loading until the results are for what's typed now.
      loading={results.isFetching || q !== query.trim()}
      heading={q ? undefined : t`Recently changed`}
      empty={q ? t`Nothing matches "${q}"` : props.boxes ? t`No boxes yet — mark an item as a box` : t`No items yet`}
    />
  );
}

/** Pick a place (room, closet, shelf…), filtered by its path as you type. `skip` leaves out a location and what's inside it. */
export function PlacePicker(props: {
  householdId: string;
  id: string;
  name: string;
  label: string;
  value: string | null;
  onChange: (id: string | null) => void;
  noneLabel: string;
  /** Only this property's places (e.g. moving a location within its property). */
  propertyId?: string;
  skip?: string;
}) {
  const places = usePlaces(props.householdId);
  const [query, setQuery] = useState("");
  const all: Choice[] = [];
  for (const p of places.data?.properties ?? []) {
    if (props.propertyId && p.id !== props.propertyId) continue;
    const walk = (nodes: typeof p.locations) =>
      nodes.forEach((n) => {
        if (n.id === props.skip) return;
        all.push({ id: n.id, label: n.name, detail: n.path });
        walk(n.children);
      });
    walk(p.locations);
  }
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const choices = all.filter((c) => words.every((w) => c.detail!.toLowerCase().includes(w)));
  const value = props.value ? (all.find((c) => c.id === props.value) ?? null) : null;
  return (
    <Combobox
      id={props.id}
      name={props.name}
      label={props.label}
      noneLabel={props.noneLabel}
      placeholder={props.noneLabel}
      value={value}
      onChange={(c) => props.onChange(c?.id ?? null)}
      choices={choices}
      onQuery={setQuery}
      disabled={!places.data}
      empty={all.length ? t`No place matches that` : t`No places yet — add them under Places`}
    />
  );
}

export function useDebounced<T>(value: T, ms: number) {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), ms);
    return () => clearTimeout(timer);
  }, [value, ms]);
  return debounced;
}
