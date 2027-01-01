/** A button that opens the file picker (or, with `capture`, the camera on phones). */
import { type ChangeEvent, type RefObject, useRef } from "react";

export const PHOTO_ACCEPT = "image/jpeg,image/png,image/webp,image/avif,image/gif";

export function PickerButton(props: {
  icon: string;
  label: string;
  accept: string;
  capture?: boolean;
  multiple?: boolean;
  onFiles: (files: FileList) => void;
  /** To open it again from elsewhere ("Retake"). */
  inputRef?: RefObject<HTMLInputElement | null>;
}) {
  const own = useRef<HTMLInputElement>(null);
  const input = props.inputRef ?? own;
  return (
    <>
      <button type="button" className="btn btn-soft btn-primary max-sm:h-auto max-sm:flex-col max-sm:gap-1 max-sm:py-3" onClick={() => input.current?.click()}>
        <span className={`${props.icon} size-5`} />
        {props.label}
      </button>
      <input
        ref={input}
        type="file"
        hidden
        accept={props.accept}
        multiple={props.multiple}
        capture={props.capture ? "environment" : undefined}
        onChange={(e: ChangeEvent<HTMLInputElement>) => {
          if (e.target.files?.length) props.onFiles(e.target.files);
          e.target.value = ""; // allow picking the same file again
        }}
      />
    </>
  );
}
