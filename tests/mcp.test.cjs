// MCP 本机连接：协议（握手、发现、清单、通知、错误）、五个工具、本机监听的规则、设置存盘、事件转发
const test = require("node:test"),
  assert = require("node:assert/strict"),
  fs = require("node:fs"),
  os = require("node:os"),
  path = require("node:path");
const http = require("node:http");
const { Vault } = require("../vault.cjs");
const { DeskCore } = require("../desk-core.cjs");
const Mcp = require("../core/mcp.cjs");
const McpServer = require("../core/mcp-server.cjs");
const { addDays, localDate } = require("../calendar.cjs");

const TOKEN = "a".repeat(64);

/** 两个账号：Demo_AI（小红书）有两篇已发布、一篇已排期的草稿；Demo_B 是 X 账号 */
function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ink-mcp-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const vault = new Vault(root);
  vault.createAccount("Demo_AI");
  vault.createAccount("Demo_B", { mode: "x" });
  const put = (rel, text) => {
    fs.mkdirSync(path.dirname(vault.p(rel)), { recursive: true });
    fs.writeFileSync(vault.p(rel), text);
  };
  put(
    "Demo_AI/03_Archive/早文.md",
    "---\n发布时间: 2026-01-05\n观看量: 100\n点赞: 9\n分组: 睡姿\n---\n早文正文\n![[图.png]]\n",
  );
  put(
    "Demo_AI/03_Archive/晚文.md",
    "---\n发布时间: 2026-03-08\n观看量: 300\n收藏: 7\n涨粉: 2\n所用结构: 总分总\n---\n晚文正文",
  );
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
    // 和真实的 publicState 一样带上 mcp：开关要回整份状态给页面
    publicState() {
      return { ...this.store, mcp: Mcp.savedConfig(this.mcp) };
    },
    onMcpChange: null,
    mcp: Mcp.initRuntime({ token: TOKEN }),
  };
  vault.saveDoc({
    id: "s1",
    title: "已排的稿",
    account: "Demo_AI",
    body: "x",
    publishAt: addDays(localDate(), 3),
    conversations: [],
    snapshots: [],
  });
  core.reload();
  return core;
}
const call = (core, message, ctx) => Mcp.handle(core, message, ctx);
const req = (id, method, params) => ({ jsonrpc: "2.0", id, method, params });
/** 调一个工具，直接取 result */
const run = (core, name, args, ctx) =>
  call(core, req(9, "tools/call", { name, arguments: args }), ctx).result;

test("握手：回客户端支持的版本，否则回最新的；带上服务信息和说明", (t) => {
  const core = fixture(t);
  const r = call(
    core,
    req(1, "initialize", {
      protocolVersion: "2025-06-18",
      clientInfo: { name: "zcode", version: "1" },
    }),
  );
  assert.equal(r.jsonrpc, "2.0");
  assert.equal(r.id, 1);
  assert.equal(r.result.protocolVersion, "2025-06-18");
  assert.deepEqual(r.result.capabilities, { tools: { listChanged: false } });
  assert.equal(r.result.serverInfo.name, "aster");
  assert.match(r.result.instructions, /不会发布/);
  assert.equal(
    call(core, req(2, "initialize", { protocolVersion: "2026-07-28" }))
      .result.protocolVersion,
    "2025-11-25",
  );
});

test("server/discover：如实列出支持的旧版本，新版客户端据此退回握手", (t) => {
  const r = call(fixture(t), req(1, "server/discover", {}));
  assert.equal(r.result.resultType, "complete");
  assert.deepEqual(r.result.supportedVersions, [
    "2025-11-25",
    "2025-06-18",
    "2025-03-26",
  ]);
  assert.deepEqual(r.result.capabilities, { tools: {} });
  assert.equal(
    r.result._meta["io.modelcontextprotocol/serverInfo"].name,
    "aster",
  );
  assert.equal(r.result.ttlMs, 0);
  assert.equal(r.result.cacheScope, "private");
});

test("通知和回执不回内容；ping、资源、提示词照常回答", (t) => {
  const core = fixture(t);
  assert.equal(
    call(core, { jsonrpc: "2.0", method: "notifications/initialized" }),
    null,
  );
  assert.equal(call(core, { jsonrpc: "2.0", id: 7, result: {} }), null);
  assert.deepEqual(call(core, req(1, "ping")).result, {});
  assert.deepEqual(call(core, req(2, "resources/list")).result, {
    resources: [],
  });
  assert.deepEqual(call(core, req(3, "prompts/list")).result, {
    prompts: [],
  });
});

