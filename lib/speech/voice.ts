/** Choosing which of the device's voices the tutor speaks with: a calm female English voice where there is one. */

export type VoiceLike = { name: string; lang: string; default?: boolean };

/** A little slower than the device's usual pace, at its natural pitch. */
export const RATE = 0.95;
export const PITCH = 1;

/** Best first. The better-sounding voices of each system come before its plain ones. */
const PREFERRED: RegExp[] = [
  /^Ava\b.*\((?:Premium|Enhanced)\)/i,
  /^(?:Samantha|Allison|Susan|Zoe)\b.*\((?:Premium|Enhanced)\)/i,
  /Microsoft (?:Ava|Aria|Jenny|Emma|Michelle)\b.*Natural/i,
  /^Samantha\b/i,
  /^Google US English/i,
  /^(?:Ava|Allison|Susan|Zoe)\b/i,
  /Chrome OS US English/i,
  /Google UK English Female/i,
  /Microsoft (?:Aria|Jenny|Zira|Michelle)\b/i,
  /^(?:Karen|Moira|Tessa|Serena|Kate)\b/i,
  /female/i,
];

const lang = (v: VoiceLike) => v.lang.replace("_", "-").toLowerCase();

/** The voice to use out of those the device offers, or null to leave it to the device. */
export function pickVoice<V extends VoiceLike>(voices: V[]): V | null {
  const english = voices.filter((v) => lang(v).startsWith("en"));
  for (const wanted of PREFERRED) {
    const found = english.find((v) => wanted.test(v.name));
    if (found) return found;
  }
  const american = english.filter((v) => lang(v) === "en-us");
  return american.find((v) => v.default) ?? american[0] ?? english.find((v) => v.default) ?? english[0] ?? null;
}
