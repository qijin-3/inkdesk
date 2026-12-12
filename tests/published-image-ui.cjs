// 已发布预览：正文里的宽图、长代码块、宽表格都不能伸出纸外。
// X 账号和公众号账号走的是两套模板，两个都查。
const { _electron: electron } = require("@playwright/test");
const assert = require("node:assert/strict");
const fs = require("node:fs"),
  os = require("node:os"),
  path = require("node:path");
const zlib = require("node:zlib");
const WIDTH = 2400;
/** 纯色 PNG（真彩，不过滤）：不用外部图片，宽高自己定 */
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
const ymd = (d) =>
  [
    d.getFullYear(),
    String(d.getMonth() + 1).padStart(2, "0"),
    String(d.getDate()).padStart(2, "0"),
  ].join("-");
(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "inkdesk-published-image-ui-"));
  const vaultRoot = path.join(dir, "Content_OS");
  for (const acc of ["Demo_AI", "Demo_X"])
    for (const s of ["00_Profile", "01_Topics", "02_Drafts", "03_Archive", "Attachment"])
      fs.mkdirSync(path.join(vaultRoot, acc, s), { recursive: true });
  for (const acc of ["Demo_AI", "Demo_X"]) {
    fs.writeFileSync(path.join(vaultRoot, acc, "Attachment", "wide.png"), png(WIDTH, 200));
    const ref = `![宽图](inkasset://vault/${encodeURIComponent(acc + "/Attachment/wide.png")})`;
    const cells = Array.from({ length: 12 }, (_, i) => `第${i + 1}列的内容很长很长`);
    fs.writeFileSync(
      path.join(vaultRoot, acc, "03_Archive", "宽图文章.md"),
      [
        "---",
        `发布时间: ${ymd(new Date())}`,
        "---",
        "一段说明。",
        "",
        ref,
        "",
        "```",
        "x".repeat(400),
        "```",
        "",
        `| ${cells.join(" | ")} |`,
        `| ${cells.map(() => "---").join(" | ")} |`,
        `| ${cells.join(" | ")} |`,
        "",
      ].join("\n"),
    );
  }
  const env = { ...process.env, INKDESK_DATA: dir, INKDESK_VAULT: vaultRoot };
  delete env.ELECTRON_RUN_AS_NODE;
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
    // X 账号要走另一套预览模板，先把账号登记成 X 模式
    await w.evaluate(() =>
      window.desk.call("account-register", { folder: "Demo_X", mode: "x" }),
    );
    await w.reload();
    /** 纸的内边缘，以及正文里的图、代码块、表格有没有超出 */
    const measure = () =>
      w.evaluate(() => {
        const paper = document.querySelector(".paper");
        const wrap = paper.parentElement;
        const cs = getComputedStyle(paper);
        const box = paper.getBoundingClientRect();
        const left = box.left + parseFloat(cs.paddingLeft);
        const right = box.right - parseFloat(cs.paddingRight);
        const items = [...paper.querySelectorAll("#article-preview img, #article-preview pre, #article-preview table")].map((n) => {
          const r = n.getBoundingClientRect();
          return {
            tag: n.tagName.toLowerCase(),
            ok: r.right <= right + 1 && r.left >= left - 1,
            width: Math.round(r.width),
            natural: n.naturalWidth || 0,
          };
        });
        return {
          xBranch: !paper.classList.contains("wechat-preview"),
          right: Math.round(right),
          items,
          scrollW: wrap.scrollWidth,
          clientW: wrap.clientWidth,
        };
      });
    for (const acc of ["Demo_X", "Demo_AI"]) {
      await w.locator(`[data-account="${acc}"]`).click();
      await w.locator('[data-page="dashboard"]').click();
      await w.locator(".title-preview").first().click();
      await w.locator("#article-preview img").waitFor();
      await w.waitForFunction(
        () => [...document.querySelectorAll("#article-preview img")].every((i) => i.complete),
      );
      const m = await measure();
      console.log(`${acc}: ${m.xBranch ? "X" : "公众号"}模板，纸内右边缘 ${m.right}，`, m.items.map((i) => `${i.tag} ${i.width}${i.ok ? "" : " 超出"}`).join("，"), `| 可滚动宽度 ${m.scrollW} / ${m.clientW}`);
      assert.deepEqual(
        m.items.map((i) => i.tag),
        ["img", "pre", "table"],
      );
      // 图片确实读到了原始的 2400 像素，否则测不出溢出
      assert.equal(m.items[0].natural, WIDTH);
      for (const i of m.items) assert.ok(i.ok, `${acc}：${i.tag} 伸出了纸外`);
      assert.ok(m.scrollW <= m.clientW + 1, `${acc}：页面不该能横向滚动`);
      await w.locator("#layout").click();
    }
    assert.deepEqual(errors, []);
    console.log("PASS published-image-ui: wide image, long code block and wide table stay inside the paper in both preview templates");
  } finally {
    if (app) await app.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
