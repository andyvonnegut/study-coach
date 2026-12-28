import type { FigureSpec } from "@/lib/figures/spec";
import type { AnswerKey } from "@/lib/grading/compare";
import type { Role } from "@/lib/env";

export type Profile = {
  id: string;
  email: string;
  role: Role;
  display_name: string;
  timezone: string;
  /** Classwork changes after this moment show as "New". */
  classwork_seen_at?: string | null;
  /** The student's school grade, 1 to 12. Feedback on their own work is judged against it. */
  grade_level?: number | null;
  reminder_prefs: {
    /** Student daily email and fallback for parents who used the combined switch. */
    enabled?: boolean;
    daily_enabled?: boolean;
    weekly_enabled?: boolean;
    time?: string;
    days?: number[];
    digest_day?: number;
    alerts?: boolean;
  };
};

export type ClassRow = {
  id: string;
  name: string;
  teacher: string | null;
  subject: string | null;
  active: boolean;
  pinned_facts: string[];
  /** Google Classroom course id: stays the same when the school renames the class. */
  external_id?: string | null;
  /** Other names this class has appeared under. */
  aliases?: string[];
};

export type ImportSourceId = "paste" | "json" | "screenshot" | "sheet" | "ics" | "email" | "gdoc" | "seed" | "classroom";

export type ImportRow = {
  id: string;
  class_id: string | null;
  source: ImportSourceId;
  raw_text: string | null;
  raw_json: unknown;
  file_paths: string[];
  content_hash: string;
  import_date: string;
  status: "pending" | "processed" | "failed" | "skipped";
  error: string | null;
  extraction: unknown;
  processed_at: string | null;
  created_at: string;
};

export type AssignmentType = "homework" | "quiz" | "test" | "project" | "reading";
export type AssignmentStatus = "assigned" | "missing" | "submitted" | "graded" | "unknown";

export type AssignmentRow = {
  schoolwork?: import("@/lib/schoolwork/model").Meta | null;
  id: string;
  class_id: string;
  title: string;
  description: string;
  due_date: string | null;
  /** Local HH:mm from Classroom. Joined from the classwork item for student assignments. */
  due_time?: string | null;
  type: AssignmentType;
  status: AssignmentStatus;
  materials: string[];
  source_url: string | null;
  source_import_ids: string[];
  dedupe_key: string;
  parent_edited: boolean;
  created_at: string;
  updated_at: string;
  posted_date?: string | null;
  /** Exact wording from Classroom, for example "Turned in late". */
  classroom_status?: string | null;
  points?: string | null;
  grade?: string | null;
  note?: string | null;
  fingerprint?: string | null;
  first_seen?: string;
  last_seen?: string;
  /** A checkmark from when the student could mark work done in the app. Kept on record, read by nothing. */
  student_done_at?: string | null;
  /** The gradebook entry this row is linked to, with its latest score. It comes before Classroom when deciding the status. */
  gradebook?: import("@/lib/aspen/score").Gradebook | null;
  parent_mark?: "done" | "not_needed" | null;
  parent_mark_at?: string | null;
  /** The classwork item this homework came from. */
  classwork_id?: string | null;
};

/** What Classroom calls the item. An announcement is a post on the Stream tab, not on Classwork. */
export type ClassworkKind = "assignment" | "quiz" | "question" | "material" | "announcement";
export type ClassworkFile = { title: string; kind: string | null; url: string };
/** What an item is for a family: work to hand in, a test, lesson notes, a practice game, a class resource. */
export type ClassworkCategory = "assignment" | "assessment" | "lesson" | "practice" | "resource";

