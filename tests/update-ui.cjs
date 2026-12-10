// 检测更新：被限流、被拒、找不到发布记录、有新版、已是最新，提示条各说什么。
// 只有 GitHub 的回应是替身（在主进程里换掉 net.request，形状照 GitHub 文档）；
// 报错经 IPC 到页面、页面判断显不显示、提示条怎么写，都是真的。
const { _electron: electron } = require("@playwright/test");
const assert = require("node:assert/strict");
const fs = require("node:fs"),
  os = require("node:os"),
  path = require("node:path");
(async () => {
  const launchedAt = Date.now();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "inkdesk-update-ui-"));
  const vaultRoot = path.join(dir, "Content_OS");
  for (const s of ["00_Profile", "01_Topics", "02_Drafts", "03_Archive"])
    fs.mkdirSync(path.join(vaultRoot, "Demo_AI", s), { recursive: true });
  const env = { ...process.env, INKDESK_DATA: dir, INKDESK_VAULT: vaultRoot };
  delete env.ELECTRON_RUN_AS_NODE;
  let app;
  try {
    app = await electron.launch({
      args: [path.resolve(__dirname, "..", "main.cjs")],
      env,
    });
    // 换掉主进程里的网络层：检测更新拿到的回应由 respondWith 指定
    const replaced = await app.evaluate(({ net }) => {
      let next = { status: 200, body: "{}" };
      globalThis.respondWith = (spec) => {
        next = spec;
      };
      const original = net.request;
      net.request = () => {
        const handlers = {};
        return {
          setHeader() {},
          on(event, cb) {
            handlers[event] = cb;
          },
          end() {
            setImmediate(() => {
              const res = {
                statusCode: next.status,
                headers: next.headers || {},
                on(event, cb) {
                  handlers["response:" + event] = cb;
                },
              };
              handlers.response(res);
              handlers["response:data"](Buffer.from(next.body || ""));
              handlers["response:end"]();
            });
          },
        };
      };
      return net.request !== original;
    });
    assert.ok(replaced, "主进程的网络层换不掉，这个脚本测不到东西");
    const respondWith = (spec) => app.evaluate((_, s) => globalThis.respondWith(s), spec);
    const w = await app.firstWindow();
    w.setDefaultTimeout(9000);
    const errors = [];
    w.on("pageerror", (e) => errors.push(e.message));
    /** 等提示条里出现这段话 */
    const toastHas = (text) =>
      w.waitForFunction(
        (t) => (document.querySelector("#toast")?.textContent || "").includes(t),
        text,
        { timeout: 20000 },
      );
    const checkSees = async (spec, expected) => {
      await respondWith(spec);
      await w.locator("#check-update").click();
      await toastHas(expected);
      assert.equal(await w.locator("#toast").textContent(), expected);
    };
    await w.locator('[data-page="settings"]').click();
    // 启动 2.5 秒后应用会自己检测一次（不提示）；等它过去，免得它取走下面指定的回应
    await w.waitForTimeout(Math.max(0, 5000 - (Date.now() - launchedAt)));
    // 这样启动时应用读不到自己的版本号，报的是 Electron 的版本，所以向应用自己问
    const current = await app.evaluate(({ app }) => app.getVersion());
    const newer = `${Number(current.split(".")[0]) + 1}.0.0`;

    // 1. 被限流：说清原因、什么时候可以再试、另一条路
    const resetSeconds = Math.floor(Date.now() / 1000) + 900;
    const resetAt = new Date(resetSeconds * 1000).toLocaleTimeString("zh-CN", {
      hour: "2-digit",
      minute: "2-digit",
    });
    await checkSees(
      {
        status: 403,
        headers: {
          "x-ratelimit-limit": "60",
          "x-ratelimit-remaining": "0",
          "x-ratelimit-reset": String(resetSeconds),
        },
        body: JSON.stringify({ message: "API rate limit exceeded" }),
      },
      `检测更新失败：请求被 GitHub 暂时限制，请在 ${resetAt} 后再试，或到「发布页」手动下载`,
    );
    // 2. 被拒但不是限流
    await checkSees(
      { status: 403, body: JSON.stringify({ message: "Forbidden" }) },
      "检测更新失败：请求被 GitHub 拒绝，请稍后再试，或到「发布页」手动下载",
    );
    // 3. 找不到发布记录
    await checkSees(
      { status: 404, body: JSON.stringify({ message: "Not Found" }) },
      "检测更新失败：找不到 GitHub Release：还没有发布过版本，或仓库地址不对，或仓库不是公开的。",
    );
    // 4. 有新版
    const release = (tag) => ({
      status: 200,
      body: JSON.stringify({
        tag_name: tag,
        body: "说明",
        assets: [
          {
            name: `Aster-mac-arm64-${tag}.zip`,
            size: 1,
            browser_download_url: `https://github.com/qijin-3/inkdesk/releases/download/${tag}/Aster-mac-arm64-${tag}.zip`,
          },
        ],
      }),
    });
    await checkSees(release(`v${newer}`), `发现新版本 ${newer}，可在设置中更新`);
    await w.locator("#install-update").waitFor();
    // 5. 已是最新
    await checkSees(release(`v${current}`), `已是最新版本 ${current}`);
    assert.deepEqual(errors, []);
    console.log(
      "PASS update-ui: rate limited, rejected, not found, available and up-to-date each show their own message",
    );
  } finally {
    if (app) await app.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
