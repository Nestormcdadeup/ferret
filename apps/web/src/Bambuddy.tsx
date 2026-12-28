/**
 * Bambuddy: the household's 3D printers and their filament (server: lib/bambuddy.ts; help: guide/bambuddy).
 * - `#/printers` — what each printer is doing, and every spool with what's left on it. Printers and spools that aren't
 *   linked to a thing are offered the ones they may be; linking and adding always take a tap.
 * - `ItemBambuddyCard` — on a thing's page: the printer it is, or the spools of it.
 * - `BambuddyCard` — Settings → Household: connect (address, API key), owners and admins only.
 */
import type { BambuddyConnection, BambuddyPrinter, FilamentSpool, PrinterState } from "@ferret/shared";
import { msg, plural, t } from "@lingui/core/macro";
import type { MessageDescriptor } from "@lingui/core";
import { Trans } from "@lingui/react/macro";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { type Choice, ItemPicker } from "./Combobox";
import { HelpLink } from "./HelpLink";
import { api } from "./lib/api";
import { useCanEdit } from "./lib/auth";
import { PRINTERS_HREF, itemHref, settingsHref } from "./lib/route";
import { DialogActions, Modal } from "./Modal";
import { TopBar } from "./Nav";

const STATE: Record<PrinterState, { label: MessageDescriptor; badge: string; icon: string }> = {
  printing: { label: msg`Printing`, badge: "badge-primary", icon: "icon-[tabler--printer]" },
  preparing: { label: msg`Getting ready`, badge: "badge-primary", icon: "icon-[tabler--loader]" },
  paused: { label: msg`Paused`, badge: "badge-warning", icon: "icon-[tabler--player-pause]" },
  finished: { label: msg`Finished`, badge: "badge-success", icon: "icon-[tabler--check]" },
  failed: { label: msg`Didn't finish`, badge: "badge-error", icon: "icon-[tabler--alert-triangle]" },
  idle: { label: msg`Idle`, badge: "badge-neutral", icon: "icon-[tabler--zzz]" },
  offline: { label: msg`Off or not connected`, badge: "badge-neutral", icon: "icon-[tabler--plug-connected-x]" },
  unknown: { label: msg`Can't tell`, badge: "badge-neutral", icon: "icon-[tabler--help-circle]" },
};

/** Often while something prints, seldom otherwise. (Not at all while the page is in the background.) */
const every = (printers: (BambuddyPrinter | null | undefined)[]) =>
  printers.some((p) => p?.status && ["printing", "preparing", "paused"].includes(p.status.state)) ? 20_000 : 60_000;

const refreshAll = (qc: ReturnType<typeof useQueryClient>, householdId: string) => {
  for (const k of ["bambuddy", "bambuddy-printers", "bambuddy-spools", "bambuddy-item", "items", "attention"]) void qc.invalidateQueries({ queryKey: [k, householdId] });
};

const timeLeft = (minutes: number) => {
  const hours = Math.floor(minutes / 60);
  const rest = Math.round(minutes % 60);
  return hours ? t`About ${hours} h ${rest} min left` : t`About ${rest} min left`;
};

