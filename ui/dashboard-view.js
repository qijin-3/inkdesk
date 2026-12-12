import { esc, fmtCount } from "./dom.js";
import { I } from "../icons.js";
import { groupChipHtml } from "./groups.js";
import { formatDelta } from "./metrics.js";
import { sameAccount } from "./accounts.js";

/**
 * 仪表盘的数据整理加模板：统计卡、发布日历的容器、已发布表格。
 * 只读不写：排序字段和选中项的修正结果一并返回，由调用方写回状态。
 * @param {object} st 应用状态
 * @param {{ account: string, sort: string, selected: Set<string>, xMode: boolean }} view
 * @returns {{ html: string, rows: object[], sorted: object[], sort: string, selected: Set<string> }}
 */
export function dashboardModel(st, { account, sort, selected, xMode }) {
  const rows = st.metrics.filter((r) => sameAccount(r["账号"], account));
  const deltas = st.metricDeltas?.[account] || null;
  const sum = (k) =>
    rows.some((r) => r[k] !== null)
      ? fmtCount(rows.reduce((s, r) => s + (r[k] || 0), 0))
      : "—";
  /** 卡片数值旁的增减标记 */
  const deltaMark = (key) => {
    const text = formatDelta(deltas?.[key]);
    if (!text) return "";
    const cls = Number(deltas[key]) > 0 ? "up" : "down";
    return `<em class="delta ${cls}">${text}</em>`;
  };
  /** 表格单元格增减 */
  const cellDelta = (path, key) => {
    const text = formatDelta(deltas?.articles?.[path]?.[key]);
    if (!text) return "";
    const cls = Number(deltas.articles[path][key]) > 0 ? "up" : "down";
    return ` <em class="delta ${cls}">${text}</em>`;
  };
  const sortKeys = xMode
    ? [
        ["曝光", "按曝光"],
        ["点赞", "按点赞"],
        ["回复", "按回复"],
        ["转发", "按转发"],
        ["日期", "按日期"],
      ]
    : [
        ["阅读", "按阅读量"],
        ["收藏", "按收藏"],
        ["点赞", "按点赞"],
        ["涨粉", "按涨粉"],
        ["日期", "按日期"],
      ];
  const allowedSort = new Set(sortKeys.map(([k]) => k));
  let metricsSort = sort;
  // 排序值对当前账号类型无效时（比如从公众号切到 X）回到默认的「日期」
  if (!allowedSort.has(metricsSort)) metricsSort = "日期";
  /** 按当前排序字段排列已发布文章 */
  const sorted = [...rows].sort((a, b) => {
    if (metricsSort === "日期")
      return String(b["日期"] || "").localeCompare(String(a["日期"] || ""));
    return (b[metricsSort] || 0) - (a[metricsSort] || 0);
  });
  const validPaths = new Set(sorted.map((r) => r.path));
  selected = new Set([...selected].filter((p) => validPaths.has(p)));
  const selectedCount = selected.size;
  const allSelected = sorted.length > 0 && selectedCount === sorted.length;
  const statCards = xMode
    ? [
        ["粉丝量", "粉丝量"],
        ["曝光", "总曝光"],
        ["互动", "总互动"],
        ["点赞", "总点赞"],
        ["回复", "总回复"],
        ["转发", "总转发"],
        ["文章", "总帖子数量"],
      ]
    : [
        ["粉丝量", "粉丝量"],
        ["阅读", "总阅读"],
        ["点赞", "总点赞"],
        ["收藏", "总收藏"],
        ["评论", "总评论"],
        ["涨粉", "文章涨粉合计"],
        ["文章", "总文章数量"],
      ];
  const tableHead = xMode
    ? "<th>帖文</th><th>分组</th><th>日期</th><th>曝光</th><th>点赞</th><th>回复</th><th>转发</th>"
    : "<th>文章</th><th>分组</th><th>日期</th><th>阅读</th><th>点赞</th><th>收藏</th><th>涨粉</th>";
  const tableRow = (r) => {
    const on = selected.has(r.path);
    const g =
      typeof r["分组"] === "string" && r["分组"].trim() ? r["分组"].trim() : "";
    const cells = xMode
      ? `<td>${fmtCount(r["曝光"] ?? "—")}${cellDelta(r.path, "曝光")}</td><td>${fmtCount(r["点赞"] ?? "—")}${cellDelta(r.path, "点赞")}</td><td>${fmtCount(r["回复"] ?? "—")}${cellDelta(r.path, "回复")}</td><td>${fmtCount(r["转发"] ?? "—")}${cellDelta(r.path, "转发")}</td>`
      : `<td>${fmtCount(r["阅读"] ?? "—")}${cellDelta(r.path, "阅读")}</td><td>${fmtCount(r["点赞"] ?? "—")}${cellDelta(r.path, "点赞")}</td><td>${fmtCount(r["收藏"] ?? "—")}${cellDelta(r.path, "收藏")}</td><td>${fmtCount(r["涨粉"] ?? "—")}${cellDelta(r.path, "涨粉")}</td>`;
    return `<tr class="${on ? "is-selected" : ""}"><td class="published-check"><input type="checkbox" data-select-published="${esc(r.path)}" aria-label="选择 ${esc(r["标题"])}" ${on ? "checked" : ""}></td><td><button type="button" class="title-preview" data-published="${esc(r.path)}">${esc(r["标题"])}</button></td><td class="published-group">${g ? groupChipHtml(g) : "—"}</td><td>${esc(r["日期"])}</td>${cells}</tr>`;
  };
  const emptyHint = xMode
    ? '<div class="empty-data">还没有数据。<p>帖子发布后，导入 X Analytics CSV 或在 YAML 中填写曝光/互动等字段即可查看。</p></div>'
    : '<div class="empty-data">还没有数据。<p>文章发布后，在 YAML 中填写平台数据即可查看。</p></div>';
  const html = `<header><div class="header-lead"><h1 class="dashboard-tagline">让每一次表达，都有回响。</h1></div><div class="header-actions"><button type="button" id="refresh-dashboard" class="ghost icon-btn" title="从磁盘同步本地数据" aria-label="刷新">${I.refresh({ size: 18 })}</button><button id="import-notes" class="primary">更新数据</button></div></header><section class="dashboard"><div class="stats">${statCards
    .map(
      ([k, l]) =>
        `<div><small>${l}</small><strong title="${k === "涨粉" ? "汇总文章 YAML 的涨粉字段，不是账号净增粉丝，也不是工作台估算" : k === "粉丝量" ? "导入数据时填写的当前粉丝量" : ""}">${k === "文章" ? fmtCount(rows.length) : k === "粉丝量" ? (st.followers?.[account] != null ? fmtCount(st.followers[account]) : "—") : sum(k)}${deltaMark(k)}</strong></div>`,
    )
    .join(
      "",
    )}</div><div id="publishing-calendar" class="dashboard-card"></div><div class="dashboard-card"><div class="row performance-head"><h3>已发布</h3><div id="published-bulk" class="published-bulk" ${selectedCount ? "" : "hidden"}><span class="published-bulk-count">已选 ${selectedCount}</span><button type="button" id="bulk-group">${I.tags()} 设置分组</button><button type="button" id="bulk-backup">${I.folder()} 本地同步</button><button type="button" id="bulk-to-draft">移回草稿</button><button type="button" class="ghost" id="bulk-clear">取消选择</button></div><select id="metrics-sort" aria-label="文章排序方式">${sortKeys.map(([k, l]) => `<option value="${k}" ${metricsSort === k ? "selected" : ""}>${l}</option>`).join("")}</select></div>${
    rows.length
      ? `<table class="published-table"><thead><tr><th class="published-check"><input type="checkbox" id="published-select-all" aria-label="全选" ${allSelected ? "checked" : ""} ${selectedCount && !allSelected ? 'data-indeterminate="1"' : ""}></th>${tableHead}</tr></thead><tbody>${sorted
          .map(tableRow)
          .join("")}</tbody></table>`
      : emptyHint
  }</div></section>`;
  return { html, rows, sorted, sort: metricsSort, selected };
}
