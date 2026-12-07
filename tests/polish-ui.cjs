// P0 修复的界面回归：侧栏草稿可拖、标题可折行、同步弹窗复选框对齐、X 模式表头日期不竖排
const { _electron: electron } = require("@playwright/test");
const assert = require("node:assert/strict");
const fs = require("node:fs"),
  os = require("node:os"),
  path = require("node:path");
const ymd = (d) =>
  [
    d.getFullYear(),
    String(d.getMonth() + 1).padStart(2, "0"),
    String(d.getDate()).padStart(2, "0"),
  ].join("-");
(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "inkdesk-polish-ui-"));
  const vaultRoot = path.join(dir, "Content_OS");
  for (const acc of ["Demo_AI", "Demo_X"])
    for (const s of ["00_Profile", "01_Topics", "02_Drafts", "03_Archive"])
      fs.mkdirSync(path.join(vaultRoot, acc, s), { recursive: true });
  fs.writeFileSync(
    path.join(vaultRoot, "Demo_AI/03_Archive/已发布文章.md"),
    `---\n发布时间: ${ymd(new Date())}\n---\n正文`,
  );
  fs.writeFileSync(
    path.join(vaultRoot, "Demo_X/02_Drafts/帖文草稿.md"),
    "---\n发布时间: null\n---\n帖文正文",
  );
  const env = { ...process.env, INKDESK_DATA: dir, INKDESK_VAULT: vaultRoot };
  delete env.ELECTRON_RUN_AS_NODE;
  let app;
  try {
    app = await electron.launch({
      args: [path.resolve(__dirname, "..", "main.cjs")],
      env,
    });
    const w = await app.firstWindow();
    w.setDefaultTimeout(9000);
    // 1. 显式 draggable 的按钮必须保持可拖
    await w.locator('[data-account="Demo_X"]').click();
    const drag = await w
      .locator(".doc")
      .first()
      .evaluate((el) =>
        getComputedStyle(el).getPropertyValue("-webkit-user-drag"),
      );
    assert.equal(drag, "element");
    // 2. 标题是可折行的文本域，不出滚动条，回车进正文
    await w.locator('[data-account="Demo_AI"]').click();
    await w.locator("#new").click();
    const title = w.locator("#title");
    assert.equal(await title.evaluate((el) => el.tagName), "TEXTAREA");
    const long = "一个特别长的标题，用来确认标题输入框可以折行而不是把文字截掉看不到结尾";
    await title.fill(long);
    const box = await title.evaluate((el) => ({
      overflow: getComputedStyle(el).overflow,
      h: el.getBoundingClientRect().height,
      scroll: el.scrollHeight,
      client: el.clientHeight,
    }));
    assert.equal(box.overflow, "hidden");
    assert.ok(box.h >= 80, "两行以上的标题应当撑高：" + JSON.stringify(box));
    assert.ok(box.scroll <= box.client + 1, "不应出现滚动条");
    await title.press("End");
    await title.press("Enter");
    assert.equal(await title.inputValue(), long, "回车不写入换行");
    // tiptap 的 focus 在下一帧才生效，窗口不在前台时这一帧可能很晚
    await w.waitForFunction(
      () => !!document.activeElement?.closest("#editor"),
      null,
      { timeout: 5000 },
    );
    // 3. 本地同步弹窗：复选框与说明文字同一行
    await w.locator('[data-page="dashboard"]').click();
    await w.locator("[data-published]").first().click();
    await w.locator("#published-backup").click();
    const modal = w.locator("#backup-sync-modal");
    await modal.waitFor();
    const remember = await modal
      .locator(".backup-remember")
      .evaluate((el) => ({
        display: getComputedStyle(el).display,
        labelH: el.getBoundingClientRect().height,
      }));
    assert.equal(remember.display, "flex");
    assert.ok(remember.labelH < 30, "说明文字不应被挤成多行：" + JSON.stringify(remember));
    await modal.locator("#backup-cancel").click();
    // 4. X 模式表头：发布时间标签与日期框横排，日期不被折行
    await w.evaluate(() =>
      window.desk.call("account-register", { folder: "Demo_X", mode: "x" }),
    );
    await w.reload();
    await w.locator('[data-account="Demo_X"]').click();
    await w.locator(".doc").first().click();
    const field = await w.locator(".publish-at-field").evaluate((el) => {
      const rect = (n) => n.getBoundingClientRect().toJSON();
      return {
        nowrap: getComputedStyle(el).whiteSpace,
        input: rect(el.querySelector("input[type=date]")),
        label: rect(el.querySelector("span")),
      };
    });
    assert.equal(field.nowrap, "nowrap");
    assert.ok(field.input.height <= 32, "日期框不应被撑高：" + JSON.stringify(field.input));
    assert.ok(field.input.width >= 110, "日期框应能完整显示日期：" + JSON.stringify(field.input));
    assert.ok(field.label.height <= 20, "「发布时间」不应竖排：" + JSON.stringify(field.label));
    console.log("PASS polish-ui: draggable buttons, wrapping title, sync checkbox, X byline");
  } finally {
    if (app) await app.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
