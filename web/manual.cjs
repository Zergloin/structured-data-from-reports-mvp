// Isolated two-project test only, requires ANALYTICS_MODE=lost and RECONCILE=0.
const { chromium } = require("playwright");
const assert = require("node:assert/strict");
assert.equal(process.env.SEED_PROFILE, "test");
const root = "https://localhost/projects/PR-024/";
const button = (p, name) => p.getByRole("button", { name, exact: true });
async function api(p, path, status = 200, body, project = "PR-024") {
  const result = await p.evaluate(
    async ({ path, body, project }) => {
      const me = await (await fetch("/api/auth/me")).json();
      const response = await fetch("/api" + path, {
        method: body ? "POST" : "GET",
        headers: {
          "X-Project": project,
          "Content-Type": "application/json",
          "X-CSRF-Token": me.csrf,
          "Idempotency-Key": crypto.randomUUID(),
        },
        body: JSON.stringify(body),
      });
      return { status: response.status, data: await response.json() };
    },
    { path, body, project },
  );
  assert.equal(
    result.status,
    status,
    project + " " + path + " " + result.status,
  );
  return result.data;
}
(async () => {
  const b = await chromium.launch();
  try {
    const errors = [];
    async function login(name) {
      const p = await b.newPage({
        ignoreHTTPSErrors: true,
        locale: "ru-RU",
        viewport: { width: 1366, height: 768 },
      });
      p.setDefaultTimeout(16000);
      p.on("pageerror", (e) => errors.push(e.message));
      await p.goto(root + "overview");
      await p.fill("[name=login]", name);
      await p.fill("[name=password]", process.env.DEMO_PASSWORD);
      await p.click("[type=submit]");
      await p.locator(".current-roles").waitFor();
      const me = await api(p, "/auth/me");
      assert.equal(me.mode, "demo");
      assert.equal(me.analytics, "lost");
      return p;
    }
    const c = await login("consumer"),
      a = await login("admin");
    const [record] = await api(c, "/records");
    const { export_id: id } = await api(c, "/exports", 202, {
      record_version_ids: [record.id],
    });
    const path = "/exports/" + id;
    await api(c, "/delivery-tasks", 403);
    await api(a, path, 403);
    await api(a, path + "/file", 403);
    await api(a, path + "/deliveries", 403, {});
    await c.goto(root + "exports/" + id);
    const send = button(c, "Передать в аналитику");
    await send.click();
    await c.getByText("Доставка не подтверждена", { exact: true }).waitFor();
    assert(await send.isDisabled());
    const first = await api(c, path);
    assert.equal(first.can_reconcile, false, "Set RECONCILE=0 on the QA API");
    assert.equal(first.timeline[0].outcome, "unknown");
    await api(c, path + "/deliveries", 409, {});
    await api(c, path + "/reconcile", 409, {});
    const decision = {
      outcome: "accepted",
      attempt_no: 1,
      reason: "Проверено поступление по журналу имитатора",
    };
    await api(c, path + "/manual", 403, decision);
    await api(a, path + "/manual", 409, { ...decision, attempt_no: 2 });
    const tasks = await api(a, "/delivery-tasks");
    const task = tasks.find((t) => t.id === id);
    assert(task && task.payload_hash === first.payload_hash);
    for (const key of [
      "records",
      "selection",
      "object_key",
      "payload",
      "values",
    ])
      assert(!(key in task));
    const me = await api(a, "/auth/me");
    if (
      me.projects.some((p) => p.id === "PR-025" && p.roles.includes("admin"))
    ) {
      assert(
        !(await api(a, "/delivery-tasks", 200, undefined, "PR-025")).some(
          (t) => t.id === id,
        ),
      );
      await api(a, path + "/manual", 404, decision, "PR-025");
    } else await api(a, "/delivery-tasks", 403, undefined, "PR-025");
    console.log(
      "PASS technical scope, foreign and stale decisions denied, unknown retry blocked",
    );
    await a.goto(root + "admin?tab=jobs");
    const card = a.locator(".delivery-tasks details").filter({ hasText: id });
    const choose = async () => {
      await card.locator("summary").click();
      await button(card, "Начать сверку").click();
      assert(await button(card, "Получено").isDisabled());
      await card.getByLabel("Основание решения").fill(decision.reason);
    };
    await choose();
    for (const [width, height] of [
      [1366, 768],
      [1440, 900],
      [390, 844],
    ]) {
      await a.setViewportSize({ width, height });
      for (const dark of [false, true]) {
        await button(a, dark ? "Тёмная тема" : "Светлая тема").click();
        await a.waitForTimeout(240);
        assert(
          await a.evaluate(
            () => document.documentElement.scrollWidth <= innerWidth,
          ),
        );
        assert(await card.evaluate((el) => el.scrollWidth <= el.clientWidth));
        await a.screenshot({
          path:
            "/screens/manual/" +
            width +
            "x" +
            height +
            "/manual-" +
            (dark ? "dark" : "light") +
            ".png",
          animations: "disabled",
          fullPage: false,
        });
      }
    }
    await a.setViewportSize({ width: 1366, height: 768 });
    await button(card, "Не применено").click();
    await card.waitFor({ state: "detached" });
    await send.click();
    await c.getByText("Доставка не подтверждена", { exact: true }).waitFor();
    await api(a, path + "/manual", 409, decision);
    await choose();
    await button(card, "Получено").click();
    await c.getByText("Доставлено", { exact: true }).waitFor();
    assert(await send.isDisabled());
    const final = await api(c, path);
    assert.deepEqual(
      final.timeline.map((t) => [t.kind, t.outcome]),
      [
        ["manual", "accepted"],
        ["delivery", "unknown"],
        ["manual", "rejected"],
        ["delivery", "unknown"],
      ],
    );
    assert.equal(final.timeline[0].reason, decision.reason);
    assert.equal(final.attempts.length, 2);
    await api(c, path + "/deliveries", 409, {});
    assert.deepEqual(errors, []);
    console.log(
      "PASS manual UI 3 viewports, 2 themes, rejected then retry, accepted then blocked, complete timeline",
    );
  } finally {
    await b.close();
  }
})();
