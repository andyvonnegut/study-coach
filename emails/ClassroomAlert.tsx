import { Button, Heading, Section, Text } from "@react-email/components";
import { EmailLayout, styles } from "./layout";

export type ClassroomAlertProps = { what: string; lastRead: string | null; fix: string[]; appUrl: string };

/** Sent once on a day when Google Classroom could not be read before the daily run. */
export function ClassroomAlert({ what, lastRead, fix, appUrl }: ClassroomAlertProps) {
  return (
    <EmailLayout preview="Google Classroom was not read today">
      <Heading style={styles.h1}>Google Classroom was not read today</Heading>
      <Text style={styles.p}>{what}</Text>
      <Text style={styles.p}>{lastRead ? `It was last read ${lastRead}.` : "It has not been read yet."} Today&apos;s homework email uses what was known then. The collector tries again at its next reading (6:00 AM, 2:30 PM and 6:00 PM), and what it finds is added as soon as it arrives.</Text>
      {fix.length > 0 && (
        <Section>
          <Text style={styles.h2}>What to check</Text>
          {fix.map((f, i) => (
            <Text key={i} style={styles.li}>• {f}</Text>
          ))}
        </Section>
      )}
      <Section style={{ marginTop: 20 }}>
        <Button href={`${appUrl}/parent/settings`} style={styles.button}>Open Settings</Button>
      </Section>
    </EmailLayout>
  );
}
