// 「附件」按钮背后：这篇文章的附件文件夹是 Attachment/<文章名>（正文配图都存在这里），在访达里打开它
const test = require("node:test"),
  assert = require("node:assert/strict"),
  fs = require("node:fs"),
  os = require("node:os"),
  path = require("node:path");
const { DeskCore } = require("../desk-core.cjs");

/**
 * 建数据目录和仓库，放进两篇草稿（一篇插图过、一篇没有）；返回 core 和仓库根目录
 * @param {import("node:test").TestContext} t
 */
function open(t) {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), "ink-attachments-"));
  const vaultRoot = path.join(data, "Content_OS");
  fs.mkdirSync(path.join(vaultRoot, "Demo_AI", "02_Drafts"), { recursive: true });
  fs.mkdirSync(path.join(vaultRoot, "Demo_AI", "03_Archive"), { recursive: true });
  for (const title of ["有图的文章", "没图的文章"])
    for (const dir of ["02_Drafts", "03_Archive"])
      fs.writeFileSync(path.join(vaultRoot, "Demo_AI", dir, `${title}.md`), "正文");
  const folder = path.join(vaultRoot, "Attachment", "有图的文章");
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, "file-20261219120000000.png"), "png");
  process.env.INKDESK_DATA = data;
  process.env.INKDESK_VAULT = vaultRoot;
  t.after(() => {
    delete process.env.INKDESK_DATA;
    delete process.env.INKDESK_VAULT;
    fs.rmSync(data, { recursive: true, force: true });
  });
  const core = new DeskCore();
  core.init({
    dataDir: data,
    projectDir: data,
    readerPath: path.join(__dirname, "..", "assets", "reference-reader"),
  });
  return { core, vaultRoot, folder };
}

/** 换掉「用访达打开」：真打开会弹 Finder 窗口，这里只记下要打开的路径 */
function stubOpen(t) {
  const calls = [];
  t.mock.method(require("node:child_process"), "execFileSync", (...args) => {
    calls.push(args);
  });
  return calls;
}

test("openAttachmentFolder：按文章文件名找到附件文件夹，交给访达打开的就是它", async (t) => {
  const { core, folder } = open(t);
  const calls = stubOpen(t);
  const id = Object.entries(core.vault.index).find(
    ([, v]) => v.path === "Demo_AI/02_Drafts/有图的文章.md",
  )[0];
  assert.equal(core.openAttachmentFolder({ id }), fs.realpathSync(folder));
  // 已发布预览里只有文章的仓库路径，没有 id
  core.openAttachmentFolder({ path: "Demo_AI/03_Archive/有图的文章.md" });
  assert.deepEqual(calls, [
    ["open", [fs.realpathSync(folder)]],
    ["open", [fs.realpathSync(folder)]],
  ]);
});

test("openAttachmentFolder：没插入过图片时还没有文件夹，说清原因，不去打开", (t) => {
  const { core } = open(t);
  const calls = stubOpen(t);
  const id = Object.entries(core.vault.index).find(
    ([, v]) => v.path === "Demo_AI/02_Drafts/没图的文章.md",
  )[0];
  for (const data of [{ id }, { title: "没图的文章" }])
    assert.throws(
      () => core.openAttachmentFolder(data),
      /这篇文章还没有附件，插入图片后会自动建文件夹/,
    );
  assert.deepEqual(calls, []);
});

test("image：拖进来的文件按本地路径存进这篇文章的附件文件夹；格式不对或超过 20 MB 的先看一眼就拒绝，不读文件", async (t) => {
  const { core, vaultRoot } = open(t);
  const id = Object.entries(core.vault.index).find(
    ([, v]) => v.path === "Demo_AI/02_Drafts/没图的文章.md",
  )[0];
  const { IMAGE_MAX_BYTES } = require("../vault.cjs");
  const tmp = (name) => path.join(os.tmpdir(), `inkdesk-dragged-${process.pid}-${name}`);
  fs.writeFileSync(tmp("a.png"), "dragged-bytes");
  fs.writeFileSync(tmp("notes.txt"), "不是图片");
  fs.writeFileSync(tmp("big.png"), Buffer.alloc(IMAGE_MAX_BYTES + 1));
  t.after(() => ["a.png", "notes.txt", "big.png"].forEach((n) => fs.rmSync(tmp(n), { force: true })));
  const src = core.image({ articleId: id, filePath: tmp("a.png") });
  const rel = decodeURIComponent(src.slice("inkasset://vault/".length));
  assert.match(rel, /^Attachment\/没图的文章\/file-\d{17}\.png$/);
  assert.equal(fs.readFileSync(path.join(vaultRoot, rel), "utf8"), "dragged-bytes");
  // 先看格式和大小再读：不支持的文件不该被读进内存
  const read = [];
  const realRead = fs.readFileSync;
  t.mock.method(fs, "readFileSync", (p, ...rest) => {
    read.push(String(p));
    return realRead.call(fs, p, ...rest);
  });
  for (const name of ["notes.txt", "big.png"])
    assert.throws(
      () => core.image({ articleId: id, filePath: tmp(name) }),
      /图片格式或大小不支持/,
    );
  assert.deepEqual(read, []);
  assert.equal(fs.readdirSync(path.join(vaultRoot, "Attachment", "没图的文章")).length, 1, "被拒绝的不落盘");
});

test("openAttachmentFolder：文章改过名时打开图片实际所在的文件夹，不是以新文件名命名的那个", async (t) => {
  const { core, vaultRoot } = open(t);
  const calls = stubOpen(t);
  // 以前改名留下的：文章文件叫「新名」，图片还在「旧名」里，另外多出一个以新名字命名的文件夹
  const ref = "![[Attachment/旧名/file-20261219120000000.png]]";
  for (const rel of ["Attachment/旧名/file-20261219120000000.png", "Attachment/新名/file-20261219130000000.png"]) {
    fs.mkdirSync(path.dirname(path.join(vaultRoot, rel)), { recursive: true });
    fs.writeFileSync(path.join(vaultRoot, rel), "png");
  }
  fs.writeFileSync(path.join(vaultRoot, "Demo_AI", "02_Drafts", "新名.md"), `---\n标题: 新名\n---\n正文\n\n${ref}`);
  fs.writeFileSync(path.join(vaultRoot, "Demo_AI", "03_Archive", "已发改名.md"), `---\n标题: 已发改名\n---\n正文\n\n${ref}`);
  core.reload();
  const id = Object.entries(core.vault.index).find(([, v]) => v.path === "Demo_AI/02_Drafts/新名.md")[0];
  const where = fs.realpathSync(path.join(vaultRoot, "Attachment", "旧名"));
  assert.equal(core.openAttachmentFolder({ id }), where);
  // 已发布预览里只有文章的仓库路径
  assert.equal(core.openAttachmentFolder({ path: "Demo_AI/03_Archive/已发改名.md" }), where);
  assert.deepEqual(calls, [["open", [where]], ["open", [where]]]);
});
