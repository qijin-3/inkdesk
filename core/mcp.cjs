// MCP 的协议与写入：认 JSON-RPC 请求、给出工具清单、执行工具。纯逻辑，不碰网络
// （本机监听在 core/mcp-server.cjs，读取工具在 core/mcp-read.cjs）。按 2025-11-25 版的语义实现。
const crypto = require("node:crypto");
const Read = require("./mcp-read.cjs");
const Materials = require("./materials.cjs");

const VERSION = require("../package.json").version;
/** 实现的是这些版本的语义（握手 + 工具），由旧到新 */
const PROTOCOL_VERSIONS = ["2025-03-26", "2025-06-18", "2025-11-25"];
/** 2026-07-28 版去掉了握手，改成每个请求自带版本。这里不实现它的语义，
 * 只在 server/discover 里如实列出上面这些版本，新版客户端会挑一个旧版本重来。 */
const DEFAULT_PORT = 3847;
/** 10 分钟内最多写入的排期文章篇数 */
const WRITE_LIMIT = 20;
const WRITE_WINDOW_MS = 10 * 60 * 1000;
/** 调用记录最多留几条（只在内存里） */
const AUDIT_LIMIT = 50;

const INSTRUCTIONS =
  "Aster 是用户的写作台，按账号管理已发布文章和排期草稿。" +
  "日期一律写成 YYYY-MM-DD，list_accounts 会给出今天的日期。" +
  "写入排期文章只是新建一篇带日期的草稿，不会发布；发布要用户在 Aster 里确认。" +
  "写入之前先调用 list_scheduled，看看这个账号已经排了什么。";

/** 客户端在 initialize 里自报的名字 → 给用户看的叫法 */
const CLIENT_NAMES = {
  "claude-code": "Claude Code",
  cursor: "Cursor",
  zcode: "ZCode",
  "claude-desktop": "Claude Desktop",
};

/**
 * MCP 在主进程里的运行期状态。设置是真的（页面存盘盖不掉它），监听和调用记录只在内存里。
 * @param {object} [saved] workspace.json 里的 mcp 一项
 */
function initRuntime(saved) {
  const s = saved && typeof saved === "object" ? saved : {};
  return {
    enabled: s.enabled === true,
    port:
      Number.isInteger(s.port) && s.port > 1024 && s.port < 65536
        ? s.port
        : DEFAULT_PORT,
    token: /^[a-f0-9]{64}$/.test(String(s.token || ""))
      ? s.token
      : crypto.randomBytes(32).toString("hex"),
    server: null,
    /** 启动时没拉起来的原因，拉起来之后清空 */
    startError: "",
    audit: [],
    /** 最近 10 分钟内每次写入的时刻，用来限流 */
    writes: [],
  };
}

/** 存进 workspace.json 的那部分 */
function savedConfig(mcp) {
  return mcp
    ? { enabled: mcp.enabled, port: mcp.port, token: mcp.token }
    : {};
}

const newToken = () => crypto.randomBytes(32).toString("hex");

/**
 * 会话 id 里装着客户端名字和发起时间：之后的请求把它带回来，就知道是谁在调用。
 * 不签名：它只是个显示用的名字，页面显示时会转义。
 */
function makeSession(client) {
  return (
    "c" +
    Buffer.from(
      JSON.stringify({ c: client, t: Date.now() }),
      "utf8",
    ).toString("base64url")
  );
}

/** 从会话 id 取回客户端名字；认不出来或超过 12 小时的返回空串 */
function sessionClient(sid) {
  try {
    const s = JSON.parse(
      Buffer.from(String(sid).slice(1), "base64url").toString("utf8"),
    );
    if (typeof s?.c === "string" && Date.now() - s.t < 12 * 3600 * 1000)
      return s.c.slice(0, 40);
  } catch {}
  return "";
}

/** 客户端自报的名字 → 给用户看的叫法。名字来自客户端，去掉控制字符并限长 */
function clientLabel(info) {
  const name = String(info?.name || "").trim();
  // 用 hasOwn：客户端可以自称 constructor 这样的名字
  const known = Object.hasOwn(CLIENT_NAMES, name) ? CLIENT_NAMES[name] : "";
  return (
    known || (name ? name.replace(/\p{Cc}/gu, "").slice(0, 40) : "AI 助手")
  );
}

/** 记一次工具调用，只留最近 50 条；不记正文 */
function record(core, entry) {
  core.mcp.audit.push({ at: new Date().toISOString(), ...entry });
  if (core.mcp.audit.length > AUDIT_LIMIT)
    core.mcp.audit.splice(0, core.mcp.audit.length - AUDIT_LIMIT);
}

