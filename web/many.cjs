// Final QA test only. Uses normal publication, extraction and review endpoints.
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { execFileSync } = require("node:child_process");
const { chromium } = require("playwright");
assert.equal(process.env.SEED_PROFILE, "test");
const root = "https://localhost";
const project = "PR-024";

async function session(browser, login) {
  const context = await browser.newContext({
    ignoreHTTPSErrors: true,
    viewport: { width: 1366, height: 768 },
    locale: "ru-RU",
  });
  let csrf = "";
  async function api(
    path,
    { method = "GET", status = 200, n, data, multipart } = {},
  ) {
    const response = await context.request.fetch(root + "/api" + path, {
      method,
      headers: {
        Origin: root,
        "X-Project": project,
        "X-CSRF-Token": csrf,
        "Idempotency-Key": randomUUID(),
        ...(n ? { "If-Match": String(n) } : {}),
      },
      data,
      multipart,
    });
    const result = await response.json();
    assert.equal(
      response.status(),
      status,
      method + " " + path + " " + (result.message || response.status()),
    );
    return result;
  }
  csrf = (
    await api("/auth/login", {
      method: "POST",
      data: { login, password: process.env.DEMO_PASSWORD },
    })
  ).csrf;
  const me = await api("/auth/me");
  assert.equal(me.mode, "demo");
  assert.deepEqual(
    me.projects.map((p) => p.id),
    [project, "PR-025"],
  );
  return { context, api };
}

// Produce a two-paragraph fixture in memory. The demo adapter proposes only completed_tasks.
function report() {
  return execFileSync("python3", [
    "-c",
    `import io,zipfile,sys
buf=io.BytesIO()
with zipfile.ZipFile(buf,"w") as z:
 z.writestr("[Content_Types].xml",'<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>')
 z.writestr("_rels/.rels",'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>')
 body=''.join(f'<w:p><w:r><w:t>За {period} по проекту PR-024, работа WP-17, исполнитель EMP-07 завершил {count} задач.</w:t></w:r></w:p>' for period,count in [('2026-10',0),('2026-11',7)])
 z.writestr("word/document.xml",'<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>'+body+'</w:body></w:document>')
sys.stdout.buffer.write(buf.getvalue())`,
  ]);
}

// Restore the prior definitions immediately. Published versions remain immutable.
async function publishFixture(api) {
  const all = await api("/schemas");
  const before = all[0],
    prior = all.find((s) => s.status === "published");
  assert.equal(before.status, "draft");
  assert(prior);
  const task = prior.definition.fields.find(
    (f) => f.field_id === "completed_tasks",
  );
  assert(task && task.datatype === "integer");
  const fields = [
    task,
    ...Array.from({ length: 49 }, (_, i) => ({
      field_id: "qa_check_" + (i + 2),
      field_version: 1,
      title: "Контрольное значение " + (i + 2),
      description: "Проверка длинной формы эксперта",
      datatype: "integer",
      unit: "шт.",
      precision: 0,
      minimum: 0,
      required: false,
    })),
  ];
  const save = (draft, fields) =>
    api("/schemas/" + draft.id, {
      method: "PATCH",
      data: { fields },
      n: draft.revision,
    });
  const publish = async (draft, fields) => {
    const saved = await save(draft, fields);
    return api("/schemas/" + draft.id + "/publish", {
      method: "POST",
      status: 201,
      data: {},
      n: saved.revision,
    });
  };
  const draft = async () => (await api("/schemas"))[0];
  await api("/schemas/" + before.id, {
    method: "PATCH",
    data: { fields: [...fields, { ...fields[49], field_id: "qa_check_51" }] },
    n: before.revision,
    status: 422,
  });
  try {
    await publish(before, fields);
  } finally {
    const current = await draft();
    if (current.id !== before.id)
      await publish(current, prior.definition.fields);
    const last = await draft();
    if (
      JSON.stringify(last.definition.fields) !==
      JSON.stringify(before.definition.fields)
    )
      await save(last, before.definition.fields);
  }
  const schemas = await api("/schemas");
  assert.deepEqual(schemas[0].definition, before.definition);
  assert.deepEqual(schemas[1].definition, prior.definition);
  assert.equal(
    schemas.find((s) => s.id === before.id).definition.fields.length,
    50,
  );
  console.log(
    "PASS 51 fields refused, 50 published, previous published and draft definitions restored",
  );
  return before.id;
}

