const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const Wechat = require("../core/wechat.cjs");

const core = (store = {}) => ({
  store,
  vault: null,
  data: "/tmp/x",
  wechatTokenCache: {},
});

test("publicWechatAccounts 跳过脏数据只吐快照", () => {
  const out = Wechat.publicWechatAccounts(
    core({ wechatAccounts: { a: { appId: "1", appSecret: "2", author: "n", coverPath: "c", extra: 1 }, b: null, c: "x" } }),
  );
  assert.deepEqual(out, { a: { appId: "1", appSecret: "2", author: "n", coverPath: "c" } });
});

test("wechatConfig 缺凭证抛错/回退全局", () => {
  assert.throws(() => Wechat.wechatConfig(core({})), /AppID/);
  const cfg = Wechat.wechatConfig(core({ wechat: { appId: " 1 ", appSecret: "2" } }));
  assert.equal(cfg.appId, "1");
});

test("wechatConfig 按账号读 wechatAccounts，无 account 不误用其它账号", () => {
  const store = {
    wechatAccounts: {
      Brand_AI: { appId: "wx-a", appSecret: "sec-a", author: "甲" },
    },
    wechat: {},
  };
  const cfg = Wechat.wechatConfig(core(store), "Brand_AI");
  assert.equal(cfg.appId, "wx-a");
  assert.equal(cfg.author, "甲");
  // 已发布预览曾漏传 account：应仍报缺凭证，而不是静默成功用错号
  assert.throws(() => Wechat.wechatConfig(core(store)), /AppID/);
  assert.throws(() => Wechat.wechatConfig(core(store), ""), /AppID/);
});

test("wechatTokenBucket 同 appId 同桶", () => {
  const c = core({});
  assert.equal(Wechat.wechatTokenBucket(c, "a"), Wechat.wechatTokenBucket(c, "a"));
});

test("loadWechatImageBuffer data URL 解析；非法输入为 null", () => {
  const tiny = "data:image/png;base64," + Buffer.from("hi").toString("base64");
  const r = Wechat.loadWechatImageBuffer(core({}), tiny);
  assert.equal(r.name, "block.png");
  assert.equal(r.buf.toString(), "hi");
  assert.equal(Wechat.loadWechatImageBuffer(core({}), "data:image/png;base64,"), null);
  assert.equal(Wechat.loadWechatImageBuffer(core({}), null), null);
  assert.equal(Wechat.loadWechatImageBuffer(core({}), "https://x/y.png"), null);
});

test("resolveWechatImageSrc 非法输入给 null", () => {
  const c = core({});
  assert.equal(Wechat.resolveWechatImageSrc(c, ""), null);
  assert.equal(Wechat.resolveWechatImageSrc(c, "notaurl"), null);
});

test("pushWechatDraft 超 2 万字符时错误带上当前长度", async (t) => {
  const wechatMp = require("../wechat-mp.cjs");
  const orig = {
    getAccessToken: wechatMp.getAccessToken,
    uploadContentImage: wechatMp.uploadContentImage,
    uploadPermanentImage: wechatMp.uploadPermanentImage,
    addDraft: wechatMp.addDraft,
  };
  // 断言失败也要把替身换回去，否则会连累后面的测试
  t.after(() => Object.assign(wechatMp, orig));
  wechatMp.getAccessToken = async () => "tok";
  wechatMp.uploadContentImage = async () => "https://mmbiz.qpic.cn/x/0";
  wechatMp.uploadPermanentImage = async () => "thumb";
  wechatMp.addDraft = async () => "mid";
  const c = core({
    wechat: { appId: "wx", appSecret: "sec", coverPath: "/tmp/no-cover" },
  });
  const html = `<p>${"字".repeat(20001)}</p>`;
  await assert.rejects(
    () => Wechat.pushWechatDraft(c, { title: "t", htmls: [html] }),
    /正文 HTML 超过 2 万字符（当前 200\d{2}）/,
  );
});

