import { esc, fmtCount } from "./dom.js";
import { accountAvatarHtml, accountLabelOf } from "./accounts.js";
import { draftDisplayTitle } from "./draft-projects.js";
import { I } from "../icons.js";
import { WEEKDAYS, monthDay } from "../calendar.cjs";

/** 每格直接显示的条目上限，多出的折成「还有 N 篇」 */
export const MAX_PER_CELL = 2;

const avatarOf = (accounts, id) => accounts.find((a) => a.id === id);
const avatar = (a, cls) =>
  a ? `<span class="${cls}">${accountAvatarHtml(a)}</span>` : "";

/**
 * 日历条目：已发布 / 计划 / 未排期共用的卡片。
 * 属性一律用 data-cal-*：renderer 会给页面内所有 [data-id]、[data-account]
 * 绑「打开草稿 / 切换账号」，同名会被覆盖。
 */
function chipHtml(item, kind, view) {
  const working = kind !== "published" && view.busy?.id === item.id;
  const name = draftDisplayTitle(item.title);
  const text = `<span class="cal-chip-text">${esc(name)}</span>`;
  if (kind === "published")
    return `<button type="button" class="cal-chip is-published" data-cal-published="${esc(item.path)}" title="${esc(name)}">${view.all ? avatar(avatarOf(view.accounts, item.account), "cal-avatar") : ""}${text}</button>`;
  const late = kind === "planned" && item.overdue;
  const attr = kind === "planned" ? "data-cal-draft" : "data-cal-unscheduled";
  // 未排期的草稿除了拖，还可以点一下选日期
  const tip =
    kind === "unscheduled" ? `${name}：拖到某一天，或点这里选日期` : name;
  return `<button type="button" class="cal-chip is-${kind}${late ? " is-late" : ""}" ${attr}="${esc(item.id)}" draggable="${working ? "false" : "true"}"${working ? " disabled" : ""} title="${esc(tip)}">${view.all && kind === "planned" ? avatar(avatarOf(view.accounts, item.account), "cal-avatar") : ""}${text}${late ? '<em class="cal-late">逾期</em>' : ""}</button>`;
}

function gridHtml(model, view) {
  const cells = [];
  const blank = () => '<div class="cal-cell is-blank" aria-hidden="true"></div>';
  for (let i = 0; i < model.offset; i++) cells.push(blank());
  for (const d of model.days) {
    const shown = d.items.slice(0, MAX_PER_CELL);
    const more = d.items.length - shown.length;
    const selected = d.date === view.selected;
    const label = `${monthDay(d.date)} 周${WEEKDAYS[d.weekday]}${d.today ? "，今天" : ""}${d.items.length ? `，${fmtCount(d.items.length)} 篇` : ""}`;
    cells.push(
      `<div class="cal-cell${d.weekday >= 5 ? " is-weekend" : ""}${d.today ? " is-today" : ""}${selected ? " is-selected" : ""}" data-cal-date="${d.date}"><button type="button" class="cal-day" data-cal-day="${d.date}" aria-pressed="${selected}" aria-label="${label}"${d.today ? ' aria-current="date"' : ""}>${d.day}</button>${shown.length ? `<div class="cal-chips">${shown.map((it) => chipHtml(it, it.kind, view)).join("")}</div>` : ""}${more > 0 ? `<button type="button" class="cal-more" data-cal-more="${d.date}">还有 ${fmtCount(more)} 篇</button>` : ""}</div>`,
    );
  }
  while (cells.length % 7) cells.push(blank());
  return cells.join("");
}

/**
 * 点某一天后贴着格子弹出的浮层：这一天的全部条目和操作。
 * 事件在 ui/calendar.js 绑（浮层挂在页面外层，收不到 #main 的点击）。
 * @param {object} day model.days 里的一天
 * @param {object} view
 * @param {boolean} canPick 有没有待排期的草稿
 */
export function dayPopHtml(day, view, canPick) {
  const planned = day.items.filter((it) => it.kind === "planned");
  const published = day.items.filter((it) => it.kind === "published");
  const count = [
    planned.length && `${fmtCount(planned.length)} 篇计划`,
    published.length && `${fmtCount(published.length)} 篇已发布`,
  ]
    .filter(Boolean)
    .join(" · ");
  const rows = planned
    .map((it) => {
      const working = view.busy?.id === it.id;
      const off = working ? " disabled" : "";
      const status = working
        ? view.busy.kind === "publish"
          ? "正在发布…"
          : "正在排期…"
        : "";
      return `<div class="cal-row">${chipHtml(it, "planned", view)}${status ? `<span class="cal-status">${status}</span>` : ""}<span class="cal-row-actions"><button type="button" data-cal-reschedule="${esc(it.id)}"${off}>改期</button><button type="button" data-cal-unschedule="${esc(it.id)}"${off}>取消排期</button><button type="button" class="primary" data-cal-publish="${esc(it.id)}"${off}>发布</button></span></div>`;
    })
    .join("");
  const done = published
    .map((it) => `<div class="cal-row">${chipHtml(it, "published", view)}</div>`)
    .join("");
  const body =
    rows && done
      ? `${rows}<div class="cal-day-group-title">已发布</div>${done}`
      : rows || done || '<p class="cal-empty">还没有安排</p>';
  return `<div class="cal-day-title"><strong>${monthDay(day.date)}</strong><span>周${WEEKDAYS[day.weekday]}</span>${count ? `<span class="cal-count">${count}</span>` : ""}</div>${body}${canPick ? '<div class="cal-day-actions"><button type="button" data-cal-pick>选一篇草稿排到这天</button></div>' : ""}`;
}