/** What the printer is doing, its camera, and the ways to it in Bambuddy. */
function PrinterView({ printer: p }: { printer: BambuddyPrinter }) {
  const [shot, setShot] = useState(0);
  const [picture, setPicture] = useState<"loading" | "shown" | "failed">("loading");
  const s = p.status;
  const state = s && STATE[s.state];
  const look = () => {
    setPicture("loading");
    setShot(Date.now());
  };
  const name = p.name;
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        {state ? (
          <span className={`badge badge-soft ${state.badge}`}>
            <span className={`${state.icon} size-4`} aria-hidden="true" />
            {t(state.label)}
          </span>
        ) : (
          <span className="text-sm text-base-content/70"><Trans>Bambuddy couldn't say what it's doing just now.</Trans></span>
        )}
        {s?.plateToClear && <span className="badge badge-soft badge-warning"><Trans>Print still on the plate</Trans></span>}
      </div>
      {s?.job && s.state !== "offline" && <p className="min-w-0 break-words text-sm">{s.job}</p>}
      {s?.progress != null && (
        <div className="flex flex-col gap-1">
          <Bar percent={s.progress} label={t`Print progress`} />
          <p className="flex flex-wrap gap-x-3 text-sm text-base-content/70">
            <span>{Math.round(s.progress)}%</span>
            {s.minutesLeft != null && s.minutesLeft > 0 && <span>{timeLeft(s.minutesLeft)}</span>}
            {s.layer != null && s.layers ? <span>{t`Layer ${s.layer} of ${s.layers}`}</span> : null}
          </p>
        </div>
      )}
      {s?.problems.map((problem) => (
        <div key={problem} className="alert alert-soft alert-error text-sm">{problem}</div>
      ))}
      {shot > 0 && (
        <figure className="overflow-hidden rounded-box bg-base-200">
          {picture === "failed" ? (
            <p className="p-4 text-sm"><Trans>The camera didn't answer. It may be off or busy; try again in a moment.</Trans></p>
          ) : (
            <img
              src={api.printerPictureUrl(p.id, shot)}
              alt={t`${name}, from its camera`}
              className={`w-full ${picture === "loading" ? "min-h-40 opacity-60" : ""}`}
              onLoad={() => setPicture("shown")}
              onError={() => setPicture("failed")}
            />
          )}
        </figure>
      )}
      <div className="flex flex-wrap gap-2">
        {s && s.state !== "offline" && (
          <button type="button" className="btn btn-soft btn-primary btn-sm" onClick={look} disabled={shot > 0 && picture === "loading"}>
            {shot > 0 && picture === "loading" ? <span className="loading loading-spinner loading-xs" /> : <span className="icon-[tabler--camera] size-4" />}
            {shot ? <Trans>New picture</Trans> : <Trans>Show the camera</Trans>}
          </button>
        )}
        <a className="btn btn-text btn-sm" href={p.cameraUrl} target="_blank" rel="noreferrer">
          <span className="icon-[tabler--video] size-4" />
          <Trans>Live video</Trans>
        </a>
        <a className="btn btn-text btn-sm" href={p.url} target="_blank" rel="noreferrer">
          <span className="icon-[tabler--external-link] size-4" />
          <Trans>Open Bambuddy</Trans>
        </a>
      </div>
    </div>
  );
}

function SpoolAmount({ spool: s }: { spool: FilamentSpool }) {
  const left = s.gramsLeft;
  const full = s.gramsFull;
  const percent = full ? Math.min(100, Math.round((left / full) * 100)) : 0;
  const printer = s.printer;
  return (
    <div className="flex flex-col gap-1">
      <Bar percent={percent} label={t`Filament left`} low={percent <= 15} />
      <p className="flex flex-wrap gap-x-3 text-sm text-base-content/70">
        <span>{t`${left} g left of ${full} g`}</span>
        {printer && <span>{t`In ${printer}`}</span>}
      </p>
    </div>
  );
}

const Bar = ({ percent, label, low }: { percent: number; label: string; low?: boolean }) => (
  <div className="progress h-2 w-full" role="progressbar" aria-label={label} aria-valuenow={Math.round(percent)} aria-valuemin={0} aria-valuemax={100}>
    <div className={`progress-bar ${low ? "progress-warning" : "progress-primary"}`} style={{ width: `${percent}%` }} />
  </div>
);

const Swatch = ({ hex }: { hex: string | null }) => (
  <span className="mt-0.5 size-5 shrink-0 rounded-full border border-base-content/30 bg-base-200" style={hex ? { backgroundColor: hex } : undefined} aria-hidden="true" />
);

/** On a thing's page, once it's linked. */
export function ItemBambuddyCard({ itemId, householdId }: { itemId: string; householdId: string }) {
  const about = useQuery({
    queryKey: ["bambuddy-item", householdId, itemId],
    queryFn: () => api.itemBambuddy(itemId),
    refetchInterval: (q) => (q.state.data?.printer ? every([q.state.data.printer]) : false),
  });
  const d = about.data;
  if (!d || (!d.printer && !d.spools.length)) return null;
  const total = d.spools.reduce((sum, s) => sum + s.gramsLeft, 0);
  return (
    <section className="card" aria-labelledby="bambuddy-item-title">
      <div className="card-body gap-4">
        <h2 id="bambuddy-item-title" className="card-title flex items-center gap-2 text-base">
          <span className={`${d.printer ? "icon-[tabler--printer]" : "icon-[tabler--circle-dotted]"} size-5 text-primary`} />
          {d.printer ? d.printer.name : <Trans>Filament left</Trans>}
          <HelpLink page="guide/bambuddy.html" label={t`3D printers`} />
        </h2>
        {d.printer && <PrinterView printer={d.printer} />}
        {d.spools.length > 1 && <p className="text-sm">{t`${total} g on ${plural(d.spools.length, { one: "# spool", other: "# spools" })}`}</p>}
        {d.spools.map((s) => (
          <SpoolAmount key={s.id} spool={s} />
        ))}
        <a href={PRINTERS_HREF} className="link link-primary tap self-start text-sm"><Trans>All printers and spools</Trans></a>
      </div>
    </section>
  );
}