test("pushWechatDraft 上传块图后正文不含 data URL 且低于长度上限", async () => {
  const wechatMp = require("../wechat-mp.cjs");
  const orig = {
    getAccessToken: wechatMp.getAccessToken,
    uploadContentImage: wechatMp.uploadContentImage,
    uploadPermanentImage: wechatMp.uploadPermanentImage,
    addDraft: wechatMp.addDraft,
    readImageForUpload: wechatMp.readImageForUpload,
  };
  const coverPath = path.join(os.tmpdir(), `inkdesk-cover-${process.pid}.png`);
  fs.writeFileSync(coverPath, Buffer.from("cover"));
  let uploaded = 0;
  let draft = null;
  wechatMp.getAccessToken = async () => "tok";
  wechatMp.uploadContentImage = async () =>
    `https://mmbiz.qpic.cn/block/${++uploaded}.png`;
  wechatMp.uploadPermanentImage = async () => "thumb";
  wechatMp.readImageForUpload = () => ({
    buf: Buffer.from("cover"),
    name: "cover.png",
  });
  wechatMp.addDraft = async (_token, article) => {
    draft = article;
    return "mid";
  };
  try {
    const html = `<section>${["一级标题", "二级标题", "引用"]
      .map((alt, i) => {
        const src =
          "data:image/png;base64," +
          Buffer.from(`block-image-${i}`).toString("base64");
        return `<img src="${src}" alt="${alt}">`;
      })
      .join("")}</section>`;
    const result = await Wechat.pushWechatDraft(
      core({
        wechat: {
          appId: "wx",
          appSecret: "sec",
          coverPath,
        },
      }),
      { title: "t", htmls: [html] },
    );
    assert.equal(uploaded, 3);
    assert.equal(result.imageCount, 3);
    assert.ok(draft.content.length < 20000);
    assert.doesNotMatch(draft.content, /data:image/);
    assert.equal(
      (draft.content.match(/https:\/\/mmbiz\.qpic\.cn\/block\//g) || []).length,
      3,
    );
  } finally {
    Object.assign(wechatMp, orig);
    fs.unlinkSync(coverPath);
  }
});

/** 替身 fetch：记下请求地址和表单里的文件，按 replies 依次回应 */
async function stubWechatFetch(calls, replies) {
  const orig = global.fetch;
  let i = 0;
  global.fetch = async (url, init) => {
    const media = init.body.get("media");
    calls.push({
      url: String(url),
      method: init.method,
      name: media.name,
      type: media.type,
      bytes: Buffer.from(await media.arrayBuffer()),
    });
    return { json: async () => replies[i++ % replies.length] };
  };
  return () => {
    global.fetch = orig;
  };
}

test("uploadContentGif 走永久素材接口，表单里是 GIF 原始字节", async () => {
  const wechatMp = require("../wechat-mp.cjs");
  const calls = [];
  const restore = await stubWechatFetch(calls, [
    { media_id: "MID", url: "https://mmbiz.qpic.cn/gif/0" },
  ]);
  try {
    const gif = Buffer.from("GIF89a-original-bytes");
    const url = await wechatMp.uploadContentGif("tok", gif, "block.gif");
    assert.equal(url, "https://mmbiz.qpic.cn/gif/0");
    assert.equal(calls.length, 1);
    assert.match(
      calls[0].url,
      /^https:\/\/api\.weixin\.qq\.com\/cgi-bin\/material\/add_material\?access_token=tok&type=image$/,
    );
    assert.equal(calls[0].method, "POST");
    assert.equal(calls[0].name, "block.gif");
    assert.equal(calls[0].type, "image/gif");
    assert.deepEqual(calls[0].bytes, gif);
  } finally {
    restore();
  }
});

test("uploadContentGif：接口报错或缺 url 时抛错（界面会显示原因）", async () => {
  const wechatMp = require("../wechat-mp.cjs");
  const calls = [];
  const restore = await stubWechatFetch(calls, [
    { errcode: 45001, errmsg: "media size out of limit" },
    { media_id: "MID" },
  ]);
  try {
    await assert.rejects(
      () => wechatMp.uploadContentGif("tok", Buffer.from("gif"), "a.gif"),
      /微信接口错误 45001：media size out of limit/,
    );
    await assert.rejects(
      () => wechatMp.uploadContentGif("tok", Buffer.from("gif"), "a.gif"),
      /动图上传未返回 url/,
    );
  } finally {
    restore();
  }
});

test("取 access_token 时这台电脑的 IP 不在公众号白名单（40164）：报错说清要做什么，不带微信的英文原文", async (t) => {
  const wechatMp = require("../wechat-mp.cjs");
  const replies = [
    {
      errcode: 40164,
      errmsg:
        "invalid ip 203.0.113.10 ipv6 ::ffff:203.0.113.10, not in whitelist rid: 00000000-0000-4000-8000-000000000001",
    },
    { errcode: 40164, errmsg: "invalid ip, not in whitelist" },
  ];
  const orig = global.fetch;
  global.fetch = async () => ({ json: async () => replies.shift() });
  // 微信的原话（带 rid）只进主进程的控制台
  const logged = [];
  const spy = t.mock.method(console, "error", (...xs) =>
    logged.push(xs.map(String).join(" ")),
  );
  try {
    await assert.rejects(
      () => wechatMp.getAccessToken("wxid", "secret", {}),
      {
        message:
          "这台电脑的公网 IP（203.0.113.10）不在公众号的 IP 白名单里。到微信公众平台，在 AppSecret 所在的那一页把它加进 IP 白名单，再推送一次。换了网络，公网 IP 会变。",
      },
    );
    // 认不出 IP 时也说要做什么
    await assert.rejects(() => wechatMp.getAccessToken("wxid", "secret", {}), {
      message:
        "这台电脑的公网 IP 不在公众号的 IP 白名单里。到微信公众平台，在 AppSecret 所在的那一页查看并补上 IP 白名单，再推送一次。换了网络，公网 IP 会变。",
    });
  } finally {
    spy.mock.restore();
    global.fetch = orig;
  }
  assert.equal(logged.length, 2);
  assert.match(logged[0], /40164[\s\S]*rid: 00000000-0000-4000-8000-000000000001/);
});

test("uploadContentImage 仍走正文图片接口，uploadPermanentImage 仍取 media_id（特征测试）", async () => {
  const wechatMp = require("../wechat-mp.cjs");
  const calls = [];
  const restore = await stubWechatFetch(calls, [
    { media_id: "MID", url: "https://mmbiz.qpic.cn/x/0" },
  ]);
  try {
    assert.equal(
      await wechatMp.uploadContentImage("tok", Buffer.from("png"), "a.png"),
      "https://mmbiz.qpic.cn/x/0",
    );
    assert.equal(
      await wechatMp.uploadPermanentImage("tok", Buffer.from("jpg"), "a.jpg"),
      "MID",
    );
    assert.match(
      calls[0].url,
      /^https:\/\/api\.weixin\.qq\.com\/cgi-bin\/media\/uploadimg\?access_token=tok$/,
    );
    assert.match(
      calls[1].url,
      /cgi-bin\/material\/add_material\?access_token=tok&type=image$/,
    );
    assert.deepEqual(
      calls.map((c) => [c.name, c.type]),
      [
        ["a.png", "image/png"],
        ["a.jpg", "image/jpeg"],
      ],
    );
  } finally {
    restore();
  }
});

test("loadWechatImageBuffer：动图原样返回并标记 gif，不压成 JPEG", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "inkdesk-wxgif-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  // 1–10 MB 之间的动图：以前按 1 MB 上限压成 JPEG，现在原样
  const big = path.join(dir, "big.gif");
  fs.writeFileSync(big, Buffer.alloc(2 * 1024 * 1024, 0x47));
  const r = Wechat.loadWechatImageBuffer(core({}), big);
  assert.equal(r.gif, true);
  assert.equal(r.name, "big.gif");
  assert.equal(r.buf.length, 2 * 1024 * 1024);
  assert.equal(r.filePath, big);
  // 粘贴进来的动图（data URL）
  const pasted =
    "data:image/gif;base64," + Buffer.from("GIF89a-body").toString("base64");
  const p = Wechat.loadWechatImageBuffer(core({}), pasted);
  assert.equal(p.gif, true);
  assert.equal(p.name, "block.gif");
  // 普通图片不带 gif 标记
  const png = "data:image/png;base64," + Buffer.from("hi").toString("base64");
  assert.equal(Wechat.loadWechatImageBuffer(core({}), png).gif, undefined);
});

test("loadWechatImageBuffer：超过 10 MB 的动图直接报错，不压成静态图", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "inkdesk-wxgif-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const { GIF_MAX_BYTES } = require("../vault.cjs");
  const over = path.join(dir, "over.gif");
  fs.writeFileSync(over, Buffer.alloc(GIF_MAX_BYTES + 1));
  assert.throws(
    () => Wechat.loadWechatImageBuffer(core({}), over),
    /正文里的动图超过 10 MB，请压缩后重新插入/,
  );
  const pasted =
    "data:image/gif;base64," +
    Buffer.alloc(GIF_MAX_BYTES + 1).toString("base64");
  assert.throws(
    () => Wechat.loadWechatImageBuffer(core({}), pasted),
    /正文里的动图超过 10 MB，请压缩后重新插入/,
  );
});

