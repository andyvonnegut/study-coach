import type { ExtractedAssignment } from "@/lib/schemas";
import type { ImportSource } from "../types";

export type IcsEvent = { summary: string; description: string; date: string | null; url: string | null };

function unescape(v: string): string {
  return v.replace(/\\n/gi, "\n").replace(/\\([,;\\])/g, "$1");
}

/** Minimal iCalendar reader: enough for Classroom due-date calendars. */
export function parseIcs(text: string): { calendarName: string | null; events: IcsEvent[] } {
  const lines = text.replace(/\r\n?/g, "\n").replace(/\n[ \t]/g, "").split("\n");
  let calendarName: string | null = null;
  const events: IcsEvent[] = [];
  let cur: Record<string, string> | null = null;
  for (const line of lines) {
    if (line === "BEGIN:VEVENT") cur = {};
    else if (line === "END:VEVENT") {
      if (cur?.SUMMARY) {
        const rawDate = cur.DUE ?? cur.DTSTART ?? cur.DTEND ?? "";
        const m = rawDate.match(/(\d{4})(\d{2})(\d{2})/);
        events.push({
          summary: unescape(cur.SUMMARY),
          description: unescape(cur.DESCRIPTION ?? ""),
          date: m ? `${m[1]}-${m[2]}-${m[3]}` : null,
          url: cur.URL ?? null,
        });
      }
      cur = null;
    } else {
      const idx = line.indexOf(":");
      if (idx < 0) continue;
      const name = line.slice(0, idx).split(";")[0].toUpperCase();
      const value = line.slice(idx + 1);
      if (cur) cur[name] = value;
      else if (name === "X-WR-CALNAME") calendarName = unescape(value);
    }
  }
  return { calendarName, events };
}

/** A calendar feed of due dates. Skipped when no URL is set. */
export const icsSource: ImportSource = {
  id: "ics",
  async pull(settings) {
    if (!settings.ics_url) return null;
    const res = await fetch(settings.ics_url.replace(/^webcal:/, "https:"), { redirect: "follow" });
    if (!res.ok) throw new Error(`Calendar fetch failed (${res.status})`);
    // DTSTAMP changes on every fetch; drop it so an unchanged calendar hashes the same.
    const text = (await res.text()).replace(/^(DTSTAMP|LAST-MODIFIED|SEQUENCE)[:;].*\r?\n/gm, "");
    return [{ source: "ics", rawText: text }];
  },
  structured(imp) {
    const { calendarName, events } = parseIcs(imp.raw_text ?? "");
    if (!events.length) return [];
    if (!calendarName && !imp.class_id) return null;
    return events.map<ExtractedAssignment>((e) => ({
      class_name: calendarName,
      title: e.summary.replace(/^(assignment|quiz|test|material|question):\s*/i, ""),
      description: e.description,
      due_date: e.date,
      type: /test|exam/i.test(e.summary) ? "test" : /quiz/i.test(e.summary) ? "quiz" : "homework",
      status: "assigned",
      materials: [],
      source_url: e.url,
    }));
  },
};
