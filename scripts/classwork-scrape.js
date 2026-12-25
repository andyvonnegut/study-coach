/**
 * Browser snippet: reads the Classwork tab of every enrolled Google Classroom course.
 *
 * Paste it into the console of any signed-in Classroom page (or have a browser
 * agent run it). It walks the courses in the side menu without reloading the
 * page, opens each Classwork item to read its details, and keeps everything in
 * window.__classwork. When __classwork.phase is "done", __classwork.send()
 * posts the result to `npm run classwork -- receive`, which saves it to a file
 * for `npm run classwork -- load`.
 *
 * It only reads: the clicks are navigation and expanding rows.
 */
(() => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const until = async (test, ms) => {
    for (const end = Date.now() + ms; Date.now() < end; await sleep(150)) {
      const hit = test();
      if (hit) return hit;
    }
    return test() || null;
  };
  // Classroom keeps the pages visited earlier in the document, hidden: only rows on screen count.
  const rows = () => [...document.querySelectorAll("main li[data-stream-item-id][data-stream-item-type]")].filter((li) => li.getClientRects().length > 0);
  const path = (a) => new URL(a.href, location.href).pathname;
  const courseOf = (a) => path(a).match(/^(?:\/u\/\d+)?\/c\/([^/]+)$/)?.[1] ?? null;
  /** Visible leaf texts, skipping icons and tooltips. */
  const leaves = (el) =>
    el ? [...el.querySelectorAll("*")].filter((e) => !e.children.length && !e.closest('[aria-hidden="true"]') && e.textContent.trim()).map((e) => e.textContent.trim()) : [];

  const ATTACHED = '[jsname="UYewLd"], [jsname="QkPyvd"], [jsname="PWjRFc"], [aria-hidden="true"]';
  /** The written part of an opened item: its text without the date line, attachments and buttons. */
  function writtenText(root, dateLine) {
    let out = "";
    let lastBlock = null;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      if (n.nodeType === 1) {
        if (n.tagName === "BR" && !n.closest(ATTACHED)) out += "\n";
        continue;
      }
      const el = n.parentElement;
      if (!n.textContent.trim() || el.closest(ATTACHED) || dateLine?.contains(el)) continue;
      let block = el;
      while (block !== root && getComputedStyle(block).display.startsWith("inline")) block = block.parentElement;
      if (lastBlock && block !== lastBlock) out += "\n";
      out += n.textContent;
      lastBlock = block;
    }
    return out.replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  }

  const S = (window.__classwork = { phase: "starting", course: "", done: 0, total: 0, courses: [], errors: [], scraped_at: new Date().toISOString(), send });

  function send(url = "http://127.0.0.1:4317/classwork") {
    const form = document.createElement("form");
    form.method = "POST";
    form.action = url;
    const field = document.createElement("input");
    field.type = "hidden";
    field.name = "data";
    field.value = JSON.stringify({ scraped_at: S.scraped_at, courses: S.courses });
    form.append(field);
    document.body.append(form);
    form.submit();
  }

  async function readItem(li, pos, topics) {
    const button = li.querySelector('[jsname="rQC7Ie"]');
    const item = {
      id: li.dataset.streamItemId,
      pos,
      topic: topics.get(li.closest("[data-topic-id]")?.dataset.topicId) ?? null,
      title: button?.getAttribute("aria-label") ?? "",
      head: leaves(li.querySelector('[jsname="tdoU3e"]')),
      posted: null,
      status: [],
      description: "",
      links: [],
      text: [],
    };
    if (button && button.getAttribute("aria-expanded") !== "true") button.click();
    // Details arrive in stages (the status last): wait until they have stopped changing.
    let size = -1;
    const detail = await until(() => {
      const d = li.querySelector('[jsname="xILaRb"]');
      if (!d || !d.textContent.trim() || /Loading submission details/.test(d.textContent)) return null;
      const settled = d.textContent.length === size;
      size = d.textContent.length;
      return settled ? d : null;
    }, 9000);
    if (!detail) return { ...item, error: "details did not open" };
    const posted = [...detail.querySelectorAll("span")].find((s) => !s.children.length && /^(Posted|Edited|Last edited)/.test(s.textContent.trim()));
    const row = posted?.parentElement?.parentElement ?? null; // the line with the posted date and the status (materials have none)
    item.posted = posted?.textContent.trim() ?? null;
    item.status = leaves(row).filter((t) => t !== item.posted);
    item.description = writtenText(detail, row);
    item.links = [...detail.querySelectorAll("a[href]")].map((a) => ({
      label: a.getAttribute("aria-label") || a.textContent.trim().slice(0, 200),
      url: a.href,
      mine: Boolean(a.closest('[jsname="UYewLd"]')?.textContent.trim().startsWith("Your work")),
    }));
    item.text = detail.innerText.split("\n").map((s) => s.trim()).filter(Boolean).slice(0, 80);
    return item;
  }

  async function readCourse(course) {
    S.course = course.name;
    S.done = S.total = 0;
    const link = [...document.querySelectorAll("a[href]")].find((a) => courseOf(a) === course.id);
    if (!link) return void (course.note = "not in the side menu");
    link.click();
    await until(() => new RegExp(`/c/${course.id}(/|$)`).test(location.pathname), 8000);
    const tab = await until(() => [...document.querySelectorAll("a[href]")].find((a) => a.getClientRects().length > 0 && path(a).includes(`/w/${course.id}/t/all`)), 8000);
    if (!tab) return void (course.note = "no Classwork tab");
    tab.click();
    await until(() => location.pathname.includes(`/w/${course.id}/`), 8000);
    await sleep(2000);
    await until(() => rows().length > 0, 6000);
    // The list loads in pages: keep going to the bottom until it stops growing.
    for (let last = -1, still = 0; still < 3; ) {
      rows().at(-1)?.scrollIntoView({ block: "end" });
      window.scrollTo(0, document.documentElement.scrollHeight);
      await sleep(900);
      const n = rows().length;
      if (n === last) still++;
      else [still, last] = [0, n];
    }
    const topics = new Map();
    for (const el of document.querySelectorAll("main [data-topic-id]")) {
      const name = el.querySelector('h2, h3, [role="heading"]')?.textContent.trim();
      if (name && !topics.has(el.dataset.topicId)) topics.set(el.dataset.topicId, name);
    }
    const list = rows();
    S.total = list.length;
    for (const [pos, li] of list.entries()) {
      try {
        course.items.push(await readItem(li, pos, topics));
      } catch (e) {
        course.items.push({ id: li.dataset.streamItemId, pos, error: String(e) });
      }
      S.done = pos + 1;
    }
  }

  (async () => {
    const seen = new Set();
    for (const a of document.querySelectorAll("a[href]")) {
      const id = courseOf(a);
      if (!id || seen.has(id)) continue;
      seen.add(id);
      // the side menu puts the class's initial on a line of its own before the name
      const name = (a.innerText || a.textContent).split("\n").map((s) => s.trim()).find((s) => s.length > 1) ?? "";
      S.courses.push({ id, name, items: [] });
    }
    S.phase = "reading";
    for (const course of S.courses) {
      try {
        await readCourse(course);
      } catch (e) {
        course.note = String(e);
        S.errors.push(`${course.name}: ${e}`);
      }
    }
    S.phase = "done";
  })();
  return "started";
})();
