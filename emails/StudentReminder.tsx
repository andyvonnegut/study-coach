import { Button, Heading, Link, Text } from "@react-email/components";
import { EmailLayout, styles } from "./layout";

type Action = { href: string; label: string };
type Props = {
  heading: string;
  summary: string;
  warning?: string;
  focus?: { title: string; details: string };
  action: Action;
  links?: Action[];
  win?: string | null;
};

export function StudentReminder({ heading, summary, warning, focus, action, links, win }: Props) {
  return (
    <EmailLayout preview={warning ?? summary}>
      <Heading style={styles.h1}>{heading}</Heading>
      {warning && <Text style={{ ...styles.p, color: "#92400e" }}>{warning}</Text>}
      <Text style={styles.p}>{summary}</Text>
      {focus && (
        <Text style={styles.p}>
          <strong>{focus.title}</strong><br />
          {focus.details}
        </Text>
      )}
      <Button href={action.href} style={{ ...styles.button, marginBottom: 14 }}>{action.label}</Button>
      {links?.map((link) => (
        <Text key={link.href} style={styles.li}>
          <Link href={link.href} style={{ color: "#4f46e5" }}>{link.label}</Link>
        </Text>
      ))}
      {win && <Text style={{ ...styles.p, marginTop: 16 }}>{win}</Text>}
    </EmailLayout>
  );
}
