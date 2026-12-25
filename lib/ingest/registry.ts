import type { ImportSourceId } from "@/lib/types";
import type { ImportSource } from "./types";
import { classroomSource } from "./sources/classroom";
import { icsSource } from "./sources/ics";
import { jsonSource } from "./sources/json";
import { sheetSource } from "./sources/sheet";

const plain = (id: ImportSourceId): ImportSource => ({ id });

/**
 * A retired source: its old imports stay on record for good (imports are never
 * deleted), nothing new arrives by it, and processing one again adds nothing.
 */
const retired = (id: ImportSourceId): ImportSource => ({ id, structured: () => [], modelText: () => "" });

/** Every front door. Add a new source file and list it here. */
export const SOURCES: Record<ImportSourceId, ImportSource> = {
  paste: plain("paste"),
  screenshot: plain("screenshot"),
  email: plain("email"),
  seed: plain("seed"),
  json: jsonSource,
  gdoc: retired("gdoc"),
  sheet: sheetSource,
  ics: icsSource,
  classroom: classroomSource,
};

export const PULL_SOURCES: ImportSource[] = Object.values(SOURCES).filter((s) => s.pull);
