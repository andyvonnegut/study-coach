import { addDays, localDate, prettyDate } from "@/lib/dates";
import { recommendedSets } from "@/lib/session/recommend";
import { db, must } from "@/lib/supabase/admin";
import type { Profile, QuestionProgress, SessionRow } from "@/lib/types";

type Session = Pick<SessionRow, "id" | "set_id" | "state" | "started_at" | "finished_at" | "progress" | "summary">;
type Question = { id: string; skill_id: string | null };
type Skill = { id: string; class_id: string; name: string };
type Mistake = { question_id: string; misconception: string | null };

const minimum = 3;
const counts = () => ({ first: 0, helped: 0, skipped: 0, total: 0 });
type Counts = ReturnType<typeof counts>;

function count(t: Counts, p: QuestionProgress) {
  if (p.outcome === "skipped") t.skipped++;
  else if (p.outcome !== "correct") return;
  else if (p.first_try_correct && !p.teach && !p.hint_level && p.tries === 1) t.first++;
  else t.helped++;
  t.total++;
}

function evidence(t: Counts) {
  if (!t.total) return "No completed questions to count yet.";
  return [
    `${t.first} of ${t.total} correct on the first try without hints`,
    t.helped && `${t.helped} solved after a hint or another try`,
    t.skipped && `${t.skipped} skipped`,
  ].filter(Boolean).join(" · ");
}

function sessionEvidence(session: Session) {
  const t = counts();
  for (const p of Object.values(session.progress)) count(t, p);
  return evidence(t);
}

// Retries on a single question are one example, even if the tutor repeats its feedback.
function repeatedMistakes(mistakes: Mistake[], counted: Set<string>) {
  const examples = new Map<string, Set<string>>();
  for (const m of mistakes) {
    const text = m.misconception?.trim();
    if (!text || !counted.has(m.question_id)) continue;
    if (!examples.has(text)) examples.set(text, new Set());
    examples.get(text)!.add(m.question_id);
  }
  return [...examples].filter(([, ids]) => ids.size >= 2).sort((a, b) => b[1].size - a[1].size)
    .slice(0, 3).map(([text, ids]) => `${text} (${ids.size} questions)`);
}

