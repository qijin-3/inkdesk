// 分组存在内容仓库里（_system/inkdesk/groups.json），并从旧的 workspace.json 自动迁移
const test = require("node:test"),
  assert = require("node:assert/strict"),
  fs = require("node:fs"),
  os = require("node:os"),
  path = require("node:path");
const { DeskCore } = require("../desk-core.cjs");

/** 建一个数据目录；legacyGroups 非空时先写一份带分组的旧 workspace.json */
function dataDir(t, legacyGroups) {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), "ink-groups-"));
  t.after(() => fs.rmSync(data, { recursive: true, force: true }));
  if (legacyGroups)
    fs.writeFileSync(
      path.join(data, "workspace.json"),
      JSON.stringify({ version: 2, provider: "codex", groups: legacyGroups }),
    );
  return data;
}
function open(t, data, vaultRoot) {
  process.env.INKDESK_DATA = data;
  process.env.INKDESK_VAULT = vaultRoot;
  t.after(() => {
    delete process.env.INKDESK_DATA;
    delete process.env.INKDESK_VAULT;
  });
  const core = new DeskCore();
  core.init({
    dataDir: data,
    projectDir: data,
    readerPath: path.join(__dirname, "..", "assets", "reference-reader"),
  });
  return core;
}
const readJSON = (p) => JSON.parse(fs.readFileSync(p, "utf8"));
const backups = (data) =>
  fs.readdirSync(data).filter((f) => /^workspace\.\d+\.json$/.test(f));
const groupsFile = (core) => core.vault.p(core.vault.meta + "/groups.json");
const vaultOf = (data) => path.join(data, "Content_OS");
const mkdirVault = (root) =>
  fs.mkdirSync(path.join(root, "Demo_AI", "02_Drafts"), { recursive: true });

test("旧 workspace.json 里的分组迁进仓库，并留下备份", (t) => {
  const data = dataDir(t, { 增长: { backupPath: "/g" } });
  const vaultRoot = vaultOf(data);
  mkdirVault(vaultRoot);
  const core = open(t, data, vaultRoot);
  assert.deepEqual(readJSON(groupsFile(core)), { 增长: { backupPath: "/g" } });
  assert.equal("groups" in readJSON(path.join(data, "workspace.json")), false);
  assert.deepEqual(core.publicState().groups, { 增长: { backupPath: "/g" } });
  assert.equal(backups(data).length, 1, "迁移前备份一份 workspace.json");
  assert.deepEqual(
    readJSON(path.join(data, backups(data)[0])).groups,
    { 增长: { backupPath: "/g" } },
  );
});

test("仓库里已有分组文件时以仓库为准，不再迁移、不留备份", (t) => {
  const data = dataDir(t, { 旧: { backupPath: "" } });
  const vaultRoot = vaultOf(data);
  mkdirVault(vaultRoot);
  const file = path.join(vaultRoot, "_system", "inkdesk", "groups.json");
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ 新: { backupPath: "/n" } }));
  const core = open(t, data, vaultRoot);
  assert.deepEqual(core.publicState().groups, { 新: { backupPath: "/n" } });
  assert.equal(backups(data).length, 0);
});

test("新增、设置同步路径、删除分组都写进仓库，workspace.json 不再带分组", (t) => {
  const data = dataDir(t, null);
  const vaultRoot = vaultOf(data);
  mkdirVault(vaultRoot);
  const core = open(t, data, vaultRoot);
  const file = groupsFile(core);
  assert.deepEqual(core.publicState().groups, {});
  assert.equal(fs.existsSync(file), false, "没有分组时不写文件");
  core.upsertGroup({ name: "增长" });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ink-groups-dir-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  core.setGroupBackupPath("增长", dir);
  assert.deepEqual(readJSON(file), { 增长: { backupPath: fs.realpathSync(dir) } });
  assert.equal("groups" in readJSON(path.join(data, "workspace.json")), false);
  core.deleteGroup("增长");
  assert.deepEqual(readJSON(file), {});
});

test("换一个数据目录打开同一个仓库，分组还在", (t) => {
  const data = dataDir(t, { 增长: { backupPath: "" } });
  const vaultRoot = vaultOf(data);
  mkdirVault(vaultRoot);
  open(t, data, vaultRoot);
  const other = dataDir(t, null);
  const core = open(t, other, vaultRoot);
  assert.deepEqual(core.publicState().groups, { 增长: { backupPath: "" } });
  assert.equal(backups(other).length, 0, "新数据目录没有旧分组可迁");
});

test("切换仓库：分组跟着仓库走，不把上一个仓库的分组带过去", (t) => {
  const data = dataDir(t, { 增长: { backupPath: "" } });
  const vaultRoot = vaultOf(data);
  mkdirVault(vaultRoot);
  const otherRoot = path.join(data, "Content_OS_B");
  mkdirVault(otherRoot);
  const core = open(t, data, vaultRoot);
  assert.deepEqual(core.publicState().groups, { 增长: { backupPath: "" } });
  core.bindVault(otherRoot);
  assert.deepEqual(core.publicState().groups, {}, "另一个仓库没有分组文件就是没有分组");
  assert.equal(fs.existsSync(path.join(otherRoot, "_system", "inkdesk", "groups.json")), false);
  assert.equal(backups(data).length, 1, "不会再备份一次");
  core.bindVault(vaultRoot);
  assert.deepEqual(core.publicState().groups, { 增长: { backupPath: "" } }, "切回来分组还在");
});

test("分组文件损坏时当作没有分组，原文件留底，不影响打开仓库", (t) => {
  const data = dataDir(t, null);
  const vaultRoot = vaultOf(data);
  mkdirVault(vaultRoot);
  const file = path.join(vaultRoot, "_system", "inkdesk", "groups.json");
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, "{ 不是 JSON");
  const core = open(t, data, vaultRoot);
  assert.deepEqual(core.publicState().groups, {});
  const kept = fs
    .readdirSync(path.dirname(file))
    .filter((f) => /^groups\.corrupt\.\d+\.json$/.test(f));
  assert.equal(kept.length, 1, "损坏的文件留了底");
  assert.equal(fs.readFileSync(path.join(path.dirname(file), kept[0]), "utf8"), "{ 不是 JSON");
  core.upsertGroup({ name: "新" });
  assert.deepEqual(readJSON(file), { 新: { backupPath: "" } });
});
