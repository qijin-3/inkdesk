export const $ = (s, r = document) => r.querySelector(s);
export const $$ = (s, r = document) => [...r.querySelectorAll(s)];
export const api = (n, d) => window.desk.call(n, d);
export const esc = (s = "") =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
export const fmtBytes = (n) => {
  const v = Number(n) || 0;
  if (v < 1024) return v + " B";
  if (v < 1024 * 1024) return (v / 1024).toFixed(1) + " KB";
  return (v / (1024 * 1024)).toFixed(1) + " MB";
};
/** 别名：renderer 历史名称 */
export const formatBytes = fmtBytes;
let toastTimer = 0;
/**
 * 轻提示：窗口底部居中，几秒后消失。
 * @param {string} t 文案
 * @param {{ sticky?: boolean, action?: { label: string, run: () => void }, autoHide?: number }} [opts]
 *   sticky 时不自动消失（拖拽悬停用）；带 action 时不自动消失，点按钮后收起并执行，
 *   除非给了 autoHide（毫秒）。计时共用一个定时器：后一条出现，前一条的计时就作废
 */
export function toast(t, opts) {
  const el = $("#toast");
  if (!el) return;
  clearTimeout(toastTimer);
  el.replaceChildren(document.createTextNode(t));
  const action = opts?.action;
  el.classList.toggle("has-action", !!action);
  if (action) {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = action.label;
    b.onclick = () => {
      hideToast();
      action.run();
    };
    el.append(b);
  }
  el.classList.add("show");
  if (opts?.sticky) return;
  const ms = opts?.autoHide ?? (action ? 0 : 3800);
  if (ms > 0) toastTimer = setTimeout(() => el.classList.remove("show"), ms);
}
/**
 * 失败提示：兜底文案写清「哪件事失败」，后面只接应用自己写的报错（见 userReason）。
 * 引擎报错的原文写进控制台，不进界面。
 * @param {unknown} e 报错对象或报错文本
 * @param {string} fallback 例如「保存失败」
 * @param {Parameters<typeof toast>[1]} [opts] 原样交给 toast（例如带「重试」按钮）
 */
export function toastError(e, fallback, opts) {
  const reason = userReason(e);
  if (!reason && e) console.error(e);
  toast(fallback + reason, opts);
}
/** 立刻收起提示 */
export function hideToast() {
  clearTimeout(toastTimer);
  $("#toast")?.classList.remove("show");
}
export const isWeb = () =>
  typeof window === "undefined" ? false : !!window.desk?.web;
export function assetUrl(src) {
  if (typeof src !== "string") return src;
  if (!isWeb()) return src;
  if (src.startsWith("inkasset://vault/"))
    return "/api/asset/vault/" + src.slice("inkasset://vault/".length);
  if (src.startsWith("inkasset://local/"))
    return "/api/asset/local/" + src.slice("inkasset://local/".length);
  return src;
}

/** 桌面端报错的固定前缀：Error invoking remote method '通道': Error: …（错误类型可能不是 Error） */
const IPC_ERROR_PREFIX =
  /^Error invoking remote method '[^']*': (?:\w*Error: )?/;

/**
 * 失败提示里给用户看的原因：应用自己写的报错都以中文开头，原样带上（前面加全角冒号）。
 * 引擎报错以英文或错误码开头（文件读不出、JSON 解析失败），返回空串，原文由调用方写进控制台。
 * 报错经 IPC 到页面后只剩 message、错误类型会丢，所以只看开头，不依赖错误类型。
 * 桌面端经 IPC 抛出的报错前面有 Electron 加的固定英文前缀，先去掉再判断。
 * @param {unknown} e
 */
export function userReason(e) {
  // 报错对象或报错文本都可以
  let msg = String((typeof e === "string" ? e : e?.message) || "").trim();
  msg = msg.replace(IPC_ERROR_PREFIX, "").trim();
  return /^[\u4e00-\u9fff]/.test(msg) ? "：" + msg : "";
}

/**
 * 数量的统一写法：带千分位（26,947）。固定用 en-US 的分组，不受系统语言影响；
 * 不是有限数字（例如表格里的「—」）原样返回。
 * @param {number|string|null} n
 */
export function fmtCount(n) {
  if (n == null || n === "") return "";
  const v = Number(n);
  return Number.isFinite(v) ? v.toLocaleString("en-US") : String(n);
}
