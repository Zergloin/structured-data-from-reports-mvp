const { chromium } = require("playwright"),
  assert = require("node:assert/strict");
assert.equal(process.env.SEED_PROFILE, "test");
const baseline = process.argv.includes("--before");
const folder = "/screens/management/" + (baseline ? "before" : "fixed");
(async () => {
  const b = await chromium.launch({ ignoreDefaultArgs: ["--hide-scrollbars"] });
  try {
    const p = await b.newPage({
      locale: "ru-RU",
      ignoreHTTPSErrors: true,
      timezoneId: "Europe/Moscow",
    });
    const failures = [];
    p.on("pageerror", (e) => failures.push(e.message));
    p.setDefaultTimeout(10500);
    if (process.argv.includes("--preview"))
      await p.route("**/app.css", (r) =>
        r.fulfill({ path: "/preview/app.css", contentType: "text/css" }),
      );
    const base = "https://localhost/projects/PR-024/admin";
    await p.goto(base);
    await p.fill("[name=login]", "admin");
    await p.fill("[name=password]", process.env.DEMO_PASSWORD);
    await p.click("[type=submit]");
    await p.locator(".assistant-open").waitFor();
    const widths = [
      1180, 1200, 1280, 1366, 1440, 1024, 1100, 1152, 1000, 912, 820, 768, 761,
      760, 600, 390, 360, 320, 1536, 1920,
    ];
    for (const [tab, selector] of Object.entries({
      jobs: ".admin-jobs tbody tr",
      roles: ".staff-name",
      probes: ".probe",
      audit: ".journal tbody tr",
    })) {
      await p.goto(base + "?tab=" + tab);
      await p.locator(selector).first().waitFor();
      for (const width of widths) {
        await p.setViewportSize({
          width,
          height: width === 1440 ? 900 : width < 761 ? 844 : 768,
        });
        await p.waitForTimeout(70);
        const stats = await p.evaluate(() => {
          const broken = new Set(),
            over = new Set();
          const cells = [
            ...document.querySelectorAll(
              "main td,main .role-name,main .staff-actions button,main .admin-tabs button,main h2,main .job-filters label,main .probe",
            ),
          ];
          for (const el of cells) {
            const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
            const range = new Range();
            while (walker.nextNode()) {
              const t = walker.currentNode;
              if (t.parentElement.closest("option,pre,code")) continue;
              for (const m of t.data.matchAll(/[А-Яа-яЁё]{4,}/g)) {
                range.setStart(t, m.index);
                range.setEnd(t, m.index + m[0].length);
                const lines = new Set(
                  Array.from(range.getClientRects(), (r) => Math.round(r.top)),
                );
                if (lines.size > 1) broken.add(m[0] + "(" + lines.size + ")");
              }
            }
          }
          for (const e of document.querySelectorAll(
            ".shell,main,.table,main section, main td,main button,main .job-filters,main .staff li,main .role-list,main .tag,main .row,main .actions",
          )) {
            if (
              e.clientWidth &&
              e.scrollWidth > e.clientWidth + 2 &&
              getComputedStyle(e).textOverflow !== "ellipsis"
            )
              over.add(
                (e.className || e.tagName) +
                  "+" +
                  (e.scrollWidth - e.clientWidth),
              );
          }
          const tr = document.querySelector("main tbody tr");
          return {
            width: document.querySelector("main section").clientWidth,
            row: tr?.clientHeight,
            broken: [...broken],
            over: [...over],
          };
        });
        if (stats.broken.length || stats.over.length) {
          console.log(tab, width, JSON.stringify(stats).slice(0, 320));
          failures.push(tab + " " + width);
        }
        if ([1180, 1280, 1366, 390].includes(width)) {
          await p.screenshot({
            path: folder + "/" + tab + "-" + width + ".png",
            animations: "disabled",
          });
        }
      }
      if (tab === "jobs" && !baseline) {
        const first = p.locator(".admin-jobs tbody tr").first();
        await p.emulateMedia({ colorScheme: "dark" });
        await first.locator("summary").first().click();
        for (const width of [1366, 1280, 1024, 768, 390, 320]) {
          await p.setViewportSize({ width, height: width < 761 ? 844 : 768 });
          await first.evaluate((el) => {
            el.scrollIntoView({ block: "start" });
          });
          await p.waitForTimeout(120);
          const shape = await first.evaluate((tr) => {
            const cells = Array.from(tr.querySelectorAll("td"));
            return {
              height: tr.clientHeight,
              overflow: cells.filter(
                (td) => td.scrollWidth > td.clientWidth + 2,
              ).length,
              opened: tr.querySelector("details").open,
            };
          });
          console.log("history", width, shape);
          assert(shape.opened && !shape.overflow && shape.height < 600);
          if ([1280, 390].includes(width))
            await p.screenshot({
              path: folder + "/history-" + width + ".png",
              animations: "disabled",
            });
        }
        await first.locator(".task-open").click();
        await p.locator(".task-card").waitFor();
        await p.getByRole("button", { name: "← К заданиям" }).click();
        await p.locator(".admin-jobs tbody tr").first().waitFor();
        await p.emulateMedia({ colorScheme: "light" });
        console.log("PASS job card and return");
      }
      console.log(tab, "checked", widths.length);
    }
    console.log("Total issues", failures.length);
    if (!baseline) assert.deepEqual(failures, []);
  } finally {
    await b.close();
  }
})().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
