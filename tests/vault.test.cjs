const test = require("node:test"),
  assert = require("node:assert/strict"),
  fs = require("node:fs"),
  os = require("node:os"),
  path = require("node:path");
const { Vault, split } = require("../vault.cjs");
function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ink-vault-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const v = new Vault(root);
  v.createAccount("Demo_AI");
  v.createAccount("Demo_Dev");
  return v;
}
function draft() {
  return {
    id: "article-123",
    title: "文章一",
    account: "AI",
    body: "正文",
    updated: new Date().toISOString(),
    titles: [],
    snapshots: [],
    conversations: [
      {
        id: "chat-1",
        title: "第一聊",
        messages: [{ role: "user", text: "观点一" }],
      },
    ],
    materials: [],
  };
}
test("archive YAML metrics, missing values and unknown metadata survive", (t) => {
  const v = fixture(t);
  fs.writeFileSync(
    v.p("Demo_AI/03_Archive/旧文.md"),
    "---\n发布时间: 2026-09-01\n观看量: 42\n收藏:\n涨粉: 0\n---\n旧文",
  );
  let s = v.load();
  assert.equal(s.metrics[0]["阅读"], 42);
  assert.equal(s.metrics[0]["收藏"], null);
  assert.equal(s.metrics[0]["涨粉"], 0);
  assert.equal(s.documents.length, 0);
  fs.writeFileSync(
    v.p("Demo_AI/02_Drafts/草稿.md"),
    "---\n# 保留注释\n观看量:\n自定义:\n  嵌套: 是\n---\n原文",
  );
  s = v.load();
  s.documents[0].body = "修改";
  v.saveDoc(s.documents[0]);
  const raw = fs.readFileSync(v.p("Demo_AI/02_Drafts/草稿.md"), "utf8");
  assert.match(raw, /# 保留注释/);
  assert.deepEqual(split(raw).yaml.toJS()["自定义"], { 嵌套: "是" });
});
test("canonical attachments, independent conversations, versions and final move survive restart", (t) => {
  let v = fixture(t);
  v.load();
  let d = draft();
  v.saveDoc(d);
  const image = v.image(d.title, Buffer.from("image"), ".png");
  assert.match(
    decodeURIComponent(image),
    /Attachment\/文章一\/file-\d{17}\.png/,
  );
  d.body += "\n![图片](" + image + ")";
  d.conversations.push({
    id: "chat-2",
    title: "第二聊",
    messages: [{ role: "user", text: "观点二" }],
  });
  d.snapshots.push({
    id: "v1",
    at: new Date().toISOString(),
    name: "初稿",
    body: "初稿内容",
  });
  v.saveDoc(d);
  let raw = fs.readFileSync(v.p("Demo_AI/02_Drafts/文章一.md"), "utf8");
  assert.match(raw, /!\[\[Attachment\//);
  assert.doesNotMatch(raw, /inkasset:/);
  v = new Vault(v.root);
  let s = v.load();
  assert.equal(s.documents[0].conversations.length, 2);
  assert(s.documents[0].snapshots.some((x) => x.name === "初稿"));
  assert.match(s.documents[0].body, /inkasset:\/\/vault/);
  const dest = v.finalize(d.id);
  assert(!fs.existsSync(v.p("Demo_AI/02_Drafts/文章一.md")));
  assert(fs.existsSync(v.p(dest)));
  s = v.load();
  assert.equal(s.documents.length, 0);
  assert.equal(s.archives.length, 1);
  assert.equal(s.metrics[0]["日期"], null);
  assert.equal(s.metrics[0]["阅读"], null);
  assert(
    fs.existsSync(v.p("_system/inkdesk/conversations/article-123/chat-2.json")),
  );
  const back = v.toDraft(dest);
  assert.equal(back.path, "Demo_AI/02_Drafts/文章一.md");
  assert(fs.existsSync(v.p(back.path)));
  assert(!fs.existsSync(v.p(dest)));
  s = v.load();
  assert.equal(s.documents.length, 1);
  assert.equal(s.documents[0].id, d.id);
  assert.equal(s.archives.length, 0);
});
test("external edits and archive collisions are never overwritten", (t) => {
  const v = fixture(t);
  v.load();
  const d = draft();
  v.saveDoc(d);
  const file = v.p("Demo_AI/02_Drafts/文章一.md");
  fs.appendFileSync(file, "外部修改");
  d.body = "编辑器修改";
  assert.throws(() => v.saveDoc(d), /外部修改/);
  assert.match(fs.readFileSync(file, "utf8"), /外部修改/);
  v.load();
  fs.writeFileSync(v.p("Demo_AI/03_Archive/文章一.md"), "已有归档");
  assert.throws(() => v.finalize(d.id), /同名/);
  assert(fs.existsSync(file));
  assert.equal(
    fs.readFileSync(v.p("Demo_AI/03_Archive/文章一.md"), "utf8"),
    "已有归档",
  );
});
test("materials and compact profile are local, original persona remains intact", (t) => {
  const v = fixture(t);
  fs.writeFileSync(v.p("Demo_AI/00_Profile/Persona_Doc.md"), "原始规则");
  const list = v.addMaterial({ title: "一个案例", body: "资料与来源" });
  assert.match(list[0].path, /00_wiki\/_data\/raw\/inbox/);
  assert.equal(v.readMaterial(list[0].path), "资料与来源");
  v.saveProfile("AI", "简单约定");
  v.saveProfile("AI", "更新约定");
  assert.equal(v.profile("AI").original, "原始规则");
  assert.equal(v.profile("AI").contract, "更新约定");
  assert.equal(
    fs.readdirSync(v.p("_system/inkdesk/profile-history")).length,
    1,
  );
  assert.throws(() => v.p("../elsewhere"));
});
test("renaming draft preserves image resolution and history", (t) => {
  const v = fixture(t);
  v.load();
  const d = draft();
  d.body = "![图片](" + v.image(d.title, Buffer.from("x"), ".png") + ")";
  v.saveDoc(d);
  d.title = "文章新标题";
  v.saveDoc(d);
  assert(!fs.existsSync(v.p("Demo_AI/02_Drafts/文章一.md")));
  assert(fs.existsSync(v.p("Demo_AI/02_Drafts/文章新标题.md")));
  // 图片留在原来的文件夹，不复制到以新名字命名的文件夹
  assert.match(
    fs.readFileSync(v.p("Demo_AI/02_Drafts/文章新标题.md"), "utf8"),
    /Attachment\/文章一\//,
  );
  assert.ok(!fs.existsSync(v.p("Attachment/文章新标题")));
  assert.match(v.load().documents[0].body, /inkasset/);
  const shown = v.load().documents[0].body.match(/inkasset:\/\/vault\/[^)]+/)[0];
  assert.ok(fs.existsSync(v.p(relOf(shown))), "改名后图片还找得到");
});

test("finalizing a legacy multi-version article does not leave a new rogue draft", (t) => {
  const v = fixture(t);
  fs.writeFileSync(v.p("Demo_AI/02_Drafts/主稿.md"), "主稿正文");
  fs.writeFileSync(v.p("Demo_AI/02_Drafts/主稿.ai-v1.md"), "旧 AI 正文");
  const d = v.load().documents[0];
  assert.equal(v.load().documents.length, 1);
  v.finalize(d.id);
  assert.equal(v.load().documents.length, 0);
  assert(!fs.existsSync(v.p("Demo_AI/02_Drafts/主稿.ai-v1.md")));
  assert.equal(
    fs.readFileSync(
      v.p("_system/inkdesk/legacy/" + d.id + "/主稿.ai-v1.md"),
      "utf8",
    ),
    "旧 AI 正文",
  );
});

test("createAccount stores mode; missing mode defaults to xhs", (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ink-vault-mode-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const { Vault, normalizeAccountMode } = require("../vault.cjs");
  assert.equal(normalizeAccountMode(undefined), "xhs");
  assert.equal(normalizeAccountMode("x"), "x");
  assert.equal(normalizeAccountMode("XHS"), "xhs");
  const v = new Vault(root);
  const xhs = v.createAccount("Mode_Xhs");
  assert.equal(xhs.mode, "xhs");
  const x = v.createAccount("Mode_X", { mode: "x" });
  assert.equal(x.mode, "x");
  assert.equal(v.accountMode("Mode_X"), "x");
  const raw = JSON.parse(
    fs.readFileSync(v.p("_system/inkdesk/accounts.json"), "utf8"),
  );
  assert.equal(raw.accounts.find((a) => a.folder === "Mode_X").mode, "x");
  // 旧数据无 mode 字段时读回为 xhs
  raw.accounts.push({
    id: "Legacy_Acc",
    folder: "Legacy_Acc",
    label: "Legacy Acc",
    avatar: "",
  });
  fs.mkdirSync(v.p("Legacy_Acc/02_Drafts"), { recursive: true });
  fs.writeFileSync(
    v.p("_system/inkdesk/accounts.json"),
    JSON.stringify(raw, null, 2),
  );
  const v2 = new Vault(root);
  assert.equal(v2.accountMode("Legacy_Acc"), "xhs");
  const stats = v2.listAccountsWithStats().find((a) => a.id === "Mode_X");
  assert.equal(stats.mode, "x");
});

test("archive YAML parses X metrics fields", (t) => {
  const v = fixture(t);
  fs.writeFileSync(
    v.p("Demo_AI/03_Archive/推文.md"),
    "---\n发布时间: 2026-09-01\n曝光: 1200\n互动: 80\n点赞: 40\n回复: 10\n转发: 5\n---\n正文",
  );
  const s = v.load();
  const row = s.metrics.find((m) => m["标题"] === "推文");
  assert.equal(row["曝光"], 1200);
  assert.equal(row["互动"], 80);
  assert.equal(row["回复"], 10);
  assert.equal(row["转发"], 5);
});

test("normalizePublishAt 校验 YYYY-MM-DD", () => {
  const { normalizePublishAt } = require("../vault.cjs");
  assert.equal(normalizePublishAt("2026-10-05"), "2026-10-05");
  assert.equal(normalizePublishAt("2026-10-05T12:00:00Z"), "2026-10-05");
  assert.equal(normalizePublishAt("  "), null);
  assert.equal(normalizePublishAt("2026-13-01"), null);
  assert.equal(normalizePublishAt("10/05/2026"), null);
});

test("draft publishAt 写入 YAML 并在 load 读回", (t) => {
  const v = fixture(t);
  v.load();
  const d = draft();
  d.publishAt = "2026-10-05";
  v.saveDoc(d);
  const raw = fs.readFileSync(v.p("Demo_AI/02_Drafts/文章一.md"), "utf8");
  assert.equal(split(raw).yaml.toJS()["发布时间"], "2026-10-05");
  const v2 = new Vault(v.root);
  const again = v2.load();
  assert.equal(again.documents[0].publishAt, "2026-10-05");
  again.documents[0].publishAt = null;
  v2.saveDoc(again.documents[0]);
  const cleared = fs.readFileSync(v2.p("Demo_AI/02_Drafts/文章一.md"), "utf8");
  assert.equal(split(cleared).yaml.toJS()["发布时间"], null);
});

test("draft project create / move / delete", (t) => {
  const v = fixture(t);
  v.load();
  const d = draft();
  v.saveDoc(d);
  assert.equal(v.index[d.id].path, "Demo_AI/02_Drafts/文章一.md");
  assert.deepEqual(v.listDraftProjects("Demo_AI"), []);
  v.createDraftProject("Demo_AI", "虾皮猫");
  assert.deepEqual(v.listDraftProjects("Demo_AI"), ["虾皮猫"]);
  const moved = v.moveDraft(d.id, "虾皮猫");
  assert.equal(moved.path, "Demo_AI/02_Drafts/虾皮猫/文章一.md");
  assert.ok(fs.existsSync(v.p(moved.path)));
  assert.equal(fs.existsSync(v.p("Demo_AI/02_Drafts/文章一.md")), false);
  v.moveDraft(d.id, null);
  assert.equal(v.index[d.id].path, "Demo_AI/02_Drafts/文章一.md");
  v.moveDraft(d.id, "虾皮猫");
  const result = v.deleteDraftProject("Demo_AI", "虾皮猫");
  assert.equal(result.deleted, 1);
  assert.equal(v.index[d.id], undefined);
  assert.deepEqual(v.listDraftProjects("Demo_AI"), []);
});

test("外部删除文件夹后 listDraftProjects 不再返回", (t) => {
  const v = fixture(t);
  v.load();
  v.createDraftProject("Demo_AI", "Muxin");
  assert.deepEqual(v.listDraftProjects("Demo_AI"), ["Muxin"]);
  fs.rmSync(v.p("Demo_AI/02_Drafts/Muxin"), { recursive: true, force: true });
  assert.deepEqual(v.listDraftProjects("Demo_AI"), []);
});

test("image 动图上限 10 MB：恰好可插入，多 1 字节拒绝且不落盘；其他图片仍是 20 MB", (t) => {
  const v = fixture(t);
  const { GIF_MAX_BYTES } = require("../vault.cjs");
  assert.equal(GIF_MAX_BYTES, 10 * 1024 * 1024);
  const ok = v.image("文章一", Buffer.alloc(GIF_MAX_BYTES), ".gif");
  assert.match(decodeURIComponent(ok), /Attachment\/文章一\/file-\d{17}\.gif$/);
  assert.throws(
    () => v.image("文章一", Buffer.alloc(GIF_MAX_BYTES + 1), ".gif"),
    /动图超过 10 MB，请压缩后再插入/,
  );
  const gifs = fs.readdirSync(v.p("Attachment/文章一")).filter((f) =>
    f.endsWith(".gif"),
  );
  assert.equal(gifs.length, 1, "被拒绝的那张不落盘");
  // 其他图片格式不适用动图上限：仍是原来的 20 MB
  assert.throws(
    () => v.image("文章一", Buffer.alloc(20 * 1024 * 1024 + 1), ".png"),
    /图片格式或大小不支持/,
  );
});

test("标题带英文撇号、括号时，图片地址里不留 ' ( )：存盘、读回都不被截断", (t) => {
  const v = fixture(t);
  const title = "OpenAI's 新模型 (2026)";
  const src = v.image(title, Buffer.from("x"), ".png");
  // encodeURIComponent 不转义 !'()*：撇号会截断主进程找 <img src> 的正则（推送时整张图被丢掉），
  // 括号会截断 Markdown 链接和写回文件的 ![[...]]
  assert.doesNotMatch(src, /['()!*]/);
  assert.match(
    decodeURIComponent(src.slice("inkasset://vault/".length)),
    /^Attachment\/OpenAI's 新模型 \(2026\)\/file-\d{17}\.png$/,
  );
  const d = { ...draft(), title };
  d.body = "![图片](" + src + ")";
  v.load();
  v.saveDoc(d);
  assert.match(
    fs.readFileSync(v.p(`Demo_AI/02_Drafts/${title}.md`), "utf8"),
    /!\[\[Attachment\/OpenAI's 新模型 \(2026\)\/file-\d{17}\.png\]\]/,
  );
  assert.equal(v.load().documents[0].body, `![图片](${src})`);
});

const VAULT_SRC = "inkasset://vault/";
const relOf = (src) => decodeURIComponent(src.slice(VAULT_SRC.length));

test("改标题不动配图：文件夹还是原来那个，引用照旧，之后再插图也还进这里", (t) => {
  const v = fixture(t);
  v.load();
  const d = draft();
  v.saveDoc(d);
  const first = relOf(v.image(d.title, Buffer.from("image"), ".png"));
  d.body += "\n![图片](" + VAULT_SRC + encodeURIComponent(first) + ")";
  v.saveDoc(d);
  const bodyOnDisk = () =>
    split(fs.readFileSync(v.p(v.index[d.id].path), "utf8")).body;
  // 改名。页面里的正文不跟着磁盘更新，带回来的还是最开始的地址（实际使用中就是这样）
  d.title = "文章二";
  v.saveDoc(d);
  assert.equal(v.index[d.id].path, "Demo_AI/02_Drafts/文章二.md", "文章文件跟着改名");
  assert.match(bodyOnDisk(), /!\[\[Attachment\/文章一\/file-\d{17}\.png\]\]/, "引用还指向原来的文件夹");
  assert.deepEqual(fs.readdirSync(v.p("Attachment")), ["文章一"], "不多出以新名字命名的文件夹，也不留一份副本");
  // 输入标题时停顿一下会中途保存一次：相当于连着改两次名，然后插图
  d.title = "文章三";
  v.saveDoc(d);
  assert.equal(v.index[d.id].path, "Demo_AI/02_Drafts/文章三.md");
  assert.deepEqual(fs.readdirSync(v.p("Attachment")), ["文章一"]);
  const folder = v.articleFolder(v.attachmentRefs(d.body, v.index[d.id].attachmentAliases), "文章三");
  assert.equal(folder, "Attachment/文章一", "插图时认的是图片实际所在的文件夹");
  const second = relOf(v.imageIn(folder, Buffer.from("image-2"), ".png"));
  assert.match(second, /^Attachment\/文章一\/file-\d{17}( 1)?\.png$/);
  assert.deepEqual(fs.readdirSync(v.p("Attachment")), ["文章一"], "还是只有一个文件夹");
  assert.equal(fs.readdirSync(v.p("Attachment/文章一")).length, 2);
});

test("文章起名后：占位文件夹里属于它的图片搬到以新名字命名的文件夹，别的文章也在用的留在原地", (t) => {
  const v = fixture(t);
  v.load();
  // 还没起名的文章先插了两张图，都落在共用的占位文件夹里（文件名里的时间写死，先后不看运行时刻）
  const d = { ...draft(), id: "untitled-1", title: "未命名草稿", body: "" };
  v.saveDoc(d);
  assert.equal(v.index[d.id].path, "Demo_AI/02_Drafts/未命名草稿.md");
  const own = "Attachment/未命名草稿/file-20260101120000000.png",
    shared = "Attachment/未命名草稿/file-20260102090000000.png";
  for (const rel of [own, shared]) {
    fs.mkdirSync(path.dirname(v.p(rel)), { recursive: true });
    fs.writeFileSync(v.p(rel), "png");
  }
  d.body = `![图片](${VAULT_SRC}${encodeURIComponent(own)})\n\n![图片](${VAULT_SRC}${encodeURIComponent(shared)})`;
  v.saveDoc(d);
  // 另一篇文章也引用了第二张（比如从素材库复制配图过去的）
  v.saveDoc({ ...draft(), id: "other-1", title: "另一篇", body: `![[${shared}]]` });
  d.title = "正式标题";
  v.saveDoc(d);
  const moved = "Attachment/正式标题/" + path.posix.basename(own);
  const disk = () => fs.readFileSync(v.p("Demo_AI/02_Drafts/正式标题.md"), "utf8");
  assert.ok(fs.existsSync(v.p(moved)), "属于它的那张搬过去了");
  assert.ok(!fs.existsSync(v.p(own)), "旧位置不留副本");
  assert.match(disk(), new RegExp(`!\\[\\[${moved}\\]\\]`));
  assert.match(disk(), new RegExp(`!\\[\\[${shared}\\]\\]`), "别的文章也在用的那张留在原地");
  assert.ok(fs.existsSync(v.p(shared)));
  assert.match(
    fs.readFileSync(v.p("Demo_AI/02_Drafts/另一篇.md"), "utf8"),
    new RegExp(`!\\[\\[${shared}\\]\\]`),
  );
  // 页面里的正文还是老地址：下次保存写回的是新地址（共用的那张还在占位文件夹里，不动），插图也认新文件夹
  v.saveDoc(d);
  assert.match(disk(), new RegExp(`!\\[\\[${moved}\\]\\]`));
  assert.ok(!disk().includes(own), "搬走的那张不再写旧地址");
  assert.equal(
    v.articleFolder(v.attachmentRefs(d.body, v.index[d.id].attachmentAliases), "正式标题"),
    "Attachment/正式标题",
  );
  // 占位文件夹里还有别人的图，留着
  assert.deepEqual(fs.readdirSync(v.p("Attachment")).sort(), ["未命名草稿", "正式标题"].sort());
  assert.deepEqual(fs.readdirSync(v.p("Attachment/未命名草稿")), [path.posix.basename(shared)]);
  // 第一篇不再用那张共用的图之后，另一篇起名时它就跟着搬走；占位文件夹空了就删
  d.body = `![图片](${VAULT_SRC}${encodeURIComponent(own)})`;
  v.saveDoc(d);
  const other = { ...draft(), id: "other-1", title: "另一篇", body: `![[${shared}]]` };
  v.saveDoc(other);
  other.title = "第二篇的名字";
  v.saveDoc(other);
  assert.deepEqual(fs.readdirSync(v.p("Attachment")).sort(), ["正式标题", "第二篇的名字"].sort(), "占位文件夹空了就删掉");
  assert.ok(fs.existsSync(v.p("Attachment/第二篇的名字/" + path.posix.basename(shared))));
});

test("起名前的占位文件名：新旧两种占位名，带序号后缀的也算；正式名字不算", () => {
  const { isPlaceholderName } = require("../vault.cjs");
  for (const name of ["未命名草稿", "未命名文章", "未命名草稿 1a2b3c4d", "未命名文章 0f1e2d3c"])
    assert.equal(isPlaceholderName(name), true, name);
  for (const name of ["我的文章", "未命名", "未命名草稿集", "", "未命名草稿 1a2b3c4", "未命名草稿 1a2b3c4dd"])
    assert.equal(isPlaceholderName(name), false, name);
});
