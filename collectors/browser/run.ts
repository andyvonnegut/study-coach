/**
 * Reads Google Classroom in a Chrome profile signed in as the student, and hands
 * what it finds to the app. No model, no clicking around by hand: the same steps
 * every time. Use it when the school does not allow the Apps Script collector.
 *
 *   npm run classroom -- login       open that Chrome profile so the student can be signed in (once)
 *   npm run classroom                read Classroom, send it, fetch attachment copies that are missing
 *   npm run classroom -- --force     …even if Classroom was read in the last three hours
 *   npm run classroom -- --show      …with the browser window visible
 *   npm run classroom -- install     do it every hour from 7 AM to 9 PM (a launchd job on this Mac)
 *   npm run classroom -- uninstall   stop doing that
 *
 * Needs two lines in .env.local: CLASSROOM_APP_URL (https://your-app…) and
 * CLASSROOM_INGEST_TOKEN (the app's INGEST_TOKEN). It never touches the database
 * itself and keeps nothing on disk but the Chrome profile, which lives outside
 * the project folder.
 */
import { schedule } from "./schedule";
import { spawn } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { BrowserContext, Page } from "playwright-core";
import type { SnapshotCourse, SnapshotItem } from "@/lib/classroom/snapshot";
import { localDate } from "@/lib/dates";
import { classworkFromScrape, withWork, type ScrapedItem, type ScrapedWork } from "@/lib/ingest/classwork";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, "../..");
const PROFILE = join(homedir(), "Library", "Application Support", "StudyCoach", "classroom-chrome");
const CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const { install, uninstall } = schedule("classroom", "collectors/browser/run.ts");
const TZ = "America/New_York";
const FRESH_HOURS = 3;
const SNIPPET = readFileSync(join(REPO, "scripts", "classwork-scrape.js"), "utf8");

type Config = { url: string; token: string };
function config(): Config {
  const url = (process.env.CLASSROOM_APP_URL ?? process.env.APP_URL ?? "").replace(/\/$/, "");
  const token = process.env.CLASSROOM_INGEST_TOKEN ?? process.env.INGEST_TOKEN ?? "";
  if (!url || !token) throw new Error("Set CLASSROOM_APP_URL and CLASSROOM_INGEST_TOKEN in .env.local.");
  return { url, token };
}

