// Run after npm run build. All requests are intercepted, including the session API.
const { chromium } = require("playwright"),
  assert = require("node:assert/strict"),
  path = require("node:path");
(async () => {
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_EXECUTABLE_PATH || undefined,
  });
  try {
    for (const [width, height] of [
      [1366, 768],
      [1440, 900],
      [390, 844],
    ]) {
      const p = await browser.newPage({
        viewport: { width, height },
        locale: "ru-RU",
        colorScheme: "light",
      });
      p.setDefaultTimeout(4500);
      const errors = [];
      p.on("pageerror", (e) => errors.push(String(e)));
      let logged = false;
      const areas = [
        {
          id: "P1",
          name: "Внедрение корпоративной информационной системы",
          roles: ["analyst", "admin"],
          sections: ["overview", "schema", "admin", "works"],
        },
        {
          id: "P2",
          name: "Сопровождение",
          roles: ["expert"],
          sections: ["overview", "review"],
        },
      ];
      const user = {
        login: "demo",
        id: "u1",
        projects: areas,
        csrf: "test",
        models: [],
        mode: "demo",
        summaries: { P1: "записей 3", P2: "на сверке 1" },
      };
      await p.route("**/*", async (r) => {
        const url = new URL(r.request().url()),
          k = url.pathname;
        if (url.host !== "localhost") return r.abort();
        if (k === "/api/auth/login") {
          logged = true;
          return r.fulfill({ json: {} });
        }
        if (k === "/api/auth/logout") {
          logged = false;
          return r.fulfill({ json: {} });
        }
        if (k === "/api/auth/me" || k === "/api/auth/access")
          return r.fulfill({
            status: logged ? 200 : 401,
            json: logged ? user : { message: "Войдите" },
          });
        if (k === "/api/overview")
          return r.fulfill({
            json: {
              works: 0, people: 0, records: 0, waiting_review: 0,
              recent: [], waiting: [], snapshots: [], queue: [], jobs: [],
            },
          });
        if (["/api/schemas", "/api/drafts", "/api/unresolved", "/api/projects/P1/work-items"].includes(k))
          return r.fulfill({ json: [] });
        if (k.startsWith("/api/")) {
          console.error("Unexpected request", k);
          errors.push(k);
          return r.abort();
        }
        const f = ["/app.js", "/app.css"].includes(k)
          ? k.slice(1)
          : "index.html";
        return r.fulfill({ path: path.resolve(__dirname, "dist", f) });
      });
      const btn = (name) =>
        p.getByRole("button", { name, exact: true }).first();
      const header = async (text) =>
        p.getByRole("heading", { name: text, exact: true, level: 1 }).waitFor();
      const fit = async () =>
        assert.ok(
          await p.evaluate(
            () => document.documentElement.scrollWidth <= innerWidth,
          ),
          "horizontal overflow " + width,
        );
      await p.goto("https://localhost/");
      await p.locator("[name=login]").fill("demo");
      await p.locator("[name=password]").fill("test");
      await btn("Войти").click();
      await header("Обзор проекта");
      await fit();
      assert.equal(await p.locator("[data-section=review]").count(), 0);
      assert.equal(await p.locator("[data-section=admin]").count(), 1);
      if (width < 600) await btn("Меню разделов").click();
      await p.locator('[data-section="schema"]').click();
      await header("Схема результатов работ");
      await p.goBack();
      await header("Обзор проекта");
      await btn("Тёмная тема").click();
      await p.locator('html[data-theme="dark"]').waitFor();
      await p.getByLabel("Проект", { exact: true }).selectOption("P2");
      await p.waitForURL("**/projects/P2/overview");
      await p.reload();
      await header("Обзор проекта");
      assert.equal(await p.locator("html").getAttribute("data-theme"), "dark");
      assert.equal(await p.locator("[data-section=admin]").count(), 0);
      assert.equal(
        await p.getByLabel("Проект", { exact: true }).inputValue(),
        "P2",
      );
      await fit();
      await p.goto("https://localhost/");
      await p.waitForURL("**/projects/P2/overview");
      await p.goto("https://localhost/projects/P2/admin");
      await p.waitForURL("**/projects/P2/overview");
      await p.goto("https://localhost/projects/P2/review?state=awaiting_review");
      await header("Проверка черновиков");
      assert.ok(p.url().endsWith("/review?state=awaiting_review"));
      user.projects = areas.slice(0, 1);
      await p.reload();
      await p.waitForURL("**/projects/P1/overview");
      await header("Обзор проекта");
      assert.equal(await p.locator("select[aria-label=Проект]").count(), 0);
      await fit();
      await btn("Системная тема").click();
      await p.locator('html[data-theme="light"]').waitFor();
      await btn("Выйти").click();
      await btn("Войти").waitFor();
      assert.deepEqual(errors, []);
      console.log("PASS", width, height);
      await p.close();
    }
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
