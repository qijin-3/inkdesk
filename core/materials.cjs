const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const {
  addDays,
  localDate,
  publishDefaults,
  exactDate,
} = require("../calendar.cjs");
const Groups = require("./groups.cjs");
const Notes = require("./notes.cjs");
const { peekImageFile } = require("../vault.cjs");

/**
 * 列出素材库，并用当前草稿标题补全引用信息。
 * @param {string|{ account?: string }} [data]
 */
function listMaterials(core, data) {
  const account =
    typeof data === "string" ? data : data?.account || undefined;
  const list = core.knowledge.allMaterials(account);
  const titles = Object.fromEntries(
    (core.store.documents || []).map((d) => [d.id, d.title]),
  );
  return list.map((m) => ({
    ...m,
    usedBy: (m.usedBy || []).map((u) => ({
      ...u,
      title: titles[u.id] || u.title,
    })),
  }));
}

/**
 * 删除草稿并刷新工作区状态。
 * @param {string} id
 */
function deleteDraft(core, id) {
  if (core.active) throw Error("请等待 AI 完成后再删除");
  core.save();
  core.vault.deleteDoc(id);
  return { ...core.reload(), dataPath: core.data };
}

/**
 * 上传项目参考文件；Electron 传 filePaths，网页传 files（name + bytes）。
 * @param {string|{ id: string, filePaths?: string[], files?: { name: string, bytes: number[] }[] }} payload
 */
function projectUpload(core, payload) {
  const id = typeof payload === "string" ? payload : payload.id;
  core.knowledge.project(id);
  let filePaths = typeof payload === "object" ? payload.filePaths : null;
  if (typeof payload === "object" && payload.files?.length) {
    const tmpDir = path.join(
      core.data,
      "upload-tmp",
      String(Date.now()) + "-" + Math.random().toString(36).slice(2),
    );
    fs.mkdirSync(tmpDir, { recursive: true });
    filePaths = payload.files.map((f) => {
      const safe = path.basename(f.name);
      const p = path.join(tmpDir, safe);
      fs.writeFileSync(p, Buffer.from(f.bytes));
      return p;
    });
  }
  if (!filePaths?.length) return null;
  return core.knowledge.upload(id, filePaths);
}

/**
 * 定稿归档；未 confirmed 时返回确认信息与默认值，由 UI 的发布对话框确认后再提交。
 * 确认后带发布日期归档；文章分组配了同步文件夹时，归档后把 Markdown 复制过去，失败不影响归档。
 * @param {string|{ id: string, confirmed?: boolean, contentSnapshot?: string, publishAt?: string }} payload
 */
function finalize(core, payload) {
  const id = typeof payload === "string" ? payload : payload.id;
  const confirmed = typeof payload === "object" && payload.confirmed === true;
  const snapshot =
    typeof payload === "object" ? payload.contentSnapshot : undefined;
  const picked = typeof payload === "object" ? payload.publishAt : undefined;
  if (core.active) throw Error("请等待 AI 完成后再定稿");
  core.save();
  const item = core.vault.index[id];
  if (!item || item.status !== "draft") throw Error("草稿不存在");
  const target = item.path.replace("/02_Drafts/", "/03_Archive/");
  const raw = fs.readFileSync(core.vault.p(item.path), "utf8");
  const doc = core.store.documents.find((d) => d.id === id);
  const { defaultDate, syncGroup } = publishDefaults(
    doc,
    core.store.groups,
    localDate(),
  );
  if (!confirmed) {
    return {
      needsConfirmation: true,
      contentSnapshot: raw,
      title: doc?.title || "",
      defaultDate,
      syncGroup,
    };
  }
  if (
    snapshot !== undefined &&
    fs.readFileSync(core.vault.p(item.path), "utf8") !== snapshot
  )
    throw Error("确认期间草稿发生变化，请重新定稿");
  const publishAt = picked === undefined ? defaultDate : exactDate(picked);
  if (!publishAt) throw Error("发布日期格式应为 YYYY-MM-DD");
  core.vault.finalize(id, { publishAt });
  let sync = null;
  if (syncGroup) {
    try {
      const { path } = Groups.backupPublished(
        core,
        target,
        core.store.groups[syncGroup].backupPath,
      );
      sync = { ok: true, group: syncGroup, path };
    } catch (e) {
      sync = { ok: false, group: syncGroup, path: target, error: e.message };
    }
  }
  return { ...core.reload(), dataPath: core.data, sync };
}

