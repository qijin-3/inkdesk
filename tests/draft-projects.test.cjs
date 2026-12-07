const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const esbuild = require("esbuild");

let mod;
test.before(async () => {
  await esbuild.build({
    entryPoints: [path.join(__dirname, "..", "ui", "draft-projects.js")],
    outfile: "/tmp/draft-projects.test.cjs",
    format: "cjs",
    platform: "node",
    bundle: true,
  });
  mod = require("/tmp/draft-projects.test.cjs");
});

test("draftProjectOf 取 02_Drafts 下一级子文件夹", () => {
  assert.equal(mod.draftProjectOf("Demo_AI/02_Drafts/虾皮猫/出图.md"), "虾皮猫");
  assert.equal(
    mod.draftProjectOf("Demo_AI/02_Drafts/clay_game/方案.md"),
    "clay_game",
  );
  assert.equal(
    mod.draftProjectOf("Demo_AI/02_Drafts/Content_OS/nested/x.md"),
    "Content_OS",
  );
  assert.equal(mod.draftProjectOf("Demo_AI/02_Drafts/根目录稿.md"), null);
  assert.equal(mod.draftProjectOf("Demo_AI/03_Archive/已发.md"), null);
  assert.equal(mod.draftProjectOf({ path: "A/02_Drafts/P/a.md" }), "P");
  assert.equal(mod.draftProjectOf(null), null);
});

test("groupDraftsByProject 未分组在前，项目中文排序，并入空文件夹", () => {
  const docs = [
    { id: "1", path: "A/02_Drafts/根.md", updated: "2026-01-02" },
    { id: "2", path: "A/02_Drafts/虾皮猫/a.md", updated: "2026-01-03" },
    { id: "3", path: "A/02_Drafts/clay_game/b.md", updated: "2026-01-01" },
    { id: "4", path: "A/02_Drafts/虾皮猫/c.md", updated: "2026-01-04" },
  ];
  const g = mod.groupDraftsByProject(docs, ["空文件夹", "虾皮猫"]);
  assert.deepEqual(
    g.ungrouped.map((d) => d.id),
    ["1"],
  );
  assert.deepEqual(
    g.projects.map((p) => p.name),
    ["clay_game", "虾皮猫", "空文件夹"].sort((a, b) =>
      a.localeCompare(b, "zh"),
    ),
  );
  assert.deepEqual(
    g.projects.find((p) => p.name === "虾皮猫").docs.map((d) => d.id),
    ["2", "4"],
  );
  assert.deepEqual(g.projects.find((p) => p.name === "空文件夹").docs, []);
});

test("draftsSidebarHtml 空态、收起态与项目头转义", () => {
  assert.equal(
    mod.draftsSidebarHtml([], null, { closed: "<i/>", open: "<o/>" }),
    '<p class="muted">从一个想法开始。</p>',
  );
  const html = mod.draftsSidebarHtml(
    [
      {
        id: "x",
        path: "A/02_Drafts/<b>/t.md",
        title: "<script>",
        updated: "2026-09-29T00:00:00.000Z",
        body: "abcd",
      },
    ],
    "x",
    { closed: '<svg class="closed"></svg>', open: '<svg class="open"></svg>' },
    { collapsed: ["<b>"], projects: ["空的"] },
  );
  assert.match(html, /docs-project-head/);
  assert.match(html, /data-toggle-project="&lt;b&gt;"/);
  assert.match(html, /is-collapsed/);
  assert.match(html, /aria-expanded="false"/);
  assert.match(html, /class="closed"/);
  assert.match(html, /data-drop-project="&lt;b&gt;"/);
  assert.match(html, /draggable="true"/);
  assert.match(html, /&lt;script&gt;/);
  assert.match(html, /class="doc selected"/);
  assert.match(html, /4 字/);
  assert.match(html, /data-toggle-project="空的"/);
});

test("占位标题：新名是「未命名草稿」；旧文档里的「未命名文章」仍按占位处理，显示时换成新名", () => {
  assert.equal(mod.PLACEHOLDER_TITLE, "未命名草稿");
  assert.equal(mod.isPlaceholderTitle(""), true);
  assert.equal(mod.isPlaceholderTitle("未命名草稿"), true);
  assert.equal(mod.isPlaceholderTitle("未命名文章"), true, "旧文档的占位名");
  assert.equal(mod.isPlaceholderTitle("我的标题"), false);
  assert.equal(mod.draftDisplayTitle(""), "未命名草稿");
  assert.equal(mod.draftDisplayTitle("未命名文章"), "未命名草稿");
  assert.equal(mod.draftDisplayTitle("我的标题"), "我的标题");
});

test("draftsSidebarHtml 字数带千分位；旧占位标题显示为「未命名草稿」", () => {
  const html = mod.draftsSidebarHtml(
    [
      {
        id: "x",
        path: "A/02_Drafts/t.md",
        title: "未命名文章",
        updated: "2026-09-29T00:00:00.000Z",
        body: "字".repeat(26947),
      },
      { id: "y", path: "A/02_Drafts/u.md", title: "新草稿", body: "一二三" },
    ],
    "y",
    { closed: "<c/>", open: "<o/>" },
    { collapsed: [], projects: [] },
  );
  assert.match(html, /<span>未命名草稿<\/span><small>[^<]*26,947 字<\/small>/);
  assert.match(html, /<span>新草稿<\/span><small>3 字<\/small>/);
});
