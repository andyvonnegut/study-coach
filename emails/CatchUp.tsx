import { Heading, Link, Section, Text } from "@react-email/components";
import type { CatchUpItem } from "@/lib/catchup";
import { EmailLayout, styles } from "./layout";

/** TEMPORARY (see lib/catchup.ts). The student's daily list of older Classroom work that is not handed in. */
export function CatchUp({ studentName, items, appUrl }: { studentName: string; items: CatchUpItem[]; appUrl: string }) {
  const n = items.length;
  const classes = [...new Set(items.map((i) => i.className))];
  return (
    <EmailLayout preview={`${n} older ${n === 1 ? "assignment is" : "assignments are"} not handed in`}>
      <Heading style={styles.h1}>{n} older {n === 1 ? "assignment" : "assignments"} to finish</Heading>
      <Text style={styles.p}>{studentName ? `${studentName}, ` : ""}Google Classroom still shows {n === 1 ? "this one" : "these"} as not handed in. Open each link, check the work, finish what is left and press Turn in (or Mark as done). An item leaves this list after Classroom shows it handed in.</Text>
      {classes.map((c) => (
        <Section key={c}>
          <Text style={styles.h2}>{c || "Other"}</Text>
          {items.filter((i) => i.className === c).map((i, k) => (
            <Text key={k} style={styles.li}>
              • {i.url ? <Link href={i.url} style={{ color: "#4f46e5", fontWeight: 600 }}>{i.title}</Link> : i.title}
              <span style={{ color: "#78716c" }}> · was due {i.due}{i.hasWork ? " · your work is attached; check it and turn it in" : ""}</span>
              {i.work.map((w, n) => (
                <span key={n}> · <Link href={w.url} style={{ color: "#4f46e5" }}>{i.work.length === 1 ? "work on it in Study Coach" : `work on “${w.title}” in Study Coach`}</Link></span>
              ))}
            </Text>
          ))}
        </Section>
      ))}
      <Text style={{ ...styles.p, marginTop: 16 }}>If a teacher has said one of these no longer counts, tell a parent and they can take it off the list.</Text>
      <Text style={styles.p}><Link href={`${appUrl}/homework`} style={{ color: "#4f46e5" }}>Open Homework in Study Coach</Link></Text>
    </EmailLayout>
  );
}

/** Sent to parents once, when the list above is empty. */
export function CatchUpDone({ studentName, through }: { studentName: string; through: string }) {
  return (
    <EmailLayout preview="The older Classroom work is all handed in">
      <Heading style={styles.h1}>The older Classroom work is all handed in</Heading>
      <Text style={styles.p}>Classroom no longer shows anything due on or before {through} as missing{studentName ? ` for ${studentName}` : ""}. The daily catch-up email has stopped.</Text>
      <Text style={styles.p}>That email was temporary. Its code can now be removed from Study Coach.</Text>
    </EmailLayout>
  );
}
