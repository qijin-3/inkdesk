// 「附件」按钮：有图的文章，在草稿、预览、已发布预览里点一下，就在访达里打开这篇文章的附件文件夹
//（Attachment/<文章名>）；没有图的文章不显示，拖进第一张图后当场出现。
// 只有「用访达打开」换成替身（真打开会弹 Finder 窗口），按钮、通道、按文章名找文件夹走的都是真实代码。
// 拖拽在这里合成 drop 事件（带文件），和真实松手走同一段处理代码。
const { _electron: electron } = require("@playwright/test");
const assert = require("node:assert/strict");
const fs = require("node:fs"),
  os = require("node:os"),
  path = require("node:path"),
  zlib = require("node:zlib");
const WITH = "有图的文章",
  WITHOUT = "没图的文章",
  PUBLISHED = "已发布的文章",
  PUBLISHED_X = "X 的文章",
  PUBLISHED_PLAIN = "已发布没图";
const NO_FOLDER =
  "打不开附件文件夹：这篇文章还没有附件，插入图片后会自动建文件夹";
const real = (p) => fs.realpathSync(p);
const ymd = (d) =>
  [
    d.getFullYear(),
    String(d.getMonth() + 1).padStart(2, "0"),
    String(d.getDate()).padStart(2, "0"),
  ].join("-");
