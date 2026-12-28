import Link from "next/link";
import { notFound } from "next/navigation";
import { Figure } from "@/components/figures/Figure";
import { ActionForm, ConfirmSubmit, Submit } from "@/components/Forms";
import { Markdown } from "@/components/Markdown";
import { Badge, Card, H2, Notice, btnPrimary, input, label } from "@/components/ui";
import { replacementFor, replaces } from "@/lib/practice/replacement";
import { requirePage } from "@/lib/auth";
import { db, must } from "@/lib/supabase/admin";
import type { AnswerKey } from "@/lib/grading/compare";
import type { ClassRow, QuestionRow, QuestionSecretsRow, QuestionSetRow, SkillRow } from "@/lib/types";
import { approveSet, clearFlag, deleteQuestion, regenerateSet, retireSet, saveQuestion } from "../../actions";

function keyText(k: AnswerKey): string {
  switch (k.kind) {
    case "choice": return k.option_id;
    case "numeric": return String(k.value);
    case "expression": return k.expr;
    case "text": return k.text;
    default: return "";
  }
}

function AnswerView({ k }: { k: AnswerKey }) {
  if (k.kind === "graph") return <Figure spec={k.figure} />;
  if (k.kind === "table") return <pre className="rounded-lg bg-stone-100 p-2 text-xs">{JSON.stringify(k, null, 1)}</pre>;
  if (k.kind === "choice") return <span className="font-semibold">Option {k.option_id}</span>;
  if (k.kind === "numeric") return <span className="font-semibold">{k.value}{k.tolerance ? ` (± ${k.tolerance})` : ""}</span>;
  return <Markdown className="font-semibold">{k.kind === "expression" ? `$${k.expr.replace(/<=/g, "\\le ").replace(/>=/g, "\\ge ")}$` : k.text}</Markdown>;
}

