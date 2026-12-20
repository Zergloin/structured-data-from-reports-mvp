/* Read-only UI checks against the local demo accounts. No form is submitted except login. */
const { chromium } = require("playwright");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const shots = "/screens/polish";
fs.mkdirSync(shots, { recursive: true });
(async () => {
  const b = await chromium.launch();
  const errors = [];
  try {
    for (const role of ["admin", "operator", "analyst", "expert", "consumer"]) {
      const p = await b.newPage({
        ignoreHTTPSErrors: true,
        locale: "ru-RU",
        viewport: { width: 1366, height: 768 },
        colorScheme: "light",
      });
      p.on("pageerror", (e) => errors.push(e.message));
      p.setDefaultTimeout(7500);
      const btn = (name) =>
        p.getByRole("button", { name, exact: true }).first();
      const click = (name) => btn(name).click();
      const box = async (name) => {
        const r = await btn(name).boundingBox();
        assert(r, name);
        return [r.x, r.y, r.width, r.height].map(Math.round);
      };
      const stable = async (names, change, after = names) => {
        const positions = () => Promise.all(names.map(box));
        const before = await positions();
        await change();
        const result = await Promise.all(after.map(box));
        assert.deepEqual(result, before, names.join(", "));
        console.log("PASS fixed", names.join(", "), JSON.stringify(result));
      };
      const screenshot = async (name) => {
        await p.screenshot({
          path: shots + "/" + name + ".png",
          animations: "disabled",
        });
      };
      const theme = async (choice, mode) => {
        await p.locator('html[data-theme="' + mode + '"]').waitFor();
        assert.equal(await btn(choice).getAttribute("aria-pressed"), "true");
        assert.equal(
          await p.locator(".theme-picker [aria-pressed=true]").count(),
          1,
        );
      };
      const light = "Светлая тема",
        dark = "Тёмная тема",
        system = "Системная тема";
      const menu = "Меню разделов";
      const layout = async (width) => {
        await p.setViewportSize({ width, height: width >= 1366 ? 768 : 844 });
        const metrics = await p.evaluate(() => {
          const theme = document
            .querySelector("header .theme-picker")
            .getBoundingClientRect();
          const project = document
            .querySelector("header select,header strong")
            .getBoundingClientRect();
          return {
            pageWidth: document.documentElement.scrollWidth,
            top: Math.round(
              document.querySelector("main").getBoundingClientRect().y,
            ),
            gap: Math.round(theme.left - project.right),
          };
        });
        assert(
          metrics.pageWidth <= width,
          role + " " + width + " " + JSON.stringify(metrics),
        );
        assert(metrics.gap >= 0, role + " header " + width);
        if (width <= 760) {
          assert(metrics.top <= 175, JSON.stringify(metrics));
          await click(menu);
          await p.locator("nav.expanded").waitFor();
          assert(
            await p.evaluate(
              () => document.documentElement.scrollWidth <= innerWidth,
            ),
          );
          await p.keyboard.press("Escape");
          await p.locator("nav").waitFor({ state: "hidden" });
          assert(await btn(menu).evaluate((e) => e === document.activeElement));
        }
        if (width === 390) console.log("PASS", role, "390px", metrics);
      };
      await p.goto("https://localhost");
      await p.locator("[name=login]").waitFor();
      if (role === "admin") {
        await theme(system, "light");
        await screenshot("login");
        await p.emulateMedia({ colorScheme: "dark" });
        await theme(system, "dark");
        await click(light);
        await theme(light, "light");
        await p.reload();
        await btn(light).waitFor();
        await theme(light, "light");
        await btn(light).focus();
        await p.keyboard.press("Tab");
        assert(
          await btn(dark).evaluate(
            (e) =>
              e.matches(":focus-visible") &&
              getComputedStyle(e).outlineStyle !== "none",
          ),
        );
        await p.keyboard.press("Enter");
        await theme(dark, "dark");
        await p.emulateMedia({ colorScheme: "light" });
        await theme(dark, "dark");
        await click(system);
        await theme(system, "light");
        console.log("PASS system, override, persistence and keyboard");
      }
      await p.fill("[name=login]", role);
      await p.fill("[name=password]", process.env.DEMO_PASSWORD);
      await p.click("[type=submit]");
      await p.getByText("Быстрые действия", { exact: true }).waitFor();
      const projects = await p.evaluate(
        async () => (await (await fetch("/api/auth/me")).json()).projects,
      );
      const current = projects.find(
        (x) => x.id === new URL(p.url()).pathname.split("/")[2],
      );
      assert(current);
      assert.equal(await p.locator("header strong").innerText(), current.name);
      assert.equal(
        await p.locator("header small").innerText(),
        "Проект · " + current.id,
      );
      assert.equal(
        await p.locator("header select").count(),
        projects.length > 1 ? 1 : 0,
      );
      console.log(
        "PASS",
        role,
        "project count",
        projects.length,
        "selected",
        current.id,
      );
      if (role === "admin") {
        await stable([light, dark, system, "Выйти"], async () => {
          await click(dark);
          await theme(dark, "dark");
        });
        await click("Управление");
        const tabs = ["Задания", "Роли", "Подключения"];
        await btn(tabs[0]).waitFor();
        for (const name of tabs)
          await stable(tabs, async () => {
            await click(name);
            await p.waitForTimeout(200);
          });
        await stable(tabs, async () => {
          await p.evaluate(() =>
            window.dispatchEvent(
              new CustomEvent("notice", {
                detail: { message: "Проверка уведомления", bad: false },
              }),
            ),
          );
          await p.locator(".toast").waitFor();
        });
        await screenshot("notice");
        await p.locator(".toast button").click();
      }
      if (role === "operator") {
        await click("Документы");
        const archive = "Получить из архива",
          back = "Вернуться к загрузке";
        await btn(archive).waitFor();
        await p.waitForTimeout(300);
        await screenshot("documents");
        await stable([archive], () => click(archive), [back]);
        await click(back);
      }
      if (role === "analyst") {
        await screenshot("overview");
        await click(dark);
        await screenshot("overview-dark");
        await layout(768);
        const nav = await p.locator("nav button").allTextContents();
        for (const page of ["Работы", "Исполнители", "Обзор проекта"]) {
          await stable(nav, () => click(page));
        }
        await p.getByText("Быстрые действия", { exact: true }).waitFor();
      }
      if (role === "consumer") {
        await click("Выгрузки");
        const preview = "Просмотреть CSV",
          close = "К снимку выгрузки";
        await btn(preview).waitFor();
        await stable(
          [preview, "Скачать CSV"],
          async () => {
            await click(preview);
            await btn(close).waitFor();
          },
          [close, "Скачать CSV"],
        );
        await click(close);
      }
      for (const width of [1440, 1366, 1024, 768, 390, 320]) {
        await layout(width);
        if (width === 390 && ["analyst", "operator"].includes(role))
          await screenshot(role + "-mobile");
      }
      if (role === "analyst") {
        await click(menu);
        await click("Работы");
        await p.locator("nav").waitFor({ state: "hidden" });
        await layout(1366);
        if (process.env.SEED_PROFILE === "test") {
          await p.getByLabel("Проект", { exact: true }).selectOption("PR-025");
          await p
            .getByRole("heading", { name: "Обзор проекта", exact: true })
            .waitFor();
          await click("Исполнители");
          await click("Добавить исполнителя в проект");
          const existing = "Выбрать существующего",
            create = "Создать нового";
          for (const width of [1366, 768, 390, 320]) {
            await layout(width);
            await click(existing);
            const fixed = [existing, create, "Отмена"];
            assert.equal((await box(existing))[3], (await box(create))[3]);
            await stable(
              [...fixed, "Назначить в проект"],
              () => click(create),
              [...fixed, "Создать и назначить"],
            );
          }
          await layout(1366);
          await click("Работы");
        }
        await click("Добавить работу");
        const name = p.getByLabel("Название работы").first();
        await name.fill("Несохранённая работа");
        await click("Выйти");
        await click("Остаться");
        assert.equal(await name.inputValue(), "Несохранённая работа");
        await click("Выйти");
        await click("Не сохранять");
      } else await click("Выйти");
      await p.waitForSelector("[name=login]");
      await p.close();
      console.log("PASS", role, "6 viewports, mobile menu and logout");
    }
    assert.deepEqual(errors, []);
    console.log("PASS no page errors");
  } finally {
    await b.close();
  }
})();
