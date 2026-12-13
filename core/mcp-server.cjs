// 本机 MCP 监听与设置：只绑 127.0.0.1、认令牌、挡住网页里的脚本；开关、换令牌、状态、启动。
// 协议与工具在 core/mcp.cjs。
const http = require("node:http");
const crypto = require("node:crypto");
const Mcp = require("./mcp.cjs");

/** 请求体上限：正文最多 10 万个字符，留足余量 */
const BODY_LIMIT = 2 * 1024 * 1024;
/** 默认端口被占时最多往后试几个 */
const PORT_TRIES = 20;

const sendJson = (res, status, body) => {
  res.writeHead(status, {
    "Content-Type": "application/json",
    "Cache-Control": "no-store",
  });
  res.end(body === undefined ? undefined : JSON.stringify(body));
};
/** 请求体读不出来时给不出请求 id，按规范回 id 为 null 的错误 */
const earlyError = (message) => ({
  jsonrpc: "2.0",
  id: null,
  error: { code: -32600, message },
});

/** 只认发到本机地址的请求；带了 Origin 的是网页里的脚本，一律不要 */
const isLocalHost = (headers, port) =>
  headers.host === `127.0.0.1:${port}` ||
  headers.host === `localhost:${port}`;

function authorized(core, header) {
  const given = Buffer.from(
    String(header || "").replace(/^Bearer\s+/i, ""),
  );
  const expected = Buffer.from(core.mcp.token);
  return (
    given.length === expected.length &&
    crypto.timingSafeEqual(given, expected)
  );
}

/** 读完请求体；超过上限不存内容，等读完再回 413，对方收得到 */
function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let tooLarge = false;
    req.on("data", (c) => {
      size += c.length;
      if (size > BODY_LIMIT) return (tooLarge = true);
      chunks.push(c);
    });
    req.on("end", () =>
      tooLarge
        ? reject(Object.assign(Error("too large"), { status: 413 }))
        : resolve(Buffer.concat(chunks).toString("utf8")),
    );
    req.on("error", reject);
  });
}

/**
 * 新版客户端（2026-07-28 起）把协议版本写在请求的 _meta 和 MCP-Protocol-Version 头里，
 * 还会把方法名镜像到 Mcp-Method、Mcp-Name 头里。这里只认 PROTOCOL_VERSIONS 里的版本；
 * 对不上就按新版规范回错，客户端会从 supported 里挑一个旧版本重来（也就是退回握手）。
 * 旧客户端可能不带这些头，不强求。返回 null 表示没问题。
 */
function modernError(message, headers) {
  const meta =
    message.params?._meta?.["io.modelcontextprotocol/protocolVersion"] ??
    message._meta?.["io.modelcontextprotocol/protocolVersion"];
  const header = headers["mcp-protocol-version"];
  const mismatch = (what) => ({
    status: 400,
    error: { code: -32020, message: `Header mismatch: ${what}` },
  });
  if (meta !== undefined && header !== undefined && meta !== header)
    return mismatch(
      "MCP-Protocol-Version header does not match the request body",
    );
  const asked = meta ?? header;
  if (asked !== undefined && !Mcp.PROTOCOL_VERSIONS.includes(asked))
    return {
      status: 400,
      error: {
        code: -32022,
        message: "Unsupported protocol version",
        data: {
          supported: [...Mcp.PROTOCOL_VERSIONS].reverse(),
          requested: asked,
        },
      },
    };
  const method = headers["mcp-method"];
  if (method !== undefined && method !== message.method)
    return mismatch("Mcp-Method header does not match the request body");
  const name = headers["mcp-name"];
  if (name !== undefined && name !== message.params?.name)
    return mismatch("Mcp-Name header does not match the request body");
  return null;
}

