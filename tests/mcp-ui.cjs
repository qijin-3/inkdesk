// 设置里的「MCP」页签：本机连接默认关；打开后助手能通过 MCP 读写，写入的排期文章不刷新就出现
const { _electron: electron } = require("@playwright/test");
const assert = require("node:assert/strict");
const fs = require("node:fs"),
  net = require("node:net"),
  os = require("node:os"),
  path = require("node:path");
(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "inkdesk-mcp-ui-"));
  const vaultRoot = path.join(dir, "Content_OS");
  for (const acc of ["Demo_AI", "Demo_B"])
    for (const s of ["00_Profile", "01_Topics", "02_Drafts", "03_Archive"])
      fs.mkdirSync(path.join(vaultRoot, acc, s), { recursive: true });
  const today = new Date();
  const ymd = (day) =>
    [
      today.getFullYear(),
      String(today.getMonth() + 1).padStart(2, "0"),
      String(day).padStart(2, "0"),
    ].join("-");
  const write = (rel, text) => {
    fs.mkdirSync(path.dirname(path.join(vaultRoot, rel)), {
      recursive: true,
    });
    fs.writeFileSync(path.join(vaultRoot, rel), text);
  };
  write("Demo_AI/02_Drafts/甲稿.md", `---\n标题: 甲稿\n---\n甲稿正文`);
  write(
    "Demo_AI/03_Archive/旧文.md",
    `---\n发布时间: ${ymd(Math.min(today.getDate(), 28))}\n观看量: 120\n---\n旧文正文`,
  );
  const env = { ...process.env, INKDESK_DATA: dir, INKDESK_VAULT: vaultRoot };
  delete env.ELECTRON_RUN_AS_NODE;
  const shots = process.env.INKDESK_UI_SHOTS;
  // 先把 3847 起的 21 个端口都占上（默认端口被占会往后试这么多）：这时打开开关监听不上
  const blockers = [];
  const block = (port) =>
    new Promise((resolve, reject) => {
      const s = net.createServer();
      // 本来就被别的程序占着的也算占着；这个脚本后面还要用 3847，占不上就跑不了
      s.once("error", (e) =>
        e.code === "EADDRINUSE" ? resolve() : reject(e),
      );
      s.listen(port, "127.0.0.1", () => {
        blockers.push(s);
        resolve();
      });
    });
  const release = () =>
    Promise.all(
      blockers.splice(0).map((s) => new Promise((r) => s.close(() => r()))),
    );
  let app;
  try {
    for (let p = 3847; p <= 3867; p++) await block(p);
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
    const shot = async (name) => {
      if (!shots) return;
      fs.mkdirSync(shots, { recursive: true });
      await w.screenshot({ path: path.join(shots, name + ".png") });
    };
    await w.locator(".account").waitFor();

    // 1. 默认关：没在监听，页签里只有开关
    assert.equal((await call("mcp-status")).running, false);
    await w.locator('[data-page="settings"]').click();
    await w.locator('[data-settings-tab="mcp"]').click();
    await w.locator("#mcp-enable").waitFor();
    assert.equal(await w.locator("#mcp-enable").isChecked(), false);
    assert.equal(await w.locator("#mcp-url").count(), 0);
    await shot("mcp-settings-off");

    // 1b. 端口全被占着时打开：开关保持打开，红字说清原因和下一步，不出现英文报错
    await w.locator("#mcp-enable").click();
    await w.locator(".mcp-error").waitFor();
    assert.equal(await w.locator("#mcp-enable").isChecked(), true);
    assert.equal((await call("mcp-status")).running, false);
    assert.equal(
      await w.locator(".mcp-error").textContent(),
      "本机连接没打开：本机 3847 到 3867 这些端口都被别的程序占着。关掉占用它们的程序，再点「重新打开」。重新打开",
    );
    await w.waitForFunction(
      () => !/已打开本机连接/.test(document.querySelector("#toast")?.textContent || ""),
    );
    await shot("mcp-settings-error");
    //   腾出端口后点「重新打开」：监听上了，红字消失
    await release();
    await w.locator("#mcp-retry").click();
    await w.locator("#mcp-retry").waitFor({ state: "detached" });
    assert.equal((await call("mcp-status")).running, true);
    assert.match(await w.locator("#toast").textContent(), /已重新打开本机连接/);
    await w.locator("#mcp-enable").click();
    await w.locator("#mcp-url").waitFor({ state: "detached" });

    // 2. 打开：出现实际地址，接入配置里带着令牌
    await w.locator("#mcp-enable").click();
    await w.locator("#mcp-url").waitFor();
    const status = await call("mcp-status");
    assert.equal(status.running, true);
    assert.equal(await w.locator("#mcp-url").inputValue(), status.url);
    const token = (await call("load")).mcp.token;
    assert.ok(
      (await w.locator("#mcp-snippet-text").textContent()).includes(token),
    );
    await w.locator('[data-mcp-snippet="claude-code"]').click();
    assert.match(
      await w.locator("#mcp-snippet-text").textContent(),
      /^claude mcp add/,
    );
    // 选中的页签看得出是选中的（等底色过渡完再截图，免得拍在半路）
    await w.waitForFunction(
      () =>
        getComputedStyle(
          document.querySelector('[data-mcp-snippet="claude-code"]'),
        ).backgroundColor === "rgb(26, 26, 26)",
    );
    await shot("mcp-settings-on");

    // 3. 从测试进程当一次助手：握手、清单、读取
    let sid = "";
    const mcp = async (method, params) => {
      const res = await fetch(status.url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer " + token,
          ...(sid ? { "Mcp-Session-Id": sid } : {}),
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: Date.now(), method, params }),
      });
      sid ||= res.headers.get("mcp-session-id") || "";
      return res.json();
    };
    assert.equal(
      (
        await mcp("initialize", {
          protocolVersion: "2025-11-25",
          capabilities: {},
          clientInfo: { name: "zcode", version: "test" },
        })
      ).result.protocolVersion,
      "2025-11-25",
    );
    assert.equal((await mcp("tools/list")).result.tools.length, 5);
    const accounts = await mcp("tools/call", {
      name: "list_accounts",
      arguments: {},
    });
    assert.equal(accounts.result.structuredContent.accounts.length, 2);
    const published = await mcp("tools/call", {
      name: "list_published",
      arguments: { account: "Demo_AI" },
    });
    assert.equal(
      published.result.structuredContent.articles[0].metrics.views,
      120,
    );

    // 4. 写入：停在日历页，不刷新就出现；提示带「查看」
    await w.locator('[data-page="calendar"]').click();
    await w.locator(".cal-page").waitFor();
    const planned = ymd(Math.min(today.getDate() + 3, 28));
    const written = await mcp("tools/call", {
      name: "create_scheduled_draft",
      arguments: {
        account: "Demo_AI",
        title: "MCP 排入的稿",
        content: "通过 MCP 写进来的正文。",
        publish_date: planned,
      },
    });
    assert.equal(
      written.result.isError,
      undefined,
      written.result.content?.[0]?.text,
    );
    await w
      .locator(`.cal-cell[data-cal-date="${planned}"] .cal-chip.is-planned`)
      .waitFor();
    const toast = w.locator("#toast.show");
    await toast.waitFor();
    assert.match(
      await toast.textContent(),
      /ZCode 新建了一篇排期文章《MCP 排入的稿》/,
    );
    await shot("mcp-written-calendar");
    await toast.getByRole("button", { name: "查看" }).click();
    await w.locator("#title").waitFor();
    assert.equal(await w.locator("#title").inputValue(), "MCP 排入的稿");
    assert.match(await w.locator(".byline-origin").textContent(), /来自 ZCode/);
    await shot("mcp-written-byline");

    // 5. 正在写作时不重建编辑器；补绘不打断正在做的操作
    const keep = () =>
      w.evaluate(() => document.querySelector(".ProseMirror")?.dataset.keep);
    const mark = () =>
      w.evaluate(() => {
        document.querySelector(".ProseMirror").dataset.keep = "1";
      });
    const viaMcp = async (title) => {
      const r = await mcp("tools/call", {
        name: "create_scheduled_draft",
        arguments: {
          account: "Demo_AI",
          title,
          content: "正文",
          publish_date: planned,
        },
      });
      assert.equal(
        r.result.structuredContent.created,
        true,
        r.result.content?.[0]?.text,
      );
      await w.waitForFunction(
        (t) =>
          (document.querySelector("#toast")?.textContent || "").includes(
            `《${t}》`,
          ),
        title,
      );
    };
    // 补绘最迟在停手 0.7 秒后再过 0.25 秒发生：等过这个点页面还没动，才算没打断
    const settle = () => w.waitForTimeout(1200);
    await w.locator(".ProseMirror").focus();
    await mark();
    await viaMcp("第二篇");
    await settle();
    assert.equal(await keep(), "1", "正在写作时编辑器不重建");
    assert.equal(await w.locator(".docs .doc", { hasText: "第二篇" }).count(), 0);
    //   这时点「预览」：补绘要等这一下点完，点击不能被吃掉
    await w.locator("#layout").click();
    await w.locator(".workspace.preview-mode").waitFor();
    await w.locator("#layout").click();
    await w.locator(".ProseMirror").waitFor();
    //   点完停手，侧栏自己补上（进退出预览只换正文区，不带侧栏）
    await w
      .locator(".docs .doc", { hasText: "第二篇" })
      .waitFor({ timeout: 6000 });
    //   连着两批写入：只等一次，补绘也只重绘一次
    await w.locator(".ProseMirror").focus();
    await mark();
    //   标题长的时候提示条里自己换行，「查看」不折成两行
    await viaMcp("第三篇" + "很长的标题".repeat(5));
    const view = await w.locator("#toast.show button").boundingBox();
    assert.ok(view && view.height < 40, "「查看」被挤折行了：" + JSON.stringify(view));
    await shot("mcp-toast-long-title");
    await viaMcp("第四篇");
    await settle();
    assert.equal(await keep(), "1");
    await w.evaluate(() => {
      window.__mains = 0;
      new MutationObserver((rows) => {
        for (const r of rows)
          for (const n of r.addedNodes) if (n.id === "main") window.__mains++;
      }).observe(document.querySelector("#app"), { childList: true });
    });
    await w.evaluate(() => document.activeElement?.blur());
    await w.locator(".docs .doc", { hasText: "第四篇" }).waitFor();
    assert.equal(
      await w.evaluate(() => window.__mains),
      1,
      "离开输入处后只重绘一次",
    );
    assert.equal(await keep(), undefined, "焦点离开后重绘");

    // 6. MCP 建的草稿在页面里接着编辑、保存，不弹冲突提示，内容落盘
    await w.locator(".docs .doc", { hasText: "第二篇" }).click();
    await w.locator(".ProseMirror").click();
    await w.keyboard.type("补一句");
    // 保存是防抖的：直接看磁盘上的文件有没有带上这句话
    const file = path.join(vaultRoot, "Demo_AI/02_Drafts/第二篇.md");
    for (
      let i = 0;
      i < 40 && !fs.readFileSync(file, "utf8").includes("补一句");
      i++
    )
      await new Promise((r) => setTimeout(r, 250));
    assert.match(fs.readFileSync(file, "utf8"), /补一句/);
    assert.equal(await w.locator(".modal").count(), 0);

    // 6b. 日历页开着某一天的浮层时不重绘（浮层不会被收掉）；收起后自己补上
    await w.locator('[data-page="calendar"]').click();
    await w.locator(".cal-page").waitFor();
    await w.locator(`[data-cal-day="${planned}"]`).click();
    await w.locator(".cal-day-pop").waitFor();
    await viaMcp("第五篇");
    await settle();
    assert.equal(await w.locator(".cal-day-pop").count(), 1, "浮层还开着");
    assert.equal(
      await w.locator(".docs .doc", { hasText: "第五篇" }).count(),
      0,
      "浮层开着时不重绘",
    );
    // 点页面空白处收起浮层
    await w.mouse.click(700, 88);
    await w.locator(".cal-day-pop").waitFor({ state: "detached" });
    await w
      .locator(".docs .doc", { hasText: "第五篇" })
      .waitFor({ timeout: 6000 });

    // 7. 最近调用有记录；关掉后连接被拒
    await w.locator('[data-page="settings"]').click();
    await w.locator('[data-settings-tab="mcp"]').click();
    await w.locator(".mcp-audit li").first().waitFor();
    assert.match(
      await w.locator(".mcp-audit").textContent(),
      /写入排期文章《第五篇》/,
    );
    // 写入的提示 8 秒后自己收起（时长在单测里卡过）
    await w.locator("#toast.show").waitFor({ state: "hidden", timeout: 15000 });
    await shot("mcp-settings-audit");
    await w.locator("#mcp-enable").click();
    await w.locator("#mcp-url").waitFor({ state: "detached" });
    assert.equal((await call("mcp-status")).running, false);
    await assert.rejects(
      fetch(status.url, {
        method: "POST",
        headers: { Authorization: "Bearer " + token },
        body: "{}",
      }),
    );

    assert.deepEqual(errors, []);
    console.log(
      "PASS mcp-ui: MCP tab off by default, ports-all-taken shows Chinese reason and retry, enable shows address and token, handshake/list/read over loopback, scheduled draft appears without reload with toast and byline origin, redraw waits while typing / mid-click / with a popover open and happens once, editable afterwards, audit list, toast auto-hides, off closes the port",
    );
  } finally {
    if (app) await app.close();
    await release();
    fs.rmSync(dir, { recursive: true, force: true });
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
