// Run only against the isolated test/demo compose profiles.
const { chromium } = require("playwright"),
  assert = require("node:assert/strict");
const demo = process.argv.includes("--demo");
assert.equal(process.env.SEED_PROFILE, demo ? "demo" : "test");
const origin = demo ? "https://127.0.0.1:8443" : "https://localhost";
const base = origin + "/projects/PR-024/";
const failures = [];
const desktop = [1366, 768],
  wide = [1440, 900],
  mobile = [390, 844],
  small = [320, 640];
const accounts = demo
  ? ["admin_analyst", "report_demo"]
  : ["admin", "operator", "expert", "analyst", "consumer"];
(async () => {
  const b = await chromium.launch({
    ignoreDefaultArgs: ["--hide-scrollbars"],
    args: demo
      ? ["--host-resolver-rules=MAP 127.0.0.1:8443 127.0.0.1:443"]
      : [],
  });
  let count = 0;
  try {
    for (const login of accounts) {
      const p = await b.newPage({
        ignoreHTTPSErrors: true,
        locale: "ru-RU",
        timezoneId: "Europe/Moscow",
      });
      p.on("pageerror", (err) => failures.push(err.message));
      p.setDefaultTimeout(7500);
      const el = (s) => p.locator(s).first();
      const visit = async (path, ready) => {
        await p.goto(base + path);
        await el(ready).waitFor();
        await p.waitForTimeout(140);
      };
      await p.goto(base + "overview");
      await p.fill("[name=login]", login);
      await p.fill("[name=password]", process.env.DEMO_PASSWORD);
      await p.click("[type=submit]");
      await el(".current-roles").waitFor();
      let active = false;
      p.on("request", (r) => {
        if (active && !["GET", "HEAD"].includes(r.method()))
          failures.push("Mutation " + r.method());
      });
      const tour = async (
        id,
        [width, height],
        expected,
        shot,
        theme = "light",
      ) => {
        await p.setViewportSize({ width, height });
        await p.click(
          '.theme-picker button[aria-label="' +
            (theme === "dark" ? "Тёмная" : "Светлая") +
            ' тема"]',
        );
        await p.waitForTimeout(180);
        const before = p.url();
        const trigger = p.getByRole("button", {
          name: "Знакомство с интерфейсом",
        });
        await trigger.scrollIntoViewIfNeeded();
        const pos = () =>
          p.evaluate(() => [
            scrollY,
            document.querySelector(".shell").scrollTop,
          ]);
        const start = await pos();
        active = true;
        await trigger.click();
        const titles = [];
        for (let i = 0; i < 20; i++) {
          await el(".tour-card").waitFor();
          const t = await el(".tour-card h2").innerText();
          titles.push(t);
          const issues = await p.evaluate(() => {
            const card = document.querySelector(".tour-card"),
              ring = document.querySelector(".tour-ring");
            const a = card.getBoundingClientRect(),
              r = ring.getBoundingClientRect(),
              bad = [];
            if (
              a.top < 0 ||
              a.bottom > innerHeight + 1 ||
              a.left < 0 ||
              a.right > innerWidth + 1 ||
              card.scrollWidth > card.clientWidth + 1 ||
              card.scrollHeight > card.clientHeight + 1
            )
              bad.push(
                "card " +
                  JSON.stringify([
                    a.x,
                    a.y,
                    a.width,
                    a.height,
                    card.scrollHeight,
                  ]),
              );
            if (
              r.bottom < 12 ||
              r.top > innerHeight - 12 ||
              r.left >= innerWidth ||
              r.top < -6 ||
              r.bottom > innerHeight + 6
            )
              bad.push("ring " + JSON.stringify([r.x, r.y, r.width, r.height]));
            if (
              r.x < a.right &&
              r.right > a.left &&
              r.top < a.bottom &&
              r.bottom > a.top
            )
              bad.push("overlap");
            if (
              document.documentElement.scrollWidth > innerWidth ||
              document.querySelector("header").scrollWidth >
                document.querySelector("header").clientWidth + 1
            )
              bad.push("overflow");
            if (!card.contains(document.activeElement)) bad.push("focus");
            return bad;
          });
          if (issues.length) failures.push([login, id, width, t, issues]);
          if (t === shot)
            await p.screenshot({
              path: "/screens/tour/" + id + "-" + width + "-" + theme + ".png",
            });
          const last = (await el(".tour-next").innerText()).includes("Готово");
          if (!i && !last) {
            await p.keyboard.press("ArrowRight");
            await p.keyboard.press("ArrowLeft");
            assert.equal(await el(".tour-card h2").innerText(), t);
          }
          await el(".tour-next").click();
          if (last) break;
        }
        await el(".tour").waitFor({ state: "detached" });
        active = false;
        assert.equal(p.url(), before);
        assert(await trigger.evaluate((e) => document.activeElement === e));
        assert.deepEqual(await pos(), start);
        console.log(login, id, width, titles.join(" / "));
        count += titles.length;
        for (const title of expected)
          if (!titles.includes(title))
            failures.push([login, id, "missing", title]);
        if (login === "analyst")
          assert(!titles.includes("Подготовка выгрузки"));
        if (login === "admin")
          assert(
            !titles.includes("Настройка показателей") &&
              !titles.includes("Принятые версии"),
          );
        if (login === "consumer")
          assert(!titles.includes("Доступ сотрудников"));
        if (id === "overview") {
          await trigger.press("Enter");
          await p.keyboard.press("Escape");
          await el(".tour").waitFor({ state: "detached" });
          await trigger.click();
          await el(".tour-close").click();
        }
      };
      await tour(
        "overview",
        demo ? wide : desktop,
        {
          admin: ["Доступ сотрудников", "Ошибки заданий"],
          analyst: ["Настройка показателей"],
          operator: ["Регистрация отчёта"],
          expert: ["Очередь проверки"],
          consumer: ["Готовность и доставка"],
          admin_analyst: ["Доступ сотрудников", "Справочник работ"],
          report_demo: [
            "Справочник работ",
            "Настройка показателей",
            "Регистрация отчёта",
            "Отчёты без запуска",
            "Очередь проверки",
            "Готовность и доставка",
          ],
        }[login],
        login === "admin_analyst"
          ? "Доступ сотрудников"
          : login === "report_demo"
            ? "Очередь проверки"
            : "",
      );
      if (login === "report_demo") {
        await tour(
          "overview-mobile",
          mobile,
          ["Как открыть разделы", "Очередь проверки", "Все быстрые действия"],
          "Как открыть разделы",
          "dark",
        );
        await el(".quick button[aria-expanded]").click();
        await tour("overview-expanded", mobile, [
          "Настройка показателей",
          "Регистрация отчёта",
        ]);
        assert.equal(
          await el(".quick button[aria-expanded]").getAttribute(
            "aria-expanded",
          ),
          "true",
        );
      }
      if (login === "admin") {
        await visit("admin", ".task-open");
        // A click through the spotlight must never activate the real button.
        await el(".tour-trigger").click();
        await el(".tour-next").click();
        await el(".tour-next").click();
        const rect = await el(".tour-ring").boundingBox();
        await p.mouse.click(rect.x + rect.width / 2, rect.y + rect.height / 2);
        await el(".tour").waitFor({ state: "detached" });
        assert(!p.url().includes("task="));
        await el(".tour-trigger").click();
        await p.setViewportSize({ width: 390, height: 844 });
        await p.waitForTimeout(140);
        const ring = await el(".tour-ring").boundingBox();
        const tab = await el("[data-tour=tab-jobs]").boundingBox();
        assert(
          Math.abs(ring.x + 5 - tab.x) < 2 && Math.abs(ring.y + 5 - tab.y) < 2,
        );
        await p.keyboard.press("Escape");
        await tour(
          "jobs",
          desktop,
          ["Карточка задания", "Роли сотрудников"],
          "Карточка задания",
        );
        await el(".task-open").click();
        await el(".task-attempts").waitFor();
        await tour(
          "task",
          mobile,
          ["События задания", "История попыток"],
          "События задания",
          "dark",
        );
        await visit("admin?tab=roles", ".staff-actions");
        await tour(
          "access",
          wide,
          ["Изменить роли", "Новая учётная запись"],
          "Изменить роли",
          "dark",
        );
        await tour("access", small, ["Изменить роли"], "Новая учётная запись");
        await visit("admin?tab=probes", ".probe");
        await tour("probes", desktop, ["Проверка соединения"]);
        await visit("admin?tab=audit", ".journal");
        await tour("audit", mobile, ["Фильтры аудита"]);
      }
      if (login === "operator" || login === "report_demo") {
        await visit("documents", ".report-list button.name");
        await tour(
          "documents",
          demo ? mobile : desktop,
          ["Регистрация файла", "Карточка отчёта"],
          "Регистрация файла",
        );
        await el(".report-list button.name").click();
        await el(".launch").waitFor();
        await tour(
          "report",
          demo ? wide : mobile,
          ["Запуск извлечения", "Схема извлечения"],
          demo ? "Помощник" : "Запуск извлечения",
          "dark",
        );
      }
      if (login === "expert" || login === "report_demo") {
        await visit("review", ".review-tabs");
        await tour("queue", mobile, ["Завершённые решения"]);
        if (await el(".queue td button.link").count()) {
          await el(".queue td button.link").click();
          await el(".review-actions").waitFor();
          await tour(
            "review",
            demo ? desktop : small,
            ["Сверить основание", "Сохранить правку", "Принять в реестр"],
            "Принять в реестр",
          );
        } else if (demo) throw Error("No drafts for demo");
      }
      if (login === "analyst" || login === "report_demo") {
        await visit("works", "td button.name");
        await tour("works", mobile, ["Новая работа", "Карточка работы"]);
        if (demo) {
          await el("td button.name").click();
          await el(".participants").waitFor();
          await tour("work-card", desktop, [
            "Проверка по работе",
            "Результаты по работе",
          ]);
        }
        await visit("people", "[data-tour=person-toggle]");
        await tour("people", desktop, ["Изменить допуск"]);
        await visit("schema", "[data-tour=schema-add]");
        await el("[data-tour=schema-add]").click();
        await el(".editor input").fill("Тест без сохранения");
        await tour(
          "schema",
          demo ? mobile : wide,
          ["Публикация версии"],
          "Публикация версии",
          "dark",
        );
        assert.equal(
          await el(".editor input").inputValue(),
          "Тест без сохранения",
        );
      }
      if (["consumer", "analyst", "report_demo"].includes(login)) {
        await visit("records", ".register");
        await tour(
          "registry",
          demo ? mobile : desktop,
          login === "analyst" ? ["Сравнение версий"] : ["Подготовка выгрузки"],
          login === "analyst" ? "Сравнение версий" : "Подготовка выгрузки",
        );
      }
      if (login === "report_demo") {
        await el(".register td.check input").check();
        await el(".chosen-toggle").click();
        await tour(
          "chosen",
          wide,
          ["Убрать из выбора", "Подготовка выгрузки"],
          "Убрать из выбора",
        );
        assert(await el(".register td.check input").isChecked());
        await visit("exports", ".delivery-panel");
        await tour(
          "exports",
          wide,
          ["Внешняя доставка"],
          "Внешняя доставка",
          "dark",
        );
        await tour("exports", small, ["Внешняя доставка"]);
      }
      await p.close();
    }
    console.log("steps checked", count);
    assert.deepEqual(failures, []);
    console.log("PASS");
  } finally {
    await b.close();
  }
})().catch((err) => {
  console.error(JSON.stringify(failures));
  console.error(err);
  process.exitCode = 1;
});