/** 推送用的替身：盖掉所有联网函数，记下调用了哪个接口 */
function stubPush(dir) {
  const wechatMp = require("../wechat-mp.cjs");
  const orig = Object.fromEntries(
    Object.keys(wechatMp).map((k) => [k, wechatMp[k]]),
  );
  const calls = { token: 0, gif: [], image: [], drafts: [] };
  const coverPath = path.join(dir, "cover.png");
  fs.writeFileSync(coverPath, Buffer.from("cover"));
  wechatMp.getAccessToken = async () => {
    calls.token++;
    return "tok";
  };
  wechatMp.uploadContentGif = async (_t, buf, name) => {
    calls.gif.push([Buffer.from(buf).toString(), name]);
    return `https://mmbiz.qpic.cn/gif/${calls.gif.length}`;
  };
  wechatMp.uploadContentImage = async (_t, buf, name) => {
    calls.image.push([Buffer.from(buf).toString(), name]);
    return `https://mmbiz.qpic.cn/img/${calls.image.length}`;
  };
  wechatMp.uploadPermanentImage = async () => "thumb";
  wechatMp.readImageForUpload = () => ({
    buf: Buffer.from("cover"),
    name: "cover.png",
  });
  wechatMp.addDraft = async (_t, article) => {
    calls.drafts.push(article);
    return `mid-${calls.drafts.length}`;
  };
  return {
    calls,
    core: Object.assign(
      core({ wechat: { appId: "wx", appSecret: "sec", coverPath } }),
      { vaultAsset: (id) => path.join(dir, decodeURIComponent(id)) },
    ),
    restore: () => {
      for (const [k, v] of Object.entries(orig)) wechatMp[k] = v;
    },
  };
}