/** One item on a course's Classwork tab in Google Classroom. */
export type ClassworkRow = {
  id: string;
  class_id: string;
  /** Classroom's id for the item. */
  external_id: string;
  kind: ClassworkKind;
  topic: string | null;
  position: number;
  title: string;
  description: string;
  posted_date: string | null;
  edited_date: string | null;
  due_date: string | null;
  /** Local HH:mm from Classroom. Joined from the classwork item for student assignments. */
  due_time?: string | null;
  classroom_status: string | null;
  grade: string | null;
  materials: ClassworkFile[];
  submitted: ClassworkFile[];
  source_url: string | null;
  category: ClassworkCategory;
  /** A parent chose the category: loads leave it alone. */
  category_locked: boolean;
  optional: boolean;
  points: string | null;
  /** Set when the teacher took the item off the page. */
  removed_at: string | null;
  /** When the student last handed the work in, as Classroom records it. */
  turned_in_at?: string | null;
  /** The student's answer to a question asked on the Classwork page. */
  answer?: string | null;
  source_updated_at: string | null;
  first_seen: string;
  last_seen: string;
  created_at: string;
  updated_at: string;
};

export type ClassworkChangeKind = "new" | "status" | "grade" | "due" | "edited" | "attachments" | "removed";
export type ClassworkChangeRow = {
  id: string;
  classwork_id: string;
  class_id: string;
  day: string;
  kind: ClassworkChangeKind;
  from_value: string | null;
  to_value: string | null;
  created_at: string;
};

export type ClassroomRunRow = {
  id: string;
  collector: string;
  taken_at: string | null;
  received_at: string;
  ok: boolean;
  courses: number;
  items: number;
  created: number;
  updated: number;
  problems: string[];
  error: string | null;
};

/** A copy of a classwork attachment, kept in the private uploads bucket. */
export type ClassworkFileRow = {
  id: string;
  classwork_id: string;
  /** The attachment's link, as it appears in the item's materials or submitted list. */
  url: string;
  title: string;
  storage_path: string;
  content_type: string | null;
  bytes: number | null;
  fetched_at: string;
  /** When the class-notes review was shown this copy. Null: not yet. */
  reviewed_at?: string | null;
  /** The document's "last changed" time when this copy was taken (the student's own files only). */
  source_modified_at?: string | null;
  /** The document's "last changed" time at the latest reading of Classroom. Later than the copy: the copy is out of date. */
  latest_modified_at?: string | null;
  /** When feedback was written from this copy. Null: not yet. */
  evaluated_at?: string | null;
  /** Set while the copy is being read for feedback, so two runs do not read it at once. */
  evaluating_since?: string | null;
};

export type HomeworkChangeRow = {
  id: string;
  assignment_id: string;
  class_id: string;
  day: string;
  kind: "new" | "status" | "due" | "details" | "marked";
  from_value: string | null;
  to_value: string | null;
  created_at: string;
};

export type ClassDayRow = {
  id: string;
  class_id: string;
  day: string;
  verdict: "unchanged" | "minor" | "new_work" | "context_changed";
  context_changed: boolean;
  new_count: number;
  updated_count: number;
  unchanged_count: number;
  summary: string;
};

export type ContextDoc = {
  current_unit: string | null;
  topics_covered: string[];
  skills: string[];
  textbook: string | null;
  teacher_question_styles: string[];
  upcoming_assessments: { title: string; date: string | null }[];
  student_strengths: string[];
  recurring_mistakes: string[];
  notes: string[];
};

export type ClassContextRow = {
  id: string;
  class_id: string;
  version: number;
  doc: ContextDoc;
  pinned: string[];
  change_note: string;
  trigger: string;
  created_at: string;
};

export type SkillRow = { id: string; class_id: string; name: string; description: string; prerequisite_ids: string[] };

export type SetKind = "assignment" | "test_review" | "spaced_review" | "diagnostic" | "lesson" | "mixed";
/** How a set made from lessons is put together. Absent on sets planned from assignments. */
export type SetBuild = {
  /** main questions aimed for */
  size: number;
  /** a long review is written as several parts at once */
  parts: number;
  est_usd: number;
  /** every part is stored and the questions are in their final order */
  written?: boolean;
  /** failed tries at writing or checking */
  attempts?: number;
  error?: string | null;
  tried_at?: string | null;
  /** server calls spent on it, so a build cannot chain forever */
  rounds?: number;
  /** assigned by a parent: written to teach the material, from the curriculum headings and the work that goes with them */
  teach?: boolean;
};
export type QuestionSetRow = {
  id: string;
  class_id: string;
  assignment_id: string | null;
  review_topic: string | null;
  kind: SetKind;
  title: string;
  status: "draft" | "verified" | "ready" | "retired";
  needs_parent_review: boolean;
  review_note: string | null;
  regenerate_note: string | null;
  context_version: number | null;
  target_date: string | null;
  plan_key: string;
  created_at: string;
  requested_by?: string | null;
  requested_at?: string | null;
  building_since?: string | null;
  build?: SetBuild | null;
};

