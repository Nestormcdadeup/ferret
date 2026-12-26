/**
 * Changing many things at once, wherever things are listed (Everything, search results): Select, a tick box per row,
 * the bar with what to do with the ticked ones, and what the change did.
 */
import type { ItemListing, ItemsBulk, ItemsBulkResult } from "@ferret/shared";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { CategoryPicker, useTags } from "./Catalog";
import { PlacePicker } from "./Combobox";
import { DialogActions, Modal } from "./Modal";
import { usePlan } from "./PlanUsage";
import { api } from "./lib/api";
import { useFeatures } from "./lib/features";
import { t, ph, plural, msg } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import type { MessageDescriptor } from "@lingui/core";

/** The ticked things with this one ticked, or unticked if it was. */
export function toggled(selected: Set<string>, id: string): Set<string> {
  const next = new Set(selected);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  return next;
}

/** Select, above a list; Done while choosing. */
export function SelectButton(props: { picking: boolean; onToggle: () => void }) {
  const { picking } = props;
  return (
    <button type="button" className={`btn btn-sm ${picking ? "btn-primary" : "btn-soft"}`} aria-pressed={picking} onClick={props.onToggle}>
      <span className={`${picking ? "icon-[tabler--check]" : "icon-[tabler--checkbox]"} size-4`} />
      {picking ? t`Done` : t`Select`}
    </button>
  );
}

/** The list's first row while choosing: ticks (or unticks) every thing shown. */
export function SelectAllRow(props: { rows: ItemListing[]; selected: Set<string>; onSelect: (s: Set<string>) => void }) {
  const { rows } = props;
  return (
    <li>
      <label className="flex min-h-11 cursor-pointer items-center gap-3 px-3 text-sm">
        <input
          type="checkbox"
          className="checkbox checkbox-primary"
          checked={rows.every((r) => props.selected.has(r.id))}
          onChange={(e) => {
            const next = new Set(props.selected);
            for (const r of rows) {
              if (e.target.checked) next.add(r.id);
              else next.delete(r.id);
            }
            props.onSelect(next);
          }}
        />
        {plural(rows.length, { one: "Select the # thing on this page", other: "Select all # on this page" })}
      </label>
    </li>
  );
}

/** What the last bulk change did. */
export function BulkResult(props: { result: ItemsBulkResult; onDismiss: () => void }) {
  const { result } = props;
  return (
    <div className={`alert alert-soft ${result.failed.length ? "alert-warning" : "alert-success"} text-sm`} role="status">
      {result.queued !== undefined
        ? result.queued > 0
          ? plural(result.queued, { one: "# file queued for the AI to read", other: "# files queued for the AI to read" })
          : t`Nothing there was waiting to be read`
        : null}
      {result.queued !== undefined && result.failed.length > 0 && " · "}
      {result.failed.length > 0
        ? result.queued !== undefined
          ? t`${ph({ failed: result.failed.length })} couldn't be: ${ph({ reasons: [...new Set(result.failed.map((f) => f.reason))].join("; ") })}`
          : t`${ph({ done: result.done })} changed · ${ph({ failed: result.failed.length })} couldn't be: ${ph({ reasons: [...new Set(result.failed.map((f) => f.reason))].join("; ") })}`
        : result.queued === undefined && t`${ph({ done: result.done })} changed`}
      <button type="button" className="btn btn-text btn-xs ms-auto" onClick={props.onDismiss} aria-label={t`Dismiss`}>
        <span className="icon-[tabler--x] size-4" />
      </button>
    </div>
  );
}

type BulkAction = "move" | "category" | "tag" | "untag" | "analyze" | "delete";

/** What to do with the ticked things. */
export function BulkBar(props: { householdId: string; ids: string[]; rows: ItemListing[]; onClear: () => void; onDone: (r: ItemsBulkResult) => void }) {
  const [action, setAction] = useState<BulkAction | null>(null);
  const n = props.ids.length;
  // The AI can read what they hold: a model on this server, and AI in the household's plan.
  const features = useFeatures();
  const plan = usePlan(props.householdId);
  const aiOn = Boolean(features?.textAi) && (plan.data?.plan?.limits.ai ?? true);
  return (
    <>
      <div className="sticky top-18 z-[5] max-sm:top-28 flex flex-wrap items-center gap-2 rounded-box border border-primary/30 bg-base-100 p-2 shadow-sm" role="region" aria-label={t`Selected`}>
        <Trans><span className="px-2 text-sm font-medium">
          {n} selected
        </span></Trans>
        <button type="button" className="btn btn-soft btn-primary btn-sm" onClick={() => setAction("move")}>
          <span className="icon-[tabler--map-pin] size-4" />
          <Trans>Move</Trans>
        </button>
        <button type="button" className="btn btn-soft btn-primary btn-sm" onClick={() => setAction("category")}>
          <span className="icon-[tabler--category] size-4" />
          <Trans>Category</Trans>
        </button>
        <button type="button" className="btn btn-soft btn-primary btn-sm" onClick={() => setAction("tag")}>
          <span className="icon-[tabler--tag] size-4" />
          <Trans>Tag</Trans>
        </button>
        <button type="button" className="btn btn-soft btn-primary btn-sm" onClick={() => setAction("untag")}>
          <span className="icon-[tabler--tag-off] size-4" />
          <Trans>Remove tag</Trans>
        </button>
        {aiOn && (
          <button type="button" className="btn btn-soft btn-primary btn-sm" onClick={() => setAction("analyze")}>
            <span className="icon-[tabler--sparkles] size-4" />
            <Trans>Analyze</Trans>
          </button>
        )}
        <button type="button" className="btn btn-soft btn-error btn-sm" onClick={() => setAction("delete")}>
          <span className="icon-[tabler--trash] size-4" />
          <Trans>Delete</Trans>
        </button>
        <button type="button" className="btn btn-text btn-sm ms-auto" onClick={props.onClear}>
          <Trans>Clear</Trans>
        </button>
      </div>
      {action && (
        <BulkDialog
          householdId={props.householdId}
          action={action}
          ids={props.ids}
          rows={props.rows}
          onClose={() => setAction(null)}
          onDone={(r) => {
            setAction(null);
            props.onDone(r);
          }}
        />
      )}
    </>
  );
}

