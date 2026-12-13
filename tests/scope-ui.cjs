// 全部账号范围（侧栏的「总览」）：各页显示所有账号的内容，必须落到某个账号的操作先选账号
const { _electron: electron } = require("@playwright/test");
const assert = require("node:assert/strict");
const fs = require("node:fs"),
  os = require("node:os"),
  path = require("node:path");
// 1×1 的 PNG
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
  "base64",
);
(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "inkdesk-scope-ui-"));
  const vaultRoot = path.join(dir, "Content_OS");
  for (const acc of ["Demo_AI", "Demo_B"])
    for (const s of ["00_Profile", "01_Topics", "02_Drafts", "03_Archive"])
      fs.mkdirSync(path.join(vaultRoot, acc, s), { recursive: true });
  const today = new Date();
  const ymd = [
    today.getFullYear(),
    String(today.getMonth() + 1).padStart(2, "0"),
    String(today.getDate()).padStart(2, "0"),
  ].join("-");
  const write = (rel, text) => {
    fs.mkdirSync(path.dirname(path.join(vaultRoot, rel)), { recursive: true });
    fs.writeFileSync(path.join(vaultRoot, rel), text);
  };
  // 每个账号：一篇带配图的草稿、一篇带配图的已发布、一条灵感
  const imgA = "Attachment/file-20260101120000000.png";
  const imgB = "Attachment/file-20260102120000000.png";
  for (const [acc, img] of [["Demo_AI", imgA], ["Demo_B", imgB]])
    write(`${acc}/${img}`, PNG);
  const ref = (rel) => `![图片](inkasset://vault/${encodeURIComponent(rel)})`;
  write("Demo_AI/02_Drafts/甲稿.md", `---\n标题: 甲稿\n---\n${ref(imgA)}`);
  write("Demo_AI/02_Drafts/系列/丙稿.md", "---\n标题: 丙稿\n---\n丙稿正文");
  write("Demo_B/02_Drafts/乙稿.md", `---\n标题: 乙稿\n---\n${ref(imgB)}`);
  write("Demo_AI/03_Archive/甲旧文.md", `---\n发布时间: ${ymd}\n---\n甲旧文正文`);
  write("Demo_B/03_Archive/乙旧文.md", `---\n发布时间: ${ymd}\n---\n乙旧文正文`);
  write("Demo_AI/01_Topics/甲的灵感.md", "---\n类型: 灵感\n---\n甲的第一行\n第二行");
  write("Demo_B/01_Topics/乙的灵感.md", "---\n类型: 灵感\n---\n乙的第一行\n第二行");
  // 乙的灵感更新得晚：全部账号时排在前面
  const old = new Date(Date.now() - 86400000);
  fs.utimesSync(path.join(vaultRoot, "Demo_AI/01_Topics/甲的灵感.md"), old, old);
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
    await w.locator(".account").waitFor();
    const st = await call("load");
    const ids = Object.fromEntries(st.documents.map((d) => [d.title, d.id]));
    const label = Object.fromEntries(
      st.accounts.map((a) => [a.id, a.label]),
    );
    const all = w.locator('[data-scope="all"]');
    const shot = async (name) => {
      if (!shots) return;
      fs.mkdirSync(shots, { recursive: true });
      await w.screenshot({ path: path.join(shots, name + ".png") });
    };
    /** 等提示出现并读文案 */
    const nextToast = async (action) => {
      await w.waitForFunction(
        () => !document.querySelector("#toast")?.classList.contains("show"),
      );
      await action();
      await w.waitForFunction(
        () => !!document.querySelector("#toast")?.classList.contains("show"),
      );
      return w.locator("#toast").textContent();
    };

    // 1. 默认是当前账号：总览块在头像最左，没选中；导航里没有总览
    assert.equal(await all.getAttribute("aria-pressed"), "false");
    assert.equal(await all.locator("..").locator("[data-account]").count(), 2);
    const [allBox, firstAvatarBox] = await Promise.all([
      all.boundingBox(),
      w.locator("[data-account]").first().boundingBox(),
    ]);
    assert.ok(
      allBox.x + allBox.width <= firstAvatarBox.x,
      "总览块排在头像前面",
    );
    assert.equal(
      await w.locator('nav [data-page="overview"], nav button:has-text("总览")')
        .count(),
      0,
    );
    assert.equal(await w.locator("#new-folder").isVisible(), true);
    assert.equal(
      await w.locator(".docs .doc").count(),
      2,
      "账号范围只列当前账号的草稿",
    );
    // 灵感库（账号范围）：只有当前账号的灵感，卡片不带账号
    await w.locator('[data-page="topics"]').click();
    await w.waitForFunction(
      () => document.querySelectorAll(".topic-card").length === 1,
    );
    assert.equal(await w.locator(".topic-account").count(), 0);

    // 2. 点「总览」：停在原页，内容变成所有账号的
    await all.click();
    await w.locator("[data-scope='all'].active").waitFor();
    assert.equal(await w.locator(".topic-card").count(), 2);
    assert.deepEqual(
      await w.locator(".topic-account > span:last-child").allTextContents(),
      [label.Demo_B, label.Demo_AI],
      "按更新时间从新到旧，带账号名",
    );
    assert.equal(
      await w.locator(".account-avatar-btn.active:not(.account-all-btn)").count(),
      0,
    );
    await shot("scope-ui-topics-all");
    // 「记下」先选账号；取消时输入的内容留着
    await w.locator("#topic-input").fill("新灵感");
    await w.locator("#topic-save").click();
    await w.locator(".account-pick-dialog").waitFor();
    assert.deepEqual(
      await w.locator(".account-pick-item > span:last-child").allTextContents(),
      [label.Demo_AI, label.Demo_B],
    );
    await shot("scope-ui-account-pick");
    await w.keyboard.press("Escape");
    await w.locator(".account-pick-dialog").waitFor({ state: "detached" });
    assert.equal(await w.locator("#topic-input").inputValue(), "新灵感");
    assert.equal(
      fs.readdirSync(path.join(vaultRoot, "Demo_B/01_Topics")).length,
      1,
    );
    await w.locator("#topic-save").click();
    await w
      .locator(`.account-pick-item[data-pick-account="Demo_B"]`)
      .click();
    await w.waitForFunction(
      () => document.querySelectorAll(".topic-card").length === 3,
    );
    assert.equal(
      fs.readdirSync(path.join(vaultRoot, "Demo_B/01_Topics")).length,
      2,
      "灵感记在选中的账号下",
    );
    assert.match(
      await w.locator(".topic-card").filter({ hasText: "新灵感" }).locator(".topic-account").textContent(),
      new RegExp(label.Demo_B),
    );
    assert.equal(await all.getAttribute("aria-pressed"), "true");
    assert.equal(await w.locator(".topic-grid").count(), 1, "记完还停在灵感库");
    // 删除别的账号的灵感后，列表重新合并所有账号
    const created = await w
      .locator(".topic-card")
      .filter({ hasText: "新灵感" })
      .getAttribute("data-topic");
    await w.locator(`[data-delete-topic="${created}"]`).click();
    await w.locator("#ask-confirm-ok").click();
    await w.waitForFunction(
      () => document.querySelectorAll(".topic-card").length === 2,
    );
    assert.equal(await w.locator(".topic-account").count(), 2);

    // 3. 把别的账号的灵感写成草稿：切到它的账号，进入写作页
    await w
      .locator('[data-write-topic="Demo_B/01_Topics/乙的灵感.md"]')
      .click();
    await w.locator("#title").waitFor();
    assert.equal(await w.locator("#title").inputValue(), "乙的第一行");
    assert.equal(
      await w.locator('[data-account="Demo_B"].active').count(),
      1,
      "切到灵感所在的账号",
    );
    assert.equal(await all.getAttribute("aria-pressed"), "false");
    assert.equal(await w.locator(".docs .doc-account").count(), 0);
    // 点头像回到账号范围后灵感库照旧
    await w.locator('[data-account="Demo_AI"]').click();
    await w.locator('[data-account="Demo_AI"].active').waitFor();
    await w.locator('[data-page="topics"]').click();
    await w.waitForFunction(
      () => document.querySelectorAll(".topic-card").length === 1,
    );
    assert.match(await w.locator(".topic-card").textContent(), /甲的第一行/);

    // 4. 在灵感库点「总览」停在原页；再到仪表盘；「新建文章」先选账号
    await all.click();
    await w
      .locator("[data-scope='all'].active")
      .waitFor();
    await w.waitForFunction(
      () => document.querySelectorAll(".topic-card").length === 2,
    );
    assert.equal(await w.locator('[data-page="topics"].chosen').count(), 1);
    await w.locator('[data-page="dashboard"]').click();
    await w.locator(".ov-page").waitFor();
    assert.equal(await w.locator('[data-page="dashboard"].chosen').count(), 1);
    assert.equal(await w.locator(".ov-account").count(), 2);
    assert.equal(await w.locator("#new-folder").isVisible(), false);
    assert.equal(await w.locator(".docs-project").count(), 0);
    assert.equal(
      await w.locator(".docs .doc.has-account .doc-account").count(),
      4,
      "每条草稿带账号头像",
    );
    await shot("scope-ui-dashboard-all");
    await w.locator("#new").click();
    await w.locator(`.account-pick-item[data-pick-account="Demo_AI"]`).click();
    await w.locator("#title").waitFor();
    assert.equal(await w.locator('[data-account="Demo_AI"].active').count(), 1);
    assert.equal(await all.getAttribute("aria-pressed"), "false");

    // 5. 日历：条目带账号头像；把侧栏草稿拖到某一天照常能排期；侧栏自己不是投放目标
    await all.click();
    await w.locator(".ov-page").waitFor();
    await w.locator('[data-page="calendar"]').click();
    await w.locator(".cal-page").waitFor();
    assert.equal(await w.locator("[data-cal-scope]").count(), 0);
    assert.equal(await w.locator('[data-page="calendar"].chosen').count(), 1);
    assert.ok(
      (await w.locator(".cal-grid .cal-chip .cal-avatar").count()) >= 2,
      "两个账号的已发布都带头像",
    );
    assert.equal(await w.locator(".cal-tray-group").count(), 2);
    const planned = [
      today.getFullYear(),
      String(today.getMonth() + 1).padStart(2, "0"),
      String(Math.min(today.getDate() + 1, 28)).padStart(2, "0"),
    ].join("-");
    await w.evaluate(
      ([date, id]) => {
        const dt = new DataTransfer();
        dt.setData("text/inkdesk-doc", id);
        document
          .querySelector(`.cal-cell[data-cal-date="${date}"]`)
          .dispatchEvent(
            new DragEvent("drop", {
              bubbles: true,
              cancelable: true,
              dataTransfer: dt,
            }),
          );
      },
      [planned, ids["丙稿"]],
    );
    await w
      .locator(`.cal-cell[data-cal-date="${planned}"] .cal-chip.is-planned`)
      .waitFor();
    const dropOnSidebar = () =>
      w.evaluate((id) => {
        const dt = new DataTransfer();
        dt.setData("text/inkdesk-doc", id);
        document.querySelector(".docs").dispatchEvent(
          new DragEvent("drop", {
            bubbles: true,
            cancelable: true,
            dataTransfer: dt,
          }),
        );
      }, ids["丙稿"]);
    await dropOnSidebar();
    await w.waitForTimeout(700);
    assert.ok(
      fs.existsSync(path.join(vaultRoot, "Demo_AI/02_Drafts/系列/丙稿.md")),
      "全部账号范围下侧栏不是投放目标，草稿留在原文件夹",
    );
    await shot("scope-ui-calendar-all");

    // 6. 素材库：配图是所有账号文章里的图；筛选带账号名；没选草稿时不能上传
    await call("project-upload", {
      id: ids["甲稿"],
      files: [{ name: "笔记.md", bytes: [...Buffer.from("# 你好")] }],
    });
    await w.locator('[data-page="materials"]').click();
    await w.locator(".gallery-card").first().waitFor();
    await w.waitForFunction(
      () => document.querySelectorAll(".gallery-card").length === 2,
    );
    assert.deepEqual(
      (await w.locator("#library-filter option").allTextContents())
        .slice(1)
        .sort(),
      [`${label.Demo_AI} · 甲稿`, `${label.Demo_B} · 乙稿`].sort(),
    );
    await shot("scope-ui-materials-all");
    await w.locator('[data-lib-tab="files"]').click();
    await w.locator("#project-files .material-preview-card").waitFor();
    assert.equal(
      await w.locator('[data-lib-tab="files"] .seg-count').textContent(),
      "1",
    );
    assert.deepEqual(
      (await w.locator("#library-filter option").allTextContents())
        .slice(1)
        .sort(),
      [
        `${label.Demo_AI} · 甲稿`,
        `${label.Demo_AI} · 未命名草稿`,
        `${label.Demo_AI} · 丙稿`,
        `${label.Demo_B} · 乙的第一行`,
        `${label.Demo_B} · 乙稿`,
      ].sort(),
      "筛选里是所有账号的草稿，带账号名",
    );
    assert.equal(await w.locator("#upload-reference").isDisabled(), true);
    await w
      .locator("#library-filter")
      .selectOption({ value: ids["乙稿"] });
    await w.locator("#upload-reference:not([disabled])").waitFor();
    await w.locator("#library-filter").selectOption("all");
    await w.locator("#upload-reference[disabled]").waitFor();
    // 点头像回到账号范围：只剩这个账号的配图和草稿
    await w.locator('[data-account="Demo_B"]').click();
    await w.locator('[data-account="Demo_B"].active').waitFor();
    await w.locator('[data-lib-tab="images"]').click();
    await w.waitForFunction(
      () => document.querySelectorAll(".gallery-card").length === 1,
    );
    assert.deepEqual(
      (await w.locator("#library-filter option").allTextContents()).sort(),
      ["全部配图", "乙稿"].sort(),
    );

    // 7. 已发布预览不改范围：总览不放已发布的列表，从全部账号的日历打开别的账号的已发布；
    //    返回后还在全部账号的日历
    await all.click();
    await w.locator('[data-page="calendar"]').click();
    await w.locator(".cal-page").waitFor();
    await w
      .locator(".cal-chip[data-cal-published]")
      .filter({ hasText: "甲旧文" })
      .click();
    await w.locator("#layout").waitFor();
    assert.equal(await all.getAttribute("aria-pressed"), "true");
    await w.locator("#layout").click();
    await w.locator(".cal-page").waitFor();
    assert.equal(await all.getAttribute("aria-pressed"), "true");
    assert.equal(
      await w.locator('[data-page="calendar"].chosen').count(),
      1,
    );
    assert.deepEqual(errors, []);
    console.log(
      "PASS scope-ui: overview tile, all-accounts topics/dashboard/calendar/materials/drafts, account picker, scope kept in preview",
    );
  } finally {
    if (app) await app.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