test("pushWechatDraft：动图走永久素材接口并计入 gifCount，其他图仍走正文图片接口", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "inkdesk-wxpush-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const s = stubPush(dir);
  try {
    fs.writeFileSync(path.join(dir, "one.gif"), Buffer.from("GIF-ONE"));
    const png = "data:image/png;base64," + Buffer.from("PNG").toString("base64");
    const html = `<p><img src="inkasset://vault/one.gif"><img src="${png}"></p>`;
    const result = await Wechat.pushWechatDraft(s.core, { title: "t", htmls: [html] });
    assert.deepEqual(s.calls.gif, [["GIF-ONE", "one.gif"]]);
    assert.deepEqual(s.calls.image, [["PNG", "block.png"]]);
    assert.equal(result.imageCount, 2);
    assert.equal(result.gifCount, 1);
    assert.equal(
      s.calls.drafts[0].content,
      '<p><img src="https://mmbiz.qpic.cn/gif/1"><img src="https://mmbiz.qpic.cn/img/1"></p>',
    );
  } finally {
    s.restore();
  }
});

test("pushWechatDraft：遇到超过 10 MB 的动图时整次推送失败，不上传、不建草稿", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "inkdesk-wxpush-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const { GIF_MAX_BYTES } = require("../vault.cjs");
  const s = stubPush(dir);
  try {
    fs.writeFileSync(path.join(dir, "ok.gif"), Buffer.from("GIF-OK"));
    fs.writeFileSync(path.join(dir, "over.gif"), Buffer.alloc(GIF_MAX_BYTES + 1));
    const html =
      '<p><img src="inkasset://vault/ok.gif"><img src="inkasset://vault/over.gif"></p>';
    await assert.rejects(
      () => Wechat.pushWechatDraft(s.core, { title: "t", htmls: [html] }),
      /正文里的动图超过 10 MB，请压缩后重新插入/,
    );
    assert.deepEqual(s.calls.gif, [], "先读完所有图片，超限就不开始上传");
    assert.deepEqual(s.calls.image, []);
    assert.equal(s.calls.token, 0, "连取访问凭证的请求都不发");
    assert.deepEqual(s.calls.drafts, []);
  } finally {
    s.restore();
  }
});