test("未知方法是 -32601；调用不存在的工具是 -32602；两者都不记调用", (t) => {
  const core = fixture(t);
  assert.equal(call(core, req(1, "nope/method")).error.code, -32601);
  assert.equal(
    call(core, req(2, "tools/call", { name: "delete_everything" })).error
      .code,
    -32602,
  );
  assert.equal(core.mcp.audit.length, 0);
});

test("会话 id 里带着客户端名字；认不出或过期的返回空串", () => {
  const sid = Mcp.makeSession("ZCode");
  assert.match(sid, /^c[A-Za-z0-9_-]+$/);
  assert.equal(Mcp.sessionClient(sid), "ZCode");
  assert.equal(Mcp.sessionClient("cgarbage"), "");
  assert.equal(Mcp.sessionClient("zzz"), "");
  assert.equal(
    Mcp.sessionClient(
      "c" +
        Buffer.from(
          JSON.stringify({ c: "旧的", t: Date.now() - 13 * 3600 * 1000 }),
        ).toString("base64url"),
    ),
    "",
  );
});

test("客户端自报的名字转成给用户看的叫法，去掉控制字符、限长", () => {
  assert.equal(Mcp.clientLabel({ name: "claude-code" }), "Claude Code");
  assert.equal(Mcp.clientLabel({ name: "zcode" }), "ZCode");
  assert.equal(Mcp.clientLabel({ name: "" }), "AI 助手");
  assert.equal(Mcp.clientLabel(undefined), "AI 助手");
  assert.equal(Mcp.clientLabel({ name: "constructor" }), "constructor");
  assert.equal(
    Mcp.clientLabel({ name: "怪\u0000名字".repeat(20) }).length,
    40,
  );
});

test("运行期状态：老设置缺项时补默认值，令牌不合规时重新生成", () => {
  const fresh = Mcp.initRuntime(undefined);
  assert.equal(fresh.enabled, false);
  assert.equal(fresh.port, 3847);
  assert.match(fresh.token, /^[a-f0-9]{64}$/);
  const saved = Mcp.initRuntime({ enabled: true, port: 4000, token: TOKEN });
  assert.equal(saved.enabled, true);
  assert.equal(saved.port, 4000);
  assert.equal(saved.token, TOKEN);
  assert.equal(Mcp.initRuntime({ port: 80 }).port, 3847);
  assert.deepEqual(Mcp.savedConfig(saved), {
    enabled: true,
    port: 4000,
    token: TOKEN,
  });
  assert.notEqual(Mcp.newToken(), Mcp.newToken());
});

test("工具清单里有 list_accounts，标了只读", (t) => {
  const tool = call(fixture(t), req(1, "tools/list")).result.tools.find(
    (x) => x.name === "list_accounts",
  );
  assert.ok(tool);
  assert.equal(tool.annotations.readOnlyHint, true);
  assert.equal(tool.inputSchema.type, "object");
});

test("list_accounts：账号、今天的日期、计数", (t) => {
  const r = run(fixture(t), "list_accounts", {});
  assert.equal(r.isError, undefined);
  const data = r.structuredContent;
  assert.equal(data.today, localDate());
  const ai = data.accounts.find((a) => a.id === "Demo_AI");
  assert.equal(ai.platform, "xhs");
  assert.equal(ai.published, 2);
  assert.equal(ai.scheduled, 1);
  assert.equal(ai.drafts, 1);
  assert.equal(ai.wechat_public_account, false);
  assert.equal(
    data.accounts.find((a) => a.id === "Demo_B").platform,
    "x",
  );
  assert.equal(
    JSON.parse(r.content[0].text).today,
    data.today,
    "文本内容和结构化内容一致",
  );
});

test("工具清单：四个读取工具排在前面，都标了只读", (t) => {
  const tools = call(fixture(t), req(1, "tools/list")).result.tools;
  assert.deepEqual(
    tools.map((x) => x.name).slice(0, 4),
    ["list_accounts", "list_published", "get_article", "list_scheduled"],
  );
  for (const name of ["list_published", "get_article", "list_scheduled"])
    assert.equal(
      tools.find((x) => x.name === name).annotations.readOnlyHint,
      true,
      name,
    );
});

