import { Body, Container, Head, Html, Preview, Text } from "@react-email/components";
import type { ReactNode } from "react";

export const styles = {
  body: { backgroundColor: "#f5f5f4", fontFamily: "-apple-system, 'Segoe UI', Helvetica, Arial, sans-serif", margin: 0, padding: "24px 0" },
  card: { backgroundColor: "#ffffff", borderRadius: 12, padding: "28px 24px", maxWidth: 520, margin: "0 auto" },
  h1: { fontSize: 20, fontWeight: 700, color: "#1c1917", margin: "0 0 12px" },
  h2: { fontSize: 14, fontWeight: 700, color: "#44403c", margin: "20px 0 6px", textTransform: "uppercase" as const, letterSpacing: 0.4 },
  p: { fontSize: 15, lineHeight: "22px", color: "#292524", margin: "0 0 10px" },
  li: { fontSize: 15, lineHeight: "22px", color: "#292524", margin: "0 0 4px" },
  muted: { fontSize: 12, color: "#78716c", margin: "20px 0 0" },
  button: { backgroundColor: "#4f46e5", color: "#ffffff", borderRadius: 10, padding: "14px 22px", fontSize: 16, fontWeight: 700, textDecoration: "none", display: "inline-block" },
};

export function EmailLayout({ preview, children }: { preview: string; children: ReactNode }) {
  return (
    <Html lang="en">
      <Head />
      <Preview>{preview}</Preview>
      <Body style={styles.body}>
        <Container style={styles.card}>
          {children}
          <Text style={styles.muted}>Study Coach · change reminder settings in the app.</Text>
        </Container>
      </Body>
    </Html>
  );
}
