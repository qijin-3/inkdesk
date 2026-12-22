const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const esbuild = require("esbuild");

async function load(rel, out) {
  await esbuild.build({
    entryPoints: [path.join(__dirname, "..", rel)],
    outfile: "/tmp/" + out,
    format: "cjs",
    platform: "node",
    bundle: true,
  });
  return require("/tmp/" + out);
}

test("heatmapHtml 保留热力图结构、年份下拉与悬停提示", async () => {
  const { heatmapHtml } = await load("ui/heatmap.js", "ui-views-heatmap.test.cjs");
  const html = heatmapHtml(
    [{ 标题: "测试文章", 日期: "2026-01-02", path: "a.md" }],
    { year: 2026, today: "2026-01-03" },
  );
  assert.match(html, /<h3>发布热力图<\/h3>/);
  assert.match(html, /id="heatmap-year"[\s\S]*<option selected>2026<\/option>/);
  assert.match(html, /data-heat-date="2026-01-02"[^>]*title="2026-01-02 · 1 篇\n测试文章"/);
  assert.match(html, /aria-label="2026-01-02 · 1 篇，测试文章"/);
  assert.match(html, /is-today" aria-current="date" data-heat-date="2026-01-03"/);
});

test("backupDialogHtml 单分组时带「设为默认」复选框", async () => {
  const { backupDialogHtml } = await load("ui/backup-sync.js", "ui-views-backup.test.cjs");
  const { resolveBackupPlan } = await load("services/backup-plan.js", "ui-views-plan.test.cjs");
  const st = {
    archives: [{ path: "a/03_Archive/x.md", group: "G" }],
    groups: { G: { backupPath: "/tmp/g" } },
  };
  const html = backupDialogHtml(
    resolveBackupPlan(st, { paths: "a/03_Archive/x.md", account: "a" }),
    "",
  );
  assert.match(html, /<h2>本地同步<\/h2>/);
  assert.match(html, /将「x」备份为 Markdown/);
  assert.match(html, /class="backup-remember"/);
  assert.match(html, /id="backup-default"[\s\S]*同步到默认/);
});

test("backupDialogHtml 多分组时不显示复选框", async () => {
  const { backupDialogHtml } = await load("ui/backup-sync.js", "ui-views-backup.test.cjs");
  const { resolveBackupPlan } = await load("services/backup-plan.js", "ui-views-plan.test.cjs");
  const st = {
    archives: [
      { path: "a/03_Archive/x.md", group: "G" },
      { path: "a/03_Archive/y.md", group: "H" },
    ],
    groups: { G: { backupPath: "/tmp/g" }, H: { backupPath: "" } },
  };
  const html = backupDialogHtml(
    resolveBackupPlan(st, {
      paths: ["a/03_Archive/x.md", "a/03_Archive/y.md"],
      account: "a",
    }),
    "",
  );
  assert.doesNotMatch(html, /backup-remember/);
  assert.match(html, /id="backup-pick"[\s\S]*选择并同步/);
});

const { monthEvents } = require("../calendar.cjs");
const CAL_STATE = {
  accounts: [
    { id: "A", label: "甲", avatar: "", mode: "xhs" },
    { id: "B", label: "乙", avatar: "", mode: "x" },
  ],
  metrics: [
    { 标题: "A 已发布 12/03", 账号: "A", 日期: "2026-12-03", path: "A/03_Archive/a1.md" },
    { 标题: "A 未填日期", 账号: "A", 日期: null, path: "A/03_Archive/a2.md" },
    { 标题: "A 已发布 12/05", 账号: "A", 日期: "2026-12-05", path: "A/03_Archive/a3.md" },
  ],
  documents: [
    { id: "d1", title: "A 计划 12/08", account: "A", publishAt: "2026-12-08", status: "draft" },
    { id: "d2", title: "A 逾期", account: "A", publishAt: "2026-12-01", status: "draft" },
    { id: "d3", title: "A 未排期", account: "A", publishAt: null, status: "draft" },
    { id: "d5", title: "B 计划 12/05", account: "B", publishAt: "2026-12-05", status: "draft" },
    { id: "d6", title: "B 未排期", account: "B", publishAt: null, status: "draft" },
  ],
};
const CAL_VIEW = {
  all: false,
  selected: null,
  busy: null,
  accounts: CAL_STATE.accounts,
};
const calHtml = async (view, st = CAL_STATE) => {
  const { calendarHtml } = await load("ui/calendar-view.js", "ui-views-calendar.test.cjs");
  return calendarHtml(
    monthEvents(st, { scope: "all", year: 2026, month: 12, today: "2026-12-05" }),
    { ...CAL_VIEW, ...view },
  );
};

test("calendarHtml：周一起始补满整周、图例计数、今天", async () => {
  const html = await calHtml({});
  assert.equal((html.match(/class="cal-cell is-blank/g) || []).length, 4, "1 个前置 + 3 个后置，补满 5 行");
  assert.match(html, /已发布 2<\/span>/);
  assert.match(html, /计划 3<\/span>/);
  assert.match(html, /未填发布时间 1/);
  assert.match(html, /2026年12月/);
  // 范围跟着侧栏走，日历页自己不再有「账号 / 全部账号」切换
  assert.doesNotMatch(html, /data-cal-scope/);
  assert.match(html, /<header><div class="header-lead"><h1 class="dashboard-tagline">日历<\/h1><\/div><\/header>/);
  assert.match(
    html,
    /data-cal-day="2026-12-05" aria-pressed="false" aria-label="12月5日 周六，今天，2 篇" aria-current="date"/,
  );
  assert.doesNotMatch(html, /cal-day-card/);
  assert.equal((html.match(/cal-chip is-unscheduled/g) || []).length, 2);
  assert.match(html, /cal-chip is-planned is-late" data-cal-draft="d2"/, "逾期计划项");
});

test("calendarHtml：收起时页面带收起的类名、按钮变成带图标的「展开」；月份条还在", async () => {
  const html = await calHtml({ collapsed: true });
  assert.match(html, /<section class="dashboard cal-page is-collapsed">/);
  // 展开收起是图标加文字：收起时箭头朝下（点开），展开时朝上（收起）
  assert.match(
    html,
    /<button type="button" class="ghost cal-toggle" data-cal-toggle aria-expanded="false"><svg[^>]*><path d="m6 9 6 6 6-6"\/><\/svg>展开</,
  );
  assert.match(html, /2026年12月/);
  const open = await calHtml({});
  assert.doesNotMatch(open, /is-collapsed/);
  assert.match(
    open,
    /data-cal-toggle aria-expanded="true"><svg[^>]*><path d="m18 15-6-6-6 6"\/><\/svg>收起</,
  );
});

test("calendarHtml：一天超过两条时折叠成「还有 N 篇」", async () => {
  const st = {
    ...CAL_STATE,
    metrics: ["a", "b", "c"].map((k) => ({
      标题: k,
      账号: "A",
      日期: "2026-12-03",
      path: `A/03_Archive/${k}.md`,
    })),
  };
  const html = await calHtml({}, st);
  const from = html.indexOf('data-cal-date="2026-12-03"');
  const box = html.slice(from, html.indexOf('data-cal-date="2026-12-04"', from));
  assert.equal((box.match(/cal-chip is-published/g) || []).length, 2);
  assert.match(box, /data-cal-more="2026-12-03">还有 1 篇</);
});

/** 12月5日这一天：B 的一篇计划、A 的一篇已发布 */
const CAL_DAY = () =>
  monthEvents(CAL_STATE, {
    scope: "all",
    year: 2026,
    month: 12,
    today: "2026-12-05",
  }).days.find((d) => d.date === "2026-12-05");

test("calendarHtml：选中某天只高亮这一格，当天内容另由 dayPopHtml 放进浮层", async () => {
  const html = await calHtml({ all: true, selected: "2026-12-05" });
  assert.match(html, /data-cal-day="2026-12-05" aria-pressed="true"/);
  assert.match(
    html,
    /cal-cell is-weekend is-today is-selected" data-cal-date="2026-12-05"/,
  );
  assert.doesNotMatch(html, /cal-day-card|cal-day-pop|data-cal-pick/);
  assert.match(html, /cal-chip is-published"[^>]*><span class="cal-avatar">/, "全部账号下条目带头像");
  assert.equal((html.match(/cal-tray-group/g) || []).length, 2, "全部账号下未排期按账号分组");
});

test("dayPopHtml：这一天的条目、操作和「选一篇草稿排到这天」", async () => {
  const { dayPopHtml } = await load("ui/calendar-view.js", "ui-views-calendar.test.cjs");
  const html = dayPopHtml(await CAL_DAY(), { ...CAL_VIEW, all: true }, true);
  assert.match(
    html,
    /<div class="cal-day-title"><strong>12月5日<\/strong><span>周六<\/span><span class="cal-count">1 篇计划 · 1 篇已发布<\/span><\/div>/,
  );
  // 计划中的在前、带操作；已发布的另起一组
  const plan = html.indexOf('data-cal-draft="d5"');
  const group = html.indexOf('cal-day-group-title">已发布<');
  const done = html.indexOf("data-cal-published=");
  assert.ok(plan > 0 && plan < group && group < done, "先是计划，再是已发布");
  for (const t of ["改期", "取消排期", "发布"])
    assert.ok(html.includes(`>${t}</button>`), t);
  assert.match(html, /data-cal-pick>选一篇草稿排到这天</);
  assert.doesNotMatch(html, /取消选择|data-cal-clear/);
  // 没有待排期的草稿就没有选稿入口
  assert.doesNotMatch(dayPopHtml(await CAL_DAY(), CAL_VIEW, false), /data-cal-pick/);
});

test("dayPopHtml：进行中的发布显示状态并禁用按钮", async () => {
  const { dayPopHtml } = await load("ui/calendar-view.js", "ui-views-calendar.test.cjs");
  const html = dayPopHtml(
    await CAL_DAY(),
    { ...CAL_VIEW, busy: { id: "d5", kind: "publish" } },
    true,
  );
  assert.match(html, /正在发布…/);
  assert.match(html, /data-cal-publish="d5" disabled/);
  assert.match(html, /data-cal-reschedule="d5" disabled/);
  assert.match(html, /cal-chip is-planned" data-cal-draft="d5" draggable="false" disabled/);
});

test("calendarHtml：没有待排期草稿时未排期区显示空态；没有账号时提示", async () => {
  const html = await calHtml(
    {},
    { ...CAL_STATE, documents: CAL_STATE.documents.filter((d) => d.publishAt) },
  );
  assert.match(html, /没有待排期的草稿/);
  const { calendarEmptyHtml } = await load("ui/calendar-view.js", "ui-views-calendar.test.cjs");
  assert.match(calendarEmptyHtml(), /请在设置中添加账号/);
});

// ---- 设置页骨架与模型选择菜单：从 renderer 原样外迁前的特征测试 ----

const SETTINGS_ST = {
  _appVersion: "0.3.3",
  vaultPath: "/tmp/Content_OS",
  warnings: ["仓库缺少目录"],
  groups: { 公众号: { backupPath: "/tmp/gzh" }, 小红书: {} },
  provider: "codex",
  agents: { codex: {} },
};
const SETTINGS_ACCOUNTS = [
  { id: "Demo_AI", label: "Demo_AI", mode: "local", drafts: 2, archives: 1, bytes: 2048 },
];

test("settingsHtml：标签导航 + 配置页（版本、仓库路径）", async () => {
  const { settingsHtml } = await load("ui/settings-view.js", "ui-views-settings.test.cjs");
  const html = settingsHtml("config", SETTINGS_ST, SETTINGS_ACCOUNTS);
  assert.match(html, /<nav class="settings-tabs" role="tablist">/);
  assert.equal((html.match(/role="tab" data-settings-tab=/g) || []).length, 6);
  assert.match(html, /data-settings-tab="mcp" aria-selected="false" class="">MCP</);
  assert.match(html, /data-settings-tab="config" aria-selected="true" class="active">配置</);
  assert.match(html, /data-settings-tab="skills" aria-selected="false" class="">技能</);
  assert.match(html, /当前版本<\/span><strong class="settings-version">0\.3\.3</);
  assert.doesNotMatch(html, /id="install-update"/);
  assert.match(html, /id="vault-path" value="\/tmp\/Content_OS"/);
  assert.match(html, /<p class="notice">仓库缺少目录<\/p>/);
  const updated = settingsHtml(
    "config",
    // 更新内容要经 Markdown 渲染（依赖浏览器的 DOMParser），这里只测没有内容时不出说明块
    { ...SETTINGS_ST, vaultLocked: true, _update: { available: true, latest: "0.3.4", notes: "  " } },
    SETTINGS_ACCOUNTS,
  );
  assert.match(updated, /settings-version-latest">0\.3\.4</);
  assert.doesNotMatch(updated, /settings-update-notes/);
  assert.match(updated, /class="primary" id="install-update">下载并安装</);
  assert.match(updated, /当前仓库由环境变量指定，无法在界面中更改。/);
  assert.match(updated, /id="pick-vault" disabled/);
});

test("settingsHtml：模型、账号、分组、技能四个标签的内容与空状态", async () => {
  const { settingsHtml } = await load("ui/settings-view.js", "ui-views-settings.test.cjs");
  const agents = settingsHtml("agents", SETTINGS_ST, SETTINGS_ACCOUNTS);
  assert.match(agents, /<section id="agent-usage" class="agent-usage"><\/section>/);
  assert.match(agents, /class="primary" id="add-agent-provider">/);
  assert.match(agents, /data-open-agent="codex"/);
  const accounts = settingsHtml("accounts", SETTINGS_ST, SETTINGS_ACCOUNTS);
  assert.match(accounts, /id="register-account"/);
  assert.match(accounts, /class="primary" id="create-account"/);
  assert.match(accounts, /data-open-account="Demo_AI"[\s\S]*2 草稿 · 1 已发布 · /);
  assert.match(
    settingsHtml("accounts", SETTINGS_ST, []),
    /尚未添加账号。可选择仓库内已有文件夹，或新建账号。/,
  );
  const groups = settingsHtml("groups", SETTINGS_ST, SETTINGS_ACCOUNTS);
  assert.match(groups, /id="sync-grouped-articles"/);
  assert.match(groups, /id="create-group"/);
  for (const attr of ["pick-group-backup", "rename-group", "delete-group"])
    for (const name of ["公众号", "小红书"]) assert.ok(groups.includes(`data-${attr}="${name}"`), attr + name);
  assert.match(groups, /value="\/tmp\/gzh" placeholder="未设置，同步时可选择并记住" readonly/);
  assert.match(groups, /data-clear-group-backup="公众号"/);
  assert.doesNotMatch(groups, /data-clear-group-backup="小红书"/, "没配路径的不显示清除");
  assert.match(
    settingsHtml("groups", { ...SETTINGS_ST, groups: {} }, SETTINGS_ACCOUNTS),
    /还没有分组。新建后即可在文章中选用，并为每个分组设置默认同步路径。/,
  );
  assert.match(settingsHtml("skills", SETTINGS_ST, SETTINGS_ACCOUNTS), /<div id="skills-settings-root"><\/div>/);
});

test("modelPickerHtml：按可选 Agent 分组，当前模型打勾", async () => {
  const { modelPickerHtml } = await load("ui/model-picker.js", "ui-views-model-picker.test.cjs");
  const html = modelPickerHtml({
    provider: "codex",
    model: "gpt-5",
    agents: { codex: {}, claude: {} },
    agentsEnabled: { claude: false },
    agentModels: { codex: ["gpt-5", "gpt-5-mini"] },
  });
  assert.match(html, /id="model-picker-trigger"[^>]*title="ChatGPT · gpt-5"/);
  assert.match(html, /aria-label="选择模型：gpt-5"/);
  assert.match(html, /data-provider="codex" data-model="" aria-checked="false">默认</);
  assert.match(html, /data-provider="codex" data-model="gpt-5" aria-checked="true">✓ gpt-5</);
  assert.match(html, /data-provider="codex" data-model="gpt-5-mini" aria-checked="false">gpt-5-mini</);
  assert.match(html, /class="model-picker-current">使用中</);
  assert.doesNotMatch(html, /data-agent="claude"/, "已关闭的 Agent 不出现在菜单");
  const empty = modelPickerHtml({ provider: "ghost-x", model: "" });
  assert.match(empty, /class="model-picker-empty">暂无可用的 Agent</);
  // 当前供应商就是它自己且没指定模型 → 触发器文案「默认」
  assert.match(empty, /aria-label="选择模型：默认"/);
});

test("overviewHtml：账号卡统计与页脚、接下来 14 天一张列表", async () => {
  const { overviewHtml } = await load("ui/overview.js", "ui-views-overview.test.cjs");
  const { overviewModel } = require("../calendar.cjs");
  const html = overviewHtml(overviewModel(CAL_STATE, { today: "2026-12-05" }), CAL_STATE.accounts);
  assert.equal((html.match(/class="ov-account"/g) || []).length, 2);
  // 并入仪表盘后页眉用的是仪表盘的口号和刷新按钮，不显示「更新数据」
  assert.match(html, /<h1 class="dashboard-tagline">让每一次表达，都有回响。<\/h1>/);
  assert.match(html, /id="refresh-dashboard"/);
  assert.doesNotMatch(html, /import-notes|>总览</);
  assert.match(html, /<small>草稿<\/small><strong>3<\/strong>/);
  assert.match(html, /<small>本月已发布<\/small><strong>2<\/strong>/);
  assert.match(html, /<small>7 天内计划<\/small><strong>1<\/strong>/);
  assert.match(html, /1 篇未排期 · 上次发布 今天/);
  assert.match(html, /还没有发布记录/);
  assert.match(html, /<em class="ov-mode">小红书<\/em>/);
  assert.match(html, /<em class="ov-mode">X<\/em>/);
  assert.match(html, /接下来 14 天<span class="cal-count">3 篇计划<\/span>/);
  assert.match(html, /data-cal-board>查看排期看板</);
  assert.match(html, /ov-row" data-cal-draft="d2"[^>]*>[\s\S]*?<em class="cal-late">逾期<\/em>/);
  // 总览不放已发布的笔记列表：要看已发布，去各账号的仪表盘或日历
  assert.doesNotMatch(html, /data-cal-published|最近发布/);
  assert.equal((html.match(/class="ov-list"/g) || []).length, 1);
  assert.match(html, /<span class="ov-date">12\/05<\/span>/);
});

test("overviewHtml：没有计划、没有账号时的空态", async () => {
  const { overviewHtml } = await load("ui/overview.js", "ui-views-overview.test.cjs");
  const { overviewModel } = require("../calendar.cjs");
  const empty = overviewModel(
    { accounts: [{ id: "A", label: "甲" }], metrics: [], documents: [] },
    { today: "2026-12-05" },
  );
  const html = overviewHtml(empty, []);
  assert.match(html, /接下来 14 天没有计划发布的草稿/);
  assert.match(html, /data-cal-board>查看排期看板</, "入口按钮始终在标题右侧");
  assert.match(
    overviewHtml({ accounts: [], upcoming: [] }, []),
    /请在设置中添加账号/,
  );
});

// ---- 素材库（图片 / 文件两栏）：页面骨架的纯函数 ----

const LIB_DRAFTS = [
  { id: "d1", title: "第一篇" },
  { id: "d2", title: "第二篇" },
];
const LIB_IMAGES = [{ articles: ["甲", "旧文"] }, { articles: ["甲"] }];

test("libraryHtml：配图栏带数量与文章筛选，没有上传按钮", async () => {
  const { libraryHtml } = await load("ui/materials-view.js", "ui-views-library.test.cjs");
  const html = libraryHtml({
    tab: "images",
    images: LIB_IMAGES,
    drafts: LIB_DRAFTS,
    imageFilter: "",
    fileFilter: "all",
    fileCount: 3,
    hasUploadTarget: true,
  });
  assert.match(html, /<h1 class="dashboard-tagline">素材库<\/h1>/);
  assert.match(html, /class="seg" role="group" aria-label="素材库分栏"/);
  assert.match(
    html,
    /class="active" data-lib-tab="images" aria-pressed="true">配图<span class="seg-count">2<\/span><\/button>/,
  );
  assert.match(
    html,
    /class="" data-lib-tab="files" aria-pressed="false">素材<span class="seg-count">3<\/span><\/button>/,
  );
  // 选项来自有图的文章，按首次出现的顺序，去重
  assert.match(
    html,
    /<select id="library-filter" aria-label="按文章筛选配图"><option value="">全部配图<\/option><option value="甲">甲<\/option><option value="旧文">旧文<\/option><\/select>/,
  );
  assert.doesNotMatch(html, /id="upload-reference"/);
  assert.match(html, /<section class="dashboard"><div id="gallery-grid" class="gallery-grid"><\/div><\/section>/);
  // 配图栏带筛选时，对应文章处于选中
  assert.match(
    libraryHtml({
      tab: "images",
      images: LIB_IMAGES,
      drafts: LIB_DRAFTS,
      imageFilter: "旧文",
      fileFilter: "all",
      fileCount: 3,
      hasUploadTarget: true,
    }),
    /<option value="甲">甲<\/option><option value="旧文" selected>旧文<\/option>/,
  );
});

test("libraryHtml：素材栏有上传按钮与草稿筛选；文件数未读到时不带数量；当前筛选的选项选中", async () => {
  const { libraryHtml, segCountHtml } = await load("ui/materials-view.js", "ui-views-library.test.cjs");
  const html = libraryHtml({
    tab: "files",
    images: [],
    drafts: LIB_DRAFTS,
    imageFilter: "",
    fileFilter: "d2",
    fileCount: null,
    hasUploadTarget: false,
  });
  assert.match(html, /class="" data-lib-tab="images" aria-pressed="false">配图<span class="seg-count">0<\/span><\/button>/);
  assert.match(html, /class="active" data-lib-tab="files" aria-pressed="true">素材<\/button>/);
  assert.match(
    html,
    /<select id="library-filter" aria-label="按文章筛选素材"><option value="all">全部素材<\/option><option value="d1">第一篇<\/option><option value="d2" selected>第二篇<\/option>/,
  );
  assert.match(html, /<button type="button" id="upload-reference" class="primary" disabled>/);
  assert.match(html, /<section class="dashboard"><div id="project-files" class="material-cards"><\/div><\/section>/);
  assert.equal(segCountHtml(null), "");
  assert.equal(segCountHtml(3), '<span class="seg-count">3</span>');
});

test("libraryNoticeHtml：空态带插画，失败态带重试，加载态只有文字；文案转义", async () => {
  const { libraryNoticeHtml } = await load("ui/materials-view.js", "ui-views-library.test.cjs");
  const empty = libraryNoticeHtml("还没有上传素材", { image: true });
  assert.match(empty, /<div class="empty-state"><img src="assets\/empty-materials\.png" alt="" class="empty-state-img">/);
  assert.match(empty, /<p class="empty-state-text">还没有上传素材<\/p><\/div>/);
  const failed = libraryNoticeHtml("素材读取失败", { retry: true });
  assert.match(failed, /empty-state-text">素材读取失败<\/p><button type="button" class="ghost" data-lib-retry>重试<\/button><\/div>/);
  assert.doesNotMatch(failed, /empty-materials\.png/);
  assert.equal(
    libraryNoticeHtml("正在读取素材…"),
    '<div class="empty-state"><p class="empty-state-text">正在读取素材…</p></div>',
  );
  assert.match(libraryNoticeHtml("<x>"), /&lt;x&gt;/);
});

test("userReason：只带应用自己写的报错（以中文开头）", async () => {
  const { userReason } = await load("ui/dom.js", "ui-views-dom.test.cjs");
  assert.equal(userReason(new Error("未知账号：x")), "：未知账号：x");
  // 引擎报错里可能夹着用户数据里的中文；经 IPC 后也拿不到错误类型，所以只看开头
  assert.equal(userReason(new Error('Unexpected token 坏了, "坏了" is not valid JSON')), "");
  assert.equal(userReason(new Error("ENOENT: no such file, open '素材.json'")), "");
  assert.equal(userReason(new Error("")), "");
  assert.equal(userReason(null), "");
  // 桌面端：Electron 给主进程报错加了固定前缀（Electron 44 实测），去掉后再判断
  assert.equal(
    userReason(
      new Error(
        "Error invoking remote method 'wechat-draft-push': Error: 请先在该账号设置中填写公众号 AppID 与 AppSecret",
      ),
    ),
    "：请先在该账号设置中填写公众号 AppID 与 AppSecret",
  );
  assert.equal(
    userReason(
      new Error(
        "Error invoking remote method 'materials-list': TypeError: Cannot read properties of undefined (reading 'x')",
      ),
    ),
    "",
  );
});

test("fileMenuItems：删除在前；正在按草稿筛选时多一项关联，并带对参数", async () => {
  const { fileMenuItems } = await load("ui/materials-view.js", "ui-views-library.test.cjs");
  const noop = { remove() {}, link() {} };
  assert.deepEqual(
    fileMenuItems({ id: "m1", linkTo: null }, noop).map((i) => i.label),
    ["删除素材"],
  );
  const calls = [];
  const items = fileMenuItems(
    { id: "m1", linkTo: "d2" },
    {
      remove: (id) => calls.push(["remove", id]),
      link: (id, articleId) => calls.push(["link", id, articleId]),
    },
  );
  assert.deepEqual(
    items.map((i) => [i.label, !!i.danger]),
    [
      ["关联到当前筛选文章", false],
      ["删除素材", true],
    ],
  );
  // 菜单里「关联」排在前面，所以先调用它
  for (const it of items) it.run();
  assert.deepEqual(calls, [
    ["link", "m1", "d2"],
    ["remove", "m1"],
  ]);
});

test("filteredFiles：全部时原样返回，按草稿时只留被它引用的", async () => {
  const { filteredFiles } = await load("ui/materials-view.js", "ui-views-library.test.cjs");
  const list = [
    { id: "a", usedBy: [{ id: "d1" }] },
    { id: "b", usedBy: [] },
    { id: "c" },
  ];
  assert.equal(filteredFiles(list, "all"), list);
  assert.deepEqual(
    filteredFiles(list, "d1").map((m) => m.id),
    ["a"],
  );
  assert.deepEqual(filteredFiles(list, "d9"), []);
});

test("topicsShellHtml：有账号时是输入区和列表容器，没有账号时提示先添加账号", async () => {
  const { topicsShellHtml } = await load("ui/topics-view.js", "ui-views-topics.test.cjs");
  const page = topicsShellHtml(true);
  assert.match(
    page,
    /^<header><div class="header-lead"><h1 class="dashboard-tagline">灵感库<\/h1>/,
  );
  assert.match(
    page,
    /<textarea id="topic-input" rows="5" placeholder="记下灵感… 支持 Markdown"><\/textarea>/,
  );
  assert.match(
    page,
    /<button type="button" id="topic-save" class="primary">记下<\/button>/,
  );
  assert.match(
    page,
    /<div class="topic-grid" id="topic-grid"><p class="muted">加载中…<\/p><\/div><\/section>$/,
  );
  const empty = topicsShellHtml(false);
  assert.match(empty, /请先在设置中添加账号/);
  assert.match(empty, /assets\/empty-topics\.png/);
  assert.doesNotMatch(empty, /id="topic-grid"/);
});

test("topicCardsHtml：每条带打开、写成文章、删除三个钩子，正文去掉行首和行内的 Markdown 标记", async () => {
  const { topicCardsHtml } = await load("ui/topics-view.js", "ui-views-topics.test.cjs");
  const html = topicCardsHtml([
    {
      path: "Demo/01_Topics/a<b>.md",
      updated: "2026-12-05T01:02:03.000Z",
      body: "# 标题\n**粗体** *斜* `码`\n> 引用\n- 项目",
    },
    { path: "b.md", body: "" },
    { path: "c.md" },
  ]);
  assert.equal((html.match(/class="result-card topic-card"/g) || []).length, 3);
  assert.match(html, /data-topic="Demo\/01_Topics\/a&lt;b&gt;.md"/);
  assert.match(html, /<time datetime="2026-12-05T01:02:03.000Z">/);
  assert.equal((html.match(/<time datetime="">/g) || []).length, 2);
  assert.match(
    html,
    /data-write-topic="Demo\/01_Topics\/a&lt;b&gt;.md" title="写成文章" aria-label="写成文章"/,
  );
  assert.match(
    html,
    /data-delete-topic="Demo\/01_Topics\/a&lt;b&gt;.md" title="删除灵感" aria-label="删除灵感"/,
  );
  assert.match(
    html,
    /<div class="topic-card-body" data-open-topic="Demo\/01_Topics\/a&lt;b&gt;.md" role="button" tabindex="0">标题\n粗体 斜 码\n引用\n• 项目<\/div>/,
  );
  assert.match(
    html,
    /data-open-topic="b.md" role="button" tabindex="0"><span class="muted">（空）<\/span>/,
  );
  assert.match(
    html,
    /data-open-topic="c.md" role="button" tabindex="0"><span class="muted">（空）<\/span>/,
  );
});

test("topicCardsHtml：没有灵感时是空态", async () => {
  const { topicCardsHtml } = await load("ui/topics-view.js", "ui-views-topics.test.cjs");
  assert.equal(
    topicCardsHtml([]),
    '<div class="empty-state topic-empty"><img src="assets/empty-topics.png" alt="" class="empty-state-img" /><p class="empty-state-text">还没有灵感，在上方写一条吧</p></div>',
  );
});

test("dashboardModel：统计卡的标签与数值、已发布表格的表头与行；排序和选中项的修正结果一并返回", async () => {
  const { dashboardModel } = await load("ui/dashboard-view.js", "ui-views-dashboard.test.cjs");
  const st = {
    metrics: [
      {
        账号: "a",
        path: "a/03_Archive/x.md",
        标题: "甲",
        日期: "2026-12-03",
        阅读: 1200,
        点赞: 3,
        收藏: 0,
        涨粉: -2,
        分组: " G ",
      },
      {
        账号: "a",
        path: "a/03_Archive/y.md",
        标题: "乙",
        日期: "2026-12-05",
        阅读: 30,
        点赞: 50,
        收藏: null,
        涨粉: 4,
      },
      { 账号: "b", path: "b/03_Archive/z.md", 标题: "丙", 阅读: 999 },
    ],
    metricDeltas: {
      a: { 阅读: 12, articles: { "a/03_Archive/y.md": { 点赞: 5 } } },
    },
    followers: { a: 23456 },
  };
  const view = dashboardModel(st, {
    account: "a",
    sort: "点赞",
    selected: new Set(["a/03_Archive/x.md", "gone.md"]),
    xMode: false,
  });
  // 只算当前账号的文章；排序生效；不在列表里的选中项被剔除
  assert.deepEqual(
    view.rows.map((r) => r.path),
    ["a/03_Archive/x.md", "a/03_Archive/y.md"],
  );
  assert.deepEqual(
    view.sorted.map((r) => r.path),
    ["a/03_Archive/y.md", "a/03_Archive/x.md"],
  );
  assert.equal(view.sort, "点赞");
  assert.deepEqual([...view.selected], ["a/03_Archive/x.md"]);
  // 页头与统计卡：数值带千分位，有增减时带标记
  assert.match(
    view.html,
    /<h1 class="dashboard-tagline">让每一次表达，都有回响。<\/h1>/,
  );
  assert.match(
    view.html,
    /<div><small>粉丝量<\/small><strong title="导入数据时填写的当前粉丝量">23,456<\/strong><\/div>/,
  );
  assert.match(
    view.html,
    /<div><small>总阅读<\/small><strong title="">1,230<em class="delta up">\+12<\/em><\/strong><\/div>/,
  );
  assert.match(
    view.html,
    /<div><small>总文章数量<\/small><strong title="">2<\/strong><\/div>/,
  );
  // 已发布表格：批量操作条、排序下拉、表头、两行
  assert.match(
    view.html,
    /<div id="published-bulk" class="published-bulk" ><span class="published-bulk-count">已选 1<\/span>/,
  );
  assert.match(
    view.html,
    /<option value="阅读" >按阅读量<\/option><option value="收藏" >按收藏<\/option><option value="点赞" selected>按点赞<\/option>/,
  );
  assert.match(
    view.html,
    /<th class="published-check"><input type="checkbox" id="published-select-all" aria-label="全选"  data-indeterminate="1"><\/th><th>文章<\/th><th>分组<\/th><th>日期<\/th><th>阅读<\/th><th>点赞<\/th><th>收藏<\/th><th>涨粉<\/th>/,
  );
  assert.match(
    view.html,
    /<tr class="is-selected"><td class="published-check"><input type="checkbox" data-select-published="a\/03_Archive\/x.md" aria-label="选择 甲" checked><\/td><td><button type="button" class="title-preview" data-published="a\/03_Archive\/x.md">甲<\/button><\/td><td class="published-group"><span class="group-chip[^"]*">G<\/span><\/td><td>2026-12-03<\/td><td>1,200<\/td><td>3<\/td><td>0<\/td><td>-2<\/td><\/tr>/,
  );
  assert.match(
    view.html,
    /<tr class=""><td class="published-check"><input type="checkbox" data-select-published="a\/03_Archive\/y.md" aria-label="选择 乙" ><\/td><td><button type="button" class="title-preview" data-published="a\/03_Archive\/y.md">乙<\/button><\/td><td class="published-group">—<\/td><td>2026-12-05<\/td><td>30<\/td><td>50 <em class="delta up">\+5<\/em><\/td><td>—<\/td><td>4<\/td><\/tr>/,
  );
});

test("dashboardModel：没有数据时显示空数据提示；X 模式的标签、表头和提示不同；无效排序回到默认", async () => {
  const { dashboardModel } = await load("ui/dashboard-view.js", "ui-views-dashboard.test.cjs");
  const empty = dashboardModel(
    { metrics: [] },
    { account: "a", sort: "阅读", selected: new Set(), xMode: false },
  );
  assert.match(empty.html, /<div id="published-bulk" class="published-bulk" hidden>/);
  assert.match(empty.html, /<option value="阅读" selected>按阅读量<\/option>/);
  assert.match(
    empty.html,
    /<div class="empty-data">还没有数据。<p>文章发布后，在 YAML 中填写平台数据即可查看。<\/p><\/div>/,
  );
  // X 模式：无效的排序回到「日期」，表头和指标列不同，没有数据时的提示也不同
  const x = dashboardModel(
    {
      metrics: [
        {
          账号: "a",
          path: "a/03_Archive/t.md",
          标题: "丁",
          日期: "2026-12-01",
          曝光: 800,
          点赞: 6,
          回复: null,
          转发: 1,
        },
      ],
      followers: {},
    },
    { account: "a", sort: "阅读", selected: new Set(), xMode: true },
  );
  assert.equal(x.sort, "日期");
  assert.match(x.html, /<option value="日期" selected>按日期<\/option>/);
  assert.match(
    x.html,
    /<div><small>总帖子数量<\/small><strong title="">1<\/strong><\/div>/,
  );
  assert.match(
    x.html,
    /<th>帖文<\/th><th>分组<\/th><th>日期<\/th><th>曝光<\/th><th>点赞<\/th><th>回复<\/th><th>转发<\/th>/,
  );
  assert.match(
    x.html,
    />丁<\/button><\/td><td class="published-group">—<\/td><td>2026-12-01<\/td><td>800<\/td><td>6<\/td><td>—<\/td><td>1<\/td><\/tr>/,
  );
  assert.equal(x.html.includes("empty-data"), false);
  const xEmpty = dashboardModel(
    { metrics: [], followers: {} },
    { account: "a", sort: "阅读", selected: new Set(), xMode: true },
  );
  assert.match(
    xEmpty.html,
    /帖子发布后，导入 X Analytics CSV 或在 YAML 中填写曝光\/互动等字段即可查看。/,
  );
});

test("dashboardModel：按日期排序时最新的在最上面，没填日期的排在最后", async () => {
  const { dashboardModel } = await load("ui/dashboard-view.js", "ui-views-dashboard.test.cjs");
  const row = (path, 日期) => ({ 账号: "a", path, 标题: path, 日期, 阅读: 1 });
  const view = dashboardModel(
    {
      metrics: [
        row("a/03_Archive/old.md", "2026-12-01"),
        row("a/03_Archive/new.md", "2026-12-09"),
        row("a/03_Archive/none.md", null),
      ],
    },
    { account: "a", sort: "日期", selected: new Set(), xMode: false },
  );
  assert.deepEqual(view.sorted.map((r) => r.path), [
    "a/03_Archive/new.md",
    "a/03_Archive/old.md",
    "a/03_Archive/none.md",
  ]);
});

test("accountDetailShellHtml：页头带返回和移除账号，标签页高亮当前项，正文进容器", async () => {
  const { accountDetailShellHtml } = await load("ui/account-detail-view.js", "ui-views-account-detail.test.cjs");
  const html = accountDetailShellHtml({
    label: "小<号>",
    tabs: [
      { id: "detail", title: "详情" },
      { id: "settings", title: "设定" },
      { id: "skills", title: "技能" },
    ],
    activeTab: "settings",
    body: "<p>正文</p>",
  });
  assert.match(
    html,
    /<button type="button" class="ghost icon-btn" id="account-detail-back" title="账号列表" aria-label="返回账号列表">/,
  );
  assert.match(html, /<h1 class="dashboard-tagline">小&lt;号&gt;<\/h1>/);
  assert.match(
    html,
    /<button type="button" class="danger" id="account-unregister">移除账号<\/button>/,
  );
  assert.match(
    html,
    /<nav class="settings-tabs account-detail-tabs" role="tablist"><button type="button" role="tab" data-account-tab="detail" aria-selected="false" class="">详情<\/button><button type="button" role="tab" data-account-tab="settings" aria-selected="true" class="active">设定<\/button><button type="button" role="tab" data-account-tab="skills" aria-selected="false" class="">技能<\/button><\/nav>/,
  );
  assert.match(
    html,
    /<div id="account-detail-body" class="settings-body"><p>正文<\/p><\/div><\/section>$/,
  );
});

test("accountDetailHtml：基本信息和本地备份；非 X 模式带微信公众号表单，X 模式不带", async () => {
  const { accountDetailHtml } = await load("ui/account-detail-view.js", "ui-views-account-detail.test.cjs");
  const acc = {
    id: "a",
    label: "甲",
    mode: "xiaohongshu",
    drafts: 3,
    archives: 12,
    files: 4,
    bytes: 2048,
  };
  const html = accountDetailHtml({ acc, xMode: false, backup: "", wechat: {} });
  assert.match(html, /<section class="settings-section "><div class="settings-section-head"><h3 class="settings-section-title">基本信息<\/h3>/);
  assert.match(
    html,
    /title="添加头像" aria-label="为 甲 添加头像"><span class="account-avatar-fallback lg" aria-hidden="true">甲<\/span>/,
  );
  assert.match(
    html,
    /<span class="account-mode-tag">小红书<\/span><span>3 草稿<\/span><span>12 已发布<\/span><span>4 文件<\/span><span>[^<]*KB<\/span>/,
  );
  assert.match(
    html,
    /<h3 class="settings-section-title">本地备份<\/h3>/,
  );
  assert.match(
    html,
    /<input type="text" value="" placeholder="未设置，同步时可选择" readonly><button type="button" id="account-pick-backup">/,
  );
  assert.doesNotMatch(html, /id="account-clear-backup"/);
  assert.match(html, /<h3 class="settings-section-title">微信公众号<\/h3>/);
  assert.match(
    html,
    /<input id="wechat-appid" value="" placeholder="wx…" autocomplete="off">/,
  );
  assert.match(html, /<input id="wechat-secret" type="password" value="" placeholder="密钥" autocomplete="off">/);
  assert.match(html, /<button type="button" id="wechat-test">测试连接<\/button><button type="button" class="primary" id="save-wechat">保存<\/button>/);
  // X 模式：没有微信公众号表单；设置了备份路径时有「清除」；表单回填已有凭证
  const x = accountDetailHtml({
    acc: { ...acc, mode: "x" },
    xMode: true,
    backup: "/tmp/b",
    wechat: { appId: "wx1", appSecret: "s&c", author: "我" },
  });
  assert.doesNotMatch(x, /id="wechat-appid"/);
  assert.doesNotMatch(x, /id="wechat-test"/);
  assert.match(x, /<span class="account-mode-tag">X<\/span>/);
  assert.match(
    x,
    /<input type="text" value="\/tmp\/b" placeholder="未设置，同步时可选择" readonly><button type="button" id="account-pick-backup">[^\n]*<button type="button" class="ghost" id="account-clear-backup">清除<\/button>/,
  );
  assert.equal((x.match(/settings-section-title/g) || []).length, 2);
});

test("accountModelHtml：每个定义一个带字数上限的文本域和保存按钮；旧资料可展开；学习模块带数据篇数", async () => {
  const { accountModelHtml } = await load("ui/account-detail-view.js", "ui-views-account-detail.test.cjs");
  const model = {
    definitions: [
      { id: "voice", title: "语气", limit: 500 },
      { id: "learning", title: "学习", limit: 300 },
      { id: "examples", title: "范例", limit: 400 },
    ],
    modules: { voice: "短句" },
    legacy: [
      { path: "old/a.md", editable: true },
      { path: "old/b.md", editable: false },
    ],
  };
  const html = accountModelHtml({ model, metricsCount: 7 });
  assert.match(
    html,
    /<textarea id="model-text-voice" class="settings-model-text" rows="8" maxlength="500">短句<\/textarea>/,
  );
  assert.match(
    html,
    /<textarea id="model-text-learning" class="settings-model-text" rows="8" maxlength="300"><\/textarea>/,
  );
  assert.match(html, /当前账号有 7 篇已发布文章。单篇波动不代表表达方式的因果效果。/);
  assert.equal(html.split("篇已发布文章").length - 1, 1);
  assert.match(
    html,
    /<details class="settings-legacy"><summary>查看旧 Profile 资料（只读）<\/summary>/,
  );
  assert.match(html, /data-model-legacy="old\/a.md"/);
  assert.doesNotMatch(html, /data-model-legacy="old\/b.md"/);
  assert.equal(html.split('data-save-model="').length - 1, 3);
  assert.match(
    html,
    /<small class="settings-hint">500 字以内<\/small><button type="button" class="primary" data-save-model="voice">保存<\/button>/,
  );
});

test("fmtCount：数量带千分位，非数字原样返回", async () => {
  const { fmtCount } = await load("ui/dom.js", "ui-views-dom.test.cjs");
  assert.equal(fmtCount(26947), "26,947");
  assert.equal(fmtCount(162660), "162,660");
  assert.equal(fmtCount(999), "999");
  assert.equal(fmtCount(0), "0");
  assert.equal(fmtCount(-1234), "-1,234");
  assert.equal(fmtCount("—"), "—");
  assert.equal(fmtCount("1234"), "1,234");
  assert.equal(fmtCount(null), "", "空值显示为空");
  assert.equal(fmtCount(undefined), "");
});

test("计数带千分位：仪表盘的表格与统计卡、热力图的提示与汇总句", async () => {
  const { dashboardModel } = await load("ui/dashboard-view.js", "ui-views-dashboard.test.cjs");
  const view = dashboardModel(
    {
      metrics: [
        {
          账号: "a",
          path: "a/03_Archive/x.md",
          标题: "甲",
          日期: "2026-01-02",
          阅读: 26947,
          点赞: 1626,
          收藏: 7,
          涨粉: -1234,
        },
      ],
      followers: { a: "162660" },
    },
    { account: "a", sort: "阅读", selected: new Set(), xMode: false },
  );
  assert.match(
    view.html,
    /<td>2026-01-02<\/td><td>26,947<\/td><td>1,626<\/td><td>7<\/td><td>-1,234<\/td><\/tr>/,
  );
  assert.match(
    view.html,
    /<small>总阅读<\/small><strong title="">26,947<\/strong>/,
  );
  assert.match(
    view.html,
    /<small>粉丝量<\/small><strong title="导入数据时填写的当前粉丝量">162,660<\/strong>/,
  );
  const { heatmapHtml } = await load("ui/heatmap.js", "ui-views-heatmap.test.cjs");
  const rows = Array.from({ length: 1234 }, (_, i) => ({
    标题: "文章" + i,
    日期: "2026-03-05",
    path: "a/03_Archive/" + i + ".md",
  }));
  const html = heatmapHtml(rows, { year: 2026, today: "2026-03-06" });
  assert.match(html, /title="2026-03-05 · 1,234 篇\n/);
  assert.match(html, /共发布 1,234 篇/);
});

test("toastError：应用报错带原因，引擎报错只显示兜底文案并把原文写进控制台", async () => {
  const { toastError } = await load("ui/dom.js", "ui-views-dom.test.cjs");
  assert.equal(typeof toastError, "function");
  // node 里没有 document：给一个最小的假元素，看 toast 最终显示的文字
  const shown = [];
  const fake = {
    replaceChildren: (...xs) => shown.push(xs.join("")),
    append() {},
    classList: { toggle() {}, add() {}, remove() {} },
  };
  const logged = [];
  const prevError = console.error;
  globalThis.document = {
    querySelector: (sel) => (sel === "#toast" ? fake : null),
    createTextNode: (t) => t,
  };
  console.error = (...xs) => logged.push(xs);
  try {
    toastError(new Error("未知账号：x"), "保存失败");
    toastError(new Error("Unexpected token } in JSON at position 12"), "保存失败");
    toastError(new Error("未知账号：x"), "切换失败");
    // 报错文本（不是对象）也可以；opts 原样交给 toast
    toastError("分组不存在：同步组", "同步失败");
    toastError(new Error("disk I/O error"), "同步失败", { sticky: true });
    // 桌面端：主进程的报错带着 Electron 的固定前缀，原因照常显示
    toastError(
      new Error(
        "Error invoking remote method 'image': Error: 动图超过 10 MB，请压缩后再插入",
      ),
      "插入图片失败",
    );
  } finally {
    delete globalThis.document;
    console.error = prevError;
  }
  assert.deepEqual(shown, [
    "保存失败：未知账号：x",
    "保存失败",
    "切换失败：未知账号：x",
    "同步失败：分组不存在：同步组",
    "同步失败",
    "插入图片失败：动图超过 10 MB，请压缩后再插入",
  ]);
  assert.equal(logged.length, 2, "只有引擎报错的原文写进控制台");
  assert.match(String(logged[0][0]), /Unexpected token/);
});

test("toast：带按钮的提示默认不收，给了时长到点就收；后一条从头计时，不被前一条的定时器提前收起", async (t) => {
  const { toast, hideToast } = await load("ui/dom.js", "ui-views-dom-toast.test.cjs");
  assert.equal(typeof toast, "function");
  // node 里没有 document：只记下提示条此刻是否显示
  let shown = false;
  const fake = {
    replaceChildren() {},
    append() {},
    classList: {
      toggle() {},
      add: (c) => c === "show" && (shown = true),
      remove: (c) => c === "show" && (shown = false),
    },
  };
  const prev = globalThis.document;
  globalThis.document = {
    querySelector: (sel) => (sel === "#toast" ? fake : null),
    createTextNode: (x) => x,
    createElement: () => ({}),
  };
  t.mock.timers.enable({ apis: ["setTimeout"] });
  try {
    // 普通提示 3.8 秒后收
    toast("已复制");
    t.mock.timers.tick(3700);
    assert.equal(shown, true);
    t.mock.timers.tick(200);
    assert.equal(shown, false);
    // 带按钮的提示默认不收
    toast("第一篇", { action: { label: "查看", run() {} } });
    t.mock.timers.tick(60000);
    assert.equal(shown, true);
    // 给了时长的带按钮提示（MCP 写入的提示）：两条接连出现，第二条要自己满 8 秒
    hideToast();
    toast("第一篇", { action: { label: "查看", run() {} }, autoHide: 8000 });
    t.mock.timers.tick(5000);
    toast("第二篇", { action: { label: "查看", run() {} }, autoHide: 8000 });
    t.mock.timers.tick(3500);
    assert.equal(shown, true, "第一条的 8 秒到了，第二条还在");
    // 第二条是第 5 秒出现的，第 13 秒才轮到它
    t.mock.timers.tick(4400);
    assert.equal(shown, true);
    t.mock.timers.tick(200);
    assert.equal(shown, false, "第二条自己满 8 秒才收");
  } finally {
    t.mock.timers.reset();
    if (prev === undefined) delete globalThis.document;
    else globalThis.document = prev;
  }
});

test("calendarHtml：没有待排期草稿时托盘带 is-empty（窄屏下整块不显示）", async () => {
  const html = await calHtml(
    {},
    { ...CAL_STATE, documents: CAL_STATE.documents.filter((d) => d.publishAt) },
  );
  assert.match(html, /class="cal-tray is-empty"/);
  assert.match(await calHtml({}), /class="cal-tray"/);
});

// ---- 范围（当前账号 / 全部账号）与侧栏 ----

test("inScope：全部账号都在；账号范围只认当前账号（兼容 AI / Dev 写法）", async () => {
  const { inScope } = await load("ui/scope.js", "ui-views-scope.test.cjs");
  assert.equal(inScope("all", "A", "B"), true);
  assert.equal(inScope("account", "Demo_AI", "AI"), true);
  assert.equal(inScope("account", "Demo_AI", "Demo_AI"), true);
  assert.equal(inScope("account", "Demo_AI", "Demo_B"), false);
  assert.equal(inScope("account", "Demo_AI", ""), false);
});

test("sidebarDrafts：全部账号时不含已发布、按最近修改从新到旧；账号范围只留当前账号、保持原顺序", async () => {
  const { sidebarDrafts } = await load("ui/scope.js", "ui-views-scope.test.cjs");
  const docs = [
    { id: "a", account: "A", status: "draft", updated: "2026-12-01T00:00:00.000Z" },
    { id: "b", account: "B", status: "draft", updated: "2026-12-10T00:00:00.000Z" },
    { id: "c", account: "A", status: "final", updated: "2026-12-11T00:00:00.000Z" },
    { id: "d", account: "A", status: "draft", updated: "2026-12-05T00:00:00.000Z" },
  ];
  assert.deepEqual(
    sidebarDrafts(docs, { scope: "all", account: "A" }).map((d) => d.id),
    ["b", "d", "a"],
  );
  assert.deepEqual(
    sidebarDrafts(docs, { scope: "account", account: "A" }).map((d) => d.id),
    ["a", "d"],
  );
  assert.deepEqual(
    docs.map((d) => d.id),
    ["a", "b", "c", "d"],
    "不改原数组",
  );
});

const SIDEBAR = {
  scope: "account",
  account: "A",
  accounts: [
    { id: "A", label: "甲", avatar: "", mode: "xhs" },
    { id: "AI", label: "乙", avatar: "b.png", mode: "x" },
  ],
  page: "calendar",
  publishedBack: "dashboard",
  docs: [],
  selectedId: null,
  folderIcons: { closed: "<i/>", open: "<o/>" },
  draftOpts: {},
};
const sidebar = async (v) => {
  const { sidebarHtml } = await load("ui/sidebar-view.js", "ui-views-sidebar.test.cjs");
  return sidebarHtml({ ...SIDEBAR, ...v });
};

test("sidebarHtml：总览块在头像最左，导航里没有总览", async () => {
  const html = await sidebar({});
  assert.match(
    html,
    /^<aside class="sidebar"><div class="account"><button type="button" class="account-avatar-btn account-all-btn " data-scope="all" title="总览" aria-label="总览" aria-pressed="false">/,
  );
  assert.ok(
    html.indexOf('data-scope="all"') < html.indexOf('data-account="A"'),
    "总览块排在头像前面",
  );
  assert.equal((html.match(/data-account="/g) || []).length, 2);
  assert.doesNotMatch(html, /data-page="overview"/);
  assert.deepEqual(
    [...html.matchAll(/data-page="([a-z]+)"/g)].map((m) => m[1]),
    ["dashboard", "calendar", "topics", "materials", "settings"],
  );
  assert.match(html, /<div class="docs" data-drop-project=""><p class="muted">从一个想法开始。<\/p><\/div><\/aside>$/);
});

test("sidebarHtml：账号范围高亮当前账号的头像，全部账号高亮总览块", async () => {
  const mine = await sidebar({});
  assert.match(mine, /account-avatar-btn active" data-account="A"/);
  assert.equal((mine.match(/account-avatar-btn active/g) || []).length, 1);
  assert.doesNotMatch(mine, /account-all-btn active/);
  const all = await sidebar({ scope: "all" });
  assert.match(all, /account-all-btn active" data-scope="all"[^>]*aria-pressed="true"/);
  assert.equal((all.match(/account-avatar-btn active/g) || []).length, 0);
});

test("sidebarHtml：所在页在导航里高亮，已发布预览高亮返回的那一页", async () => {
  assert.match(await sidebar({ page: "calendar" }), /data-page="calendar" class="chosen"/);
  assert.match(
    await sidebar({ page: "published-preview", publishedBack: "calendar" }),
    /data-page="calendar" class="chosen"/,
  );
  assert.match(
    await sidebar({ page: "published-preview", publishedBack: "dashboard" }),
    /data-page="dashboard" class="chosen"/,
  );
  assert.match(await sidebar({ page: "account" }), /data-page="settings" class="chosen"/);
});

test("sidebarHtml：全部账号时不显示新建文件夹，草稿不按文件夹分组、每条带账号头像", async () => {
  const docs = [
    {
      id: "d1",
      title: "甲的草稿",
      account: "A",
      path: "A/02_Drafts/系列/a.md",
      body: "字",
      updated: "2026-12-05T00:00:00.000Z",
    },
    {
      id: "d2",
      title: "乙的草稿",
      account: "Demo_AI",
      path: "B/02_Drafts/b.md",
      body: "字",
      updated: "2026-12-04T00:00:00.000Z",
    },
  ];
  const all = await sidebar({
    scope: "all",
    docs,
    selectedId: "d2",
    draftOpts: { flat: true, accounts: SIDEBAR.accounts },
  });
  assert.match(all, /id="new-folder"[^>]*hidden/);
  assert.doesNotMatch(all, /docs-project|data-toggle-project/);
  assert.match(
    all,
    /class="doc has-account selected" draggable="true" data-id="d2"><span class="doc-account"><img class="account-avatar-img " src="inkasset:\/\/vault\/b\.png"/,
    "账号写法不同也能对上头像",
  );
  // 账号范围：照旧按文件夹分组，不带头像
  const mine = await sidebar({
    docs,
    draftOpts: { collapsed: new Set(), projects: ["系列"] },
  });
  assert.doesNotMatch(mine, /id="new-folder"[^>]*hidden/);
  assert.match(mine, /class="docs-project" data-project="系列"/);
  assert.doesNotMatch(mine, /doc-account/);
});

// ---- 灵感库、素材库的全部账号视图 ----

test("topicCardsHtml：全部账号范围下卡片左上带账号头像和名字", async () => {
  const { topicCardsHtml } = await load("ui/topics-view.js", "ui-views-topics.test.cjs");
  const accounts = [
    { id: "AI", label: "甲", avatar: "" },
    { id: "B", label: "乙", avatar: "b.png" },
  ];
  const list = [
    {
      path: "Demo_AI/01_Topics/a.md",
      account: "Demo_AI",
      body: "一",
      updated: "2026-12-05T01:02:03.000Z",
    },
    { path: "B/01_Topics/b.md", account: "B", body: "二", updated: "2026-12-04T01:02:03.000Z" },
  ];
  const html = topicCardsHtml(list, accounts);
  assert.equal((html.match(/class="topic-account"/g) || []).length, 2);
  assert.match(
    html,
    /<div class="topic-card-head has-account"><span class="topic-account"><span class="topic-avatar"><span class="account-avatar-fallback " aria-hidden="true">甲<\/span><\/span><span>甲<\/span><\/span><time datetime="2026-12-05T01:02:03.000Z">/,
    "账号写法不同（Demo_AI 对 AI）也能对上",
  );
  assert.match(
    html,
    /<span class="topic-account"><span class="topic-avatar"><img class="account-avatar-img " src="inkasset:\/\/vault\/b\.png" alt="" draggable="false"><\/span><span>乙<\/span><\/span>/,
  );
  // 不传账号（账号范围）：和原来一样不带头像
  assert.doesNotMatch(topicCardsHtml(list), /topic-account/);
  // 对不上账号的灵感只是少一个标记，不报错
  assert.doesNotMatch(topicCardsHtml([{ path: "X/01_Topics/c.md", account: "X" }], accounts), /topic-account/);
});

test("libraryHtml：草稿带账号名时筛选里显示「账号 · 标题」（全部账号范围）", async () => {
  const { libraryHtml } = await load("ui/materials-view.js", "ui-views-library.test.cjs");
  const base = {
    tab: "files",
    images: [],
    imageFilter: "",
    fileFilter: "all",
    fileCount: 0,
    hasUploadTarget: false,
  };
  const html = libraryHtml({
    ...base,
    drafts: [
      { id: "d1", title: "第一篇", accountName: "示例 AI" },
      { id: "d2", title: "第二篇" },
      // 真实草稿自带 account（所属账号的 id）：账号范围下传原样也不能被当成账号名
      { id: "d3", title: "第三篇", account: "Demo_AI" },
    ],
  });
  assert.deepEqual(
    [...html.matchAll(/<option value="([^"]*)"[^>]*>([^<]*)<\/option>/g)].map((m) => [m[1], m[2]]),
    [
      ["all", "全部素材"],
      ["d1", "示例 AI · 第一篇"],
      ["d2", "第二篇"],
      ["d3", "第三篇"],
    ],
  );
});

test("attachmentsButtonHtml：文章里有图才出「附件」按钮（带图标和说明）；网页版打不开本地路径，不显示", async () => {
  const { attachmentsButtonHtml, articleHasImages } = await load("ui/attachments.js", "ui-views-attachments.test.cjs");
  assert.equal(articleHasImages({ body: "正文\n\n![图片](inkasset://vault/a.png)" }), true);
  // 文件找不到时图片引用保持 ![[..]] 原样
  assert.equal(articleHasImages({ body: "正文\n\n![[Attachment/a/x.png]]" }), true);
  // 编辑中的文章以编辑器快照为准：刚插的图还没写回正文
  assert.equal(articleHasImages({ body: "正文", richHTML: '<p>正文</p><img src="x">' }), true);
  assert.equal(articleHasImages({ body: "只有文字 ![不是图片" }), false);
  assert.equal(articleHasImages({ body: "", richHTML: "<p></p>" }), false);
  assert.equal(articleHasImages(undefined), false);
  const html = attachmentsButtonHtml(true);
  assert.match(
    html,
    /^<button type="button" id="open-attachments" title="在访达中打开这篇文章的附件文件夹">/,
  );
  assert.match(html, /<svg[\s\S]*<\/svg> 附件<\/button>$/);
  assert.equal(attachmentsButtonHtml(false), "", "没有图的文章不显示");
  global.window = { desk: { web: true } };
  try {
    assert.equal(attachmentsButtonHtml(true), "");
  } finally {
    delete global.window;
  }
});

test("organizerButtonHtml / libraryHtml：素材库「配图」栏的标题栏带「整理附件」按钮，「素材」栏没有", async () => {
  const { organizerButtonHtml } = await load("ui/attachments.js", "ui-views-attachments.test.cjs");
  assert.match(organizerButtonHtml(), /^<button type="button" id="attachments-organize"[^>]*><svg[\s\S]*<\/svg> 整理附件<\/button>$/);
  const { libraryHtml } = await load("ui/materials-view.js", "ui-views-attachments-library.test.cjs");
  const base = { tab: "images", images: [], drafts: [], imageFilter: "", fileFilter: "all", fileCount: 0, hasUploadTarget: false };
  const images = libraryHtml(base);
  assert.match(images, /id="library-filter"[\s\S]*id="attachments-organize"/, "按钮排在筛选下拉之后");
  assert.equal(libraryHtml({ ...base, tab: "files" }).includes("attachments-organize"), false);
});

test("attachmentsOrganizerHtml：检查结果分两块列出来，各带一个动作；都整齐时只说一句", async () => {
  const { attachmentsOrganizerHtml } = await load("ui/attachments.js", "ui-views-attachments.test.cjs");
  const messy = {
    scattered: [
      {
        path: "A/02_Drafts/甲.md",
        account: "A",
        title: "<b>甲</b>",
        target: "Attachment/早",
        folders: [
          { folder: "Attachment/早", count: 2 },
          { folder: "Attachment/晚", count: 1 },
        ],
      },
    ],
    unused: {
      count: 5,
      bytes: 3 * 1024 * 1024,
      folders: [
        {
          folder: "Attachment/旧标题",
          name: "旧标题",
          count: 4,
          bytes: 3 * 1024 * 1024,
          samples: ["Attachment/旧标题/a.png", "Attachment/旧标题/b.png"],
          srcs: [
            "inkasset://vault/Attachment%2F%E6%97%A7%E6%A0%87%E9%A2%98%2Fa.png",
            "inkasset://vault/Attachment%2F%E6%97%A7%E6%A0%87%E9%A2%98%2Fb.png",
          ],
        },
        {
          folder: "Attachment",
          name: "",
          count: 1,
          bytes: 12,
          samples: ["Attachment/x.png"],
          srcs: ["inkasset://vault/Attachment%2Fx.png"],
        },
      ],
    },
    empty: ["Attachment/空的"],
  };
  const html = attachmentsOrganizerHtml(messy, { scopeLabel: "Q.Jin", web: false });
  assert.match(html, /^<div class="modal" id="attachments-organizer"><div class="dialog attachments-organizer"><h2>整理附件<\/h2>/);
  assert.match(html, /范围：Q\.Jin。附件库是所有账号共用的/);
  assert.match(html, /图片分散在多个文件夹的文章[\s\S]*?《&lt;b&gt;甲&lt;\/b&gt;》[\s\S]*?「早」2 张、「晚」1 张 → 都放到「早」/);
  assert.match(html, /没被用到的图片[\s\S]*?5 张 · 3\.0 MB/);
  assert.match(html, /「旧标题」[\s\S]*?4 张 · 3\.0 MB/);
  assert.match(html, /没放进文件夹[\s\S]*?1 张/);
  assert.match(
    html,
    /<img src="inkasset:\/\/vault\/Attachment%2F%E6%97%A7%E6%A0%87%E9%A2%98%2Fa\.png" alt=""/,
    "缩略图地址交给 assetUrl 按环境换",
  );
  assert.match(html, /空文件夹 <span>1 个<\/span>/);
  assert.match(html, /移到废纸篓[\s\S]*可以找回/);
  // 和别的文章共用、留在原处的图单独说明
  const staying = attachmentsOrganizerHtml(
    { ...messy, scattered: [{ ...messy.scattered[0], staying: [{ folder: "Attachment/共用的", count: 1 }] }] },
    { scopeLabel: "全部账号", web: false },
  );
  assert.match(staying, /都放到「早」（「共用的」1 张和别的文章共用，留在原处）/);
  assert.match(html, /id="attachments-organizer-merge"[^>]*>合并到同一文件夹</);
  assert.match(html, /id="attachments-organizer-clean"[^>]*>清理没用到的图片</);
  assert.match(html, /id="attachments-organizer-close"[^>]*>关闭</);
  // 只有一种事情可做时只出那一个动作
  const onlyUnused = attachmentsOrganizerHtml({ ...messy, scattered: [] }, { scopeLabel: "全部账号", web: false });
  assert.equal(onlyUnused.includes("attachments-organizer-merge"), false);
  assert.match(onlyUnused, /id="attachments-organizer-clean"/);
  const tidy = attachmentsOrganizerHtml(
    { scattered: [], unused: { count: 0, bytes: 0, folders: [] }, empty: [] },
    { scopeLabel: "全部账号", web: false },
  );
  assert.match(tidy, /附件很整齐：没有分散的图片，也没有没用到的图片/);
  assert.equal(tidy.includes("attachments-organizer-merge"), false);
  assert.equal(tidy.includes("attachments-organizer-clean"), false);
  // 做完一项之后的结果写在最上面；还在检查时只有一句
  assert.match(
    attachmentsOrganizerHtml(messy, { scopeLabel: "全部账号", web: false, result: "已把 1 篇文章的 1 张图片合并到同一文件夹" }),
    /class="attachments-organizer-result"[^>]*>已把 1 篇文章的 1 张图片合并到同一文件夹</,
  );
  assert.match(
    attachmentsOrganizerHtml(messy, { scopeLabel: "全部账号", web: false, loading: true }),
    /正在检查附件库…/,
  );
});

test("attachmentsOrganizerHtml：网页版不能移到废纸篓——不出清理按钮，说明去桌面端做", async () => {
  const { attachmentsOrganizerHtml } = await load("ui/attachments.js", "ui-views-attachments.test.cjs");
  const html = attachmentsOrganizerHtml(
    {
      scattered: [],
      unused: { count: 2, bytes: 20, folders: [{ folder: "Attachment/旧", name: "旧", count: 2, bytes: 20, samples: [], srcs: [] }] },
      empty: [],
    },
    { scopeLabel: "全部账号", web: true },
  );
  assert.equal(html.includes("attachments-organizer-clean"), false);
  assert.match(html, /网页版不能移到废纸篓，请在桌面端清理/);
});

test("attachmentsOrganizerHtml：全部账号范围下文章名前面带账号名；只有空文件夹时也给出清理", async () => {
  const { attachmentsOrganizerHtml } = await load("ui/attachments.js", "ui-views-attachments.test.cjs");
  const accounts = [{ id: "Demo_AI", label: "甲" }, { id: "Demo_Dev", label: "乙" }];
  const html = attachmentsOrganizerHtml(
    {
      scattered: [
        {
          path: "Demo_AI/02_Drafts/一.md",
          account: "Demo_AI",
          title: "一",
          target: "Attachment/甲",
          folders: [{ folder: "Attachment/甲", count: 1 }, { folder: "Attachment/乙", count: 1 }],
        },
        {
          path: "Demo_Dev/02_Drafts/二.md",
          account: "Demo_Dev",
          title: "二",
          target: "Attachment/丙",
          folders: [{ folder: "Attachment/丙", count: 1 }, { folder: "Attachment/丁", count: 2 }],
        },
      ],
      unused: { count: 0, bytes: 0, folders: [] },
      empty: ["Attachment/空的"],
    },
    { scopeLabel: "全部账号", web: false, all: true, accounts },
  );
  assert.match(html, /<em>甲<\/em>《一》/);
  assert.match(html, /<em>乙<\/em>《二》[\s\S]*「丙」1 张、「丁」2 张 → 都放到「丙」/);
  assert.match(html, /空文件夹 <span>1 个<\/span>/);
  assert.match(html, /id="attachments-organizer-clean"/, "只剩空文件夹也能清理");
});

test("organizerResultText：整理完的一句结果，没做的和没做成的都说清楚", async () => {
  const { organizerResultText } = await load("ui/attachments.js", "ui-views-attachments.test.cjs");
  assert.equal(organizerResultText({ action: "merge", articles: 0, moved: 0, pruned: [] }), "没有要合并的图片");
  assert.equal(
    organizerResultText({ action: "merge", articles: 2, moved: 3, pruned: ["Attachment/晚"] }),
    "已把 2 篇文章的 3 张图片合并到同一文件夹，1 个空出来的文件夹已删掉",
  );
  assert.equal(organizerResultText({ action: "merge", articles: 1, moved: 1, pruned: [] }), "已把 1 篇文章的 1 张图片合并到同一文件夹");
  assert.equal(organizerResultText({ action: "clean", images: 130, folders: 17, errors: [] }), "已把 130 张图片、17 个文件夹移到废纸篓");
  assert.equal(organizerResultText({ action: "clean", images: 0, folders: 2, errors: [] }), "已把 2 个文件夹移到废纸篓");
  assert.equal(organizerResultText({ action: "clean", images: 0, folders: 0, errors: [] }), "没有要清理的");
  assert.equal(
    organizerResultText({ action: "clean", images: 3, folders: 0, errors: [{ path: "x" }, { path: "y" }] }),
    "已把 3 张图片移到废纸篓；有 2 项没移过去，可以再试一次",
  );
});