/** Practice a parent assigned. Done when the student finishes a session on the set after `created_at`. */
export type PracticeAssignmentRow = { id: string; set_id: string; student_id: string; assigned_by: string | null; due_date: string; created_at: string };

export type LessonOutline = { taught: string; skills: { name: string; what: string }[]; example_types: string[]; vocabulary: string[] };
export type LessonOutlineRow = { classwork_id: string; outline: LessonOutline; files: string[]; model: string | null; prompt_version: string | null; created_at: string };

export type CurriculumActivity = "notes" | "classwork" | "practice" | "review" | "assignment" | "assessment" | "project" | "reading" | "notice";
/** What one Classroom post was about, for the parent's Curriculum page. */
export type CurriculumNoteRow = {
  classwork_id: string;
  /** The post's wording and the stored copies it was read from: when these change, it is read again. */
  fingerprint: string;
  /** The unit as the teacher numbers and names it. Null: class business. */
  chapter: string | null;
  section: string;
  summary: string;
  activity: CurriculumActivity;
  files_read: number;
  model: string | null;
  prompt_version: string | null;
  created_at: string;
};

export type QuestionType =
  | "multiple_choice"
  | "numeric"
  | "expression"
  | "short_answer"
  | "table"
  | "graph_select"
  | "graph_draw";

export type QuestionOption = { id: string; text: string; figure: FigureSpec | null };

export type QuestionRow = {
  id: string;
  set_id: string;
  skill_id: string | null;
  difficulty: number;
  position: number;
  is_spare: boolean;
  type: QuestionType;
  prompt: string;
  options: QuestionOption[] | null;
  figure: FigureSpec | null;
  draw_base: FigureSpec | null;
  verification_status: "pending" | "verified" | "failed";
  flagged: boolean;
  flag_note: string | null;
};

export type QuestionSecretsRow = {
  question_id: string;
  answer_key: AnswerKey;
  accepted_forms: string[];
  solution: string;
  hints: string[];
  common_wrong: { answer: string; misconception: string }[];
  figure_represents: string | null;
  option_represents: Record<string, string> | null;
  verifier_notes: string | null;
};

export type Verdict = "correct" | "partial" | "incorrect" | "unclear";

export type QuestionProgress = {
  tries: number;
  hint_level: number;
  outcome: "correct" | "skipped" | "flagged" | null;
  first_try_correct: boolean;
  /** The "Teach me" worked example written for this question, kept so it is written once and so follow-up questions use the server's copy. */
  teach?: { problem: string; steps: { ask: string; work: string; why: string }[]; takeaway: string };
};

export type SessionSummary = { nailed: string[]; review: string[]; next: string; text: string };

export type SessionRow = {
  id: string;
  student_id: string;
  set_id: string;
  state: "active" | "finished" | "abandoned";
  current_question_id: string | null;
  queue: string[];
  done: string[];
  progress: Record<string, QuestionProgress>;
  summary: SessionSummary | null;
  started_at: string;
  finished_at: string | null;
};

export type MasteryRow = { student_id: string; skill_id: string; score: number; attempts: number; last_practiced_at: string | null };

/** What a student is allowed to receive about a question. Nothing else may be added here. */
export type StudentQuestion = {
  id: string;
  type: QuestionType;
  prompt: string;
  difficulty: number;
  options: QuestionOption[] | null;
  figure: FigureSpec | null;
  draw_base: FigureSpec | null;
};
