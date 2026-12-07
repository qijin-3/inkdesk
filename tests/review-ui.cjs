const { _electron: electron } = require("@playwright/test"),
  assert = require("node:assert/strict"),
  fs = require("node:fs"),
  os = require("node:os"),
  path = require("node:path");
(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ink-review-"));
  const vaultRoot=path.join(dir,"Content_OS");
  for(const sub of ["00_Profile","01_Topics","02_Drafts","03_Archive"]) fs.mkdirSync(path.join(vaultRoot,"Demo_AI",sub),{recursive:true});
  const env = { ...process.env, INKDESK_DATA: dir, INKDESK_VAULT:vaultRoot };
  delete env.ELECTRON_RUN_AS_NODE;
  const app = await electron.launch({ args: [path.resolve(__dirname, "..", "main.cjs")], env });
  try {
    const w = await app.firstWindow();
    w.setDefaultTimeout(6000);
    await w.locator("#new").click();
    await w.locator("#toggle-assistant").click();
    await app.evaluate(({ ipcMain }) => {
      ipcMain.removeHandler("agent");
      ipcMain.handle("agent", () => "这是更自然的表达。");
    });
    await w.locator(".paper .tiptap").fill("这是原始的表达。");
    await w.locator("#agent-output").click();
    await w.locator('#agent-mode-menu [data-value="edit"]').click();
    await w.locator("#composer-input").click();
    await w.keyboard.type("改得更自然");
    await w.locator("#send").click();
    await w.waitForTimeout(300);
    await w.locator("#accept").waitFor();
    await w.locator("#reject").click();
    assert.match(await w.locator(".paper .tiptap").textContent(), /原始/);
    await w.locator("#agent-output").click();
    await w.locator('#agent-mode-menu [data-value="edit"]').click();
    await w.locator("#composer-input").click();
    await w.keyboard.type("再改一次");
    await w.locator("#send").click();
    await w.waitForTimeout(300);
    await w.locator("#accept").click();
    assert.match(await w.locator(".paper .tiptap").textContent(), /自然/);
    // 建议挂起时编辑器换成评审视图：不能打字，只有接受 / 拒绝；处理完编辑器回来
    await w.locator("#agent-output").click();
    await w.locator('#agent-mode-menu [data-value="edit"]').click();
    await w.locator("#composer-input").click();
    await w.keyboard.type("继续改");
    await w.locator("#send").click();
    await w.locator("#accept").waitFor();
    assert.equal(
      await w.locator("#editor").isVisible(),
      false,
      "评审时编辑器让位给评审视图",
    );
    await w.locator("#reject").click();
    await w.waitForFunction(
      () => !!document.querySelector("#editor")?.offsetHeight,
    );
    assert.match(await w.locator(".paper .tiptap").textContent(), /自然/);
    console.log(
      "PASS review-ui: proposal reject/accept, review view replaces the editor while pending",
    );
  } finally {
    await app.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
