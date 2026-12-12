// 发布流程：自绘对话框、发布日期、分组自动同步、同步失败重试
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
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "inkdesk-publish-ui-"));
  const vaultRoot = path.join(dir, "Content_OS");
  for (const s of ["00_Profile", "01_Topics", "02_Drafts", "03_Archive"])
    fs.mkdirSync(path.join(vaultRoot, "Demo_AI", s), { recursive: true });
  const env = { ...process.env, INKDESK_DATA: dir, INKDESK_VAULT: vaultRoot };
  delete env.ELECTRON_RUN_AS_NODE;
  const syncDir = path.join(dir, "sync-out");
  const draft = (n) => path.join(vaultRoot, "Demo_AI/02_Drafts", n + ".md");
  const archive = (n) => path.join(vaultRoot, "Demo_AI/03_Archive", n + ".md");
  const today = ymd(new Date());
  // 计划日期早就过去的草稿：发布时默认日期不该再填这个计划日期
  fs.writeFileSync(
    draft("计划过期"),
    "---\n发布时间: 2000-01-01\n---\n正文",
  );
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
    /** 新建一篇带标题、正文和分组的草稿 */
    const write = async (title, group) => {
      await w.locator("#new").click();
      await w.locator("#title").fill(title);
      await w.locator(".tiptap").fill("正文");
      if (group) await w.locator("#article-group").selectOption(group);
      await w.waitForTimeout(800);
    };
    // 1. 取消：草稿原地不动；按钮叫「发布」；日期默认今天
    await write("发布取消");
    await w.locator("#finalize").click();
    await w.locator("#publish-modal").waitFor();
    assert.equal(await w.locator("#finalize").textContent(), "发布");
    assert.equal(await w.locator("#publish-date").inputValue(), today);
    assert.equal(await w.locator(".publish-sync-note").count(), 0);
    await w.locator("#publish-cancel").click();
    assert.equal(await w.locator("#publish-modal").count(), 0);
    assert.equal(fs.existsSync(draft("发布取消")), true);
    assert.equal(fs.existsSync(archive("发布取消")), false);
    // 1b. 计划日期已经过去的草稿：默认填今天（点「发布」的那一天），不是计划日期
    await w.locator(".doc", { hasText: "计划过期" }).click();
    await w.locator("#finalize").click();
    await w.locator("#publish-modal").waitFor();
    assert.equal(await w.locator("#publish-date").inputValue(), today);
    await w.locator("#publish-cancel").click();
    // 2. 分组配了文件夹：对话框说明会同步，确认后文件出现在文件夹里
    fs.mkdirSync(syncDir);
    await w.evaluate(
      (d) => window.desk.call("group-set-backup-path", { name: "同步组", path: d }),
      syncDir,
    );
    await w.evaluate(() => window.desk.call("group-upsert", { name: "未配目录" }));
    await w.reload();
    await w.locator(".doc", { hasText: "发布取消" }).click();
    await w.locator("#article-group").selectOption("同步组");
    await w.waitForTimeout(800);
    await w.locator("#finalize").click();
    assert.match(await w.locator(".publish-sync-note").textContent(), /同步组/);
    await w.locator("#publish-ok").click();
    await w.locator('[data-page="dashboard"].chosen').waitFor();
    assert.equal(fs.existsSync(archive("发布取消")), true);
    assert.match(
      fs.readFileSync(archive("发布取消"), "utf8"),
      new RegExp("发布时间: " + today),
    );
    assert.equal(fs.existsSync(path.join(syncDir, "发布取消.md")), true);
    assert.equal(await w.locator("#toast").textContent(), "已发布，并已同步到「同步组」");
    assert.equal(await w.locator("#toast button").count(), 0);
    assert.equal(
      await w.locator("#metrics-sort").inputValue(),
      "日期",
      "已发布表格默认按日期排序",
    );
    // 3. 同步失败：归档照常，提示带「重试」；重试成功后文件补上
    fs.rmSync(syncDir, { recursive: true, force: true });
    await write("同步失败", "同步组");
    await w.locator("#finalize").click();
    await w.locator("#publish-ok").click();
    await w.locator("#toast button").waitFor();
    // 应用自己写的报错（备份目录不存在）原样带上；按钮文字紧跟在后
    assert.equal(
      await w.locator("#toast").textContent(),
      "已发布，但同步失败：备份目录不存在重试",
    );
    assert.equal(await w.locator("#toast button").textContent(), "重试");
    assert.equal(fs.existsSync(archive("同步失败")), true);
    fs.mkdirSync(syncDir);
    await w.locator("#toast button").click();
    await w.waitForTimeout(400);
    assert.equal(await w.locator("#toast").textContent(), "已同步到「同步组」");
    assert.equal(fs.existsSync(path.join(syncDir, "同步失败.md")), true);
    // 3b. 同步时遇到引擎报错（目录只读）：界面上只有兜底文案，原文只进控制台
    fs.chmodSync(syncDir, 0o555);
    await write("同步出错", "同步组");
    await w.locator("#finalize").click();
    await w.locator("#publish-ok").click();
    await w.locator("#toast button").waitFor();
    assert.equal(
      await w.locator("#toast").textContent(),
      "已发布，但同步失败重试",
    );
    assert.equal(fs.existsSync(archive("同步出错")), true);
    fs.chmodSync(syncDir, 0o755);
    // 4. 分组没配文件夹：不提同步，提示只有「已发布」
    await write("未配目录", "未配目录");
    await w.locator("#finalize").click();
    assert.equal(await w.locator(".publish-sync-note").count(), 0);
    await w.locator("#publish-ok").click();
    await w.locator('[data-page="dashboard"].chosen').waitFor();
    assert.equal(await w.locator("#toast").textContent(), "已发布");
    assert.deepEqual(errors, []);
    console.log("PASS publish-ui: dialog cancel/confirm, publish date, group sync, sync retry");
  } finally {
    if (app) await app.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
