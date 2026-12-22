// 整理附件：找出图片分散在几个文件夹的文章、没被用到的图片、空文件夹；按需合并、清理。
// 「用到」看所有文章和笔记（不含 _system 里的版本快照）；合并目标是先创建的那个文件夹，多篇共用的图也放那里。
const test = require("node:test"),
  assert = require("node:assert/strict"),
  fs = require("node:fs"),
  os = require("node:os"),
  path = require("node:path");
const { DeskCore } = require("../desk-core.cjs");

/**
 * 建数据目录和仓库（两个账号），由 build 放文件，然后启动 core。
 * @param {import("node:test").TestContext} t
 * @param {(f: { put: (rel: string, text: string) => void, dir: (rel: string) => void, image: (folder: string, name: string, bytes?: string) => string }) => void} [build]
 */
function open(t, build = () => {}) {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), "ink-organizer-"));
  const vaultRoot = path.join(data, "Content_OS");
  for (const a of ["Demo_AI", "Demo_Dev"])
    for (const d of ["02_Drafts", "03_Archive"])
      fs.mkdirSync(path.join(vaultRoot, a, d), { recursive: true });
  const put = (rel, text) => {
    fs.mkdirSync(path.dirname(path.join(vaultRoot, rel)), { recursive: true });
    fs.writeFileSync(path.join(vaultRoot, rel), text);
  };
  /** 放一张图，返回它的仓库路径 */
  const image = (folder, name, bytes = "png") => {
    put(`Attachment/${folder}/${name}`, bytes);
    return `Attachment/${folder}/${name}`;
  };
  build({ put, image, dir: (rel) => fs.mkdirSync(path.join(vaultRoot, rel), { recursive: true }) });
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
  const idOf = (rel) =>
    Object.entries(core.vault.index).find(([, v]) => v.path === rel)[0];
  return {
    core,
    put,
    image,
    idOf,
    read: (rel) => fs.readFileSync(path.join(vaultRoot, rel), "utf8"),
    exists: (rel) => fs.existsSync(path.join(vaultRoot, rel)),
    listing: () => fs.readdirSync(path.join(vaultRoot, "Attachment")).sort(),
  };
}

/** 一团糟的附件库：两篇图片分散的文章、四处没被用到的图片、两个空文件夹 */
function messy(f) {
  f.put(
    "Demo_AI/02_Drafts/分散的文章.md",
    "---\n标题: 分散的文章\n# 这行注释要留着\n分组: 灵感\n---\n正文\n\n![[Attachment/早/a.png]]\n\n![[Attachment/晚/b.png]]",
  );
  f.put(
    "Demo_AI/03_Archive/已发的.md",
    "---\n发布时间: 2026-01-01\n---\n![图片](inkasset://vault/Attachment%2F%E6%99%9A%2Fc.png)\n![[Attachment/早/a.png|300]]",
  );
  f.put("Demo_Dev/02_Drafts/乙的.md", "![[Attachment/乙专/d.png]]");
  f.put(
    "00_wiki/笔记.md",
    '<img src="/api/asset/vault/Attachment/%E6%97%A9/note.png" alt="">',
  );
  // 旧版本快照在 _system 里，不算用到
  f.put(
    "_system/inkdesk/versions/x/1.md",
    "![[Attachment/旧标题/only-snap.png]]",
  );
  for (const [folder, name, bytes] of [
    ["早", "a.png", "aaaa"],
    ["早", "note.png", "n"],
    ["早", "left.png", "l"],
    ["晚", "b.png", "bb"],
    ["晚", "c.png", "ccc"],
    ["乙专", "d.png", "dddd"],
    ["旧标题", "only-snap.png", "s"],
    ["旧标题", "dead.png", "d"],
  ])
    f.image(folder, name, bytes);
  f.image("", "direct.png", "x");
  f.dir("Attachment/空的");
  f.put("Attachment/点/.DS_Store", "finder");
}
const DRAFT = "Demo_AI/02_Drafts/分散的文章.md",
  PUBLISHED = "Demo_AI/03_Archive/已发的.md";
const byZh = (a, b) => a.localeCompare(b, "zh");

