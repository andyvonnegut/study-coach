import { requirePage } from "@/lib/auth";
import { StudentNav } from "./StudentNav";

export default async function StudentLayout({ children }: { children: React.ReactNode }) {
  await requirePage("student");
  return (
    <div className="mx-auto flex min-h-dvh max-w-xl flex-col px-4 pb-10">
      <StudentNav />
      <main className="flex-1">{children}</main>
    </div>
  );
}
