const test = require("node:test"),
  assert = require("node:assert/strict"),
  fs = require("node:fs"),
  os = require("node:os"),
  path = require("node:path");
const { DeskCore } = require("../desk-core.cjs");
const { split } = require("../vault.cjs");
const { localDate, addDays } = require("../calendar.cjs");

function setup(t) {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), "ink-finalize-"));
  const vaultRoot = path.join(data, "Content_OS");
  t.after(() => fs.rmSync(data, { recursive: true, force: true }));
  fs.mkdirSync(vaultRoot, { recursive: true });
  const core = new DeskCore();
  process.env.INKDESK_DATA = data;
  process.env.INKDESK_VAULT = vaultRoot;
  t.after(() => {
    delete process.env.INKDESK_DATA;
    delete process.env.INKDESK_VAULT;
  });
  core.init({
    dataDir: data,
    projectDir: data,
    readerPath: path.join(__dirname, "..", "assets", "reference-reader"),
  });
  core.vault.createAccount("Demo_AI");
  core.reload();
  const doc = {
    id: "article-finalize-1",
    title: "定稿测试",
    account: "AI",
    body: "正文",
    updated: new Date().toISOString(),
    titles: [],
    snapshots: [],
    conversations: [],
    materials: [],
  };
  core.vault.saveDoc(doc);
  core.reload();
  return { core, id: doc.id, data };
}

test("finalize 确认态读盘不因 fs 未定义失败", (t) => {
  const { core, id } = setup(t);
  const step = core.finalize(id);
  assert.equal(step.needsConfirmation, true);
  assert.match(step.contentSnapshot, /正文/);
});

test("finalize 二次确认归档成功", (t) => {
  const { core, id } = setup(t);
  const step = core.finalize(id);
  const done = core.finalize({
    id,
    confirmed: true,
    contentSnapshot: step.contentSnapshot,
  });
  assert.equal(done.documents.length, 0);
  assert.equal(done.archives.length, 1);
});

const archivePath = (data) =>
  path.join(data, "Content_OS/Demo_AI/03_Archive/定稿测试.md");
const versionNames = (data, id) => {
  const dir = path.join(data, "Content_OS/_system/inkdesk/versions", id);
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .map((f) =>
      split(fs.readFileSync(path.join(dir, f), "utf8")).yaml.get("版本名称"),
    );
};
/** 给唯一的草稿指定分组并落盘 */
const setGroup = (core, group) => {
  core.store.documents[0].group = group;
  core.vault.saveDoc(core.store.documents[0]);
  core.reload();
};

test("finalize 确认态带标题、默认日期与同步分组", (t) => {
  const { core, id } = setup(t);
  const step = core.finalize(id);
  assert.equal(step.title, "定稿测试");
  assert.equal(step.defaultDate, localDate());
  assert.equal(step.syncGroup, null);
});

test("finalize 默认把今天写进 YAML 发布时间，只留「定稿」快照", (t) => {
  const { core, id, data } = setup(t);
  const step = core.finalize(id);
  const done = core.finalize({
    id,
    confirmed: true,
    contentSnapshot: step.contentSnapshot,
  });
  const today = localDate();
  assert.match(
    fs.readFileSync(archivePath(data), "utf8"),
    new RegExp("发布时间: " + today),
  );
  assert.equal(done.metrics[0]["日期"], today);
  assert.equal(done.sync, null);
  assert.deepEqual(versionNames(data, id), ["定稿"]);
});

test("finalize 计划日期已过时默认今天：发布日期填点「发布」的那一天", (t) => {
  const { core, id, data } = setup(t);
  core.store.documents[0].publishAt = addDays(localDate(), -3);
  core.vault.saveDoc(core.store.documents[0]);
  core.reload();
  const step = core.finalize(id);
  assert.equal(step.defaultDate, localDate());
  core.finalize({ id, confirmed: true, contentSnapshot: step.contentSnapshot });
  assert.match(
    fs.readFileSync(archivePath(data), "utf8"),
    new RegExp("发布时间: " + localDate()),
  );
});

test("finalize 计划日期在未来时默认今天", (t) => {
  const { core, id } = setup(t);
  core.store.documents[0].publishAt = addDays(localDate(), 5);
  core.vault.saveDoc(core.store.documents[0]);
  core.reload();
  assert.equal(core.finalize(id).defaultDate, localDate());
});

test("finalize 指定发布日期；非法日期报错且不归档", (t) => {
  const { core, id, data } = setup(t);
  const step = core.finalize(id);
  assert.throws(
    () =>
      core.finalize({
        id,
        confirmed: true,
        contentSnapshot: step.contentSnapshot,
        publishAt: "2026-13-01",
      }),
    /日期格式/,
  );
  assert.equal(fs.existsSync(archivePath(data)), false);
  const done = core.finalize({
    id,
    confirmed: true,
    contentSnapshot: step.contentSnapshot,
    publishAt: "2026-01-02",
  });
  assert.equal(done.metrics[0]["日期"], "2026-01-02");
});

test("finalize 分组配了同步文件夹：归档后复制过去", (t) => {
  const { core, id, data } = setup(t);
  const dest = path.join(data, "sync-out");
  fs.mkdirSync(dest);
  core.setGroupBackupPath("同步组", dest);
  setGroup(core, "同步组");
  const step = core.finalize(id);
  assert.equal(step.syncGroup, "同步组");
  const done = core.finalize({
    id,
    confirmed: true,
    contentSnapshot: step.contentSnapshot,
  });
  assert.equal(done.sync.ok, true);
  assert.equal(done.sync.group, "同步组");
  assert.equal(fs.existsSync(path.join(dest, "定稿测试.md")), true);
});

test("finalize 分组没配同步文件夹：不同步也不报错", (t) => {
  const { core, id, data } = setup(t);
  core.setGroupBackupPath("没目录", "");
  setGroup(core, "没目录");
  const step = core.finalize(id);
  assert.equal(step.syncGroup, null);
  const done = core.finalize({
    id,
    confirmed: true,
    contentSnapshot: step.contentSnapshot,
  });
  assert.equal(done.sync, null);
  assert.equal(fs.existsSync(archivePath(data)), true);
});

test("finalize 同步出错不影响归档，原因带回", (t) => {
  const { core, id, data } = setup(t);
  const dest = path.join(data, "sync-gone");
  fs.mkdirSync(dest);
  core.setGroupBackupPath("同步组", dest);
  setGroup(core, "同步组");
  fs.rmSync(dest, { recursive: true, force: true });
  const step = core.finalize(id);
  const done = core.finalize({
    id,
    confirmed: true,
    contentSnapshot: step.contentSnapshot,
  });
  assert.equal(done.archives.length, 1);
  assert.equal(done.sync.ok, false);
  assert.equal(done.sync.group, "同步组");
  assert.equal(done.sync.path, "Demo_AI/03_Archive/定稿测试.md");
  assert.match(done.sync.error, /备份目录不存在/);
});
