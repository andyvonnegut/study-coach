import type { Frame, Page } from "playwright-core";
import type { AspenItem } from "../../lib/aspen/snapshot";

export class SignedOut extends Error {}
export class PortalError extends Error {}

export function portalDate(raw: string) {
  if (/^[-–—]*$/.test(raw)) return null;
  const m = raw.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})$/);
  const iso = m ? `${m[3].padStart(4, "20")}-${m[1].padStart(2, "0")}-${m[2].padStart(2, "0")}` : raw;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso) || new Date(iso).toISOString().slice(0, 10) !== iso) {
    throw new PortalError("Unrecognized assignment date.");
  }
  return iso;
}

async function settle(page: Page) {
  await page.waitForLoadState("networkidle", { timeout: 10000 });
  if (page.frames().some((f) => /\/logon\.do|\/(?:aspen-)?login\b/i.test(f.url())) ||
      await page.locator('input[type="password"]').first().isVisible()) throw new SignedOut();
}

/** Keep the first read in the login window. Some portals end the session on browser exit. */
export async function signIn(page: Page, loginUrl: string, portal: string) {
  await page.goto(loginUrl, { waitUntil: "domcontentloaded" });
  await page.getByRole("link", { name: "Academics", exact: true }).waitFor({ timeout: 15 * 60_000 });
  if (new URL(page.url()).origin !== new URL(portal).origin) throw new SignedOut();
}

// Some Aspen controls submit a form after the click returns. Only then does
// the old document go away. Inline filters can update without navigating.
async function changeView(frame: Frame, action: () => Promise<unknown>) {
  const navigated = frame.page().waitForEvent("framenavigated", {
    predicate: (changed) => changed === frame, timeout: 2000,
  }).catch(() => null);
  await action();
  await navigated;
  await settle(frame.page());
}

async function tab(page: Page, title: string) {
  for (const frame of page.frames()) {
    const link = frame.locator("a,button,[role=tab]").filter({ hasText: new RegExp(`^\\s*${title}\\s*$`, "i") }).filter({ visible: true }).first();
    if (await link.count()) {
      await changeView(frame, () => link.click());
      return;
    }
  }
  if (await page.getByText(/sign in|log in|log on|session (?:has )?expired|login id|login to aspen/i).count()) throw new SignedOut();
  throw new PortalError(`Missing Aspen ${title} tab.`);
}

async function grid(page: Page, column: RegExp) {
  for (const frame of page.frames()) {
    const header = frame.locator("th,td").filter({ hasText: column }).filter({ visible: true }).first();
    if (!await header.count()) continue;
    const table = header.locator("xpath=ancestor::table[1]");
    const row = header.locator("xpath=ancestor::tr[1]");
    const labels = (await row.locator(":scope > th, :scope > td").allTextContents())
      .map((v) => v.toLowerCase().replace(/[^a-z]/g, ""));
    return { frame, labels, rows: table.locator(":scope > tbody > tr, :scope > tr").filter({ visible: true }) };
  }
  throw new PortalError("Missing portal grid.");
}

// Family accounts can default to a different child on every visit. Require
// exactly one matching visible option and verify it after the portal reloads.
async function selectStudent(page: Page, student?: string, verify = false): Promise<void> {
  for (const frame of page.frames()) {
    const picker = frame.getByRole("combobox", { name: /^student$/i })
      .or(frame.locator('select[id*="selectedStudent" i], select[name*="selectedStudent" i]')).filter({ visible: true });
    if (!await picker.count()) continue;
    if (!student || await picker.count() !== 1) throw new PortalError("Set ASPEN_STUDENT to the exact Student menu label.");
    const choices = (await picker.locator("option").allTextContents()).map((v) => v.trim());
    const index = choices.indexOf(student);
    if (index < 0 || index !== choices.lastIndexOf(student)) throw new PortalError("Could not uniquely identify the configured student.");
    if (await picker.evaluate((el: HTMLSelectElement) => el.selectedIndex) !== index) {
      if (verify) throw new PortalError("The selected student changed.");
      await changeView(frame, () => picker.selectOption({ index }));
      return selectStudent(page, student, true);
    }
    return;
  }
  if (student || await page.getByRole("link", { name: "Family", exact: true }).count()) {
    throw new PortalError("Cannot verify the student in the family portal.");
  }
}

async function showAll(page: Page, pattern: RegExp) {
  for (const frame of page.frames()) {
    const lists = frame.locator("select:visible");
    for (const list of await lists.all()) {
      const label = await list.evaluate((el: HTMLSelectElement) =>
        [el.name, el.id, el.title, el.getAttribute("aria-label"), el.labels?.[0]?.textContent, el.parentElement?.previousElementSibling?.textContent].join(" "));
      if (!pattern.test(label)) continue;
      const option = list.locator("option").filter({ hasText: /^\s*All(?: Categories| Terms| Grade Terms)?\s*$/i }).first();
      if (!await option.count()) throw new PortalError("All terms or categories unavailable.");
      if (!await option.evaluate((el: HTMLOptionElement) => el.selected)) {
        const index = await option.evaluate((el: HTMLOptionElement) => el.index);
        await changeView(frame, () => list.selectOption({ index }));
      }
      return;
    }
  }
}

async function nextPage(frame: Frame) {
  const next = frame.locator('a[title^="Next" i], button[title^="Next" i], a:has(img[alt^="Next" i]), a:has(img[title^="Next" i]), [aria-label="Next page" i]')
    .or(frame.getByRole("link", { name: /^next( page)?$/i })).filter({ visible: true }).first();
  if (!await next.count() || !await next.isEnabled() || await next.getAttribute("aria-disabled") === "true") return false;
  await changeView(frame, () => next.click());
  return true;
}

