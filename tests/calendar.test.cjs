const test = require("node:test"),
  assert = require("node:assert/strict");
const {
  localDate,
  addDays,
  exactDate,
  monthDay,
  weekdayIndex,
  monthEvents,
  overviewModel,
  publishDefaults,
} = require("../calendar.cjs");

const TODAY = "2026-12-05"; // 周六；2026-12-01 是周二

/** A：已发布 2 篇、计划 2 篇（1 逾期）、未排期 1 篇；B：已发布 1 篇（上月）、计划 1 篇 */
function fixture() {
  return {
    accounts: [
      { id: "A", label: "甲", avatar: "", mode: "xhs" },
      { id: "B", label: "乙", avatar: "", mode: "x" },
    ],
    metrics: [
      { 标题: "A 已发布 12/03", 账号: "A", 日期: "2026-12-03", path: "A/03_Archive/a1.md" },
      { 标题: "A 未填日期", 账号: "A", 日期: null, path: "A/03_Archive/a2.md" },
      { 标题: "B 已发布 11/20", 账号: "B", 日期: "2026-11-20", path: "B/03_Archive/b1.md" },
      { 标题: "B 未来日期归档", 账号: "B", 日期: "2026-12-20", path: "B/03_Archive/b2.md" },
      { 标题: "A 已发布 12/05", 账号: "A", 日期: "2026-12-05", path: "A/03_Archive/a3.md" },
    ],
    documents: [
      { id: "d1", title: "A 计划 12/08", account: "A", publishAt: "2026-12-08", status: "draft" },
      { id: "d2", title: "A 逾期", account: "A", publishAt: "2026-12-01", status: "draft" },
      { id: "d3", title: "A 未排期", account: "A", publishAt: null, status: "draft" },
      { id: "d4", title: "A 下月计划", account: "A", publishAt: "2027-01-02", status: "draft" },
      { id: "d5", title: "B 计划 12/05", account: "B", publishAt: "2026-12-05", status: "draft" },
      { id: "d6", title: "B 未排期", account: "B", publishAt: null, status: "draft" },
    ],
  };
}
const dec = (st, scope) =>
  monthEvents(st, { scope, year: 2026, month: 12, today: TODAY });

test("localDate / addDays 按本地时区跨月跨年", () => {
  assert.equal(localDate(new Date(2026, 0, 5)), "2026-01-05");
  assert.equal(addDays("2026-12-31", 1), "2027-01-01");
  assert.equal(addDays("2026-12-05", 13), "2026-12-18");
});

test("exactDate 只接受严格的 YYYY-MM-DD 真实日期", () => {
  assert.equal(exactDate("2026-12-05"), "2026-12-05");
  assert.equal(exactDate("2026-02-30"), null);
  assert.equal(exactDate("2026-12-05T10:00"), null);
  assert.equal(exactDate(""), null);
  assert.equal(exactDate(20261205), null);
  assert.equal(exactDate(null), null);
});

test("monthDay / weekdayIndex 周一起始", () => {
  assert.equal(monthDay("2026-12-08"), "12月8日");
  assert.equal(weekdayIndex("2026-12-07"), 0);
  assert.equal(weekdayIndex("2026-12-01"), 1);
  assert.equal(weekdayIndex("2026-12-06"), 6);
});

test("monthEvents 当前账号：周一起始、三种条目、逾期、未填发布时间", () => {
  const m = dec(fixture(), "A");
  assert.equal(m.offset, 1);
  assert.equal(m.days.length, 31);
  assert.equal(m.days[0].date, "2026-12-01");
  assert.equal(m.published, 2);
  assert.equal(m.planned, 2);
  assert.equal(m.undated, 1);
  assert.deepEqual(m.unscheduled, [{ id: "d3", title: "A 未排期", account: "A" }]);
  const day = (d) => m.days.find((x) => x.date === "2026-12-" + d).items;
  assert.deepEqual(day("01"), [
    { kind: "planned", id: "d2", title: "A 逾期", account: "A", date: "2026-12-01", overdue: true },
  ]);
  assert.deepEqual(day("08"), [
    { kind: "planned", id: "d1", title: "A 计划 12/08", account: "A", date: "2026-12-08", overdue: false },
  ]);
  assert.equal(m.days.find((x) => x.date === TODAY).today, true);
  assert.equal(day("20").length, 0, "未来日期的归档不进日历");
  assert.equal(day("03")[0].kind, "published");
});

