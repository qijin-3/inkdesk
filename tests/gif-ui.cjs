// GIF：粘贴超限动图被拒并说明原因；粘贴小动图正常插入；桌面端主进程报错的原因可见
const { _electron: electron } = require("@playwright/test");
const assert = require("node:assert/strict");
const fs = require("node:fs"),
  os = require("node:os"),
  path = require("node:path");
const { GIF_MAX_BYTES } = require("../vault.cjs");
// 1×1 透明 GIF
const GIF_1PX =
  "R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7";
(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "inkdesk-gif-ui-"));
  const vaultRoot = path.join(dir, "Content_OS");
  for (const s of ["00_Profile", "01_Topics", "02_Drafts", "03_Archive"])
    fs.mkdirSync(path.join(vaultRoot, "Demo_AI", s), { recursive: true });
  const env = { ...process.env, INKDESK_DATA: dir, INKDESK_VAULT: vaultRoot };
  delete env.ELECTRON_RUN_AS_NODE;
  const attachment = path.join(vaultRoot, "Attachment");
  const gifFiles = () =>
    fs.existsSync(attachment)
      ? fs
          .readdirSync(attachment, { recursive: true })
          .filter((f) => /\.gif$/i.test(f))
      : [];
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
    /** 等提示条里出现这段话 */
    const toastHas = (text) =>
      w.waitForFunction(
        (t) => (document.querySelector("#toast")?.textContent || "").includes(t),
        text,
        { timeout: 20000 },
      );
    /** 在编辑器里合成一次粘贴：和真实按 ⌘V 走同一段处理代码 */
    const paste = (file) =>
      w.evaluate((f) => {
        const bytes = f.size
          ? new Uint8Array(f.size)
          : Uint8Array.from(atob(f.b64), (c) => c.charCodeAt(0));
        const dt = new DataTransfer();
        dt.items.add(new File([bytes], f.name, { type: "image/gif" }));
        document
          .querySelector("#editor .tiptap")
          .dispatchEvent(
            new ClipboardEvent("paste", {
              clipboardData: dt,
              bubbles: true,
              cancelable: true,
            }),
          );
      }, file);
    await w.locator("#new").click();
    await w.locator("#title").fill("动图上限");
    await w.locator(".tiptap").fill("正文");
    // 1. 超过 10 MB 的动图：拒绝、说明原因、不落盘
    await paste({ size: GIF_MAX_BYTES + 1, name: "big.gif" });
    await toastHas("动图超过 10 MB");
    assert.equal(
      await w.locator("#toast").textContent(),
      "插入图片失败：动图超过 10 MB，请压缩后再插入",
    );
    assert.equal(await w.locator("#editor img[src*='.gif']").count(), 0);
    assert.deepEqual(gifFiles(), []);
    // 2. 小动图：正常插入并落盘
    await paste({ b64: GIF_1PX, name: "small.gif" });
    await w.locator("#editor img[src*='.gif']").waitFor();
    assert.equal(gifFiles().length, 1);
    // 3. 桌面端主进程报错的原因可见：账号没填凭证时推送公众号
    await w.locator("#layout").click();
    await w.locator("#push-wechat").click();
    const reason = "请先在该账号设置中填写公众号 AppID 与 AppSecret";
    await toastHas(reason);
    assert.equal(await w.locator("#toast").textContent(), "推送失败：" + reason);
    assert.deepEqual(errors, []);
    console.log(
      "PASS gif-ui: oversized gif rejected with reason, small gif inserted, ipc error reason visible",
    );
  } finally {
    if (app) await app.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
