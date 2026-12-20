/* Read-only smoke test of the configured installation, except login/logout. */
const { chromium } = require("playwright");
const assert = require("node:assert/strict");
(async () => {
  const b = await chromium.launch();
  try {
    for (const [role, section] of Object.entries({
      operator: "Документы",
      expert: "Проверка",
      analyst: "Работы",
      consumer: "Реестр",
      admin: "Управление",
    })) {
      const p = await b.newPage({
        ignoreHTTPSErrors: true,
        viewport: { width: 1440, height: 900 },
      });
      p.setDefaultTimeout(9500);
      await p.goto("https://localhost");
      await p.fill("[name=login]", role);
      await p.fill("[name=password]", process.env.DEMO_PASSWORD);
      await p.click("[type=submit]");
      await p.getByText("Быстрые действия", { exact: true }).waitFor();
      if (role === "analyst")
        await p.screenshot({ path: "/screens/current-overview.png" });
      await p
        .locator("nav")
        .getByRole("button", { name: section, exact: true })
        .click();
      await p.locator("main h1").waitFor();
      if (role === "operator") {
        await p
          .locator(".report-list tbody tr")
          .filter({ hasNotText: "Без запуска" })
          .locator(".link")
          .first()
          .click();
        const models = p.getByLabel("Модель извлечения");
        assert.equal(await models.inputValue(), "local/qwen3.8-27b");
        await models.selectOption("local/qwen3.8-flash-next");
        await p.waitForFunction(
          () => document.querySelectorAll("main tbody tr").length > 0,
        );
        await p.waitForFunction(() =>
          Array.from(document.querySelectorAll("button")).some(
            (x) => x.textContent === "Запустить извлечение" && !x.disabled,
          ),
        );
        await p.waitForTimeout(500);
        await p.screenshot({ path: "/screens/current-documents.png" });
      }
      if (role === "expert") {
        const row = p.locator("tr").filter({ hasText: "DR-45E7FE3" });
        await row.getByRole("button", { name: "Открыть черновик" }).click();
        await p.getByText("Решения по полям", { exact: true }).waitFor();
        await p.reload();
        await p.getByText("Решения по полям", { exact: true }).waitFor();
        console.log("draft deep link", p.url());
      }
      console.log("PASS", role, section);
      await p.getByText("Выйти", { exact: true }).click();
      await p.locator("[name=login]").waitFor();
      await p.close();
    }
  } finally {
    await b.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
