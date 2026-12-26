import { existsSync } from "node:fs";
import { chromium } from "playwright-core";
import { expect, it } from "vitest";
import { readAspen, signIn, SignedOut } from "@/collectors/aspen/read";

// Exercise the real browser reader offline on the collector Mac.
it.skipIf(!existsSync("/Applications/Google Chrome.app"))("reads every course and page, including score codes and blank marks", async () => {
  const browser = await chromium.launch({ channel: "chrome" });
  try {
    const page = await browser.newPage();
    const home = "https://aspen.example/";
    const menu = '<a href="/">Academics</a>';
    const courses = `${menu}<label>Student<select id="selectedStudentOid"><option>Other</option><option>Student A</option></select></label><a id="list" href="/math">Assignments</a>
      <table><tr><th></th><th>Description</th></tr>
        <tr><td><input type="checkbox" value="1" onclick="document.getElementById('list').href='/math'"></td><td>Algebra</td></tr>
        <tr><td><input type="checkbox" value="3" onclick="document.getElementById('list').href='/empty'"></td><td>Advisory</td></tr>
        <tr><td><input type="checkbox" value="2" onclick="document.getElementById('list').href='/art'"></td><td>Art</td></tr>
      </table>`;
    const assignments = (title: string, score: string) => `${menu}<a href="/">Classes</a>
      <label>Grade Term<select name="term" onchange="document.getElementById('name').textContent='${title}'">
        <option>Q1</option><option>All</option></select></label>
      <table><tr><th>Assignment Name</th><th>DateAsgn</th><td>DateDue</td><th>Score</th></tr>
      <tr><td id="name">Wrong term</td><td>1/2/25</td><td>01/08/2025</td><td>${score}</td></tr></table>`;
    const pages: Record<string, string> = {
      "/": courses, "/math": assignments("Quiz", "0% 0.0 / 5.0 (0)") + '<a href="/more" title="Next page">Next</a>',
      "/more": assignments("Test", '<img alt="Exempt">'), "/art": assignments("Sketch", ""),
      "/empty": `${menu}<table><tr><th>AssignmentName</th><th>DateDue</th><th>Score</th></tr>
        <tr><td colspan="3">No matching records</td></tr></table>`,
      "/expired": "<p>Your session has expired. Sign in to continue.</p>",
      "/welcome": `<a href="/" onclick="sessionStorage.setItem('signedIn','yes')">Continue</a>`,
      "/login": '<input type="password">',
    };
    await page.route("**/*", (route) => route.fulfill({ contentType: "text/html", body: pages[new URL(route.request().url()).pathname] ?? "" }));
    await expect(readAspen(page, home)).rejects.toThrow("ASPEN_STUDENT");
    await expect(readAspen(page, home, {}, "Unknown")).rejects.toThrow("uniquely identify");
    const signInReady = signIn(page, home + "welcome", home);
    await page.getByRole("link", { name: "Continue" }).click();
    await signInReady;
    const items = await readAspen(page, home, { Algebra: "Math" }, "Student A");
    expect(items.map((i) => [i.course, i.title, i.score])).toEqual([
      ["Math", "Quiz", "0/5 · 0%"], ["Math", "Test", "Exempt"], ["Art", "Sketch", null],
    ]);
    expect(await page.evaluate(() => sessionStorage.getItem("signedIn"))).toBe("yes");
    await expect(readAspen(page, home + "expired")).rejects.toThrow(SignedOut);
    await expect(readAspen(page, home + "login")).rejects.toThrow(SignedOut);
    pages["/math"] = "Unexpected portal change";
    await expect(readAspen(page, home, {}, "Student A")).rejects.toThrow("Missing portal grid");
  } finally {
    await browser.close();
  }
}, 45000);
