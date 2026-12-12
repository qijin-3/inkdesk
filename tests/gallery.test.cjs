const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const esbuild = require("esbuild");

let mod;
test.before(async () => {
  await esbuild.build({
    entryPoints: [path.join(__dirname, "..", "ui", "gallery.js")],
    outfile: "/tmp/gallery.test.cjs",
    format: "cjs",
    platform: "node",
    bundle: true,
  });
  mod = require("/tmp/gallery.test.cjs");
});

test("galleryImages 解析 inkasset 图片、按账号过滤并去重", () => {
  const body = (rel) =>
    `正文\n![图片](inkasset://vault/${encodeURIComponent(rel)})\n尾`;
  const st = {
    documents: [
      { account: "A", title: "甲", body: body("Attachment/甲/file-1.png") },
      { account: "A", title: "乙", body: body("Attachment/甲/file-1.png") },
      { account: "B", title: "丙", body: body("Attachment/丙/file-2.jpg") },
    ],
    archives: [
      { account: "A", title: "已发", body: body("Attachment/甲/file-1.png") },
    ],
  };
  const items = mod.galleryImages(st, "A");
  assert.equal(items.length, 1);
  assert.equal(items[0].path, "Attachment/甲/file-1.png");
  assert.equal(items[0].name, "file-1.png");
  assert.equal(items[0].src, "inkasset://vault/Attachment%2F%E7%94%B2%2Ffile-1.png");
  assert.deepEqual(items[0].articles, ["甲", "乙", "已发"]);
});

test("galleryImages 支持 AI/Dev 后缀账号别名", () => {
  const st = {
    documents: [
      {
        account: "Demo_AI",
        title: "t",
        body: "![图片](inkasset://vault/a.png)",
      },
    ],
  };
  assert.equal(mod.galleryImages(st, "AI").length, 1);
  assert.equal(mod.galleryImages(st, "Dev").length, 0);
});

test("galleryImages 兼容网页版 /api/asset/vault 地址并与之去重", () => {
  const st = {
    documents: [
      {
        account: "A",
        title: "网页稿",
        body: "![图片](/api/asset/vault/Attachment%2F%E7%94%B2%2Ffile-1.png)",
      },
      {
        account: "A",
        title: "本地稿",
        body: "![图片](inkasset://vault/Attachment%2F%E7%94%B2%2Ffile-1.png)",
      },
      {
        account: "A",
        title: "网页图二",
        body: "![图片](/api/asset/vault/b.png)",
      },
    ],
  };
  const items = mod.galleryImages(st, "A");
  assert.equal(items.length, 2);
  const one = items.find((i) => i.path === "Attachment/甲/file-1.png");
  assert.deepEqual(one.articles, ["网页稿", "本地稿"]);
  assert.equal(one.src, "inkasset://vault/Attachment%2F%E7%94%B2%2Ffile-1.png");
  assert.ok(items.some((i) => i.path === "b.png"));
});

test("galleryImages 按图片时间新→旧排序，缺时间戳回退文章更新时间", () => {
  const body = (rel) =>
    `![图片](inkasset://vault/${encodeURIComponent(rel)})`;
  const st = {
    documents: [
      {
        account: "A",
        title: "旧图",
        updated: "2026-01-01T00:00:00.000Z",
        body: body("Attachment/a/file-20250101090000000.png"),
      },
      {
        account: "A",
        title: "新图",
        updated: "2026-02-01T00:00:00.000Z",
        body: body("Attachment/a/file-20260101090000000.png"),
      },
      {
        account: "A",
        title: "无名图",
        updated: "2024-06-01T00:00:00.000Z",
        body: body("Attachment/a/legacy.png"),
      },
    ],
  };
  const items = mod.galleryImages(st, "A");
  assert.deepEqual(
    items.map((i) => i.name),
    ["file-20260101090000000.png", "file-20250101090000000.png", "legacy.png"],
  );
  assert.equal(items[2].time, Date.parse("2024-06-01T00:00:00.000Z"));
});

test("galleryImages 归档图片回退发布时间排序", () => {
  const st = {
    archives: [
      {
        account: "A",
        title: "已发",
        fields: { 发布时间: "2023-05-06" },
        body: "![图片](inkasset://vault/Attachment/a/legacy.png)",
      },
      {
        account: "A",
        title: "草稿",
        body: `![图片](inkasset://vault/${encodeURIComponent("Attachment/a/file-20240101090000000.png")})`,
      },
    ],
  };
  const items = mod.galleryImages(st, "A");
  assert.equal(items[0].name, "file-20240101090000000.png");
  assert.equal(items[1].time, Date.parse("2023-05-06"));
});

test("galleryGridHTML 空态与卡片转义", () => {
  assert.match(mod.galleryGridHTML([]), /empty-state-text">文章里还没有配图<\/p>/);
  const html = mod.galleryGridHTML([
    {
      src: "inkasset://vault/a.png",
      name: "<x>.png",
      articles: ["<b>", "c"],
    },
  ]);
  assert.match(html, /class="gallery-card"/);
  assert.match(html, /data-gallery-copy="0"/);
  assert.match(html, /&lt;x&gt;\.png/);
  assert.match(html, /等 2 篇/);
  assert.doesNotMatch(html, /<x>\.png/);
});

test("galleryImages 全部账号：不按账号过滤，来源文章名前带账号名", () => {
  const ref = (rel) => `![](inkasset://vault/${rel})`;
  const st = {
    documents: [
      { id: "a", account: "A", title: "同名", body: ref("a/file-20260101120000000.png"), updated: "2026-01-01T00:00:00.000Z" },
      { id: "b", account: "Demo_Dev", title: "同名", body: ref("b/file-20260102120000000.png"), updated: "2026-01-02T00:00:00.000Z" },
    ],
    archives: [],
  };
  const accounts = [{ id: "A", label: "甲" }, { id: "Dev", label: "乙" }];
  const all = mod.galleryImages(st, "all", accounts);
  assert.equal(all.length, 2, "两个账号的图都在");
  assert.deepEqual(
    all.map((it) => it.articles),
    [["乙 · 同名"], ["甲 · 同名"]],
    "按图片时间从新到旧；Demo_Dev 对上账号 Dev",
  );
  // 账号范围照旧：不带账号名
  assert.deepEqual(mod.galleryImages(st, "A", accounts).map((it) => it.articles), [["同名"]]);
});
