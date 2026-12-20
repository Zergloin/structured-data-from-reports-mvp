const { chromium } = require("playwright");
const assert = require("node:assert/strict");
assert.equal(process.env.SEED_PROFILE, "test");
(async () => {
  const b = await chromium.launch();
  try {
    const fresh = () =>
      b.newContext({
        ignoreHTTPSErrors: true,
        locale: "ru-RU",
        viewport: { width: 1440, height: 900 },
      });
    const ctx = await fresh(),
      p = await ctx.newPage();
    const errors = [];
    p.on("pageerror", (e) => errors.push(e.message));
    p.setDefaultTimeout(7500);
    const button = (name, page = p) =>
      page.getByRole("button", { name, exact: true }).first();
    const click = (name, page = p) => button(name, page).click();
    const see = (text, page = p) =>
      page.getByText(text, { exact: true }).first().waitFor();
    const project = (id) =>
      p.getByLabel("Проект", { exact: true }).selectOption(id);
    const login = async (name, page = p, path = "/") => {
      await page.goto("https://localhost" + path);
      if (await page.locator("aside").count()) await click("Выйти", page);
      await page.fill("[name=login]", name);
      await page.fill("[name=password]", process.env.DEMO_PASSWORD);
      await click("Войти", page);
      await page.locator("main h1").waitFor();
    };
    async function shot(label) {
      for (const dark of [false, true]) {
        await p.setViewportSize(
          dark ? { width: 1366, height: 768 } : { width: 1440, height: 900 },
        );
        if (dark) await click("Тёмная тема");
        await p.waitForTimeout(230);
        assert(
          await p.evaluate(
            () => document.documentElement.scrollWidth <= innerWidth,
          ),
        );
        await p.screenshot({
          path: "/screens/" + label + (dark ? "-dark" : "-light") + ".png",
          animations: "disabled",
        });
      }
      await click("Светлая тема");
      console.log("PASS", label);
    }
    const key = Date.now().toString().slice(-6);
    await login("analyst");
    await see("Быстрые действия");
    await see("Обучение сотрудников");
    const picker = p.getByLabel("Проект", { exact: true });
    const checkProject = async (id, name) => {
      await p.locator("header").getByText(name, { exact: true }).waitFor();
      await p
        .getByRole("heading", { name: "Обзор проекта", exact: true })
        .waitFor();
      assert.equal(await picker.inputValue(), id);
      assert.equal(await p.locator("header strong").innerText(), name);
      assert.equal(
        await p.locator("header small").innerText(),
        "Проект · " + id,
      );
      assert.equal(new URL(p.url()).pathname, "/projects/" + id + "/overview");
    };
    const mainName = "Внедрение корпоративной информационной системы";
    await checkProject("PR-024", mainName);
    assert.deepEqual(
      await picker
        .locator("option")
        .evaluateAll((options) => options.map((o) => o.value)),
      ["PR-024", "PR-025"],
    );
    await shot("overview");
    await project("PR-025");
    await checkProject("PR-025", "Поддержка");
    await p.reload();
    await checkProject("PR-025", "Поддержка");
    await p.goto("https://localhost/");
    await checkProject("PR-025", "Поддержка");
    console.log(
      "PASS multi-project picker and selection after reload and root navigation",
    );
    await click("Схемы");
    await see("Схемы пока нет");
    await click("Выйти");
    await p.locator("[name=login]").waitFor();
    await login("analyst");
    await see("Поддержка");
    await project("PR-024");
    await see("Обучение сотрудников");
    await click("Работы");
    const search = p.getByLabel("Поиск работы");
    await search.fill("WP-21");
    await see("Обучение сотрудников");
    await p.reload();
    await see("Обучение сотрудников");
    assert.equal(await search.inputValue(), "WP-21");
    await search.fill("WP-");
    await p.getByRole("combobox", { name: "Доступность" }).selectOption("yes");
    await see("Перенос данных");
    await p.keyboard.press("Tab");
    assert(
      await p.evaluate(() => document.activeElement?.matches(":focus-visible")),
    );
    await search.fill("");
    await shot("works");
    await click("Обучение сотрудников");
    await see("Принятые версии");
    await see("Команда обучения");
    await shot("work");
    await click("Посмотреть результаты");
    await see("Июль 2026");
    assert(p.url().includes("work=WP-21"));
    await shot("work-records");
    await p.goBack();
    await see("Принятые версии");
    await p.goForward();
    await see("Август 2026");
    await p.reload();
    await see("Июль 2026");
    await p
      .getByRole("combobox", { name: "Исполнитель", exact: true })
      .fill("Команда");
    await p.getByRole("option", { name: /Команда обучения/ }).click();
    await p.waitForURL(/performer=EMP-12/);
    await click("История версии");
    await p.getByText(/История REC-/).waitFor();
    await click("Работы");
    await click("Добавить работу");
    const name = p.getByLabel("Название работы", { exact: false }).first();
    await name.fill("Подготовка инструкций " + key);
    const code = p.getByLabel("Код", { exact: true });
    await code.fill("1?");
    await click("Создать работу");
    await p.locator(".fieldError").waitFor();
    assert((await name.inputValue()).endsWith(key));
    await code.fill("");
    await project("PR-025");
    await see("Сохранить изменения?");
    await click("Остаться");
    await click("Создать работу");
    await see("Подготовка инструкций " + key);
    const path = new URL(p.url()).pathname;
    assert.match(path, /works\/WP-\d+$/);
    await p.reload();
    await click("Изменить название");
    await name.fill("Выпуск инструкций " + key);
    const other = await ctx.newPage();
    await other.goto("https://localhost" + path);
    await click("Изменить название", other);
    await other
      .getByLabel("Название работы")
      .fill("Правка из другой вкладки " + key);
    await click("Сохранить название", other);
    await see("Правка из другой вкладки " + key, other);
    await other.close();
    await click("Сохранить название");
    await click("Обновить редакцию, оставить ввод");
    assert.equal(await name.inputValue(), "Выпуск инструкций " + key);
    await click("Работы");
    await click("Сохранить и перейти");
    await see("Выпуск инструкций " + key);
    await click("Выпуск инструкций " + key);
    p.once("dialog", (d) => d.accept());
    await click("Отключить для новых операций");
    await see("В архиве");
    await p.reload();
    await see("В архиве");
    await click("Вернуть доступность");
    await see("Доступна");
    await click("Изменить название");
    await name.fill("Отменённая правка");
    await p.goBack();
    await click("Не сохранять");
    await p.waitForURL(/\/works$/);
    await click("Выйти");
    await p.locator("[name=login]").waitFor();
    await login("analyst", p, path);
    await see("Выпуск инструкций " + key);
    await see("Доступна");
    console.log(
      "PASS 422, 409, back, forward, URL, save, discard, persist and login",
    );
    await click("Исполнители");
    await click("Добавить исполнителя в проект");
    await click("Создать нового");
    await p
      .getByLabel("Имя или название команды")
      .fill("Отдел подготовки " + key);
    await click("Создать и назначить");
    await see("Отдел подготовки " + key);
    await project("PR-025");
    await click("Исполнители");
    await click("Добавить исполнителя в проект");
    await click("Выбрать существующего");
    await p

      .getByRole("combobox", { name: "Исполнитель из справочника" })
      .fill(key);
    await p.getByRole("option", { name: new RegExp(key) }).click();
    await shot("assignment");
    await click("Назначить в проект");
    await see("Отдел подготовки " + key);
    await p.reload();
    await see("Отдел подготовки " + key);
    assert.equal(
      await p.getByText("Отдел подготовки " + key, { exact: true }).count(),
      1,
    );
    await project("PR-024");
    await click("Выйти");
    await p.locator("[name=login]").waitFor();
    await login("operator");
    await see("Ожидают запуска");
    await click("Работы");
    await see("Выпуск инструкций " + key);
    assert.equal(await button("Добавить работу").count(), 0);
    await click("Исполнители");
    await see("Отдел подготовки " + key);
    await project("PR-025");
    await click("Документы");
    await p.getByText(/Опубликованной схемы нет/).waitFor();
    await project("PR-024");
    await click("Выйти");
    await p.locator("[name=login]").waitFor();
    await login("expert");
    await see("Очередь проверки");
    await click("Работы");
    await click("Перенос данных");
    await click("Перейти к проверке");
    await see("Группа миграции");
    await shot("work-review");
    await click("Открыть черновик");
    await p.reload();
    await see("Решения по полям");
    await click("Выйти");
    await p.locator("[name=login]").waitFor();
    await login("consumer");
    await see("Последние выгрузки");
    const admin = await fresh(),
      pa = await admin.newPage();
    await login("admin", pa);
    await see("Быстрые действия", pa);
    const grant = async (roles) =>
      pa.evaluate(async (roles) => {
        const me = await (await fetch("/api/auth/me")).json();
        const headers = {
          "X-Project": "PR-024",
          "X-CSRF-Token": me.csrf,
          "Content-Type": "application/json",
        };
        const users = await (await fetch("/api/users", { headers })).json();
        const id = users.find((a) => a.login === "consumer").id;
        return (
          await fetch("/api/users/" + id + "/roles", {
            headers,
            method: "PUT",
            body: JSON.stringify({ roles }),
          })
        ).status;
      }, roles);
    try {
      assert.equal(await grant([]), 200);
      await click("Реестр");
      await see("Поддержка");
      assert.equal(await p.locator("header select").count(), 0);
      const denied = await p.evaluate(async () => {
        const headers = { "X-Project": "PR-024" };
        const statuses = [];
        for (const path of [
          "/overview",
          "/records",
          "/exports",
          "/projects/PR-024/work-items",
        ]) {
          statuses.push((await fetch("/api" + path, { headers })).status);
        }
        return statuses;
      });
      assert.deepEqual(denied, [403, 403, 403, 403]);
      await p.goto("https://localhost/projects/PR-024/records?work=WP-21");
      await p
        .getByRole("heading", { name: "Обзор проекта", exact: true })
        .waitFor();
      assert.equal(new URL(p.url()).pathname, "/projects/PR-025/overview");
      assert.equal(new URL(p.url()).search, "");
      await p.reload();
      await p
        .getByRole("heading", { name: "Обзор проекта", exact: true })
        .waitFor();
      assert.equal(await p.locator("header select").count(), 0);
      assert.equal(await p.locator("header strong").innerText(), "Поддержка");
      console.log(
        "PASS foreign overview, records, exports, work items denied and deep link reset",
      );
      await shot("empty");
    } finally {
      assert.equal(await grant(["consumer"]), 200);
    }
    await admin.close();
    assert.deepEqual(errors, []);
    console.log(
      "PASS membership, operator lookup, expert queue, single project and revoke",
    );
  } finally {
    await b.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