/** 工具清单：读取工具在前，写入在后 */
const TOOL_DEFS = [
  ...Read.READ_TOOLS,
  {
    name: "create_scheduled_draft",
    title: "写入排期文章",
    description:
      "给指定账号写入一篇排期文章：新建一篇草稿并排到某一天。不会发布，发布要用户在 Aster 里确认。正文写 Markdown，不要带图片。同一天已有同名草稿时不会重复新建。",
    inputSchema: {
      type: "object",
      properties: {
        account: {
          type: "string",
          description: "账号 id，从 list_accounts 拿",
        },
        title: {
          type: "string",
          description:
            "文章标题，1 到 100 个字符；它也是文件名，不能含换行和 # ^ [ ] | * \\ < > : ? /",
        },
        content: {
          type: "string",
          description: "正文（Markdown），最多 10 万个字符，不要带图片",
        },
        publish_date: {
          type: "string",
          description: "排期日期 YYYY-MM-DD，不早于今天，最远两年",
        },
      },
      required: ["account", "title", "content", "publish_date"],
      additionalProperties: false,
    },
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
];
/** 这条来源能用的工具：只读来源不给写入 */
const toolList = (ctx) =>
  TOOL_DEFS.filter(
    (t) => ctx?.allowWrite !== false || t.annotations.readOnlyHint,
  );

function createScheduled(core, args, ctx) {
  const now = Date.now();
  core.mcp.writes = core.mcp.writes.filter(
    (t) => now - t < WRITE_WINDOW_MS,
  );
  if (core.mcp.writes.length >= WRITE_LIMIT)
    throw Error(`10 分钟内已经写了 ${WRITE_LIMIT} 篇排期文章，请稍后再试`);
  const { created, doc } = Materials.createScheduledDraft(core, {
    account: args.account,
    title: args.title,
    content: args.content,
    publish_date: args.publish_date,
    createdBy: ctx.client || "AI 助手",
  });
  if (created) {
    core.mcp.writes.push(now);
    core.onMcpChange?.({
      type: "draft-created",
      id: doc.id,
      title: doc.title,
      account: doc.account,
      date: doc.publishAt,
      createdBy: doc.createdBy,
    });
  }
  return {
    created,
    draft: {
      id: doc.id,
      title: doc.title,
      account: doc.account,
      publish_date: doc.publishAt,
    },
    message: created
      ? "已排进日历。发布要用户在 Aster 里确认，不会自动发布。"
      : "这个账号在这一天已经有同名的排期文章，没有重复新建，返回的是已有的那一篇。",
  };
}

function callTool(core, name, args, ctx) {
  if (name === "create_scheduled_draft")
    return createScheduled(core, args, ctx);
  return Read.callReadTool(core, name, args);
}

/**
 * 处理一条 JSON-RPC 消息。通知和回执回 null，请求回响应对象。
 * @param {object} message
 * @param {{ client?: string, allowWrite?: boolean, onSession?: (sid: string) => void }} [ctx]
 *   client 是从会话 id 认出来的客户端名字；allowWrite 为 false 时这条来源只读
 */
function handle(core, message, ctx = {}) {
  const { id, method } = message || {};
  if (id === undefined || typeof method !== "string") return null;
  if (method === "initialize") {
    const asked = message.params?.protocolVersion;
    ctx.onSession?.(makeSession(clientLabel(message.params?.clientInfo)));
    return {
      jsonrpc: "2.0",
      id,
      result: {
        protocolVersion: PROTOCOL_VERSIONS.includes(asked)
          ? asked
          : PROTOCOL_VERSIONS.at(-1),
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: "aster", version: VERSION },
        instructions: INSTRUCTIONS,
      },
    };
  }
  if (method === "server/discover")
    return {
      jsonrpc: "2.0",
      id,
      result: {
        resultType: "complete",
        supportedVersions: [...PROTOCOL_VERSIONS].reverse(),
        capabilities: { tools: {} },
        _meta: {
          "io.modelcontextprotocol/serverInfo": {
            name: "aster",
            version: VERSION,
          },
        },
        instructions: INSTRUCTIONS,
        ttlMs: 0,
        cacheScope: "private",
      },
    };
  if (method === "ping") return { jsonrpc: "2.0", id, result: {} };
  if (method === "tools/list")
    return { jsonrpc: "2.0", id, result: { tools: toolList(ctx) } };
  if (method === "resources/list")
    return { jsonrpc: "2.0", id, result: { resources: [] } };
  if (method === "prompts/list")
    return { jsonrpc: "2.0", id, result: { prompts: [] } };
  if (method === "tools/call") {
    const name = String(message.params?.name || "");
    if (!TOOL_DEFS.some((t) => t.name === name))
      return {
        jsonrpc: "2.0",
        id,
        error: { code: -32602, message: `Unknown tool: ${name}` },
      };
    const started = Date.now();
    const entry = { client: ctx.client || "AI 助手", tool: name };
    try {
      // 这条来源不给用的工具，按工具执行错误回：模型看得出该怎么办
      if (!toolList(ctx).some((t) => t.name === name))
        throw Error("这条连接只读，不能写入排期文章");
      const data = callTool(core, name, message.params?.arguments || {}, ctx);
      record(core, {
        ...entry,
        ok: true,
        ms: Date.now() - started,
        title: data.draft?.title,
      });
      return {
        jsonrpc: "2.0",
        id,
        result: {
          content: [{ type: "text", text: JSON.stringify(data) }],
          structuredContent: data,
        },
      };
    } catch (e) {
      record(core, { ...entry, ok: false, ms: Date.now() - started });
      return {
        jsonrpc: "2.0",
        id,
        result: {
          content: [{ type: "text", text: String(e?.message || e) }],
          isError: true,
        },
      };
    }
  }
  return {
    jsonrpc: "2.0",
    id,
    error: { code: -32601, message: `Method not found: ${method}` },
  };
}

module.exports = {
  PROTOCOL_VERSIONS,
  DEFAULT_PORT,
  WRITE_LIMIT,
  WRITE_WINDOW_MS,
  initRuntime,
  savedConfig,
  newToken,
  makeSession,
  sessionClient,
  clientLabel,
  toolList,
  handle,
};
