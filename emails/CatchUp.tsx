import { Heading, Text } from "@react-email/components";
import { EmailLayout, styles } from "./layout";

export function CatchUpDone({ studentName, through }: { studentName: string; through: string }) {
  return (
    <EmailLayout preview="The older Classroom work is all handed in">
      <Heading style={styles.h1}>The older Classroom work is all handed in</Heading>
      <Text style={styles.p}>Classroom no longer shows anything due on or before {through} as missing{studentName ? ` for ${studentName}` : ""}.</Text>
    </EmailLayout>
  );
}