test("scanAttachments：列出图片分散在几个文件夹的文章（目标是最早创建的文件夹）、没被用到的图片、空文件夹", (t) => {
  const { core, listing } = open(t, messy);
  const report = core.scanAttachments();
  const folders = [
    { folder: "Attachment/早", count: 1 },
    { folder: "Attachment/晚", count: 1 },
  ];
  assert.deepEqual(report.scattered, [
    {
      path: DRAFT,
      account: "Demo_AI",
      title: "分散的文章",
      target: "Attachment/早",
      folders,
      staying: [],
    },
    {
      path: PUBLISHED,
      account: "Demo_AI",
      title: "已发的",
      target: "Attachment/早",
      folders,
      staying: [],
    },
  ]);
  // 没用到：文件夹里落单的、文章已经没了的、只被旧版本快照提到的、没放进文件夹的。笔记里引用的不算。
  assert.equal(report.unused.count, 4);
  assert.equal(report.unused.bytes, 4);
  assert.deepEqual(report.unused.folders, [
    {
      folder: "Attachment",
      name: "",
      count: 1,
      bytes: 1,
      samples: ["Attachment/direct.png"],
      srcs: ["inkasset://vault/Attachment%2Fdirect.png"],
    },
    {
      folder: "Attachment/旧标题",
      name: "旧标题",
      count: 2,
      bytes: 2,
      samples: ["Attachment/旧标题/dead.png", "Attachment/旧标题/only-snap.png"],
      srcs: [
        "inkasset://vault/Attachment%2F%E6%97%A7%E6%A0%87%E9%A2%98%2Fdead.png",
        "inkasset://vault/Attachment%2F%E6%97%A7%E6%A0%87%E9%A2%98%2Fonly-snap.png",
      ],
    },
    {
      folder: "Attachment/早",
      name: "早",
      count: 1,
      bytes: 1,
      samples: ["Attachment/早/left.png"],
      srcs: ["inkasset://vault/Attachment%2F%E6%97%A9%2Fleft.png"],
    },
  ]);
  assert.deepEqual(report.empty, ["Attachment/点", "Attachment/空的"]);
  // 按账号看时只列这个账号的文章；没被用到的图片不分账号（附件库是所有账号共用的）
  const dev = core.scanAttachments({ account: "Demo_Dev" });
  assert.deepEqual(dev.scattered, []);
  assert.deepEqual(dev.unused, report.unused);
  assert.equal(listing().length, 7, "只检查，不动任何文件");
});

test("organizeAttachments merge：分散的图片搬到最早创建的文件夹，草稿和已发布文章里的引用都改过来，空出来的文件夹删掉", async (t) => {
  const { core, read, exists, listing, idOf } = open(t, messy);
  const draftBefore = read(DRAFT);
  const out = await core.organizeAttachments({ action: "merge" });
  assert.deepEqual(out.result, {
    action: "merge",
    articles: 2,
    moved: 2,
    pruned: ["Attachment/晚"],
  });
  // 草稿：只换了引用，开头的注释、分组一个字节不动
  assert.equal(
    read(DRAFT),
    draftBefore.replace("![[Attachment/晚/b.png]]", "![[Attachment/早/b.png]]"),
  );
  // 已发布文章：地址写法、编码方式照旧
  assert.equal(
    read(PUBLISHED),
    "---\n发布时间: 2026-01-01\n---\n![图片](inkasset://vault/Attachment%2F%E6%97%A9%2Fc.png)\n![[Attachment/早/a.png|300]]",
  );
  assert.equal(
    read("Demo_Dev/02_Drafts/乙的.md"),
    "![[Attachment/乙专/d.png]]",
    "没分散的不动",
  );
  assert.equal(exists("Attachment/晚"), false);
  assert.deepEqual(
    listing().sort(byZh),
    ["direct.png", "乙专", "旧标题", "早", "点", "空的"].sort(byZh),
  );
  assert.ok(exists("Attachment/早/b.png") && exists("Attachment/早/c.png"));
  // 草稿记下了新旧地址对照；交给页面的正文也是新地址
  assert.equal(
    core.vault.index[idOf(DRAFT)].attachmentAliases["Attachment/晚/b.png"],
    "Attachment/早/b.png",
  );
  assert.match(
    out.documents.find((d) => d.id === idOf(DRAFT)).body,
    /inkasset:\/\/vault\/Attachment%2F%E6%97%A9%2Fb\.png/,
  );
  // 再查一遍：没有分散的了；没被用到的还在，等清理
  const again = core.scanAttachments();
  assert.deepEqual(again.scattered, []);
  assert.equal(again.unused.count, 4);
  assert.deepEqual(
    (await core.organizeAttachments({ action: "merge" })).result,
    { action: "merge", articles: 0, moved: 0, pruned: [] },
    "已经是整齐的就什么都不做",
  );
});

