const test = require("node:test"),
  assert = require("node:assert/strict"),
  fs = require("node:fs"),
  os = require("node:os"),
  path = require("node:path");
const { Vault } = require("../vault.cjs");
const Materials = require("../core/materials.cjs");
const Groups = require("../core/groups.cjs");

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ink-materials-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const vault = new Vault(root);
  vault.createAccount("Demo_AI");
  vault.load();
  const core = {
    active: null,
    data: root,
    vault,
    store: vault.load(),
    save() {},
    reload() {
      Object.assign(this.store, vault.load());
      return this.store;
    },
  };
  return core;
}

test("finalize confirmation reads draft without ReferenceError: fs", (t) => {
  const core = fixture(t);
  core.vault.saveDoc({
    id: "a1",
    title: "定稿稿",
    account: "AI",
    body: "正文",
    conversations: [],
    snapshots: [],
  });
  core.reload();
  const step = Materials.finalize(core, "a1");
  assert.equal(step.needsConfirmation, true);
  assert.equal(step.title, "定稿稿");
  assert.match(step.contentSnapshot, /正文/);
  const done = Materials.finalize(core, {
    id: "a1",
    confirmed: true,
    contentSnapshot: step.contentSnapshot,
  });
  assert.equal(done.documents.length, 0);
  assert.equal(done.archives.length, 1);
});

test("readPublished reads archive without ReferenceError: fs", (t) => {
  const core = fixture(t);
  const rel = "Demo_AI/03_Archive/已发.md";
  fs.writeFileSync(core.vault.p(rel), "---\n标题: 已发\n---\n归档正文");
  const body = Groups.readPublished(core, rel);
  assert.match(body, /归档正文/);
});

test("image saves under Attachment/<draft basename> for draft and project draft", (t) => {
  const core = fixture(t);
  core.vault.saveDoc({
    id: "img1",
    title: "科普草稿",
    account: "AI",
    body: "正文",
    conversations: [],
    snapshots: [],
  });
  core.reload();
  const url = Materials.image(core, {
    articleId: "img1",
    bytes: Array.from(Buffer.from("png-bytes")),
    type: "image/png",
  });
  assert.match(
    decodeURIComponent(url),
    /Attachment\/科普草稿\/file-\d{17}\.png$/,
  );
  assert(fs.existsSync(core.vault.p("Attachment/科普草稿")));

  core.vault.createDraftProject("Demo_AI", "虾皮猫");
  core.vault.moveDraft("img1", "虾皮猫");
  core.reload();
  const url2 = Materials.image(core, {
    articleId: "img1",
    bytes: Array.from(Buffer.from("png-bytes-2")),
    type: "image/png",
  });
  assert.match(
    decodeURIComponent(url2),
    /Attachment\/科普草稿\/file-\d{17}\.png$/,
  );
  assert.equal(core.vault.index.img1.path, "Demo_AI/02_Drafts/虾皮猫/科普草稿.md");
});

test("DeskCore.image forwards articleId (does not swallow payload)", (t) => {
  const { DeskCore } = require("../desk-core.cjs");
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ink-desk-image-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const desk = new DeskCore();
  desk.data = root;
  desk.vault = new Vault(root);
  desk.vault.createAccount("Demo_AI");
  desk.store = desk.vault.load();
  desk.vault.saveDoc({
    id: "d1",
    title: "可插图",
    account: "AI",
    body: "x",
    conversations: [],
    snapshots: [],
  });
  desk.store = desk.vault.load();
  const url = desk.image({
    articleId: "d1",
    bytes: Array.from(Buffer.from("x")),
    type: "image/png",
  });
  assert.match(decodeURIComponent(url), /Attachment\/可插图\/file-\d{17}\.png$/);
});

test("image 放进文章已有的附件文件夹：改过标题也不另建；图片分散在几处时进最早创建的那一个", (t) => {
  const core = fixture(t);
  core.vault.saveDoc({
    id: "renamed",
    title: "旧名",
    account: "AI",
    body: "正文",
    conversations: [],
    snapshots: [],
  });
  core.reload();
  const first = Materials.image(core, {
    articleId: "renamed",
    bytes: Array.from(Buffer.from("png-bytes")),
    type: "image/png",
  });
  const rel = (url) => decodeURIComponent(url).slice("inkasset://vault/".length);
  assert.match(rel(first), /^Attachment\/旧名\/file-\d{17}\.png$/);
  // 改名后文件名变了，图片还在原来的文件夹里
  const doc = core.store.documents.find((d) => d.id === "renamed");
  doc.title = "新名";
  doc.body += "\n![图片](" + first + ")";
  core.vault.saveDoc(doc);
  core.reload();
  assert.equal(core.vault.index.renamed.path, "Demo_AI/02_Drafts/新名.md");
  const second = Materials.image(core, {
    articleId: "renamed",
    bytes: Array.from(Buffer.from("png-bytes-2")),
    type: "image/png",
  });
  assert.match(rel(second), /^Attachment\/旧名\/file-\d{17}( 1)?\.png$/);
  assert.deepEqual(fs.readdirSync(core.vault.p("Attachment")), ["旧名"]);

  // 以前改名留下的：图片分散在两个文件夹。最早创建的是图片插入时间更早的那个
  const early = "Attachment/早的/file-20260101120000000.png",
    late = "Attachment/晚的/file-20260202090000000.png";
  for (const rel of [early, late]) {
    fs.mkdirSync(path.dirname(core.vault.p(rel)), { recursive: true });
    fs.writeFileSync(core.vault.p(rel), "png");
  }
  core.vault.assetList.push(core.vault.p(early), core.vault.p(late));
  core.vault.saveDoc({
    id: "scattered",
    title: "分散的",
    account: "AI",
    body: `![[${late}]]\n\n![[${early}]]`,
    conversations: [],
    snapshots: [],
  });
  core.reload();
  const third = Materials.image(core, {
    articleId: "scattered",
    bytes: Array.from(Buffer.from("png-bytes-3")),
    type: "image/png",
  });
  assert.match(rel(third), /^Attachment\/早的\/file-\d{17}\.png$/, "进最早创建的文件夹，不看正文里谁排在前面");
});

test("image：图片分散在几处、其中一处和文章同名时，进同名的那个文件夹（哪怕它创建得晚）", (t) => {
  const core = fixture(t);
  const early = "Attachment/早的/file-20260101120000000.png",
    own = "Attachment/同名的/file-20260202090000000.png";
  for (const rel of [early, own]) {
    fs.mkdirSync(path.dirname(core.vault.p(rel)), { recursive: true });
    fs.writeFileSync(core.vault.p(rel), "png");
  }
  core.vault.assetList.push(core.vault.p(early), core.vault.p(own));
  core.vault.saveDoc({
    id: "own-folder",
    title: "同名的",
    account: "AI",
    body: `![[${early}]]\n\n![[${own}]]`,
    conversations: [],
    snapshots: [],
  });
  core.reload();
  const next = Materials.image(core, {
    articleId: "own-folder",
    bytes: Array.from(Buffer.from("png-bytes")),
    type: "image/png",
  });
  assert.match(
    decodeURIComponent(next).slice("inkasset://vault/".length),
    /^Attachment\/同名的\/file-\d{17}\.png$/,
  );
});
