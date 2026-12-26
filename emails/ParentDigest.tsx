import { Button, Heading, Link, Section, Text } from "@react-email/components";
import type { parentProgress } from "@/lib/parent-progress";
import { EmailLayout, styles } from "./layout";

export type ParentDigestProps = {
  upcoming: { title: string; className: string; due: string }[];
  progress?: Awaited<ReturnType<typeof parentProgress>>;
  appUrl: string;
};

export function ParentDigest({ upcoming, progress: p, appUrl }: ParentDigestProps) {
  return (
    <EmailLayout preview={p?.totals ?? "Your weekly Study Coach update"}>
      <Heading style={styles.h1}>This week in Study Coach</Heading>
      {p ? (
        <>
          <Text style={styles.p}>{p.dates} · {p.sessions.length} finished {p.sessions.length === 1 ? "session" : "sessions"}<br />{p.totals}</Text>
          {p.win && <Text style={styles.p}><strong>A win</strong> · {p.win}</Text>}
          <Text style={styles.h2}>Try together</Text>
          <Text style={styles.p}>{p.suggestion}<br />“{p.prompt}”</Text>
          {p.next && <Text style={styles.p}>{p.next.active ? "To continue" : "Up next"} · <Link href={`${appUrl}/parent/sets/${p.next.id}`}>Preview {p.next.title}</Link></Text>}
          {!!p.sessions.length && <Text style={styles.h2}>Finished sessions</Text>}
          {p.sessions.map((s) => (
            <Text key={s.id} style={styles.p}><strong>{s.title}</strong> · {s.date}<br />{s.summary || s.evidence}</Text>
          ))}
          {!!p.skills.length && (
            <Section>
              <Text style={styles.h2}>Skills in finished sessions</Text>
              {p.skills.map((s) => (
                <Text key={s.id} style={styles.p}><strong>{s.label}</strong><br />{s.evidence}{s.comparison && <><br />{s.comparison}</>}</Text>
              ))}
              <Text style={styles.muted}>{p.comparisonNote} The previous period was {p.previousDates}.</Text>
            </Section>
          )}
          {!!p.mistakes.length && <Text style={styles.h2}>Seen on more than one question</Text>}
          {p.mistakes.map((m) => <Text key={m} style={styles.li}>• {m}</Text>)}
        </>
      ) : <Text style={styles.p}>Practice will appear once the student signs in and starts a session.</Text>}
      {!!upcoming.length && <Text style={styles.h2}>Coming up</Text>}
      {upcoming.map((a, i) => <Text key={i} style={styles.li}>• {a.title} ({a.className}, {a.due})</Text>)}
      <Section style={{ marginTop: 20 }}>
        <Button href={`${appUrl}/parent/progress`} style={styles.button}>See progress</Button>
      </Section>
    </EmailLayout>
  );
}