/** Count once per question in each finished session. A session belongs to its local finish date. */
export async function parentProgress(student: Pick<Profile, "id" | "timezone">, today: string, history = false) {
  const from = addDays(today, -6);
  const earlier = addDays(from, -7);
  const day = (s: Session) => localDate(student.timezone, new Date(s.finished_at ?? s.started_at));
  const sessions = () => db().from("sessions").select("id, set_id, state, started_at, finished_at, progress, summary").eq("student_id", student.id);
  // Allow a day of slack for UTC offsets, then filter in the student's calendar.
  const [finished, recent, recommendations] = await Promise.all([
    sessions().eq("state", "finished").gte("finished_at", `${addDays(earlier, -1)}T00:00:00Z`).order("finished_at", { ascending: false }),
    history ? sessions().order("started_at", { ascending: false }).limit(20) : null,
    recommendedSets(student.id),
  ]);
  const weeks = (must(finished, "finished sessions") as Session[])
    .map((s) => ({ ...s, date: day(s) }))
    .filter((s) => s.date >= earlier && s.date <= today);
  const current = weeks.filter((s) => s.date >= from);
  const latest = recent ? must(recent, "recent sessions") as Session[] : [];
  const setIds = [...new Set([...weeks, ...latest].map((s) => s.set_id))];
  const [sets, questions, mistakes] = await Promise.all([
    setIds.length ? db().from("question_sets").select("id, title").in("id", setIds) : null,
    weeks.length ? db().from("questions").select("id, skill_id").in("set_id", [...new Set(weeks.map((s) => s.set_id))]) : null,
    current.length ? db().from("attempts").select("question_id, misconception").eq("student_id", student.id)
      .in("session_id", current.map((s) => s.id)).in("verdict", ["incorrect", "partial"]).not("misconception", "is", null) : null,
  ]);
  const titles = new Map((sets ? must(sets, "sets") : []).map((s) => [s.id, s.title]));
  const byQuestion = new Map((questions ? must(questions, "questions") as Question[] : []).map((q) => [q.id, q.skill_id]));
  const total = counts();
  const counted = new Set<string>();
  const bySkill = new Map<string, { now: Counts; before: Counts }>();
  for (const s of weeks) {
    const now = s.date >= from;
    for (const [id, p] of Object.entries(s.progress)) {
      if (p.outcome !== "correct" && p.outcome !== "skipped") continue;
      if (now) {
        counted.add(id);
        count(total, p);
      }
      const skill = byQuestion.get(id);
      if (!skill) continue;
      if (!bySkill.has(skill)) bySkill.set(skill, { now: counts(), before: counts() });
      const stats = bySkill.get(skill)!;
      count(now ? stats.now : stats.before, p);
    }
  }

  const skillIds = [...bySkill].filter(([, t]) => t.now.total).map(([id]) => id);
  const skills = skillIds.length ? must(await db().from("skills").select("id, class_id, name").in("id", skillIds), "skills") as Skill[] : [];
  const classes = skills.length ? must(await db().from("classes").select("id, name").in("id", [...new Set(skills.map((s) => s.class_id))]), "classes") : [];
  const rows = skills.map((s) => {
    const { now, before } = bySkill.get(s.id)!;
    const course = classes.find((c) => c.id === s.class_id)?.name;
    return {
      id: s.id, name: s.name, label: course ? `${s.name} · ${course}` : s.name,
      now, evidence: evidence(now),
      comparison: now.total >= minimum && before.total >= minimum
        ? `Previous 7 days · ${before.first} of ${before.total} correct on the first try without hints.` : null,
    };
  }).sort((a, b) => a.label.localeCompare(b.label));

  const win = [...rows].sort((a, b) => b.now.first - a.now.first)[0];
  const focus = [...rows].sort((a, b) => b.now.skipped + b.now.helped - a.now.skipped - a.now.helped)[0];
  const revisit = total.skipped + total.helped > 0;
  const topic = focus && focus.now.skipped + focus.now.helped ? focus.name : null;
  const next = recommendations[0];
  const describe = (s: Session) => ({
    id: s.id, setId: s.set_id, title: titles.get(s.set_id) ?? "Practice", state: s.state,
    date: prettyDate(day(s)), summary: s.summary?.text, review: s.summary?.review ?? [], evidence: sessionEvidence(s),
  });
  return {
    dates: `${prettyDate(from)} – ${prettyDate(today)}`,
    previousDates: `${prettyDate(earlier)} – ${prettyDate(addDays(from, -1))}`,
    totals: current.length ? evidence(total) : "No sessions finished in the last 7 days.",
    win: total.first ? `${win?.now.first ? win.name + " · " : ""}${win?.now.first || total.first} correct on the first try without hints.`
      : total.helped ? `${total.helped} solved after a hint or another try.` : null,
    suggestion: revisit
      ? `Try one ${topic ? `question on “${topic}”` : "skipped or tricky question"} together. Give them time to start before offering a hint.`
      : total.first ? "Pick a question they solved on their own and let them teach you the steps."
      : next ? "Set aside five minutes to try the next practice together." : "Choose one idea from today’s class to talk through.",
    prompt: revisit ? "What would you try first if you saw a similar question?" : total.first ? "How did you know which step to take first?" : "What would you like to practice next?",
    next: next ? { id: next.set.id, title: next.set.title, active: !!next.active } : null,
    skills: rows,
    comparisonNote: `We compare a skill after at least ${minimum} questions in each 7-day period.`,
    mistakes: repeatedMistakes(mistakes ? must(mistakes, "mistakes") as Mistake[] : [], counted),
    sessions: current.map(describe),
    recent: latest.map(describe),
  };
}