export default async function SetPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ queued?: string }> }) {
  await requirePage("parent");
  const { id } = await params;
  const { queued } = await searchParams;
  const set = (await db().from("question_sets").select("*").eq("id", id).maybeSingle()).data as QuestionSetRow | null;
  if (!set) notFound();
  const replacement = await replacementFor(set.id);
  const previous = replaces(set);
  const active = (await db().from("sessions").select("id").eq("set_id", set.id).eq("state", "active").limit(1)).data?.length;
  const retry = replacement?.status === "retired";
  const cls = must(await db().from("classes").select("*").eq("id", set.class_id).single(), "class") as ClassRow;
  const questions = must(await db().from("questions").select("*").eq("set_id", id).order("position"), "questions") as QuestionRow[];
  const secrets = questions.length ? (must(await db().from("question_secrets").select("*").in("question_id", questions.map((q) => q.id)), "secrets") as QuestionSecretsRow[]) : [];
  const skills = must(await db().from("skills").select("*").eq("class_id", set.class_id), "skills") as SkillRow[];
  const verified = questions.filter((q) => q.verification_status === "verified" && !q.is_spare && !q.flagged).length;
  const statusLabel = set.needs_parent_review && set.status !== "ready" ? "needs review" : set.status === "draft" ? (questions.length ? "being verified" : "waiting to be written") : set.status;

  return (
    <div className="space-y-5">
      <p className="text-sm"><Link href={`/parent/classes/${cls.id}`} className="text-indigo-700 underline">← {cls.name}</Link></p>
      <h1 className="text-2xl font-bold tracking-tight">{set.title}</h1>
      <p className="flex flex-wrap items-center gap-2 text-sm text-stone-600">
        <Badge tone={set.status === "ready" ? "green" : set.status === "retired" ? "gray" : "amber"}>{statusLabel}</Badge>
        <span>{set.kind.replace("_", " ")}</span>
        {set.target_date && <span>· for {set.target_date}</span>}
        <span>· {verified} verified question{verified === 1 ? "" : "s"}</span>
        {set.context_version && <span>· class context v{set.context_version}</span>}
      </p>
      {previous && <p className="text-sm"><Link className="text-indigo-700 underline" href={`/parent/sets/${previous}`}>Previous version</Link>{set.status === "retired" && " · Return there to request another version."}</p>}
      {replacement && <Notice tone={retry ? "amber" : "green"}>
        {retry ? "The replacement stopped. You can try again." : replacement.status === "ready" ? "A new version is ready. Existing work is saved." : "A replacement has already been requested."}{" "}
        <Link className="underline" href={`/parent/sets/${replacement.id}`}>View replacement</Link>
      </Notice>}
      {queued && set.status === "draft" && <Notice tone="green">A fresh set is queued. Wait for the daily run or open <Link className="underline" href="/parent/settings#run">Daily run and manual start</Link> in Settings.</Notice>}
      {set.review_note && set.status !== "ready" && <Notice>{set.review_note}</Notice>}
      {set.regenerate_note && <p className="text-sm text-stone-600">Your note for this version: “{set.regenerate_note}”</p>}

      {(set.status !== "retired" || retry) && (
        <Card>
          <H2>Actions</H2>
          <div className="space-y-4">
            {set.status === "verified" && verified > 0 && (
              <form action={approveSet}>
                <input type="hidden" name="id" value={set.id} />
                <button className={btnPrimary}>Approve for practice ({verified} question{verified === 1 ? "" : "s"})</button>
              </form>
            )}
            {active ? <Notice>Practice is in progress. A new version keeps the current session available. Retiring this set ends the session immediately.</Notice> : null}
            {set.status === "verified" && previous ? (
              <p className="text-sm text-stone-600">To request different questions, retire this version first and return to the previous version.</p>
            ) : (retry || (!replacement && (set.status === "ready" || set.status === "verified"))) && (
              <ActionForm action={regenerateSet} className="space-y-3">
                <input type="hidden" name="id" value={set.id} />
                <label className={label} htmlFor="note">What should change? (optional)</label>
                <textarea id="note" name="note" rows={2} maxLength={1000} className={input} placeholder="More word problems, fewer graphing questions." />
                <p className="text-sm text-stone-600">Writing and checking new questions uses the monthly budget. Students can continue existing practice while they wait and choose when to switch.</p>
                <label className="flex items-center gap-2 text-sm"><input name="confirmed" type="checkbox" required className="h-4 w-4 accent-indigo-600" /> I want a new version of this set.</label>
                <Submit secondary>{retry ? "Try again" : "Regenerate this set"}</Submit>
              </ActionForm>
            )}
            {set.status !== "retired" && (
              <form action={retireSet}>
                <input type="hidden" name="id" value={set.id} />
                <ConfirmSubmit confirmLabel="Yes, retire it">Retire this set</ConfirmSubmit>
              </form>
            )}
          </div>
        </Card>
      )}

      {questions.map((q, i) => {
        const s = secrets.find((x) => x.question_id === q.id);
        if (!s) return null;
        const editable = ["choice", "numeric", "expression", "text"].includes(s.answer_key.kind);
        return (
          <Card key={q.id}>
            <div className="mb-3 flex flex-wrap items-center gap-2 text-sm">
              <span className="font-semibold">{q.is_spare ? "Spare" : `Question ${i + 1}`}</span>
              <Badge tone={q.verification_status === "verified" ? "green" : q.verification_status === "failed" ? "red" : "amber"}>{q.verification_status === "failed" ? "dropped" : q.verification_status}</Badge>
              <Badge>level {q.difficulty}</Badge>
              <Badge>{q.type.replace("_", " ")}</Badge>
              <span className="text-stone-500">{skills.find((k) => k.id === q.skill_id)?.name}</span>
              {q.flagged && <Badge tone="amber">reported as wrong</Badge>}
            </div>
            {q.flagged && (
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900">
                <span>{q.flag_note ?? "The student said this question looks wrong."} It is hidden from practice until you clear this.</span>
                <form action={clearFlag}><input type="hidden" name="id" value={q.id} /><button className="underline">It&apos;s fine, clear</button></form>
              </div>
            )}
            <div className="space-y-3">
              <Markdown className="text-lg">{q.prompt}</Markdown>
              {q.figure && <Figure spec={q.figure} />}
              {q.options && (
                <ul className="space-y-2">
                  {q.options.map((o) => {
                    const right = s.answer_key.kind === "choice" && s.answer_key.option_id === o.id;
                    return (
                      <li key={o.id} className={`rounded-xl border p-3 ${right ? "border-emerald-500 bg-emerald-50" : "border-stone-200"}`}>
                        <div className="flex gap-2"><span className="font-semibold">{o.id}.</span><div className="min-w-0 flex-1">{o.text && <Markdown>{o.text}</Markdown>}{o.figure && <Figure spec={o.figure} />}</div>{right && <Badge tone="green">correct</Badge>}</div>
                      </li>
                    );
                  })}
                </ul>
              )}
              {q.draw_base && q.type === "table" && <Figure spec={q.draw_base} />}
              <div className="rounded-xl bg-emerald-50 p-3">
                <p className="text-xs font-semibold uppercase tracking-wide text-emerald-800">Answer</p>
                <AnswerView k={s.answer_key} />
                {s.accepted_forms.length > 0 && <p className="mt-1 text-sm text-stone-700">Also accepted: {s.accepted_forms.join(" · ")}</p>}
              </div>
              <details>
                <summary className="cursor-pointer text-sm font-medium text-indigo-700">Solution, hints and common mistakes</summary>
                <div className="mt-2 space-y-3 text-sm">
                  <Markdown>{s.solution}</Markdown>
                  <ol className="ml-5 list-decimal space-y-1">{s.hints.map((h, j) => <li key={j}><Markdown>{h}</Markdown></li>)}</ol>
                  {s.common_wrong.length > 0 && (
                    <ul className="ml-5 list-disc space-y-1">{s.common_wrong.map((w, j) => <li key={j}><span className="font-mono">{w.answer}</span>: {w.misconception}</li>)}</ul>
                  )}
                  {s.verifier_notes && <p className="text-stone-500">Check: {s.verifier_notes}</p>}
                </div>
              </details>
              <details>
                <summary className="cursor-pointer text-sm font-medium text-indigo-700">Edit or delete</summary>
                <div className="mt-3 space-y-3">
                  <ActionForm action={saveQuestion} className="space-y-3">
                    <input type="hidden" name="id" value={q.id} />
                    <div><label className={label} htmlFor={`p-${q.id}`}>Question (Markdown, math in $…$)</label><textarea id={`p-${q.id}`} name="prompt" defaultValue={q.prompt} rows={3} className={input} /></div>
                    {q.options?.filter((o) => !o.figure).map((o) => (
                      <div key={o.id}><label className={label} htmlFor={`o-${q.id}-${o.id}`}>Option {o.id}</label><input id={`o-${q.id}-${o.id}`} name={`option_${o.id}`} defaultValue={o.text} className={input} /></div>
                    ))}
                    {editable ? (
                      <div>
                        <label className={label} htmlFor={`a-${q.id}`}>{s.answer_key.kind === "choice" ? "Correct option" : "Answer"}</label>
                        {s.answer_key.kind === "choice" ? (
                          <select id={`a-${q.id}`} name="answer" defaultValue={keyText(s.answer_key)} className={input}>{q.options?.map((o) => <option key={o.id}>{o.id}</option>)}</select>
                        ) : <input id={`a-${q.id}`} name="answer" defaultValue={keyText(s.answer_key)} className={input} />}
                      </div>
                    ) : <p className="text-sm text-stone-600">The graph or table answer can&apos;t be edited here. Delete the question or regenerate the set instead.</p>}
                    <div><label className={label} htmlFor={`f-${q.id}`}>{s.answer_key.kind === "table" ? "Other accepted forms (one per line: the whole table again, every blank cell in reading order, separated by semicolons)" : "Other accepted forms (one per line)"}</label><textarea id={`f-${q.id}`} name="accepted_forms" defaultValue={s.accepted_forms.join("\n")} rows={2} className={input} /></div>
                    <div><label className={label} htmlFor={`s-${q.id}`}>Worked solution</label><textarea id={`s-${q.id}`} name="solution" defaultValue={s.solution} rows={4} className={input} /></div>
                    {[0, 1, 2].map((h) => (
                      <div key={h}><label className={label} htmlFor={`h${h}-${q.id}`}>Hint {h + 1}{h === 0 ? " (gentlest)" : ""}</label><textarea id={`h${h}-${q.id}`} name={`hint${h + 1}`} defaultValue={s.hints[h] ?? ""} rows={2} className={input} /></div>
                    ))}
                    <Submit>Save question</Submit>
                  </ActionForm>
                  <form action={deleteQuestion}>
                    <input type="hidden" name="id" value={q.id} />
                    <ConfirmSubmit confirmLabel="Yes, delete it">Delete this question</ConfirmSubmit>
                  </form>
                </div>
              </details>
            </div>
          </Card>
        );
      })}
      {questions.length === 0 && <Notice>No questions yet. They are written on the next run.</Notice>}
    </div>
  );
}