test("list_published：从新到旧、带数据、按日期筛、分页", (t) => {
  const core = fixture(t);
  const data = (args) => run(core, "list_published", args).structuredContent;
  const all = data({ account: "Demo_AI" });
  assert.equal(all.account, "Demo_AI");
  assert.equal(all.total, 2);
  assert.deepEqual(
    all.articles.map((a) => a.title),
    ["晚文", "早文"],
  );
  assert.equal(all.articles[0].path, "Demo_AI/03_Archive/晚文.md");
  assert.equal(all.articles[0].published_at, "2026-03-08");
  assert.deepEqual(all.articles[0].metrics, {
    views: 300,
    favorites: 7,
    followers_gained: 2,
  });
  assert.equal(all.articles[0].group, undefined);
  assert.deepEqual(all.articles[1].metrics, { views: 100, likes: 9 });
  assert.equal(all.articles[1].group, "睡姿");
  assert.equal(all.next_cursor, null);
  assert.match(all.note, /不是实时抓取/);
  const page = data({ account: "Demo_AI", limit: 1 });
  assert.equal(page.articles.length, 1);
  assert.ok(page.next_cursor);
  const next = data({
    account: "Demo_AI",
    limit: 1,
    cursor: page.next_cursor,
  });
  assert.equal(next.articles[0].title, "早文");
  assert.equal(next.next_cursor, null);
  assert.deepEqual(
    data({ account: "Demo_AI", from: "2026-02-01" }).articles.map(
      (a) => a.title,
    ),
    ["晚文"],
  );
  assert.deepEqual(
    data({
      account: "Demo_AI",
      from: "2026-01-01",
      to: "2026-01-31",
    }).articles.map((a) => a.title),
    ["早文"],
  );
  assert.deepEqual(data({ account: "Demo_B" }).articles, []);
});

test("list_published 的参数不对是工具错误，带下一步", (t) => {
  const core = fixture(t);
  const bad = (args) => run(core, "list_published", args);
  assert.equal(bad({}).isError, true);
  assert.match(bad({}).content[0].text, /缺少 account/);
  assert.match(
    bad({ account: "Nope" }).content[0].text,
    /可用账号：.*Demo_AI/,
  );
  assert.match(
    bad({ account: "Demo_AI", from: "昨天" }).content[0].text,
    /from 要写成/,
  );
  assert.match(
    bad({ account: "Demo_AI", from: "2026-05-01", to: "2026-01-01" })
      .content[0].text,
    /from 不能晚于 to/,
  );
  assert.match(
    bad({ account: "Demo_AI", limit: 0 }).content[0].text,
    /limit 要是 1 到 100 之间的整数/,
  );
  assert.match(
    bad({ account: "Demo_AI", cursor: "abc" }).content[0].text,
    /cursor 不对/,
  );
});

test("get_article：标题、日期、分组、数据、所用结构、正文；图片不带出来；长正文分段读", (t) => {
  const core = fixture(t);
  const data = (args) => run(core, "get_article", args).structuredContent;
  const a = data({ path: "Demo_AI/03_Archive/晚文.md" });
  assert.equal(a.title, "晚文");
  assert.equal(a.published_at, "2026-03-08");
  assert.equal(a.body, "晚文正文");
  assert.equal(a.structure_used, "总分总");
  assert.equal(a.truncated, false);
  assert.equal(a.next_offset, null);
  assert.equal(a.body_chars, 4);
  assert.match(a.note, /图片/);
  assert.equal(data({ path: "Demo_AI/03_Archive/早文.md" }).body, "早文正文");
  fs.writeFileSync(
    core.vault.p("Demo_AI/03_Archive/长文.md"),
    "---\n发布时间: 2026-05-01\n---\n" + "甲".repeat(50),
  );
  const first = data({ path: "Demo_AI/03_Archive/长文.md", max_chars: 20 });
  assert.equal(first.body, "甲".repeat(20));
  assert.equal(first.truncated, true);
  assert.equal(first.next_offset, 20);
  assert.equal(first.body_chars, 50);
  const last = data({
    path: "Demo_AI/03_Archive/长文.md",
    max_chars: 20,
    offset: 40,
  });
  assert.equal(last.body, "甲".repeat(10));
  assert.equal(last.truncated, false);
});

