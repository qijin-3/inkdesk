// 整理附件 + 改标题不新建附件文件夹。
// 1. 文章改两次标题（输入到一半停一下，中途保存一次）再插图：图片还在原来那个文件夹里，「附件」打开的也是它。
// 2. 素材库「配图」栏点「整理附件」：对话框先列出检查结果；合并后图片进了同一个文件夹、引用跟着改；
//    清理先确认，再把没被用到的图片和空文件夹移到废纸篓；做完显示「附件很整齐」。
// 「用访达打开」和「移到废纸篓」换成替身（不弹访达、不动真的废纸篓），其余走的都是真实代码。
const { _electron: electron } = require("@playwright/test");
const assert = require("node:assert/strict");
const fs = require("node:fs"),
  os = require("node:os"),
  path = require("node:path"),
  zlib = require("node:zlib");
const RENAMED = "原标题";
const real = (p) => fs.realpathSync(p);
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
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "inkdesk-organizer-ui-"));
  const vaultRoot = path.join(dir, "Content_OS");
  for (const s of ["00_Profile", "01_Topics", "02_Drafts", "03_Archive"])
    fs.mkdirSync(path.join(vaultRoot, "Demo_AI", s), { recursive: true });
  const put = (rel, bytes) => {
    fs.mkdirSync(path.dirname(path.join(vaultRoot, rel)), { recursive: true });
    fs.writeFileSync(path.join(vaultRoot, rel), bytes);
  };
  const image = (folder, name) => put(`Attachment/${folder}/${name}`, png(8, 8));
  const attach = (root) => path.join(root, "Attachment");
  // 改标题用的：一篇有图的文章
  image(RENAMED, "file-20261219120000000.png");
  put(`Demo_AI/02_Drafts/${RENAMED}.md`, `正文\n\n![[Attachment/${RENAMED}/file-20261219120000000.png]]\n`);
  // 整理用的：图片分散在两个文件夹的文章、没人用的图、空文件夹
  image("早", "file-20260101120000000.png");
  image("晚", "file-20260202090000000.png");
  image("早", "file-20260303090000000.png");
  image("旧标题", "file-20260404090000000.png");
  put("Attachment/direct.png", png(8, 8));
  put("Attachment/空的/.DS_Store", "finder");
  const SCATTERED = "分散的文章";
  put(
    `Demo_AI/02_Drafts/${SCATTERED}.md`,
    `---\n标题: ${SCATTERED}\n---\n正文\n\n![[Attachment/晚/file-20260202090000000.png]]\n\n![[Attachment/早/file-20260101120000000.png]]\n`,
  );
  const env = { ...process.env, INKDESK_DATA: dir, INKDESK_VAULT: vaultRoot };
  delete env.ELECTRON_RUN_AS_NODE;
  const shots = process.env.INKDESK_UI_SHOTS;
  let app, w;
  const errors = [];
  try {
    app = await electron.launch({
      args: [path.resolve(__dirname, "..", "main.cjs")],
      env,
    });
    // 接管「用访达打开」和「移到废纸篓」：只记下路径，废纸篓换成临时目录
    const trashDir = path.join(dir, "trash");
    await app.evaluate(
      ({ shell }, trashDir) => {
        const cp = process.getBuiltinModule("node:child_process");
        const realOpen = cp.execFileSync;
        globalThis.openedPaths = [];
        cp.execFileSync = (cmd, args, ...rest) => {
          if (cmd !== "open") return realOpen(cmd, args, ...rest);
          globalThis.openedPaths.push(args[0]);
          return "";
        };
        const fs = process.getBuiltinModule("node:fs"),
          path = process.getBuiltinModule("node:path");
        globalThis.trashed = [];
        shell.trashItem = async (p) => {
          fs.mkdirSync(trashDir, { recursive: true });
          const to = path.join(trashDir, `${globalThis.trashed.length}-${path.basename(p)}`);
          fs.renameSync(p, to);
          globalThis.trashed.push(p);
        };
      },
      trashDir,
    );
    w = await app.firstWindow();
    w.setDefaultTimeout(9000);
    w.on("pageerror", (e) => errors.push(e.message));
    const opened = () => app.evaluate(() => globalThis.openedPaths);
    const trashed = () => app.evaluate(() => globalThis.trashed);
    const shot = async (name) => {
      if (shots)
        await w.locator("#attachments-organizer .dialog").screenshot({
          path: path.join(shots, name),
        });
    };
    const folders = () => fs.readdirSync(attach(vaultRoot)).sort();
    const dialogText = () => w.locator("#attachments-organizer .dialog").textContent();

    // 1. 改两次标题再插图：图片还在原来那个文件夹里
    await w.locator("button.doc").filter({ hasText: RENAMED }).first().click();
    await w.waitForFunction((t) => document.querySelector("#title")?.value === t, RENAMED);
    await w.locator("#title").fill("新");
    await w.waitForFunction(
      () => document.querySelector("#saved")?.hidden,
      null,
      { timeout: 5000 },
    );
    await w.locator("#title").fill("新的标题");
    await w.waitForFunction(
      () => document.querySelector("#saved")?.hidden,
      null,
      { timeout: 5000 },
    );
    for (let i = 0; i < 40 && !fs.existsSync(path.join(vaultRoot, "Demo_AI/02_Drafts/新的标题.md")); i++)
      await w.waitForTimeout(150);
    assert.equal(
      fs.existsSync(path.join(vaultRoot, "Demo_AI/02_Drafts/新的标题.md")),
      true,
      "文章文件跟着改名",
    );
    await w.evaluate(
      ({ b64 }) => {
        const bin = atob(b64);
        const dt = new DataTransfer();
        dt.items.add(new File([Uint8Array.from(bin, (c) => c.charCodeAt(0))], "after-rename.png", { type: "image/png" }));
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
      { b64: png(40, 30).toString("base64") },
    );
    await w.waitForFunction(() => document.querySelectorAll("#editor img").length === 2);
    await w.waitForFunction(() => document.querySelector("#saved")?.hidden, null, { timeout: 5000 });
    assert.equal(
      fs.readdirSync(path.join(attach(vaultRoot), RENAMED)).length,
      2,
      "新插的图进了原来那个文件夹",
    );
    for (const name of ["新", "新的标题"])
      assert.equal(fs.existsSync(path.join(attach(vaultRoot), name)), false, `没有多出「${name}」文件夹`);
    const body = fs.readFileSync(path.join(vaultRoot, "Demo_AI/02_Drafts/新的标题.md"), "utf8");
    assert.equal((body.match(/!\[\[Attachment\//g) || []).length, 2, "两个引用都在");
    assert.match(body, /Attachment\/原标题\//);
    assert.doesNotMatch(body, /Attachment\/(新|新的标题)\//);
    await w.locator(".formatbar #open-attachments").click();
    await w.waitForTimeout(1200);
    assert.equal((await opened()).at(-1), real(path.join(attach(vaultRoot), RENAMED)), "「附件」打开的是图片所在的文件夹");

    // 2. 整理附件
    await w.locator('[data-page="materials"]').click();
    await w.locator("#attachments-organize").waitFor();
    await w.locator("#attachments-organize").click();
    await w.locator("#attachments-organizer").waitFor();
    await w.waitForFunction(
      () => document.querySelector("#attachments-organizer")?.textContent.includes("图片分散在多个文件夹的文章"),
    );
    let text = await dialogText();
    assert.match(text, /整理附件/);
    assert.match(text, /范围：Demo AI。附件库是所有账号共用的/, "说明当前范围");
    assert.match(text, /图片分散在多个文件夹的文章 1 篇/);
    assert.match(text, /《分散的文章》/);
    assert.match(text, /「早」1 张、「晚」1 张 → 都放到「早」/, "目标是最早创建的文件夹");
    assert.match(text, /没被用到的图片 3 张/);
    assert.match(text, /「旧标题」1 张/);
    assert.match(text, /「早」1 张 · /);
    assert.match(text, /「没放进文件夹的图片」/, "直接放在 Attachment 下的也在列");
    assert.match(text, /空文件夹 1 个/);
    assert.match(text, /需要时可以找回/);
    // 缩略图是真的加载出来的（每组一张），不是破图占位
    await w.waitForFunction(() =>
      [...document.querySelectorAll(".attachments-organizer-thumbs img")].every((i) => i.naturalWidth > 0),
    );
    assert.equal(await w.locator(".attachments-organizer-thumbs img").count(), 3, "每组没被用到的图片带一张缩略图");
    assert.equal(
      fs.readdirSync(attach(vaultRoot)).sort().join("|"),
      "direct.png|原标题|早|旧标题|晚|空的".split("|").sort().join("|"),
      "检查不改文件",
    );
    await shot("organizer-before.png");

    // 合并
    await w.locator("#attachments-organizer-merge").click();
    await w.waitForFunction(
      () => document.querySelector("#attachments-organizer")?.textContent.includes("已把 1 篇文章的 1 张图片合并到同一文件夹"),
    );
    assert.ok(fs.existsSync(path.join(attach(vaultRoot), "早/file-20260202090000000.png")), "图片搬进了「早」");
    assert.equal(fs.existsSync(path.join(attach(vaultRoot), "晚")), false, "空出来的文件夹删掉了");
    const merged = fs.readFileSync(path.join(vaultRoot, `Demo_AI/02_Drafts/${SCATTERED}.md`), "utf8");
    assert.equal(
      merged,
      "---\n标题: 分散的文章\n---\n正文\n\n![[Attachment/早/file-20260202090000000.png]]\n\n![[Attachment/早/file-20260101120000000.png]]\n",
      "只换了引用",
    );
    text = await dialogText();
    assert.match(text, /1 个空出来的文件夹已删掉/);
    assert.doesNotMatch(text, /图片分散在多个文件夹的文章/, "合并后不再列出分散的");
    assert.equal(await w.locator("#attachments-organizer-merge").count(), 0);
    // 结果那句是主要内容，用正文色（全局段落是浅灰）
    assert.equal(
      await w.locator(".attachments-organizer-result").evaluate((p) => getComputedStyle(p).color),
      "rgb(26, 26, 26)",
    );
    assert.equal(await w.evaluate(() => document.activeElement?.id), "attachments-organizer-clean", "做完一项后键盘焦点落在下一个动作上");
    await shot("organizer-after-merge.png");

    // 清理：先确认；取消就什么都不动
    await w.locator("#attachments-organizer-clean").click();
    await w.locator("#ask-confirm-ok").waitFor();
    assert.equal(
      await w.locator("#ask-confirm-ok").evaluate((b) => b.parentElement.parentElement.textContent),
      "清理没用到的图片？把 3 张图片、1 个空文件夹移到废纸篓。需要时可以从废纸篓找回。取消确定",
    );
    if (shots)
      await w.screenshot({ path: path.join(shots, "organizer-clean-confirm.png") });
    await w.locator("#ask-confirm-cancel").click();
    await w.waitForTimeout(400);
    assert.deepEqual(await trashed(), [], "取消就不动");
    // 确定。图片移走后「旧标题」空了，它也跟着进废纸篓
    await w.locator("#attachments-organizer-clean").click();
    await w.locator("#ask-confirm-ok").click();
    await w.waitForFunction(
      () => document.querySelector("#attachments-organizer")?.textContent.includes("已把 3 张图片、2 个文件夹移到废纸篓"),
    );
    assert.deepEqual(
      (await trashed()).map((p) => path.relative(vaultRoot, p)).sort(),
      [
        "Attachment/direct.png",
        "Attachment/旧标题/file-20260404090000000.png",
        "Attachment/早/file-20260303090000000.png",
        "Attachment/旧标题",
        "Attachment/空的",
      ].sort(),
      "只移走没用到的图片和空文件夹",
    );
    assert.equal(fs.readdirSync(path.join(dir, "trash")).length, 5, "都在（临时）废纸篓里");
    assert.deepEqual(folders(), ["原标题", "早"].sort());
    assert.equal(fs.readdirSync(path.join(attach(vaultRoot), "早")).length, 2, "在用的图没动");
    text = await dialogText();
    assert.match(text, /附件很整齐：没有分散的图片，也没有没用到的图片/);
    assert.equal(await w.locator("#attachments-organizer-clean").count(), 0);
    await shot("organizer-tidy.png");
    // 配图栏里的图还在，地址跟着换了
    await w.keyboard.press("Escape");
    await w.locator("#attachments-organizer").waitFor({ state: "detached" });
    const srcs = await w.evaluate(() =>
      [...document.querySelectorAll(".gallery-card img")].map((i) => decodeURIComponent(i.getAttribute("src"))),
    );
    assert.equal(srcs.length, 4, "在用的图都还在配图栏里");
    assert.ok(srcs.every((s) => s.startsWith("inkasset://vault/Attachment/")), srcs.join("\n"));
    assert.ok(srcs.some((s) => s.includes("/早/file-20260202090000000.png")), "搬过的图显示的是新地址");

    assert.deepEqual(errors, []);
    console.log("PASS attachments-organizer-ui: renaming a draft twice (with a mid-way save) then dropping an image keeps everything in the original folder and 附件 opens it; 整理附件 lists scattered articles, unused images and empty folders without touching files; merge moves images into the earliest folder, rewrites refs only and prunes the emptied folder; clean asks for confirmation (cancel does nothing) then moves unused images and empty folders to the (stubbed) trash and reports tidy; the gallery shows moved images under their new address");
  } catch (e) {
    // 失败时把界面上的话留下来，便于判断卡在哪一步
    for (const [name, sel] of [["对话框", "#attachments-organizer .dialog"], ["提示条", "#toast"]])
      console.error(name + ":", await w?.locator(sel).textContent().catch(() => "(没有)"));
    if (errors.length) console.error("页面报错:", errors);
    throw e;
  } finally {
    if (app) await app.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
