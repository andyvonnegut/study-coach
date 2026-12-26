import { createElement } from "react";
import { StudentReminder } from "@/emails/StudentReminder";
import { prettyDate } from "@/lib/dates";
import { env } from "@/lib/env";
import type { Profile } from "@/lib/types";
import { readPlan, todayPriorities } from "./plan";
import { studentWorkload, type StudentTask } from "./workload";

export async function studentReminder(profile?: Pick<Profile, "id" | "timezone">, now = new Date()) {
  const app = env.appUrl();
  const planLink = { href: `${app}/#my-plan`, label: "Open my plan" };
  // An allowed address may not have signed in yet. Never use another student's profile.
  if (!profile) {
    const subject = "Your Study Coach plan";
    return { subject, body: createElement(StudentReminder, {
      heading: subject, summary: "Sign in to see your homework and plan your next step.", action: planLink,
    }) };
  }

  const work = await studentWorkload(profile, now);
  const { next, planned, reason, summary } = todayPriorities(work, await readPlan(profile.id, work));
  const { catchUp, pending, due, today, win } = work;
  const subject = `Your plan for ${prettyDate(today)}`;
  const homework = (task: StudentTask) => `${app}/homework#task-${task.id}`;
  // Link to the homework row for imported URLs. Never copy an untrusted link into an email.
  const taskLink = (task: StudentTask) => task.sheets.some((s) => task.href === `/homework/work/${s.id}#resume`)
    ? { href: app + task.href, label: task.action }
    : { href: homework(task), label: "View homework" };
  const confirm = pending[0] && { href: homework(pending[0]), label: `Check submission · ${pending[0].title}` };
  const action = next ? taskLink(next) : planned ? planLink : confirm ?? planLink;
  const links = [];
  if (planned && next) links.push(planLink);
  const other = catchUp.find((t) => t !== next);
  if (other) links.push({ href: taskLink(other).href, label: `Catch up · ${other.title} · ${other.dueLabel}` });
  const upcoming = due.find((t) => t !== next && t.deadlineChanged) ?? due.find((t) => t !== next);
  if (upcoming) links.push({ href: taskLink(upcoming).href, label: `${upcoming.title} · ${upcoming.dueLabel}` });
  if (confirm && confirm !== action) links.push(confirm);
  links.push({ href: `${app}/`, label: "See everything on Today" });

  return { subject, body: createElement(StudentReminder, {
    heading: subject, summary, warning: work.stale ? work.sync : undefined, action, links, win,
    focus: next ? {
      title: `${reason} · ${next.title}`,
      details: [next.className, next.dueLabel, next.progress].filter(Boolean).join(" · "),
    } : undefined,
  }) };
}