test("get_article 的路径不对是工具错误：必须是已发布文章的路径", (t) => {
  const core = fixture(t);
  const missing = run(core, "get_article", {});
  assert.equal(missing.isError, true);
  assert.match(missing.content[0].text, /缺少 path/);
  const outside = run(core, "get_article", {
    path: "Demo_AI/02_Drafts/已排的稿.md",
  });
  assert.equal(outside.isError, true);
  assert.match(outside.content[0].text, /找不到这篇文章/);
});

test("list_scheduled：默认今天起 30 天，可指定账号和日期范围，从近到远", (t) => {
  const core = fixture(t);
  const today = localDate();
  core.vault.saveDoc({
    id: "s2",
    title: "四十天后的",
    account: "Demo_B",
    body: "x",
    publishAt: addDays(today, 40),
    conversations: [],
    snapshots: [],
  });
  core.reload();
  const data = (args) => run(core, "list_scheduled", args).structuredContent;
  const all = data({});
  assert.equal(all.from, today);
  assert.equal(all.to, addDays(today, 30));
  assert.deepEqual(
    all.drafts.map((d) => d.title),
    ["已排的稿"],
  );
  assert.equal(all.drafts[0].scheduled_for, addDays(today, 3));
  assert.equal(all.drafts[0].account, "Demo_AI");
  assert.deepEqual(
    data({ to: addDays(today, 60) }).drafts.map((d) => d.title),
    ["已排的稿", "四十天后的"],
  );
  assert.deepEqual(data({ account: "Demo_B" }).drafts, []);
  assert.equal(
    data({ account: "Demo_B", to: addDays(today, 60) }).drafts.length,
    1,
  );
  assert.match(
    run(core, "list_scheduled", { account: "Nope" }).content[0].text,
    /可用账号/,
  );
});

test("工具清单：四个读取工具加一个写入；只读来源看不到写入", (t) => {
  const core = fixture(t);
  const names = (ctx) =>
    call(core, req(1, "tools/list"), ctx).result.tools.map((x) => x.name);
  assert.deepEqual(names({}), [
    "list_accounts",
    "list_published",
    "get_article",
    "list_scheduled",
    "create_scheduled_draft",
  ]);
  const write = call(core, req(2, "tools/list"), {}).result.tools.at(-1);
  assert.equal(write.annotations.readOnlyHint, false);
  assert.equal(write.annotations.destructiveHint, false);
  assert.deepEqual(names({ allowWrite: false }), [
    "list_accounts",
    "list_published",
    "get_article",
    "list_scheduled",
  ]);
});

test("create_scheduled_draft：写入、通知页面、记下调用；来源取自会话里的客户端名字", (t) => {
  const core = fixture(t);
  const events = [];
  core.onMcpChange = (e) => events.push(e);
  const args = {
    account: "Demo_AI",
    title: "新排期",
    content: "通过 MCP 写进来的正文。",
    publish_date: addDays(localDate(), 2),
  };
  const r = run(core, "create_scheduled_draft", args, { client: "ZCode" });
  assert.equal(r.isError, undefined, r.content?.[0]?.text);
  assert.equal(r.structuredContent.created, true);
  assert.equal(r.structuredContent.draft.title, "新排期");
  assert.equal(r.structuredContent.draft.publish_date, args.publish_date);
  assert.match(r.structuredContent.message, /不会自动发布/);
  assert.equal(events.length, 1);
  assert.deepEqual(Object.keys(events[0]).sort(), [
    "account",
    "createdBy",
    "date",
    "id",
    "title",
    "type",
  ]);
  assert.equal(events[0].type, "draft-created");
  assert.equal(events[0].createdBy, "ZCode");
  assert.ok(
    fs.existsSync(core.vault.p("Demo_AI/02_Drafts/新排期.md")),
    "草稿文件已写入",
  );
  assert.equal(core.mcp.audit.length, 1);
  assert.equal(core.mcp.audit[0].client, "ZCode");
  assert.equal(core.mcp.audit[0].tool, "create_scheduled_draft");
  assert.equal(core.mcp.audit[0].title, "新排期");
  assert.equal(core.mcp.audit[0].ok, true);
  // 同一天同名：不重复建，也不算一次新写入
  assert.equal(
    run(core, "create_scheduled_draft", args).structuredContent.created,
    false,
  );
  assert.equal(events.length, 1);
  // 参数不对是工具错误，带下一步
  const bad = run(core, "create_scheduled_draft", {
    ...args,
    title: "坏日期",
    publish_date: "昨天",
  });
  assert.equal(bad.isError, true);
  assert.match(bad.content[0].text, /真实日期/);
  assert.equal(core.mcp.audit.at(-1).ok, false);
});

