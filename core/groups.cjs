const fs = require("node:fs");
const path = require("node:path");
const { split } = require("../vault.cjs");
const { within } = require("../core.cjs");

/**
 * 读取已发布（03_Archive）文章正文，供仪表盘预览。
 * @param {string} rel vault 相对路径
 */
function readPublished(core, rel) {
  if (
    typeof rel !== "string" ||
    !rel.includes("/03_Archive/") ||
    !rel.endsWith(".md")
  )
    throw Error("不是已发布文章");
  within(core.vault.root, core.vault.p(rel));
  const { body } = split(fs.readFileSync(core.vault.p(rel), "utf8"));
  return core.vault.display(body, rel);
}

/**
 * 设置或清除账号的本地备份默认目录。
 * @param {string} id
 * @param {string} [dirPath] 空则清除
 */
function setAccountBackupPath(core, id, dirPath) {
  const accountId = core.vault.resolveAccountId(id);
  if (!core.store.backupPaths) core.store.backupPaths = {};
  if (!dirPath) {
    delete core.store.backupPaths[accountId];
  } else {
    if (typeof dirPath !== "string") throw Error("请选择有效的文件夹");
    if (!fs.existsSync(dirPath) || !fs.statSync(dirPath).isDirectory())
      throw Error("请选择有效的文件夹");
    core.store.backupPaths[accountId] = fs.realpathSync(dirPath);
  }
  core.save();
  return core.publicState();
}

/**
 * 规范化分组名称。
 * @param {unknown} name
 * @returns {string}
 */
function normalizeGroupName(core, name) {
  const n = typeof name === "string" ? name.trim() : "";
  if (!n) throw Error("请填写分组名称");
  if (n.length > 40) throw Error("分组名称过长");
  if (/[/\\]/.test(n)) throw Error("分组名称不能包含路径分隔符");
  return n;
}

/**
 * 新建或重命名分组；可同时写入备份路径。
 * @param {{ name: string, oldName?: string, backupPath?: string }} data
 */
function upsertGroup(core, data) {
  const name = core.normalizeGroupName(data?.name);
  if (!core.store.groups) core.store.groups = {};
  const oldName =
    typeof data?.oldName === "string" && data.oldName.trim()
      ? data.oldName.trim()
      : "";
  let entry = { backupPath: "" };
  if (oldName && oldName !== name) {
    if (!core.store.groups[oldName]) throw Error("原分组不存在");
    if (core.store.groups[name]) throw Error("目标分组名称已存在");
    entry = { ...core.store.groups[oldName] };
    delete core.store.groups[oldName];
    core.vault.renameArticleGroup(oldName, name);
  } else if (core.store.groups[name]) {
    entry = { ...core.store.groups[name] };
  }
  if (data?.backupPath != null) {
    const dirPath = String(data.backupPath || "").trim();
    if (!dirPath) entry.backupPath = "";
    else {
      if (!fs.existsSync(dirPath) || !fs.statSync(dirPath).isDirectory())
        throw Error("请选择有效的文件夹");
      entry.backupPath = fs.realpathSync(dirPath);
    }
  }
  core.store.groups[name] = {
    backupPath: entry.backupPath || "",
  };
  saveGroups(core);
  core.save();
  core.reload();
  return core.publicState();
}

/**
 * 删除分组定义（文章上的分组标签保留为普通文本）。
 * @param {string} name
 */
function deleteGroup(core, name) {
  const n = core.normalizeGroupName(name);
  if (!core.store.groups?.[n]) throw Error("分组不存在");
  delete core.store.groups[n];
  saveGroups(core);
  core.save();
  return core.publicState();
}

/**
 * 设置或清除分组的本地同步默认目录。
 * @param {string} name
 * @param {string} [dirPath] 空则清除
 */
