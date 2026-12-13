// MCP 的读取工具：列账号、列已发布文章、读正文、列排期草稿。
// 从 core/mcp.cjs 拆出来：两个文件加起来超过了 core/* 的 400 行线，读取和写入各管一头。
const { addDays, exactDate, localDate } = require("../calendar.cjs");
const Notes = require("./notes.cjs");
const Groups = require("./groups.cjs");
const Materials = require("./materials.cjs");

/** 只读工具的标注：ChatGPT 的深度研究只调标了只读的工具 */
const READ_ONLY = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
};

const READ_TOOLS = [
  {
    name: "list_accounts",
    title: "列出账号",
    description:
      "列出 Aster 里的全部账号（id、名字、类型、粉丝量、篇数），并给出今天的日期。其它工具的 account 参数用这里拿到的 id。platform 是 xhs（小红书）或 x（X）。",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    annotations: READ_ONLY,
  },
  {
    name: "list_published",
    title: "读取已发布文章",
    description:
      "按发布日期从新到旧列出某个账号的已发布文章，每篇带数据（阅读、点赞、收藏、评论、涨粉等）。数据是 Aster 里最近一次记录的数值，不是实时抓取。要读正文，把这里的 path 交给 get_article。",
    inputSchema: {
      type: "object",
      properties: {
        account: { type: "string", description: "账号 id，从 list_accounts 拿" },
        from: {
          type: "string",
          description: "起始日期 YYYY-MM-DD，含当天；不填从最早一篇开始",
        },
        to: {
          type: "string",
          description: "截止日期 YYYY-MM-DD，含当天；不填到最新一篇",
        },
        limit: {
          type: "integer",
          minimum: 1,
          maximum: 100,
          description: "一次返回几篇，默认 30",
        },
        cursor: {
          type: "string",
          description: "上一页返回的 next_cursor，原样传回来取下一页",
        },
      },
      required: ["account"],
      additionalProperties: false,
    },
    annotations: READ_ONLY,
  },
  {
    name: "get_article",
    title: "读取文章正文",
    description:
      "读一篇已发布文章的正文（Markdown）和它的数据、所用结构。path 从 list_published 拿。正文里的图片和视频不带出来；很长时分几次读，把 next_offset 传回 offset。",
    inputSchema: {
      type: "object",
      properties: {
        path: { type: "string", description: "文章路径，从 list_published 拿" },
        offset: {
          type: "integer",
          minimum: 0,
          description: "从正文的第几个字符开始读，默认 0",
        },
        max_chars: {
          type: "integer",
          minimum: 1,
          maximum: 60000,
          description: "这次最多读几个字符，默认 20000",
        },
      },
      required: ["path"],
      additionalProperties: false,
    },
    annotations: READ_ONLY,
  },
  {
    name: "list_scheduled",
    title: "读取排期草稿",
    description:
      "列出已经排进日历的草稿（标题、日期、账号，不带正文）。默认从今天起 30 天。写入之前先调用它，免得同一天排得太满。",
    inputSchema: {
      type: "object",
      properties: {
        account: { type: "string", description: "账号 id；不填是全部账号" },
        from: { type: "string", description: "起始日期 YYYY-MM-DD，默认今天" },
        to: {
          type: "string",
          description: "截止日期 YYYY-MM-DD，默认 30 天后",
        },
        limit: {
          type: "integer",
          minimum: 1,
          maximum: 200,
          description: "最多返回几篇，默认 50",
        },
      },
      additionalProperties: false,
    },
    annotations: READ_ONLY,
  },
];

/** 是不是指定账号（不传 accountId 就是任何账号）的排期草稿；返回排期日期或 null */
function scheduledDate(core, doc, accountId) {
  if (doc.status === "final" || doc.status === "archive") return null;
  if (accountId != null && !Notes.sameAccount(core, doc.account, accountId))
    return null;
  return exactDate(doc.publishAt);
}

function listAccounts(core) {
  return {
    today: localDate(),
    accounts: core.vault.listAccountsWithStats().map((a) => ({
      id: a.id,
      name: a.label,
      platform: a.mode,
      wechat_public_account: !!core.store.wechatAccounts?.[a.id]?.appId,
      followers: core.store.followers?.[a.id] ?? null,
      drafts: a.drafts,
      scheduled: (core.store.documents || []).filter((d) =>
        scheduledDate(core, d, a.id),
      ).length,
      published: a.archives,
    })),
  };
}

/** 可选的日期参数：不填是 undefined，填了就必须是真实日期 */
function optDate(raw, name) {
  if (raw == null || raw === "") return undefined;
  const date = exactDate(raw);
  if (!date) throw Error(`${name} 要写成 2026-12-20 这样的真实日期`);
  return date;
}

/** 可选的整数参数：不填用 fallback，填了就必须落在范围里 */
function optInt(raw, fallback, min, max, name) {
  if (raw == null || raw === "") return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < min || n > max)
    throw Error(`${name} 要是 ${min} 到 ${max} 之间的整数`);
  return n;
}

/** 翻页游标就是偏移量的另一种写法，客户端只管原样传回 */
const encodeCursor = (offset) =>
  Buffer.from(String(offset)).toString("base64url");
function decodeCursor(raw) {
  if (raw == null || raw === "") return 0;
  const text = Buffer.from(String(raw), "base64url").toString("utf8");
  if (!/^\d{1,9}$/.test(text))
    throw Error("cursor 不对：请原样传回上一页的 next_cursor");
  return Number(text);
}