test("只读来源硬调写入：清单里没有，调了是工具错误，什么都不写", (t) => {
  const core = fixture(t);
  const denied = run(
    core,
    "create_scheduled_draft",
    {
      account: "Demo_AI",
      title: "不该出现",
      content: "x",
      publish_date: addDays(localDate(), 2),
    },
    { allowWrite: false },
  );
  assert.equal(denied.isError, true);
  assert.match(denied.content[0].text, /只读/);
  assert.equal(
    fs.existsSync(core.vault.p("Demo_AI/02_Drafts/不该出现.md")),
    false,
  );
});

test("限流：10 分钟内第 21 篇被拒", (t) => {
  const core = fixture(t);
  const date = addDays(localDate(), 5);
  for (let i = 0; i < Mcp.WRITE_LIMIT; i++)
    assert.equal(
      run(core, "create_scheduled_draft", {
        account: "Demo_AI",
        title: `第${i}篇`,
        content: "x",
        publish_date: date,
      }).structuredContent.created,
      true,
    );
  const over = run(core, "create_scheduled_draft", {
    account: "Demo_AI",
    title: "第21篇",
    content: "x",
    publish_date: date,
  });
  assert.equal(over.isError, true);
  assert.match(over.content[0].text, /10 分钟内已经写了 20 篇/);
  // 窗口之外的写入不再计数
  core.mcp.writes = core.mcp.writes.map(
    (at) => at - Mcp.WRITE_WINDOW_MS - 1,
  );
  assert.equal(
    run(core, "create_scheduled_draft", {
      account: "Demo_AI",
      title: "第21篇",
      content: "x",
      publish_date: date,
    }).structuredContent.created,
    true,
  );
});

/** 起一个真实的服务，返回能发任意请求头的客户端（Node 的 fetch 不让改 Host，所以用 http.request） */
async function serve(t) {
  const core = fixture(t);
  await McpServer.start(core, 0);
  t.after(() => McpServer.stop(core));
  const port = core.mcp.server.address().port;
  const send = ({
    method = "POST",
    path = "/mcp",
    headers = {},
    body,
  }) =>
    new Promise((resolve, reject) => {
      const r = http.request(
        { host: "127.0.0.1", port, method, path, headers },
        (res) => {
          let text = "";
          res.on("data", (c) => (text += c));
          res.on("end", () =>
            resolve({
              status: res.statusCode,
              headers: res.headers,
              text,
              json: text ? JSON.parse(text) : null,
            }),
          );
        },
      );
      r.on("error", reject);
      r.end(body);
    });
  const auth = {
    Authorization: "Bearer " + TOKEN,
    "Content-Type": "application/json",
  };
  const rpc = (message, headers = {}) =>
    send({ headers: { ...auth, ...headers }, body: JSON.stringify(message) });
  return { core, port, send, auth, rpc };
}

test("本机监听：没带令牌 401、令牌错 401；Host 不对或带 Origin 403；GET 405", async (t) => {
  const { port, send, auth, rpc } = await serve(t);
  const message = req(1, "ping");
  assert.equal((await send({ headers: {}, body: "{}" })).status, 401);
  assert.equal(
    (await rpc(message, { Authorization: "Bearer " + "b".repeat(64) })).status,
    401,
  );
  assert.equal(
    (
      await send({
        headers: { ...auth, Host: `evil.test:${port}` },
        body: "{}",
      })
    ).status,
    403,
  );
  assert.equal(
    (
      await send({
        headers: { ...auth, Origin: "http://evil.test" },
        body: "{}",
      })
    ).status,
    403,
  );
  const get = await send({ method: "GET", headers: auth });
  assert.equal(get.status, 405);
  assert.equal(get.headers.allow, "POST, DELETE");
  assert.equal((await send({ method: "OPTIONS", headers: auth })).status, 405);
  assert.equal((await send({ headers: auth, path: "/nope", body: "{}" })).status, 404);
  assert.equal((await rpc(message)).status, 200, "带对了令牌就放行");
});

