// MCP 写入排期文章：主进程新建一篇带发布时间的草稿（core/materials.cjs）
const test = require("node:test"),
  assert = require("node:assert/strict"),
  fs = require("node:fs"),
  os = require("node:os"),
  path = require("node:path");
const { Vault } = require("../vault.cjs");
const Materials = require("../core/materials.cjs");
const { addDays, localDate } = require("../calendar.cjs");

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ink-mcp-write-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const vault = new Vault(root);
  vault.createAccount("Demo_AI");
  vault.createAccount("Demo_B", { mode: "x" });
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
const write = (core, extra = {}) =>
  Materials.createScheduledDraft(core, {
    account: "Demo_AI",
    title: "猫的十种睡姿",
    content: "猫一天要睡十二个小时。",
    publish_date: addDays(localDate(), 7),
    createdBy: "ZCode",
    ...extra,
  });

test("写入：文件落在 02_Drafts，文件头有发布时间，带来源，重新读取后还在", (t) => {
  const core = fixture(t);
  const date = addDays(localDate(), 7);
  const { created, doc } = write(core);
  assert.equal(created, true);
  const file = "Demo_AI/02_Drafts/猫的十种睡姿.md";
  assert.ok(fs.existsSync(core.vault.p(file)), "草稿文件已写入");
  assert.match(
    fs.readFileSync(core.vault.p(file), "utf8"),
    new RegExp("发布时间: ['\"]?" + date + "['\"]?\\s*\\n"),
  );
  assert.equal(doc.account, "Demo_AI");
  // 写完就在主进程手里的列表里：查重和页面来取都靠它
  assert.ok(core.store.documents.some((d) => d.id === doc.id));
  core.reload();
  const loaded = core.store.documents.find((d) => d.id === doc.id);
  assert.ok(loaded, "重新读取后还在");
  assert.equal(loaded.publishAt, date);
  assert.equal(loaded.createdBy, "ZCode");
  assert.equal(loaded.body, "猫一天要睡十二个小时。");
});

test("查重：同账号同一天同名不重复建，返回已有的那一篇", (t) => {
  const core = fixture(t);
  const first = write(core);
  const again = write(core);
  assert.equal(again.created, false);
  assert.equal(again.doc.id, first.doc.id);
  assert.equal(fs.readdirSync(core.vault.p("Demo_AI/02_Drafts")).length, 1);
  // 换一个账号不受影响
  assert.equal(write(core, { account: "Demo_B" }).created, true);
});

test("账号不存在时报错，并列出可用的账号", (t) => {
  const core = fixture(t);
  assert.throws(
    () => write(core, { account: "Nope" }),
    /没有叫「Nope」的账号。可用账号：.*Demo_AI.*Demo_B/,
  );
});

test("日期：格式不对、早于今天、太远都被拒；今天和两年后当天可以", (t) => {
  const core = fixture(t);
  const today = localDate();
  assert.throws(() => write(core, { publish_date: "2026-12-1" }), /真实日期/);
  assert.throws(() => write(core, { publish_date: "2026-02-30" }), /真实日期/);
  assert.throws(
    () => write(core, { publish_date: addDays(today, -1) }),
    new RegExp("不能早于今天（" + today + "）"),
  );
  assert.throws(
    () => write(core, { publish_date: addDays(today, 732) }),
    /排期日期最远到/,
  );
  assert.equal(
    write(core, { title: "今天的", publish_date: today }).created,
    true,
  );
  assert.equal(
    write(core, { title: "两年后", publish_date: addDays(today, 731) }).created,
    true,
  );
});

test("标题和正文：空、超长、换行、带图片都被拒", (t) => {
  const core = fixture(t);
  assert.throws(() => write(core, { title: "  " }), /标题不能为空/);
  assert.throws(
    () => write(core, { title: "长".repeat(101) }),
    /标题超过 100 个字符/,
  );
  assert.throws(() => write(core, { title: "两\n行" }), /标题里不能换行/);
  assert.throws(() => write(core, { title: "带/斜杠" }), /标题里不能包含/);
  assert.throws(() => write(core, { content: " \n " }), /正文不能为空/);
  assert.throws(
    () => write(core, { content: "字".repeat(100001) }),
    /正文超过 10 万个字符/,
  );
  assert.throws(
    () => write(core, { content: "![图](https://example.test/a.png)" }),
    /正文里不能带图片/,
  );
  assert.equal(
    fs.existsSync(core.vault.p("Demo_AI/02_Drafts/猫的十种睡姿.md")),
    false,
  );
});