test("organizeAttachments merge：页面里还是旧正文时，下次保存写回的是新地址，也不报「已在外部修改」", async (t) => {
  const { core, read, idOf } = open(t, messy);
  const id = idOf(DRAFT);
  const stale = structuredClone(core.store.documents.find((d) => d.id === id));
  await core.organizeAttachments({ action: "merge" });
  core.store.documents = core.store.documents.map((d) => (d.id === id ? stale : d));
  assert.doesNotThrow(() => core.save());
  assert.match(read(DRAFT), /!\[\[Attachment\/早\/b\.png\]\]/);
  assert.doesNotMatch(read(DRAFT), /晚/);
});

test("organizeAttachments merge：多篇共用的图片放到先创建的文件夹，另一篇的引用也跟着改", async (t) => {
  const { core, read, exists } = open(t, (f) => {
    f.image("早", "file-20260101090000000.png", "p-only");
    f.image("晚", "file-20260202090000000.png", "shared");
    f.put(
      "Demo_AI/02_Drafts/甲的文章.md",
      "![[Attachment/早/file-20260101090000000.png]]\n![[Attachment/晚/file-20260202090000000.png]]",
    );
    // 乙的文章只有一处文件夹，不算分散；但它用的那张图和甲共用，要放到两处里先创建的那个
    f.put(
      "Demo_Dev/03_Archive/乙的文章.md",
      "![[Attachment/晚/file-20260202090000000.png]]",
    );
  });
  const out = await core.organizeAttachments({ action: "merge" });
  assert.equal(out.result.moved, 1);
  assert.equal(
    read("Demo_AI/02_Drafts/甲的文章.md"),
    "![[Attachment/早/file-20260101090000000.png]]\n![[Attachment/早/file-20260202090000000.png]]",
  );
  assert.equal(
    read("Demo_Dev/03_Archive/乙的文章.md"),
    "![[Attachment/早/file-20260202090000000.png]]",
  );
  assert.ok(exists("Attachment/早/file-20260202090000000.png"));
  assert.equal(exists("Attachment/晚"), false);
});

test("organizeAttachments merge：按账号整理时只合并这个账号的文章；共用的图片搬了，另一篇的引用也得跟上", async (t) => {
  const { core, read } = open(t, (f) => {
    f.image("早", "a.png", "a");
    f.image("晚", "b.png", "b");
    f.put("Demo_AI/02_Drafts/甲.md", "![[Attachment/早/a.png]]\n![[Attachment/晚/b.png]]");
    f.put("Demo_Dev/02_Drafts/乙.md", "![[Attachment/早/a.png]]\n![[Attachment/晚/b.png]]");
  });
  const out = await core.organizeAttachments({ action: "merge", account: "Demo_AI" });
  assert.deepEqual(out.result, { action: "merge", articles: 1, moved: 1, pruned: ["Attachment/晚"] });
  assert.equal(core.scanAttachments({ account: "Demo_Dev" }).scattered.length, 0, "乙的图片也都在一处了，不用再整理");
  assert.equal(
    read("Demo_Dev/02_Drafts/乙.md"),
    "![[Attachment/早/a.png]]\n![[Attachment/早/b.png]]",
  );
});

test("organizeAttachments merge：目标里已有同名图片——内容不同就另起名字，内容相同就直接用已有的那张", async (t) => {
  const { core, read, exists } = open(t, (f) => {
    f.image("早", "b.png", "不一样");
    f.image("早", "c.png", "一样");
    f.image("晚", "b.png", "png");
    f.image("晚", "c.png", "一样");
    f.put(
      "Demo_AI/02_Drafts/甲.md",
      "![[Attachment/早/b.png]]\n![[Attachment/晚/b.png]]\n![[Attachment/晚/c.png]]",
    );
  });
  const out = await core.organizeAttachments({ action: "merge" });
  assert.equal(out.result.moved, 2);
  assert.equal(
    read("Demo_AI/02_Drafts/甲.md"),
    "![[Attachment/早/b.png]]\n![[Attachment/早/b 1.png]]\n![[Attachment/早/c.png]]",
  );
  assert.equal(fs.readFileSync(core.vault.p("Attachment/早/b 1.png"), "utf8"), "png");
  assert.equal(fs.readFileSync(core.vault.p("Attachment/早/b.png"), "utf8"), "不一样");
  // 内容相同的那张没有搬文件：晚里那一份成了没人用的，留给清理
  assert.ok(exists("Attachment/晚/c.png"));
  assert.deepEqual(
    core.scanAttachments().unused.folders.flatMap((g) => g.samples),
    ["Attachment/晚/c.png"],
  );
});

