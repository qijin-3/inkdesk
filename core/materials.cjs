const fs = require("node:fs");
const path = require("node:path");
const { localDate, publishDefaults, exactDate } = require("../calendar.cjs");
const Groups = require("./groups.cjs");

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
 * 插入图片；支持 bytes、filePath，或由 Electron 对话框在外部选文件后传入 filePath。
 * @param {{ articleId: string, bytes?: number[], type?: string, filePath?: string }} payload
 */
function image(core, payload = {}) {
  const doc = core.store.documents.find((d) => d.id === payload.articleId);
  if (!doc) throw Error("请先保存文章再添加图片");
  let bytes, ext;
  if (payload.filePath) {
    bytes = fs.readFileSync(payload.filePath);
    ext = path.extname(payload.filePath).toLowerCase();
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
  return core.vault.image(
    path.basename(core.vault.index[doc.id].path, ".md"),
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
};
