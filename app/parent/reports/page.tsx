import Link from "next/link";
import { Card, Empty, H2 } from "@/components/ui";
import { requirePage } from "@/lib/auth";
import { addDays, localDate, prettyDate } from "@/lib/dates";
import { listClasses } from "@/lib/ingest";
import { weekStart } from "@/lib/reports";

/** Pick a class and a week; each link opens a report made for that class's teacher. */
export default async function ReportsPage() {
  const me = await requirePage("parent");
  const classes = (await listClasses()).filter((c) => c.active);
  const thisWeek = weekStart(localDate(me.timezone || "America/New_York"));
  const weeks = Array.from({ length: 6 }, (_, i) => addDays(thisWeek, -7 * i));
  return (
    <div className="space-y-5">
      <h1 className="text-2xl font-bold tracking-tight">Weekly reports for teachers</h1>
      <p className="text-sm text-stone-600">Each report lists the problems he worked on that week for one class, with how many tries each took, and an appendix with his scratch work, the tutor conversation and any “Teach me” lesson. Open one, then use <strong>Save as PDF</strong> to get a file you can send.</p>
      {classes.length === 0 && <Card><Empty>No active classes yet.</Empty></Card>}
      {classes.map((c) => (
        <Card key={c.id}>
          <H2>{c.name}</H2>
          <ul className="flex flex-wrap gap-2 text-sm">
            {weeks.map((w, i) => (
              <li key={w}>
                <Link href={`/parent/reports/${c.id}?week=${w}`} className="inline-block rounded-lg border border-stone-300 px-3 py-1.5 text-indigo-700 hover:bg-stone-50">
                  {i === 0 ? "This week" : i === 1 ? "Last week" : `Week of ${prettyDate(w)}`}
                </Link>
              </li>
            ))}
          </ul>
        </Card>
      ))}
    </div>
  );
}