/**
 * 将已发布文章移回草稿箱。
 * @param {string} rel vault 相对路径
 */
function toDraft(core, rel) {
  if (core.active) throw Error("请等待 AI 完成后再操作");
  core.save();
  const moved = core.vault.toDraft(rel);
  return { ...core.reload(), dataPath: core.data, restoredId: moved.id };
}

/**
 * 插入图片；支持 bytes、filePath（拖进来的文件），或由 Electron 对话框在外部选文件后传入 filePath。
 * @param {{ articleId: string, bytes?: number[], type?: string, filePath?: string }} payload
 */
function image(core, payload = {}) {
  const doc = core.store.documents.find((d) => d.id === payload.articleId);
  if (!doc) throw Error("请先保存文章再添加图片");
  let bytes, ext;
  if (payload.filePath) {
    // 先看格式和大小再读文件
    ext = peekImageFile(payload.filePath);
    bytes = fs.readFileSync(payload.filePath);
  } else if (payload.bytes) {
    bytes = Buffer.from(payload.bytes);
    ext = {
      "image/png": ".png",
      "image/jpeg": ".jpg",
      "image/webp": ".webp",
      "image/gif": ".gif",
    }[payload.type];
  } else {
    return null;
  }
  // 文件夹跟着文章已有的图片走（改过标题也不会另建一个），见 vault.articleFolder
  const item = core.vault.index[doc.id];
  return core.vault.imageIn(
    core.vault.articleFolder(
      core.vault.attachmentRefs(doc.body, item.attachmentAliases),
      path.basename(item.path, ".md"),
    ),
    bytes,
    ext,
  );
}
/**
 * 列出账号草稿项目文件夹。
 * @param {string|{ account?: string }} data
 */
function listDraftProjects(core, data) {
  const account =
    typeof data === "string" ? data : data?.account || undefined;
  if (!account) throw Error("请先选择账号");
  return core.vault.listDraftProjects(account);
}

/**
 * 新建草稿项目文件夹。
 * @param {{ account: string, name: string }} data
 */
function createDraftProject(core, data) {
  if (core.active) throw Error("请等待 AI 完成后再操作");
  const account = data?.account;
  const name = data?.name;
  if (!account) throw Error("请先选择账号");
  core.save();
  const project = core.vault.createDraftProject(account, name);
  return { ...core.reload(), dataPath: core.data, project };
}

/**
 * 删除草稿项目文件夹（含其中全部草稿）。
 * @param {{ account: string, name: string }} data
 */
function deleteDraftProject(core, data) {
  if (core.active) throw Error("请等待 AI 完成后再操作");
  const account = data?.account;
  const name = data?.name;
  if (!account) throw Error("请先选择账号");
  core.save();
  const result = core.vault.deleteDraftProject(account, name);
  return { ...core.reload(), dataPath: core.data, ...result };
}

/**
 * 移动草稿到项目文件夹（project 为空则移到根目录）。
 * @param {{ id: string, project?: string|null }} data
 */
function moveDraft(core, data) {
  if (core.active) throw Error("请等待 AI 完成后再操作");
  const id = data?.id;
  if (!id) throw Error("缺少文章");
  core.save();
  const moved = core.vault.moveDraft(id, data?.project ?? null);
  return { ...core.reload(), dataPath: core.data, moved };
}

/**
 * 给草稿排期、改期或取消排期：只写 YAML「发布时间」，不留版本快照。
 * @param {{ id: string, date: string|null }} payload date 为 YYYY-MM-DD；null 取消排期
 */
