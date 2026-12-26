import type { ImportSource } from "../types";

/**
 * Lesson text from a Classroom snapshot (lib/classroom/apply.ts). Its homework
 * is already on record by the time this import exists, so there is nothing for
 * the extraction model to do: the text only feeds the class notes. The normalize step reads the individual source posts and teacher files separately.
 */
export const classroomSource: ImportSource = {
  id: "classroom",
  structured: () => [],
};
