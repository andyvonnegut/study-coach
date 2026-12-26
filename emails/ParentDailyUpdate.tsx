import { Button, Heading, Link, Section, Text } from "@react-email/components";
import type { DailyData, DailyItem } from "@/lib/daily";
import { EmailLayout, styles } from "./layout";

export function parentDailySubject(d: DailyData) {
  const counts = [
    d.classroom.stale && "Classroom update missing",
    d.parent.missing.length && `${d.parent.missing.length} missing or overdue`,
    d.confirm.length && `${d.confirm.length} to confirm`,
    d.parent.today.length && `${d.parent.today.length} due today`,
    d.parent.tomorrow.length && `${d.parent.tomorrow.length} due tomorrow`,
  ].filter(Boolean);
  return `Today for ${d.studentName} · ${counts.join(", ") || d.prettyDate}`;
}

function Deadlines({ title, items, base }: { title: string; items: DailyItem[]; base: string }) {
  if (!items.length) return null;
  return (
    <Section>
      <Text style={styles.h2}>{title} · {items.length}</Text>
      {items.slice(0, 2).map((a) => (
        <Text key={a.id} style={styles.li}>
          <Link href={`${base}/homework/${a.id}`}>{a.title}</Link> · {a.className}
          {a.due && a.due !== "today" && a.due !== "tomorrow" ? ` · ${a.due}` : ""}
          {a.tag && ` · ${a.tag}`}
        </Text>
      ))}
      {items.length > 2 && <Text style={styles.li}><Link href={`${base}/homework#${items[2].id}`}>See {items.length - 2} more</Link></Text>}
    </Section>
  );
}

export function ParentDailyUpdate(d: DailyData) {
  const base = `${d.appUrl}/parent`;
  const { missing, today, tomorrow, week, latest } = d.parent;
  const next = d.practice.waiting[0];
  const feedback = d.feedback.items;
  return (
    <EmailLayout preview={parentDailySubject(d)}>
      <Heading style={styles.h1}>Today for {d.studentName}</Heading>
      <Text style={styles.p}>{d.prettyDate}</Text>
      {d.classroom.stale && (
        <Text style={{ ...styles.p, color: "#92400e" }}>
          Classroom updates are missing. This list may be out of date.{d.classroom.lastRead && ` Last checked ${d.classroom.lastRead}.`}{" "}
          <Link href={`${base}/settings#classroom`}>Check connection</Link>
        </Text>
      )}
      {!!d.notices?.review&&<Text style={styles.li}><Link href={base+"/classwork/review"}>Needs review ({d.notices.review})</Link></Text>}
      {d.notices?.reminders.map((r,i)=><Text style={styles.li} key={i}>Remember · {r.title} {r.date}</Text>)}
      <Deadlines title="Missing or overdue" items={missing} base={base} />
      <Deadlines title="To confirm" items={d.confirm} base={base} />
      {d.confirm.length > 0 && <Text style={styles.li}>Check whether the work was handed in.</Text>}
      <Deadlines title="Due today" items={today} base={base} />
      <Deadlines title="Due tomorrow" items={tomorrow} base={base} />
      <Deadlines title="Coming up" items={week} base={base} />
      {!missing.length && !d.confirm.length && !d.due.length && <Text style={styles.p}>No missing work or deadlines in the next week on record.</Text>}
      <Section style={{ marginTop: 18 }}>
        <Button href={base} style={styles.button}>Open Today</Button>
      </Section>
      {feedback.length > 0 && (
        <Section>
          <Text style={styles.h2}>New tutor feedback · {feedback.length + d.feedback.more}</Text>
          {feedback.slice(0, 2).map((f, i) => (
            <Text key={i} style={styles.li}>
              <Link href={f.assignmentId ? `${base}/homework/${f.assignmentId}#feedback` : `${base}/classwork?tab=assignments`}>{f.title}</Link> · {f.className}
            </Text>
          ))}
          {feedback.length + d.feedback.more > 2 && <Text style={styles.li}><Link href={`${base}/classwork?tab=assignments`}>See more in Classwork</Link></Text>}
        </Section>
      )}
      {(latest || next || d.practice.week.answered > 0) && (
        <Section>
          <Text style={styles.h2}>Practice</Text>
          {latest ? <Text style={styles.li}>{latest}</Text> : d.practice.week.answered > 0 && (
            <Text style={styles.li}>Last 7 days · {d.practice.week.solved} questions solved</Text>
          )}
          {next && <Text style={styles.li}>Up next · <Link href={`${base}/sets/${next.id}`}>Preview {next.title}</Link></Text>}
          <Text style={styles.li}><Link href={`${base}/progress`}>View progress</Link></Text>
        </Section>
      )}
    </EmailLayout>
  );
}