test("pushWechatDraft：动图上传失败时退回静态图，推送照常完成并计入 gifFailed", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "inkdesk-wxpush-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const s = stubPush(dir);
  const wechatMp = require("../wechat-mp.cjs");
  const logged = [];
  const prevError = console.error;
  console.error = (...xs) => logged.push(xs.map(String).join(" "));
  try {
    wechatMp.uploadContentGif = async () => {
      throw Error("微信接口错误 45001：media size out of limit");
    };
    fs.writeFileSync(path.join(dir, "one.gif"), Buffer.from("GIF-ONE"));
    const png = "data:image/png;base64," + Buffer.from("PNG").toString("base64");
    const html = `<p><img src="inkasset://vault/one.gif"><img src="${png}"></p>`;
    const result = await Wechat.pushWechatDraft(s.core, { title: "t", htmls: [html] });
    // 这张动图不到 1 MB：退回后原样走正文图片接口，和 0.3.3 的做法相同
    assert.deepEqual(s.calls.image, [
      ["GIF-ONE", "one.gif"],
      ["PNG", "block.png"],
    ]);
    assert.equal(result.imageCount, 2);
    assert.equal(result.gifCount, 0);
    assert.equal(result.gifFailed, 1);
    assert.equal(s.calls.drafts.length, 1, "草稿照常创建");
    assert.ok(logged.some((line) => /45001/.test(line)), "原因写进日志");
  } finally {
    console.error = prevError;
    s.restore();
  }
});

test("pushWechatDraft：长文分成的两篇各成一条独立草稿，顺序、篇名、摘要、封面都对", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "inkdesk-wxpush-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const s = stubPush(dir);
  const wechatMp = require("../wechat-mp.cjs");
  const stubCover = wechatMp.uploadPermanentImage;
  let covers = 0;
  wechatMp.uploadPermanentImage = async (...a) => {
    covers++;
    return stubCover(...a);
  };
  try {
    const png = "data:image/png;base64," + Buffer.from("PNG").toString("base64");
    const result = await Wechat.pushWechatDraft(s.core, {
      title: "长文",
      digest: "用户写的摘要",
      htmls: [`<p>第一篇<img src="${png}"></p>`, `<p>第二篇<img src="${png}"></p>`],
    });
    assert.deepEqual(
      s.calls.drafts.map((d) => d.title),
      ["长文（一）", "长文（二）"],
    );
    // 第一篇用用户写的摘要，其余各篇取自己的正文
    assert.equal(s.calls.drafts[0].digest, "用户写的摘要");
    assert.equal(s.calls.drafts[1].digest, "第二篇");
    assert.deepEqual(
      s.calls.drafts.map((d) => d.thumb_media_id),
      ["thumb", "thumb"],
    );
    assert.equal(covers, 1, "封面只上传一次");
    assert.equal(s.calls.image.length, 1, "同一张图只上传一次");
    for (const d of s.calls.drafts)
      assert.match(d.content, /mmbiz\.qpic\.cn\/img\/1/);
    assert.deepEqual(result.media_ids, ["mid-1", "mid-2"]);
    assert.equal(result.partCount, 2);
  } finally {
    s.restore();
  }
});

