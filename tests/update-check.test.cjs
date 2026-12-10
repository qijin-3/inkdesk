// 检测更新：读到最新 Release、各种被拒时的识别与提示文案。Electron 的网络层用替身。
// 状态码的依据是 GitHub 文档：未登录请求每个 IP 每小时 60 次，超限回 403 或 429；
// 私有仓库不给登录凭证时回 404（故意不透露仓库是否存在）。
const { test } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const esbuild = require("esbuild");

const electronPath = require.resolve("electron");
/** 每次请求依次取一个回应 */
const responses = [];
/** 实际发出的请求地址 */
const made = [];
let version = "0.3.4";

function mockNet() {
  return {
    request({ url }) {
      made.push(url);
      const spec = responses.shift() || { status: 200, body: "{}" };
      const handlers = {};
      return {
        setHeader() {},
        on(event, cb) {
          handlers[event] = cb;
        },
        end() {
          setImmediate(() => {
            const res = {
              statusCode: spec.status,
              headers: spec.headers || {},
              handlers: {},
              on(event, cb) {
                this.handlers[event] = cb;
              },
            };
            handlers.response(res);
            res.handlers.data(Buffer.from(spec.body || ""));
            res.handlers.end();
          });
        },
      };
    },
  };
}

require.cache[electronPath] = {
  id: electronPath,
  filename: electronPath,
  loaded: true,
  children: [],
  paths: [],
  exports: {
    app: { getVersion: () => version, isPackaged: true },
    net: mockNet(),
    shell: {},
  },
};

const { checkForUpdate } = require("../update.cjs");
const RELEASES_API =
  "https://api.github.com/repos/qijin-3/inkdesk/releases/latest";

function resetQueue() {
  responses.length = 0;
  made.length = 0;
}

function release(tag) {
  return {
    status: 200,
    body: JSON.stringify({
      tag_name: tag,
      body: "说明",
      published_at: "2026-12-07T13:08:01Z",
      html_url: `https://github.com/qijin-3/inkdesk/releases/tag/${tag}`,
      assets: [
        {
          name: "Aster-mac-arm64-v0.3.4.zip",
          size: 148651932,
          browser_download_url: `https://github.com/qijin-3/inkdesk/releases/download/${tag}/Aster-mac-arm64-v0.3.4.zip`,
        },
      ],
    }),
  };
}

/** 未登录请求超出每小时 60 次时 GitHub 的回应。重置时刻跟着当前时间走：写死的话过了那一刻提示里就不带时间了。 */
function limited(status, headers = {}, message = "API rate limit exceeded") {
  return {
    status,
    headers: {
      "x-ratelimit-limit": "60",
      "x-ratelimit-remaining": "0",
      "x-ratelimit-reset": String(Math.floor(Date.now() / 1000) + 900),
      ...headers,
    },
    body: JSON.stringify({ message }),
  };
}

/** 和应用里同一种写法把重置时刻写成时分 */
function clockOf(resetSeconds) {
  return new Date(resetSeconds * 1000).toLocaleTimeString("zh-CN", {
    hour: "2-digit",
    minute: "2-digit",
  });
}

/**
 * 这句报错在界面上带不带得出来。页面端只带以中文开头的应用报错（ui/dom.js 的 userReason），
 * 桌面端报错经 IPC 到页面后前面还多一段 Electron 加的英文。
 * 页面端模块的加载方式和 tests/ui-views.test.cjs 相同。
 */
async function shownReason(e) {
  await esbuild.build({
    entryPoints: [path.join(__dirname, "..", "ui/dom.js")],
    outfile: "/tmp/update-check-dom.test.cjs",
    format: "cjs",
    platform: "node",
    bundle: true,
  });
  const { userReason } = require("/tmp/update-check-dom.test.cjs");
  return userReason(
    `Error invoking remote method 'update-check': Error: ${e.message}`,
  );
}

