const fs = require("node:fs");
const path = require("node:path");
const { folderOf, encodeRef } = require("../vault.cjs");

const isArticle = (rel) => /\/0[23]_(?:Drafts|Archive)\//.test(rel);
const accountOf = (rel) => rel.split("/")[0];
const byZh = (a, b) => a.localeCompare(b, "zh");

/**
 * 每篇用到了附件图片的文章：用到了哪几个文件夹、各几张，该合到哪一个。
 * 目标和 vault.articleFolder 同一个规矩：有和文章同名的文件夹就用它，没有才取最早创建的（见 earliestFolder）。
 */
function articles(v, usage, account) {
  const out = [];
  for (const note of usage.notes) {
    if (!isArticle(note.rel)) continue;
    if (account && accountOf(note.rel) !== account) continue;
    const count = new Map();
    for (const abs of note.files) {
      const folder = folderOf(path.relative(v.root, abs));
      count.set(folder, (count.get(folder) || 0) + 1);
    }
    const own = v.attachmentFolder(path.posix.basename(note.rel, ".md"));
    const target = count.has(own)
      ? own
      : v.earliestFolder([...count.keys()]);
    out.push({
      rel: note.rel,
      files: note.files,
      target,
      // 目标文件夹排在最前
      folders: [...count]
        .map(([folder, count]) => ({ folder, count }))
        .sort((a, b) => (a.folder === target ? -1 : b.folder === target ? 1 : byZh(a.folder, b.folder))),
      scattered: count.size > 1,
    });
  }
  return out.sort((a, b) => byZh(a.rel, b.rel));
}

/** 没被用到的图片，按所在的文件夹归并；直接放在 Attachment 下的那一组 name 是空串 */
function unusedIn(v, usage) {
  const groups = new Map();
  let count = 0,
    bytes = 0;
  for (const abs of usage.images.list) {
    if (usage.used.has(abs)) continue;
    const rel = path.relative(v.root, abs),
      folder = folderOf(rel),
      size = fs.statSync(abs).size;
    count++;
    bytes += size;
    const g = groups.get(folder) || {
      folder,
      name: folder === "Attachment" ? "" : path.posix.basename(folder),
      count: 0,
      bytes: 0,
      samples: [],
      srcs: [],
    };
    g.count++;
    g.bytes += size;
    // 最多带四张缩略图
    if (g.samples.length < 4) {
      g.samples.push(rel);
      g.srcs.push("inkasset://vault/" + encodeRef(rel));
    }
    groups.set(folder, g);
  }
  return {
    count,
    bytes,
    folders: [...groups.values()].sort((a, b) => byZh(a.folder, b.folder)),
  };
}

/** 附件库顶层空着的文件夹（只剩 .DS_Store 的也算） */
function emptyFolders(v) {
  const root = v.p("Attachment");
  if (!fs.existsSync(root)) return [];
  return fs
    .readdirSync(root, { withFileTypes: true })
    .filter(
      (e) =>
        e.isDirectory() &&
        !e.name.startsWith(".") &&
        fs.readdirSync(path.join(root, e.name)).every((n) => n.startsWith(".")),
    )
    .map((e) => "Attachment/" + e.name)
    .sort(byZh);
}

/**
 * 附件库现状：哪些文章有图片要合并、哪些图片没被用到、哪些文件夹空着。只读，不改任何东西。
 * 「用到」看所有文章和笔记里的引用（见 vault.attachmentUsage）。
 * 图片不止一处、但各在各的位置的文章不算要合并（比如和别的文章共用的图已经在先创建的文件夹里）。
 * @param {object} core
 * @param {{ account?: string }} [data] 只看这个账号的文章。没被用到的图片不分账号：附件库是所有账号共用的
 * @returns {{ scattered: Array<{ path: string, account: string, title: string, target: string, folders: Array<{ folder: string, count: number }>, staying: Array<{ folder: string, count: number }> }>, unused: { count: number, bytes: number, folders: Array<{ folder: string, name: string, count: number, bytes: number, samples: string[], srcs: string[] }> }, empty: string[] }}
 *   staying：这篇文章和别的文章共用、留在原处的图，按文件夹计数
 */