/** Which thing is it? A printer or a spool, chosen from everything. */
function LinkDialog(props: { householdId: string; name: string; pending: boolean; error: string | null; onPick: (id: string) => void; onClose: () => void }) {
  const [choice, setChoice] = useState<Choice | null>(null);
  const name = props.name;
  return (
    <Modal id="bambuddy-link" title={t`Which thing is ${name}?`} onClose={props.onClose}>
      <form
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (choice) props.onPick(choice.id);
        }}
      >
        <ItemPicker householdId={props.householdId} id="bambuddy-thing" name="itemId" label={t`Thing`} value={choice} onChange={setChoice} />
        {props.error && <div className="alert alert-soft alert-error text-sm">{props.error}</div>}
        <DialogActions>
          <button type="button" className="btn btn-text" onClick={props.onClose}><Trans>Cancel</Trans></button>
          <button type="submit" className="btn btn-primary" disabled={!choice || props.pending}>
            {props.pending && <span className="loading loading-spinner loading-sm" />}
            <Trans>Link</Trans>
          </button>
        </DialogActions>
      </form>
    </Modal>
  );
}

/** Its thing, or the ways to give it one. */
function LinkTo(props: {
  householdId: string;
  name: string;
  item: { id: string; name: string } | null;
  suggestions: { id: string; name: string; pack?: boolean }[];
  canEdit: boolean;
  onLink: (itemId: string | null) => Promise<unknown>;
  onAdd: () => Promise<unknown>;
  onDismiss?: () => Promise<unknown>;
}) {
  const qc = useQueryClient();
  const [choosing, setChoosing] = useState(false);
  const act = useMutation({
    mutationFn: (what: () => Promise<unknown>) => what(),
    onSuccess: () => {
      setChoosing(false);
      refreshAll(qc, props.householdId);
    },
  });
  if (props.item) {
    return (
      <div className="flex flex-wrap items-center justify-between gap-2">
        <a href={itemHref(props.item.id)} className="link link-primary tap min-w-0 break-words text-sm">{props.item.name}</a>
        {props.canEdit && (
          <button type="button" className="btn btn-text btn-sm" disabled={act.isPending} onClick={() => act.mutate(() => props.onLink(null))}>
            <Trans>Unlink</Trans>
          </button>
        )}
      </div>
    );
  }
  if (!props.canEdit) return <p className="text-sm text-base-content/70"><Trans>Not linked to a thing yet.</Trans></p>;
  return (
    <div className="flex flex-col gap-2">
      {props.suggestions.map((s) => {
        const name = s.name;
        return (
          <button key={s.id} type="button" className="btn btn-soft btn-primary btn-sm h-auto min-h-8 justify-start py-1.5 text-start whitespace-normal" disabled={act.isPending} onClick={() => act.mutate(() => props.onLink(s.id))}>
            <span className="icon-[tabler--link] size-4 shrink-0" />
            {s.pack ? <Trans>It's from {name}</Trans> : <Trans>It's {name}</Trans>}
          </button>
        );
      })}
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn btn-soft btn-sm" disabled={act.isPending} onClick={() => act.mutate(props.onAdd)}>
          <span className="icon-[tabler--plus] size-4" />
          <Trans>Add to Ferret</Trans>
        </button>
        <button type="button" className="btn btn-text btn-sm" onClick={() => setChoosing(true)}>
          <Trans>Choose a thing…</Trans>
        </button>
        {props.onDismiss && (
          <button type="button" className="btn btn-text btn-sm" disabled={act.isPending} onClick={() => act.mutate(props.onDismiss!)}>
            <Trans>Don't ask</Trans>
          </button>
        )}
      </div>
      {act.isError && !choosing && <div className="alert alert-soft alert-error text-sm">{act.error.message}</div>}
      {choosing && (
        <LinkDialog householdId={props.householdId} name={props.name} pending={act.isPending} error={act.isError ? act.error.message : null} onPick={(id) => act.mutate(() => props.onLink(id))} onClose={() => setChoosing(false)} />
      )}
    </div>
  );
}

