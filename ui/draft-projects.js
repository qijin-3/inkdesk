import { esc, fmtCount } from "./dom.js";
import { accountAvatarHtml, accountOf } from "./accounts.js";

/** 草稿前的账号头像（全部账号范围）；找不到对应账号就不显示 */
function accountBadgeHtml(owner, accounts = []) {
  const a = accountOf(accounts, owner);
  return a ? `<span class="doc-account">${accountAvatarHtml(a)}</span>` : "";
}

/** 占位标题：空、当前占位名或旧文档里的「未命名文章」都算未命名，可被正文首句覆盖 */
export const PLACEHOLDER_TITLE = "未命名草稿";

/** 改名前的占位标题：旧草稿的文件名和标题里还是它 */
export const LEGACY_PLACEHOLDER_TITLE = "未命名文章";

/** X 模式本地备忘名默认截断长度（帖文首句） */
export const X_TITLE_MAX = 40;

/** 一行只有图片（Markdown 图片或 HTML 的 img）：把它们去掉之后什么都不剩 */
const isImageLine = (line) =>
  !line
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/<[^>]+>/g, "")
    .trim();

/**
 * 从正文取首行非空文本作本地备忘名（去掉 Markdown 标题标记，跳过只有图片的行）。
 * 跳过图片行：帖文以图片开头时，标题曾是那行图片地址，文章文件名、附件文件夹名跟着变成一长串符号。
 * @param {string} [body]
 * @param {number} [max]
 * @returns {string}
 */
