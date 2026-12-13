// 设置页的「MCP」页签：关着时只有开关；打开后显示地址、填好令牌的接入配置、最近调用
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const esbuild = require("esbuild");

let mod;
test.before(async () => {
  await esbuild.build({
    entryPoints: [path.join(__dirname, "..", "ui", "mcp-settings.js")],
    outfile: "/tmp/mcp-settings.test.cjs",
    format: "cjs",
    platform: "node",
    bundle: true,
  });
  mod = require("/tmp/mcp-settings.test.cjs");
});

const status = (extra = {}) => ({
  enabled: true,
  running: true,
  port: 3847,
  defaultPort: 3847,
  url: "http://127.0.0.1:3847/mcp",
  token: "tok123",
  error: "",
  audit: [],
  ...extra,
});
const ON = { mcp: { enabled: true, port: 3847, token: "tok123" } };

test("关着时只有开关和一句说明，没有地址", () => {
  const html = mod.mcpSettingsHtml(
    { mcp: { enabled: false, port: 3847, token: "tok123" } },
    status(),
  );
  assert.match(
    html,
    /<input type="checkbox" role="switch" id="mcp-enable" aria-label="本机连接">/,
  );
  assert.match(html, /MCP 是 AI 助手连接这张写作台的通道/);
  assert.doesNotMatch(html, /id="mcp-url"/);
  assert.doesNotMatch(html, /mcp-snippet/);
});

test("打开后显示实际地址、带令牌的接入配置、空态的最近调用", () => {
  const html = mod.mcpSettingsHtml(
    ON,
    status({ port: 3848, url: "http://127.0.0.1:3848/mcp" }),
  );
  assert.match(html, /id="mcp-enable" checked aria-label="本机连接">/);
  assert.match(html, /value="http:\/\/127\.0\.0\.1:3848\/mcp"/);
  assert.match(html, /3847 端口被别的程序占用，现在用的是 3848/);
  assert.match(html, /Bearer tok123/);
  assert.match(html, /id="mcp-copy-snippet"/);
  assert.match(html, /id="mcp-rotate-token"/);
  assert.match(html, /还没有调用/);
  assert.doesNotMatch(html, /端口被别的程序占用[\s\S]*3847 端口被别的程序占用/);
});

test("运行状态还没取到时地址按设置里的端口先画，调用处写读取中", () => {
  const html = mod.mcpSettingsHtml(ON, null);
  assert.match(html, /value="http:\/\/127\.0\.0\.1:3847\/mcp"/);
  assert.match(html, /读取中/);
});

test("没在监听时给出原因和「重新打开」；状态读不到时给「重新读取」", () => {
  const down = mod.mcpSettingsHtml(
    ON,
    status({
      running: false,
      error: "本机 3847 到 3867 这些端口都被别的程序占着。关掉占用它们的程序，再点「重新打开」。",
    }),
  );
  assert.match(
    down,
    /本机连接没打开：本机 3847 到 3867 这些端口都被别的程序占着。关掉占用它们的程序，再点「重新打开」。<button type="button" id="mcp-retry">重新打开/,
  );
  // 主进程没给原因时也不能只写「原因不明」：说清楚下一步
  const unknown = mod.mcpSettingsHtml(ON, status({ running: false, error: "" }));
  assert.match(
    unknown,
    /本机连接没打开：原因没有查出来。重启 Aster\* 后点「重新打开」。<button/,
  );
  const failed = mod.mcpSettingsHtml(ON, { failed: true });
  assert.match(failed, /读取不到最近调用/);
  assert.match(failed, /id="mcp-retry-status"/);
});

test("最近调用：时间、来源、操作、结果；标题转义", () => {
  const html = mod.mcpSettingsHtml(
    ON,
    status({
      audit: [
        {
          at: "2026-12-13T06:03:00.000Z",
          client: "ZCode",
          tool: "create_scheduled_draft",
          ok: true,
          title: "<b>猫</b>",
        },
        {
          at: "2026-12-13T06:02:00.000Z",
          client: "ChatGPT",
          tool: "list_published",
          ok: false,
        },
      ],
    }),
  );
  assert.match(
    html,
    /ZCode<\/span><span>写入排期文章《&lt;b&gt;猫&lt;\/b&gt;》<\/span><span class="">成功/,
  );
  assert.match(html, /读取已发布文章<\/span><span class="mcp-failed">失败/);
  assert.equal((html.match(/<li>/g) || []).length, 2);
});

test("四种接入配置都填好了地址和令牌；JSON 的那两种能解析", () => {
  const list = mod.mcpSnippets("http://127.0.0.1:3847/mcp", "tok");
  assert.deepEqual(
    list.map((x) => x.id),
    ["zcode", "claude-code", "cursor", "other"],
  );
  for (const id of ["zcode", "cursor"]) {
    const cfg = JSON.parse(list.find((x) => x.id === id).text);
    assert.equal(cfg.mcpServers.aster.url, "http://127.0.0.1:3847/mcp");
    assert.equal(cfg.mcpServers.aster.headers.Authorization, "Bearer tok");
  }
  assert.equal(JSON.parse(list[0].text).mcpServers.aster.type, "http");
  assert.equal(
    list[1].text,
    'claude mcp add --scope user --transport http aster http://127.0.0.1:3847/mcp --header "Authorization: Bearer tok"',
  );
  assert.match(list[3].text, /Streamable HTTP[\s\S]*Bearer tok/);
  for (const x of list) assert.ok(x.title && x.where, x.id);
});