const spoolName = (s: FilamentSpool) => [s.material, s.color].filter(Boolean).join(", ");

/** #/printers */
export function Printers({ householdId }: { householdId: string }) {
  const canEdit = useCanEdit(householdId);
  const qc = useQueryClient();
  const state = useQuery({ queryKey: ["bambuddy", householdId], queryFn: api.bambuddy });
  const on = Boolean(state.data?.connection);
  const printers = useQuery({ queryKey: ["bambuddy-printers", householdId], queryFn: api.bambuddyPrinters, enabled: on, refetchInterval: (q) => every(q.state.data?.data ?? []) });
  const spools = useQuery({ queryKey: ["bambuddy-spools", householdId], queryFn: api.bambuddySpools, enabled: on });
  const sync = useMutation({ mutationFn: api.syncBambuddy, onSettled: () => refreshAll(qc, householdId) });
  const all = spools.data?.data ?? [];
  const open = all.filter((s) => !s.item && !s.dismissed);
  const settled = all.filter((s) => s.item || s.dismissed);
  // One thing with the same filament and colour: safe to link together with the rest like it.
  const sure = open.flatMap((s) => (s.suggestions.filter((x) => x.sure).length === 1 ? [{ id: s.id, itemId: s.suggestions[0]!.id }] : []));
  const linkAll = useMutation({
    mutationFn: async () => {
      for (const s of sure) await api.linkSpool(s.id, s.itemId);
    },
    onSettled: () => refreshAll(qc, householdId),
  });
  const error = state.error ?? printers.error ?? spools.error ?? sync.error ?? linkAll.error;
  const lastError = state.data?.connection?.lastError;
  return (
    <>
      <TopBar title={<Trans>3D printers</Trans>} back="#/" help={<HelpLink page="guide/bambuddy.html" label={t`3D printers`} />} />
      <main className="mx-auto flex max-w-3xl flex-col gap-4 p-4 pb-[max(1rem,env(safe-area-inset-bottom))] max-sm:pb-24">
        {(state.isPending || (on && (printers.isPending || spools.isPending))) && <span className="loading loading-spinner mx-auto my-12 text-primary" />}
        {error && <div className="alert alert-soft alert-error">{error.message}</div>}
        {lastError && <div className="alert alert-soft alert-error text-sm">{lastError}</div>}
        {state.data && !on && (
          <div className="card">
            <div className="card-body items-center gap-3 text-center">
              <span className="icon-[tabler--printer] size-10 text-primary" />
              <p className="max-w-sm text-sm text-base-content/70"><Trans>Connect your Bambuddy to see your printers and the filament left on each spool.</Trans></p>
              <a href={settingsHref("household")} className="btn btn-primary btn-sm"><Trans>Open Settings</Trans></a>
            </div>
          </div>
        )}
        {printers.data?.data.map((p) => (
          <section key={p.id} className="card" aria-label={p.name}>
            <div className="card-body gap-3">
              <h2 className="card-title flex flex-wrap items-baseline gap-x-2 text-base">
                {p.name}
                {p.model && <span className="text-sm font-normal text-base-content/70">{p.model}</span>}
              </h2>
              <PrinterView printer={p} />
              <LinkTo householdId={householdId} name={p.name} item={p.item} suggestions={p.suggestions} canEdit={canEdit} onLink={(id) => api.linkPrinter(p.id, id)} onAdd={() => api.addPrinter(p.id)} />
            </div>
          </section>
        ))}
        {spools.data && on && (
          <>
            <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-lg font-semibold"><Trans>Filament</Trans></h2>
              {canEdit && (
                <button type="button" className="btn btn-text btn-sm" disabled={sync.isPending} onClick={() => sync.mutate()}>
                  {sync.isPending ? <span className="loading loading-spinner loading-xs" /> : <span className="icon-[tabler--refresh] size-4" />}
                  <Trans>Check now</Trans>
                </button>
              )}
            </div>
            {all.length === 0 && <p className="text-sm text-base-content/70"><Trans>Bambuddy has no spools yet.</Trans></p>}
            {canEdit && sure.length > 1 && (
              <div className="alert alert-soft alert-info flex flex-wrap items-center justify-between gap-3">
                <span>{plural(sure.length, { one: "# spool matches one of your things.", other: "# spools each match one of your things." })}</span>
                <button type="button" className="btn btn-primary btn-sm" disabled={linkAll.isPending} onClick={() => linkAll.mutate()}>
                  {linkAll.isPending && <span className="loading loading-spinner loading-xs" />}
                  <Trans>Link them</Trans>
                </button>
              </div>
            )}
            <ul className="flex flex-col gap-3">
              {[...open, ...settled].map((s) => (
                <li key={s.id} className="card">
                  <div className="card-body gap-3">
                    <div className="flex items-start gap-3">
                      <Swatch hex={s.colorHex} />
                      <div className="min-w-0 flex-1">
                        <h3 className="break-words font-medium">{spoolName(s)}</h3>
                        {s.brand && <p className="text-sm text-base-content/70">{s.brand}</p>}
                      </div>
                    </div>
                    <SpoolAmount spool={s} />
                    {s.dismissed && !s.item ? (
                      canEdit && <AskAgain householdId={householdId} id={s.id} />
                    ) : (
                      <LinkTo
                        householdId={householdId}
                        name={spoolName(s)}
                        item={s.item}
                        suggestions={s.suggestions}
                        canEdit={canEdit}
                        onLink={(id) => api.linkSpool(s.id, id)}
                        onAdd={() => api.addSpool(s.id)}
                        onDismiss={() => api.dismissSpool(s.id, true)}
                      />
                    )}
                  </div>
                </li>
              ))}
            </ul>
          </>
        )}
      </main>
    </>
  );
}

