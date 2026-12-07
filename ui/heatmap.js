import { calendar, publishSummary, validDate } from "../calendar.cjs";
import { esc, fmtCount } from "./dom.js";

/**
 * 仪表盘「发布热力图」卡片的 HTML（纯字符串；年份下拉由调用方绑定）。
 * @param {Array<Record<string, any>>} rows 当前账号的归档文章
 * @param {{ year: number, today: string }} opts
 */
export function heatmapHtml(rows, { year, today }) {
  const years = [
    ...new Set([
      +today.slice(0, 4),
      ...rows
        .map((r) => validDate(r["日期"]))
        .filter(Boolean)
        .map((d) => +d.slice(0, 4)),
    ]),
  ].sort((a, b) => b - a);
  const c = calendar(rows, year, today);
  /** 生成热力格悬停提示：日期、篇数与当日文章标题 */
  const heatTip = (d) => {
    const head = `${d.date}${d.date === today ? " · 今天" : ""} · ${fmtCount(d.count)} 篇${d.future ? "（未来日期）" : ""}`;
    return d.titles.length ? head + "\n" + d.titles.join("\n") : head;
  };
  const summary = publishSummary(rows, today);
  const summaryText = summary
    ? `您已写作 ${fmtCount(summary.writingDays)} 天，共发布 ${fmtCount(summary.published)} 篇，平均 ${fmtCount(summary.avgDays)} 天发布一篇，上一次更新是在 ${fmtCount(summary.daysSinceLast)} 天前`
    : "暂无有效发布记录";
  return `<div class="row"><h3>发布热力图</h3><select id="heatmap-year" aria-label="热力图年份">${years.map((y) => `<option ${y === year ? "selected" : ""}>${y}</option>`).join("")}</select></div><p>${summaryText}</p><div class="heatmap-scroll"><div class="heatmap-grid" role="group" aria-label="每日发布数量">${"<span></span>".repeat(c.offset)}${c.days.map((d) => `<button class="heatmap-day level-${Math.min(d.count, 4)} ${d.future ? "future" : ""} ${d.date === today ? "is-today" : ""}" ${d.date === today ? 'aria-current="date"' : ""} data-heat-date="${d.date}" title="${esc(heatTip(d))}" aria-label="${esc(heatTip(d).replace(/\n/g, "，"))}"></button>`).join("")}</div></div>`;
}
