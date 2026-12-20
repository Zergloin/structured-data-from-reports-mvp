// Installed site smoke test. Only login and logout change server state.
const { chromium } = require("playwright");
const assert = require("node:assert/strict");
(async () => {
  const demo = process.argv.includes("--demo");
  const url = demo ? "https://127.0.0.1:8443" : "https://localhost";
  const browser = await chromium.launch({
    ignoreDefaultArgs: ["--hide-scrollbars"],
    args: demo
      ? ["--host-resolver-rules=MAP 127.0.0.1:8443 127.0.0.1:443"]
      : [],
  });
  try {
    const p = await browser.newPage({
      locale: "ru-RU",
      ignoreHTTPSErrors: true,
      viewport: { width: 1366, height: 768 },
    });
    p.setDefaultTimeout(10500);
    const errors = [];
    p.on("pageerror", (err) => errors.push(err.name));
    const click = (name) =>
      p.getByRole("button", { name, exact: true }).click();
    await p.goto(url);
    await p.fill("[name=login]", "admin");
    await p.fill("[name=password]", process.env.DEMO_PASSWORD);
    await click("Войти");
    await p.locator(".current-roles").waitFor();
    await p
      .locator("section")
      .filter({
        has: p.getByRole("heading", { name: "Последние задания", exact: true }),
      })
      .locator(".activity")
      .first()
      .click();
    await p.locator(".task-summary").waitFor();
    await click("← К обзору проекта");
    await click("Управление");
    const jobs = p.locator(".admin-jobs");
    const row = jobs.locator("tbody tr").first();
    await row.waitFor();
    const model = jobs.getByRole("combobox", { name: "Модель извлечения" });
    const values = await model
      .locator("option")
      .evaluateAll((options) => options.map((o) => o.value).filter(Boolean));
    assert(values.length > 0);
    for (const key of values) {
      await model.selectOption(key);
      await row.waitFor();
      assert(
        (await row.innerText()).includes(
          key === "demo" ? "Демо" : key.slice(5),
        ),
      );
    }
    const selected = p.url();
    await row.locator(".task-open").click();
    await p.locator(".task-progress").waitFor();
    assert.equal(await p.locator(".task-source,.task-drafts").count(), 0);
    await click("← К заданиям");
    await row.waitFor();
    assert.equal(p.url(), selected);
    console.log("PASS installed job detail, scope and return to model filter");
    await click("Сбросить фильтры");
    await click("Роли");
    await p
      .getByRole("button", { name: "Сбросить пароль operator", exact: true })
      .waitFor();
    assert.equal(
      await p
        .getByRole("button", { name: "Заблокировать admin", exact: true })
        .count(),
      0,
    );
    const geometry = () =>
      p
        .locator(".access-panel h2, .staff-name, .staff-actions button")
        .evaluateAll((els) =>
          els.map((el) => {
            const r = el.getBoundingClientRect();
            return [r.x, r.y + scrollY, r.width, r.height];
          }),
        );
    for (const action of [
      "Создать учётную запись",
      "Удалить учётную запись operator",
    ]) {
      const before = await geometry();
      await click(action);
      await p.getByRole("dialog").waitFor();
      await p.waitForTimeout(280);
      assert.deepEqual(await geometry(), before);
      await click("Отмена");
      await p.getByRole("dialog").waitFor({ state: "hidden" });
      assert.deepEqual(await geometry(), before);
    }
    console.log("PASS create and delete dialogs cancelled, stable layout");
    await click("Аудит");
    await p.locator(".journal tbody tr").first().waitFor();
    console.log("PASS installed audit journal");
    await click("Выйти");
    await p.locator("[name=login]").waitFor();
    assert.deepEqual(errors, []);
    console.log(
      "PASS installed admin, model filters:",
      values.length,
      "account controls, own actions hidden, creation cancelled",
    );
  } finally {
    await browser.close();
  }
})();