function setGroupBackupPath(core, name, dirPath) {
  const n = core.normalizeGroupName(name);
  if (!core.store.groups) core.store.groups = {};
  if (!core.store.groups[n]) core.store.groups[n] = { backupPath: "" };
  if (!dirPath) {
    core.store.groups[n].backupPath = "";
  } else {
    if (typeof dirPath !== "string") throw Error("请选择有效的文件夹");
    if (!fs.existsSync(dirPath) || !fs.statSync(dirPath).isDirectory())
      throw Error("请选择有效的文件夹");
    core.store.groups[n].backupPath = fs.realpathSync(dirPath);
  }
  saveGroups(core);
  core.save();
  return core.publicState();
}

/**
 * 为草稿或已发布文章设置分组标签。
 * @param {{ id?: string, paths?: string|string[], group?: string|null }} data
 */
function setArticleGroup(core, data) {
  const group =
    data?.group == null || data.group === ""
      ? null
      : core.normalizeGroupName(data.group);
  if (group && !core.store.groups?.[group]) {
    if (!core.store.groups) core.store.groups = {};
    core.store.groups[group] = { backupPath: "" };
  }
  const paths = (
    Array.isArray(data?.paths) ? data.paths : data?.paths ? [data.paths] : []
  ).filter((p) => typeof p === "string" && p);
  if (data?.id) {
    const doc = (core.store.documents || []).find((d) => d.id === data.id);
    if (!doc) throw Error("草稿不存在");
    doc.group = group;
    core.vault.saveDoc(doc);
  }
  for (const rel of paths) core.vault.setMarkdownGroup(rel, group);
  core.save();
  core.reload();
  return core.publicState();
}

/**
 * 将已发布文章 Markdown 复制到本地目录（覆盖同名文件）。
 * @param {string} rel vault 相对路径
 * @param {string} destDir 目标文件夹绝对路径
 */
function backupPublished(core, rel, destDir) {
  if (
    typeof rel !== "string" ||
    !rel.includes("/03_Archive/") ||
    !rel.endsWith(".md")
  )
    throw Error("不是已发布文章");
  if (typeof destDir !== "string" || !destDir.trim())
    throw Error("请选择备份目录");
  if (!fs.existsSync(destDir) || !fs.statSync(destDir).isDirectory())
    throw Error("备份目录不存在");
  const from = within(core.vault.root, core.vault.p(rel));
  if (!fs.existsSync(from)) throw Error("文件不存在");
  const name = path.basename(rel);
  const dest = path.join(fs.realpathSync(destDir), name);
  fs.copyFileSync(from, dest);
  return { path: dest, name };
}

/**
 * 在 Finder 中定位或用系统默认应用打开 vault 内 Markdown。
 * @param {string} rel vault 相对路径
 * @param {"reveal"|"open"} mode
 */
function openVaultFile(core, rel, mode) {
  if (typeof rel !== "string" || !rel.endsWith(".md"))
    throw Error("无效路径");
  const abs = within(core.vault.root, core.vault.p(rel));
  if (!fs.existsSync(abs)) throw Error("文件不存在");
  if (process.platform !== "darwin") throw Error("当前仅支持 macOS");
  const { execFileSync } = require("node:child_process");
  execFileSync("open", mode === "reveal" ? ["-R", abs] : [abs]);
  return abs;
}

/**
 * 这篇文章的附件文件夹的绝对路径（正文配图都存在这里）；文件夹还不存在时返回 null。
 * 文件夹跟着文章已有的图片走（见 vault.articleFolder）：草稿看正文，已发布文章读文件；
 * 一张图都没有时按文章文件名找。草稿传 id，已发布文章传 path，没存过的传 title。
 * @param {{ id?: string, path?: string, title?: string }} data
 * @returns {string|null}
 */
function attachmentFolder(core, data = {}) {
  const item = data.id ? core.vault.index[data.id] : undefined;
  const file = item?.path || String(data.path || "");
  let text = "";
  if (item)
    text = core.store.documents.find((d) => d.id === data.id)?.body || "";
  else if (file) text = fs.readFileSync(core.vault.p(file), "utf8");
  const abs = core.vault.p(
    core.vault.articleFolder(
      core.vault.attachmentRefs(text, item?.attachmentAliases),
      path.basename(file, ".md") || data.title,
    ),
  );
  return fs.existsSync(abs) && fs.statSync(abs).isDirectory()
    ? within(core.vault.root, abs)
    : null;
}

