/**
 * Assignment identity. Re-importing the same assignment (same paste twice, a
 * source that repeats yesterday's items, a due date that arrives later) must
 * update the existing row, never create a second one.
 */

export type Incoming = { class_id: string; title: string; due_date: string | null; source_url: string | null };
export type Existing = Incoming & { id: string; dedupe_key: string };

export function normTitle(title: string): string {
  return title
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[–—−]/g, "-")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function normUrl(url: string): string {
  try {
    const u = new URL(url);
    // Classroom links differ only by the /u/N/ account prefix and query string
    return (u.host + u.pathname).replace(/\/u\/\d+\//, "/").replace(/\/(details|edit|view)?\/?$/, "").toLowerCase();
  } catch {
    return url.trim().toLowerCase();
  }
}

/** Only links that identify one assignment count as identity (not a shared class doc). */
function identifyingUrl(url: string | null): string | null {
  if (!url) return null;
  return /classroom\.google\.com\/.*\/(a|sa|mc)\//.test(url) ? normUrl(url) : null;
}

export const identifiesAssignment = (url: string | null) => identifyingUrl(url) !== null;

export function dedupeKey(a: Incoming): string {
  const url = identifyingUrl(a.source_url);
  if (url) return `url:${url}`;
  return `${a.class_id}|${normTitle(a.title)}|${a.due_date ?? "nodate"}`;
}

/** Find the existing row this incoming assignment should update, if any. */
export function matchExisting(existing: Existing[], incoming: Incoming): Existing | null {
  const key = dedupeKey(incoming);
  const byKey = existing.find((e) => e.dedupe_key === key);
  if (byKey) return byKey;
  const url = identifyingUrl(incoming.source_url);
  if (url) {
    const byUrl = existing.find((e) => identifyingUrl(e.source_url) === url);
    if (byUrl) return byUrl;
  }
  const title = normTitle(incoming.title);
  // Two Classroom items with their own links are different work even when the teacher reused the title.
  const sameTitle = existing.filter((e) => e.class_id === incoming.class_id && normTitle(e.title) === title && !(url && identifyingUrl(e.source_url)));
  // exact date match, or one side has no date yet (the date arrived later)
  return (
    sameTitle.find((e) => e.due_date === incoming.due_date) ??
    sameTitle.find((e) => e.due_date === null || incoming.due_date === null) ??
    null
  );
}
