// 素材库：配图 / 素材两栏（合并原素材库与画廊）
const { _electron: electron } = require("@playwright/test");
const assert = require("node:assert/strict");
const fs = require("node:fs"),
  os = require("node:os"),
  path = require("node:path");
// 1×1 的 PNG，复制配图要用到真实文件
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
  "base64",
);
(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "inkdesk-library-ui-"));
  const vaultRoot = path.join(dir, "Content_OS");
  for (const sub of ["00_Profile", "01_Topics", "02_Drafts", "03_Archive"])
    fs.mkdirSync(path.join(vaultRoot, "Demo_AI", sub), { recursive: true });
  fs.mkdirSync(path.join(vaultRoot, "Demo_AI/Attachment/甲"), {
    recursive: true,
  });
  const imgA = "Attachment/甲/file-20260101120000000.png";
  const imgB = "Attachment/甲/file-20260102090000000.png";
  for (const rel of [imgA, imgB])
    fs.writeFileSync(path.join(vaultRoot, "Demo_AI", rel), PNG);
  const ref = (rel) => `![图片](inkasset://vault/${encodeURIComponent(rel)})`;
  fs.writeFileSync(
    path.join(vaultRoot, "Demo_AI/02_Drafts/甲.md"),
    `---\n标题: 甲\n---\n${ref(imgA)}`,
  );
  fs.writeFileSync(
    path.join(vaultRoot, "Demo_AI/02_Drafts/乙.md"),
    "---\n标题: 乙\n---\n没有图的草稿",
  );
  fs.writeFileSync(
    path.join(vaultRoot, "Demo_AI/03_Archive/旧文.md"),
    `---\n发布时间: 2026-01-03\n---\n${ref(imgB)}`,
  );
  const env = { ...process.env, INKDESK_DATA: dir, INKDESK_VAULT: vaultRoot };
  delete env.ELECTRON_RUN_AS_NODE;
  const shots = process.env.INKDESK_UI_SHOTS;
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
    const call = (name, data) =>
      w.evaluate(([n, d]) => window.desk.call(n, d), [name, data]);
    const st = await call("load");
    const byTitle = Object.fromEntries(st.documents.map((d) => [d.title, d.id]));
    // 先上传一个文件，素材清单文件才会存在（后面要用它制造读取失败）
    await call("project-upload", {
      id: byTitle["甲"],
      files: [{ name: "笔记.md", bytes: [...Buffer.from("# 你好\n素材正文")] }],
    });
    const libraryFile = path.join(
      vaultRoot,
      "_system",
      "inkdesk",
      "library",
      "materials.json",
    );
    assert.ok(fs.existsSync(libraryFile), "上传后应有素材清单文件");

    // 1. 侧栏只有「素材库」，没有「画廊」
    assert.equal(await w.locator('[data-page="materials"]').count(), 1);
    assert.equal(await w.locator('[data-page="gallery"]').count(), 0);
    assert.equal(await w.locator("nav", { hasText: "画廊" }).count(), 0);
    // 2. 默认进配图栏：数量、文章筛选、复制
    await w.locator('[data-page="materials"]').click();
    await w.locator(".gallery-card").first().waitFor();
    assert.equal(
      await w.locator('[data-lib-tab="images"]').getAttribute("aria-pressed"),
      "true",
    );
    assert.equal(
      await w.locator('[data-lib-tab="images"] .seg-count').textContent(),
      "2",
    );
    assert.equal(await w.locator("#upload-reference").count(), 0, "配图栏没有上传按钮");
    assert.equal(
      await w.locator("#library-filter").getAttribute("aria-label"),
      "按文章筛选配图",
    );
    assert.deepEqual(
      (await w.locator("#library-filter option").allTextContents()).sort(),
      ["全部配图", "旧文", "甲"].sort(),
    );
    await w.locator(".gallery-card").first().hover();
    await w.locator("[data-gallery-copy]").first().click();
    await w.waitForFunction(() =>
      document.querySelector("#toast")?.classList.contains("show"),
    );
    assert.equal(await w.locator("#toast").textContent(), "已复制配图");
    await w.locator("#library-filter").selectOption({ label: "甲" });
    await w.waitForFunction(
      () => document.querySelectorAll(".gallery-card").length === 1,
    );
    await w.locator("#library-filter").selectOption({ label: "全部配图" });
    await w.waitForFunction(
      () => document.querySelectorAll(".gallery-card").length === 2,
    );
    // 3. 素材栏：上传按钮、草稿筛选、素材数
    await w.locator('[data-lib-tab="files"]').click();
    await w.locator("#project-files .material-preview-card").waitFor();
    assert.equal(await w.locator("#upload-reference").count(), 1);
    assert.equal(
      await w.locator("#library-filter").getAttribute("aria-label"),
      "按文章筛选素材",
    );
    assert.deepEqual(
      (await w.locator("#library-filter option").allTextContents()).sort(),
      ["全部素材", "甲", "乙"].sort(),
    );
    assert.equal(
      await w.locator('[data-lib-tab="files"] .seg-count').textContent(),
      "1",
    );
    // 点卡片打开预览；右键出菜单（没在筛选时只有「删除素材」）
    await w.locator("#project-files [data-ref-preview]").first().click();
    await w.locator("#reference-drawer").waitFor();
    await w.locator("#close-drawer").click();
    await w.locator("#reference-drawer").waitFor({ state: "detached" });
    await w
      .locator("#project-files [data-material]")
      .first()
      .click({ button: "right" });
    await w.locator("#context-menu").waitFor();
    assert.deepEqual(
      await w.locator("#context-menu button").allTextContents(),
      ["删除素材"],
    );
    await w.locator("#main .dashboard-tagline").click();
    await w.locator("#context-menu").waitFor({ state: "detached" });
    // 按没有引用素材的草稿筛选 → 空态
    await w.locator("#library-filter").selectOption({ label: "乙" });
    await w.locator("#project-files .empty-state-text").waitFor();
    assert.equal(
      await w.locator("#project-files .empty-state-text").textContent(),
      "还没有上传素材",
    );
    // 两栏各记各的筛选：切回配图栏仍是「全部配图」
    await w.locator('[data-lib-tab="images"]').click();
    await w.locator(".gallery-card").first().waitFor();
    assert.equal(await w.locator("#library-filter").inputValue(), "");
    await w.locator('[data-lib-tab="files"]').click();
    await w.locator("#project-files .empty-state-text").waitFor();
    await w.locator("#library-filter").selectOption({ label: "全部素材" });
    await w.locator("#project-files .material-preview-card").waitFor();
    // 4. 读取失败：清单文件损坏 → 栏里给提示和重试；修好后重试恢复
    const good = fs.readFileSync(libraryFile, "utf8");
    fs.writeFileSync(libraryFile, "{ 坏了");
    await w.locator('[data-lib-tab="images"]').click();
    await w.locator(".gallery-card").first().waitFor();
    await w.locator('[data-lib-tab="files"]').click();
    await w.locator("[data-lib-retry]").waitFor();
    assert.equal(
      await w.locator("#project-files .empty-state-text").textContent(),
      "素材读取失败",
      "引擎报错的原文不进界面",
    );
    assert.equal(await w.locator("#project-files .material-preview-card").count(), 0);
    fs.writeFileSync(libraryFile, good);
    await w.locator("[data-lib-retry]").click();
    await w.locator("#project-files .material-preview-card").waitFor();
    assert.equal(
      await w.locator('[data-lib-tab="files"] .seg-count').textContent(),
      "1",
    );
    if (shots) {
      fs.mkdirSync(shots, { recursive: true });
      await w.screenshot({ path: path.join(shots, "library-ui-files.png") });
      await w.locator('[data-lib-tab="images"]').click();
      await w.locator(".gallery-card").first().waitFor();
      await w.screenshot({ path: path.join(shots, "library-ui-images.png") });
    }
    assert.deepEqual(errors, []);
    console.log(
      "PASS library-ui: merged nav, images tab, filter, copy, files tab, count, failure + retry",
    );
  } finally {
    if (app) await app.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
