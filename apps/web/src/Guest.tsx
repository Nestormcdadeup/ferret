/**
 * What a guest link opens (#/g/:token, from a printed QR code) — no account — and what a QR label opens for someone
 * signed out, when a guest link lets it (#/l/:code, LabelGuest). Server: lib/guest-links.ts.
 *
 * A place, a box or everywhere is gone through level by level: what's directly here — places, then boxes, then things —
 * with a trail back up. `?at=` is the box or place being looked at, so Back goes up. A collection is one list: its things
 * are all over. The search covers all of it, whatever the level, and a result leads to where the thing is. It runs here,
 * over what the page already has: asking the server would also match what guests don't see (notes, serial numbers).
 */
import type { GuestView } from "@ferret/shared";
import { ph, plural, t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { useQuery } from "@tanstack/react-query";
import { insideText } from "./lib/words";
import { boxIcon, placeIcon } from "./PlaceIcon";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { Logo } from "./AuthLayout";
import { api } from "./lib/api";

/** How many show at first, and with each "Show more". */
const PAGE = 100;

type Thing = GuestView["things"][number];
type Level = { id: string; name: string; in: string | null; box: boolean };

const plain = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
/** Every word typed is in the text: "plier" and "pliers" both find Pliers. A lone letter or digit must start a word. */
function matches(text: string, query: string) {
  const all = plain(text);
  const starts = all.split(/[^\p{L}\p{N}]+/u);
  return (plain(query).match(/[\p{L}\p{N}]+/gu) ?? []).every((w) => {
    if (w.length === 1) return starts.some((s) => s.startsWith(w));
    return [w, w.length > 3 ? w.replace(/s$/, "") : w, w.length > 4 ? w.replace(/es$/, "") : w].some((form) => all.includes(form));
  });
}

const OPTIONS = { retry: false, staleTime: 60_000, refetchOnWindowFocus: false } as const;

export function Guest({ token, at }: { token: string; at?: string }) {
  const view = useQuery({ queryKey: ["guest", token], queryFn: () => api.guest(token), ...OPTIONS });
  return (
    <Frame>
      {view.isPending && <span className="loading loading-spinner mx-auto my-12 text-primary" />}
      {view.isError && (
        <div className="card">
          <div className="card-body items-center gap-3 text-center">
            <span className="icon-[tabler--link-off] size-10 text-base-content/70" />
            <h1 className="text-lg font-semibold">{view.error.message}</h1>
            <p className="max-w-sm text-sm text-base-content/70">
              <Trans>Ask whoever put it up.</Trans>
            </p>
          </div>
        </div>
      )}
      {view.data && <Contents view={view.data} at={at} base={`#/g/${token}`} photoUrl={(id) => api.guestPhotoUrl(token, id)} />}
    </Frame>
  );
}

/** A label scanned signed out: what it shows guests, with the way to sign in — or, when it shows them nothing, the sign-in. */
export function LabelGuest({ code, at, signIn }: { code: string; at?: string; signIn: ReactNode }) {
  const view = useQuery({ queryKey: ["guest-label", code], queryFn: () => api.guestLabel(code), ...OPTIONS });
  const [signingIn, setSigningIn] = useState(false);
  if (signingIn || view.isError) return signIn;
  return (
    <Frame
      end={
        <button type="button" className="btn btn-text btn-sm" onClick={() => setSigningIn(true)}>
          <Trans>Sign in</Trans>
        </button>
      }
    >
      {view.data ? (
        <Contents view={view.data} at={at} base={`#/l/${code}`} photoUrl={(id) => api.guestLabelPhotoUrl(code, id)} />
      ) : (
        <span className="loading loading-spinner mx-auto my-12 text-primary" />
      )}
    </Frame>
  );
}

function Frame({ end, children }: { end?: ReactNode; children: ReactNode }) {
  return (
    <div className="min-h-dvh bg-base-200">
      <nav className="navbar justify-between border-b border-base-300 bg-base-100 px-4">
        <Logo className="text-lg text-primary" />
        {end}
      </nav>
      <main className="mx-auto flex max-w-2xl flex-col gap-4 p-4 pb-[max(1rem,env(safe-area-inset-bottom))]">{children}</main>
    </div>
  );
}

function Contents({ view: v, at, base, photoUrl }: { view: GuestView; at?: string; base: string; photoUrl: (id: string) => string }) {
  const [query, setQuery] = useState("");
  const [limit, setLimit] = useState(PAGE);
  /** The thing a search led to, marked in its box. */
  const [led, setLed] = useState<string | null>(null);
  const marked = useRef<HTMLLIElement>(null);

  const levels = new Map<string, Level>();
  for (const p of v.places ?? []) levels.set(p.id, { ...p, box: false });
  for (const it of v.things) if (it.box) levels.set(it.id, { id: it.id, name: it.name, in: it.in ?? null, box: true });
  const byLevel = Boolean(v.places);
  const here = byLevel && at ? levels.get(at) : undefined; // moved or gone since: the top
  const hereId = here?.id ?? null;
  const trail: Level[] = [];
  for (let up = here?.in ? levels.get(here.in) : undefined; up && !trail.includes(up); up = up.in ? levels.get(up.in) : undefined) trail.unshift(up);

  useEffect(() => {
    if (marked.current) marked.current.scrollIntoView({ block: "center" });
    else window.scrollTo(0, 0);
  }, [hereId, led]);

  const href = (id: string | null) => (id ? `${base}?at=${encodeURIComponent(id)}` : base);
  const go = (thing: string | null) => {
    setQuery("");
    setLimit(PAGE);
    setLed(thing);
  };
  const hereNote = hereId ? v.things.find((it) => it.id === hereId)?.note : v.note;
  const searching = query.trim() !== "";
  const found = v.things.filter((it) => matches([it.name, it.where, it.make, it.note, ...(it.details ?? []).map((d) => d.value)].filter(Boolean).join(" "), query));
  const foundPlaces = searching ? (v.places ?? []).filter((p) => matches(p.name, query)) : [];
  const count = (id: string) => v.things.filter((it) => it.in === id).length + (v.places ?? []).filter((p) => p.in === id).length;
  const inside = (id: string) => insideText(count(id));

  const direct = v.things.filter((it) => (it.in ?? null) === hereId);
  const places = (v.places ?? []).filter((p) => p.in === hereId);
  const boxes = direct.filter((it) => it.box);
  const loose = direct.filter((it) => !it.box);
  const groups = [places, boxes, loose].filter((g) => g.length).length;

  const row = (it: Thing, showWhere: boolean, to?: string, onGo?: () => void) => (
    <Row
      key={it.id}
      it={it}
      contents={it.box ? count(it.id) : 0}
      photo={it.photoId ? photoUrl(it.photoId) : null}
      where={showWhere ? it.where : null}
      note={it.box ? inside(it.id) : null}
      href={to}
      onGo={onGo}
      marked={led === it.id && !searching ? marked : undefined}
    />
  );
  const list = searching || !byLevel ? found : loose;
  return (
    <>
      {/* Stays put while the list scrolls: which box this is, what it's in, and the search. Not on a phone held sideways. */}
      <div className="sticky top-0 z-10 -mx-4 -mt-4 flex flex-col gap-2 bg-base-200/95 px-4 pt-3 pb-2 backdrop-blur-md [@media(max-height:30rem)]:static">
        <div className="flex flex-col">
          {here && (
            <nav aria-label={t`Where you are`}>
              <ol className="flex flex-wrap items-center gap-x-1 text-sm">
                {[{ id: null, name: v.name }, ...trail].map((l) => (
                  <li key={l.id ?? "top"} className="flex min-w-0 items-center gap-1">
                    <a href={href(l.id)} onClick={() => go(null)} className="link link-primary tap min-w-0 break-words">
                      {l.name}
                    </a>
                    <span className="icon-[tabler--chevron-right] size-4 shrink-0 text-base-content/70 rtl:rotate-180" aria-hidden="true" />
                  </li>
                ))}
              </ol>
            </nav>
          )}
          <h1 className="text-xl font-semibold break-words text-base-content">{here?.name ?? v.name}</h1>
        </div>
        {v.things.length > 1 && (
          <div className="input flex items-center gap-2">
            <span className="icon-[tabler--search] size-5 shrink-0 text-base-content/70" />
            <input
              type="search"
              className="min-w-0 grow"
              value={query}
              placeholder={t`What are you looking for?`}
              aria-label={here ? t`Search everything in ${ph({ name: v.name })}` : t`Search`}
              autoCorrect="off"
              enterKeyHint="search"
              onChange={(e) => {
                setQuery(e.target.value);
                setLimit(PAGE);
              }}
              onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()} // puts the phone's keyboard away
            />
          </div>
        )}
      </div>
      {!byLevel && <p className="text-sm text-base-content/70">{plural(v.things.length, { one: "# thing here", other: "# things here" })}</p>}
      {hereNote && !searching && <p className="break-words whitespace-pre-line text-base-content/80">{hereNote}</p>}
      {searching && (
        <p role="status" className={found.length + foundPlaces.length ? "sr-only" : "text-base-content/70"}>
          {found.length + foundPlaces.length ? plural(found.length + foundPlaces.length, { one: "# found", other: "# found" }) : t`Nothing here matches "${ph({ query })}".`}
        </p>
      )}
      {!searching && (byLevel ? groups === 0 : v.things.length === 0) && (
        <p className="text-base-content/70">
          <Trans>Nothing is listed here right now.</Trans>
        </p>
      )}
      {(searching ? foundPlaces : places).length > 0 && (
        <Group title={t`Places`} show={searching || groups > 1}>
          {(searching ? foundPlaces : places).map((p) => (
            <li key={p.id}>
              <a href={href(p.id)} onClick={() => go(null)} className="flex min-h-14 items-center gap-4 px-4 py-3 hover:bg-base-200/60">
                <span className={`${placeIcon(p, true)} size-6 shrink-0 text-primary`} />
                <span className="min-w-0 flex-1">
                  <span className="block font-medium break-words text-base-content">{p.name}</span>
                  <span className="block text-sm text-base-content/80">{inside(p.id)}</span>
                </span>
                <Chevron />
              </a>
            </li>
          ))}
        </Group>
      )}
      {!searching && byLevel && boxes.length > 0 && (
        <Group title={t`Boxes`} show={groups > 1}>
          {boxes.map((it) => row(it, false, href(it.id), () => go(null)))}
        </Group>
      )}
      {list.length > 0 && (
        <Group title={t`Things`} show={searching ? foundPlaces.length > 0 : byLevel && groups > 1}>
          {list.slice(0, limit).map((it) =>
            searching && byLevel
              ? it.box
                ? row(it, true, href(it.id), () => go(null))
                : row(it, true, href(it.in ?? null), () => go(it.id))
              : row(it, !byLevel || v.things.length === 1),
          )}
        </Group>
      )}
      {list.length > limit && (
        <button type="button" className="btn btn-soft self-center" onClick={() => setLimit((was) => was + PAGE)}>
          <Trans>Show more</Trans>
        </button>
      )}
    </>
  );
}

