import { sameAccount } from "./accounts.js";

/**
 * 某个账号的内容在不在当前范围里。
 * 全部账号（侧栏的「总览」）都在；账号范围只认当前账号（兼容旧的 AI / Dev 写法）。
 * @param {"account"|"all"} scope
 * @param {string} account 当前账号
 * @param {string} owner 内容所属账号
 */
export function inScope(scope, account, owner) {
  return scope === "all" || sameAccount(account, owner);
}

/**
 * 侧栏「我的草稿」：不含已发布。
 * 全部账号时按最近修改从新到旧；账号范围保持仓库原有顺序。
 * @param {Array<{ account?: string, status?: string, updated?: string }>} docs
 * @param {{ scope: "account"|"all", account: string }} view
 */
export function sidebarDrafts(docs, { scope, account }) {
  const list = (docs || []).filter(
    (d) =>
      d.status !== "final" && d.status !== "archive" && inScope(scope, account, d.account),
  );
  if (scope !== "all") return list;
  return list.sort((a, b) =>
    String(b.updated || "").localeCompare(String(a.updated || "")),
  );
}
