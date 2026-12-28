/**
 * What a guest link opens (#/g/:token, from a printed QR code) — no account: the things in one place, one box or
 * everywhere, each with its photo and where it is, and a search box. Server: lib/guest-links.ts. The search runs here,
 * over what's on the page: asking the server would also match what guests don't see (notes, serial numbers).
 */
import { ph, plural, t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Logo } from "./AuthLayout";
import { api } from "./lib/api";

/** How many show at first, and with each "Show more". */
const PAGE = 100;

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

export function Guest({ token }: { token: string }) {
  const view = useQuery({ queryKey: ["guest", token], queryFn: () => api.guest(token), retry: false, staleTime: 60_000, refetchOnWindowFocus: false });
  const [query, setQuery] = useState("");
  const [limit, setLimit] = useState(PAGE);
  const v = view.data;
  const found = v?.things.filter((it) => matches([it.name, it.where, it.make, ...(it.details ?? []).map((d) => d.value)].filter(Boolean).join(" "), query)) ?? [];
  return (
    <div className="min-h-dvh bg-base-200">
      <nav className="navbar border-b border-base-300 bg-base-100 px-4">
        <div className="navbar-start items-center gap-2">
          <Logo className="text-lg text-primary" />
        </div>
      </nav>
      <main className="mx-auto flex max-w-2xl flex-col gap-4 p-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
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
        {v && (
          <>
            <div>
              <h1 className="text-2xl font-semibold break-words text-base-content">{v.name}</h1>
              <p className="text-sm text-base-content/70">{plural(v.things.length, { one: "# thing here", other: "# things here" })}</p>
            </div>
            {v.things.length > 0 && (
              <div className="sticky top-0 z-10 -mx-4 bg-base-200/95 px-4 py-2 backdrop-blur-md">
                <div className="input flex items-center gap-2">
                  <span className="icon-[tabler--search] size-5 shrink-0 text-base-content/70" />
                  <input
                    type="search"
                    className="min-w-0 grow"
                    value={query}
                    placeholder={t`What are you looking for?`}
                    aria-label={t`Search`}
                    autoCorrect="off"
                    enterKeyHint="search"
                    onChange={(e) => {
                      setQuery(e.target.value);
                      setLimit(PAGE);
                    }}
                    onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()} // puts the phone's keyboard away
                  />
                </div>
              </div>
            )}
            {v.things.length === 0 ? (
              <p className="text-base-content/70">
                <Trans>Nothing is listed here right now.</Trans>
              </p>
            ) : (
              <p role="status" className={found.length ? "sr-only" : "text-base-content/70"}>
                {found.length ? plural(found.length, { one: "# found", other: "# found" }) : t`Nothing here matches "${ph({ query })}".`}
              </p>
            )}
            {found.length > 0 && (
              <ul className="card divide-y divide-base-content/10">
                {found.slice(0, limit).map((it) => (
                  <li key={it.id} className="flex items-center gap-4 px-4 py-3">
                    {it.photoId ? (
                      <img src={api.guestPhotoUrl(token, it.photoId)} alt="" loading="lazy" className="size-20 shrink-0 rounded-field object-cover" />
                    ) : (
                      <span className="flex size-20 shrink-0 items-center justify-center rounded-field bg-base-200 text-base-content/40">
                        <span className="icon-[tabler--box] size-7" />
                      </span>
                    )}
                    <span className="min-w-0">
                      <span className="block font-medium break-words text-base-content">
                        {it.name}
                        {it.quantity != null && it.quantity > 1 && <span className="ms-2 font-normal text-base-content/80">×{it.quantity}</span>}
                      </span>
                      {it.make && <span className="block text-sm break-words text-base-content/80">{it.make}</span>}
                      {it.details && it.details.length > 0 && (
                        <span className="block text-sm break-words text-base-content/80">{it.details.map((d) => `${d.label}: ${d.value}`).join(" · ")}</span>
                      )}
                      {it.where && (
                        <span className="mt-0.5 flex items-start gap-1 text-sm break-words text-base-content/80">
                          <span className="icon-[tabler--map-pin] mt-0.5 size-4 shrink-0 text-primary" />
                          <span className="min-w-0">{it.where}</span>
                        </span>
                      )}
                      {it.away && (
                        <span className="badge badge-soft badge-warning badge-sm mt-1">
                          <Trans>Not there right now</Trans>
                        </span>
                      )}
                    </span>
                  </li>
                ))}
              </ul>
            )}
            {found.length > limit && (
              <button type="button" className="btn btn-soft self-center" onClick={() => setLimit((was) => was + PAGE)}>
                <Trans>Show more</Trans>
              </button>
            )}
          </>
        )}
      </main>
    </div>
  );
}
