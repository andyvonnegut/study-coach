"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { btnPrimary, input, label } from "@/components/ui";

async function shrink(file: File): Promise<File> {
  if (!file.type.startsWith("image/") || file.type === "image/gif") return file;
  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, 1800 / Math.max(bitmap.width, bitmap.height));
    if (scale === 1 && file.size < 900_000) return file;
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/jpeg", 0.85));
    return blob ? new File([blob], file.name.replace(/\.\w+$/, ".jpg"), { type: "image/jpeg" }) : file;
  } catch {
    return file;
  }
}

export function AddForm({ classes }: { classes: { id: string; name: string }[] }) {
  const router = useRouter();
  const [text, setText] = useState("");
  const [classId, setClassId] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!text.trim() && !files.length) {
      setError("Paste something or choose a file first.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const form = new FormData();
      form.set("text", text);
      form.set("class_id", classId);
      for (const f of files) form.append("files", await shrink(f));
      const res = await fetch("/api/parent/import", { method: "POST", body: form });
      const j = await res.json().catch(() => null);
      if (!res.ok) throw new Error(j?.error ?? "Import failed. Try again.");
      const q = new URLSearchParams({ imports: (j.ids as string[]).join(",") });
      if (j.problem) q.set("problem", j.problem);
      if (j.duplicates) q.set("dup", String(j.duplicates));
      setText("");
      setFiles([]);
      router.push(`/parent/add?${q.toString()}`);
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Import failed. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      <div>
        <label className={label} htmlFor="text">Paste text or JSON</label>
        <textarea id="text" value={text} onChange={(e) => setText(e.target.value)} rows={8} className={`${input} font-mono text-sm`}
          placeholder={'Paste from Classroom, an email, a syllabus…\n\nor JSON like {"class":"Algebra 1","title":"…","due":"2027-01-08"}'} />
      </div>
      <div>
        <label className={label} htmlFor="files">Screenshots or PDFs</label>
        <input id="files" type="file" multiple accept="image/*,application/pdf" onChange={(e) => setFiles([...(e.target.files ?? [])])}
          className="block w-full text-sm file:mr-3 file:rounded-lg file:border-0 file:bg-stone-200 file:px-3 file:py-2 file:font-medium" />
        {files.length > 0 && <p className="mt-1 text-sm text-stone-600">{files.length} file{files.length > 1 ? "s" : ""} chosen</p>}
      </div>
      <div>
        <label className={label} htmlFor="class">Class (optional)</label>
        <select id="class" value={classId} onChange={(e) => setClassId(e.target.value)} className={input}>
          <option value="">Work it out from the content</option>
          {classes.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
      </div>
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      <button disabled={busy} className={btnPrimary}>{busy ? "Reading it…" : "Import"}</button>
      {busy && <p className="text-sm text-stone-500">Screenshots and long text can take up to a minute.</p>}
    </form>
  );
}