// 1×1 透明 PNG，当已有的配图
const PNG_1PX = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
  "base64",
);
/** 纯色 PNG（真彩，不过滤）：拖进编辑器用 */
function png(width, height) {
  const stride = width * 3 + 1;
  const raw = Buffer.alloc(stride * height, 200);
  for (let y = 0; y < height; y++) raw[y * stride] = 0;
  const chunk = (type, data) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(zlib.crc32(body) >>> 0);
    return Buffer.concat([len, body, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", ihdr),
    chunk("IDAT", zlib.deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}
(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "inkdesk-attachments-ui-"));
  const vaultRoot = path.join(dir, "Content_OS");
  for (const acc of ["Demo_AI", "Demo_X"])
    for (const s of ["00_Profile", "01_Topics", "02_Drafts", "03_Archive"])
      fs.mkdirSync(path.join(vaultRoot, acc, s), { recursive: true });
  // 附件文件夹按文章名建；X 那篇另起名字，免得和公众号的同名共用
  const folders = {};
  for (const title of [WITH, PUBLISHED, PUBLISHED_X]) {
    const folder = path.join(vaultRoot, "Attachment", title);
    fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(path.join(folder, "file-20261219120000000.png"), PNG_1PX);
    folders[title] = real(folder);
  }
  fs.writeFileSync(
    path.join(vaultRoot, "Demo_AI", "02_Drafts", `${WITH}.md`),
    `正文\n\n![[Attachment/${WITH}/file-20261219120000000.png]]\n`,
  );
  fs.writeFileSync(
    path.join(vaultRoot, "Demo_AI", "02_Drafts", `${WITHOUT}.md`),
    "正文",
  );
  for (const [acc, title] of [
    ["Demo_AI", PUBLISHED],
    ["Demo_X", PUBLISHED_X],
    ["Demo_AI", PUBLISHED_PLAIN],
  ])
    fs.writeFileSync(
      path.join(vaultRoot, acc, "03_Archive", `${title}.md`),
      `---\n发布时间: ${ymd(new Date())}\n---\n正文\n${
        title === PUBLISHED_PLAIN ? "" : `\n![[Attachment/${title}/file-20261219120000000.png]]\n`
      }`,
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
    // 接管「用访达打开」：只记下要打开的文件夹
    const opened = () => app.evaluate(() => globalThis.openedPaths);
    await app.evaluate(() => {
      const cp = process.getBuiltinModule("node:child_process");
      const realOpen = cp.execFileSync;
      globalThis.openedPaths = [];
      cp.execFileSync = (cmd, args, ...rest) => {
        if (cmd !== "open") return realOpen(cmd, args, ...rest);
        globalThis.openedPaths.push(args[0]);
        return "";
      };
    });
    const w = await app.firstWindow();
    w.setDefaultTimeout(9000);
    const errors = [];
    w.on("pageerror", (e) => errors.push(e.message));
    // X 账号走另一套已发布预览（没有排版分栏），先把账号登记成 X 模式
    await w.evaluate(() =>
      window.desk.call("account-register", { folder: "Demo_X", mode: "x" }),
    );
    await w.reload();
    const toastText = () => w.locator("#toast").textContent();
    const openDraft = async (title) => {
      await w.locator("button.doc").filter({ hasText: title }).first().click();
      await w.waitForFunction(
        (t) => document.querySelector("#title")?.value === t,
        title,
      );
    };
    const clickAttachments = () => w.locator("#open-attachments").click();
    /** 合成一次「把图片文件拖到编辑器上松手」 */
    const dropImage = (bytes, name) =>
      w.evaluate(
        ({ b64, name }) => {
          const bin = atob(b64);
          const dt = new DataTransfer();
          dt.items.add(new File([Uint8Array.from(bin, (c) => c.charCodeAt(0))], name, { type: "image/png" }));
          const el = document.querySelector("#editor .tiptap");
          const r = el.getBoundingClientRect();
          el.dispatchEvent(
            new DragEvent("drop", {
              bubbles: true,
              cancelable: true,
              dataTransfer: dt,
              clientX: r.left + r.width / 2,
              clientY: Math.min(r.bottom - 5, r.top + 60),
            }),
          );
        },
        { b64: bytes.toString("base64"), name },
      );

    // 1. 草稿：按钮在工具栏「素材」旁，点了就在访达里打开这篇文章的附件文件夹
    await openDraft(WITH);
    const editorBtn = w.locator(".formatbar #open-attachments");
    assert.equal(await editorBtn.count(), 1, "草稿工具栏里有「附件」按钮");
    assert.equal(
      await editorBtn.getAttribute("title"),
      "在访达中打开这篇文章的附件文件夹",
    );
    assert.equal(
      await editorBtn.evaluate((b) => b.previousElementSibling.id),
      "article-materials",
      "按钮挨着「素材」",
    );
    if (shots) {
      fs.mkdirSync(shots, { recursive: true });
      await w.locator(".formatbar").screenshot({
        path: path.join(shots, "attachments-editor-toolbar.png"),
      });
    }
    await clickAttachments();
    await w.waitForTimeout(1200);
    assert.deepEqual(await opened(), [folders[WITH]], "打开的是这篇文章的附件文件夹");
    assert.equal(await w.locator("#toast.show").count(), 0, "打开成功不弹提示");

    // 2. 预览：按钮在预览工具栏里；窗口缩到最窄也不挤出工具栏
    await w.locator("#layout").click();
    const previewBtn = w.locator(".preview-toolbar #open-attachments");
    await previewBtn.waitFor();
    await app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()[0].setSize(1050, 700),
    );
    await w.waitForTimeout(300);
    const fits = await w.evaluate(() => {
      const bar = document.querySelector(".preview-toolbar");
      const btn = document.querySelector(".preview-toolbar #open-attachments");
      const r = btn.getBoundingClientRect();
      const br = bar.getBoundingClientRect();
      return {
        overflow: bar.scrollWidth - bar.clientWidth,
        inside: r.left >= br.left && r.right <= br.right && r.width > 0,
        label: btn.textContent.trim(),
      };
    });
    assert.ok(fits.overflow <= 1, `最窄窗口下预览工具栏溢出了 ${fits.overflow}px`);
    assert.ok(fits.inside, "最窄窗口下「附件」按钮整个在工具栏里");
    assert.equal(fits.label, "附件");
    if (shots)
      await w.locator(".preview-toolbar").screenshot({
        path: path.join(shots, "attachments-preview-toolbar-narrow.png"),
      });
    await app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()[0].setSize(1440, 940),
    );
    await clickAttachments();
    await w.waitForTimeout(1200);
    assert.deepEqual(
      await opened(),
      [folders[WITH], folders[WITH]],
      "预览里打开的还是同一篇文章的附件文件夹",
    );
    await w.locator("#layout").click();

    // 3. 没有图的文章不显示按钮；拖进第一张图后当场出现，点了打开新建的文件夹
    await openDraft(WITHOUT);
    assert.equal(await w.locator("#open-attachments").count(), 0, "没有图的文章不显示「附件」");
    if (shots)
      await w.locator(".formatbar").screenshot({
        path: path.join(shots, "attachments-editor-toolbar-no-images.png"),
      });
    await dropImage(png(80, 50), "drop.png");
    await w.locator("#editor img").waitFor();
    await w.locator(".formatbar #open-attachments").waitFor({ timeout: 3000 });
    assert.equal(
      await w.locator("#article-materials + #open-attachments").count(),
      1,
      "按钮补在「素材」旁边",
    );
    const newFolder = path.join(vaultRoot, "Attachment", WITHOUT);
    assert.equal(fs.readdirSync(newFolder).length, 1, "拖进来的图存进了这篇文章的附件文件夹");
    await clickAttachments();
    await w.waitForTimeout(1200);
    assert.equal((await opened()).at(-1), real(newFolder), "打开的是刚建的文件夹");
    await w.locator("#layout").click();
    await w.locator(".preview-toolbar #open-attachments").waitFor();
    await w.locator("#layout").click();
    // 文件夹在访达里被删了：按钮还在（页面没重绘），点了说清原因、不去打开
    fs.rmSync(newFolder, { recursive: true, force: true });
    const before = (await opened()).length;
    await clickAttachments();
    await w.waitForFunction(
      () => document.querySelector("#toast.show")?.textContent || "",
      null,
      { timeout: 5000 },
    );
    await w.waitForTimeout(450);
    assert.equal(await toastText(), NO_FOLDER);
    assert.equal((await opened()).length, before, "没有文件夹就不打开");
    if (shots)
      await w.screenshot({ path: path.join(shots, "attachments-no-folder-toast.png") });

    // 4. 已发布预览：按文章的仓库路径找文件夹；公众号账号和 X 账号两种预览都有按钮，没图的没有
    for (const [acc, title] of [
      ["Demo_AI", PUBLISHED],
      ["Demo_X", PUBLISHED_X],
    ]) {
      await w.locator(`[data-account="${acc}"]`).click();
      await w.locator('[data-page="dashboard"]').click();
      await w.locator(".title-preview").filter({ hasText: title }).first().click();
      await w.locator("#article-preview").waitFor();
      await clickAttachments();
      await w.waitForTimeout(1200);
      const now = await opened();
      assert.equal(now.at(-1), folders[title], `${acc}：已发布预览里打开的是这篇文章的附件文件夹`);
      if (shots && acc === "Demo_X")
        await w.screenshot({ path: path.join(shots, "attachments-published-x.png") });
      await w.locator("#layout").click();
    }
    await w.locator('[data-account="Demo_AI"]').click();
    await w.locator('[data-page="dashboard"]').click();
    await w.locator(".title-preview").filter({ hasText: PUBLISHED_PLAIN }).first().click();
    await w.locator("#article-preview").waitFor();
    assert.equal(await w.locator("#open-attachments").count(), 0, "没图的已发布文章不显示「附件」");
    await w.locator("#layout").click();
    assert.equal((await opened()).length, 5);
    assert.deepEqual(errors, []);
    console.log("PASS attachments-ui: draft toolbar and preview toolbar open the article's attachment folder in Finder (next to 素材; fits at minimum window width); published preview opens it for both account modes; articles without images show no button until an image is dropped in; folder removed outside explains instead of opening");
  } finally {
    if (app) await app.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
