/* Only the isolated demo. No uploads, decisions, exports or delivery requests. */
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
      locale: "en-US",
      viewport: desktop,
      permissions: ["clipboard-read", "clipboard-write"],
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
              ".table,.records-table td,.indicators dd,button:not(.MuiAutocomplete-popupIndicator),.period-input,.field,.file-picker",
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
              "/screens/showcase/" +
              size.width +
              "x" +
              size.height +
              "/" +
              name +
              "-" +
              theme +
              ".png",
            animations: "disabled",
            fullPage: size.width === 390,
          });
        }
      }
      await p.setViewportSize(desktop);
      await click("Светлая тема");
      console.log("PASS", name, "3 sizes, both themes");
    }
    await p.goto(base);
    await login("admin_analyst");
    await see("Приёмочные испытания");
    assert((await p.locator(".metrics button").count()) >= 6);
    await shoot("overview");
    await click("Работы");
    await click("Приёмочные испытания");
    await see("Принятые версии");
    const expanded =
      (await p
        .locator(".work-section")
        .getByText(/Сводный отчёт/)
        .count()) > 0;
    assert.equal(
      await p.locator(".work-section tr:has(td)").count(),
      expanded ? 6 : 5,
    );
    assert.equal(
      await p.locator(".work-section").first().locator("tbody tr").count(),
      1,
    );
    await shoot("work");
    await login("consumer");
    await click("Реестр");
    await see("Приёмочные испытания");
    await see("Нет данных");
    await see("Сентябрь 2026");
    const rows = p.locator(".records-table tbody tr");
    assert.equal(await rows.count(), 5);
    assert.equal(await p.locator(".records-table .tag").count(), 0);
    const target = rows.filter({ hasText: "Сентябрь" });
    assert.match(
      await rows
        .filter({ hasText: "Приёмочные" })
        .filter({ hasText: "Август" })
        .innerText(),
      /0\s+задач/,
    );
    await target.locator("input").check();
    await rows
      .filter({ hasText: "Приёмочные" })
      .filter({ hasText: "Август" })
      .locator("input")
      .check();
    await shoot("registry");
    await click("Сравнить версии");
    await see("Сравнение версий");
    await shoot("comparison");
    await click("Закрыть сравнение");
    await target.getByRole("button").click();
    await p.locator(".version-info").nth(1).waitFor();
    await shoot("history");
    await p.locator(".version-info input").nth(1).check();
    await see("Выбрано версий 3");
    await p.getByLabel("Месяц", { exact: true }).selectOption("09");
    await p.waitForURL(/period=2026-09/);
    await target.waitFor();
    assert.equal(await rows.count(), 1);
    await see("Выбрано версий 3");
    await click("Сбросить фильтры");
    await see("Нет данных");
    await click("Выгрузки");
    if (expanded) {
      await see("Доставлено");
      await p.getByLabel("Снимок").selectOption({ index: 1 });
    }
    await see("Доставка не подтверждена");
    await see("Приёмочные испытания");
    assert(await btn("Передать в аналитику").isDisabled());
    assert.equal(await rows.count(), 3);
    assert(
      !/[a-f0-9]{8}-[a-f0-9]{4}-/.test(await p.locator("main").innerText()),
    );
    await shoot("export");
    await p.locator(".export-ids>summary").press("Enter");
    await click("Копировать · Выгрузка");
    assert.equal(
      await p.evaluate(() => navigator.clipboard.readText()),
      await p.locator(".identifier code").first().innerText(),
    );
    await login("operator");
    await click("Документы");
    await see("Файл не выбран");
    const file = p.locator("[type=file]");
    await file.focus();
    const event = p.waitForEvent("filechooser");
    await file.press("Enter");
    await (await event).setFiles([]);
    assert(await btn("Получить из архива").isEnabled());
    await shoot("documents");
    await login("expert");
    await click("Проверка");
    await see("Приёмочные испытания");
    await shoot("queue");
    const open = async (work, month) =>
      p
        .locator("tbody tr")
        .filter({ hasText: work })
        .filter({ hasText: month })
        .getByRole("button")
        .first()
        .click();
    await open("Приёмочные испытания", "Октябрь");
    await see("14 задач");
    await see("Проверено 1 из 2");
    assert(await btn("Принять в реестр").isDisabled());
    await p.getByLabel("Трудозатраты", { exact: true }).focus();
    await see("42 ч");
    await shoot("review");
    await click("К списку черновиков");
    await open("Перенос данных", "Сентябрь");
    await see("Основание — весь фрагмент");
    assert.equal(await p.locator("mark").count(), 0);
    await p.getByLabel("Трудозатраты", { exact: true }).focus();
    await see("Основание не указано");
    assert.equal(await p.locator("mark").count(), 0);
    await click("Выйти");
    assert.deepEqual(errors, []);
    console.log(
      "PASS selection, filter, history, delivery lock, copy, keyboard, exact/whole/missing source",
    );
  } finally {
    await b.close();
  }
})();
