import { esc, fmtCount } from "./dom.js";
import { accountAvatarHtml, accountModeLabel } from "./accounts.js";
import { I } from "../icons.js";
import { WEEKDAYS, weekdayIndex } from "../calendar.cjs";

const avatar = (accounts, id, cls) => {
  const a = accounts.find((x) => x.id === id);
  return a ? `<span class="${cls}">${accountAvatarHtml(a)}</span>` : "";
};

/** 账号卡：点卡片切到该账号并打开它的仪表盘 */
function accountCardHtml(a) {
  const foot = [
    a.unscheduled ? `${fmtCount(a.unscheduled)} 篇未排期` : "",
    a.lastPublished ? `上次发布 ${a.lastPublished}` : "还没有发布记录",
  ]
    .filter(Boolean)
    .join(" · ");
  return `<button type="button" class="ov-account" data-cal-account="${esc(a.id)}"><span class="ov-account-top"><span class="ov-account-avatar">${accountAvatarHtml(a)}</span><span class="ov-account-name">${esc(a.label)}<em class="ov-mode">${esc(accountModeLabel(a.mode))}</em></span>${I.chevronRight({ size: 16, className: "ov-go" })}</span><span class="ov-stats"><span><small>草稿</small><strong>${a.drafts}</strong></span><span><small>本月已发布</small><strong>${a.monthPublished}</strong></span><span><small>7 天内计划</small><strong>${a.upcoming}</strong></span></span><span class="ov-foot">${foot}</span></button>`;
}

/** 列表行：计划项点开草稿，已发布点开预览 */
function rowHtml(r, kind, accounts) {
  const attr =
    kind === "draft"
      ? `data-cal-draft="${esc(r.id)}"`
      : `data-cal-published="${esc(r.path)}"`;
  return `<button type="button" class="ov-row" ${attr}><span class="ov-date">${Number(r.date.slice(5, 7))}/${r.date.slice(8, 10)}</span><span class="ov-weekday">周${WEEKDAYS[weekdayIndex(r.date)]}</span>${avatar(accounts, r.account, "cal-avatar")}<span class="ov-title">${esc(r.title)}</span>${r.overdue ? '<em class="cal-late">逾期</em>' : ""}</button>`;
}

/**
 * 全部账号的仪表盘（原总览页的内容）：仪表盘的页眉 + 账号卡 + 两张列表。纯字符串，事件在 bindOverview 绑。
 * @param {object} model overviewModel() 的结果
 * @param {Array<object>} accounts state.accounts
 */
export function overviewHtml(model, accounts) {
  // 页眉和单个账号的仪表盘一致（口号 + 刷新），不带「更新数据」：导入数据属于某个账号
  const header = `<header><div class="header-lead"><h1 class="dashboard-tagline">让每一次表达，都有回响。</h1></div><div class="header-actions"><button type="button" id="refresh-dashboard" class="ghost icon-btn" title="从磁盘同步本地数据" aria-label="刷新">${I.refresh({ size: 18 })}</button></div></header>`;
  if (!model.accounts.length)
    return `${header}<section class="dashboard ov-page"><p class="cal-empty">请在设置中添加账号</p></section>`;
  const upcoming = model.upcoming.length
    ? model.upcoming.map((r) => rowHtml(r, "draft", accounts)).join("")
    : '<p class="cal-empty">接下来 14 天没有计划发布的草稿</p>';
  const recent = model.recent.length
    ? model.recent.map((r) => rowHtml(r, "published", accounts)).join("")
    : '<p class="cal-empty">还没有发布记录</p>';
  return `${header}<section class="dashboard ov-page"><div class="ov-accounts">${model.accounts.map(accountCardHtml).join("")}</div><div class="ov-two"><div class="ov-list"><h3 class="ov-list-head">接下来 14 天<span class="cal-count">${fmtCount(model.upcoming.length)} 篇计划</span><button type="button" class="ghost" data-cal-board>查看排期看板</button></h3>${upcoming}</div><div class="ov-list"><h3 class="ov-list-head">最近发布</h3>${recent}</div></div></section>`;
}

/**
 * 绑定全部账号仪表盘上的点击。
 * @param {HTMLElement} root #main
 * @param {{ account: (id: string) => void, board: () => void, openDraft: (id: string) => void, openPublished: (rel: string) => void }} on
 */
export function bindOverview(root, on) {
  root.onclick = (e) => {
    const el = e.target.closest(
      "[data-cal-account], [data-cal-draft], [data-cal-published], [data-cal-board]",
    );
    if (!el) return;
    if (el.hasAttribute("data-cal-account")) return on.account(el.dataset.calAccount);
    if (el.hasAttribute("data-cal-board")) return on.board();
    if (el.hasAttribute("data-cal-draft")) return on.openDraft(el.dataset.calDraft);
    on.openPublished(el.dataset.calPublished);
  };
}
