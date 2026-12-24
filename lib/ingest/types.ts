import type { ExtractedAssignment } from "@/lib/schemas";
import type { ImportRow, ImportSourceId } from "@/lib/types";

/** Facts a structured source knows about an assignment beyond what the extraction schema carries. */
export type AssignmentExtra = { posted_date: string | null; classroom_status: string | null; points: string | null; grade: string | null; note: string | null };
export type IncomingAssignment = ExtractedAssignment & { extra?: AssignmentExtra };

export type NewImport = {
  source: ImportSourceId;
  /** Class name if the source knows it (created on demand). */
  className?: string | null;
  classId?: string | null;
  rawText?: string | null;
  rawJson?: unknown;
  filePaths?: string[];
  importDate?: string;
  /** Override what is hashed for de-duplication (defaults to source + text + json + files). */
  hashOf?: string;
};

export type PullSettings = { gdoc_id: string | null; sheet_csv_url: string | null; ics_url: string | null };

/**
 * One way information gets in. To add a source (for example Classroom guardian
 * summary emails), write one file exporting an ImportSource and add it to the
 * registry in lib/ingest/registry.ts. Nothing else changes.
 */
export interface ImportSource {
  id: ImportSourceId;
  /** Pull sources fetch on the daily run. Return null when not configured. */
  pull?(settings: PullSettings): Promise<NewImport[] | null>;
  /**
   * If the raw import is already structured, map it to assignments without a
   * model call. Return null to send the import to the extraction model.
   */
  structured?(imp: ImportRow): IncomingAssignment[] | null;
  /** The text handed to the extraction model (defaults to raw_text). Return "" to skip the model. */
  modelText?(imp: ImportRow): string;
}
