/**
 * "Suggest capitals" (Settings → Household → Names): a phone's keyboard starts each word of a name with a capital, and
 * `NameHint` (NameField.tsx) offers the capitalized name. Only ever offered: what's typed is what's saved, and the
 * server never changes a name. `Screens` (App.tsx) sets it, like the currency.
 */
import { capitalizeWords } from "@ferret/shared/utils";

let on = false;
/** The household's words to leave as typed ("of", "mm"). A phone's keyboard doesn't know them. */
let leave: readonly string[] = [];

export const suggestCapitals = (suggest: boolean, leaveWords: readonly string[] = []) => {
  on = suggest;
  leave = leaveWords;
};

/** For `autoCapitalize` on a field that names a thing, place or category; undefined leaves the keyboard's own way. */
export const nameCaps = () => (on ? "words" : undefined);

/** The name to offer for what's typed, or null: off, nothing to change, barely started, or an unnamed "New item". */
export function capitalsFor(typed: string) {
  const name = typed.trim();
  if (!on || name.length < 3 || name === "New item") return null;
  const capitalized = capitalizeWords(name, leave);
  return capitalized === name ? null : capitalized;
}

/** Puts `value` in a field as if it was typed, so React's onChange hears it (setting `.value` alone doesn't). */
export function typeInto(input: HTMLInputElement, value: string) {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}
