/** Naming a thing, place or category, with "Suggest capitals" (lib/name-caps.ts): the capitalized name, one tap away. */
import { ph } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { type InputHTMLAttributes, useRef, useState } from "react";
import { capitalsFor, nameCaps, typeInto } from "./lib/name-caps";

/** Under a name field: "Use “Drawer 1 Left”" while what's typed has words without a capital. Nothing otherwise. */
export function NameHint({ value, onUse }: { value: string; onUse: (name: string) => void }) {
  const name = capitalsFor(value);
  if (!name) return null;
  return (
    <button
      type="button"
      className="btn btn-text btn-primary btn-wrap min-h-11 max-w-full self-start justify-start px-2 text-start"
      onMouseDown={(e) => e.preventDefault()} // the field keeps its focus, and the phone its keyboard
      onClick={() => onUse(name)}
    >
      <span className="icon-[tabler--letter-case] size-5 shrink-0" />
      <span className="min-w-0 break-words">
        <Trans>Use "{ph({ name })}"</Trans>
      </span>
    </button>
  );
}

/** A form's `name` field (read with FormData) with its hint under it. */
export function NameInput({ onChange, ...props }: InputHTMLAttributes<HTMLInputElement>) {
  const input = useRef<HTMLInputElement>(null);
  const [text, setText] = useState(String(props.defaultValue ?? ""));
  return (
    <>
      <input
        ref={input}
        name="name"
        className="input"
        autoCapitalize={nameCaps()}
        {...props}
        onChange={(e) => {
          setText(e.target.value);
          onChange?.(e);
        }}
      />
      <NameHint value={text} onUse={(name) => typeInto(input.current!, name)} />
    </>
  );
}
