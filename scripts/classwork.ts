/**
 * Load the Classwork tab of every Google Classroom course into the `classwork` table.
 *
 *   npm run classwork -- receive [file]     wait for the browser snippet to send what it read, save it
 *   npm run classwork -- load [file]        put a saved export into the database (add --dry-run to only look)
 *   npm run classwork -- wanted             list the attachments that have no stored copy yet, with download links
 *   npm run classwork -- files <folder>     match downloaded files in a folder to their items and store them
 *   npm run classwork -- ids                per class: what is on record, in the form the Apps Script collector's dryRun prints
 *
 * The export comes from scripts/classwork-scrape.js, run in a signed-in
 * Classroom page; `__classwork.send()` there posts it to `receive` here. The
 * file holds real coursework: it is git-ignored and should stay out of the repo.
 * Loading is safe to repeat: items are keyed by their Classroom id.
 */
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { localDate } from "@/lib/dates";
import { loadClasswork, type ClassworkExport } from "@/lib/ingest/classwork";
import { matchFiles, missingFiles, storeFile } from "@/lib/ingest/classwork-files";
import { db, must } from "@/lib/supabase/admin";
import type { ClassRow, ClassworkRow } from "@/lib/types";

const PORT = 4317;
const DEFAULT_FILE = "classwork-export.json";

function check(data: unknown): ClassworkExport {
  const d = data as ClassworkExport;
  if (!d || typeof d.scraped_at !== "string" || !Array.isArray(d.courses) || d.courses.some((c) => typeof c.id !== "string" || !Array.isArray(c.items)))
    throw new Error("That is not a classwork export.");
  return d;
}

function receive(file: string) {
  const server = createServer((req, res) => {
    if (req.method !== "POST" || req.url !== "/classwork") {
      res.writeHead(404).end("Waiting for __classwork.send()");
      return;
    }
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => {
      try {
        const data = check(JSON.parse(new URLSearchParams(Buffer.concat(chunks).toString("utf8")).get("data") ?? ""));
        writeFileSync(file, JSON.stringify(data));
        const items = data.courses.reduce((n, c) => n + c.items.length, 0);
        const message = `Saved ${items} items from ${data.courses.length} courses to ${file}`;
        res.writeHead(200, { "content-type": "text/plain; charset=utf-8" }).end(`${message}. You can close this tab.`);
        console.log(message);
        server.close();
      } catch (e) {
        res.writeHead(400, { "content-type": "text/plain; charset=utf-8" }).end(String(e));
        console.error(String(e));
      }
    });
  });
  // this machine only: the page posts to it from the same computer
  server.listen(PORT, "127.0.0.1", () => console.log(`Waiting on http://127.0.0.1:${PORT}/classwork for __classwork.send() …`));
}

async function load(file: string, dryRun: boolean) {
  const data = check(JSON.parse(readFileSync(file, "utf8")));
  const today = localDate("America/New_York", new Date(data.scraped_at));
  // links in the export carry the account's place in the browser (/u/2/); course links keep it
  const account = JSON.stringify(data).match(/classroom\.google\.com\/u\/(\d+)\//)?.[1] ?? null;
  const loads = await loadClasswork(data, { today, dryRun, account });
  for (const l of loads) {
    const counts = l.result ? `${l.result.created} new, ${l.result.updated} updated, ${l.result.unchanged} unchanged` : dryRun && l.className ? "not written (dry run)" : "skipped";
    console.log(`${l.course} -> ${l.className ?? "?"}: ${l.items} items (${l.graded} with a grade), ${counts}${l.unread ? `, ${l.unread} with details unread` : ""}${l.note ? ` (${l.note})` : ""}`);
  }
}

/** Attachments still to fetch. They need the school login, so they are downloaded in the browser. */
async function wanted(asJson: boolean) {
  const missing = await missingFiles();
  if (asJson) return console.log(JSON.stringify(missing));
  for (const w of missing) console.log(`${w.kind ?? "File"}\t${w.title}\t${w.fetch_url}`);
  console.log(`${missing.length} attachments have no stored copy.`);
}

async function files(folder: string, dryRun: boolean) {
  const names = readdirSync(folder).filter((n) => !n.startsWith(".") && !n.endsWith(".crdownload") && statSync(join(folder, n)).isFile());
  const { matches, unmatched, unclear } = matchFiles(await missingFiles(), names);
  let stored = 0;
  for (const m of matches) {
    if (!dryRun) await storeFile(m.wanted, m.name, readFileSync(join(folder, m.name)));
    stored++;
  }
  console.log(`${stored} of ${names.length} files ${dryRun ? "would be stored" : "stored"}.`);
  if (unclear.length) console.log(`Name fits more than one item, left alone: ${unclear.join("; ")}`);
  if (unmatched.length) console.log(`No attachment by this name is waiting for a copy: ${unmatched.join("; ")}`);
  console.log(`${(await missingFiles()).length} attachments still have no stored copy.`);
}

/**
 * What is on record for each class, printed the way the Apps Script collector's
 * `dryRun` prints what it read: the two lines for a class should be the same.
 */
async function ids() {
  const classes = must(await db().from("classes").select("*").not("external_id", "is", null).order("name"), "classes") as ClassRow[];
  for (const cls of classes) {
    const rows = (must(await db().from("classwork").select("*").eq("class_id", cls.id).is("removed_at", null), "classwork") as ClassworkRow[]);
    if (!rows.length) continue;
    const tally: Record<string, number> = {};
    for (const r of rows) tally[r.classroom_status ?? r.kind] = (tally[r.classroom_status ?? r.kind] ?? 0) + 1;
    const digest = createHash("sha256").update(rows.map((r) => r.external_id).sort().join(",")).digest("hex").slice(0, 12);
    const files = rows.reduce((n, r) => n + r.materials.length, 0);
    console.log(`${cls.name}: ${rows.length} items, ${rows.filter((r) => r.grade).length} graded, ${files} files, ${JSON.stringify(tally)}, ids ${digest}`);
  }
}

const [mode, ...rest] = process.argv.slice(2);
const file = rest.find((a) => !a.startsWith("--")) ?? DEFAULT_FILE;
if (mode === "receive") receive(file);
else if (mode === "load")
  load(file, rest.includes("--dry-run")).catch((e) => {
    console.error(e);
    process.exit(1);
  });
else if (mode === "ids")
  ids().catch((e) => {
    console.error(e);
    process.exit(1);
  });
else if (mode === "wanted" || mode === "files")
  (mode === "wanted" ? wanted(rest.includes("--json")) : files(file, rest.includes("--dry-run"))).catch((e) => {
    console.error(e);
    process.exit(1);
  });
else {
  console.log("Usage: npm run classwork -- receive [file] | load [file] [--dry-run] | wanted [--json] | files <folder> [--dry-run] | ids");
  process.exit(1);
}