test("本机监听：通知回 202 空体；格式错的 JSON 回 400 和 -32700；请求体超限回 413", async (t) => {
  const { send, auth, rpc } = await serve(t);
  const notice = await rpc({
    jsonrpc: "2.0",
    method: "notifications/initialized",
  });
  assert.equal(notice.status, 202);
  assert.equal(notice.text, "");
  const broken = await send({ headers: auth, body: "{" });
  assert.equal(broken.status, 400);
  assert.equal(broken.json.error.code, -32700);
  assert.equal(
    (await send({ headers: auth, body: "[1,2]" })).json.error.code,
    -32600,
  );
  const big = await send({
    headers: { ...auth, "Content-Length": String(2 * 1024 * 1024 + 1) },
    body: "x".repeat(2 * 1024 * 1024 + 1),
  });
  assert.equal(big.status, 413);
  assert.equal((await rpc(req(1, "ping"))).status, 200, "之后的请求照常");
});

test("握手响应带会话 id；带回来之后，写入的草稿来源是客户端自报的名字", async (t) => {
  const { core, send, auth, rpc } = await serve(t);
  const init = await rpc(
    req(1, "initialize", {
      protocolVersion: "2025-11-25",
      clientInfo: { name: "claude-code", version: "9" },
    }),
  );
  const sid = init.headers["mcp-session-id"];
  assert.match(sid, /^c[A-Za-z0-9_-]+$/);
  const written = await rpc(
    req(2, "tools/call", {
      name: "create_scheduled_draft",
      arguments: {
        account: "Demo_AI",
        title: "经手 Claude Code",
        content: "x",
        publish_date: addDays(localDate(), 2),
      },
    }),
    { "Mcp-Session-Id": sid },
  );
  assert.equal(written.json.result.isError, undefined);
  assert.equal(
    written.json.result.structuredContent.draft.title,
    "经手 Claude Code",
  );
  assert.equal(core.mcp.audit[0].client, "Claude Code");
  assert.equal(core.store.documents[0].createdBy, "Claude Code");
  // DELETE 是客户端结束会话：这里没有要清的东西，说一声好
  assert.equal(
    (
      await send({
        method: "DELETE",
        headers: { ...auth, "Mcp-Session-Id": sid },
      })
    ).status,
    200,
  );
});

test("新版客户端：版本不支持回 400 和 -32022（带支持的列表）；请求头和请求体不一致回 -32020", async (t) => {
  const { rpc } = await serve(t);
  const unsupported = await rpc(
    req(1, "tools/list", {
      _meta: { "io.modelcontextprotocol/protocolVersion": "2026-07-28" },
    }),
    { "MCP-Protocol-Version": "2026-07-28" },
  );
  assert.equal(unsupported.status, 400);
  assert.equal(unsupported.json.error.code, -32022);
  assert.deepEqual(unsupported.json.error.data, {
    supported: ["2025-11-25", "2025-06-18", "2025-03-26"],
    requested: "2026-07-28",
  });
  const mismatch = await rpc(req(2, "ping"), { "Mcp-Method": "tools/list" });
  assert.equal(mismatch.status, 400);
  assert.equal(mismatch.json.error.code, -32020);
  const ok = await rpc(req(3, "ping"), {
    "MCP-Protocol-Version": "2025-11-25",
    "Mcp-Method": "ping",
  });
  assert.equal(ok.status, 200);
  assert.equal((await rpc(req(4, "nope/method"))).status, 404);
});

