// 日历页：月历、选中与菜单排期、拖放落点、从日历发布、范围与月份、切换账号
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
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "inkdesk-calendar-ui-"));
  const vaultRoot = path.join(dir, "Content_OS");
  for (const acc of ["Demo_AI", "Demo_B"])
    for (const s of ["00_Profile", "01_Topics", "02_Drafts", "03_Archive"])
      fs.mkdirSync(path.join(vaultRoot, acc, s), { recursive: true });
  const base = new Date();
  base.setHours(12, 0, 0, 0);
  const lastDay = new Date(base.getFullYear(), base.getMonth() + 1, 0).getDate();
  // 计划日期落在当月：月末几天就排到今天
  const planned = ymd(
    new Date(base.getTime() + (base.getDate() > lastDay - 4 ? 0 : 3) * 86400000),
  );
  const first = new Date(base.getFullYear(), base.getMonth(), 1, 12);
  const other = ymd(
    new Date(first.getTime() + (planned === ymd(first) ? 86400000 : 0)),
  );
  const today = ymd(base);
  const write = (acc, sub, name, date) =>
    fs.writeFileSync(
      path.join(vaultRoot, acc, sub, name + ".md"),
      `---\n发布时间: ${date}\n---\n${name}正文`,
    );
  write("Demo_AI", "02_Drafts", "计划稿", planned);
  write("Demo_AI", "02_Drafts", "未排期甲", "null");
  write("Demo_AI", "02_Drafts", "未排期乙", "null");
  write("Demo_AI", "03_Archive", "旧文", today);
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
    const ids = await w.evaluate(async () => {
      const s = await window.desk.call("load");
      return Object.fromEntries(s.documents.map((x) => [x.title, x.id]));
    });
    const read = (name) =>
      fs.readFileSync(
        path.join(vaultRoot, "Demo_AI/02_Drafts", name + ".md"),
        "utf8",
      );
    const cell = (date) => w.locator(`.cal-cell[data-cal-date="${date}"]`);
    /** 等上一条提示消失 → 操作 → 等新提示出现并读文案 */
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
    const drop = (date, type, id) =>
      w.evaluate(
        ({ date, type, id }) => {
          const dt = new DataTransfer();
          dt.setData(type, id);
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
        { date, type, id },
      );
    /** 轮询磁盘结果（写入经由 IPC，时间不固定） */
    const eventually = async (ok, what) => {
      for (let i = 0; i < 40 && !ok(); i++) await w.waitForTimeout(100);
      assert.ok(ok(), what);
    };
    // 1. 月历、图例、计划项落在对应日期
    await w.locator('[data-page="calendar"]').click();
    await w.locator(".cal-page").waitFor();
    assert.equal(await w.locator('[data-page="calendar"].chosen').count(), 1);
    assert.equal(await w.locator(".cal-day").count(), lastDay);
    const legend = await w.locator(".cal-legend").textContent();
    assert.match(legend, /已发布 1/);
    assert.match(legend, /计划 1/);
    assert.equal(await cell(planned).locator(".cal-chip.is-planned").count(), 1);
    assert.equal(await cell(today).locator(".cal-chip.is-published").count(), 1);
    const tray = w.locator(".cal-tray .cal-chip.is-unscheduled");
    assert.equal(await tray.count(), 2);
    assert.equal(await tray.first().getAttribute("draggable"), "true");
    // 2. 选中某天 → 从菜单选一篇排到这天
    await w.locator(`[data-cal-day="${planned}"]`).click();
    await w.locator(".cal-day-card").waitFor();
    assert.match(await w.locator(".cal-day-card").textContent(), /1 篇计划/);
    await w.locator("[data-cal-pick]").click();
    assert.equal(await w.locator(".cal-menu [data-cal-pick-item]").count(), 2);
    // 浮层按仓库索引排序，不假设谁在前：按标题取
    assert.match(
      await nextToast(() =>
        w
          .locator(".cal-menu [data-cal-pick-item]")
          .filter({ hasText: "未排期甲" })
          .click(),
      ),
      /^已排到 \d+月\d+日$/,
    );
    assert.match(read("未排期甲"), new RegExp("发布时间: " + planned));
    assert.equal(await w.locator(".cal-day-card .cal-row").count(), 2);
    assert.equal(await w.locator(".cal-menu").count(), 0, "选完浮层收起");
    // 3. 改期
    assert.match(
      await nextToast(async () => {
        await w.locator(`[data-cal-reschedule="${ids["未排期甲"]}"]`).click();
        await w.locator("#cal-reschedule-date").fill(other);
      }),
      /^已改期到 \d+月\d+日$/,
    );
    assert.match(read("未排期甲"), new RegExp("发布时间: " + other));
    // 4. 取消排期
    await w.locator(`[data-cal-day="${other}"]`).click();
    assert.equal(
      await nextToast(() =>
        w.locator(`[data-cal-unschedule="${ids["未排期甲"]}"]`).click(),
      ),
      "已取消排期",
    );
    assert.doesNotMatch(read("未排期甲"), /发布时间: 20\d\d-/);
    // 5. 拖放落点：侧栏草稿与日历条目两种类型都能排到某一天
    await drop(planned, "text/inkdesk-doc", ids["未排期乙"]);
    await eventually(
      () => new RegExp("发布时间: " + planned).test(read("未排期乙")),
      "侧栏草稿类型应能排期",
    );
    await drop(other, "text/inkdesk-schedule", ids["未排期乙"]);
    await eventually(
      () => new RegExp("发布时间: " + other).test(read("未排期乙")),
      "日历条目类型应能改期",
    );
    // 6. Escape 退出选中
    await w.locator(`[data-cal-day="${planned}"]`).click();
    await w.locator(".cal-day-card").waitFor();
    await w.keyboard.press("Escape");
    await w.locator(".cal-day-card").waitFor({ state: "detached" });
    // 7. 从日历发布：留在日历，条目变成已发布，发布日期写进 YAML
    await w.locator(`[data-cal-day="${planned}"]`).click();
    await w.locator(`[data-cal-publish="${ids["计划稿"]}"]`).click();
    await w.locator("#publish-modal").waitFor();
    await w.locator("#publish-ok").click();
    await w
      .locator(`[data-cal-publish="${ids["计划稿"]}"]`)
      .waitFor({ state: "detached" });
    assert.equal(await cell(planned).locator(".cal-chip.is-planned").count(), 0);
    // 现在发：归档日期是今天，条目落在今天那一格
    assert.equal(
      await cell(today)
        .locator(".cal-chip.is-published")
        .filter({ hasText: "计划稿" })
        .count(),
      1,
    );
    assert.equal(await w.locator(".cal-page").count(), 1, "发布后留在日历");
    assert.match(
      fs.readFileSync(
        path.join(vaultRoot, "Demo_AI/03_Archive/计划稿.md"),
        "utf8",
      ),
      new RegExp("发布时间: " + today),
    );
    // 8. 全部账号范围与月份导航
    await w.locator('[data-cal-scope="all"]').click();
    assert.equal(
      await w.locator('[data-cal-scope="all"]').getAttribute("aria-pressed"),
      "true",
    );
    assert.equal(await w.locator(".cal-tray-group").count(), 1);
    assert.ok(
      (await w.locator(".cal-chip .cal-avatar").count()) > 0,
      "全部账号下条目带头像",
    );
    const label = await w.locator(".cal-month strong").textContent();
    await w.locator('[data-cal-shift="1"]').click();
    assert.notEqual(await w.locator(".cal-month strong").textContent(), label);
    await w.locator("[data-cal-today]").click();
    assert.equal(await w.locator(".cal-month strong").textContent(), label);
    assert.equal(
      await w.locator('[data-cal-scope="all"]').getAttribute("aria-pressed"),
      "true",
      "切月份后范围不变",
    );
    if (shots) {
      fs.mkdirSync(shots, { recursive: true });
      await w.screenshot({ path: path.join(shots, "calendar-ui-all.png") });
    }
    // 9. 切换账号：停在日历，范围回到当前账号
    await w.locator('[data-account="Demo_B"]').click();
    await w.locator('[data-cal-scope="account"][aria-pressed="true"]').waitFor();
    assert.equal(await w.locator(".cal-page").count(), 1);
    assert.equal(await w.locator(".cal-chip").count(), 0);
    // 10. 总览：账号卡、列表、跳到排期看板、跨账号打开草稿与账号仪表盘
    await w.locator('[data-page="overview"]').click();
    await w.locator(".ov-page").waitFor();
    assert.equal(await w.locator(".ov-account").count(), 2);
    const card = await w
      .locator('.ov-account[data-cal-account="Demo_AI"]')
      .innerHTML();
    assert.match(card, /<small>草稿<\/small><strong>2<\/strong>/);
    assert.match(card, /<small>本月已发布<\/small><strong>2<\/strong>/);
    assert.ok(
      (await w.locator(".ov-list .ov-row[data-cal-published]").count()) >= 1,
    );
    if (shots) await w.screenshot({ path: path.join(shots, "overview-ui.png") });
    await w.locator("[data-cal-board]").click();
    await w.locator(".cal-page").waitFor();
    assert.equal(
      await w.locator('[data-cal-scope="all"]').getAttribute("aria-pressed"),
      "true",
    );
    await w.locator('[data-page="overview"]').click();
    // 当前账号是 Demo_B；计划行属于 Demo_AI → 先切账号再打开草稿
    const row = w.locator(".ov-row[data-cal-draft]").first();
    const rowTitle = await row.locator(".ov-title").textContent();
    await row.click();
    await w.locator("#title").waitFor();
    assert.equal(await w.locator("#title").inputValue(), rowTitle);
    assert.equal(
      await w.locator('[data-account="Demo_AI"].active').count(),
      1,
      "打开别的账号的草稿后，当前账号跟着切过去",
    );
    await w.locator('[data-page="overview"]').click();
    await w.locator('.ov-account[data-cal-account="Demo_B"]').click();
    await w.locator('[data-page="dashboard"].chosen').waitFor();
    assert.equal(await w.locator(".stats").count(), 1);
    assert.deepEqual(errors, []);
    console.log(
      "PASS calendar-ui: month grid, pick/reschedule/unschedule, drop, publish, scope, account switch, overview",
    );
  } finally {
    if (app) await app.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