test("检测更新：读到最新 Release，按版本号判断有没有新版", async () => {
  resetQueue();
  version = "0.3.3";
  responses.push(release("v0.3.4"));
  const info = await checkForUpdate();
  assert.deepEqual(made, [RELEASES_API]);
  assert.equal(info.current, "0.3.3");
  assert.equal(info.latest, "0.3.4");
  assert.equal(info.available, true);
  assert.equal(info.assetName, "Aster-mac-arm64-v0.3.4.zip");

  version = "0.3.4";
  responses.push(release("v0.3.4"));
  assert.equal((await checkForUpdate()).available, false);
});

test("被限流（403 或 429）：说明是 GitHub 暂时限制、什么时候可以再试，并指向发布页；不再说是仓库不公开", async () => {
  for (const status of [403, 429]) {
    resetQueue();
    const spec = limited(status);
    responses.push(spec);
    const resetAt = clockOf(Number(spec.headers["x-ratelimit-reset"]));
    await assert.rejects(
      () => checkForUpdate(),
      (e) => {
        assert.match(e.message, /请求被 GitHub 暂时限制/);
        assert.ok(
          e.message.includes(`请在 ${resetAt} 后再试`),
          `应带上重置时间 ${resetAt}：${e.message}`,
        );
        assert.match(e.message, /发布页/);
        assert.doesNotMatch(e.message, /仓库为公开|不是公开/);
        return true;
      },
    );
    assert.equal(made.length, 1, "被限流后不立刻重试");
  }
});

test("二级限流带 retry-after：按要等的分钟数提示", async () => {
  resetQueue();
  responses.push(
    limited(
      403,
      { "x-ratelimit-remaining": "42", "retry-after": "90" },
      "You have exceeded a secondary rate limit.",
    ),
  );
  await assert.rejects(
    () => checkForUpdate(),
    (e) => {
      assert.match(e.message, /请 2 分钟后再试/);
      assert.doesNotMatch(e.message, /限制.*限制/);
      return true;
    },
  );
  assert.equal(made.length, 1);
});

test("只回了 429、没有配额信息：仍按暂时限制处理，不露出状态码", async () => {
  resetQueue();
  responses.push({ status: 429, body: "" });
  await assert.rejects(() => checkForUpdate(), /请求被 GitHub 暂时限制，请过一会儿再试/);
});

test("被拒但不是限流（401、403）：如实说被拒绝，不编原因", async () => {
  for (const status of [401, 403]) {
    resetQueue();
    responses.push({ status, body: JSON.stringify({ message: "Forbidden" }) });
    await assert.rejects(
      () => checkForUpdate(),
      (e) => {
        assert.match(e.message, /请求被 GitHub 拒绝/);
        assert.match(e.message, /发布页/);
        assert.doesNotMatch(e.message, /限制|仓库|HTTP/);
        return true;
      },
    );
    assert.equal(made.length, 1);
  }
});

test("404：还没发布过、地址不对，或仓库不是公开的", async () => {
  resetQueue();
  responses.push({ status: 404, body: JSON.stringify({ message: "Not Found" }) });
  await assert.rejects(
    () => checkForUpdate(),
    /找不到 GitHub Release：还没有发布过版本，或仓库地址不对，或仓库不是公开的/,
  );
});

test("每种失败的原因都带得到界面上：经 IPC 到页面后不会被当成引擎报错丢掉", async () => {
  const cases = [
    ["被限流", limited(403)],
    [
      "二级限流",
      limited(
        403,
        { "x-ratelimit-remaining": "42", "retry-after": "60" },
        "You have exceeded a secondary rate limit.",
      ),
    ],
    ["只回 429", { status: 429, body: "" }],
    ["被拒", { status: 403, body: JSON.stringify({ message: "Forbidden" }) }],
    ["404", { status: 404, body: JSON.stringify({ message: "Not Found" }) }],
    ["其它状态码", { status: 500, body: "" }],
    ["发布记录没有版本号", { status: 200, body: JSON.stringify({ tag_name: "" }) }],
  ];
  for (const [name, spec] of cases) {
    resetQueue();
    responses.push(spec);
    const e = await checkForUpdate().then(
      () => assert.fail(`${name}：应当报错`),
      (err) => err,
    );
    assert.equal(await shownReason(e), "：" + e.message, `${name}：原因带不到界面上`);
  }
});
