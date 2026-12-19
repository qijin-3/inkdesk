// 长文分篇：正文超过微信单篇 2 万字符时自动分篇，各成一条独立草稿。
// 分两段：先在页面里用真实的 DOM 检查分篇函数，再在真实窗口里走一遍推送。
// 只有微信接口是替身（在主进程里接管 api.weixin.qq.com 的请求），
// 编辑器、分篇、图片上传替换、逐条建草稿走的都是真实代码。
const { _electron: electron } = require("@playwright/test");
const assert = require("node:assert/strict");
const esbuild = require("esbuild");
const fs = require("node:fs"),
  os = require("node:os"),
  path = require("node:path");
const ACCOUNT = "Demo_AI";
const TITLE = "长文分篇";
const SECTIONS = 150;
// 三节里各放同一张正文配图。图片文件夹名带撇号（标题里有 ' 的文章都这样）：
// 以前地址在撇号处被截断，正文图被整张丢掉，只剩标题块图
const BODY_IMAGE = "Attachment/OpenAI's 图/file-20260101120000000.png";
const BODY_IMAGE_SECTIONS = [1, 75, 150];
// 每节一个二级标题（推送时画成图）加一段话，段落里带节号，方便核对各篇的先后
const BODY = Array.from(
  { length: SECTIONS },
  (_, i) =>
    `## 第 ${i + 1} 节\n\n${"这是用来把正文撑过两万字符的一段话。".repeat(2)}（第 ${i + 1} 节）\n${
      BODY_IMAGE_SECTIONS.includes(i + 1) ? `\n![[${BODY_IMAGE}]]\n` : ""
    }`,
).join("\n");
// 整篇是一个列表：列表是整块，切不开，单独一块超过上限
const HUGE_LIST = Array.from(
  { length: 400 },
  (_, i) => `- 第 ${i + 1} 条：${"这一条用来把列表撑过两万字符。".repeat(2)}\n`,
).join("");
// 九段互不相干的长段落，每两段就超上限，分完是九篇
const NINE_BLOCKS = Array.from(
  { length: 9 },
  (_, i) => `${"戊".repeat(12000)}（第 ${i + 1} 块）\n`,
).join("\n");
const STOP_OVERSIZE = "有一段内容本身超过 2 万字符（微信单篇上限），拆开后再推送";
const STOP_TOO_MANY = "正文太长，最多分成 8 篇，请拆开后分两次推送";
// 1×1 透明 PNG，当封面
const PNG_1PX = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
  "base64",
);
/** 在页面里逐项检查分篇函数；每项自己接住报错，跑完一起带回 */
const splitChecks = () => {
  const { splitWechatHTML: split } = window.WxSplit || {};
  const short = (v) => {
    const s = typeof v === "string" ? v : JSON.stringify(v);
    return s.length > 200 ? `${s.slice(0, 100)}…${s.slice(-100)}` : s;
  };
  const eq = (actual, expected, what) => {
    if (JSON.stringify(actual) !== JSON.stringify(expected))
      throw Error(`${what}：得到 ${short(actual)}，应为 ${short(expected)}`);
  };
  const ok = (value, what) => {
    if (!value) throw Error(`${what}：得到 ${short(value)}`);
  };
  // 外形和 publishHTMLInner 的输出一致：外层一个 section，段落带样式，标题是包在 section 里的图
  const open =
    '<section style="font-family:-apple-system;font-size:15px;line-height:1.75;color:#111;padding:8px;max-width:768px;">';
  const close = "</section>";
  const p = (text) => `<p style="margin:0 0 16px;">${text}</p>`;
  const heading = (alt, srcLength = 30) =>
    `<section style="margin:24px 0 12px;max-width:100%;"><img src="data:image/png;base64,${"A".repeat(srcLength)}" alt="${alt}" width="1125" style="width:100%;max-width:100%;height:auto;display:block;border:0;"></section>`;
  const NOTE = "（未完待续，见下一篇）";
  const text = (html) =>
    new DOMParser().parseFromString(html, "text/html").body.textContent;
  /** 除最后一篇外的每一篇：外层样式还在，末尾只有那一行提示 */
  const endsWithNote = (html, body) => {
    ok(html.startsWith(open + body), "这一篇的开头");
    const tail = html.slice((open + body).length);
    eq(html.endsWith(close), true, "这一篇要以外层 section 收尾");
    const note = tail.slice(0, -close.length);
    eq(text(note), NOTE, "末尾的提示");
    eq((html.match(/未完待续/g) || []).length, 1, "提示只出现一次");
  };
  const results = [];
  const check = (name, fn) => {
    try {
      fn();
      results.push({ name });
    } catch (e) {
      results.push({ name, error: String(e?.message || e) });
    }
  };
  check("不超过上限时原样返回一篇", () => {
    const html = open + p("甲".repeat(100)) + p("乙".repeat(100)) + close;
    eq(split(html), { htmls: [html], oversize: false, tooMany: false }, "结果");
  });
  check("画成图的标题带着很长的图片数据，按上传后的长度估，不算超限", () => {
    const html =
      open + p("甲".repeat(100)) + heading("一级标题", 40000) + close;
    const r = split(html);
    eq([r.oversize, r.tooMany], [false, false], "推不了的情况");
    eq(r.htmls, [html], "结果");
  });
  check("超过时切在一级标题前：新一篇以这个标题开头，内容不丢不重", () => {
    const a = p("甲".repeat(6000)),
      b = p("乙".repeat(6000)),
      h = heading("一级标题"),
      c = p("丙".repeat(6000)),
      d = p("丁".repeat(3000));
    const html = open + a + b + h + c + d + close;
    const r = split(html);
    eq([r.oversize, r.tooMany], [false, false], "推不了的情况");
    eq(r.htmls.length, 2, "篇数");
    endsWithNote(r.htmls[0], a + b);
    eq(r.htmls[1], open + h + c + d + close, "第二篇");
    eq(text(r.htmls.join("")).split(NOTE).join(""), text(html), "文字");
  });
  check("一级标题这一节放不下时退到二级标题前", () => {
    const a = p("甲".repeat(9000)),
      b = p("乙".repeat(9000)),
      c = p("丙".repeat(3000));
    const r = split(open + heading("一级标题") + a + heading("二级标题") + b + c + close);
    eq(r.htmls.length, 2, "篇数");
    endsWithNote(r.htmls[0], heading("一级标题") + a);
    eq(r.htmls[1], open + heading("二级标题") + b + c + close, "第二篇");
  });
  check("没有标题可切时切在两段之间", () => {
    const a = p("甲".repeat(7000)),
      b = p("乙".repeat(7000)),
      c = p("丙".repeat(7000));
    const r = split(open + a + b + c + close);
    eq(r.htmls.length, 2, "篇数");
    endsWithNote(r.htmls[0], a + b);
    eq(r.htmls[1], open + c + close, "第二篇");
  });
  check("单独一块超过上限时不切", () => {
    eq(
      split(open + p("甲".repeat(6000)) + p("乙".repeat(19900)) + close),
      { htmls: [], oversize: true, tooMany: false },
      "结果",
    );
  });
  check("分完超过 8 篇时不切", () => {
    const html = open + Array.from({ length: 9 }, (_, i) => p(`${i}${"戊".repeat(12000)}`)).join("") + close;
    eq(split(html), { htmls: [], oversize: false, tooMany: true }, "结果");
  });
  return results;
};
(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "inkdesk-wechat-split-ui-"));
  const vaultRoot = path.join(dir, "Content_OS");
  for (const s of ["00_Profile", "01_Topics", "02_Drafts", "03_Archive"])
    fs.mkdirSync(path.join(vaultRoot, ACCOUNT, s), { recursive: true });
  const drafts = path.join(vaultRoot, ACCOUNT, "02_Drafts");
  fs.writeFileSync(path.join(drafts, `${TITLE}.md`), BODY);
  fs.writeFileSync(path.join(drafts, "单段超限.md"), HUGE_LIST);
  fs.writeFileSync(path.join(drafts, "超过八篇.md"), NINE_BLOCKS);
  fs.writeFileSync(path.join(drafts, "短稿.md"), "短稿正文");
  const coverPath = path.join(dir, "cover.png");
  fs.writeFileSync(coverPath, PNG_1PX);
  fs.mkdirSync(path.join(vaultRoot, path.dirname(BODY_IMAGE)), {
    recursive: true,
  });
  fs.writeFileSync(path.join(vaultRoot, BODY_IMAGE), PNG_1PX);
  // 沙箱里的公众号配置是空的，这里给一份假的凭证，够走到微信接口
  fs.writeFileSync(
    path.join(dir, "workspace.json"),
    JSON.stringify({
      version: 2,
      vaultPath: vaultRoot,
      provider: "codex",
      wechat: { appId: "wx-test", appSecret: "secret", author: "测试", coverPath },
    }),
  );
  const env = { ...process.env, INKDESK_DATA: dir, INKDESK_VAULT: vaultRoot };
  delete env.ELECTRON_RUN_AS_NODE;
  const shots = process.env.INKDESK_UI_SHOTS;
  let app;
  try {
    app = await electron.launch({
      args: [path.resolve(__dirname, "..", "main.cjs")],
      env,
    });
    // 接管微信接口：记下每次请求，按接口回固定的结果
    await app.evaluate(() => {
      const real = globalThis.fetch;
      globalThis.wechatCalls = [];
      globalThis.fetch = async (url, init) => {
        const u = String(url);
        if (!u.startsWith("https://api.weixin.qq.com/")) return real(url, init);
        const media =
          init?.body && typeof init.body.get === "function"
            ? init.body.get("media")
            : null;
        globalThis.wechatCalls.push({
          url: u,
          body: media ? { name: media.name } : init?.body ? JSON.parse(init.body) : null,
        });
        const n = globalThis.wechatCalls.length;
        // 取令牌这一步可以切成「这台电脑的 IP 不在公众号白名单」
        if (u.includes("/cgi-bin/token"))
          return {
            json: async () =>
              globalThis.wechatTokenDenied
                ? {
                    errcode: 40164,
                    errmsg:
                      "invalid ip 203.0.113.10 ipv6 ::ffff:203.0.113.10, not in whitelist rid: 00000000-0000-4000-8000-000000000001",
                  }
                : { access_token: "tok", expires_in: 7200 },
          };
        if (u.includes("/media/uploadimg"))
          return { json: async () => ({ url: `https://mmbiz.qpic.cn/img/${n}` }) };
        if (u.includes("/material/add_material"))
          return { json: async () => ({ media_id: "thumb" }) };
        if (u.includes("/draft/add"))
          return { json: async () => ({ media_id: `mid-${n}` }) };
        return { json: async () => ({ errcode: 1, errmsg: "测试没打算调这个接口" }) };
      };
    });
    const w = await app.firstWindow();
    w.setDefaultTimeout(9000);
    const errors = [];
    w.on("pageerror", (e) => errors.push(e.message));
    // 1. 页面里的分篇函数：打包后放进页面，用真实的 DOM 检查
    const { outputFiles } = await esbuild.build({
      entryPoints: [path.resolve(__dirname, "..", "ui/wechat-split.js")],
      bundle: true,
      format: "iife",
      globalName: "WxSplit",
      write: false,
    });
    await w.evaluate(outputFiles[0].text);
    const checks = await w.evaluate(splitChecks);
    for (const c of checks) if (c.error) console.error(`  ✗ ${c.name}：${c.error}`);
    assert.deepEqual(
      checks.filter((c) => c.error),
      [],
      "页面里的分篇函数有没过的检查",
    );
    console.log(`分篇函数 ${checks.length} 项检查通过`);

    /** 等提示条里出现这段话 */
    const toastHas = (text, timeout = 20000) =>
      w.waitForFunction(
        (t) => (document.querySelector("#toast")?.textContent || "").includes(t),
        text,
        { timeout },
      );
    /** 从侧栏打开一篇草稿，进预览，点「推送到公众号」 */
    const pushDraft = async (title) => {
      // 侧栏草稿条目是 button.doc（见 ui/draft-projects.js），标题在里面的 span 里
      await w.locator("button.doc").filter({ hasText: title }).first().click();
      await w.waitForFunction(
        (t) => document.querySelector("#title")?.value === t,
        title,
      );
      await w.locator("#layout").click();
      await w.locator("#push-wechat").click();
    };
    const wechatCalls = () => app.evaluate(() => globalThis.wechatCalls);
    // 2. 推不了的长文：立刻提示，不向微信发任何请求
    for (const [title, reason] of [
      ["单段超限", STOP_OVERSIZE],
      ["超过八篇", STOP_TOO_MANY],
    ]) {
      await pushDraft(title);
      await toastHas(reason);
      assert.equal(await w.locator("#toast").textContent(), reason);
      assert.equal((await wechatCalls()).length, 0, `${title}：不该向微信发请求`);
      assert.equal(await w.locator("#push-wechat").isEnabled(), true, "按钮恢复可按");
    }
    console.log("推不了的长文：两种情况都只提示，没发请求");

    // 2b. 这台电脑的 IP 不在公众号白名单（40164）：提示说清是哪一步、要做什么，不带微信的英文原文；
    //     要照着它去公众平台改，所以比普通提示留得久
    await app.evaluate(() => {
      globalThis.wechatTokenDenied = true;
    });
    await pushDraft("短稿");
    await toastHas("IP 白名单");
    const denied = await w.locator("#toast").textContent();
    assert.equal(
      denied,
      "推送失败：这台电脑的公网 IP（203.0.113.10）不在公众号的 IP 白名单里。到微信公众平台，在 AppSecret 所在的那一页把它加进 IP 白名单，再推送一次。换了网络，公网 IP 会变。",
    );
    assert.doesNotMatch(denied, /invalid ip|not in whitelist|rid:/i);
    assert.equal(await w.locator("#push-wechat").isEnabled(), true, "按钮恢复可按");
    await w.waitForTimeout(5000);
    assert.equal(await w.locator("#toast.show").count(), 1, "推送失败的提示要多留一会儿");
    if (shots) {
      fs.mkdirSync(shots, { recursive: true });
      await w.screenshot({ path: path.join(shots, "wechat-push-ip-whitelist.png") });
    }
    await app.evaluate(() => {
      globalThis.wechatTokenDenied = false;
    });
    console.log("IP 不在公众号白名单：提示说清原因和下一步，不带英文原文");

    // 3. 长文：自动分篇，各成一条独立草稿
    await pushDraft(TITLE);
    await toastHas("已推送到草稿箱", 60000);
    const toast = await w.locator("#toast").textContent();
    const calls = await wechatCalls();
    const made = calls.filter((c) => c.url.includes("/draft/add")).map((c) => c.body.articles[0]);
    const images = calls.filter((c) => c.url.includes("/media/uploadimg")).length;
    const covers = calls.filter((c) => c.url.includes("/material/add_material")).length;
    console.log("提示条:", toast, "| 草稿", made.length, "条 | 正文图", images, "张 | 各篇长度", made.map((d) => d.content.length).join("/"));
    assert.ok(made.length >= 2 && made.length <= 8, "应当分成 2 到 8 条草稿");
    assert.deepEqual(
      made.map((d) => d.title),
      made.map((_, i) => `${TITLE}（${"一二三四五六七八"[i]}）`),
    );
    for (const d of made) {
      assert.ok(d.content.length <= 19500, "每条都不超过分篇预算");
      assert.match(d.content, /^<section style="font-family:/, "外层样式要包回去");
      assert.ok(d.content.endsWith("</section>"), "要以外层 section 收尾");
      assert.doesNotMatch(d.content, /data:image/, "正文里不该留 data URL");
      assert.equal(d.thumb_media_id, "thumb");
    }
    made.slice(0, -1).forEach((d) =>
      assert.match(d.content, /（未完待续，见下一篇）/),
    );
    assert.doesNotMatch(made.at(-1).content, /未完待续/);
    // 各篇按原文顺序：每一节的话都恰好出现在一篇里，节号一路递增
    const sections = made.flatMap((d) =>
      [...d.content.matchAll(/（第 (\d+) 节）/g)].map((m) => Number(m[1])),
    );
    assert.deepEqual(
      sections,
      Array.from({ length: SECTIONS }, (_, i) => i + 1),
    );
    assert.equal(
      made.reduce((s, d) => s + (d.content.match(/alt="二级标题"/g) || []).length, 0),
      SECTIONS,
      "每一节的标题图都恰好出现在一篇里",
    );
    // 除第一篇外各篇的摘要取自己的正文，所以摘要里的节号就是这一篇的起点
    const firstSection = made.map((d) => Number(/（第 (\d+) 节）/.exec(d.digest)?.[1]));
    assert.equal(firstSection[0], 1);
    assert.ok(firstSection.every((n, i) => i === 0 || n > firstSection[i - 1]), `节号没有递增：${firstSection}`);
    assert.equal(covers, 1, "封面只上传一次");
    // 正文配图：文件夹名带撇号，地址要在；同一张只传一次，三处都换成上传后的地址
    const bodyUploads = calls.filter(
      (c) => c.url.includes("/media/uploadimg") && c.body.name.startsWith("file-"),
    );
    assert.equal(bodyUploads.length, 1, "同一张正文配图只上传一次");
    const bodySrc = `src="https://mmbiz.qpic.cn/img/${calls.indexOf(bodyUploads[0]) + 1}"`;
    assert.equal(
      made.reduce((s, d) => s + d.content.split(bodySrc).length - 1, 0),
      BODY_IMAGE_SECTIONS.length,
      "每处正文配图都换成了上传后的地址",
    );
    for (const d of made)
      assert.doesNotMatch(d.content, /inkasset|OpenAI/, "正文里不该留本地地址");
    assert.equal(
      toast,
      `已推送到草稿箱「${TITLE}（一）」等 ${made.length} 条草稿（上传 ${images} 张图）`,
    );
    assert.deepEqual(errors, []);
    console.log("PASS wechat-split-ui: split function checks; long article split into independent drafts in order; unsplittable articles stop before any request; IP-not-in-whitelist (40164) explains what to do and stays readable");
  } finally {
    if (app) await app.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
