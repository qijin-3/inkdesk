// 版本历史（保存 → 修改 → 恢复）与对话（新建、切回旧对话）
const { _electron: electron } = require("@playwright/test");
const assert = require("node:assert/strict");
const fs = require("node:fs"),
  os = require("node:os"),
  path = require("node:path");
(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "inkdesk-history-ui-"));
  const vaultRoot = path.join(dir, "Content_OS");
  for (const sub of ["00_Profile", "01_Topics", "02_Drafts", "03_Archive"])
    fs.mkdirSync(path.join(vaultRoot, "Demo_AI", sub), { recursive: true });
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
    const errors = [];
    w.on("pageerror", (e) => errors.push(e.message));
    await app.evaluate(({ ipcMain }) => {
      ipcMain.removeHandler("agent");
      ipcMain.handle("agent", (_, req) => "收到：" + req.instruction);
    });
    // 1. 版本历史：保存版本 → 改动 → 恢复
    await w.locator("#new").click();
    await w.locator("#title").fill("历史测试");
    await w.locator(".tiptap").fill("这是我自己的初稿。");
    await w.waitForTimeout(700);
    await w.locator("#save-version").click();
    await w.waitForTimeout(400);
    await w.locator("#version-menu").click();
    assert.match(await w.locator(".history-items").innerText(), /恢复/);
    await w.locator("body").click({ position: { x: 20, y: 20 } });
    await w.locator(".tiptap").fill("临时更改，需要恢复。");
    await w.locator("#version-menu").click();
    await w
      .locator(".history-items .version-dropdown-item")
      .first()
      .locator("[data-restore]")
      .click();
    assert.match(await w.locator(".tiptap").innerText(), /这是我自己的初稿/);
    // 2. 对话：新建后消息清空；切回旧对话，消息还在
    await w.locator("#toggle-assistant").click();
    const ask = async (text) => {
      await w.locator("#composer-input").click();
      await w.keyboard.type(text);
      await w.locator("#send").click();
      await w.locator(".message.assistant").last().waitFor();
    };
    await ask("第一次聊结构");
    await w.locator("#new-conversation").click();
    assert.equal(await w.locator(".message").count(), 0);
    await ask("第二次聊案例");
    assert.doesNotMatch(
      await w.locator(".panel-scroll").innerText(),
      /第一次聊结构/,
    );
    const opts = await w
      .locator("#conversation option")
      .evaluateAll((xs) => xs.map((x) => x.value));
    await w.locator("#conversation").selectOption(opts[0]);
    assert.match(await w.locator(".panel-scroll").innerText(), /第一次聊结构/);
    assert.deepEqual(errors, []);
    console.log(
      "PASS history-ui: version save/restore, new conversation, switch back",
    );
  } finally {
    if (app) await app.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