const BULK_TITLES: Record<BulkAction, MessageDescriptor> = {
  move: msg`Move to…`,
  category: msg`Set the category`,
  tag: msg`Add a tag`,
  untag: msg`Remove a tag`,
  analyze: msg`Analyze their photos and documents?`,
  delete: msg`Delete these?`,
};

function BulkDialog(props: {
  householdId: string;
  action: BulkAction;
  ids: string[];
  rows: ItemListing[];
  onClose: () => void;
  onDone: (r: ItemsBulkResult) => void;
}) {
  const qc = useQueryClient();
  const tags = useTags(props.householdId);
  const [place, setPlace] = useState<string | null>(null);
  const [category, setCategory] = useState<string | null>(null);
  const [tag, setTag] = useState("");
  const n = props.ids.length;
  const things = plural(n, { one: "# thing", other: "# things" });
  // Removing: the tags the ticked things on this page have.
  const onThem = [...new Set(props.rows.filter((r) => props.ids.includes(r.id)).flatMap((r) => r.tags))].sort((a, b) => a.localeCompare(b));
  const run = useMutation({
    mutationFn: () => {
      const ids = props.ids;
      const input: ItemsBulk =
        props.action === "move"
          ? { action: "move", ids, locationId: place }
          : props.action === "category"
            ? { action: "category", ids, categoryId: category }
            : props.action === "delete" || props.action === "analyze"
              ? { action: props.action, ids }
              : { action: props.action, ids, tag: tag.trim() };
      return api.bulkItems(input);
    },
    onSuccess: async (r) => {
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["items", props.householdId] }),
        qc.invalidateQueries({ queryKey: ["places", props.householdId] }),
        qc.invalidateQueries({ queryKey: ["overview", props.householdId] }),
        qc.invalidateQueries({ queryKey: ["tags"] }),
        qc.invalidateQueries({ queryKey: ["attachments", props.householdId] }),
        qc.invalidateQueries({ queryKey: ["plan", props.householdId] }),
      ]);
      props.onDone(r);
    },
  });
  const ready = props.action === "tag" || props.action === "untag" ? Boolean(tag.trim()) : true;
  return (
    <Modal id="bulk" title={t(BULK_TITLES[props.action])} onClose={props.onClose}>
      <form
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (ready) run.mutate();
        }}
      >
        {props.action === "move" && (
          <>
            <PlacePicker householdId={props.householdId} id="bulk-place" name="locationId" label={t`Where ${things} go`} noneLabel={t`Not in any place`} value={place} onChange={setPlace} />
            <p className="text-sm text-base-content/70"><Trans>Things in a box come out of it; a box moved takes what's inside with it.</Trans></p>
          </>
        )}
        {props.action === "category" && <CategoryPicker householdId={props.householdId} value={category} onChange={setCategory} canCreate />}
        {props.action === "tag" && (
          <div>
            <label className="label-text" htmlFor="bulk-tag">
              <Trans>Tag {things}</Trans>
            </label>
            <input id="bulk-tag" className="input" list="bulk-tags" value={tag} onChange={(e) => setTag(e.target.value)} maxLength={40} autoFocus />
            <datalist id="bulk-tags">
              {(tags.data ?? []).map((tag2) => (
                <option key={tag2.id} value={tag2.name} />
              ))}
            </datalist>
          </div>
        )}
        {props.action === "untag" && (
          <div>
            <label className="label-text" htmlFor="bulk-untag">
              <Trans>Take this tag off {things}</Trans>
            </label>
            <select id="bulk-untag" className="select" value={tag} onChange={(e) => setTag(e.target.value)}>
              <option value="">{t`Choose a tag`}</option>
              {onThem.map((value) => (
                <option key={value} value={value}>
                  {value}
                </option>
              ))}
            </select>
            {onThem.length === 0 && <p className="mt-1 text-sm text-base-content/70"><Trans>None of them has a tag.</Trans></p>}
          </div>
        )}
        {props.action === "analyze" && (
          <p className="text-base-content/80">
            <Trans>
              For {things}, the AI reads each photo and document it hasn't read yet, or couldn't read before, one at a time in
              the background. What it finds waits on each thing's page as suggestions. Each file counts as an AI action.
            </Trans>
          </p>
        )}
        {props.action === "delete" && (
          <p className="text-base-content/80">
            <Trans>{things} go to <a className="link link-primary" href="#/deleted">Recently deleted</a>, where they can be brought back for 30 days.</Trans>
          </p>
        )}
        {run.isError && <div className="alert alert-soft alert-error">{run.error.message}</div>}
        <DialogActions>
          <button type="button" className="btn btn-soft" onClick={props.onClose}>
            <Trans>Cancel</Trans>
          </button>
          <button className={`btn ${props.action === "delete" ? "btn-error" : "btn-primary"}`} disabled={!ready || run.isPending}>
            {run.isPending && <span className="loading loading-spinner loading-xs" />}
            {props.action === "delete" ? t`Delete ${things}` : props.action === "move" ? t`Move ${things}` : props.action === "analyze" ? t`Analyze` : t`Save`}
          </button>
        </DialogActions>
      </form>
    </Modal>
  );
}