/**
 * 在访达中打开这篇文章的附件文件夹。
 * @param {{ id?: string, path?: string, title?: string }} data
 * @returns {string} 打开的文件夹
 */
function openAttachmentFolder(core, data = {}) {
  const abs = attachmentFolder(core, data);
  if (!abs) throw Error("这篇文章还没有附件，插入图片后会自动建文件夹");
  if (process.platform !== "darwin") throw Error("当前仅支持 macOS");
  const { execFileSync } = require("node:child_process");
  execFileSync("open", [abs]);
  return abs;
}

/** 读取归档文章的版本与对话 */
function archiveRecords(core, rel) {
  const found = Object.entries(core.vault.index).find(
    ([, v]) => v.path === rel && v.status === "archive",
  );
  if (!found) return { versions: [], conversations: [], materials: [] };
  const id = found[0],
    read = (folder, extension) => {
      const dir = core.vault.p(core.vault.meta + "/" + folder + "/" + id);
      return fs.existsSync(dir)
        ? fs
            .readdirSync(dir)
            .filter((n) => n.endsWith(extension))
            .map((n) => fs.readFileSync(path.join(dir, n), "utf8"))
        : [];
    };
  return {
    versions: read("versions", ".md").map((raw) => {
      const v = split(raw);
      return {
        name: v.yaml.get("版本名称"),
        at: v.yaml.get("版本时间"),
        body: v.body,
      };
    }),
    conversations: read("conversations", ".json").map(JSON.parse),
    materials:
      core.vault.json(core.vault.meta + "/articles/" + id + ".json", {})
        .materials || [],
  };
}
/** 分组在内容仓库里的位置（相对仓库根目录） */
function groupsFile(core) {
  return core.vault.meta + "/groups.json";
}

/**
 * 读取仓库里的分组。仓库里还没有这个文件、而 workspace.json 里还留着旧的 groups 键时，
 * 把旧分组迁进来：先备份 workspace.json，再写仓库，然后把旧的 groups 键去掉。迁移只发生一次。
 * 只认 workspace.json 里的旧键，不认内存里的分组——切换仓库时，内存里是上一个仓库的分组。
 * @returns {Record<string, { backupPath: string }>}
 */
function loadGroups(core) {
  const file = groupsFile(core);
  const abs = core.vault.p(file);
  if (fs.existsSync(abs)) {
    try {
      return core.vault.json(file, {});
    } catch {
      // 文件损坏：留个底，当作没有分组，不让仓库打不开
      fs.copyFileSync(
        abs,
        abs.replace(/groups\.json$/, "groups.corrupt." + Date.now() + ".json"),
      );
      return {};
    }
  }
  const ws = path.join(core.data, "workspace.json");
  let settings = null;
  try {
    settings = JSON.parse(fs.readFileSync(ws, "utf8"));
  } catch {}
  const legacy =
    settings?.groups && typeof settings.groups === "object" ? settings.groups : {};
  if (!Object.keys(legacy).length) return {};
  if (fs.existsSync(ws))
    fs.copyFileSync(ws, path.join(core.data, "workspace." + Date.now() + ".json"));
  try {
    core.vault.writeJSON(file, legacy);
  } catch (e) {
    // 仓库写不进去：旧数据留在 workspace.json 里，下次打开再试
    console.error("分组迁移失败：" + e.message);
    return legacy;
  }
  if (settings && typeof settings === "object") {
    delete settings.groups;
    fs.writeFileSync(ws + ".tmp", JSON.stringify(settings, null, 2));
    fs.renameSync(ws + ".tmp", ws);
  }
  return legacy;
}

/** 把当前分组写进仓库 */
function saveGroups(core) {
  core.vault.writeJSON(groupsFile(core), core.store.groups || {});
}

module.exports = {
  readPublished,
  setAccountBackupPath,
  normalizeGroupName,
  upsertGroup,
  deleteGroup,
  setGroupBackupPath,
  setArticleGroup,
  loadGroups,
  saveGroups,
  backupPublished,
  openVaultFile,
  openAttachmentFolder,
  archiveRecords,
};
