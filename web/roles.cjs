// Isolated two-project test only. Change the dedicated fixture and restore it.
const { chromium } = require("playwright");
const assert = require("node:assert/strict");
assert.equal(process.env.SEED_PROFILE, "test");
const admin = "Системный администратор",
  analyst = "Аналитик",
  combined = "admin_analyst";
const main = "PR-024",
  other = "PR-025";
const root = "https://localhost";
(async () => {
  const b = await chromium.launch();
  const errors = [];
  const login = async (name) => {
    const p = await b.newPage({
      ignoreHTTPSErrors: true,
      locale: "ru-RU",
      viewport: { width: 1366, height: 768 },
    });
    p.setDefaultTimeout(12500);
    p.on("pageerror", (e) => errors.push(e.message));
    await p.goto(root);
    await p.fill("[name=login]", name);
    await p.fill("[name=password]", process.env.DEMO_PASSWORD);
    await p.click("[type=submit]");
    await p.locator(".current-roles").waitFor();
    return p;
  };
  const api = async (p, path, status = 200, body, method, project = main) => {
    const result = await p.evaluate(
      async ({ path, body, method, project }) => {
        const me = await (await fetch("/api/auth/me")).json();
        const r = await fetch("/api" + path, {
          method: method || (body ? "POST" : "GET"),
          headers: {
            "X-Project": project,
            "Content-Type": "application/json",
            "X-CSRF-Token": me.csrf,
            "Idempotency-Key": crypto.randomUUID(),
            "If-Match": "1",
          },
          body: JSON.stringify(body),
        });
        return { status: r.status, data: await r.json() };
      },
      { path, body, method, project },
    );
    assert.equal(
      result.status,
      status,
      method + " " + project + " " + path + " status " + result.status,
    );
    return result.data;
  };
  const btn = (p, name) => p.getByRole("button", { name, exact: true });
  const menu = async (p) => p.locator("nav button").allTextContents();
  const shot = (p, name) =>
    p.screenshot({
      path: "/screens/roles-" + name + ".png",
      animations: "disabled",
    });
  try {
    const a = await login("admin"),
      x = await login("expert"),
      u = await login(combined);
    const me = await api(a, "/auth/me");
    assert.equal(me.mode, "demo");
    assert.deepEqual(await menu(a), ["Обзор проекта", "Управление"]);
    assert.deepEqual(
      await a.locator(".current-roles .role-name").allTextContents(),
      [admin],
    );
    const schema = (await api(u, "/schemas"))[0],
      draft = (await api(x, "/drafts"))[0];
    const users = await api(a, "/users");
    const target = users.find((r) => r.login === combined);
    const assignments = "/users/" + target.id + "/roles";
    assert.deepEqual(target.roles, ["admin", "analyst"]);
    const full = [
      "Обзор проекта",
      "Работы",
      "Исполнители",
      "Схемы",
      "Реестр",
      "Управление",
    ];
    assert.deepEqual(await menu(u), full);
    assert.deepEqual(
      await u.locator(".current-roles .role-name").allTextContents(),
      [admin, analyst],
    );
    const session = (await api(u, "/auth/me")).session_id;
    await shot(u, "combined");
    for (const path of [
      "/records",
      "/schemas",
      "/performers",
      "/projects/PR-024/work-items",
    ])
      await api(a, path, 403);
    await api(a, "/schemas/" + schema.id + "/publish", 403, {});
    await api(a, "/projects/PR-024/work-items", 403, { name: "Недоступно" });
    const overview = await api(a, "/overview");
    assert(
      !("recent" in overview || "queue" in overview || "waiting" in overview),
    );
    const jobs = await api(a, "/jobs");
    const job = jobs.find(
      (j) => j.kind === "extraction" && j.status === "succeeded",
    );
    for (const j of [job, await api(a, "/jobs/" + job.id)])
      assert.deepEqual(Object.keys(j.result).sort(), [
        "draft_count",
        "unresolved_count",
      ]);
    for (const p of [a, u]) {
      for (const path of [
        "/documents",
        "/exports",
        "/drafts",
        "/drafts/" + draft.id,
      ])
        await api(p, path, 403);
      await api(p, "/drafts/" + draft.id + "/confirm", 403, {});
      const id = (await api(p, "/auth/me")).id;
      await api(
        p,
        "/users/" + id + "/roles",
        422,
        { roles: ["expert"] },
        "PUT",
      );
    }
    for (const path of ["/users", "/records", "/schemas", "/overview"])
      await api(u, path, 403, undefined, "GET", other);
    await api(
      u,
      "/users/" + me.id + "/roles",
      403,
      { roles: [] },
      "PUT",
      other,
    );
    assert.equal((await api(u, "/auth/me")).projects.length, 1);
    await api(u, "/users");
    await api(u, "/records");
    await btn(u, "Реестр").click();
    assert.equal(await btn(u, "Подготовить выгрузку").count(), 0);
    await btn(u, "Схемы").click();
    await btn(u, "Опубликовать версию").click();
    await u.getByText("Версия опубликована и доступна оператору").waitFor();
    console.log(
      "PASS admin scope and diagnostic summary, union, analyst publication, no acceptance, no self-edit or cross-project grants",
    );
    await btn(a, "Управление").click();
    await btn(a, "Роли").click();
    const edit = btn(a, "Изменить роли " + combined);
    await edit.waitFor();
    assert.equal(await btn(a, "Изменить роли admin").count(), 0);
    await shot(a, "staff");
    const dialog = a.getByRole("dialog"),
      save = btn(a, "Сохранить назначение");
    const box = (name) => dialog.getByRole("checkbox", { name, exact: true });
    const selected = () =>
      dialog.locator(".grant-summary .role-name").allTextContents();
    const toggle = async () => {
      const response = a.waitForResponse(
        (r) => r.url().endsWith(assignments) && r.request().method() === "PUT",
      );
      await save.click();
      assert.equal((await response).status(), 200);
      await dialog.waitFor({ state: "hidden" });
    };
    await edit.click();
    assert.equal(await dialog.getByRole("checkbox").count(), 5);
    assert(await save.isDisabled());
    await box("Эксперт").check();
    await box("Эксперт").uncheck();
    assert(await save.isDisabled());
    await btn(a, "Отмена").click();
    await dialog.waitFor({ state: "hidden" });
    await edit.click();
    await shot(a, "assign");
    await a.setViewportSize({ width: 390, height: 844 });
    assert(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth));
    await shot(a, "mobile");
    await a.setViewportSize({ width: 1366, height: 768 });
    await box(analyst).uncheck();
    await box(admin).uncheck();
    await btn(a, "Отозвать доступ").waitFor();
    await box(admin).check();
    assert.deepEqual(await selected(), [admin]);
    try {
      await toggle();
      await api(u, "/schemas", 403);
      await api(u, "/users");
      await u.locator("nav").getByText("Схемы").waitFor({ state: "detached" });
      assert.deepEqual(await menu(u), ["Обзор проекта", "Управление"]);
      await u.getByRole("heading", { name: "Обзор проекта" }).waitFor();
      await api(
        a,
        assignments,
        409,
        { roles: ["admin", "expert"], previous: ["admin", "analyst"] },
        "PUT",
      );
      await edit.click();
      assert.deepEqual(await selected(), [admin]);
      await box(analyst).check();
      assert.deepEqual(await selected(), [admin, analyst]);
      await toggle();
      await btn(u, "Схемы").waitFor();
      assert.deepEqual(await menu(u), full);
      assert.equal((await api(u, "/auth/me")).session_id, session);
      await api(u, "/schemas");
      assert.deepEqual(errors, []);
      console.log(
        "PASS current roles, preview and cancel, concurrent conflict, immediate revoke, automatic menu refresh and grant in same session",
      );
    } finally {
      const now = (await api(a, "/users")).find((r) => r.id === target.id);
      if (now.roles.join() !== "admin,analyst")
        await api(a, assignments, 200, { roles: target.roles }, "PUT");
    }
  } finally {
    await b.close();
  }
})();
