/* Only the two-project QA installation, synthetic reports and real LiteLLM. */
const { chromium } = require("playwright"),
  assert = require("node:assert/strict");
assert.equal(process.env.SEED_PROFILE, "test");
(async () => {
  const b = await chromium.launch();
  const p = await b.newPage({
    ignoreHTTPSErrors: true,
    locale: "ru-RU",
    timezoneId: "Europe/Moscow",
    viewport: { width: 1366, height: 768 },
  });
  p.setDefaultTimeout(15500);
  const errors = [];
  p.on("pageerror", (e) => errors.push(e.name + " " + e.message.slice(0, 120)));
  const root = "https://localhost/projects/PR-024/";
  const btn = (n) => p.getByRole("button", { name: n, exact: true }).first();
  const click = (n) => btn(n).click();
  async function login(name) {
    await p.goto(root + "overview");
    await p.fill("[name=login]", name);
    await p.fill("[name=password]", process.env.DEMO_PASSWORD);
    await click("Войти");
    await p.locator(".assistant-open").waitFor();
  }
  async function logout() {
    await click("Выйти");
    await p.locator("[name=login]").waitFor();
    assert.equal(await p.locator(".ai-turn").count(), 0);
  }
  async function shoot(name, focus) {
    for (const [width, height] of [
      [1366, 768],
      [1440, 900],
      [390, 844],
    ]) {
      await p.setViewportSize({ width, height });
      for (const colorScheme of ["light", "dark"]) {
        await p.emulateMedia({ colorScheme });
        await p.locator('html[data-theme="' + colorScheme + '"]').waitFor();
        if (focus)
          await p
            .locator(focus)
            .first()
            .evaluate((e) => e.scrollIntoView({ block: "start" }));
        else await p.evaluate(() => scrollTo(0, 0));
        await p.waitForTimeout(170);
        const issues = await p.evaluate(() => {
          const x = [];
          if (document.documentElement.scrollWidth > innerWidth + 2)
            x.push("page");
          for (const el of document.querySelectorAll(
            ".ai-tools,.assistant-dialog .ai-body,.assistant-open,.ai-source,.ai-meta,.ai-tools button,.ai-tools .row,.ai-turn,.ai-compose",
          ))
            if (el.clientWidth && el.scrollWidth > el.clientWidth + 3)
              x.push(el.className);
          return x;
        });
        assert.deepEqual(
          issues,
          [],
          name + " " + width + " " + issues.join(","),
        );
        await p.screenshot({
          path:
            "/screens/assistant/" +
            width +
            "x" +
            height +
            "/" +
            name +
            "-" +
            colorScheme +
            ".png",
          animations: "disabled",
          fullPage: !name.startsWith("help") && !name.startsWith("data"),
        });
      }
    }
    await p.setViewportSize({ width: 1366, height: 768 });
    console.log("PASS screenshots", name);
  }
  async function ask(text) {
    await p.locator(".assistant-open").press("Enter");
    await p.getByLabel("Ваш вопрос").fill(text);
    await click("Спросить");
    await p.locator(".ai-turn").last().waitFor({ timeout: 165000 });
    assert(
      await p.locator(".ai-turn .ai-source").count(),
      await p.locator(".ai-turn").innerText(),
    );
  }
  try {
    const targets = process.argv.slice(2);
    if (targets.includes("extra")) {
      await login("analyst");
      await click("Работы");
      await p.getByText("Подтверждённые варианты написания").click();
      await p
        .getByText(/Складской этап →/)
        .first()
        .waitFor();
      await shoot("aliases");
      await logout();
      await login("expert");
      await click("Проверка");
      await p
        .locator("summary")
        .filter({ hasText: "Нужно уточнить работу" })
        .click();
      await p
        .locator(".ai-tools button")
        .filter({ hasText: "Ноябрь." })
        .first()
        .click();
      await p.getByText(/Уточнение привязки/).waitFor();
      await p
        .getByText(/Бригада ночной смены/)
        .first()
        .waitFor();
      await shoot("matching");
      await logout();
    }
    if (targets.includes("help")) {
      await login("admin");
      await p.goto(root + "admin?tab=probes");
      const choice = p.getByRole("combobox", { name: "Алиас LiteLLM" });
      await choice.waitFor();
      assert((await choice.locator("option").count()) >= 2);
      const original = await choice.inputValue();
      const other = (await choice.locator("option").allTextContents()).find(
        (v) => v !== original,
      );
      for (const value of [other, original]) {
        await choice.selectOption({ label: value });
        await click("Сохранить модель");
        await p
          .locator("section small")
          .filter({ hasText: "Действует для новых запросов · " + value })
          .waitFor();
        await p.reload();
        await choice.locator("option").first().waitFor({ state: "attached" });
        assert.equal(await choice.inputValue(), value);
      }
      console.log("PASS admin selection, reload and restore");
      await shoot("settings");
      await ask("Как создать учётную запись в текущем проекте?");
      await shoot("help");
      await p.keyboard.press("Escape");
      await p.locator(".assistant-dialog").waitFor({ state: "hidden" });
      await p.getByLabel("Проект", { exact: true }).selectOption("PR-025");
      await p.waitForURL(/PR-025/);
      await click("Помощник");
      assert.equal(await p.locator(".ai-turn").count(), 0);
      await click("Закрыть");
      await p.getByLabel("Проект", { exact: true }).selectOption("PR-024");
      await p.waitForURL(/PR-024/);
      await logout();
      console.log("PASS keyboard, model aliases, switch project, exit");
    }
    if (targets.includes("schema")) {
      await login("analyst");
      await click("Схемы");
      await p.locator(".ai-design summary").click();
      await p
        .getByLabel("Задача извлечения")
        .fill(
          "За отчётный календарный месяц нужны завершённые задачи и фактические трудозатраты в суммарных человеко-часах, планы не учитывать.",
        );
      await click("Получить предложение");
      await btn("Перенести в редактор").waitFor({ timeout: 135000 });
      await shoot("schema");
      await click("Отклонить предложение");
      await logout();
    }
    if (targets.includes("review")) {
      await login("expert");
      const drafts = await p.evaluate(
        async () =>
          await (
            await fetch("/api/drafts", { headers: { "X-Project": "PR-024" } })
          ).json(),
      );
      const d = drafts.find(
        (v) =>
          v.title.startsWith("Ноябрь.") &&
          v.entity_key.work_item_id === "WP-AI1" &&
          v.review_status === "awaiting_review",
      );
      await p.goto(root + "review/" + d.id);
      await p.locator(".ai-field summary").click();
      await click("Проверить факт и план");
      await btn("Применить в форме").waitFor({ timeout: 145000 });
      await shoot("field");
      await click("Сравнить модели");
      await p.locator(".ai-pair").waitFor({ timeout: 260000 });
      assert.equal(
        await p.locator(".ai-pair button").count(),
        2,
        await p.locator(".ai-pair").innerText(),
      );
      await shoot("compare");
      await btn("Применить в форме").click();
      await p.getByText("Не сохранено", { exact: true }).first().waitFor();
      await p.goto(root + "overview");
      await logout();
    }
    if (targets.includes("data")) {
      await login("consumer");
      await click("Реестр");
      await click("Помощник");
      await click("По реестру");
      await p
        .getByLabel("Ваш вопрос")
        .fill(
          "Покажи принятые результаты за ноябрь 2026 года без сведений о трудозатратах",
        );
      await click("Спросить");
      await p
        .locator(".ai-turn .ai-source")
        .first()
        .waitFor({ timeout: 125000 });
      await shoot("data");
      await p.locator(".ai-source button").first().click();
      await p.waitForURL(/history=/);
      await logout();
    }
    assert.deepEqual(errors, []);
  } finally {
    await b.close();
  }
})().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