async function onRequest(core, req, res, port) {
  const send = (status, body) => {
    if (res.headersSent) return res.end();
    sendJson(res, status, body);
  };
  if (req.method !== "POST") {
    // DELETE 是客户端结束会话；会话里没有要清的东西，直接说好
    if (req.method === "DELETE") return send(200);
    res.setHeader("Allow", "POST, DELETE");
    return send(405, earlyError("Method Not Allowed"));
  }
  if ((req.url || "").split("?")[0] !== "/mcp")
    return send(404, earlyError("Not Found"));
  if (!isLocalHost(req.headers, port) || req.headers.origin)
    return send(403, earlyError("Forbidden"));
  if (!authorized(core, req.headers.authorization)) {
    res.setHeader("WWW-Authenticate", "Bearer");
    return send(401, earlyError("Unauthorized"));
  }
  let message;
  try {
    message = JSON.parse(await readBody(req));
  } catch (e) {
    if (e.status) return send(e.status, earlyError("Request Entity Too Large"));
    return send(400, {
      jsonrpc: "2.0",
      id: null,
      error: { code: -32700, message: "Parse error" },
    });
  }
  if (!message || typeof message !== "object" || Array.isArray(message))
    return send(400, earlyError("Invalid Request"));
  const problem = modernError(message, req.headers);
  if (problem)
    return send(problem.status, {
      jsonrpc: "2.0",
      id: message.id ?? null,
      error: problem.error,
    });
  const response = Mcp.handle(core, message, {
    client: Mcp.sessionClient(req.headers["mcp-session-id"]),
    allowWrite: true,
    onSession: (sid) => res.setHeader("Mcp-Session-Id", sid),
  });
  // 通知和回执：收下了，不用回内容
  if (!response) return send(202);
  // 新版规范：不认识的方法回 404；旧客户端只看请求体里的错误码，不受影响
  send(response.error?.code === -32601 ? 404 : 200, response);
}

function listen(core, port, left) {
  return new Promise((resolve, reject) => {
    let actual = port;
    const server = http.createServer((req, res) => {
      onRequest(core, req, res, actual).catch(() => {
        if (!res.headersSent) sendJson(res, 500, earlyError("Internal error"));
        else res.end();
      });
    });
    server.once("error", (err) => {
      if (err.code === "EADDRINUSE" && left > 0)
        return resolve(listen(core, port + 1, left - 1));
      reject(err);
    });
    server.listen(port, "127.0.0.1", () => {
      actual = server.address().port;
      core.mcp.server = server;
      // 记下实际用的端口：被顺延过的话，页面显示的地址才是对的，下次启动也还用它
      core.mcp.port = actual;
      core.mcp.startError = "";
      resolve(server);
    });
  });
}

/**
 * 在本机监听 MCP 请求。默认端口被占就往后试，地址以 status() 为准。
 * 失败不抛：原因写进 core.mcp.startError 给设置页看，返回 null。
 * @param {number} [port] 测试传 0 让系统随便挑一个
 */
async function start(core, port = core.mcp.port) {
  if (core.mcp.server) return core.mcp.server;
  let server;
  try {
    server = await listen(core, port, PORT_TRIES);
  } catch (e) {
    core.mcp.startError = startReason(e, port);
    return null;
  }
  core.save();
  return server;
}

/**
 * 监听失败的原因，写给用户看：说清是哪类问题、接下来做什么。
 * 引擎报错的原文不进界面，认不出的那种写到主进程的控制台。
 * @param {unknown} e
 * @param {number} port 最先试的端口
 */
function startReason(e, port) {
  if (e?.code === "EADDRINUSE")
    return `本机 ${port} 到 ${port + PORT_TRIES} 这些端口都被别的程序占着。关掉占用它们的程序，再点「重新打开」。`;
  if (/^EA/.test(String(e?.code || "")))
    return "系统拦住了 Aster* 监听本机端口。看看防火墙或安全软件有没有拦它，放行后再点「重新打开」。";
  console.error(e);
  return "原因没有查出来。重启 Aster* 后再点「重新打开」。";
}

function stop(core) {
  const server = core.mcp.server;
  core.mcp.server = null;
  if (!server) return Promise.resolve();
  server.closeAllConnections?.();
  return new Promise((resolve) => server.close(() => resolve()));
}

/** 应用启动时按设置把服务拉起来；失败不挡启动，原因留在状态里给设置页看 */
async function boot(core) {
  if (core.mcp.enabled) await start(core);
}

/**
 * 打开或关闭本机连接，存盘，回最新状态给页面。
 * 打开但没监听上时不抛：开关照用户的意图保持打开，原因留在状态里，页面上有「重新打开」。
 */
async function enable(core, data) {
  const enabled = data?.enabled === true;
  if (enabled) await start(core);
  else {
    await stop(core);
    core.mcp.startError = "";
  }
  core.mcp.enabled = enabled;
  core.save();
  return core.publicState();
}

async function rotateToken(core) {
  core.mcp.token = Mcp.newToken();
  core.save();
  return core.publicState();
}

/** 给设置页的运行状态：地址、是否在监听、最近 20 条调用 */
function status(core) {
  const m = core.mcp;
  const port = m.server ? m.server.address().port : m.port;
  return {
    enabled: m.enabled,
    running: !!m.server,
    port,
    defaultPort: Mcp.DEFAULT_PORT,
    url: `http://127.0.0.1:${port}/mcp`,
    token: m.token,
    error: m.startError,
    audit: m.audit.slice(-20).reverse(),
  };
}

module.exports = { start, stop, boot, enable, rotateToken, status };
