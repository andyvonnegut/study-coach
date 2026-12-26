import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { homedir, userInfo } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

export function schedule(name: "classroom" | "aspen", entry: string) {
  const LABEL = `com.studycoach.${name}`;
  const PLIST = join(homedir(), "Library", "LaunchAgents", `${LABEL}.plist`);
  const LOG = join(homedir(), "Library", "Logs", "StudyCoach", `${name}.log`);

  function install() {
    const hours = Array.from({ length: 15 }, (_, i) => i + 7); // 7 AM to 9 PM
    const plist = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>${LABEL}</string>
  <key>WorkingDirectory</key><string>${REPO}</string>
  <key>ProgramArguments</key><array>
    <string>${process.execPath}</string>
    <string>${join(REPO, "node_modules", "tsx", "dist", "cli.mjs")}</string>
    <string>--env-file=.env.local</string>
    <string>${entry}</string>
  </array>
  <key>StartCalendarInterval</key><array>
${hours.map((h) => `    <dict><key>Hour</key><integer>${h}</integer><key>Minute</key><integer>5</integer></dict>`).join("\n")}
  </array>
  <key>StandardOutPath</key><string>${LOG}</string>
  <key>StandardErrorPath</key><string>${LOG}</string>
</dict></plist>
`;
    mkdirSync(dirname(PLIST), { recursive: true });
    mkdirSync(dirname(LOG), { recursive: true });
    writeFileSync(PLIST, plist);
    const domain = `gui/${userInfo().uid}`;
    try {
      execFileSync("launchctl", ["bootout", `${domain}/${LABEL}`], { stdio: "ignore" });
    } catch {
      // not loaded yet
    }
    execFileSync("launchctl", ["bootstrap", domain, PLIST]);
    console.log(`Installed. ${name} is read at five past every hour from 7 AM to 9 PM while this Mac is awake (and once on waking, if an hour was missed).\nLog: ${LOG}`);
  }

  function uninstall() {
    try {
      execFileSync("launchctl", ["bootout", `gui/${userInfo().uid}/${LABEL}`], { stdio: "ignore" });
    } catch {
      // was not loaded
    }
    if (existsSync(PLIST)) rmSync(PLIST);
    console.log("Removed the hourly job. The Chrome profile and its sign-in are left in place.");
  }

  return { install, uninstall };
}
