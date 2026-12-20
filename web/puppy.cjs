/* Run on the isolated QA stack with deploy/ai-check.sh. */
const { chromium } = require("playwright");
const assert = require("node:assert/strict");
assert.equal(process.env.SEED_PROFILE, "test");
(async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({
      ignoreHTTPSErrors: true,
      locale: "ru-RU",
      timezoneId: "Europe/Moscow",
      viewport: { width: 1366, height: 768 },
    });
    page.setDefaultTimeout(11000);
    const exceptions = [];
    page.on("pageerror", (err) => {
      exceptions.push(err.message);
      console.error(err.message.slice(0, 125));
    });
    // Exercise engines which return a promise from scrollIntoView.
    await page.addInitScript(() => {
      const native = Element.prototype.scrollIntoView;
      Element.prototype.scrollIntoView = function (...args) {
        return Promise.resolve(native.apply(this, args));
      };
    });
    const button = (name) =>
      page.getByRole("button", { name, exact: true }).first();
    const open = button("Помощник");
    const chat = page.locator(".assistant-dialog");
    const edit = page.getByLabel("Ваш вопрос");
    const main = page.locator("main");
    const path = "https://localhost/projects/PR-024/";
    await page.goto(path + "overview");
    await page.fill("[name=login]", "admin");
    await page.fill("[name=password]", process.env.DEMO_PASSWORD);
    await page.click("[type=submit]");
    await open.waitFor();
    await page.getByText("Быстрые действия", { exact: true }).waitFor();
    async function capture(label) {
      for (const [width, height] of [
        [1366, 768],
        [1440, 900],
        [390, 844],
      ]) {
        await page.setViewportSize({ width, height });
        for (const colorScheme of ["light", "dark"]) {
          await page.emulateMedia({ colorScheme });
          await page
            .locator('html[data-theme="' + colorScheme + '"]')
            .waitFor();
          await page.waitForTimeout(300);
          const failures = await page.evaluate(() => {
            const issues = [];
            if (document.documentElement.scrollWidth > innerWidth)
              issues.push("document");
            for (const el of document.querySelectorAll(
              ".assistant-dialog,.ai-body,.ai-heading,.assistant-open,.ai-compose,.ai-compose button,.ai-turn,.ai-source",
            )) {
              const r = el.getBoundingClientRect();
              if (
                el.scrollWidth > el.clientWidth + 3 ||
                r.left < 0 ||
                r.right > innerWidth + 1
              )
                issues.push(el.className + " width");
              if (
                el.matches(".assistant-dialog,.assistant-open,.ai-compose") &&
                (r.top < 0 || r.bottom > innerHeight + 1)
              )
                issues.push(el.className + " height");
            }
            return issues;
          });
          assert.deepEqual(
            failures,
            [],
            label + " " + width + " " + failures.join(),
          );
          await page.screenshot({
            path:
              "/screens/puppy/" +
              width +
              "x" +
              height +
              "/" +
              label +
              "-" +
              colorScheme +
              ".png",
            animations: "disabled",
          });
        }
      }
      console.log("PASS", label, "three sizes, light/dark");
      await page.setViewportSize({ width: 1366, height: 768 });
      await page.emulateMedia({ colorScheme: "light" });
    }
    await capture("asleep");
    await open.press("Enter");
    await edit.waitFor();
    assert(await edit.evaluate((el) => document.activeElement === el));
    await capture("awake");
    assert.equal(await open.getAttribute("aria-expanded"), "true");
    await edit.fill("Как создать учётную запись в текущем проекте?");
    await button("Спросить").click();
    await chat.locator("p[role=status]").waitFor();
    await chat.locator(".ai-source").first().waitFor({ timeout: 135000 });
    await main.waitFor();
    await capture("answer");
    await page.keyboard.press("Escape");
    await chat.waitFor({ state: "hidden" });
    assert(await open.evaluate((el) => document.activeElement === el));
    await open.click();
    await chat.locator(".ai-source").first().waitFor();
    await open.click();
    await chat.waitFor({ state: "hidden" });
    await open.click();
    await chat.locator(".ai-source button").first().click();
    await page.waitForURL(/tab=roles/);
    await open.click();
    await button("Создать учётную запись").click();
    await page.locator(".grant-dialog").waitFor();
    assert(!(await open.isVisible()));
    assert(!(await chat.isVisible()));
    await page.waitForTimeout(300);
    await page.screenshot({ path: "/screens/puppy/1366x768/modal-light.png" });
    await button("Отмена").click();
    await open.waitFor();
    console.log(
      "PASS keyboard, real answer, reopen, source navigation, modal priority",
    );
    let reply = "bad";
    const questions = [];
    await page.route("**/api/assistant**", async (route) => {
      const post = route.request().method() === "POST";
      if (post) questions.push(route.request().postDataJSON().question);
      if (post && reply === "offline")
        return route.fulfill({
          status: 503,
          json: { message: "Сервис недоступен" },
        });
      if (post)
        return route.fulfill({ status: 202, json: { id: "test-result" } });
      if (reply === "bad")
        return route.fulfill({
          json: { status: "succeeded", operation: "help", result: {} },
        });
      const result = [
        {
          model: "test",
          answer: { sources: [], steps: ["Тестовый ответ без метрик"] },
        },
      ];
      return route.fulfill({
        json: {
          id: "test-result",
          question: questions.at(-1),
          status: "succeeded",
          operation: "help",
          result,
        },
      });
    });
    await open.click();
    await edit.fill("Проверка");
    await button("Спросить").click();
    await chat.getByText(/Получен неполный/).waitFor();
    assert.equal(await edit.inputValue(), "Проверка");
    reply = "offline";
    await button("Спросить").click();
    await chat.getByText("Сервис недоступен").waitFor();
    reply = "ok";
    await edit.press("Control+Enter");
    await chat.getByText("Тестовый ответ без метрик").waitFor();
    await main.waitFor();
    await button("Очистить диалог").click();
    questions.length = 0;
    await edit.press("Enter");
    assert.equal(await edit.inputValue(), "");
    await edit.fill("Первая строка");
    await edit.press("Shift+Enter");
    await edit.pressSequentially("123");
    const multiline = "Первая строка\n123";
    assert.equal(await edit.inputValue(), multiline);
    assert.deepEqual(questions, []);
    await edit.press("Enter");
    await chat.getByText("Тестовый ответ без метрик").waitFor();
    assert.deepEqual(questions, [multiline]);
    assert.equal(await edit.inputValue(), "");
    assert.equal(
      await chat.locator(".ai-turn > strong").innerText(),
      multiline,
    );
    await button("Очистить диалог").click();
    await page.emulateMedia({ reducedMotion: "reduce" });
    assert.equal(
      await open
        .locator(".pup-back")
        .evaluate((el) => getComputedStyle(el).animationName),
      "none",
    );
    await button("Закрыть").click();
    await button("Выйти").click();
    await page.locator("[name=login]").waitFor();
    assert.equal(await page.locator(".assistant-dock").count(), 0);
    assert.deepEqual(exceptions, []);
    console.log(
      "PASS malformed, 503, retry without metrics, reduced motion and logout",
    );
  } finally {
    await browser.close();
  }
})().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
