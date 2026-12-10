/* Read-only showcase or a single retry in isolated QA. */
const { chromium } = require("playwright");
const assert = require("node:assert/strict");
const qa = process.env.SEED_PROFILE === "test";
assert(qa || process.env.SEED_PROFILE === "demo");
const base = qa ? "https://localhost" : "https://127.0.0.1:8443";
(async () => {
  const b = await chromium.launch({
    args: qa ? [] : ["--host-resolver-rules=MAP 127.0.0.1:8443 127.0.0.1:443"],
  });
  try {
    const errors = [];
    const desktop = { width: 1366, height: 768 };
    const p = await b.newPage({
      ignoreHTTPSErrors: true,
      locale: "ru-RU",
      viewport: desktop,
      timezoneId: "Europe/Moscow",
    });
    p.setDefaultTimeout(9500);
    p.on("pageerror", (e) => errors.push(e.message));
    const btn = (name) => p.getByRole("button", { name, exact: true }).first();
    const click = (name) => btn(name).click();
    const see = (t) => p.getByText(t, { exact: true }).first().waitFor();
    const login = async (name) => {
      if (await p.locator("main").count()) await click("Выйти");
      await p.fill("[name=login]", name);
      await p.fill("[name=password]", process.env.DEMO_PASSWORD);
      await p.click("[type=submit]");
      await see("Быстрые действия");
    };
    async function shoot(name) {
      for (const size of [
        desktop,
        { width: 1440, height: 900 },
        { width: 390, height: 844 },
      ]) {
        await p.setViewportSize(size);
        for (const dark of [false, true]) {
          await click(dark ? "Тёмная тема" : "Светлая тема");
          const theme = dark ? "dark" : "light";
          await p.locator('html[data-theme="' + theme + '"]').waitFor();
          await p.evaluate(() => scrollTo(0, 0));
          await p.waitForTimeout(240);
          const problems = await p.evaluate(() => {
            const issues = [];
            if (document.documentElement.scrollWidth > innerWidth)
              issues.push("page overflow");
            for (const el of document.querySelectorAll(
              ".table,.task-card td,.task-card .row,.task-card section,button,input",
            )) {
              if (el.clientWidth && el.scrollWidth > el.clientWidth + 2)
                issues.push(el.className + " " + el.textContent.slice(0, 55));
            }
            return issues;
          });
          assert.deepEqual(
            problems,
            [],
            name + " " + size.width + " " + JSON.stringify(problems),
          );
          await p.screenshot({
            path:
              "/screens/tasks/" +
              size.width +
              "x" +
              size.height +
              "/" +
              name +
              "-" +
              theme +
              ".png",
            animations: "disabled",
            fullPage: true,
          });
        }
      }
      await p.setViewportSize(desktop);
      await click("Светлая тема");
      console.log("PASS", name, "3 sizes, both themes");
    }
    await p.goto(base);
    const root = base + "/projects/PR-024/";
    const card = p.locator(".task-summary");
    const rows = p.locator(".admin-jobs tbody tr");
    if (qa) {
      const id = process.env.RETRY_JOB;
      assert.match(id, /^[a-f0-9-]{36}$/);
      await login("operator");
      await p.goto(root + "documents?task=" + id);
      await card.waitFor();
      assert.equal(await btn("Повторить задание").count(), 0);
      await login("admin");
      await p.goto(root + "admin?filter=failed&search=" + id);
      await rows.first().locator(".task-open").click();
      await btn("Повторить задание").waitFor();
      await shoot("failure");
      await click("Повторить задание");
      await click("Отмена");
      await click("Повторить задание");
      await click("Вернуть в очередь");
      await card
        .locator("h1 + .tag")
        .filter({ hasText: "Завершено" })
        .waitFor({ timeout: 60000 });
      assert.equal(await p.locator(".task-attempts tbody tr").count(), 2);
      assert.equal(await btn("Повторить задание").count(), 0);
      await shoot("recovered");
      await p.locator(".task-related button").first().click();
      await card.waitFor();
      assert(!p.url().includes("task=" + id));
      await click("← К заданиям");
      await p.locator(".admin-jobs .empty").waitFor();
      await click("Выйти");
      assert.deepEqual(errors, []);
      console.log(
        "PASS operator denied, admin cancel/retry, 2 attempts, related job, return to filter",
      );
      return;
    }
    await login("report_demo");
    await click("Документы");
    await click("Сводный отчёт по испытаниям и миграции.docx");
    await p.locator(".run-link button").first().click();
    await card.waitFor();
    await p.reload();
    await btn("Перейти к проверке").waitFor();
    assert.equal(await p.locator(".task-drafts .row").count(), 3);
    await p.locator(".task-progress summary").press("Enter");
    await shoot("extraction");
    await click("Перейти к проверке");
    await click("Открыть черновик");
    await click("К заданию");
    await card.waitFor();
    await click("← К черновику");
    await btn("К заданию").waitFor();
    await login("admin");
    await click("Управление");
    await rows.first().waitFor();
    const filter = async (value) => {
      await p
        .locator(".admin-jobs")
        .getByRole("combobox", { name: "Операция", exact: true })
        .selectOption(value);
      await rows.first().waitFor();
    };
    await filter("delivery");
    const url = p.url();
    await rows.first().locator(".task-open").press("Enter");
    await p.locator(".task-snapshot").waitFor();
    assert.equal(await btn("Открыть выгрузку").count(), 0);
    await shoot("delivery");
    const id = new URL(p.url()).searchParams.get("task");
    await click("События задания");
    await p.locator(".journal tbody tr").first().waitFor();
    assert.equal(new URL(p.url()).searchParams.get("job_id"), id);
    await click("К заданию");
    await card.waitFor();
    assert.equal(new URL(p.url()).searchParams.get("task"), id);
    await click("← К журналу аудита");
    await p.locator(".journal tbody tr").first().waitFor();
    await p.goto(url);
    await filter("extraction");
    const returnUrl = p.url();
    await rows.first().locator(".task-open").click();
    await card.waitFor();
    assert.equal(await p.locator(".task-source,.task-drafts").count(), 0);
    await p.locator(".task-codes summary").click();
    await shoot("admin");
    await click("← К заданиям");
    await rows.first().waitFor();
    assert.equal(p.url(), returnUrl);
    await p.route("**/api/jobs/*", (r) => r.abort(), { times: 1 });
    await rows.first().locator(".task-open").click();
    await click("Повторить загрузку");
    await card.waitFor();
    await click("Выйти");
    assert.deepEqual(errors, []);
    console.log(
      "PASS extraction, draft, queue, delivery, redaction, audit, keyboard, filters, retry",
    );
  } finally {
    await b.close();
  }
})().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