test("开关、换令牌、状态：设置留在运行期状态里，监听跟着开关走", async (t) => {
  const core = fixture(t);
  core.mcp.port = 0;
  t.after(() => McpServer.stop(core));
  assert.deepEqual(
    (({ audit, ...rest }) => rest)(McpServer.status(core)),
    {
      enabled: false,
      running: false,
      port: 0,
      defaultPort: 3847,
      url: "http://127.0.0.1:0/mcp",
      token: TOKEN,
      error: "",
    },
  );
  const state = await McpServer.enable(core, { enabled: true });
  assert.equal(core.mcp.enabled, true);
  assert.deepEqual(state.mcp, {
    enabled: true,
    port: core.mcp.port,
    token: TOKEN,
  });
  const port = core.mcp.port;
  assert.ok(port > 0, "记下实际监听的端口");
  assert.equal(McpServer.status(core).url, `http://127.0.0.1:${port}/mcp`);
  assert.equal(McpServer.status(core).running, true);
  await McpServer.rotateToken(core);
  assert.notEqual(core.mcp.token, TOKEN);
  assert.equal(McpServer.status(core).token, core.mcp.token);
  await McpServer.enable(core, { enabled: false });
  assert.equal(core.mcp.enabled, false);
  assert.equal(McpServer.status(core).running, false);
  await assert.rejects(
    fetch(`http://127.0.0.1:${port}/mcp`, { method: "POST", body: "{}" }),
  );
});

test("默认端口被占就顺延，地址以实际端口为准", async (t) => {
  const blocker = http.createServer().listen(0, "127.0.0.1");
  await new Promise((r) => blocker.once("listening", r));
  t.after(() => new Promise((r) => blocker.close(() => r())));
  const core = fixture(t);
  core.mcp.port = blocker.address().port;
  t.after(() => McpServer.stop(core));
  await McpServer.start(core);
  assert.equal(core.mcp.port, blocker.address().port + 1);
  assert.equal(McpServer.status(core).port, blocker.address().port + 1);
});

test("启动：设置是开着的就拉起来；拉不起来不抛，原因留在状态里", async (t) => {
  const core = fixture(t);
  core.mcp.port = 0;
  core.mcp.enabled = false;
  await McpServer.boot(core);
  assert.equal(McpServer.status(core).running, false);
  core.mcp.enabled = true;
  await McpServer.boot(core);
  t.after(() => McpServer.stop(core));
  assert.equal(McpServer.status(core).running, true);
  assert.equal(McpServer.status(core).error, "");
  // 认不出的失败：界面只说没查出来和下一步，Node 的原话进主进程的控制台
  const broken = fixture(t);
  broken.mcp.enabled = true;
  broken.mcp.port = 70000;
  const logged = [];
  const restore = t.mock.method(console, "error", (...xs) => logged.push(xs));
  await McpServer.boot(broken);
  restore.mock.restore();
  assert.equal(McpServer.status(broken).running, false);
  assert.equal(
    McpServer.status(broken).error,
    "原因没有查出来。重启 Aster* 后再点「重新打开」。",
  );
  assert.equal(logged.length, 1);
  assert.match(String(logged[0][0]?.message), /port should be/i);
});

test("端口全被占着：开关保持打开，状态里是中文原因和下一步；腾出端口后能重新打开", async (t) => {
  // 从系统随便给的一个端口起，连着占满 21 个（默认端口起往后试的就是 21 个）
  const probe = http.createServer().listen(0, "127.0.0.1");
  await new Promise((r) => probe.once("listening", r));
  const base = Math.min(probe.address().port, 65000);
  await new Promise((r) => probe.close(() => r()));
  const blockers = [];
  const release = () =>
    Promise.all(
      blockers.splice(0).map((s) => new Promise((r) => s.close(() => r()))),
    );
  t.after(release);
  for (let p = base; p <= base + 20; p++)
    await new Promise((resolve, reject) => {
      const s = http.createServer();
      // 本来就被别的程序占着的，也算占着
      s.once("error", (e) => (e.code === "EADDRINUSE" ? resolve() : reject(e)));
      s.listen(p, "127.0.0.1", () => {
        blockers.push(s);
        resolve();
      });
    });
  const core = fixture(t);
  core.mcp.port = base;
  t.after(() => McpServer.stop(core));
  const state = await McpServer.enable(core, { enabled: true });
  assert.equal(state.mcp.enabled, true, "打不开也保持打开：用户要的是开");
  const st = McpServer.status(core);
  assert.equal(st.running, false);
  assert.equal(
    st.error,
    `本机 ${base} 到 ${base + 20} 这些端口都被别的程序占着。关掉占用它们的程序，再点「重新打开」。`,
  );
  assert.doesNotMatch(st.error, /EADDRINUSE|already in use/i);
  // 腾出端口后点「重新打开」：还是开一次
  await release();
  const again = await McpServer.enable(core, { enabled: true });
  assert.equal(McpServer.status(core).running, true);
  assert.equal(McpServer.status(core).error, "");
  assert.equal(again.mcp.port, base);
  await McpServer.enable(core, { enabled: false });
  assert.equal(McpServer.status(core).error, "");
});

