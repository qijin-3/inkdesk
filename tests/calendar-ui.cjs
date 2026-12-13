// 日历页：月历、选中与菜单排期、拖放落点、从日历发布、全部账号范围与月份、切换账号、全部账号的仪表盘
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
  // 很早以前的已发布：不进当月日历
  write("Demo_B", "03_Archive", "乙的旧文", "2000-01-01");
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
    /** 未排期的草稿一篇一行：各占满一整行，一篇在另一篇下面 */
    const onePerLine = async (where) => {
      const boxes = [];
      for (let i = 0; i < (await tray.count()); i++)
        boxes.push(await tray.nth(i).boundingBox());
      const inner = await w
        .locator(".cal-tray")
        .evaluate(
          (n) =>
            n.clientWidth -
            parseFloat(getComputedStyle(n).paddingLeft) -
            parseFloat(getComputedStyle(n).paddingRight),
        );
      for (let i = 1; i < boxes.length; i++)
        assert.ok(
          boxes[i].y >= boxes[i - 1].y + boxes[i - 1].height - 1,
          `${where}：未排期的草稿一篇一行 ${JSON.stringify(boxes)}`,
        );
      for (const b of boxes)
        assert.ok(
          Math.abs(b.width - inner) <= 2,
          `${where}：每篇占满一行 ${JSON.stringify({ b, inner })}`,
        );
    };
    await onePerLine("当前账号");
    // 1b. 未排期在月历下方（宽屏、窄屏都是），占满宽度；已发布的条目也是卡片
    const trayBelow = async () => {
      const [card, trayBox] = await Promise.all([
        w.locator(".cal-card").boundingBox(),
        w.locator(".cal-tray").boundingBox(),
      ]);
      assert.ok(trayBox.y >= card.y + card.height - 1, "未排期要在月历下方");
      assert.ok(
        trayBox.x <= card.x + 1 && trayBox.width >= card.width - 1,
        "未排期要占满宽度",
      );
    };
    await trayBelow();
    const chipStyle = await cell(today)
      .locator(".cal-chip.is-published")
      .evaluate((el) => {
        const s = getComputedStyle(el);
        return { border: s.borderTopStyle, bg: s.backgroundColor };
      });
    assert.deepEqual(chipStyle, { border: "solid", bg: "rgb(255, 255, 255)" });
    /** 打开某一天的浮层（这一天已经选中就不再点，再点会把浮层收起来） */
    const openDay = async (date) => {
      if (
        !(await w.locator(`.cal-cell.is-selected[data-cal-date="${date}"]`).count())
      )
        await w.locator(`[data-cal-day="${date}"]`).click();
      await w.locator(".cal-day-pop").waitFor();
    };
    const pop = w.locator(".cal-day-pop");
    /** 从浮层里的按钮弹出来的小窗要贴着那个按钮（下方放不下时在上方），不能跑到窗口角上 */
    const near = (menu, anchor, what) => {
      const d = (a, b) => Math.abs(a - b) <= 8;
      assert.ok(
        menu &&
          d(menu.x, anchor.x) &&
          (d(menu.y, anchor.y + anchor.height + 6) ||
            d(menu.y + menu.height, anchor.y - 6)),
        what + " 要贴着按钮弹出：" + JSON.stringify({ menu, anchor }),
      );
    };
    const menuBox = (sel) =>
      w
        .locator(sel)
        .first()
        .evaluate((n) => n.closest(".cal-menu").getBoundingClientRect().toJSON());
    // 2. 点某一天 → 浮层贴着格子弹出（月历上方不再插卡片）→ 从菜单选一篇排到这天
    await openDay(planned);
    assert.match(await pop.textContent(), /1 篇计划/);
    assert.equal(await w.locator(".cal-day-card").count(), 0);
    const [cellBox, popBox] = await Promise.all([
      cell(planned).boundingBox(),
      pop.boundingBox(),
    ]);
    assert.ok(
      popBox.y >= cellBox.y + cellBox.height - 1 ||
        popBox.y + popBox.height <= cellBox.y + 1,
      "浮层在格子下方（放不下时在上方），不盖住格子",
    );
    const pickBox = await pop.locator("[data-cal-pick]").boundingBox();
    await pop.locator("[data-cal-pick]").click();
    assert.equal(await w.locator(".cal-menu [data-cal-pick-item]").count(), 2);
    // 某一天的浮层先收起，列表贴着按钮弹出（浮层挂在页面外层，层级最高，留在那里会盖住别的东西）
    assert.equal(await w.locator(".cal-day-pop").count(), 0);
    near(await menuBox(".cal-menu [data-cal-pick-item]"), pickBox, "选草稿的列表");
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
    // 选完两层浮层都收起，结果直接落在格子里
    assert.equal(await w.locator(".cal-menu, .cal-day-pop").count(), 0);
    await cell(planned).locator(".cal-chip.is-planned").nth(1).waitFor();
    // 3. 改期
    await openDay(planned);
    const rescheduleBox = await pop
      .locator(`[data-cal-reschedule="${ids["未排期甲"]}"]`)
      .boundingBox();
    assert.match(
      await nextToast(async () => {
        await pop.locator(`[data-cal-reschedule="${ids["未排期甲"]}"]`).click();
        assert.equal(await w.locator(".cal-day-pop").count(), 0);
        near(
          await menuBox("#cal-reschedule-date"),
          rescheduleBox,
          "改期的日期框",
        );
        await w.locator("#cal-reschedule-date").fill(other);
      }),
      /^已改期到 \d+月\d+日$/,
    );
    assert.match(read("未排期甲"), new RegExp("发布时间: " + other));
    // 4. 取消排期
    await openDay(other);
    assert.equal(
      await nextToast(() =>
        pop.locator(`[data-cal-unschedule="${ids["未排期甲"]}"]`).click(),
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
    // 6. Escape 关掉浮层并取消高亮；点别处也是
    await openDay(planned);
    assert.equal(await w.locator(".cal-cell.is-selected").count(), 1);
    await w.keyboard.press("Escape");
    await pop.waitFor({ state: "detached" });
    assert.equal(await w.locator(".cal-cell.is-selected").count(), 0);
    await openDay(planned);
    await w.locator(".cal-month strong").click();
    await pop.waitFor({ state: "detached" });
    assert.equal(await w.locator(".cal-cell.is-selected").count(), 0);
    // 7. 从日历发布：留在日历，条目变成已发布，发布日期写进 YAML
    await openDay(planned);
    await pop.locator(`[data-cal-publish="${ids["计划稿"]}"]`).click();
    await w.locator("#publish-modal").waitFor();
    // 点「发布」浮层先收起：它的层级比确认框高，留着会盖住确认框的按钮
    assert.equal(await w.locator(".cal-day-pop").count(), 0);
    assert.equal(await w.locator(".cal-cell.is-selected").count(), 0);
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
    // 8. 全部账号：侧栏最左的「总览」；条目带头像；月份导航不改变范围
    await w.locator('[data-scope="all"]').click();
    await w.locator('[data-scope="all"].active').waitFor();
    assert.equal(
      await w.locator("[data-cal-scope]").count(),
      0,
      "日历页不再有自己的范围切换",
    );
    assert.equal(await w.locator('[data-page="calendar"].chosen').count(), 1);
    assert.equal(await w.locator(".cal-tray-group").count(), 1);
    await onePerLine("全部账号");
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
      await w.locator('[data-scope="all"].active').count(),
      1,
      "切月份后范围不变",
    );
    if (shots) {
      fs.mkdirSync(shots, { recursive: true });
      await w.screenshot({ path: path.join(shots, "calendar-ui-all.png") });
    }
    // 8b. 收起：只剩月份条，未排期紧跟着在下面；刷新后保持；展开恢复
    //     （刷新后范围回到当前账号：范围只记在内存里）
    await w.locator("[data-cal-toggle]").click();
    assert.equal(await w.locator(".cal-grid").isVisible(), false);
    assert.equal(await w.locator(".cal-weekdays").isVisible(), false);
    assert.equal(await w.locator("[data-cal-toggle]").textContent(), "展开");
    // 展开收起是图标加文字的按钮
    assert.equal(
      await w.locator("[data-cal-toggle] svg").count(),
      1,
      "展开按钮带图标",
    );
    const [bar, trayNear] = await Promise.all([
      w.locator(".cal-bar").boundingBox(),
      w.locator(".cal-tray").boundingBox(),
    ]);
    assert.ok(
      trayNear.y >= bar.y + bar.height &&
        trayNear.y <= bar.y + bar.height + 90,
      "收起后未排期紧跟着月份条：" + JSON.stringify({ bar, trayNear }),
    );
    await trayBelow();
    await w.reload();
    await w.locator('[data-page="calendar"]').click();
    await w.locator('[data-cal-toggle][aria-expanded="false"]').waitFor();
    assert.equal(await w.locator(".cal-grid").isVisible(), false, "刷新后仍是收起");
    assert.equal(
      await w.locator('[data-scope="all"].active').count(),
      0,
      "刷新后回到当前账号",
    );
    await w.locator("[data-cal-toggle]").click();
    await w.locator(".cal-grid").waitFor();
    assert.equal(await w.locator("[data-cal-toggle]").textContent(), "收起");
    assert.equal(
      await w.locator("[data-cal-toggle] svg").count(),
      1,
      "收起按钮带图标",
    );
    // 8c. 未排期的草稿点一下 → 选日期 → 排到那天
    assert.match(
      await nextToast(async () => {
        await w
          .locator(".cal-tray .cal-chip.is-unscheduled")
          .filter({ hasText: "未排期甲" })
          .click();
        await w.locator("#cal-schedule-date").fill(planned);
      }),
      /^已排到 \d+月\d+日$/,
    );
    assert.match(read("未排期甲"), new RegExp("发布时间: " + planned));
    await cell(planned).locator(".cal-chip.is-planned").waitFor();
    // 9. 切换账号：停在日历，这个账号的日历没有内容
    await w.locator('[data-account="Demo_B"]').click();
    await w.locator('[data-account="Demo_B"].active').waitFor();
    assert.equal(await w.locator(".cal-page").count(), 1);
    assert.equal(await w.locator(".cal-chip").count(), 0);
    // 10. 总览 = 全部账号：在仪表盘点「总览」停在仪表盘，内容换成所有账号的；
    //     看板；跨账号打开草稿（回到账号范围）；已发布预览（范围不变）；账号卡
    await w.locator('[data-page="dashboard"]').click();
    await w.locator(".stats").waitFor();
    await w.locator('[data-scope="all"]').click();
    await w.locator(".ov-page").waitFor();
    assert.equal(await w.locator('[data-page="dashboard"].chosen').count(), 1);
    assert.equal(await w.locator(".stats").count(), 0);
    assert.equal(
      await w.locator("#import-notes").count(),
      0,
      "全部账号时不显示「更新数据」",
    );
    assert.equal(await w.locator(".ov-account").count(), 2);
    const card = await w
      .locator('.ov-account[data-cal-account="Demo_AI"]')
      .innerHTML();
    assert.match(card, /<small>草稿<\/small><strong>2<\/strong>/);
    assert.match(card, /<small>本月已发布<\/small><strong>2<\/strong>/);
    assert.equal(
      await w.locator(".ov-row[data-cal-published]").count(),
      0,
      "总览不放已发布的笔记列表",
    );
    if (shots) await w.screenshot({ path: path.join(shots, "overview-ui.png") });
    await w.locator("[data-cal-board]").click();
    await w.locator(".cal-page").waitFor();
    assert.equal(await w.locator('[data-scope="all"].active').count(), 1);
    await w.locator('[data-page="dashboard"]').click();
    await w.locator(".ov-page").waitFor();
    // 当前账号是 Demo_B；计划行属于 Demo_AI → 先切账号再打开草稿，并回到账号范围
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
    assert.equal(
      await w.locator('[data-scope="all"].active').count(),
      0,
      "打开草稿后回到账号范围",
    );
    // 在写作页点「总览」：跳到仪表盘
    await w.locator('[data-scope="all"]').click();
    await w.locator(".ov-page").waitFor();
    // 总览不放已发布的列表：从全部账号的日历打开已发布预览，范围不变；返回后还在全部账号的日历
    await w.locator('[data-page="calendar"]').click();
    await w.locator(".cal-page").waitFor();
    await w
      .locator(".cal-chip[data-cal-published]")
      .filter({ hasText: "旧文" })
      .first()
      .click();
    await w.locator("#layout").waitFor();
    assert.equal(
      await w.locator(".account-avatar-btn.active").count(),
      1,
      "预览里选中的是总览",
    );
    assert.equal(await w.locator("[data-scope='all'].active").count(), 1);
    await w.locator("#layout").click();
    await w.locator(".cal-page").waitFor();
    assert.equal(
      await w.locator("[data-scope='all'].active").count(),
      1,
      "返回后还在全部账号",
    );
    // 点账号卡：切到这个账号，显示它的仪表盘
    await w.locator('[data-page="dashboard"]').click();
    await w.locator(".ov-page").waitFor();
    await w.locator('.ov-account[data-cal-account="Demo_B"]').click();
    await w.locator(".stats").waitFor();
    assert.equal(await w.locator('[data-account="Demo_B"].active').count(), 1);
    assert.equal(await w.locator("[data-scope='all'].active").count(), 0);
    assert.deepEqual(errors, []);
    console.log(
      "PASS calendar-ui: month grid, pick/reschedule/unschedule, drop, publish, all-accounts scope, account switch, overview dashboard",
    );
  } finally {
    if (app) await app.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
