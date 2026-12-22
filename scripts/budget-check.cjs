// 体积/规模预算门禁：node scripts/budget-check.cjs
// 超预算即非零退出，用于 CI 与本地 PR 自检。
const fs = require("fs");
const path = require("path");
const root = path.join(__dirname, "..");
// 棘轮预算：以当前实测为基线 +5% 余量，只防回潮不追理想值。
// 想压体积/行数时先降数字再改代码，让 CI 红在 Frequency 之前。
const BUDGET = {
  "bundle.js": 1531 * 1024, // 2026-12-22 基线：整理附件（素材库「配图」栏的按钮和对话框，ui/attachments.js）；此前 1521：2026-12-19 基线：图片拖入与复制（ui/editor-images.js）、附件按钮按有没有图显示（此前 1517：2026-12-13 MCP 本机连接（设置页签、写入后并入草稿）；此前 1450 KB
  "bundle.js.gz": 365 * 1024, // 2026-12-22 基线：同上；此前 362：2026-12-19 基线：同上；此前 361 KB（2026-12-13）
  "renderer.js_lines": 5715, // 2026-12-22 基线：素材库「配图」栏挂「整理附件」按钮（此前 5712：2026-12-19 较晚基线：图片拖入纸面、选中图片 ⌘C 复制位图，粘贴/拖入/插入图片共用一段存图插入流程（同日较早基线 5663：附件按钮（草稿工具栏、预览工具栏、已发布预览各挂一次，按钮和事件在 ui/attachments.js）（2026-12-13 基线 5656：推送失败的提示多留一会儿；同日较早基线 5655：MCP 本机连接——设置页签挂载、写入后并入草稿、等页面安静再重绘）（2026-12-12 基线 5533：总览入口与全部账号范围，侧栏模板搬进 ui/sidebar-view.js；同日较早基线 5425：长文分篇推送；2026-12-07 基线 5413：推送成功的提示改由 ui/publish.js 拼；2026-12-05 基线 5416：灵感库、仪表盘、模型选择菜单、账号详情页的纯模板搬进 ui/）
  "style.css_total_lines": 7346, // 2026-12-22 基线：整理附件的对话框（styles/attachments.css）（此前 7247：2026-12-13 基线：日历未排期一篇一行、展开收起按钮带图标（同日较早基线 7245：MCP 页签的样式，总览去掉最近发布列表）（2026-12-12 基线 7150：日历浮层与收起、全部账号范围的样式（总览块、草稿和灵感卡片的账号头像、选账号弹窗）；2026-12-05 基线 7069：日历、总览、发布对话框样式，提示条移到底部、窄屏日历）
};
const MODE = process.argv.includes("--warn") ? "warn" : "strict";
const failures = [];
const warnings = [];
function check(name, actual, budget) {
  const row = `${name}: 实际 ${actual} / 预算 ${budget}`;
  if (actual > budget * 1.05) {
    (MODE === "strict" ? failures : warnings).push(row);
  }
}
const bundle = path.join(root, "bundle.js");
if (fs.existsSync(bundle)) {
  const bytes = fs.statSync(bundle).st_size;
  check("bundle.js bytes", bytes, BUDGET["bundle.js"]);
  try {
    const gz = require("zlib").gzipSync(fs.readFileSync(bundle)).length;
    check("bundle.js gzip bytes", gz, BUDGET["bundle.js.gz"]);
  } catch {}
}
const renderer = path.join(root, "renderer.js");
if (fs.existsSync(renderer))
  check(
    "renderer.js lines",
    fs.readFileSync(renderer, "utf8").split("\n").length,
    BUDGET["renderer.js_lines"],
  );
let cssLines = 0;
for (const f of ["style.css", ...fs.readdirSync(path.join(root, "styles")).map((x) => "styles/" + x)]) {
  const p = path.join(root, f);
  if (fs.existsSync(p)) cssLines += fs.readFileSync(p, "utf8").split("\n").length;
}
check("css total lines", cssLines, BUDGET["style.css_total_lines"]);
for (const f of fs.readdirSync(path.join(root, "ui"))) {
  const n = fs.readFileSync(path.join(root, "ui", f), "utf8").split("\n").length;
  if (n > 600) warnings.push(`ui/${f} ${n} 行 > 600 行目标`);
}
console.log(`[budget] mode=${MODE}`);
[...failures, ...warnings].forEach((w) => console.log(" - " + w));
if (!failures.length && !warnings.length) console.log(" - 全部在预算内");
if (failures.length) {
  console.error(`[budget] ${failures.length} 项超预算`);
  process.exit(1);
}
if (warnings.length && MODE === "warn")
  console.log("[budget] warning 模式：只提示不阻塞");