test("organizeAttachments clean：没被用到的图片移到废纸篓，空文件夹（清空的、只剩 .DS_Store 的）也移过去；在用的不动", async (t) => {
  const { core, read, exists, listing } = open(t, (f) => {
    messy(f);
    // 文件夹里还有别的文件：不能整个删
    f.put("Attachment/旧标题/说明.txt", "不是图片");
  });
  const trash = fs.mkdtempSync(path.join(os.tmpdir(), "ink-trash-"));
  t.after(() => fs.rmSync(trash, { recursive: true, force: true }));
  const trashed = [];
  core.trash = async (abs) => {
    trashed.push(abs);
    fs.renameSync(abs, path.join(trash, `${trashed.length}-${path.basename(abs)}`));
  };
  const out = await core.organizeAttachments({ action: "clean" });
  assert.deepEqual(out.result, { action: "clean", images: 4, bytes: 4, folders: 2, errors: [] });
  assert.deepEqual(
    trashed.map((p) => path.relative(core.vault.root, p)).sort(byZh),
    [
      "Attachment/direct.png",
      "Attachment/点",
      "Attachment/空的",
      "Attachment/早/left.png",
      "Attachment/旧标题/dead.png",
      "Attachment/旧标题/only-snap.png",
    ].sort(byZh),
    "只动没被用到的图片和空文件夹",
  );
  assert.deepEqual(
    listing().sort(byZh),
    ["乙专", "旧标题", "早", "晚"].sort(byZh),
    "「旧标题」里还有别的文件、「晚」里的图还在用，都留着",
  );
  assert.deepEqual(fs.readdirSync(core.vault.p("Attachment/旧标题")), ["说明.txt"]);
  for (const rel of [
    "Attachment/早/a.png",
    "Attachment/早/note.png",
    "Attachment/晚/b.png",
    "Attachment/晚/c.png",
    "Attachment/乙专/d.png",
  ])
    assert.ok(exists(rel), rel);
  assert.equal(core.scanAttachments().unused.count, 0);
  assert.deepEqual(core.scanAttachments().empty, []);
  // 页面里的配图还是那些
  assert.match(out.documents.find((d) => d.path === DRAFT).body, /inkasset/);
  // 找图片的名单也更新了：清掉的图不会再被按文件名认出来
  assert.ok(!core.vault.assetList.some((p) => p.endsWith("left.png")));
});

test("organizeAttachments clean：有的删不掉时照常删其余的，并说明哪几个没删掉", async (t) => {
  const trash = fs.mkdtempSync(path.join(os.tmpdir(), "ink-trash-"));
  t.after(() => fs.rmSync(trash, { recursive: true, force: true }));
  const { core, exists } = open(t, (f) => {
    f.image("旧标题", "a.png", "a");
    f.image("旧标题", "b.png", "b");
  });
  core.trash = async (abs) => {
    if (abs.endsWith("b.png")) throw Error("没有权限");
    fs.renameSync(abs, path.join(trash, path.basename(abs)));
  };
  const out = await core.organizeAttachments({ action: "clean" });
  assert.deepEqual(out.result, {
    action: "clean",
    images: 1,
    bytes: 1,
    folders: 0,
    errors: [{ path: "Attachment/旧标题/b.png", message: "没有权限" }],
  });
  assert.equal(exists("Attachment/旧标题/a.png"), false);
  assert.ok(exists("Attachment/旧标题/b.png"));
});

test("organizeAttachments：AI 还在干活时不整理；网页版不能移到废纸篓，清理时说清楚；不认识的操作报错", async (t) => {
  const { core } = open(t, messy);
  assert.equal(core.scanAttachments().scattered.length, 2, "检查不受这些限制");
  await assert.rejects(
    core.organizeAttachments({ action: "clean" }),
    /网页版不能移到废纸篓，请在桌面端清理/,
  );
  await assert.rejects(
    core.organizeAttachments({ action: "nope" }),
    /未知的整理操作/,
  );
  core.active = { id: "x" };
  await assert.rejects(
    core.organizeAttachments({ action: "merge" }),
    /请等待 AI 完成后再操作/,
  );
});

test("organizeAttachments merge：文章的几处文件夹里有和它同名的，就并到同名那个（哪怕它创建得晚）", async (t) => {
  const { core, read, exists } = open(t, (f) => {
    f.image("一个乱码名", "file-20260101090000000.png", "old");
    f.image("正常的标题", "file-20260202090000000.png", "new");
    f.put(
      "Demo_AI/02_Drafts/正常的标题.md",
      "![[Attachment/一个乱码名/file-20260101090000000.png]]\n![[Attachment/正常的标题/file-20260202090000000.png]]",
    );
  });
  assert.equal(core.scanAttachments().scattered[0].target, "Attachment/正常的标题");
  const out = await core.organizeAttachments({ action: "merge" });
  assert.deepEqual(out.result, {
    action: "merge",
    articles: 1,
    moved: 1,
    pruned: ["Attachment/一个乱码名"],
  });
  assert.equal(
    read("Demo_AI/02_Drafts/正常的标题.md"),
    "![[Attachment/正常的标题/file-20260101090000000.png]]\n![[Attachment/正常的标题/file-20260202090000000.png]]",
  );
  assert.ok(exists("Attachment/正常的标题/file-20260101090000000.png"));
});

