/* Read-only checks on the isolated showcase prepared with tests.flow. */
const { chromium } = require("playwright");
const assert = require("node:assert/strict");
const base = "https://127.0.0.1:8443";
assert.equal(process.env.SEED_PROFILE, "demo");
(async () => {
  const b = await chromium.launch({
    args: ["--host-resolver-rules=MAP 127.0.0.1:8443 127.0.0.1:443"],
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
              ".table,.journal td,.trail li,.trail-log li,button,input",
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
              "/screens/trail/" +
              size.width +
              "x" +
              size.height +
              "/" +
              name +
              "-" +
              theme +
              ".png",
            animations: "disabled",
            fullPage: size.width === 390 || ["events", "report"].includes(name),
          });
        }
      }
      await p.setViewportSize(desktop);
      await click("Светлая тема");
      console.log("PASS", name, "3 sizes, both themes");
    }
    await p.goto(base);
    await login("report_demo");
    await click("Документы");
    await click("Сводный отчёт по испытаниям и миграции.docx");
    await see("Принятая версия № 3");
    await p.locator(".trail-export").first().waitFor();
    const steps = await p.locator(".trail").innerText();
    for (const text of [
      "Проверено 2 из 3",
      "Принято · 1",
      "Отклонено · 1",
      "Доставлено",
    ])
      assert(steps.includes(text), steps);
    await shoot("report");
    await p.locator(".trail-log summary").press("Enter");
    const history = await p.locator(".trail-log").innerText();
    for (const t of [
      "Принятие записи № 3",
      "Доставка не подтверждена",
      "Запрос сверки",
      "Доставлено",
    ])
      assert(history.includes(t), t);
    assert(history.includes("Завершённые задачи"));
    await shoot("events");
    const link = await p.locator(".trail-export button").first().innerText();
    await p.locator(".trail-export button").first().click();
    await p.waitForURL(/exports\//);
    assert(p.url().toUpperCase().includes(link.split(" ")[1]));
    await p.goBack();
    await p.locator(".versions button").filter({ hasText: "№ 1" }).click();
    await see("Без запуска");
    assert.equal(await p.locator(".trail-export").count(), 0);
    await login("admin");
    await click("Управление");
    await click("Аудит");
    const rows = p.locator(".journal tbody tr");
    await rows.first().waitFor();
    const first = await rows.first().innerText();
    await click("Далее");
    await rows.first().waitFor();
    assert.notEqual(await rows.first().innerText(), first);
    await click("Назад");
    await rows.first().waitFor();
    await shoot("audit");
    const change = async (k, v) => {
      await p.getByRole("combobox", { name: k, exact: true }).selectOption(v);
      await rows.first().waitFor();
    };
    await change("Операция", "record.confirm");
    const user = await rows.first().locator("td").nth(1).innerText();
    await change("Сотрудник", user);
    const date = await rows
      .first()
      .locator("time")
      .evaluate((el) => new Date(el.dateTime).toLocaleDateString("sv-SE"));
    for (const label of ["С даты", "По дату включительно"]) {
      await p.getByLabel(label, { exact: true }).fill(date);
      await rows.first().waitFor();
    }
    await p.reload();
    await rows.first().waitFor();
    for (const line of await rows.allInnerTexts())
      assert(line.includes(user) && line.includes("Принятие записи"));
    assert.equal(await p.getByLabel("С даты").inputValue(), date);
    await shoot("filter");
    await p.getByLabel("С даты").fill("2099-01-02");
    await p.locator(".journal [role=alert]").waitFor();
    await p.getByLabel("По дату включительно").fill("2099-01-03");
    await p.locator(".journal .empty").waitFor();
    await p.route("**/admin/audit?*", (r) => r.abort(), { times: 1 });
    await click("Сбросить фильтры");
    await click("Повторить загрузку");
    await rows.first().waitFor();
    await p.locator(".journal details summary").first().click();
    await click("К заданию");
    await p.locator(".task-summary").waitFor();
    assert(new URL(p.url()).searchParams.get("task"));
    await click("← К журналу аудита");
    await rows.first().waitFor();
    await click("Выйти");
    assert.deepEqual(errors, []);
    console.log(
      "PASS report versions, delivery link, audit filters, reload, invalid range, empty, retry and job link",
    );
  } finally {
    await b.close();
  }
})().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