function Group({ title, show, children }: { title: string; show: boolean; children: ReactNode }) {
  return (
    <section aria-label={title} className="flex flex-col gap-2">
      {show && <h2 className="px-1 text-sm font-medium text-base-content/80">{title}</h2>}
      <ul className="card divide-y divide-base-content/10 overflow-hidden">{children}</ul>
    </section>
  );
}

const Chevron = () => <span className="icon-[tabler--chevron-right] size-5 shrink-0 text-base-content/70 rtl:rotate-180" aria-hidden="true" />;

function Row({ it, contents, photo, where, note, href, onGo, marked }: { it: Thing; /** A box: how many things this guest sees in it — never a hint that something is hidden. */ contents: number; photo: string | null; where: string | null; note: string | null; href?: string; onGo?: () => void; marked?: React.Ref<HTMLLIElement> }) {
  const body = (
    <>
      {photo ? (
        <img src={photo} alt="" loading="lazy" className="size-20 shrink-0 rounded-field object-cover" />
      ) : (
        <span className="flex size-20 shrink-0 items-center justify-center rounded-field bg-base-200 text-base-content/40">
          <span className={`${it.box ? boxIcon({ ...it, contents }) : "icon-[tabler--box]"} size-7`} />
        </span>
      )}
      <span className="min-w-0 flex-1">
        <span className="block font-medium break-words text-base-content">
          {it.name}
          {it.quantity != null && it.quantity > 1 && <span className="ms-2 font-normal text-base-content/80">×{it.quantity}</span>}
        </span>
        {it.make && <span className="block text-sm break-words text-base-content/80">{it.make}</span>}
        {it.details && it.details.length > 0 && (
          <span className="block text-sm break-words text-base-content/80">{it.details.map((d) => `${d.label}: ${d.value}`).join(" · ")}</span>
        )}
        {it.note && <span className="block text-sm break-words whitespace-pre-line text-base-content/80">{it.note}</span>}
        {note && <span className="block text-sm text-base-content/80">{note}</span>}
        {where && (
          <span className="mt-0.5 flex items-start gap-1 text-sm break-words text-base-content/80">
            <span className="icon-[tabler--map-pin] mt-0.5 size-4 shrink-0 text-primary" />
            <span className="min-w-0">{where}</span>
          </span>
        )}
        {it.away && (
          <span className="badge badge-soft badge-warning badge-sm mt-1">
            <Trans>Not there right now</Trans>
          </span>
        )}
      </span>
    </>
  );
  return (
    <li ref={marked} className={marked ? "bg-primary/10" : ""}>
      {href ? (
        <a href={href} onClick={onGo} className="flex items-center gap-4 px-4 py-3 hover:bg-base-200/60">
          {body}
          <Chevron />
        </a>
      ) : (
        <span className="flex items-center gap-4 px-4 py-3">{body}</span>
      )}
    </li>
  );
}
