/** All configuration comes from environment variables. Read lazily so builds work without them. */

function read(...names: string[]): string | undefined {
  for (const n of names) {
    const v = process.env[n];
    if (v && v.trim()) return v.trim();
  }
  return undefined;
}

function need(...names: string[]): string {
  const v = read(...names);
  if (!v) throw new Error(`Missing environment variable ${names[0]}`);
  return v;
}

export const env = {
  supabaseUrl: () => need("NEXT_PUBLIC_SUPABASE_URL"),
  supabaseAnonKey: () => need("NEXT_PUBLIC_SUPABASE_ANON_KEY", "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY"),
  supabaseServiceKey: () => need("SUPABASE_SERVICE_ROLE_KEY"),
  anthropicKey: () => need("ANTHROPIC_API_KEY", "CLAUDE_API_KEY", "claude_API_KEY"),
  modelAuthor: () => read("MODEL_AUTHOR") ?? "claude-opus-5-6",
  modelTutor: () => read("MODEL_TUTOR") ?? "claude-sonnet-5-6",
  modelLight: () => read("MODEL_LIGHT") ?? "claude-haiku-5-5",
  monthlySpendCapUsd: () => Number(read("MONTHLY_SPEND_CAP_USD") ?? "45"),
  pipelineBudgetShare: () => Math.min(1, Math.max(0.1, Number(read("PIPELINE_BUDGET_SHARE") ?? "0.7"))),
  /** The most the Curriculum summaries may cost in one month, so reading a pile of files cannot use up what practice sets need. */
  curriculumMonthlyUsd: () => Number(read("CURRICULUM_MONTHLY_USD") ?? "15"),
  maxSetsPerRun: () => Number(read("MAX_SETS_PER_RUN") ?? "3"),
  googleClientId: () => read("GOOGLE_CLIENT_ID", "ClientId"),
  googleClientSecret: () => read("GOOGLE_CLIENT_SECRET", "ClientSecret"),
  ingestToken: () => need("INGEST_TOKEN"),
  /** A token of the Classroom collector's own, so it can be set or replaced without touching INGEST_TOKEN. */
  classroomToken: () => read("CLASSROOM_INGEST_TOKEN"),
  cronSecret: () => need("CRON_SECRET"),
  resendKey: () => read("RESEND_API_KEY"),
  gmailUser: () => read("GMAIL_USER"),
  /** A Google "app password" (16 letters; spaces are ignored), not the account password. */
  gmailAppPassword: () => read("GMAIL_APP_PASSWORD")?.replace(/\s+/g, "") ?? null,
  emailFrom: () => read("EMAIL_FROM") ?? "Study Coach <onboarding@resend.dev>",
  appUrl: () => (read("APP_URL") ?? (process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : "http://localhost:3000")).replace(/\/$/, ""),
  allowedEmails: () => parseAllowedEmails(read("ALLOWED_EMAILS") ?? ""),
};

export type Role = "student" | "parent";

/** "kid@example.com:student,parent@example.com:parent" -> Map(email -> role) */
export function parseAllowedEmails(raw: string): Map<string, Role> {
  const out = new Map<string, Role>();
  for (const entry of raw.split(",")) {
    const [email, role] = entry.trim().toLowerCase().split(":").map((s) => s.trim());
    if (!email || !email.includes("@")) continue;
    out.set(email, role === "student" ? "student" : role === "parent" ? "parent" : "parent");
  }
  return out;
}
