import { redirect } from "next/navigation";
import { currentProfile } from "@/lib/auth";
import { LoginForm } from "./LoginForm";

const PROBLEMS: Record<string, string> = {
  link: "That sign-in link has expired or was opened in a different browser. Ask for a new one, or type the code from the email.",
  not_allowed: "That account isn't on the list for this app. Try a different Google account.",
  google: "Google sign-in isn't available right now. Use the email link instead.",
};

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string; error?: string }> }) {
  const { next, error } = await searchParams;
  const profile = await currentProfile().catch(() => null);
  if (profile) redirect(profile.role === "parent" ? "/parent" : "/");
  return (
    <main className="mx-auto flex min-h-dvh max-w-sm flex-col justify-center px-6 py-10">
      <h1 className="text-3xl font-bold tracking-tight">Study Coach</h1>
      <p className="mb-8 mt-2 text-stone-600">Sign in with your Google account or an email link.</p>
      <LoginForm next={next ?? "/"} problem={error ? PROBLEMS[error] ?? null : null} />
    </main>
  );
}
