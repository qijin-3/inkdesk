// 长文分篇：篇名的写法、切分的位置和优先级、推不了的两种情况。
// 页面侧模块用 esbuild 打包后加载，方式和 tests/publish-slice.test.cjs 相同。
const { test } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const esbuild = require("esbuild");
const {
  wechatPartTitle,
  WECHAT_CONTENT_MAX_CHARS,
  WECHAT_ARTICLES_MAX,
} = require("../wechat-limit.cjs");

let split;
test.before(async () => {
  await esbuild.build({
    entryPoints: [path.join(__dirname, "..", "ui/wechat-split.js")],
    outfile: "/tmp/wechat-split.test.cjs",
    format: "cjs",
    platform: "node",
    bundle: true,
  });
  split = require("/tmp/wechat-split.test.cjs");
});

test("限制的数值：微信单篇必须少于 2 万字符，一次最多分 8 篇", () => {
  assert.equal(WECHAT_CONTENT_MAX_CHARS, 20000);
  assert.equal(WECHAT_ARTICLES_MAX, 8);
});

test("wechatPartTitle：第 n 篇的篇名带（一）（二），不超过 32 个字，不把表情截成两半", () => {
  assert.equal(wechatPartTitle("标题", 1), "标题（一）");
  assert.equal(wechatPartTitle("标题", 2), "标题（二）");
  assert.equal(wechatPartTitle("标题", 8), "标题（八）");
  const long = "字".repeat(40);
  assert.equal(wechatPartTitle(long, 2), "字".repeat(29) + "（二）");
  const cut = wechatPartTitle("😀".repeat(40), 3);
  assert.equal(Array.from(cut).length, 32);
  assert.ok(cut.endsWith("（三）"));
  assert.doesNotMatch(cut, /[\ud800-\udbff](?![\udc00-\udfff])/);
});

test("WECHAT_SPLIT_STOP：推不了长文时的提示，说清哪里不对和该做什么，以中文开头", () => {
  // 给用户看的原因必须以中文开头，页面上才显示得出来
  assert.equal(
    split.WECHAT_SPLIT_STOP.oversize,
    "有一段内容本身超过 2 万字符（微信单篇上限），拆开后再推送",
  );
  assert.equal(
    split.WECHAT_SPLIT_STOP.tooMany,
    "正文太长，最多分成 8 篇，请拆开后分两次推送",
  );
});

const b = (est, flags) => ({ est, ...flags });
const cut = (blocks, budget = 100) => split.packBlocks(blocks, budget);

test("packBlocks：总长不超过预算时不切", () => {
  assert.deepEqual(cut([b(40), b(40), b(20)]), {
    parts: [[0, 1, 2]],
    oversize: false,
    tooMany: false,
  });
});

test("packBlocks：装不下时切在一级标题前", () => {
  const r = cut([b(40), b(40), b(40, { h1: true }), b(40)]);
  assert.deepEqual(r.parts, [[0, 1], [2, 3]]);
});

test("packBlocks：没有一级标题可切时退到二级标题前", () => {
  const r = cut([b(40), b(30), b(40, { h2: true }), b(40)]);
  assert.deepEqual(r.parts, [[0, 1], [2, 3]]);
});

test("packBlocks：标题都不能切时切在任意两块之间", () => {
  assert.deepEqual(cut([b(40), b(40), b(40)]).parts, [[0, 1], [2]]);
});

test("packBlocks：有几个可切的位置时选最靠后的，篇数最少", () => {
  const r = cut([b(10, { h1: true }), b(50), b(10, { h1: true }), b(50)]);
  assert.deepEqual(r.parts, [[0, 1], [2, 3]]);
});

test("packBlocks：切出来的新一篇开头不能超预算，必要时直接切在装不下的那块前", () => {
  // 在第二个一级标题前切的话，新一篇开头就是 30 + 90 = 120，超了
  const r = cut([b(10, { h1: true }), b(20), b(30, { h1: true }), b(90)]);
  assert.deepEqual(r.parts, [[0, 1, 2], [3]]);
});

test("packBlocks：每一篇都不超预算", () => {
  const blocks = Array.from({ length: 37 }, (_, i) =>
    b(7 + (i % 5) * 3, { h1: i % 9 === 0 }),
  );
  const r = cut(blocks);
  for (const part of r.parts)
    assert.ok(
      part.reduce((s, k) => s + blocks[k].est, 0) <= 100,
      `这一篇超了：${part}`,
    );
});

test("packBlocks：单独一块超过预算时不切，报 oversize", () => {
  assert.deepEqual(cut([b(40), b(101)]), {
    parts: null,
    oversize: true,
    tooMany: false,
  });
});

test("packBlocks：超过篇数上限时报 tooMany；正好 8 篇可以", () => {
  const nine = Array.from({ length: 9 }, () => b(100));
  assert.deepEqual(cut(nine), { parts: null, oversize: false, tooMany: true });
  assert.equal(cut(nine.slice(0, 8)).parts.length, 8);
});