test("pushWechatDraft：正好 2 万字符也超，微信要求的是少于 2 万", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "inkdesk-wxpush-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const s = stubPush(dir);
  try {
    const html = `<p>${"字".repeat(19993)}</p>`;
    assert.equal(html.length, 20000);
    await assert.rejects(
      () => Wechat.pushWechatDraft(s.core, { title: "t", htmls: [html] }),
      /正文 HTML 超过 2 万字符（当前 20000）/,
    );
    assert.deepEqual(s.calls.drafts, []);
  } finally {
    s.restore();
  }
});

test("pushWechatDraft：上传后某一篇超过 2 万字符时报第几篇", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "inkdesk-wxpush-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const s = stubPush(dir);
  try {
    await assert.rejects(
      () =>
        Wechat.pushWechatDraft(s.core, {
          title: "t",
          htmls: ["<p>短</p>", `<p>${"字".repeat(20010)}</p>`],
        }),
      /第 2 篇正文 HTML 超过 2 万字符（当前 200\d{2}）/,
    );
    assert.deepEqual(s.calls.drafts, [], "长度不对就不建草稿");
  } finally {
    s.restore();
  }
});

test("pushWechatDraft：分篇超过 8 篇时不发任何请求", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "inkdesk-wxpush-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const s = stubPush(dir);
  try {
    await assert.rejects(
      () =>
        Wechat.pushWechatDraft(s.core, {
          title: "t",
          htmls: Array.from({ length: 9 }, () => "<p>字</p>"),
        }),
      /正文太长，最多分成 8 篇，请拆开后分两次推送/,
    );
    assert.equal(s.calls.token, 0);
  } finally {
    s.restore();
  }
});

test("pushWechatDraft：第二条草稿没建成时说清第一条已在草稿箱里", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "inkdesk-wxpush-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const s = stubPush(dir);
  const wechatMp = require("../wechat-mp.cjs");
  const stubDraft = wechatMp.addDraft;
  wechatMp.addDraft = async (...a) => {
    if (s.calls.drafts.length === 1)
      throw Error("微信接口错误 45009：api freq out of limit");
    return stubDraft(...a);
  };
  try {
    await assert.rejects(
      () =>
        Wechat.pushWechatDraft(s.core, {
          title: "长文",
          htmls: ["<p>一</p>", "<p>二</p>"],
        }),
      /第 2 条草稿没建成（微信接口错误 45009：api freq out of limit）；第 1 条已在草稿箱里，再推之前请先删掉它/,
    );
  } finally {
    s.restore();
  }
});

test("pushWechatDraft：图片地址里带撇号（标题里有 '）时整张上传、整张替换，不丢图", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "inkdesk-wxpush-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const s = stubPush(dir);
  try {
    fs.mkdirSync(path.join(dir, "Attachment", "OpenAI's 新模型"), {
      recursive: true,
    });
    fs.writeFileSync(
      path.join(dir, "Attachment", "OpenAI's 新模型", "file-1.png"),
      Buffer.from("PNG-A"),
    );
    // 0.3.7 及以前存下来的地址：encodeURIComponent 不转义撇号。
    // 以前正则在撇号处截断，路径找不到，这张图被当成「无法解析」悄悄删掉
    const src =
      "inkasset://vault/" +
      encodeURIComponent("Attachment/OpenAI's 新模型/file-1.png");
    const html = `<p><img src="${src}"></p>`;
    const result = await Wechat.pushWechatDraft(s.core, { title: "t", htmls: [html] });
    assert.equal(s.calls.image.length, 1, "这张图要上传");
    assert.equal(result.imageCount, 1);
    assert.equal(
      s.calls.drafts[0].content,
      '<p><img src="https://mmbiz.qpic.cn/img/1"></p>',
    );
  } finally {
    s.restore();
  }
});

test("pushWechatDraft：没有正文时报正文为空", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "inkdesk-wxpush-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const s = stubPush(dir);
  try {
    for (const payload of [{ title: "t" }, { title: "t", htmls: [] }])
      await assert.rejects(
        () => Wechat.pushWechatDraft(s.core, payload),
        /正文为空/,
      );
    assert.equal(s.calls.token, 0);
  } finally {
    s.restore();
  }
});
