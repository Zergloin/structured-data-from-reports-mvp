// Read-only audit of a running test site. No account or role changes.
const { chromium } = require("playwright");
const assert = require("node:assert/strict");
const demo = process.argv.includes("--demo"),
  baseline = process.argv.includes("--baseline");
assert.equal(process.env.SEED_PROFILE, demo ? "demo" : "test");
const base = demo ? "https://127.0.0.1:8443" : "https://localhost";
const sizes = [
  [1366, 768],
  [1440, 900],
  [1024, 768],
  [768, 1024],
  [390, 844],
  [360, 800],
];
(async () => {
  const b = await chromium.launch({
    ignoreDefaultArgs: ["--hide-scrollbars"],
    args: demo
      ? ["--host-resolver-rules=MAP 127.0.0.1:8443 127.0.0.1:443"]
      : [],
  });
  try {
    const p = await b.newPage({
      ignoreHTTPSErrors: true,
      locale: "ru-RU",
      timezoneId: "Europe/Moscow",
    });
    p.setDefaultTimeout(10000);
    const errors = [];
    p.on("pageerror", (e) => errors.push(e.message));
    const button = (name) => p.getByRole("button", { name, exact: true });
    const click = (name) => button(name).click();
    const visit = async (path, target) => {
      await p.goto(base + "/projects/PR-024/" + path);
      await p.locator(target).first().waitFor();
      await p.waitForTimeout(300);
    };
    const checks = async (name, width) => {
      const issues = await p.evaluate(() => {
        const problems = [];
        if (document.documentElement.scrollWidth > innerWidth)
          problems.push("page");
        const bounds = (selector) =>
          document.querySelector(selector)?.getBoundingClientRect();
        const frame = bounds(".workspace");
        const block = bounds("main > .metrics, main > section");
        if (
          block &&
          Math.abs(block.left - frame.left - (frame.right - block.right)) > 1
        )
          problems.push("asymmetric content margins");
        const launcher = bounds(".assistant-open");
        // On mobile the scrolling shell ends above the fixed assistant bar.
        if (
          block &&
          launcher &&
          launcher.left < block.right &&
          launcher.top < bounds(".shell").bottom - 1
        )
          problems.push("assistant overlaps content column");
        for (const el of document.querySelectorAll(
          ".table, button, .staff li, .job-filters,.MuiDialog-paper,.MuiDialogContent-root,.job-pages,.role-list, .tag, .actions, .row, h1, h2,.indicators dd",
        )) {
          if (
            el.clientWidth &&
            el.scrollWidth > el.clientWidth + 2 &&
            getComputedStyle(el).textOverflow !== "ellipsis"
          )
            problems.push([
              el.className.toString().slice(0, 25),
              el.textContent.slice(0, 24),
              el.scrollWidth - el.clientWidth,
            ]);
        }
        return problems;
      });
      if (issues.length) {
        console.log(
          name,
          width,
          "overflow",
          JSON.stringify(issues.slice(0, 4)),
        );
        errors.push(name + " " + width);
      }
    };
    const snapshot = () =>
      p.evaluate(() => {
        const coords = [
          ...document.querySelectorAll(
            "header,main h1,.actions.tabs button,.access-panel h2,.access-panel .row button,.staff-name, .staff-actions button,.staff .role-name",
          ),
        ].map((el) => {
          const r = el.getBoundingClientRect();
          return [r.x, r.y + scrollY, r.width, r.height];
        });
        return {
          coords,
          padding: getComputedStyle(document.body).paddingRight,
        };
      });
    await p.goto(base);
    await p.fill("[name=login]", demo ? "report_demo" : "admin");
    await p.fill("[name=password]", process.env.DEMO_PASSWORD);
    await click("Войти");
    await p.locator(".current-roles").waitFor();
    const pages = demo
      ? [
          ["overview", ".preview-values"],
          ["works", "tbody tr"],
          ["people", "tbody tr"],
          ["schema", ".editor, tbody tr"],
          ["documents", ".report-list tbody tr"],
          ["review", ".queue tbody tr"],
          ["records", ".records-table tbody tr"],
          ["exports", ".delivery-panel"],
        ]
      : [
          ["admin", ".admin-jobs tbody tr"],
          ["admin?tab=probes", ".probe"],
          ["admin?tab=audit", ".journal tbody tr"],
          ["admin?tab=roles", ".staff-name"],
        ];
    for (const [path, selector] of pages) {
      await visit(path, selector);
      for (const [width, height] of sizes) {
        await p.setViewportSize({ width, height });
        await p.waitForTimeout(85);
        await checks(path, width);
        if (path.endsWith("roles")) {
          const dialog = p.getByRole("dialog");
          for (const name of [
            "Создать учётную запись",
            "Изменить роли operator",
            "Сбросить пароль operator",
            "Заблокировать operator",
            ...(baseline ? [] : ["Удалить учётную запись operator"]),
          ]) {
            const btn = button(name);
            await btn.scrollIntoViewIfNeeded();
            const before = await snapshot();
            await btn.click();
            await dialog.waitFor();
            await p.waitForTimeout(260);
            const after = await snapshot();
            if (baseline)
              console.log(
                width,
                await p.evaluate(() => [
                  innerWidth,
                  document.documentElement.clientWidth,
                  document.body.clientWidth,
                  document.body.style.cssText,
                ]),
                "padding",
                before.padding,
                after.padding,
              );
            const delta = Math.max(
              ...before.coords
                .flat()
                .map((n, i) => Math.abs(n - after.coords.flat()[i])),
            );
            if (delta > 0.5) {
              console.log(
                width,
                name,
                "max shift",
                delta,
                "body padding",
                before.padding,
                after.padding,
              );
              errors.push(name + " shift");
            }
            await checks(name, width);
            await p.keyboard.press("Escape");
            await dialog.waitFor({ state: "hidden" });
            if (!baseline)
              assert.deepEqual((await snapshot()).coords, before.coords);
          }
        }
      }
      console.log("CHECK", path, sizes.length, "sizes");
    }
    console.log("issues", errors.length);
    if (!baseline) assert.deepEqual(errors, []);
  } finally {
    await b.close();
  }
})();
