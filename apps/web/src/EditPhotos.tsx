/**
 * Photos in a thing's Edit: the ones it has, and new ones to add, which go up when it's saved (Cancel adds nothing).
 * Cropping, removing and the main photo are on its page.
 */
import { ph, t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { api } from "./lib/api";
import { PHOTO_ACCEPT, PickerButton } from "./PickerButton";

export function EditPhotos({ itemId, householdId, added, onChange, busy }: { itemId: string; householdId: string; /** Not uploaded yet. */ added: File[]; onChange: (files: File[]) => void; busy: boolean }) {
  // The item page's own query, so it's already here.
  const files = useQuery({ queryKey: ["attachments", householdId, itemId], queryFn: () => api.listAttachments(itemId) });
  const photos = files.data?.data.filter((a) => a.kind === "photo") ?? [];
  const add = (list: FileList) => onChange([...added, ...list]);
  return (
    <fieldset className="space-y-2">
      <legend className="label-text">
        <Trans>Photos</Trans>
      </legend>
      {(photos.length > 0 || added.length > 0) && (
        <ul className="flex flex-wrap gap-2">
          {photos.map((p, i) => (
            <li key={p.id}>
              <img src={api.thumbnailUrl(p.id)} alt={t`Photo ${ph({ number: i + 1 })}`} loading="lazy" className="size-16 rounded-field object-cover" />
            </li>
          ))}
          {added.map((file, i) => (
            <NewPhoto key={`${file.name}-${file.lastModified}-${i}`} file={file} number={i + 1} onRemove={busy ? undefined : () => onChange(added.filter((f) => f !== file))} />
          ))}
        </ul>
      )}
      <div className="grid grid-cols-2 gap-2">
        <PickerButton icon="icon-[tabler--camera]" label={t`Take photo`} accept="image/*" capture onFiles={add} />
        <PickerButton icon="icon-[tabler--photo-plus]" label={t`Choose photos`} accept={PHOTO_ACCEPT} multiple onFiles={add} />
      </div>
      {added.length > 0 && (
        <p className="text-sm text-base-content/70" role="status">
          <Trans>New photos are added when you save.</Trans>
        </p>
      )}
    </fieldset>
  );
}

function NewPhoto({ file, number, onRemove }: { file: File; number: number; onRemove?: () => void }) {
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    const made = URL.createObjectURL(file);
    setUrl(made);
    return () => URL.revokeObjectURL(made);
  }, [file]);
  return (
    <li className="relative">
      <img src={url} alt={t`New photo ${number}`} className="size-16 rounded-field object-cover ring-2 ring-primary" />
      {onRemove && (
        <button type="button" className="tap btn btn-secondary btn-circle btn-xs absolute -end-1.5 -top-1.5" aria-label={t`Don't add new photo ${number}`} onClick={onRemove}>
          <span className="icon-[tabler--x] size-3.5" />
        </button>
      )}
    </li>
  );
}