export function firstLineTitle(body, max = X_TITLE_MAX) {
  const line = String(body || "")
    .split(/\r?\n/)
    .map((l) => l.replace(/^#+\s*/, "").trim())
    .find((l) => l && !isImageLine(l));
  if (!line) return "";
  const n = Number(max);
  const limit = Number.isFinite(n) && n > 0 ? n : X_TITLE_MAX;
  return line.slice(0, limit);
}

/**
 * 是否为占位/空标题（可自动用正文首句填充）。
 * @param {unknown} title
 */
export function isPlaceholderTitle(title) {
  const t = String(title || "").trim();
  return !t || t === PLACEHOLDER_TITLE || t === LEGACY_PLACEHOLDER_TITLE;
}

/**
 * 草稿标题的显示写法：空或占位（含旧文档里的「未命名文章」）统一显示为当前占位名。
 * @param {unknown} title
 * @returns {string}
 */
export function draftDisplayTitle(title) {
  return isPlaceholderTitle(title) ? PLACEHOLDER_TITLE : String(title);
}

/**
 * 标题为空或占位时，用正文首句写入 doc.title。
 * @param {{ title?: string, body?: string }|null|undefined} doc
 * @param {number} [max]
 * @returns {boolean} 是否已改写
 */
export function fillTitleFromBody(doc, max = X_TITLE_MAX) {
  if (!doc || !isPlaceholderTitle(doc.title)) return false;
  const next = firstLineTitle(doc.body, max);
  if (!next) return false;
  doc.title = next;
  return true;
}

/**
 * 从草稿相对路径取出项目名：02_Drafts 下一级子文件夹。
 * 根目录草稿（无子文件夹）返回 null。
 * @param {string|{ path?: string }|null|undefined} docOrPath
 * @returns {string|null}
 */
export function draftProjectOf(docOrPath) {
  const raw =
    typeof docOrPath === "string" ? docOrPath : docOrPath?.path;
  const parts = String(raw || "")
    .replace(/\\/g, "/")
    .split("/")
    .filter(Boolean);
  const i = parts.indexOf("02_Drafts");
  if (i < 0) return null;
  // …/02_Drafts/file.md → 无项目；…/02_Drafts/项目/file.md → 项目
  if (parts.length <= i + 2) return null;
  const name = parts[i + 1];
  return name || null;
}

/**
 * 按本地草稿的子文件夹分组。未分组在前，项目名中文排序。
 * 会并入 emptyProjects 中尚无文档的空文件夹。
 * @param {Array<{ path?: string, updated?: string }>} docs
 * @param {string[]} [emptyProjects]
 * @returns {{ ungrouped: typeof docs, projects: Array<{ name: string, docs: typeof docs }> }}
 */
export function groupDraftsByProject(docs, emptyProjects = []) {
  const ungrouped = [];
  const map = new Map();
  for (const d of docs || []) {
    const name = draftProjectOf(d);
    if (!name) {
      ungrouped.push(d);
      continue;
    }
    if (!map.has(name)) map.set(name, []);
    map.get(name).push(d);
  }
  for (const name of emptyProjects || []) {
    if (name && !map.has(name)) map.set(name, []);
  }
  const projects = [...map.entries()]
    .sort((a, b) => a[0].localeCompare(b[0], "zh"))
    .map(([name, list]) => ({ name, docs: list }));
  return { ungrouped, projects };
}

/**
 * 单篇草稿侧栏按钮。
 * @param {{ id: string, title?: string, updated?: string, body?: string }} d
 * @param {string|null|undefined} selectedId
 * @param {string} [lead] 标题前的小块（全部账号范围下是账号头像）
 */
export function draftDocButtonHtml(d, selectedId, lead = "") {
  const updated = d.updated
    ? new Date(d.updated).toLocaleDateString("zh-CN")
    : "";
  const words = (d.body || "").length;
  const meta = updated ? `${updated} · ${fmtCount(words)} 字` : `${fmtCount(words)} 字`;
  const cls = ["doc", lead && "has-account", selectedId === d.id && "selected"]
    .filter(Boolean)
    .join(" ");
  return `<button type="button" class="${cls}" draggable="true" data-id="${esc(d.id)}">${lead}<span>${esc(draftDisplayTitle(d.title))}</span><small>${esc(meta)}</small></button>`;
}

/**
 * 「我的草稿」列表 HTML：根目录草稿 + 项目文件夹分组（可展开/收起）。
 * @param {Array<{ id: string, path?: string, title?: string, updated?: string, body?: string }>} docs
 * @param {string|null|undefined} selectedId
 * @param {{ closed: string, open: string }} folderIcons
 * @param {{ collapsed?: Iterable<string>, projects?: string[], flat?: boolean, accounts?: Array<object> }} [opts]
 *   flat：全部账号范围，不按文件夹分组、每条带账号头像（顺序由调用方排好）
 */
export function draftsSidebarHtml(docs, selectedId, folderIcons, opts = {}) {
  if (opts.flat) {
    if (!docs.length) return '<p class="muted">从一个想法开始。</p>';
    return docs
      .map((d) => draftDocButtonHtml(d, selectedId, accountBadgeHtml(d.account, opts.accounts)))
      .join("");
  }
  const collapsed = new Set(opts.collapsed || []);
  const { ungrouped, projects } = groupDraftsByProject(
    docs,
    opts.projects || [],
  );
  if (!ungrouped.length && !projects.length)
    return '<p class="muted">从一个想法开始。</p>';
  const parts = [];
  for (const d of ungrouped) parts.push(draftDocButtonHtml(d, selectedId));
  for (const p of projects) {
    const isCollapsed = collapsed.has(p.name);
    const icon = isCollapsed
      ? folderIcons.closed || folderIcons.open || ""
      : folderIcons.open || folderIcons.closed || "";
    parts.push(
      `<div class="docs-project${isCollapsed ? " is-collapsed" : ""}" data-project="${esc(p.name)}" data-drop-project="${esc(p.name)}"><button type="button" class="docs-project-head" data-toggle-project="${esc(p.name)}" aria-expanded="${isCollapsed ? "false" : "true"}" title="${isCollapsed ? "展开" : "收起"}">${icon}<span>${esc(p.name)}</span></button><div class="docs-project-body">${p.docs.map((d) => draftDocButtonHtml(d, selectedId)).join("")}</div></div>`,
    );
  }
  return parts.join("");
}
