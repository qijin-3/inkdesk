// 编辑器里的图片：拖入或粘贴图片文件（存进附件文件夹再插进正文）、把选中的图片复制到剪贴板
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const esbuild = require("esbuild");

let mod;
test.before(async () => {
  await esbuild.build({
    entryPoints: [path.join(__dirname, "..", "ui", "editor-images.js")],
    outfile: "/tmp/editor-images.test.cjs",
    format: "cjs",
    platform: "node",
    bundle: true,
  });
  mod = require("/tmp/editor-images.test.cjs");
});
const file = (name, type, bytes = [1, 2, 3]) =>
  new File([Uint8Array.from(bytes)], name, { type });

test("imageFilePayload：文件带本地路径（桌面端）只传路径，不去读字节；没有路径（网页版）读出字节", async () => {
  assert.deepEqual(
    await mod.imageFilePayload(file("a.png", "image/png", [7, 8]), () => "/tmp/a.png"),
    { filePath: "/tmp/a.png" },
  );
  assert.deepEqual(
    await mod.imageFilePayload(file("a.png", "image/png", [7, 8]), () => ""),
    { bytes: [7, 8], type: "image/png" },
  );
  assert.deepEqual(await mod.imageFilePayload(file("a.jpg", "image/jpeg", [9])), {
    bytes: [9],
    type: "image/jpeg",
  });
});

test("insertImageFiles：按拖入顺序一张一张存，存完一次插进正文；一张失败不挡其它，插完再报那一张的原因", async () => {
  const calls = [];
  const stored = [];
  const deps = {
    store: async (f) => {
      // 第一张故意慢一点：也不能被后面的抢先
      await new Promise((r) => setTimeout(r, f.name === "slow.png" ? 20 : 0));
      stored.push(f.name);
      if (f.name === "bad.png") throw Error("图片格式或大小不支持");
      return "inkasset://vault/" + f.name;
    },
    insert: async (srcs) => calls.push(["insert", ...srcs]),
  };
  await assert.rejects(
    () =>
      mod.insertImageFiles(
        [file("slow.png", "image/png"), file("bad.png", "image/png"), file("last.png", "image/png")],
        deps,
      ),
    /图片格式或大小不支持/,
  );
  assert.deepEqual(stored, ["slow.png", "bad.png", "last.png"], "一张存完再存下一张，文件名的时间戳才按顺序");
  assert.deepEqual(calls, [["insert", "inkasset://vault/slow.png", "inkasset://vault/last.png"]]);
});

test("insertImageFiles：全部存好时返回插进去的地址", async () => {
  assert.deepEqual(
    await mod.insertImageFiles([file("a.png", "image/png"), file("b.png", "image/png")], {
      store: async (f) => "inkasset://vault/" + f.name,
      insert: async () => {},
    }),
    ["inkasset://vault/a.png", "inkasset://vault/b.png"],
  );
});

test("insertImageFiles：全都存不了时不往正文里插，把第一张的原因抛出来", async () => {
  let inserted = 0;
  await assert.rejects(
    () =>
      mod.insertImageFiles([file("a.png", "image/png"), file("b.png", "image/png")], {
        store: async (f) => {
          throw Error(f.name + " 存不了");
        },
        insert: async () => {
          inserted++;
        },
      }),
    /a.png 存不了/,
  );
  assert.equal(inserted, 0);
});

test("insertImageFiles：通道返回空（用户取消了文件选择）就不插", async () => {
  let inserted = 0;
  assert.deepEqual(
    await mod.insertImageFiles([file("a.png", "image/png")], {
      store: async () => "",
      insert: async () => {
        inserted++;
      },
    }),
    [],
  );
  assert.equal(inserted, 0);
});

test("droppedImageFiles：只认有内容的图片文件，保持拖入顺序", () => {
  const files = [
    file("a.txt", "text/plain"),
    file("b.png", "image/png"),
    file("empty.png", "image/png", []),
    file("c.jpg", "image/jpeg"),
  ];
  assert.deepEqual(
    mod.droppedImageFiles({ files }).map((f) => f.name),
    ["b.png", "c.jpg"],
  );
  assert.deepEqual(mod.droppedImageFiles(undefined), []);
});

test("copyImage：把图片字节交给 copy 通道；只放图片不放文字和 HTML（外部应用优先取 HTML，会拿到打不开的本地地址）", async (t) => {
  const sent = [];
  const orig = global.fetch;
  t.after(() => {
    global.fetch = orig;
    delete global.window;
  });
  global.fetch = async (url) => {
    sent.push(["fetch", url]);
    return new Response(new Blob([Uint8Array.from([4, 5])], { type: "image/png" }));
  };
  const api = async (name, data) => sent.push([name, data]);
  await mod.copyImage("inkasset://vault/Attachment/a/f.png", { api });
  assert.deepEqual(sent, [
    ["fetch", "inkasset://vault/Attachment/a/f.png"],
    ["copy", { text: "", image: { bytes: Uint8Array.from([4, 5]), type: "image/png" } }],
  ]);
  // 网页版按网页地址取图
  global.window = { desk: { web: true } };
  sent.length = 0;
  await mod.copyImage("inkasset://vault/Attachment/a/f.png", { api });
  assert.equal(sent[0][1], "/api/asset/vault/Attachment/a/f.png");
  // 读出来不知道类型时按 PNG
  sent.length = 0;
  global.fetch = async () => new Response(new Blob([Uint8Array.from([6])]));
  await mod.copyImage("inkasset://vault/Attachment/a/f.png", { api });
  assert.deepEqual(sent, [["copy", { text: "", image: { bytes: Uint8Array.from([6]), type: "image/png" } }]]);
});

test("isLocalImageSrc：认桌面端的 inkasset 地址和网页版的 /api/asset/ 地址；外链图片不算", () => {
  assert.equal(mod.isLocalImageSrc("inkasset://vault/Attachment/a/f.png"), true);
  assert.equal(mod.isLocalImageSrc("/api/asset/vault/Attachment/a/f.png"), true);
  assert.equal(mod.isLocalImageSrc("https://example.com/a.png"), false);
  assert.equal(mod.isLocalImageSrc(""), false);
  assert.equal(mod.isLocalImageSrc(undefined), false);
});