(async () => {
  const b = await chromium.launch();
  try {
    const { api: a } = await session(b, "analyst"),
      { api: o } = await session(b, "operator"),
      { api: x, context } = await session(b, "expert");
    const schema = await publishFixture(a);
    const { document_version_id: doc } = await o("/documents", {
      method: "POST",
      status: 201,
      multipart: {
        period: "2026-11",
        file: {
          name: "Сводка для расширенной проверки.docx",
          mimeType:
            "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
          buffer: report(),
        },
      },
    });
    const flow = "/documents/" + doc + "/flow";
    assert.equal((await o(flow)).runs.length, 0);
    const { job_id: job } = await o("/jobs", {
      method: "POST",
      status: 202,
      data: { schema_version_id: schema, document_version_id: doc },
    });
    let run;
    for (let i = 0; i < 90; i++) {
      run = await o("/jobs/" + job);
      if (["succeeded", "failed"].includes(run.status)) break;
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
    assert.equal(run.status, "succeeded");
    const operator = await o(flow);
    assert.equal(operator.drafts.length, 2);
    assert(!("accepted" in operator));
    assert(operator.drafts.every((d) => !("entity_key" in d)));
    const drafts = (await x("/drafts")).filter((d) => d.job_id === job);
    assert.equal(drafts.length, 2);
    assert(
      drafts.every(
        (d) => d.total === 50 && d.checked === 0 && !("record_version_id" in d),
      ),
    );
    const p = await context.newPage();
    const errors = [];
    p.on("pageerror", (e) => errors.push(e.message));
    p.setDefaultTimeout(15000);
    const button = (name) => p.getByRole("button", { name, exact: true });
    const filters = new URLSearchParams({
      doc,
      job,
      work: "WP-17",
      performer: "EMP-07",
      state: "awaiting_review",
    });
    const route = root + "/projects/" + project + "/review";
    await p.goto(route + "?" + filters);
    await button("Открыть черновик").nth(1).waitFor();
    assert.equal(await button("Открыть черновик").count(), 2);
    await button("Открыть черновик").first().click();
    const first = drafts[0].id,
      second = drafts[1].id;
    const jump = p.getByLabel("Непроверенные поля", { exact: true });
    await jump.waitFor();
    assert.equal(p.url(), route + "/" + first + "?" + filters);
    assert.equal(await p.locator(".review-fields .field").count(), 50);
    assert(await button("Принять в реестр").isDisabled());
    const input = p.locator("#indicator-qa_check_50");
    await jump.press("End");
    await p.waitForSelector("#indicator-qa_check_50:focus");
    const last = p.locator(".review-fields .field").last();
    await last.getByRole("button", { name: "Подтвердить отсутствие" }).click();
    await p.getByText("Проверено 1 из 50", { exact: true }).waitFor();
    assert.equal(
      (await x("/drafts/" + first)).decisions.qa_check_50.decision,
      "missing_verified",
    );
    await button("К следующему полю").press("Enter");
    await p.waitForSelector("#indicator-completed_tasks:focus");
    await jump.press("End");
    await p.waitForSelector("#indicator-qa_check_49:focus");
    await p.locator("#indicator-qa_check_49").fill("3,5");
    await p.getByText("Введите целое число.", { exact: true }).waitFor();
    await p
      .getByLabel("Причина правки или отклонения")
      .fill("Проверка целочисленного значения");
    await button("Сохранить черновик").click();
    assert.equal((await x("/drafts/" + first)).revision, 1);
    await p.locator("#indicator-qa_check_49").fill("");
    await button("Сохранить черновик").click();
    await p
      .getByText(/Редакция 2/)
      .first()
      .waitFor();
    assert.equal((await x("/drafts/" + first)).revision, 2);
    console.log(
      "PASS keyboard jump, wrap, missing decision, integer validation, saved correction",
    );
    for (const [width, height] of [
      [1366, 768],
      [1440, 900],
      [390, 844],
    ]) {
      await p.setViewportSize({ width, height });
      for (const theme of ["Светлая", "Тёмная"]) {
        await button(theme + " тема").click();
        await input.focus();
        await p.waitForTimeout(200);
        const dims = await p.evaluate(() => {
          const fields = document.querySelector(".review-fields");
          const actions = document
            .querySelector(".review-actions")
            .getBoundingClientRect();
          return [
            document.documentElement.scrollWidth <= innerWidth,
            fields.scrollHeight > fields.clientHeight,
            fields.scrollTop > 0,
            actions.height > 0,
            actions.bottom -
              document.querySelector(".review-jump").getBoundingClientRect()
                .top,
          ];
        });
        assert(
          dims.slice(0, 4).every(Boolean),
          JSON.stringify({ width, height, dims }),
        );
        if (width >= 1366)
          assert(dims[4] <= height, JSON.stringify({ width, height, dims }));
      }
    }
    console.log(
      "PASS 50-field form, 3 sizes, both themes, scroll and action area",
    );
    await p.setViewportSize({ width: 1366, height: 768 });
    await p
      .getByLabel("Причина правки или отклонения")
      .fill("Сводка не содержит детализации для полной проверки");
    await button("Отклонить").click();
    await button("Следующий черновик").click();
    await p.waitForURL(route + "/" + second + "?" + filters);
    await jump.waitFor();
    await button("К списку черновиков").click();
    await p.waitForURL(route + "?" + filters);
    await button("Открыть черновик").first().waitFor();
    assert.equal(await button("Открыть черновик").count(), 1);
    await p.getByRole("button", { name: /^Завершённые/ }).click();
    await p.getByRole("combobox", { name: "Решение" }).selectOption("rejected");
    await p
      .locator(".queue tbody tr")
      .filter({ hasText: first.slice(0, 7).toUpperCase() })
      .waitFor();
    assert.deepEqual(errors, []);
    console.log(
      "PASS filtered next, queue return and completed rejection, no page errors",
    );
  } finally {
    await b.close();
  }
})();
