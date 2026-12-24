import { Button, Heading, Section, Text } from "@react-email/components";
import { EmailLayout, styles } from "./layout";

export type StudentReminderProps = {
  name: string;
  dueSoon: { title: string; className: string; due: string }[];
  overdue: { title: string; className: string; due: string | null }[];
  practice: { title: string; url: string } | null;
  appUrl: string;
};

export function StudentReminder({ name, dueSoon, overdue, practice, appUrl }: StudentReminderProps) {
  return (
    <EmailLayout preview={practice ? `Today's practice: ${practice.title}` : "What's due soon"}>
      <Heading style={styles.h1}>Hi {name}, here&apos;s today</Heading>
      {dueSoon.length > 0 && (
        <Section>
          <Text style={styles.h2}>Due in the next 3 days</Text>
          {dueSoon.map((a, i) => (
            <Text key={i} style={styles.li}>• {a.title} <span style={{ color: "#78716c" }}>({a.className}, {a.due})</span></Text>
          ))}
        </Section>
      )}
      {overdue.length > 0 && (
        <Section>
          <Text style={styles.h2}>Still to hand in</Text>
          {overdue.map((a, i) => (
            <Text key={i} style={styles.li}>• {a.title} <span style={{ color: "#78716c" }}>({a.className}{a.due ? `, was due ${a.due}` : ""})</span></Text>
          ))}
        </Section>
      )}
      <Section style={{ margin: "22px 0 4px" }}>
        {practice ? (
          <>
            <Text style={styles.p}>About 15 minutes of practice is ready: <strong>{practice.title}</strong>.</Text>
            <Button href={practice.url} style={styles.button}>Start practice</Button>
          </>
        ) : (
          <Button href={appUrl} style={styles.button}>Open Study Coach</Button>
        )}
      </Section>
    </EmailLayout>
  );
}