function AskAgain({ householdId, id }: { householdId: string; id: string }) {
  const qc = useQueryClient();
  const ask = useMutation({ mutationFn: () => api.dismissSpool(id, false), onSuccess: () => refreshAll(qc, householdId) });
  return (
    <button type="button" className="btn btn-text btn-sm self-start" disabled={ask.isPending} onClick={() => ask.mutate()}>
      <Trans>Link it after all</Trans>
    </button>
  );
}

/** Settings → Household: connect the household's Bambuddy. Owners and admins only. */
export function BambuddyCard({ householdId, canManage }: { householdId: string; canManage: boolean }) {
  const qc = useQueryClient();
  const state = useQuery({ queryKey: ["bambuddy", householdId], queryFn: api.bambuddy, enabled: canManage });
  const [editing, setEditing] = useState(false);
  const [confirmOff, setConfirmOff] = useState(false);
  const off = useMutation({
    mutationFn: api.disconnectBambuddy,
    onSuccess: () => {
      setConfirmOff(false);
      refreshAll(qc, householdId);
    },
  });
  if (!canManage || !state.data?.available) return null;
  const c = state.data.connection;
  return (
    <section className="card" aria-labelledby="bambuddy-title">
      <div className="card-body gap-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 flex-1 basis-64 space-y-1">
            <h2 id="bambuddy-title" className="card-title flex items-center gap-2 text-base">
              <span className="icon-[tabler--printer] size-5 text-primary" />
              <Trans>Bambuddy</Trans>
              <HelpLink page="guide/bambuddy.html" label={t`Bambuddy`} />
            </h2>
            <p className="text-sm text-base-content/70">
              <Trans>See what your 3D printers are doing and how much filament is left on each spool. Ferret only reads Bambuddy.</Trans>
            </p>
          </div>
          {!c && !editing && (
            <button type="button" className="btn btn-primary btn-sm" onClick={() => setEditing(true)}>
              <Trans>Connect…</Trans>
            </button>
          )}
        </div>
        {c && !editing && (
          <>
            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
              <dt className="text-base-content/70"><Trans>Address</Trans></dt>
              <dd className="min-w-0 break-words">{c.host}</dd>
              <dt className="text-base-content/70"><Trans>Last checked</Trans></dt>
              <dd>{c.lastSyncAt ? new Date(c.lastSyncAt).toLocaleString() : <Trans>Not yet</Trans>}</dd>
            </dl>
            {c.lastError && <div className="alert alert-soft alert-error text-sm">{c.lastError}</div>}
            <div className="flex flex-wrap justify-end gap-2">
              {confirmOff ? (
                <>
                  <span className="self-center text-sm"><Trans>Disconnect? Your things stay; which spool is which is forgotten.</Trans></span>
                  <button type="button" className="btn btn-text btn-sm" onClick={() => setConfirmOff(false)}><Trans>Keep</Trans></button>
                  <button type="button" className="btn btn-error btn-soft btn-sm" disabled={off.isPending} onClick={() => off.mutate()}><Trans>Disconnect</Trans></button>
                </>
              ) : (
                <>
                  <button type="button" className="btn btn-text btn-sm" onClick={() => setConfirmOff(true)}><Trans>Disconnect…</Trans></button>
                  <button type="button" className="btn btn-soft btn-sm" onClick={() => setEditing(true)}><Trans>Change…</Trans></button>
                  <a className="btn btn-soft btn-primary btn-sm" href={PRINTERS_HREF}><Trans>Open 3D printers</Trans></a>
                </>
              )}
            </div>
          </>
        )}
        {off.isError && <div className="alert alert-soft alert-error text-sm">{off.error.message}</div>}
        {editing && (
          <ConnectForm
            connection={c}
            local={state.data.local}
            onDone={() => {
              setEditing(false);
              refreshAll(qc, householdId);
            }}
            onCancel={() => setEditing(false)}
          />
        )}
      </div>
    </section>
  );
}

