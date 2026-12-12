import { esc } from "./dom.js";
import { accountAvatarHtml, sameAccount } from "./accounts.js";
import { draftsSidebarHtml } from "./draft-projects.js";
import { I } from "../icons.js";

/**
 * 账号栏：最左是「总览」（全部账号），后面是各账号头像，选中的那个带蓝点。
 * @param {Array<object>} accounts state.accounts
 * @param {"account"|"all"} scope
 * @param {string} account 当前账号
 */
export function accountBarHtml(accounts, scope, account) {
  const avatars = accounts
    .map((a) => {
      const on = scope !== "all" && sameAccount(account, a.id);
      return `<button type="button" class="account-avatar-btn ${on ? "active" : ""}" data-account="${esc(a.id)}" title="${esc(a.label)}" aria-label="${esc(a.label)}">${accountAvatarHtml(a)}</button>`;
    })
    .join("");
  return `<button type="button" class="account-avatar-btn account-all-btn ${scope === "all" ? "active" : ""}" data-scope="all" title="总览" aria-label="总览" aria-pressed="${scope === "all"}">${I.overview({ size: 18 })}</button>${avatars || `<p class="account-empty">请在设置中添加账号</p>`}`;
}

/**
 * 侧栏 HTML：账号栏、导航、我的草稿。纯字符串，事件在 renderer 的 render() 里绑。
 * 导航里的每一项在两种范围下都有：选「总览」时各页显示全部账号的内容。
 * @param {object} v
 * @param {"account"|"all"} v.scope
 * @param {string} v.account 当前账号
 * @param {string} v.page
 * @param {string} v.publishedBack 已发布预览返回到哪一页
 * @param {Array<object>} v.docs 侧栏要显示的草稿（已按范围筛好）
 * @param {string|null|undefined} v.selectedId
 * @param {{ closed: string, open: string }} v.folderIcons
 * @param {Parameters<typeof draftsSidebarHtml>[3]} v.draftOpts
 */
export function sidebarHtml(v) {
  const { scope, page, publishedBack: back } = v;
  const chosen = (id) =>
    page === id || (page === "published-preview" && back === id)
      ? "chosen"
      : "";
  const nav = [
    ["dashboard", "仪表盘", I.dashboard()],
    ["calendar", "日历", I.calendar()],
    ["topics", "灵感库", I.lightbulb()],
    ["materials", "素材库", I.library()],
  ]
    .map(
      ([id, label, icon]) =>
        `<button data-page="${id}" class="${chosen(id)}">${icon} <span>${label}</span></button>`,
    )
    .join("");
  return `<aside class="sidebar"><div class="account">${accountBarHtml(v.accounts, scope, v.account)}</div><nav>${nav}<button data-page="settings" class="${page === "settings" || page === "account" ? "chosen" : ""}">${I.settings()} <span>设置</span></button></nav><div class="list-head">我的草稿 <span class="list-head-actions"><button type="button" id="new-folder" title="新建文件夹" aria-label="新建文件夹"${scope === "all" ? " hidden" : ""}>${I.folderClosed({ size: 16 })}</button><button type="button" id="new" title="新建文章" aria-label="新建文章">${I.plus()}</button></span></div><div class="docs" data-drop-project="">${draftsSidebarHtml(v.docs, v.selectedId, v.folderIcons, v.draftOpts)}</div></aside>`;
}