async function api<T>(cfg: Config, path: string, body?: unknown): Promise<T> {
  const res = await fetch(cfg.url + path, {
    method: body === undefined ? "GET" : "POST",
    headers: { authorization: `Bearer ${cfg.token}`, ...(body === undefined ? {} : { "content-type": "application/json" }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`The app answered ${res.status}: ${text.slice(0, 300)}`);
  return JSON.parse(text) as T;
}

class SignedOut extends Error {}

/** Opens the profile in ordinary Chrome, with nothing driving it, so Google's sign-in works as usual. */
function login() {
  mkdirSync(PROFILE, { recursive: true });
  spawn(CHROME, [`--user-data-dir=${PROFILE}`, "--no-first-run", "--no-default-browser-check", "https://classroom.google.com/"], { detached: true, stdio: "ignore" }).unref();
  console.log("A separate Chrome window is opening. Sign in as the student, check that the classes show, then close that window.");
}

async function open(show: boolean): Promise<BrowserContext> {
  const { chromium } = await import("playwright-core");
  mkdirSync(PROFILE, { recursive: true });
  return chromium.launchPersistentContext(PROFILE, {
    channel: "chrome",
    headless: !show,
    viewport: { width: 1440, height: 1000 },
    // Keep Chrome's own keychain, or the saved sign-in cannot be read back.
    ignoreDefaultArgs: ["--use-mock-keychain", "--password-store=basic", "--enable-automation"],
  });
}

async function ready(page: Page) {
  await page.evaluate("window.__classworkManual = true");
  await page.evaluate(SNIPPET);
}

function itemFrom(scraped: ScrapedItem, courseUrl: string, today: string): SnapshotItem | null {
  const row = classworkFromScrape(scraped, courseUrl, today);
  if (!row) return null;
  return {
    id: row.external_id,
    kind: row.kind,
    topic: row.topic,
    position: row.position,
    title: row.title,
    description: row.description,
    posted_date: row.posted_date,
    edited_date: row.edited_date,
    due_date: row.due_date,
    due_time: row.due_time,
    status: row.classroom_status,
    grade: row.grade,
    points: row.points,
    url: row.source_url,
    materials: row.materials,
    submitted: row.submitted,
    partial: row.partial,
  };
}

async function read(ctx: BrowserContext): Promise<SnapshotCourse[]> {
  const page = ctx.pages()[0] ?? (await ctx.newPage());
  await page.goto("https://classroom.google.com/", { waitUntil: "domcontentloaded" });
  await page.waitForLoadState("networkidle", { timeout: 20_000 }).catch(() => undefined);
  const home = new URL(page.url());
  if (home.host !== "classroom.google.com") throw new SignedOut("The student is signed out of Google in the Classroom profile.");
  const base = `https://classroom.google.com${home.pathname.match(/^\/u\/\d+/)?.[0] ?? ""}`;
  await page.waitForSelector('a[href*="/c/"]', { timeout: 20_000 }).catch(() => undefined);
  await ready(page);
  const listed = (await page.evaluate("window.__classwork.listCourses()")) as { id: string; name: string }[];
  if (!listed.length) throw new Error("No classes were found on the Classroom home page: the page may have changed.");
  const today = localDate(TZ);
  const courses: SnapshotCourse[] = [];
  for (const course of listed) {
    const courseUrl = `${base}/w/${course.id}/t/all`;
    let complete = true;
    let scraped: ScrapedItem[] = [];
    try {
      await page.goto(courseUrl, { waitUntil: "domcontentloaded" });
      await page.waitForLoadState("networkidle", { timeout: 20_000 }).catch(() => undefined);
      if (!page.url().includes(`/w/${course.id}/`)) throw new Error("the Classwork page did not open");
      await ready(page);
      scraped = (await page.evaluate("window.__classwork.readPage()")) as ScrapedItem[];
      // An empty list is only believed when the page itself says it is empty.
      if (!scraped.length) complete = /no (assignments|classwork|work)\b.{0,20}yet|nothing (assigned|here)/i.test(await page.evaluate("document.querySelector('main')?.innerText ?? ''"));
      // Grades are only on "Your work". That page also lists every piece of work, which checks the first.
      const workPath = (await page.evaluate("window.__classwork.workLink()")) as string | null;
      if (workPath) {
        await page.goto(`https://classroom.google.com${workPath}`, { waitUntil: "domcontentloaded" });
        await page.waitForLoadState("networkidle", { timeout: 20_000 }).catch(() => undefined);
        await ready(page);
        const work = (await page.evaluate("window.__classwork.readWork()")) as ScrapedWork[];
        const merged = withWork({ id: course.id, name: course.name, items: scraped, work });
        scraped = merged.items;
        if (merged.unlisted.length) {
          complete = false;
          console.error(`${course.name}: ${merged.unlisted.length} on "Your work" and not on the Classwork page`);
        }
      }
    } catch (e) {
      complete = false;
      console.error(`${course.name}: ${e instanceof Error ? e.message : String(e)}`);
    }
    // The teacher's announcements are only on the Stream tab.
    try {
      await page.goto(`${base}/c/${course.id}`, { waitUntil: "domcontentloaded" });
      await page.waitForLoadState("networkidle", { timeout: 20_000 }).catch(() => undefined);
      await ready(page);
      const posts = (await page.evaluate("window.__classwork.readStream()")) as ScrapedItem[];
      scraped.push(...posts.map((p, i) => ({ ...p, pos: 1000 + i })));
    } catch (e) {
      complete = false;
      console.error(`${course.name}, Stream: ${e instanceof Error ? e.message : String(e)}`);
    }
    const items = scraped.map((s) => itemFrom(s, courseUrl, today)).filter((i): i is SnapshotItem => i !== null);
    if (items.length < scraped.length) complete = false; // rows without an id or a title: the page is not what the reader expects
    console.log(`${course.name}: ${items.length} items${complete ? "" : " (not read to the end)"}`);
    courses.push({ id: course.id, name: course.name, complete, items });
  }
  return courses;
}

type Offer = { classwork_id: string; url: string; title: string; fetch_url: string; upload_url: string };
type Uploaded = { classwork_id: string; url: string; name: string; content_type: string | null; bytes: number };

/** Download with the browser's own session, then put the bytes at the one-time address the app gave. */
async function copyFiles(ctx: BrowserContext, wanted: Offer[]): Promise<Uploaded[]> {
  const done: Uploaded[] = [];
  for (const want of wanted) {
    try {
      const res = await ctx.request.get(want.fetch_url, { timeout: 120_000 });
      const type = res.headers()["content-type"]?.split(";")[0] ?? null;
      // a web page instead of a file means no access, or Google asking something
      if (!res.ok() || type === "text/html") throw new Error(`not downloadable (${res.status()}${type === "text/html" ? ", a web page came back" : ""})`);
      const body = await res.body();
      const header = res.headers()["content-disposition"] ?? "";
      const name = decodeURIComponent(header.match(/filename\*=UTF-8''([^;]+)/i)?.[1] ?? header.match(/filename="([^"]+)"/i)?.[1] ?? want.title);
      const put = await fetch(want.upload_url, { method: "PUT", headers: { "content-type": type ?? "application/octet-stream", "x-upsert": "true" }, body: new Uint8Array(body) });
      if (!put.ok) throw new Error(`upload answered ${put.status}`);
      done.push({ classwork_id: want.classwork_id, url: want.url, name, content_type: type, bytes: body.length });
    } catch (e) {
      console.error(`${want.title}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  return done;
}

async function run(force: boolean, show: boolean) {
  const cfg = config();
  if (!force) {
    const status = await api<{ last_ok_at: string | null; files_waiting: number }>(cfg, "/api/ingest/classroom");
    const age = status.last_ok_at ? (Date.now() - Date.parse(status.last_ok_at)) / 3_600_000 : Infinity;
    if (age < FRESH_HOURS && !status.files_waiting) return console.log(`Classroom was read ${age.toFixed(1)} hours ago; nothing to do. Use --force to read it again.`);
  }
  let ctx: BrowserContext | null = null;
  try {
    ctx = await open(show);
    const taken_at = new Date().toISOString();
    const courses = await read(ctx);
    const result = await api<{ created: number; updated: number; problems: string[]; wanted: Offer[]; files_waiting: number }>(cfg, "/api/ingest/classroom", { collector: "browser", taken_at, courses });
    console.log(`Sent: ${result.created} new, ${result.updated} updated.${result.problems.length ? ` ${result.problems.join(" ")}` : ""}`);
    if (result.wanted.length) {
      const uploaded = await copyFiles(ctx, result.wanted);
      const stored = uploaded.length ? await api<{ stored: number; rejected: string[] }>(cfg, "/api/ingest/classroom/files", { uploaded }) : { stored: 0, rejected: [] };
      console.log(`Attachment copies stored: ${stored.stored} of ${result.wanted.length} offered (${result.files_waiting} were waiting).${stored.rejected.length ? ` ${stored.rejected.join("; ")}` : ""}`);
    }
  } catch (e) {
    const error = e instanceof SignedOut ? `${e.message} Run "npm run classroom -- login".` : e instanceof Error ? e.message : String(e);
    // say so, so the family is told instead of quietly working from old data
    await api(cfg, "/api/ingest/classroom", { collector: "browser", taken_at: new Date().toISOString(), ok: false, error: error.slice(0, 400) }).catch(() => undefined);
    throw new Error(error);
  } finally {
    await ctx?.close().catch(() => undefined);
  }
}

const args = process.argv.slice(2);
const mode = args.find((a) => !a.startsWith("--")) ?? "run";
if (mode === "login") login();
else if (mode === "install") { config(); install(); }
else if (mode === "uninstall") uninstall();
else if (mode === "run")
  run(args.includes("--force"), args.includes("--show")).catch((e) => {
    console.error(`${new Date().toISOString()} ${e instanceof Error ? e.message : String(e)}`);
    process.exit(1);
  });
else {
  console.log("Usage: npm run classroom [-- login | install | uninstall | --force | --show]");
  process.exit(1);
}
