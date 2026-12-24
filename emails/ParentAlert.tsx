import { Button, Heading, Section, Text } from "@react-email/components";
import { EmailLayout, styles } from "./layout";

export type ParentAlertProps = {
  failedImports: { when: string; error: string }[];
  setsToReview: { title: string; note: string }[];
  apiProblem: string | null;
  appUrl: string;
};

export function ParentAlert({ failedImports, setsToReview, apiProblem, appUrl }: ParentAlertProps) {
  return (
    <EmailLayout preview="Study Coach needs a quick look">
      <Heading style={styles.h1}>Something needs a quick look</Heading>
      {apiProblem && (
        <Section>
          <Text style={styles.h2}>Tutor is paused</Text>
          <Text style={styles.p}>{apiProblem}</Text>
        </Section>
      )}
      {failedImports.length > 0 && (
        <Section>
          <Text style={styles.h2}>Imports that failed</Text>
          {failedImports.map((f, i) => (
            <Text key={i} style={styles.li}>• {f.when}: {f.error}</Text>
          ))}
        </Section>
      )}
      {setsToReview.length > 0 && (
        <Section>
          <Text style={styles.h2}>Question sets waiting for you</Text>
          {setsToReview.map((s, i) => (
            <Text key={i} style={styles.li}>• <strong>{s.title}</strong>: {s.note}</Text>
          ))}
        </Section>
      )}
      <Section style={{ marginTop: 20 }}>
        <Button href={`${appUrl}/parent`} style={styles.button}>Open Study Coach</Button>
      </Section>
    </EmailLayout>
  );
}
