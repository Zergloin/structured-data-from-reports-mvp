const live = process.argv.includes("--live");
const { chromium } = require("playwright");
const assert = require("node:assert");
const { execFileSync } = require("node:child_process");
const sample = execFileSync("python3", [
  "-c",
  `import io,zipfile,sys
b=io.BytesIO()
with zipfile.ZipFile(b,'w') as z:
 z.writestr('[Content_Types].xml','<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>')
 z.writestr('_rels/.rels','<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>')
 z.writestr('word/document.xml','<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>В сентябре 2026 года по проекту PR-024, работа WP-17, исполнитель EMP-07 завершил 12 задач. На октябрь запланировано 4 задачи.</w:t></w:r></w:p></w:body></w:document>')
sys.stdout.buffer.write(b.getvalue())`,
]);
(async () => {
  const b = await chromium.launch();
  try {
    console.log("Chromium", b.version());
    const ctx = await b.newContext({
      ignoreHTTPSErrors: true,
      locale: "ru-RU",
      viewport: { width: 1440, height: 900 },
    });
    const p = await ctx.newPage();
    p.setDefaultTimeout(16000);
    p.on("pageerror", (e) => console.log("pageerror", e.message));
    p.on("response", (r) => {
      if (r.status() >= 400) console.log(r.status(), r.url());
    });
    const btn = (name, page = p) =>
      page.getByRole("button", { name, exact: true }).first();
    const click = async (name, page = p) => btn(name, page).click();
    const visible = async (text) =>
      p.getByText(text, { exact: false }).first().waitFor();
    const login = async (name) => {
      if (await p.locator("main").count()) await click("Выйти");
      await p.locator("[name=login]").fill(name);
      await p.locator("[name=password]").fill(process.env.DEMO_PASSWORD);
      await click("Войти");
      await p.locator("main").waitFor();
      await click(
        {
          analyst: "Схемы",
          operator: "Документы",
          consumer: "Реестр",
          expert: "Проверка",
          admin: "Управление",
        }[name],
      );
      console.log("login", name);
    };
    const shots = async (name) => {
      for (const dark of [false, true]) {
        await p.setViewportSize(
          dark ? { width: 1366, height: 768 } : { width: 1440, height: 900 },
        );
        if (dark) await click("Тёмная тема");
        await p.waitForTimeout(300);
        assert(
          await p.evaluate(
            () => document.documentElement.scrollWidth <= innerWidth,
          ),
        );
        if (name === "03-review") {
          for (const sel of [".paper", ".field input"]) {
            const box = await p.locator(sel).first().boundingBox();
            assert(box.y + box.height < 768);
          }
        }
        await p.screenshot({
          path: "/screens/" + name + (dark ? "-dark" : "-light") + ".png",
          animations: "disabled",
        });
      }
      await click("Светлая тема");
      console.log("PASS", name);
    };
    try {
      await p.goto("https://localhost");
      if (live) {
        await login("operator");
        await p.locator(".report-list tbody .link").first().click();
        await visible("LiteLLM");
        const picker = p.getByLabel("Модель извлечения");
        assert.equal(await picker.inputValue(), "local/qwen3.8-27b");
        const alternate = "local/qwen3.8-flash-next";
        await picker.selectOption(alternate);
        await click("← К списку документов");
        await p.locator("[type=file]").setInputFiles({
          name: "Сентябрь LiteLLM.docx",
          mimeType:
            "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
          buffer: sample,
        });
        await click("Зарегистрировать файл");
        await visible("Файл зарегистрирован");
        const req = p.waitForResponse(
          (r) => r.request().method() === "POST" && r.url().endsWith("/jobs"),
        );
        await click("Запустить извлечение");
        const res = await req;
        assert.equal(res.request().postDataJSON().model, alternate);
        const job = await res.json();
        console.log("job", job.job_id);
        const row = p
          .locator("tr")
          .filter({ hasText: job.job_id.slice(0, 7).toUpperCase() });
        await row
          .getByText("Завершено", { exact: true })
          .waitFor({ timeout: 95000 });
        await row.getByText(alternate).waitFor();
        await row.getByText("Черновиков · 1").waitFor();
        await shots("live-documents");
        await login("expert");
        await p
          .locator("tr")
          .filter({ hasText: alternate })
          .first()
          .getByRole("button", { name: "Открыть черновик" })
          .click();
        await visible("На октябрь");
        assert.equal(
          await p
            .getByLabel("Завершённые задачи", { exact: true })
            .inputValue(),
          "12",
        );
        assert.equal(
          await p.getByLabel("Трудозатраты", { exact: true }).inputValue(),
          "",
        );
        await visible(alternate);
        await shots("live-review");
        await p.getByText("Уточнить условия извлечения").click();
        assert.equal(await picker.inputValue(), "local/qwen3.8-27b");
        await picker.selectOption(alternate);
        console.log(
          "PASS real LiteLLM operator, explicit choice, 12 actual vs 4 planned, missing hours, expert picker",
        );
        return;
      }
      await login("analyst");
      await visible("Демо · синтетическая модель");
      await visible("Завершённые задачи");
      await shots("01-schema");
      await click("Опубликовать версию");
      await visible("Версия опубликована");
      await click("Реестр");
      await visible("История версии");
      await shots("04-analyst");
      await login("operator");
      await p.locator("[type=file]").setInputFiles({
        name: "Сентябрь.docx",
        mimeType:
          "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        buffer: sample,
      });
      await click("Зарегистрировать файл");
      await visible("Файл зарегистрирован");
      await shots("02-documents");
      const req = p.waitForResponse(
        (r) => r.request().method() === "POST" && r.url().endsWith("/jobs"),
      );
      await click("Запустить извлечение");
      const job = await (await req).json();
      const row = p
        .locator("tr")
        .filter({ hasText: job.job_id.slice(0, 7).toUpperCase() });
      await row.getByText("Завершено", { exact: true }).waitFor();
      await login("expert");
      await click("Открыть черновик");
      await visible("На октябрь");
      const tasks = p.getByLabel("Завершённые задачи", { exact: true });
      assert.equal(await tasks.inputValue(), "4");
      await shots("03-review");
      const other = await ctx.newPage();
      other.setDefaultTimeout(7000);
      other.on("pageerror", (e) => console.log(e.message));
      await other.goto("https://localhost");
      await click("Проверка", other);
      await click("Открыть черновик", other);
      await other.getByLabel("Причина правки или отклонения").waitFor();
      await tasks.fill("12");
      await p
        .getByLabel("Причина правки или отклонения")
        .fill("Отделён план октября");
      await other.getByLabel("Завершённые задачи", { exact: true }).fill("11");
      await other
        .getByLabel("Причина правки или отклонения")
        .fill("Параллельная проверка");
      await click("Сохранить черновик", other);
      await other.getByText(/Редакция 2/).waitFor();
      await other.close();
      await click("Сохранить черновик");
      await visible("Конфликт редакций");
      assert.equal(await tasks.inputValue(), "12");
      await click("Перенести мою правку");
      await click("Сохранить черновик");
      await visible("Редакция 3");
      await click("К списку черновиков");
      await click("Открыть черновик");
      assert.equal(await tasks.inputValue(), "12");
      assert(await btn("Принять в реестр").isDisabled());
      const editorField = await tasks.elementHandle();
      const decisions = () =>
        p
          .locator(".decisions button")
          .evaluateAll((buttons) =>
            buttons.map((b) => [
              b.offsetLeft,
              b.offsetTop,
              b.offsetWidth,
              b.offsetHeight,
            ]),
          );
      const initial = await decisions();
      assert.equal(initial.length, 4);
      await click("Подтвердить значение");
      await visible("Подтверждено");
      assert.deepStrictEqual(await decisions(), initial);
      await click("Подтвердить отсутствие");
      await visible("Отсутствие подтверждено");
      assert.deepStrictEqual(await decisions(), initial);
      assert(await editorField.evaluate((el) => el.isConnected));
      console.log("PASS review form retained, decision buttons stable");
      await click("Принять в реестр");
      await visible("Принято");
      console.log("PASS conflict, rebase, reopen, decisions, accept");
      await login("consumer");
      await p.locator("td input").first().check();
      await p.locator("td input").nth(1).check();
      await click("Сравнить версии");
      await visible("Сравнение версий");
      await shots("04-consumer");
      await click("История версии");
      await visible("История REC-");
      await click("Подготовить выгрузку");
      await btn("Просмотреть CSV").waitFor();
      await click("Передать в аналитику");
      await visible("Доставка не подтверждена");
      await shots("05-export");
      await click("Просмотреть CSV");
      await p.locator("pre").waitFor();
      await click("К снимку выгрузки");
      await click("Вернуться в реестр");
      await click("Выгрузки");
      await visible("Доставка не подтверждена");
      await login("consumer");
      await click("Выгрузки");
      await visible("Доставка не подтверждена");
      assert(await btn("Передать в аналитику").isDisabled());
      await click("Проверить доставку");
      await visible("Доставлено");
      console.log("PASS unknown after CSV, registry, re-login, reconcile");
      await login("admin");
      await visible("История попыток");
      await shots("06-admin");
      await click("Роли");
      await visible("guest");
      await click("Подключения");
      await click("Проверить");
      await visible("Доступно");
      await click("Тёмная тема");
      await p.reload();
      await p
        .locator('button[aria-label="Тёмная тема"][aria-pressed=true]')
        .waitFor();
      console.log("PASS role list, connection test and persistence");
    } catch (e) {
      console.error((await p.locator("body").innerText()).slice(0, 950));
      throw e;
    }
  } finally {
    await b.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
