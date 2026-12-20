/* Read-only views on isolated demo with unsaved validation checks. */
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
              "/screens/flow/" +
              size.width +
              "x" +
              size.height +
              "/" +
              name +
              "-" +
              theme +
              ".png",
            animations: "disabled",
            fullPage:
              size.width === 390 ||
              [
                "overview",
                "history",
                "comparison",
                "report",
                "schema",
                "delivery",
                "review",
              ].includes(name),
          });
        }
      }
      await p.setViewportSize(desktop);
      await click("Светлая тема");
      console.log("PASS", name, "3 sizes, both themes");
    }
    await p.goto(base);
    await login("report_demo");
    const goto = async (path) => p.goto(base + "/projects/PR-024/" + path);
    if (process.argv.includes("--schema")) {
      await click("Схемы");
      await p.locator(".schema-changes details").first().waitFor();
      await p.locator(".schema-changes details summary").first().click();
      await shoot("schema");
      await click("Добавить показатель");
      await click("Сохранить черновик схемы");
      await p.locator(".editor .fieldError").first().waitFor();
      assert((await p.locator(".editor [aria-invalid=true]").count()) >= 3);
      console.log("PASS schema change summary and inline validation");
      return;
    }
    const title = "Сводный отчёт по испытаниям и миграции.docx";
    await p.locator(".preview-values").first().waitFor();
    await shoot("overview");
    await click("Документы");
    await btn(title).waitFor();
    await click("Зарегистрировать файл");
    await p.locator(".upload-form .fieldError").waitFor();
    await goto("documents");
    await btn(title).waitFor();
    await shoot("documents");
    await btn(title).click();
    await see("Принятая версия № 3");
    assert.equal(await p.locator(".flow-result").count(), 3);
    const docPage = p.url();
    await shoot("report");
    await click("Проверить отчёт");
    await p.locator(".queue tbody tr").first().waitFor();
    assert.equal(await p.locator(".queue tbody tr").count(), 1);
    await click("Открыть черновик");
    await p.getByLabel("Завершённые задачи", { exact: true }).waitFor();
    assert.equal(
      await p.getByLabel("Завершённые задачи", { exact: true }).inputValue(),
      "0",
    );
    await shoot("review");
    await click("К списку черновиков");
    assert(p.url().includes("doc="));
    await p.getByRole("button", { name: /^Завершённые/ }).click();
    await p.locator(".queue tbody tr").nth(1).waitFor();
    assert.equal(await p.locator(".queue tbody tr").count(), 2);
    await p.reload();
    await p.locator(".queue tbody tr").nth(1).waitFor();
    assert(p.url().includes("state=completed"));
    await goto("review");
    await p.locator(".queue tbody tr").first().waitFor();
    assert.equal(await p.locator(".queue tbody .green").count(), 0);
    await shoot("queue");
    await p.goto(docPage);
    await click("Принятая версия № 3");
    await p.locator(".review-trail[open] .edit-event").waitFor();
    assert.match(
      await p.locator(".review-trail[open]").innerText(),
      /Отделён план/,
    );
    await shoot("history");
    const version = (n) => p.getByLabel("Версия " + n, { exact: true });
    await version(2).check();
    await version(3).check();
    await click("Закрыть историю");
    await p.locator(".chosen-toggle").click();
    await see("Историческая версия");
    await p.getByLabel("Месяц", { exact: true }).selectOption("08");
    await p.locator(".records-table .missing").first().waitFor();
    await see("Вне текущей страницы");
    assert.equal(await p.locator(".chosen-version").count(), 2);
    await shoot("selection");
    await p.locator(".chosen-toggle").click();
    await click("Сравнить версии");
    await p.locator(".difference").waitFor();
    assert.match(await p.locator(".difference").innerText(), /\+4/);
    await p
      .getByText(/Несопоставимо/)
      .first()
      .waitFor();
    await shoot("comparison");
    await click("Закрыть сравнение");
    await p.locator(".chosen-toggle").click();
    await click("Убрать из выбора 2");
    assert.equal(await p.locator(".chosen-version").count(), 1);
    await click("Снять выбор");
    const zero = p
      .locator(".records-table tr")
      .filter({ hasText: "Приёмочные испытания" });
    await zero.locator("input").check();
    await p.getByLabel("Месяц", { exact: true }).selectOption("09");
    await zero.locator("input").check();
    await click("Сравнить версии");
    await p
      .getByText(/Без процента/)
      .first()
      .waitFor();
    await click("Выгрузки");
    await see("Доставлено");
    await p.locator(".delivery-receipt").waitFor();
    assert.equal(await p.locator(".delivery-event").count(), 2);
    await p.locator(".delivery-receipt summary").click();
    await shoot("delivery");
    await p.getByLabel("Снимок").selectOption({ index: 1 });
    await see("Доставка не подтверждена");
    assert(await btn("Передать в аналитику").isDisabled());
    await shoot("unknown");
    console.log(
      "PASS mixed document, queue filters, zero, saved provenance, historical & hidden versions and deltas, receipt",
    );
    await p.route("**/api/records?*", (route) =>
      route.fulfill({
        status: 503,
        json: { message: "Тестовый отказ сервиса" },
      }),
    );
    await goto("records?work=WP-31");
    await btn("Повторить загрузку").waitFor();
    assert(
      !/Нет данных|Совпадений нет/i.test(await p.locator("main").innerText()),
    );
    await p.unroute("**/api/records?*");
    await click("Повторить загрузку");
    await see("Приёмочные испытания");
    await goto("records?period=2039-01");
    await p
      .getByText(/совпадений нет/i)
      .first()
      .waitFor();
    await goto("documents");
    await btn(title).waitFor();
    const card = p.locator("[name=document_id]");
    await card.selectOption({ index: 1 });
    const selectedCard = await card.inputValue();
    await p.route("**/api/documents", (route) => route.abort());
    await btn("Повторить загрузку").waitFor();
    assert(await btn("Зарегистрировать файл").isDisabled());
    await p.unroute("**/api/documents");
    await click("Повторить загрузку");
    await btn(title).waitFor();
    assert.equal(await card.inputValue(), selectedCard);
    await click("Очистить форму");
    console.log("PASS document card held across failed poll and retry");
    await p.route("**/api/documents", (route) => route.abort());
    await goto("documents");
    await btn("Повторить загрузку").waitFor();
    assert.equal(await p.locator(".report-list").count(), 0);
    await p.unroute("**/api/documents");
    await click("Повторить загрузку");
    await btn(title).waitFor();
    console.log(
      "PASS registration validation, HTTP 503 vs no matches, network failure and retry",
    );
    await p.route("**/api/performers", (route) => route.abort());
    await goto("records");
    await btn("Повторить загрузку").waitFor();
    await p.unroute("**/api/performers");
    await click("Повторить загрузку");
    await see("Группа внедрения");
    console.log("PASS directory errors and retry");
    await click("Выйти");
    assert.deepEqual(errors, []);
  } finally {
    await b.close();
  }
})();