test("monthEvents 全部账号：同一天计划在前、已发布在后", () => {
  const m = dec(fixture(), "all");
  assert.equal(m.published, 2);
  assert.equal(m.planned, 3);
  assert.equal(m.undated, 1);
  assert.deepEqual(m.unscheduled.map((d) => d.id), ["d3", "d6"]);
  const today = m.days.find((x) => x.date === TODAY).items;
  assert.deepEqual(
    today.map((x) => x.kind + ":" + (x.id || x.path)),
    ["planned:d5", "published:A/03_Archive/a3.md"],
  );
});

test("monthEvents 范围只收该账号", () => {
  const m = dec(fixture(), "B");
  assert.equal(m.published, 0);
  assert.equal(m.planned, 1);
  assert.equal(m.undated, 0);
  assert.deepEqual(m.unscheduled.map((d) => d.id), ["d6"]);
});

test("overviewModel 按账号统计，逾期排最前", () => {
  const o = overviewModel(fixture(), { today: TODAY });
  assert.deepEqual(
    o.accounts.map((a) => [
      a.id,
      a.drafts,
      a.monthPublished,
      a.upcoming,
      a.unscheduled,
      a.lastPublished,
    ]),
    [
      ["A", 4, 2, 1, 1, "今天"],
      ["B", 2, 0, 1, 1, "15 天前"],
    ],
  );
  assert.deepEqual(
    o.upcoming.map((x) => x.id + (x.overdue ? "(逾期)" : "")),
    ["d2(逾期)", "d5", "d1"],
  );
  assert.deepEqual(
    o.recent.map((x) => x.path),
    ["A/03_Archive/a3.md", "A/03_Archive/a1.md", "B/03_Archive/b1.md"],
  );
});

test("overviewModel 时间窗：7 天含第 7 天，14 天含第 14 天", () => {
  const docs = ["2026-12-11", "2026-12-12", "2026-12-18", "2026-12-19"].map(
    (date, i) => ({
      id: "d" + i,
      title: "t" + i,
      account: "A",
      publishAt: date,
      status: "draft",
    }),
  );
  const o = overviewModel(
    { accounts: [{ id: "A" }], metrics: [], documents: docs },
    { today: TODAY },
  );
  assert.equal(o.accounts[0].upcoming, 1);
  assert.deepEqual(o.upcoming.map((x) => x.id), ["d0", "d1", "d2"]);
});

test("overviewModel 最近发布最多 9 篇且不晚于今天", () => {
  const metrics = Array.from({ length: 12 }, (_, i) => ({
    标题: "t" + i,
    账号: "A",
    日期: "2026-11-" + String(i + 20).padStart(2, "0"),
    path: "A/03_Archive/t" + i + ".md",
  }));
  metrics.push({
    标题: "未来",
    账号: "A",
    日期: "2026-12-06",
    path: "A/03_Archive/f.md",
  });
  const o = overviewModel(
    { accounts: [], metrics, documents: [] },
    { today: TODAY },
  );
  assert.equal(o.recent.length, 9);
  // t11 的日期是 2026-11-31（11 月没有 31 日），应当被过滤
  assert.equal(o.recent[0].path, "A/03_Archive/t10.md");
  assert.ok(!o.recent.some((x) => x.path.endsWith("t11.md")));
  assert.ok(o.recent.every((x) => x.date <= TODAY));
});

test("publishDefaults 三种默认日期与同步分组", () => {
  const groups = { 有目录: { backupPath: "/tmp/sync" }, 无目录: { backupPath: "" } };
  assert.deepEqual(publishDefaults({ publishAt: null, group: null }, groups, TODAY), {
    defaultDate: TODAY,
    syncGroup: null,
  });
  assert.equal(
    publishDefaults({ publishAt: "2026-11-01", group: null }, groups, TODAY).defaultDate,
    "2026-11-01",
  );
  assert.equal(
    publishDefaults({ publishAt: TODAY, group: null }, groups, TODAY).defaultDate,
    TODAY,
  );
  assert.equal(
    publishDefaults({ publishAt: "2026-12-20", group: null }, groups, TODAY).defaultDate,
    TODAY,
  );
  assert.equal(
    publishDefaults({ publishAt: null, group: "有目录" }, groups, TODAY).syncGroup,
    "有目录",
  );
  assert.equal(
    publishDefaults({ publishAt: null, group: "无目录" }, groups, TODAY).syncGroup,
    null,
  );
  assert.equal(
    publishDefaults({ publishAt: null, group: "不存在的组" }, groups, TODAY).syncGroup,
    null,
  );
});

