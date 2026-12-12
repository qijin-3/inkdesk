import { esc } from "./dom.js";
import { accountAvatarHtml, accountOf } from "./accounts.js";
import { I } from "../icons.js";

/** 灵感库页的页面骨架：没有账号时提示先添加账号，有账号时是输入区和列表容器。 */
export function topicsShellHtml(hasAccount) {
  return hasAccount
    ? `<header><div class="header-lead"><h1 class="dashboard-tagline">灵感库</h1></div></header><section class="dashboard topic-dashboard"><div class="topic-composer"><textarea id="topic-input" rows="5" placeholder="记下灵感… 支持 Markdown"></textarea><div class="topic-composer-bar"><span class="muted">Markdown · ⌘/Ctrl + Enter 保存</span><button type="button" id="topic-save" class="primary">记下</button></div></div><div class="topic-grid" id="topic-grid"><p class="muted">加载中…</p></div></section>`
    : `<header><div class="header-lead"><h1 class="dashboard-tagline">灵感库</h1></div></header><section class="dashboard"><div class="empty-state"><img src="assets/empty-topics.png" alt="" class="empty-state-img" /><p class="empty-state-text">请先在设置中添加账号</p></div></section>`;
}

/**
 * 灵感卡片列表，没有灵感时是空态；正文去掉常见的 Markdown 标记后作纯文本预览。
 * @param {Array<{ path: string, body?: string, updated?: string, account?: string }>} list
 * @param {Array<object>} [accounts] 传了（全部账号范围）时卡片左上带账号头像和名字
 */
export function topicCardsHtml(list, accounts) {
  const owner = (t) => {
    const a = accountOf(accounts, t.account);
    return a
      ? `<span class="topic-account"><span class="topic-avatar">${accountAvatarHtml(a)}</span><span>${esc(a.label)}</span></span>`
      : "";
  };
  return (
    list
      .map((t) => {
        const when = t.updated
          ? new Date(t.updated).toLocaleString("zh-CN")
          : "";
        const md = typeof t.body === "string" ? t.body : "";
        const plain = md
          .replace(/\r\n/g, "\n")
          .replace(/^#{1,6}\s+/gm, "")
          .replace(/\*\*([^*]+)\*\*/g, "$1")
          .replace(/\*([^*]+)\*/g, "$1")
          .replace(/`([^`]+)`/g, "$1")
          .replace(/^>\s?/gm, "")
          .replace(/^[-*+]\s+/gm, "• ")
          .trim();
        return `<div class="result-card topic-card" data-topic="${esc(t.path)}"><div class="topic-card-head${owner(t) ? " has-account" : ""}">${owner(t)}<time datetime="${esc(t.updated || "")}">${esc(when)}</time><div class="topic-card-actions"><button type="button" class="ghost icon-btn" data-write-topic="${esc(t.path)}" title="写成文章" aria-label="写成文章">${I.pen({ size: 15 })}</button><button type="button" class="ghost icon-btn danger" data-delete-topic="${esc(t.path)}" title="删除灵感" aria-label="删除灵感">${I.trash({ size: 15 })}</button></div></div><div class="topic-card-body" data-open-topic="${esc(t.path)}" role="button" tabindex="0">${plain ? esc(plain) : '<span class="muted">（空）</span>'}</div></div>`;
      })
      .join("") ||
    '<div class="empty-state topic-empty"><img src="assets/empty-topics.png" alt="" class="empty-state-img" /><p class="empty-state-text">还没有灵感，在上方写一条吧</p></div>'
  );
}
