/**
 * #/tidy-names — Tidy names (server: lib/tidy-names.ts): things, places and categories whose names have words without a
 * capital, each beside the name it would get. A person ticks which (none to begin with), corrects a new name if they
 * like, and "Rename" changes the ticked ones, one after another, each like an edit by hand (its history keeps the old
 * name). Only what's on screen can be ticked: a long list shows a part at a time.
 */
import type { NameToTidy } from "@ferret/shared";
import { ph, plural, t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { HelpLink } from "./HelpLink";
import { api } from "./lib/api";
import { useCanEdit } from "./lib/auth";
import { TopBar } from "./Nav";

/** How many of a kind show at first, and with each "Show more". */
const PAGE = 100;
const MAX: Record<NameToTidy["kind"], number> = { item: 200, location: 120, category: 80 };

const rename = (n: NameToTidy, name: string): Promise<unknown> =>
  n.kind === "item" ? api.updateItem(n.id, { name }) : n.kind === "location" ? api.updateLocation(n.id, { name }) : api.updateCategory(n.id, { name });

export function TidyNames({ householdId }: { householdId: string }) {
  const canEdit = useCanEdit(householdId);
  const qc = useQueryClient();
  const list = useQuery({ queryKey: ["tidy-names", householdId], queryFn: api.tidyNames });
  const [ticked, setTicked] = useState<Set<string>>(new Set());
  /** New names a person corrected, by id. */
  const [typed, setTyped] = useState<Record<string, string>>({});
  const [done, setDone] = useState(0);
  const all = list.data?.data ?? [];
  const nameOf = (n: NameToTidy) => (typed[n.id] ?? n.suggested).trim();
  const chosen = all.filter((n) => ticked.has(n.id) && nameOf(n) && nameOf(n) !== n.name);

  const apply = useMutation({
    mutationFn: async (rows: { n: NameToTidy; name: string }[]) => {
      setDone(0);
      const failed: { name: string; why: string }[] = [];
      for (const { n, name } of rows) {
        await rename(n, name).catch((err: unknown) => failed.push({ name: n.name, why: err instanceof Error ? err.message : String(err) }));
        setDone((d) => d + 1);
      }
      return { renamed: rows.length - failed.length, failed };
    },
    onSettled: async () => {
      setTicked(new Set());
      setTyped({});
      await qc.invalidateQueries(); // a name shows on nearly every screen
    },
  });

  const tick = (ids: string[], on: boolean) =>
    setTicked((was) => {
      const next = new Set(was);
      for (const id of ids) on ? next.add(id) : next.delete(id);
      return next;
    });
  const groups = [
    { kind: "item" as const, title: t`Things`, icon: "icon-[tabler--box]" },
    { kind: "location" as const, title: t`Places`, icon: "icon-[tabler--map-pin]" },
    { kind: "category" as const, title: t`Categories`, icon: "icon-[tabler--folders]" },
  ];
  const result = apply.data;
  const outcome = result && !apply.isPending && (
      <div role="status" className={`alert alert-soft ${result.failed.length ? "alert-warning" : "alert-success"} flex-col items-start gap-1 text-sm`}>
        <p>{plural(result.renamed, { one: "# name changed.", other: "# names changed." })}</p>
        {result.failed.slice(0, 5).map((f, i) => (
          <p key={i} className="break-words">{t`"${ph({ name: f.name })}" wasn't changed: ${ph({ reason: f.why })}`}</p>
        ))}
        {result.failed.length > 5 && <p>{plural(result.failed.length - 5, { one: "And # more wasn't changed.", other: "And # more weren't changed." })}</p>}
      </div>
    );
  return (
    <div className="min-h-dvh bg-base-200">
      <TopBar title={<Trans>Tidy names</Trans>} back="#/" help={<HelpLink page="guide/adding-things.html#tidy-the-names-you-have" label={t`Tidy names`} />} />
      <main className="mx-auto flex max-w-3xl flex-col gap-4 p-4 pb-[max(1rem,env(safe-area-inset-bottom))] max-sm:pb-24">
        {list.isPending && <span className="loading loading-spinner mx-auto my-12 text-primary" />}
        {list.isError && <div className="alert alert-soft alert-error">{list.error.message}</div>}
        {all.length === 0 && outcome}
        {list.data && all.length === 0 && (
          <div className="card">
            <div className="card-body items-center gap-3 text-center">
              <span className="icon-[tabler--letter-case] size-10 text-primary" />
              <h2 className="text-lg font-semibold">
                <Trans>Every name is tidy</Trans>
              </h2>
              <p className="max-w-sm text-sm text-base-content/70">
                <Trans>Things, places and categories with words that don't start with a capital show up here.</Trans>
              </p>
            </div>
          </div>
        )}
        {all.length > 0 && (
          <p className="text-sm text-base-content/70">
            <Trans>These names have words that don't start with a capital. Tick the ones to change, and correct a new name if you want it another way.</Trans>
          </p>
        )}
        {groups.map((g) => {
          const rows = all.filter((n) => n.kind === g.kind);
          return rows.length ? (
            <Group key={g.kind} title={g.title} icon={g.icon} rows={rows} ticked={ticked} onTick={tick} typed={typed} onType={(id, name) => setTyped((was) => ({ ...was, [id]: name }))} disabled={!canEdit || apply.isPending} />
          ) : null;
        })}
        {canEdit && all.length > 0 && (
          <div className="sticky bottom-[var(--tabbar,0px)] z-10 -mx-4 flex flex-wrap items-center justify-end gap-3 border-t border-base-300 bg-base-200/95 px-4 py-3 backdrop-blur-md">
            {outcome && <div className="min-w-0 flex-1 basis-48">{outcome}</div>}
            <button type="button" className="btn btn-primary btn-wrap" disabled={!chosen.length || apply.isPending} onClick={() => apply.mutate(chosen.map((n) => ({ n, name: nameOf(n) })))}>
              {apply.isPending && <span className="loading loading-spinner loading-sm" />}
              {apply.isPending
                ? t`${ph({ done })} of ${ph({ total: apply.variables.length })} renamed`
                : chosen.length
                  ? plural(chosen.length, { one: "Rename #", other: "Rename #" })
                  : t`Rename`}
            </button>
          </div>
        )}
      </main>
    </div>
  );
}

function Group(props: {
  title: string;
  icon: string;
  rows: NameToTidy[];
  ticked: Set<string>;
  onTick: (ids: string[], on: boolean) => void;
  typed: Record<string, string>;
  onType: (id: string, name: string) => void;
  disabled: boolean;
}) {
  const { rows, ticked, disabled } = props;
  const [limit, setLimit] = useState(PAGE);
  const shown = rows.slice(0, limit);
  const allTicked = shown.every((n) => ticked.has(n.id));
  return (
    <section className="card" aria-label={props.title}>
      <div className="card-body gap-2 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="flex items-center gap-2 font-semibold text-base-content">
            <span className={`${props.icon} size-5 text-primary`} />
            {props.title}
            <span className="badge badge-soft badge-primary badge-sm">{rows.length}</span>
          </h2>
          <button type="button" className="btn btn-text btn-primary btn-sm min-h-11" disabled={disabled} onClick={() => props.onTick(shown.map((n) => n.id), !allTicked)}>
            {allTicked ? t`Select none` : t`Select all`}
          </button>
        </div>
        <ul className="divide-y divide-base-content/10">
          {shown.map((n) => (
            <li key={n.id} className="flex items-start gap-3 py-3">
              <label className="flex size-11 shrink-0 cursor-pointer items-center justify-center">
                <input type="checkbox" className="checkbox checkbox-primary" checked={ticked.has(n.id)} disabled={disabled} onChange={(e) => props.onTick([n.id], e.target.checked)} aria-label={t`Rename ${ph({ name: n.name })}`} />
              </label>
              <div className="flex min-w-0 flex-1 flex-col gap-1">
                <p className="break-words text-sm text-base-content/70">
                  {n.name}
                  {n.kind === "item" && n.where && <span> · {n.where}</span>}
                </p>
                <input
                  className="input"
                  value={props.typed[n.id] ?? n.suggested}
                  maxLength={MAX[n.kind]}
                  disabled={disabled}
                  aria-label={t`New name for ${ph({ name: n.name })}`}
                  onChange={(e) => {
                    props.onType(n.id, e.target.value);
                    props.onTick([n.id], true); // correcting it means wanting it
                  }}
                />
              </div>
            </li>
          ))}
        </ul>
        {rows.length > limit && (
          <button type="button" className="btn btn-soft self-center" onClick={() => setLimit((was) => was + PAGE)}>
            <Trans>Show more</Trans>
          </button>
        )}
      </div>
    </section>
  );
}