/** 未排期草稿：一篇一行；全部账号按账号分组 */
function trayHtml(model, view) {
  const list = model.unscheduled;
  const groups = [];
  for (const d of list) {
    let g = groups.find((x) => x.id === d.account);
    if (!g) groups.push((g = { id: d.account, items: [] }));
    g.items.push(d);
  }
  const order = view.accounts.map((a) => a.id);
  groups.sort((x, y) => order.indexOf(x.id) - order.indexOf(y.id));
  const body = !list.length
    ? '<p class="cal-empty">没有待排期的草稿</p>'
    : view.all
      ? groups
          .map((g) => {
            const a = avatarOf(view.accounts, g.id);
            return `<div class="cal-tray-group"><div class="cal-group-line">${avatar(a, "cal-avatar-lg")}<span>${esc(a?.label || accountLabelOf(view.accounts, g.id))} · ${fmtCount(g.items.length)} 篇</span></div><div class="cal-tray-chips">${g.items.map((d) => chipHtml(d, "unscheduled", view)).join("")}</div></div>`;
          })
          .join("")
      : `<div class="cal-tray-chips">${list.map((d) => chipHtml(d, "unscheduled", view)).join("")}</div>`;
  return `<div class="cal-tray${list.length ? "" : " is-empty"}"><div class="cal-tray-head"><strong>未排期</strong><span class="cal-count">${fmtCount(list.length)} 篇草稿</span>${list.length ? '<span class="cal-hint">拖到某一天，或点草稿选日期</span>' : ""}</div>${body}</div>`;
}

/**
 * 日历页 HTML（页头 + 月历 + 未排期）。纯字符串，事件在 ui/calendar.js 绑。
 * 范围跟着侧栏走（选中的是某个账号还是「总览」），页面上不再有范围切换。
 * 点某一天的内容不在页面里，由 dayPopHtml 生成浮层；收起时只剩月份条。
 * @param {ReturnType<import("../calendar.cjs").monthEvents>} model
 * @param {{ all: boolean, selected: string|null, collapsed?: boolean, busy: { id: string, kind: string }|null, accounts: Array<object> }} view
 */
export function calendarHtml(model, view) {
  const legend = `<div class="cal-legend"><span><i class="cal-dot is-published"></i>已发布 ${fmtCount(model.published)}</span><span><i class="cal-dot is-planned"></i>计划 ${fmtCount(model.planned)}</span>${model.undated ? `<span class="cal-undated" title="有 ${fmtCount(model.undated)} 篇已发布文章没填发布时间，不进日历">未填发布时间 ${fmtCount(model.undated)}</span>` : ""}</div>`;
  // 展开收起是图标加文字：收起时箭头朝下（点开），展开时朝上（收起）
  const toggle = `<button type="button" class="ghost cal-toggle" data-cal-toggle aria-expanded="${view.collapsed ? "false" : "true"}">${view.collapsed ? I.chevronDown() : I.chevronUp()}${view.collapsed ? "展开" : "收起"}</button>`;
  return `<header><div class="header-lead"><h1 class="dashboard-tagline">日历</h1></div></header><section class="dashboard cal-page${view.collapsed ? " is-collapsed" : ""}"><div class="cal-card"><div class="cal-bar"><div class="cal-month"><button type="button" class="ghost icon-btn" data-cal-shift="-1" aria-label="上个月" title="上个月">${I.chevronLeft()}</button><strong>${model.year}年${model.month}月</strong><button type="button" class="ghost icon-btn" data-cal-shift="1" aria-label="下个月" title="下个月">${I.chevronRight()}</button><button type="button" class="ghost cal-today" data-cal-today>今天</button></div>${legend}${toggle}</div><div class="cal-weekdays" aria-hidden="true">${WEEKDAYS.map((w) => `<div>${w}</div>`).join("")}</div><div class="cal-grid">${gridHtml(model, view)}</div></div>${trayHtml(model, view)}</section>`;
}

/** 没有账号时的日历页 */
export function calendarEmptyHtml() {
  return `<header><div class="header-lead"><h1 class="dashboard-tagline">日历</h1></div></header><section class="dashboard cal-page"><p class="cal-empty">请在设置中添加账号</p></section>`;
}