function scan(core, data = {}) {
  const v = core.vault,
    usage = v.attachmentUsage();
  const moves = mergePlan(v, usage, data.account);
  const scattered = [];
  for (const a of articles(v, usage, data.account)) {
    if (!a.files.some((abs) => moves.has(abs))) continue;
    const staying = new Map();
    for (const abs of a.files) {
      const folder = folderOf(path.relative(v.root, abs));
      if (folder !== a.target && !moves.has(abs))
        staying.set(folder, (staying.get(folder) || 0) + 1);
    }
    scattered.push({
      path: a.rel,
      account: accountOf(a.rel),
      title: path.posix.basename(a.rel, ".md"),
      target: a.target,
      folders: a.folders,
      staying: [...staying].map(([folder, count]) => ({ folder, count })),
    });
  }
  return {
    scattered,
    unused: unusedIn(v, usage),
    empty: emptyFolders(v),
  };
}

/**
 * 要搬哪些图、搬到哪：一张图放在引用它的文章的目标文件夹里最早创建的那个，
 * 所以多篇共用的图归先创建的文件夹，另一篇的引用跟着改。
 * 只因为范围内有文章的图片不止一处才搬；范围内没有这样的文章就什么都不动。
 * @returns {Map<string, string>} 图片的绝对路径 → 目标文件夹
 */
function mergePlan(v, usage, account) {
  const refs = new Map();
  for (const a of articles(v, usage))
    for (const abs of a.files) {
      if (!refs.has(abs)) refs.set(abs, []);
      refs.get(abs).push(a);
    }
  const plan = new Map();
  for (const [abs, who] of refs) {
    const home = v.earliestFolder(who.map((a) => a.target));
    if (folderOf(path.relative(v.root, abs)) === home) continue;
    if (!who.some((a) => a.scattered && (!account || accountOf(a.rel) === account)))
      continue;
    plan.set(abs, home);
  }
  return plan;
}

/**
 * 整理附件：action 是 "merge"（分散的图片合到同一个文件夹）或 "clean"（没被用到的图片和空文件夹移到废纸篓）。
 * 做之前重新检查一遍：对话框里看到的是当时的情况，真动手时按现在的算。
 * @param {object} core
 * @param {{ action: "merge"|"clean", account?: string }} data
 */
async function organize(core, data = {}) {
  if (data.action !== "merge" && data.action !== "clean")
    throw Error("未知的整理操作");
  if (core.active) throw Error("请等待 AI 完成后再操作");
  core.save();
  const v = core.vault,
    usage = v.attachmentUsage();
  let result;
  if (data.action === "merge") {
    const moves = mergePlan(v, usage, data.account);
    const count = articles(v, usage, data.account).filter((a) =>
      a.files.some((abs) => moves.has(abs)),
    ).length;
    const { moved, pruned } = v.relocate(
      [...moves].map(([abs, folder]) => [path.relative(v.root, abs), folder]),
      "",
      usage,
    );
    result = { action: "merge", articles: count, moved: moved.length, pruned };
  } else {
    // 废纸篓只有桌面端有（main.cjs 挂在 core.trash 上）
    if (typeof core.trash !== "function")
      throw Error("网页版不能移到废纸篓，请在桌面端清理");
    const errors = [];
    let images = 0,
      bytes = 0,
      folders = 0;
    for (const abs of usage.images.list) {
      if (usage.used.has(abs)) continue;
      try {
        const size = fs.statSync(abs).size;
        await core.trash(abs);
        images++;
        bytes += size;
      } catch (e) {
        errors.push({ path: path.relative(v.root, abs), message: e.message });
      }
    }
    for (const folder of emptyFolders(v)) {
      try {
        await core.trash(v.p(folder));
        folders++;
      } catch (e) {
        errors.push({ path: folder, message: e.message });
      }
    }
    v.assetList = v.attachmentImages().list;
    result = { action: "clean", images, bytes, folders, errors };
  }
  return { ...core.reload(), dataPath: core.data, result };
}

module.exports = { scan, organize };
