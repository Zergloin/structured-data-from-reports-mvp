// Demonstration site only. Capture dialogs without submitting them.
const { chromium } = require("playwright");
const assert = require("node:assert/strict");
assert.equal(process.env.SEED_PROFILE, "demo");
const base = "https://127.0.0.1:8443";
(async () => {
  const b = await chromium.launch({
    ignoreDefaultArgs: ["--hide-scrollbars"],
    args: ["--host-resolver-rules=MAP 127.0.0.1:8443 127.0.0.1:443"],
  });
  try {
    const p = await b.newPage({
      ignoreHTTPSErrors: true,
      locale: "ru-RU",
      timezoneId: "Europe/Moscow",
    });
    p.setDefaultTimeout(11000);
    const errors = [];
    p.on("pageerror", (e) => errors.push(e.name));
    const btn = (name) => p.getByRole("button", { name, exact: true });
    const click = (name) => btn(name).click();
    const dialog = p.getByRole("dialog");
    const login = async (name) => {
      await p.goto(base);
      await p.fill("[name=login]", name);
      await p.fill("[name=password]", process.env.DEMO_PASSWORD);
      await click("Войти");
      await p.locator(".current-roles").waitFor();
    };
    const views = async (name, path, target, open) => {
      await p.goto(base + "/projects/PR-024/" + path);
      await p.locator(target).first().waitFor();
      await p.waitForTimeout(330);
      for (const [width, height] of [
        [1366, 768],
        [1440, 900],
        [390, 844],
      ]) {
        await p.setViewportSize({ width, height });
        for (const [theme, label] of [
          ["light", "Светлая"],
          ["dark", "Тёмная"],
        ]) {
          await click(label + " тема");
          await p.evaluate(() => scrollTo(0, 0));
          if (open) {
            await click(open);
            await dialog.waitFor();
          }
          await p.waitForTimeout(250);
          if (name === "overview" && width > 1000) {
            const box = await p
              .locator(".preview-values")
              .first()
              .boundingBox();
            assert(
              box && box.y + box.height < height,
              "First accepted indicators must be visible",
            );
          }
          assert(
            await p.evaluate(
              () => document.documentElement.scrollWidth <= innerWidth,
            ),
          );
          await p.screenshot({
            path:
              "/screens/presentation/" +
              width +
              "x" +
              height +
              "/" +
              name +
              "-" +
              theme +
              ".png",
            fullPage: width === 390 && !open,
            animations: "disabled",
          });
          if (open) {
            await p.keyboard.press("Escape");
            await dialog.waitFor({ state: "hidden" });
          }
        }
      }
      console.log("PASS", name, "3 sizes, both themes");
    };
    await login("report_demo");
    await views("overview", "overview", ".preview-values");
    await p.locator(".quick [aria-expanded]").click();
    await p.locator(".more-actions").waitFor();
    await p.locator(".quick [aria-expanded]").click();
    await views("works", "works", "tbody tr");
    await views("people", "people", "tbody tr");
    await views("review", "review", ".queue tbody tr");
    await click("Выйти");
    await login("admin");
    await views("accounts", "admin?tab=roles", ".staff-name");
    await views(
      "create",
      "admin?tab=roles",
      ".staff-name",
      "Создать учётную запись",
    );
    await views(
      "remove",
      "admin?tab=roles",
      ".staff-name",
      "Удалить учётную запись operator",
    );
    await click("Выйти");
    assert.deepEqual(errors, []);
  } finally {
    await b.close();
  }
})();