const fs = require("node:fs"),
  os = require("node:os"),
  path = require("node:path");
const { DeskCore } = require("../desk-core.cjs");
const { split } = require("../vault.cjs");

const SCHEDULE_ID = "article-schedule-1";
function coreSetup(t) {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), "ink-calendar-"));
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
  core.vault.saveDoc({
    id: SCHEDULE_ID,
    title: "排期测试",
    account: "AI",
    body: "正文",
    updated: new Date().toISOString(),
    titles: [],
    snapshots: [],
    conversations: [],
    materials: [],
  });
  core.reload();
  const file = (name = "排期测试") =>
    path.join(vaultRoot, "Demo_AI/02_Drafts", name + ".md");
  return {
    core,
    data,
    file,
    read: (name) => fs.readFileSync(file(name), "utf8"),
    meta: () =>
      JSON.parse(
        fs.readFileSync(
          path.join(vaultRoot, "_system/inkdesk/articles", SCHEDULE_ID + ".json"),
          "utf8",
        ),
      ),
    versions: () => {
      const dir = path.join(vaultRoot, "_system/inkdesk/versions", SCHEDULE_ID);
      return fs.existsSync(dir) ? fs.readdirSync(dir) : [];
    },
  };
}

test("scheduleDraft 写入 YAML 发布时间，不留版本快照", (t) => {
  const s = coreSetup(t);
  const result = s.core.scheduleDraft({ id: SCHEDULE_ID, date: "2026-12-20" });
  assert.equal(
    result.documents.find((d) => d.id === SCHEDULE_ID).publishAt,
    "2026-12-20",
  );
  assert.match(s.read(), /发布时间: 2026-12-20/);
  assert.equal(s.meta().publishAt, "2026-12-20");
  assert.deepEqual(s.versions(), []);
});

test("scheduleDraft 取消排期清掉发布时间", (t) => {
  const s = coreSetup(t);
  s.core.scheduleDraft({ id: SCHEDULE_ID, date: "2026-12-20" });
  const result = s.core.scheduleDraft({ id: SCHEDULE_ID, date: null });
  assert.equal(result.documents.find((d) => d.id === SCHEDULE_ID).publishAt, null);
  assert.doesNotMatch(s.read(), /发布时间: 20\d\d-/, "YAML 里的日期要清掉");
  assert.equal("publishAt" in s.meta(), false, "元数据里的旧日期要清掉，否则会回退");
  assert.deepEqual(s.versions(), []);
});

test("scheduleDraft 拒绝非法日期与缺失参数，且不落盘", (t) => {
  const s = coreSetup(t);
  const before = s.read();
  for (const date of ["2026-02-30", "tomorrow", 20261220, "2026-12-20T00:00"])
    assert.throws(
      () => s.core.scheduleDraft({ id: SCHEDULE_ID, date }),
      /日期格式/,
      String(date),
    );
  assert.throws(() => s.core.scheduleDraft({ id: SCHEDULE_ID }), /缺少日期/);
  assert.throws(() => s.core.scheduleDraft({ id: "nope", date: null }), /草稿不存在/);
  assert.equal(s.read(), before, "非法输入不应改动文件");
});

test("scheduleDraft 之后继续保存不会把日期写回旧值", (t) => {
  const s = coreSetup(t);
  s.core.scheduleDraft({ id: SCHEDULE_ID, date: "2026-12-20" });
  const doc = s.core.store.documents.find((d) => d.id === SCHEDULE_ID);
  doc.title = "改名后";
  s.core.vault.saveDoc(doc);
  assert.match(s.read("改名后"), /发布时间: 2026-12-20/);
  assert.deepEqual(s.versions(), []);
});

test("scheduleDraft 只对草稿生效", (t) => {
  const s = coreSetup(t);
  const step = s.core.finalize(SCHEDULE_ID);
  s.core.finalize({
    id: SCHEDULE_ID,
    confirmed: true,
    contentSnapshot: step.contentSnapshot,
  });
  assert.throws(
    () => s.core.scheduleDraft({ id: SCHEDULE_ID, date: "2026-12-20" }),
    /草稿不存在/,
  );
});
