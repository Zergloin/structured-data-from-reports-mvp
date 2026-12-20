// Only the isolated test profile. No passwords in screenshots or output.
const { chromium } = require("playwright");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
assert.equal(process.env.SEED_PROFILE, "test");
const base = "https://localhost",
  root = base + "/projects/PR-024/admin";
const button = (p, name) => p.getByRole("button", { name, exact: true });
const field = (p, name) =>
  [
    "На странице",
    "Порядок запуска",
    "Состояние",
    "Операция",
    "Модель извлечения",
  ].includes(name)
    ? p.getByRole("combobox", { name, exact: true })
    : p.getByLabel(name, { exact: true });
const fillLogin = async (p, user, password) => {
  await p.goto(base);
  await p.fill("[name=login]", user);
  await p.fill("[name=password]", password);
  await button(p, "Войти").click();
};
(async () => {
  const browser = await chromium.launch();
  const errors = [];
  const page = async () => {
    const p = await browser.newPage({
      ignoreHTTPSErrors: true,
      locale: "ru-RU",
      timezoneId: "Europe/Moscow",
      viewport: { width: 1366, height: 768 },
    });
    p.on("pageerror", (err) => errors.push(err.name));
    p.setDefaultTimeout(10500);
    return p;
  };
  try {
    const a = await page();
    await fillLogin(a, "admin", process.env.DEMO_PASSWORD);
    await a.locator(".current-roles").waitFor();
    const api = async (p, path, status = 200, body) => {
      const response = await p.request.fetch(base + "/api" + path, {
        method: body ? "POST" : "GET",
        headers: { Origin: base, "X-Project": "PR-024" },
        data: body,
      });
      assert.equal(response.status(), status, path);
      return response.json();
    };
    assert.equal((await api(a, "/auth/me")).mode, "demo");
    const shots = async (name, setup, close) => {
      for (const [width, height] of [
        [1366, 768],
        [1440, 900],
        [390, 844],
      ]) {
        await a.setViewportSize({ width, height });
        for (const [theme, label] of [
          ["light", "Светлая"],
          ["dark", "Тёмная"],
        ]) {
          await button(a, label + " тема").click();
          if (setup) await setup();
          await a.evaluate(() => window.scrollTo(0, 0));
          await a.waitForTimeout(280);
          const bad = await a.evaluate(() => {
            const targets = [
              document.documentElement,
              ...document.querySelectorAll(
                ".staff li,.job-filters,.admin-jobs .table,.MuiDialog-paper,.MuiDialogContent-root,.job-pages",
              ),
            ];
            return targets
              .filter((x) => x.scrollWidth > x.clientWidth + 1)
              .map((x) => [x.className, x.scrollWidth, x.clientWidth]);
          });
          assert.deepEqual(
            bad,
            [],
            name + " " + width + " " + JSON.stringify(bad),
          );
          await a.screenshot({
            path:
              "/screens/admin/" +
              width +
              "x" +
              height +
              "/" +
              name +
              "-" +
              theme +
              ".png",
            animations: "disabled",
            fullPage: width === 390 && !setup,
          });
          if (close) await close();
        }
      }
      await a.setViewportSize({ width: 1366, height: 768 });
      await button(a, "Светлая тема").click();
      console.log("PASS", name, "3 sizes, light and dark");
    };
    await button(a, "Управление").click();
    const jobs = a.locator(".admin-jobs"),
      rows = jobs.locator("tbody tr");
    const filters = async (name, value) => {
      await field(jobs, name).selectOption(value);
      await rows.first().waitFor();
    };
    await rows.first().waitFor();
    await filters("На странице", "10");
    assert.equal(await rows.count(), 10);
    const id = async () => rows.first().locator("code").textContent();
    const first = await id();
    await button(jobs, "Далее").click();
    await rows.first().waitFor();
    const second = await id();
    assert(first !== second);
    await a.reload();
    await rows.first().waitFor();
    assert.equal(await id(), second);
    await filters("Порядок запуска", "oldest");
    assert(!a.url().includes("page="));
    assert((await id()) !== first);
    await filters("Модель извлечения", "demo");
    assert.equal(await field(jobs, "Операция").inputValue(), "extraction");
    await filters("Состояние", "succeeded");
    const part = (await id()).slice(0, 7).toUpperCase();
    const time = await rows.first().locator("time").getAttribute("datetime");
    const localDate = new Intl.DateTimeFormat("sv-SE", {
      timeZone: "Europe/Moscow",
    }).format(new Date(time));
    for (const label of ["Запуск с", "Запуск по включительно"]) {
      await field(jobs, label).fill(localDate);
      await rows.first().waitFor();
    }
    await field(jobs, "Код задания").fill(part);
    await rows.first().waitFor();
    assert.equal(await rows.count(), 1);
    await a.reload();
    await rows.first().waitFor();
    assert.equal((await id()).slice(0, 7).toUpperCase(), part);
    await shots("jobs");
    await field(jobs, "Запуск с").fill("2040-01-01");
    await jobs.getByRole("alert").waitFor();
    await button(jobs, "Сбросить фильтры").click();
    await rows.first().waitFor();
    assert.equal(a.url(), root);
    assert.equal(await id(), first);
    await field(jobs, "Код задания").fill(
      "ffffffff-ffff-ffff-ffff-ffffffffffff",
    );
    await jobs.getByText(/совпадений нет/i).waitFor();
    await a.goto(root + "?filter=processing");
    assert.equal(await field(jobs, "Состояние").inputValue(), "processing");
    console.log(
      "PASS filters, dates, validation, paging, reload, reset, no match and overview link",
    );

    await button(a, "Роли").click();
    const dialog = a.getByRole("dialog");
    const create = async (login) => {
      await button(a, "Создать учётную запись").click();
      await field(dialog, "Логин").fill(login);
      await dialog
        .getByRole("checkbox", { name: "Оператор", exact: true })
        .check();
      await dialog
        .getByRole("checkbox", { name: "Эксперт", exact: true })
        .check();
      assert.equal(
        await dialog.locator(".grant-summary .role-name").count(),
        2,
      );
      assert(await button(dialog, "Создать").isDisabled());
    };
    await a.locator(".staff li").first().waitFor();
    await shots("accounts");
    await shots(
      "create",
      () => create("irina.sokolova"),
      async () => {
        await button(dialog, "Отмена").click();
        await dialog.waitFor({ state: "hidden" });
      },
    );
    const user = "ui." + randomUUID().slice(0, 8);
    await create("ADMIN");
    await button(dialog, "Сгенерировать").click();
    const temp = await field(dialog, "Временный пароль").inputValue();
    assert(temp.length >= 16);
    await button(dialog, "Создать").click();
    await dialog.getByText(/логин уже занят/).waitFor();
    await field(dialog, "Логин").fill(user);
    await button(dialog, "Создать").click();
    const cmd = (label) => button(a, label + " " + user);
    await cmd("Заблокировать").waitFor();
    const u = await page(),
      permanent = randomUUID();
    await fillLogin(u, user, temp);
    await button(u, "Сменить пароль").waitFor();
    assert.equal(await u.inputValue("[name=password]"), "");
    assert.deepEqual((await api(u, "/auth/me")).projects, []);
    await api(u, "/documents", 403);
    await u.fill("[name=password]", temp);
    await button(u, "Сменить пароль").click();
    await u.getByText(/отличный от прежнего/).waitFor();
    await u.fill("[name=password]", permanent);
    await button(u, "Сменить пароль").click();
    await button(u, "Войти").waitFor();
    await api(u, "/auth/me", 401);
    await fillLogin(u, user, permanent);
    await u.locator(".current-roles").waitFor();
    assert.deepEqual((await api(u, "/auth/me")).projects[0].roles, [
      "expert",
      "operator",
    ]);
    await api(u, "/admin/jobs", 403);
    await api(u, "/users", 403);
    console.log(
      "PASS create with two roles, duplicate, first login, mandatory password change, permissions",
    );
    const change = async (label, prep) => {
      await cmd(label).click();
      if (prep) await prep();
      await button(dialog, label).click();
      await dialog.waitFor({ state: "hidden" });
    };
    await change("Заблокировать");
    await api(u, "/auth/me", 401);
    await api(u, "/auth/login", 401, { login: user, password: permanent });
    await change("Разблокировать");
    await api(u, "/auth/me", 401);
    await fillLogin(u, user, permanent);
    await u.locator(".current-roles").waitFor();
    for (let i = 0; i < 5; i++)
      await api(u, "/auth/login", 401, { login: user, password: randomUUID() });
    await api(u, "/auth/login", 401, { login: user, password: permanent });
    await a.reload();
    await change("Разблокировать");
    await fillLogin(u, user, permanent);
    await u.locator(".current-roles").waitFor();
    console.log(
      "PASS automatic lock after five failures and administrator unlock",
    );
    const next = randomUUID();
    await change("Сбросить пароль", () =>
      field(dialog, "Временный пароль").fill(next),
    );
    await api(u, "/auth/me", 401);
    await api(u, "/auth/login", 401, { login: user, password: permanent });
    await fillLogin(u, user, next);
    await button(u, "Сменить пароль").waitFor();
    await change("Заблокировать");
    await api(u, "/auth/me", 401);
    const search = field(a, "Поиск по логину");
    await search.fill(user);
    const remove = cmd("Удалить учётную запись");
    await remove.click();
    const login = field(dialog, "Для удаления введите логин");
    await login.fill("wrong");
    assert(await button(dialog, "Удалить").isDisabled());
    await button(dialog, "Отмена").click();
    await dialog.waitFor({ state: "hidden" });
    await remove.click();
    await login.fill(user);
    await button(dialog, "Удалить").click();
    await a.getByText(/Совпадений нет. Измените логин/).waitFor();
    await a.reload();
    await a.locator(".staff li").first().waitFor();
    assert.equal(await remove.count(), 0);
    assert.equal(await cmd("Изменить роли").count(), 0);
    assert.equal(await button(a, "Удалить учётную запись admin").count(), 0);
    console.log(
      "PASS login search, cancel, wrong confirmation, delete blocked QA account and reload, no self-delete",
    );
    assert.deepEqual(errors, []);
    console.log(
      "PASS block, unblock, reset, session revocation, former password denied, new temporary password requires change",
    );
  } finally {
    await browser.close();
  }
})();
