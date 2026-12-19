// 编辑器里的图片：外部图片文件拖进正文，落在松手的地方；点选一张图按 ⌘C，剪贴板里就是这张图的位图。
// 系统级的拖拽在这里模拟不了：合成带文件的 drop 事件，走的是真实的处理代码；
// 「桌面端按本地路径存图」那一段直接调 image 通道验证。
// 会真的写系统剪贴板（和 library-ui 的复制配图一样），跑完剪贴板里留的是测试文章的文字。
const { _electron: electron } = require("@playwright/test");
const assert = require("node:assert/strict");
const fs = require("node:fs"),
  os = require("node:os"),
  path = require("node:path"),
  zlib = require("node:zlib");
const TITLE = "拖图";
/** 纯色 PNG（真彩，不过滤），尺寸自己定 */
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
const pngSize = (buf) => [buf.readUInt32BE(16), buf.readUInt32BE(20)];
(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "inkdesk-editor-images-ui-"));
  const vaultRoot = path.join(dir, "Content_OS");
  fs.mkdirSync(path.join(vaultRoot, "Demo_AI", "02_Drafts"), { recursive: true });
  fs.writeFileSync(
    path.join(vaultRoot, "Demo_AI", "02_Drafts", `${TITLE}.md`),
    "第一段\n\n第二段\n\n第三段",
  );
  const env = { ...process.env, INKDESK_DATA: dir, INKDESK_VAULT: vaultRoot };
  delete env.ELECTRON_RUN_AS_NODE;
  const folder = path.join(vaultRoot, "Attachment", TITLE);
  /** 附件文件夹里的图：按文件名（存入时刻）排序，带上尺寸 */
  const stored = () =>
    fs
      .readdirSync(folder)
      .sort()
      .map((name) => `${name} ${pngSize(fs.readFileSync(path.join(folder, name))).join("×")}`);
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
    const toastText = () => w.locator("#toast").textContent();
    const editorHtml = () =>
      w.evaluate(() => document.querySelector("#editor .tiptap").innerHTML);
    const editorSrcs = () =>
      w.evaluate(() =>
        [...document.querySelectorAll("#editor img")].map((i) => decodeURIComponent(i.getAttribute("src")).split("/").pop()),
      );
    /** 合成一次「把文件拖到某个元素上松手」，落点在元素靠左的中间 */
    const dropOn = (selector, files, index = 0) =>
      w.evaluate(
        ({ selector, files, index }) => {
          const dt = new DataTransfer();
          for (const f of files) {
            const bin = atob(f.b64);
            dt.items.add(
              new File([Uint8Array.from(bin, (c) => c.charCodeAt(0))], f.name, { type: f.type }),
            );
          }
          const el = document.querySelectorAll(selector)[index];
          const r = el.getBoundingClientRect();
          el.dispatchEvent(
            new DragEvent("drop", {
              bubbles: true,
              cancelable: true,
              dataTransfer: dt,
              clientX: r.left + 4,
              clientY: r.top + r.height / 2,
            }),
          );
        },
        {
          selector,
          index,
          files: files.map((f) => ({ ...f, b64: f.bytes.toString("base64") })),
        },
      );
    /** 主进程里读系统剪贴板。Electron 44 只剩 clipboard.read()：和网页一样返回一组 ClipboardItem */
    const clipboard = () =>
      app.evaluate(async ({ clipboard }) => {
        const out = { hasImage: false, width: 0, height: 0, text: "", html: "", types: [] };
        for (const item of await clipboard.read()) {
          out.types.push(...item.types);
          if (item.types.includes("text/plain"))
            out.text += await (await item.getType("text/plain")).text();
          if (item.types.includes("text/html"))
            out.html += await (await item.getType("text/html")).text();
          if (item.types.includes("image/png")) {
            // PNG 的宽高在文件头第 16、20 字节
            const png = Buffer.from(await (await item.getType("image/png")).arrayBuffer());
            out.hasImage = true;
            out.width = png.readUInt32BE(16);
            out.height = png.readUInt32BE(20);
          }
        }
        return out;
      });
    const waitClipboard = async (ready) => {
      for (let i = 0; i < 40; i++) {
        const c = await clipboard();
        if (ready(c)) return c;
        await w.waitForTimeout(250);
      }
      return clipboard();
    };

    await w.locator("button.doc").filter({ hasText: TITLE }).first().click();
    await w.waitForFunction((t) => document.querySelector("#title")?.value === t, TITLE);
    const id = await w
      .locator("button.doc")
      .filter({ hasText: TITLE })
      .first()
      .getAttribute("data-id");

    // 0. 拖着文件经过纸面：提示「松开即可插入图片」；拖动过程要拦下（不拦的话浏览器会自己打开这个文件）；
    //    拖出去了提示收起。真实拖拽先走这段，合成 drop 事件测不到，这里逐个派发
    const dragEvent = (type) =>
      w.evaluate((type) => {
        const dt = new DataTransfer();
        dt.items.add(new File([new Uint8Array([1])], "a.png", { type: "image/png" }));
        const ev = new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: dt });
        // 落在标题上：正文以外的部分也要能接住
        document.querySelector("#title").dispatchEvent(ev);
        return ev.defaultPrevented;
      }, type);
    assert.equal(await dragEvent("dragenter"), true, "拖着文件进来先拦下");
    assert.equal(await toastText(), "松开即可插入图片");
    assert.equal(await w.locator("#toast.show").count(), 1, "拖动过程中提示一直在");
    assert.equal(await dragEvent("dragover"), true, "拖动过程要拦下，浏览器才派发 drop");
    await dragEvent("dragleave");
    await w.waitForFunction(() => !document.querySelector("#toast.show"), null, { timeout: 5000 });

    // 1. 一次拖进两张，松手在「第二段」上：都插进去了，位置就在第二段这里，前后文字不丢，先后 = 拖入顺序
    const big = { name: "big.png", type: "image/png", bytes: png(80, 50) };
    const small = { name: "small.png", type: "image/png", bytes: png(30, 20) };
    await dropOn("#editor .tiptap p", [big, small], 1);
    await w.waitForFunction(() => document.querySelectorAll("#editor img").length === 2);
    const html = await editorHtml();
    console.log("拖到第二段上之后的正文:", html);
    const text = html.replace(/<[^>]+>/g, "|").replace(/\|+/g, "|");
    assert.match(text, /第一段\|第二段\|第三段/, "三段文字都还在、顺序不变");
    const firstImg = html.indexOf("<img"),
      secondStart = html.indexOf("第二段");
    assert.ok(firstImg > html.indexOf("第一段"), "图在第一段之后");
    assert.ok(firstImg < html.indexOf("第三段"), "图在第三段之前（落在第二段这里）");
    assert.ok(html.indexOf("<img", firstImg + 1) < html.indexOf("第三段"), "第二张也在第三段之前");
    assert.deepEqual(await editorSrcs(), stored().map((s) => s.split(" ")[0]), "编辑器里的先后 = 存进文件夹的先后");
    assert.deepEqual(
      stored().map((s) => s.split(" ")[1]),
      ["80×50", "30×20"],
      "先拖的先存",
    );

    // 2. 拖进来的不是图片：说一句，不插入
    await dropOn("#editor .tiptap p", [{ name: "notes.txt", type: "text/plain", bytes: Buffer.from("不是图片") }]);
    await w.waitForFunction(
      () => document.querySelector("#toast.show")?.textContent || "",
      null,
      { timeout: 5000 },
    );
    assert.equal(await toastText(), "只能拖入图片文件");
    assert.equal(await w.locator("#editor img").count(), 2);

    // 3. 拖到标题上（正文以外）：照样插进正文，插到光标处
    await dropOn("#title", [{ name: "on-title.png", type: "image/png", bytes: png(10, 10) }]);
    await w.waitForFunction(() => document.querySelectorAll("#editor img").length === 3);
    assert.equal(stored().length, 3);

    // 4. 桌面端真实拖拽时文件带本地路径：image 通道直接收 filePath，文件进了这篇文章的附件文件夹
    const fromDisk = path.join(dir, "from-disk.jpg");
    fs.writeFileSync(fromDisk, Buffer.from("jpeg-bytes"));
    const src = await w.evaluate(
      ({ id, filePath }) => window.desk.call("image", { articleId: id, filePath }),
      { id, filePath: fromDisk },
    );
    assert.match(decodeURIComponent(src), /^inkasset:\/\/vault\/Attachment\/拖图\/file-\d{17}\.jpg$/);
    assert.equal(
      fs.readFileSync(path.join(vaultRoot, decodeURIComponent(src.slice("inkasset://vault/".length))), "utf8"),
      "jpeg-bytes",
    );
    // 太大的文件在主进程就被拒绝，原因带到页面
    const tooBig = path.join(dir, "too-big.png");
    fs.writeFileSync(tooBig, Buffer.alloc(21 * 1024 * 1024));
    const reason = await w.evaluate(async ({ id, filePath }) => {
      try {
        await window.desk.call("image", { articleId: id, filePath });
        return "";
      } catch (e) {
        return String(e.message || e);
      }
    }, { id, filePath: tooBig });
    assert.match(reason, /图片格式或大小不支持/);

    // 5. 点选一张图按 ⌘C：剪贴板里是这张图的位图，尺寸对得上；没有文字，也没有 HTML
    const target = await w.evaluate(() =>
      [...document.querySelectorAll("#editor img")].findIndex((i) => i.getAttribute("src").includes("file-") && decodeURIComponent(i.getAttribute("src")).endsWith(".png") && i.naturalWidth === 30),
    );
    assert.ok(target >= 0, "找到那张 30×20 的图");
    await w.locator("#editor img").nth(target).click();
    await w.waitForFunction(
      (n) => document.querySelectorAll("#editor img")[n]?.classList.contains("ProseMirror-selectednode"),
      target,
    );
    await w.keyboard.press("Meta+c");
    const copied = await waitClipboard((c) => c.hasImage);
    assert.deepEqual([copied.hasImage, copied.width, copied.height], [true, 30, 20], "剪贴板里是这张图的位图");
    assert.equal(copied.text, "", "不放文字");
    assert.equal(copied.html, "", "不放 HTML（外部应用多半优先取它，而本地图片地址在外部打不开）");

    // 6. 选中的是文字时照旧：⌘A ⌘C 复制出来的是文字，剪贴板里没有图
    await w.locator("#editor .tiptap p").first().click();
    await w.keyboard.press("Meta+a");
    await w.keyboard.press("Meta+c");
    const textCopy = await waitClipboard((c) => c.text.includes("第一段"));
    assert.equal(textCopy.hasImage, false, "选中文字时不往剪贴板放图");
    assert.match(textCopy.text, /第一段[\s\S]*第二段[\s\S]*第三段/);

    assert.deepEqual(errors, []);
    console.log("PASS editor-images-ui: dragging a file over the paper shows a hint, is allowed to drop, and the hint clears when leaving; dropped image files land at the drop position in order with surrounding text intact; non-image drops explain; image channel accepts a file path (oversized rejected with reason); selecting an image and pressing ⌘C puts only the bitmap on the clipboard; text selection still copies text");
  } finally {
    if (app) await app.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
