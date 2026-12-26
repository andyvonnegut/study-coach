import { Button, Heading, Link, Section, Text } from "@react-email/components";
import type { DailyData, DailyItem } from "@/lib/daily";
import { EmailLayout, styles } from "./layout";

const muted = { color: "#78716c" };
const tagStyle = { color: "#4338ca", fontWeight: 600 };

function Items({ items, late }: { items: DailyItem[]; late?: boolean }) {
  return (
    <>
      {items.map((a, i) => (
        <Text key={i} style={styles.li}>
          • {a.title} <span style={muted}>({a.className}{a.due ? `, ${late ? "was due" : "due"} ${a.due}` : ""})</span>
          {a.tag ? <span style={tagStyle}> · {a.tag}</span> : null}
        </Text>
      ))}
    </>
  );
}

const counts = (rows: { className: string; count: number }[]) => rows.map((r) => `${r.className} (${r.count})`).join(", ");

/** Full activity view for parents who want more than the short daily email. */
export function DailyUpdate(d: DailyData) {
  const p = d.practice;
  const older = d.olderMissing.reduce((n, o) => n + o.count, 0);
  return (
    <EmailLayout preview={`${d.due.length} due this week, ${d.missing.length + older} missing`}>
      <Heading style={styles.h1}>{d.studentName}&apos;s homework · {d.prettyDate}</Heading>

      <Section>
        <Text style={styles.h2}>Due in the next 7 days</Text>
        {d.due.length ? <Items items={d.due} /> : <Text style={styles.p}>Nothing with a due date in the next week.</Text>}
      </Section>

      {(d.missing.length > 0 || older > 0) && (
        <Section>
          <Text style={styles.h2}>Missing</Text>
          <Items items={d.missing} late />
          {older > 0 && <Text style={{ ...styles.li, ...muted }}>Plus {older} older than two weeks: {counts(d.olderMissing)}. A parent can mark old ones “not needed” in the app.</Text>}
        </Section>
      )}

      {d.confirm.length > 0 && (
        <Section>
          <Text style={styles.h2}>Check submission</Text>
          <Items items={d.confirm} />
        </Section>
      )}

      {d.done.length > 0 && (
        <Section>
          <Text style={styles.h2}>Done since yesterday</Text>
          <Items items={d.done} />
        </Section>
      )}

      {d.changes.length > 0 && (
        <Section>
          <Text style={styles.h2}>New or changed since yesterday</Text>
          {d.changes.map((c, i) => (
            <Text key={i} style={styles.li}>• {c.title} <span style={muted}>({c.className})</span> · {c.what}</Text>
          ))}
          {d.moreChanges > 0 && <Text style={{ ...styles.li, ...muted }}>…and {d.moreChanges} more in the app.</Text>}
        </Section>
      )}

      {d.feedback.items.length > 0 && (
        <Section>
          <Text style={styles.h2}>Feedback before it&apos;s graded</Text>
          <Text style={{ ...styles.li, ...muted }}>Study Coach read {d.studentName ? `${d.studentName}'s` : "the"} work in Classroom. It says what to improve; the words are the student&apos;s to find.</Text>
          {d.feedback.items.map((f, i) => (
            <Section key={i} style={{ margin: "10px 0 0" }}>
              <Text style={{ ...styles.li, fontWeight: 600 }}>
                {f.title} <span style={{ ...muted, fontWeight: 400 }}>({f.className}{f.due ? `, due ${f.due}` : ""})</span>
                {f.level ? <span style={tagStyle}> · {f.level}</span> : null}{f.finished ? null : <span style={muted}> · not finished</span>}
              </Text>
              {f.summary ? <Text style={styles.li}>{f.summary}</Text> : null}
              {f.strengths.map((s, k) => (
                <Text key={`s${k}`} style={styles.li}>✓ {s}</Text>
              ))}
              {f.improve.map((p, k) => (
                <Text key={`p${k}`} style={styles.li}>→ {p.where ? <span style={{ fontWeight: 600 }}>{p.where}: </span> : null}{p.what}</Text>
              ))}
              {f.unanswered.length > 0 ? <Text style={styles.li}>Not answered yet: {f.unanswered.join(", ")}</Text> : null}
            </Section>
          ))}
          {d.feedback.more > 0 && <Text style={{ ...styles.li, ...muted }}>…and feedback on {d.feedback.more} more in the app.</Text>}
          <Text style={styles.li}><Link href={`${d.appUrl}/parent/classwork`}>Open Study Coach for the full feedback</Link></Text>
        </Section>
      )}

      {d.classroom.items.length > 0 && (
        <Section>
          <Text style={styles.h2}>New in Classroom</Text>
          {d.classroom.items.map((c, i) => (
            <Text key={i} style={styles.li}>• {c.title} <span style={muted}>({c.className})</span> · {c.what}</Text>
          ))}
          {d.classroom.more > 0 && <Text style={{ ...styles.li, ...muted }}>…and {d.classroom.more} more.</Text>}
          <Text style={styles.li}><Link href={`${d.appUrl}/parent/classwork?tab=lessons`}>Open class materials</Link></Text>
        </Section>
      )}

      <Section>
        <Text style={styles.h2}>Practice</Text>
        <Text style={styles.li}>Today: {p.today.answered ? `${p.today.answered} answers checked, ${p.today.solved} questions solved` : "no practice yet"}.</Text>
        <Text style={styles.li}>Last 7 days: {p.week.answered} answers checked, {p.week.solved} questions solved, {p.week.setsFinished} set{p.week.setsFinished === 1 ? "" : "s"} finished{p.week.taught ? `, “Teach me” used ${p.week.taught} time${p.week.taught === 1 ? "" : "s"}` : ""}.</Text>
        {p.waiting.length > 0 ? (
          <Text style={styles.li}>Ready to practise: {p.waiting.map((w, i) => (<span key={i}>{i ? ", " : ""}<Link href={w.url}>{w.title}</Link></span>))}.</Text>
        ) : (
          <Text style={styles.li}>No practice sets waiting.</Text>
        )}
      </Section>

      <Section style={{ margin: "22px 0 4px" }}>
        <Button href={`${d.appUrl}/parent`} style={styles.button}>Open Study Coach</Button>
      </Section>

      {d.classroom.stale ? (
        <Text style={{ ...styles.li, color: "#b45309" }}>Google Classroom was not read today, so this may be out of date. {d.classroom.stale}{d.classroom.lastRead ? ` Last read ${d.classroom.lastRead}.` : ""}</Text>
      ) : d.classroom.lastRead ? (
        <Text style={{ ...styles.li, ...muted }}>Google Classroom last read {d.classroom.lastRead}.</Text>
      ) : null}
    </EmailLayout>
  );
}
