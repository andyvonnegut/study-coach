import type { ImportSource } from "../types";
import { IngestItem, itemToAssignment } from "./json";

/** Small CSV reader (quoted fields, doubled quotes, newlines inside quotes). */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") {
      row.push(cell);
      cell = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(cell);
      cell = "";
      if (row.some((c) => c.trim() !== "")) rows.push(row);
      row = [];
    } else cell += ch;
  }
  row.push(cell);
  if (row.some((c) => c.trim() !== "")) rows.push(row);
  return rows;
}

const ALIASES: Record<string, keyof IngestItem> = {
  class: "class", course: "class", title: "title", assignment: "title", name: "title",
  due: "due", "due date": "due", date: "due", description: "description", details: "description",
  instructions: "description", type: "type", status: "status", url: "url", link: "url", materials: "materials",
};

export function sheetRowsToItems(csv: string): IngestItem[] {
  const rows = parseCsv(csv);
  if (rows.length < 2) return [];
  const header = rows[0].map((h) => ALIASES[h.trim().toLowerCase()]);
  const items: IngestItem[] = [];
  for (const r of rows.slice(1)) {
    const raw: Record<string, unknown> = {};
    header.forEach((key, i) => {
      const v = (r[i] ?? "").trim();
      if (!key || !v) return;
      raw[key] = key === "materials" ? v.split(/[\s;]+/).filter(Boolean) : v;
    });
    const parsed = IngestItem.safeParse(raw);
    if (parsed.success) items.push(parsed.data);
  }
  return items;
}

/** A Google Sheet published as CSV, one row per assignment. Skipped when no URL is set. */
export const sheetSource: ImportSource = {
  id: "sheet",
  async pull(settings) {
    if (!settings.sheet_csv_url) return null;
    const res = await fetch(settings.sheet_csv_url, { redirect: "follow" });
    if (!res.ok) throw new Error(`Sheet fetch failed (${res.status})`);
    return [{ source: "sheet", rawText: await res.text() }];
  },
  structured(imp) {
    const items = sheetRowsToItems(imp.raw_text ?? "").map(itemToAssignment);
    return items.length && (items.every((i) => i.class_name) || imp.class_id) ? items : null;
  },
};