/** 真实的 DeskCore：数据目录和仓库都放在临时目录里 */
function openDesk(t, data, vaultRoot) {
  process.env.INKDESK_DATA = data;
  process.env.INKDESK_VAULT = vaultRoot;
  t.after(() => {
    delete process.env.INKDESK_DATA;
    delete process.env.INKDESK_VAULT;
  });
  const desk = new DeskCore();
  desk.init({
    dataDir: data,
    projectDir: data,
    readerPath: path.join(__dirname, "..", "assets", "reference-reader"),
  });
  return desk;
}

test("设置存进 workspace.json，重启后还在；页面存盘盖不掉它", async (t) => {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), "ink-mcp-desk-"));
  t.after(() => fs.rmSync(data, { recursive: true, force: true }));
  const vaultRoot = path.join(data, "Content_OS");
  fs.mkdirSync(path.join(vaultRoot, "Demo_AI", "02_Drafts"), {
    recursive: true,
  });
  let desk = openDesk(t, data, vaultRoot);
  assert.equal(desk.mcp.enabled, false);
  assert.match(desk.mcp.token, /^[a-f0-9]{64}$/);
  desk.mcp.port = 0;
  const state = await desk.invoke("mcp-enable", { enabled: true });
  assert.equal(state.mcp.enabled, true);
  assert.equal(state.mcp.token, desk.mcp.token);
  assert.equal((await desk.invoke("mcp-status")).running, true);
  // 页面每次保存都把整份状态发回来；mcp 一项是旧的也盖不掉真设置
  desk.saveSync({
    ...state,
    documents: [],
    metrics: [],
    mcp: { enabled: false, port: 1, token: "x" },
  });
  assert.equal(desk.mcp.token, state.mcp.token);
  assert.equal(desk.mcp.enabled, true);
  assert.equal(desk.publicState().mcp.token, state.mcp.token);
  await desk.invoke("mcp-rotate-token");
  const saved = JSON.parse(
    fs.readFileSync(path.join(data, "workspace.json"), "utf8"),
  ).mcp;
  assert.equal(saved.enabled, true);
  assert.notEqual(saved.token, state.mcp.token);
  assert.deepEqual(Object.keys(saved).sort(), ["enabled", "port", "token"]);
  // 重启：先关掉前一个，再从同一份数据目录打开
  await McpServer.stop(desk);
  desk = openDesk(t, data, vaultRoot);
  t.after(() => McpServer.stop(desk));
  assert.equal(desk.mcp.enabled, true);
  assert.equal(desk.mcp.token, saved.token);
  await desk.bootMcp();
  assert.equal(desk.mcp.server.address().port, desk.mcp.port);
  assert.equal(
    (await desk.invoke("mcp-status")).url,
    `http://127.0.0.1:${desk.mcp.port}/mcp`,
  );
  const off = await desk.invoke("mcp-enable", { enabled: false });
  assert.equal(off.mcp.enabled, false);
  assert.equal((await desk.invoke("mcp-status")).running, false);
});

test("「MCP 写了草稿」能推到页面：桌面端走 IPC，网页预览走 SSE，启动时按设置拉起", () => {
  const read = (f) => fs.readFileSync(path.join(__dirname, "..", f), "utf8");
  assert.match(read("main.cjs"), /desk\.onMcpChange = /);
  assert.match(read("main.cjs"), /webContents\.send\("mcp-change", e\)/);
  assert.match(read("main.cjs"), /desk\.bootMcp\(\)/);
  assert.match(
    read("preload.cjs"),
    /ipcRenderer\.on\("mcp-change", listener\)/,
  );
  assert.match(read("server.cjs"), /desk\.onMcpChange = /);
  assert.match(read("server.cjs"), /url === "\/api\/events\/mcp"/);
  assert.match(read("server.cjs"), /desk\.bootMcp\(\)/);
  assert.match(
    read("desk-web.js"),
    /new EventSource\("\/api\/events\/mcp"\)/,
  );
  assert.match(read("desk-web.js"), /mcpChange\(fn\)/);
});