/** 读工具的账号参数：必填 */
function needAccount(core, raw) {
  if (!String(raw || "").trim())
    throw Error("缺少 account：先调用 list_accounts 拿到账号 id");
  return Materials.resolveAccount(core, raw);
}

/** 发布时间在文件头里可能是字符串也可能是日期对象，统一成 YYYY-MM-DD */
const dayOf = (v) =>
  typeof v === "string"
    ? v.slice(0, 10)
    : v instanceof Date
      ? v.toISOString().slice(0, 10)
      : null;

/** 数据的键用英文；没有的项不带 */
const METRIC_KEYS = [
  ["views", "阅读"],
  ["likes", "点赞"],
  ["favorites", "收藏"],
  ["comments", "评论"],
  ["shares", "分享"],
  ["exposure", "曝光"],
  ["followers_gained", "涨粉"],
  ["replies", "回复"],
  ["reposts", "转发"],
  ["engagement", "互动"],
  ["cover_click_rate", "封面点击率"],
  ["avg_view_time", "人均观看时长"],
];
function publishedRow(row) {
  const out = {
    path: row.path,
    title: row["标题"],
    account: row["账号"],
    published_at: dayOf(row["日期"]),
  };
  if (typeof row["分组"] === "string" && row["分组"].trim())
    out.group = row["分组"].trim();
  const metrics = {};
  for (const [key, field] of METRIC_KEYS) {
    const v = row[field];
    if (v == null || v === "") continue;
    metrics[key] = typeof v === "object" ? String(v) : v;
  }
  if (Object.keys(metrics).length) out.metrics = metrics;
  return out;
}

function listPublished(core, args) {
  const account = needAccount(core, args.account);
  const from = optDate(args.from, "from");
  const to = optDate(args.to, "to");
  if (from && to && from > to) throw Error("from 不能晚于 to");
  const limit = optInt(args.limit, 30, 1, 100, "limit");
  const offset = decodeCursor(args.cursor);
  // 每次都从磁盘读：用户可能在 Obsidian 里改过文件头
  const rows = core.vault
    .load()
    .metrics.filter((r) => Notes.sameAccount(core, r["账号"], account))
    .map((r) => ({ r, date: dayOf(r["日期"]) }))
    .filter(
      ({ date }) =>
        (!from || (date && date >= from)) && (!to || (date && date <= to)),
    )
    .sort(
      (a, b) =>
        (b.date || "").localeCompare(a.date || "") ||
        String(a.r["标题"]).localeCompare(String(b.r["标题"]), "zh"),
    );
  return {
    account,
    today: localDate(),
    total: rows.length,
    articles: rows
      .slice(offset, offset + limit)
      .map(({ r }) => publishedRow(r)),
    next_cursor:
      offset + limit < rows.length ? encodeCursor(offset + limit) : null,
    note:
      "数据是 Aster 里最近一次记录的数值，不是实时抓取。读正文用 get_article，path 取自这里。",
  };
}

/** 正文里的图片不带出来：维基嵌入和普通图片写法都去掉 */
const stripMedia = (text) =>
  text
    .replace(/!\[\[[^\]]*\]\]/g, "")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

function getArticle(core, args) {
  const rel = String(args.path || "").trim();
  if (!rel)
    throw Error("缺少 path：先调用 list_published，把文章的 path 传进来");
  const row = core.vault.load().metrics.find((r) => r.path === rel);
  if (!row) throw Error("找不到这篇文章：path 要从 list_published 拿");
  const text = stripMedia(Groups.readPublished(core, rel));
  const offset = optInt(args.offset, 0, 0, 1000000000, "offset");
  const max = optInt(args.max_chars, 20000, 1, 60000, "max_chars");
  const out = {
    ...publishedRow(row),
    body: text.slice(offset, offset + max),
  };
  if (typeof row["所用结构"] === "string" && row["所用结构"].trim())
    out.structure_used = row["所用结构"].trim().slice(0, 3000);
  out.body_chars = text.length;
  out.truncated = offset + max < text.length;
  out.next_offset = out.truncated ? offset + max : null;
  out.note = "正文里的图片和视频没有带出来。";
  return out;
}

function listScheduled(core, args) {
  const account =
    args.account == null || args.account === ""
      ? null
      : needAccount(core, args.account);
  const today = localDate();
  const from = optDate(args.from, "from") ?? today;
  const to = optDate(args.to, "to") ?? addDays(today, 30);
  if (from > to) throw Error("from 不能晚于 to");
  const limit = optInt(args.limit, 50, 1, 200, "limit");
  const rows = (core.store.documents || [])
    .map((d) => ({ d, date: scheduledDate(core, d, account) }))
    .filter(({ date }) => date && date >= from && date <= to)
    .sort(
      (a, b) =>
        a.date.localeCompare(b.date) ||
        String(a.d.title).localeCompare(String(b.d.title), "zh"),
    )
    .slice(0, limit);
  return {
    from,
    to,
    drafts: rows.map(({ d, date }) => ({
      id: d.id,
      title: d.title,
      account: d.account,
      scheduled_for: date,
      updated_at: d.updated,
    })),
  };
}

/** 按名字调一个读取工具；不是读取工具的名字就抛错 */
function callReadTool(core, name, args) {
  switch (name) {
    case "list_accounts":
      return listAccounts(core);
    case "list_published":
      return listPublished(core, args);
    case "get_article":
      return getArticle(core, args);
    case "list_scheduled":
      return listScheduled(core, args);
    default:
      throw Error(`没有叫「${name}」的工具`);
  }
}

module.exports = { READ_TOOLS, callReadTool };
