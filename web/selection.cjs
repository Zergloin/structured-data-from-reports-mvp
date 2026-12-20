/* Requires the isolated QA dataset after browser.cjs (two versions of WP-17). */
const { chromium } = require("playwright");
const assert = require("node:assert/strict");
assert.equal(process.env.SEED_PROFILE, "test");
(async () => {
  const b = await chromium.launch();
  try {
    const p = await b.newPage({ ignoreHTTPSErrors: true, locale: "ru-RU" });
    p.setDefaultTimeout(15500);
    const click = (name) =>
      p.getByRole("button", { name, exact: true }).first().click();
    const get = async (path, project = "PR-024", expected = 200) => {
      const res = await p.request.get("https://localhost/api" + path, {
        headers: { "X-Project": project },
      });
      assert.equal(res.status(), expected, path);
      return res.json();
    };
    async function login(name) {
      await p.goto("https://localhost/projects/PR-024/overview");
      if (await p.locator("main").count()) await click("Выйти");
      await p.fill("[name=login]", name);
      await p.fill("[name=password]", process.env.DEMO_PASSWORD);
      await p.click("[type=submit]");
      await p.locator(".current-roles").waitFor();
      if (await p.locator("header select").count())
        await p.locator("header select").selectOption("PR-024");
    }
    await login("consumer");
    const rec = (await get("/records")).find((r) => r.version_no > 1);
    const history = await get("/records/" + rec.record_id + "/versions");
    assert.equal(history[0].id, rec.id);
    const foreign = await get(
      "/records/" + rec.record_id + "/versions",
      "PR-025",
      200,
    );
    assert.deepEqual(foreign, []);
    await p.goto(
      "https://localhost/projects/PR-024/records?history=" + rec.record_id,
    );
    await p
      .getByLabel("Версия " + history[1].version_no, { exact: true })
      .check();
    await p
      .getByLabel("Версия " + history[0].version_no, { exact: true })
      .check();
    await p.getByLabel("Месяц", { exact: true }).selectOption("01");
    await p
      .getByText(/совпадений нет/i)
      .first()
      .waitFor();
    await p.locator(".chosen-toggle").click();
    assert.equal(await p.locator(".chosen-version").count(), 2);
    await click("Убрать из выбора 2");
    const response = p.waitForResponse(
      (r) => r.request().method() === "POST" && r.url().endsWith("/exports"),
    );
    await click("Подготовить выгрузку");
    const post = await response;
    assert.deepEqual(post.request().postDataJSON().record_version_ids, [
      history[1].id,
    ]);
    const ep = "/exports/" + (await post.json()).export_id;
    await p.getByRole("button", { name: "Скачать CSV" }).waitFor();
    assert.deepEqual(
      (await get(ep)).records.map((r) => r.id),
      [history[1].id],
    );
    assert.deepEqual(
      (await get(ep + "/file?format=json")).records.map((r) => r.id),
      [history[1].id],
    );
    console.log(
      "PASS filtered historical selection, removal, exact ID in POST, snapshot and JSON",
    );
    await click("Выйти");
    await p.locator("[name=login]").waitFor();
    await login("analyst");
    assert.deepEqual(
      await get("/records/" + rec.record_id + "/versions", "PR-025"),
      [],
    );
    await click("Выйти");
    await p.locator("[name=login]").waitFor();
    await login("expert");
    await get(
      "/documents/" + history[0].document_version_id + "/flow",
      "PR-025",
      404,
    );
    const flow = await get(
      "/documents/" + history[0].document_version_id + "/flow",
    );
    assert(!("accepted" in flow));
    assert(flow.drafts.every((d) => "entity_key" in d));
    assert((await get("/drafts")).every((d) => !("record_id" in d)));
    console.log(
      "PASS foreign document and history denied, expert limited to drafts",
    );
  } finally {
    await b.close();
  }
})();