async function assignments(page: Page, course: string) {
  const items: AspenItem[] = [];
  const seen = new Set<string>();
  for (;;) {
    await showAll(page, /category/i);
    await showAll(page, /term/i);
    const { rows, labels, frame } = await grid(page, /^\s*Score\s*$/i);
    const name = labels.findIndex((s) => /^(assignment(name)?|name)$/.test(s));
    const due = labels.findIndex((s) => /^(datedue|duedate|due)$/.test(s));
    const assigned = labels.findIndex((s) => /^(dateasgn|dateassigned|assigneddate|assigned)$/.test(s));
    const score = labels.indexOf("score");
    if (Math.min(name, due, score) < 0) throw new PortalError("Unknown assignment columns.");
    const batch: AspenItem[] = [];
    let empty = false;
    for (const row of await rows.all()) {
      if (await row.locator(":scope > th").count()) continue;
      const cells = row.locator(":scope > td");
      const values = (await cells.allInnerTexts()).map((s) => s.trim().replace(/\s+/g, " "));
      if (!values.length || values[score]?.toLowerCase() === "score") continue;
      if (values.length === 1 && /no (?:matching )?(records|assignments|results)/i.test(values[0])) { empty = true; continue; }
      if (!values[name] || values[score] === undefined) throw new PortalError("Partial assignment row.");
      const codes = await cells.nth(score).locator("[title],img[alt]").evaluateAll((els) =>
        els.map((el) => el.getAttribute("title") || el.getAttribute("alt") || ""));
      const extra = codes.filter((s) => /missing|exempt|excluded|calculate as|^\d+(\.\d+)?%$/i.test(s));
      const mark = values[score].replace(/^[-—–]+$/, "")
        .replace(/^(\d+(?:\.\d+)?%)\s+(\d+(?:\.\d+)?\s*\/\s*\d+(?:\.\d+)?)\s*\(([^)]+)\)$/, (_, pct, fraction, code) => {
          const earned = fraction.split("/")[0];
          const points = fraction.replace(/\.0+\b/g, "").replace(/\s/g, "");
          return Number(code) === Number(earned) ? `${points} · ${pct}` : `${points} · ${pct} (${code})`;
        });
      const display = [mark, ...new Set(extra.filter((s) => !mark.includes(s)))].filter(Boolean).join(" · ");
      batch.push({ course, title: values[name], due: portalDate(values[due]), assigned: portalDate(values[assigned] ?? ""), score: display || null });
    }
    const key = JSON.stringify(batch);
    if ((!batch.length && !empty) || seen.has(key) || seen.size >= 100) throw new PortalError("Incomplete assignment list.");
    seen.add(key);
    items.push(...batch);
    if (!await nextPage(frame)) return items;
  }
}

// Use the student portal's read-only Academics → Assignments view. Reopen the
// course list for each course because a selected row belongs to the old document.
export async function readAspen(page: Page, url: string, aliases: Record<string, string> = {}, student?: string) {
  page.setDefaultTimeout(15000);
  await page.goto(url, { waitUntil: "domcontentloaded" });
  await settle(page);
  if (new URL(page.url()).origin !== new URL(url).origin) throw new SignedOut();
  const items: AspenItem[] = [];
  const seen = new Set<string>();
  for (;;) {
    // Academics can return to the last assignment list instead of the course picker.
    const classes = page.getByRole("link", { name: "Classes", exact: true });
    const fromList = seen.size > 0 && await classes.isVisible();
    await tab(page, fromList ? "Classes" : "Academics");
    if (!fromList && await classes.isVisible() && !await page.getByRole("combobox", { name: /^student$/i }).count()) {
      await tab(page, "Classes");
    }
    await selectStudent(page, student);
    await showAll(page, /term/i);
    let selected: string | undefined;
    for (let index = 0; index < 100; index++) {
      await selectStudent(page, student, true);
      const { rows, labels, frame } = await grid(page, /^\s*(course|class|description|course description)\s*$/i);
      let column = labels.findIndex((s) => /^(description|coursedescription|coursename)$/.test(s));
      if (column < 0) column = labels.findIndex((s) => /^(course|class)$/.test(s));
      if (column < 0) throw new PortalError("Unknown course columns.");
      for (const row of await rows.all()) {
        const box = row.locator('input[type="checkbox"]:visible').first();
        if (!await box.count() || await row.locator("th").count()) continue;
        const name = (await row.locator(":scope > td").nth(column).innerText()).trim();
        if (!name || /^(course|description|course description)$/i.test(name)) continue;
        const id = await box.getAttribute("value");
        const key = JSON.stringify([name, id]);
        if (seen.has(key)) continue;
        seen.add(key);
        selected = aliases[name] ?? name;
        await rows.locator('td input[type="checkbox"]:checked').evaluateAll((els) =>
          els.forEach((el) => (el as HTMLInputElement).click()));
        await box.check();
        break;
      }
      if (selected || !await nextPage(frame)) break;
      if (index === 99) throw new PortalError("Course paging did not finish.");
    }
    if (!selected) {
      if (!items.length) throw new PortalError("No assignments found.");
      return items;
    }
    if (seen.size > 100) throw new PortalError("Course list did not stabilize.");
    await tab(page, "Assignments");
    items.push(...await assignments(page, selected));
  }
}
