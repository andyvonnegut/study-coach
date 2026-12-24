import { Button, Heading, Section, Text } from "@react-email/components";
import { EmailLayout, styles } from "./layout";

export type ParentDigestProps = {
  upcoming: { title: string; className: string; due: string }[];
  sessions: { title: string; date: string; summary: string }[];
  improving: string[];
  slipping: string[];
  mistakes: string[];
  appUrl: string;
};

function List({ title, items }: { title: string; items: string[] }) {
  if (!items.length) return null;
  return (
    <Section>
      <Text style={styles.h2}>{title}</Text>
      {items.map((t, i) => (
        <Text key={i} style={styles.li}>• {t}</Text>
      ))}
    </Section>
  );
}

export function ParentDigest({ upcoming, sessions, improving, slipping, mistakes, appUrl }: ParentDigestProps) {
  return (
    <EmailLayout preview={`Weekly digest: ${sessions.length} practice session(s), ${upcoming.length} thing(s) coming up`}>
      <Heading style={styles.h1}>This week in Study Coach</Heading>
      <List title="Coming up" items={upcoming.map((a) => `${a.title} (${a.className}, ${a.due})`)} />
      <Section>
        <Text style={styles.h2}>Practice done</Text>
        {sessions.length === 0 && <Text style={styles.p}>No practice sessions were finished this week.</Text>}
        {sessions.map((s, i) => (
          <Text key={i} style={styles.p}><strong>{s.title}</strong> · {s.date}<br />{s.summary}</Text>
        ))}
      </Section>
      <List title="Skills getting stronger" items={improving} />
      <List title="Skills slipping" items={slipping} />
      <List title="Common mistakes" items={mistakes} />
      <Section style={{ marginTop: 20 }}>
        <Button href={`${appUrl}/parent/progress`} style={styles.button}>See progress</Button>
      </Section>
    </EmailLayout>
  );
}
