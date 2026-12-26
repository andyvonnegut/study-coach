import { spawn } from "node:child_process";
import { mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright-core";
import { z } from "zod";
import { aspenRun } from "../../lib/aspen/snapshot";
import { schedule } from "../browser/schedule";
import { PortalError, readAspen, SignedOut } from "./read";

const profile = join(homedir(), "Library", "Application Support", "StudyCoach", "aspen-chrome");
const job = schedule("aspen", "collectors/aspen/run.ts");
const args = process.argv.slice(2);

function config() {
  const url = process.env.ASPEN_APP_URL ?? "";
  const token = process.env.ASPEN_INGEST_TOKEN;
  if (!url.startsWith("https://") || !token || token.length < 24) throw new Error("Set ASPEN_APP_URL and ASPEN_INGEST_TOKEN in .env.local.");
  return { url: new URL("/api/ingest/aspen", url), token };
}

async function api(body?: z.infer<typeof aspenRun>) {
  const { url, token } = config();
  const res = await fetch(url, {
    method: body ? "POST" : "GET", redirect: "error",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: body && JSON.stringify(body), signal: AbortSignal.timeout(30000),
  });
  if (!res.ok) throw new Error(`Study Coach returned HTTP ${res.status}.`);
  return res.json();
}

async function run() {
  const mode = args.find((a) => !a.startsWith("--")) ?? "run";
  if (mode === "uninstall") return job.uninstall();
  const portal = process.env.ASPEN_PORTAL_URL;
  if (!portal?.startsWith("https://")) throw new Error("Set ASPEN_PORTAL_URL to the student portal in .env.local.");
  mkdirSync(profile, { recursive: true, mode: 0o700 });
  if (mode === "login") {
    spawn("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
      [`--user-data-dir=${profile}`, "--no-first-run", "--no-default-browser-check", process.env.ASPEN_LOGIN_URL || portal],
      { detached: true, stdio: "ignore" }).unref();
    console.log("Sign in to Aspen in the separate Chrome window, verify Academics opens, then close the window.");
    return;
  }
  if (mode === "install") { config(); return job.install(); }
  if (mode !== "run") throw new Error("Use login, install, uninstall, --force, --dry-run or --show.");
  const dry = args.includes("--dry-run");
  if (!dry && !args.includes("--force")) {
    const status = await api();
    if (status.last_ok_at && Date.now() - Date.parse(status.last_ok_at) < 3 * 3600_000) return;
  }
  const aliases = z.record(z.string(), z.string().trim().min(1)).safeParse(JSON.parse(process.env.ASPEN_CLASS_MAP || "{}"));
  if (!aliases.success) throw new Error("Invalid ASPEN_CLASS_MAP.");
  const taken_at = new Date().toISOString();
  const context = await chromium.launchPersistentContext(profile, {
    channel: "chrome", headless: !args.includes("--show"), viewport: { width: 1440, height: 1000 },
    ignoreDefaultArgs: ["--use-mock-keychain", "--password-store=basic", "--enable-automation"],
  });
  try {
    const page = context.pages()[0] ?? await context.newPage();
    const items = await readAspen(page, portal, aliases.data, process.env.ASPEN_STUDENT);
    const parsed = aspenRun.safeParse({ taken_at, items });
    if (!parsed.success) throw new Error("Incomplete snapshot.");
    if (!dry) await api(parsed.data);
    console.log(`${dry ? "Read" : "Sent"} ${items.length} assignments, ${items.filter((g) => g.score).length} with scores or codes.`);
  } catch (e) {
    const signedOut = e instanceof SignedOut;
    if (!dry) await api({ taken_at, failure: signedOut ? "signed_out" : "incomplete" }).catch(() => undefined);
    if (e instanceof PortalError) throw new Error(e.message);
    throw new Error(signedOut ? "Run npm run aspen -- login to sign in again." : "Aspen sync failed. Check the connection and try --dry-run --show.");
  } finally {
    await context.close();
  }
}

run().catch((e) => {
  // Do not put any portal HTML, coursework, or session URLs in scheduled job logs.
  console.error(e instanceof Error && e.constructor === Error ? e.message.split("\n")[0] : "Check Aspen configuration and close the sign-in window.");
  process.exitCode = 1;
});
