/**
 * OpenStreetMap answers in English where it has a translation, but parts with
 * no English name still come back in the local script. These helpers keep a
 * place readable without inventing a translation.
 */

/** Letters, none of them Latin. Numbers and postcodes are readable as they are. */
export function isLocalScript(value: string) {
  return /\p{L}/u.test(value) && !/\p{Script=Latin}/u.test(value);
}

/** "ถนน เจริญราษฎร์ Chang Moi" → "Chang Moi"; a part with nothing left is dropped. */
function withoutLocalWords(part: string) {
  const words = part.split(/\s+/);
  return words.some(isLocalScript) ? words.filter((word) => /\p{Script=Latin}/u.test(word)).join(" ") : part;
}

/** A Latin-script name for the place itself, preferring English. */
function latinName(names: unknown): string | null {
  if (!names || typeof names !== "object") return null;
  const entries = Object.entries(names as Record<string, unknown>)
    .filter((entry): entry is [string, string] => typeof entry[1] === "string" && !isLocalScript(entry[1]));
  const named = new Map(entries);
  return named.get("name:en") ?? named.get("int_name") ?? named.get("alt_name:en") ?? named.get("loc_name:en")
    ?? entries.find(([key]) => /^name:.*Latn/i.test(key))?.[1] ?? null;
}

/**
 * Drops local-script parts from an address. The leading part names the place, so
 * it is swapped for a Latin name when one exists and otherwise kept as is.
 */
export function englishPlaceLabel(displayName: string, names?: unknown): string {
  const parts = displayName.split(",").map((part) => part.trim()).filter(Boolean);
  if (!parts.some((part) => part.split(/\s+/).some(isLocalScript))) return displayName.trim();
  const [first, ...rest] = parts;
  const lead = isLocalScript(first) ? latinName(names) ?? first : first;
  return [lead, ...rest.map(withoutLocalWords).filter(Boolean)].join(", ");
}

/** For an address that doesn't lead with the place's name, so every part can be cleaned. */
export function englishAddress(address: string): string {
  return address.split(",").map((part) => withoutLocalWords(part.trim())).filter(Boolean).join(", ") || address.trim();
}