function ConnectForm(props: { connection: BambuddyConnection | null; local: boolean; onDone: () => void; onCancel: () => void }) {
  const c = props.connection;
  const [url, setUrl] = useState(c?.url ?? "");
  const [webUrl, setWebUrl] = useState(c?.webUrl ?? "");
  const [key, setKey] = useState("");
  const save = useMutation({ mutationFn: () => api.connectBambuddy({ url: url.trim(), webUrl: webUrl.trim() || null, key: key.trim() || undefined }), onSuccess: props.onDone });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    save.mutate();
  };
  return (
    <form onSubmit={submit} className="flex flex-col gap-4">
      <div>
        <label className="label-text" htmlFor="bambuddy-url"><Trans>Bambuddy's address</Trans></label>
        <input id="bambuddy-url" type="url" inputMode="url" className="input" placeholder="http://10.0.0.5:8000" value={url} onChange={(e) => setUrl(e.target.value)} required />
        <span className="helper-text">
          {props.local ? (
            <Trans>The address Ferret's server reaches it at — on your network is fine.</Trans>
          ) : (
            <Trans>An address on the internet: only whoever runs this Ferret can connect it to one on its own network.</Trans>
          )}
        </span>
      </div>
      <div>
        <label className="label-text" htmlFor="bambuddy-key"><Trans>API key</Trans></label>
        <input id="bambuddy-key" type="password" autoComplete="off" className="input font-mono" value={key} onChange={(e) => setKey(e.target.value)} required={!c || url.trim().replace(/\/+$/, "") !== c.url} placeholder={c ? t`Leave empty to keep the one saved` : ""} />
        <span className="helper-text"><Trans>In Bambuddy: Settings → API keys. A key that can only read status is enough.</Trans></span>
      </div>
      <div>
        <label className="label-text" htmlFor="bambuddy-web"><Trans>Address you open it at (optional)</Trans></label>
        <input id="bambuddy-web" type="url" inputMode="url" className="input" placeholder="https://printers.example.com" value={webUrl} onChange={(e) => setWebUrl(e.target.value)} />
        <span className="helper-text"><Trans>For links to Bambuddy, when that isn't the address above.</Trans></span>
      </div>
      {save.isError && <div className="alert alert-soft alert-error text-sm">{save.error.message}</div>}
      <div className="flex flex-wrap justify-end gap-2">
        <button type="button" className="btn btn-text" onClick={props.onCancel}><Trans>Cancel</Trans></button>
        <button type="submit" className="btn btn-primary" disabled={save.isPending}>
          {save.isPending && <span className="loading loading-spinner loading-sm" />}
          {c ? <Trans>Save</Trans> : <Trans>Connect</Trans>}
        </button>
      </div>
    </form>
  );
}