test("organizeAttachments merge：两篇各有一个和自己同名的文件夹时，共用的图片放两处里先创建的那个", async (t) => {
  const { core, read, exists } = open(t, (f) => {
    f.image("甲", "file-20260101090000000.png", "a");
    f.image("乙", "file-20260202090000000.png", "shared");
    f.put(
      "Demo_AI/02_Drafts/甲.md",
      "![[Attachment/乙/file-20260202090000000.png]]\n![[Attachment/甲/file-20260101090000000.png]]",
    );
    f.put("Demo_Dev/02_Drafts/乙.md", "![[Attachment/乙/file-20260202090000000.png]]");
  });
  const out = await core.organizeAttachments({ action: "merge" });
  assert.equal(out.result.moved, 1);
  assert.equal(
    read("Demo_AI/02_Drafts/甲.md"),
    "![[Attachment/甲/file-20260202090000000.png]]\n![[Attachment/甲/file-20260101090000000.png]]",
  );
  assert.equal(read("Demo_Dev/02_Drafts/乙.md"), "![[Attachment/甲/file-20260202090000000.png]]");
  assert.ok(exists("Attachment/甲/file-20260202090000000.png"));
  assert.equal(exists("Attachment/乙"), false, "乙的文件夹空了，删掉");
});

test("organizeAttachments merge：文章有一张和别的文章共用的图、已经在先创建的文件夹里——它留在那里，其余的图并到同名的文件夹；列表里把留下的那张单独说明", async (t) => {
  const { core, read, exists } = open(t, (f) => {
    f.image("早", "file-20260101090000000.png", "shared");
    f.image("晚", "file-20260202090000000.png", "own-1");
    f.image("甲", "file-20260303090000000.png", "own-2");
    f.put(
      "Demo_AI/02_Drafts/甲.md",
      "![[Attachment/甲/file-20260303090000000.png]]\n![[Attachment/早/file-20260101090000000.png]]\n![[Attachment/晚/file-20260202090000000.png]]",
    );
    f.put("Demo_Dev/02_Drafts/乙.md", "![[Attachment/早/file-20260101090000000.png]]");
  });
  const report = core.scanAttachments();
  assert.equal(report.scattered.length, 1);
  assert.equal(report.scattered[0].target, "Attachment/甲");
  assert.deepEqual(report.scattered[0].staying, [{ folder: "Attachment/早", count: 1 }]);
  const out = await core.organizeAttachments({ action: "merge" });
  assert.deepEqual(out.result, { action: "merge", articles: 1, moved: 1, pruned: ["Attachment/晚"] });
  assert.equal(
    read("Demo_AI/02_Drafts/甲.md"),
    "![[Attachment/甲/file-20260303090000000.png]]\n![[Attachment/早/file-20260101090000000.png]]\n![[Attachment/甲/file-20260202090000000.png]]",
  );
  assert.equal(read("Demo_Dev/02_Drafts/乙.md"), "![[Attachment/早/file-20260101090000000.png]]", "共用的那张没动，另一篇不用改");
  assert.ok(exists("Attachment/早/file-20260101090000000.png"));
  // 这篇文章的图在两处，但各在各的位置：不再算分散
  assert.deepEqual(core.scanAttachments().scattered, []);
});

test("organizeAttachments：文章只有一张和别的文章共用的图不在自己文件夹里，而那个文件夹创建得早——不用整理，也不列出来", async (t) => {
  const { core } = open(t, (f) => {
    f.image("早", "file-20260101090000000.png", "shared");
    f.image("甲", "file-20260303090000000.png", "own");
    f.put(
      "Demo_AI/02_Drafts/甲.md",
      "![[Attachment/甲/file-20260303090000000.png]]\n![[Attachment/早/file-20260101090000000.png]]",
    );
    f.put("Demo_Dev/02_Drafts/乙.md", "![[Attachment/早/file-20260101090000000.png]]");
  });
  assert.deepEqual(core.scanAttachments().scattered, []);
  assert.deepEqual(
    (await core.organizeAttachments({ action: "merge" })).result,
    { action: "merge", articles: 0, moved: 0, pruned: [] },
  );
});