function scheduleDraft(core, payload) {
  if (!payload || !("date" in payload)) throw Error("缺少日期");
  const { id, date } = payload;
  if (core.active) throw Error("请等待 AI 完成后再排期");
  if (date !== null && !exactDate(date)) throw Error("日期格式应为 YYYY-MM-DD");
  const doc = (core.store.documents || []).find((d) => d.id === id);
  if (!doc) throw Error("草稿不存在");
  core.save();
  core.vault.setPublishAt(doc.path, date);
  return { ...core.reload(), dataPath: core.data };
}

/**
 * 把账号参数解析成规范的账号 id。不存在时报错，并把可用的账号列出来。
 * @param {string} asked
 * @returns {string}
 */
function resolveAccount(core, asked) {
  try {
    return core.vault.resolveAccountId(String(asked || "").trim());
  } catch {
    const list = core.vault.listAccountsWithStats();
    throw Error(
      list.length
        ? `没有叫「${String(asked || "").trim()}」的账号。可用账号：${list
            .map(
              (a) => `${a.id}（${a.label}，${a.mode === "x" ? "X" : "小红书"}）`,
            )
            .join("、")}`
        : "仓库里还没有账号，请先在 Aster 的设置里添加",
    );
  }
}

/**
 * 写入排期文章：新建一篇带发布时间的草稿。只写这一篇，不动别的文章，
 * 也不等 AI 改完别的文章（AI 正在运行时也能写）。
 * 写完把它放进主进程手里的草稿列表：查重和页面来取都靠它，页面那边由调用方通知。
 * @param {{ account: string, title: string, content: string, publish_date: string, createdBy?: string }} payload
 * @returns {{ created: boolean, doc: object }}
 */
function createScheduledDraft(core, payload) {
  const accountId = resolveAccount(core, payload?.account);
  const title = String(payload?.title ?? "").trim();
  if (!title) throw Error("标题不能为空");
  if (title.length > 100) throw Error("标题超过 100 个字符，请缩短");
  // 标题就是文件名。会改写文件名的写法都拒掉，查重才认得出来是同一篇
  if (/[\r\n]/.test(title)) throw Error("标题里不能换行");
  if (/[#^\[\]|*\\<>:?/]/.test(title))
    throw Error("标题里不能包含 # ^ [ ] | * \\ < > : ? / 这些字符");
  if (/^\.|\.$/.test(title)) throw Error("标题不能以点开头或结尾");
  const body = String(payload?.content ?? "");
  if (!body.trim()) throw Error("正文不能为空");
  if (body.length > 100000)
    throw Error("正文超过 10 万个字符，请拆成多篇");
  if (/!\[/.test(body)) throw Error("正文里不能带图片，配图请在 Aster 里插入");
  const today = localDate();
  const date = exactDate(payload?.publish_date);
  if (!date) throw Error("publish_date 要写成 2026-12-20 这样的真实日期");
  const latest = addDays(today, 731);
  if (date < today) throw Error(`排期日期不能早于今天（${today}）`);
  if (date > latest) throw Error(`排期日期最远到 ${latest}`);
  const existing = (core.store.documents || []).find(
    (d) =>
      Notes.sameAccount(core, d.account, accountId) &&
      d.title === title &&
      exactDate(d.publishAt) === date &&
      d.status !== "final" &&
      d.status !== "archive",
  );
  if (existing) return { created: false, doc: existing };
  const doc = {
    id: crypto.randomUUID(),
    title,
    body,
    account: accountId,
    publishAt: date,
    createdBy: String(payload?.createdBy || "").trim() || "AI 助手",
    updated: new Date().toISOString(),
    chat: [],
    titles: [],
    prompts: [],
    topics: [],
    checks: [],
    snapshots: [],
  };
  core.vault.saveDoc(doc);
  core.store.documents ||= [];
  core.store.documents.unshift(doc);
  return { created: true, doc };
}

module.exports = {
  listMaterials,
  deleteDraft,
  projectUpload,
  finalize,
  toDraft,
  image,
  listDraftProjects,
  createDraftProject,
  deleteDraftProject,
  moveDraft,
  scheduleDraft,
  resolveAccount,
  createScheduledDraft,
};
