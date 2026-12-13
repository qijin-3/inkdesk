import { I } from "../icons.js";
import { esc, formatBytes } from "./dom.js";
import { safeHTML } from "./html.js";
import { accountAvatarHtml, accountModeLabel } from "./accounts.js";
import { groupChipHtml, groupNames } from "./groups.js";
import {
  agentListItemHtml,
  connectedAgentProviders,
  settingsPanel,
  settingsSection,
} from "./agent-store.js";

/**
 * 设置页骨架：标签导航 + 当前标签的内容。纯函数；标签切换与各面板的事件由调用方绑定。
 * @param {string} tab 当前标签（config / agents / accounts / groups / skills / mcp）
 * @param {object} st 应用状态
 * @param {object[]} accounts 账号列表
 */
export function settingsHtml(tab, st, accounts) {
  const tabs = [
    { id: "config", title: "配置" },
    { id: "agents", title: "模型" },
    { id: "accounts", title: "账号" },
    { id: "groups", title: "分组" },
    { id: "skills", title: "技能" },
    { id: "mcp", title: "MCP" },
  ];

  const update = st._update;
  const updateNotes = String(update?.notes || "").trim();
  const updateNotesHtml = updateNotes
    ? `<div class="settings-update-notes"><div class="settings-status-row"><div><span class="settings-field-label">${update.available ? `新版本 ${esc(update.latest)} 更新内容` : `最新版本 ${esc(update.latest || st._appVersion || "")} 更新内容`}</span></div></div><div class="settings-update-body is-md">${safeHTML(updateNotes)}</div></div>`
    : "";
  const configBody = [
    settingsSection({
      control: settingsPanel(
        `<h3 class="settings-section-title">关于</h3>` +
          `<div class="settings-app-identity"><img src="assets/logo.png" alt="" class="settings-app-logo" width="48" height="48"><div class="settings-app-meta"><strong class="settings-app-name">Aster*</strong><div class="settings-status-row"><div><span class="settings-field-label">当前版本</span><strong class="settings-version">${esc(st._appVersion || "…")}</strong></div>${update?.available ? `<div><span class="settings-field-label">最新版本</span><strong class="settings-version settings-version-latest">${esc(update.latest)}</strong></div>` : ""}</div></div></div>` +
          updateNotesHtml +
          `<div class="settings-panel-footer"><button type="button" id="open-releases">${I.external()} 发布页</button><button type="button" id="check-update">${I.refresh()} 检测更新</button>${update?.available ? `<button type="button" class="primary" id="install-update">下载并安装</button>` : ""}</div>`,
      ),
    }),
    settingsSection({
      control: settingsPanel(
        `<h3 class="settings-section-title">仓库路径</h3>` +
          `${st.warnings?.length ? `<p class="notice">${st.warnings.map(esc).join("<br>")}</p>` : ""}` +
          `<span class="settings-path-row"><input id="vault-path" value="${esc(st.vaultPath || st.source || "")}" placeholder="选择 Content_OS 目录" readonly><button type="button" id="pick-vault" ${st.vaultLocked ? "disabled" : ""}>${I.folder()} 选择</button><button type="button" class="ghost" id="refresh-vault">${I.refresh()} 刷新</button></span>` +
          (st.vaultLocked
            ? `<p class="settings-hint">当前仓库由环境变量指定，无法在界面中更改。</p>`
            : ""),
      ),
    }),
  ].join("");

  const agentsBody = [
    settingsSection({
      className: "settings-section-agents",
      control: `<section id="agent-usage" class="agent-usage"></section>`,
    }),
    settingsSection({
      title: "模型连接",
      className: "settings-section-agents",
      action: `<button type="button" class="primary" id="add-agent-provider">${I.plus()} 添加</button>`,
      control: `<div class="agent-card-list">${connectedAgentProviders(st).map((p) => agentListItemHtml(st, p)).join("")}</div>`,
    }),
  ].join("");

  const accountsBody = settingsSection({
    control:
      `<div class="settings-panel-toolbar"><button type="button" id="register-account">${I.folder()} 选择文件夹</button><button type="button" class="primary" id="create-account">${I.plus()} 新建账号</button></div>` +
      (accounts.length
        ? `<div class="account-list">${accounts
            .map(
              (a) =>
                `<button type="button" class="account-list-item" data-open-account="${esc(a.id)}"><span class="account-avatar-btn account-avatar-md" aria-hidden="true">${accountAvatarHtml(a)}</span><span class="account-list-main"><strong>${esc(a.label)} <em class="account-mode-tag">${esc(accountModeLabel(a.mode))}</em></strong><span class="muted">${a.drafts ?? 0} 草稿 · ${a.archives ?? 0} 已发布 · ${formatBytes(a.bytes)}</span></span><span class="account-list-chevron" aria-hidden="true">›</span></button>`,
            )
            .join("")}</div>`
        : settingsPanel(
            `<p class="settings-empty">尚未添加账号。可选择仓库内已有文件夹，或新建账号。</p>`,
          )),
  });

  const groups = groupNames(st);
  const groupsBody = settingsSection({
    control:
      `<div class="settings-panel-toolbar"><button type="button" id="sync-grouped-articles">${I.folder()} 本地同步</button><button type="button" class="primary" id="create-group">${I.plus()} 新建分组</button></div>` +
      (groups.length
        ? settingsPanel(
            `<table class="groups-table"><thead><tr><th>分组</th><th>本地同步默认路径</th><th class="groups-actions-col">操作</th></tr></thead><tbody>${groups
              .map((name) => {
                const backup = st.groups?.[name]?.backupPath || "";
                return `<tr><td>${groupChipHtml(name)}</td><td><span class="settings-path-row groups-path-row"><input type="text" value="${esc(backup)}" placeholder="未设置，同步时可选择并记住" readonly><button type="button" data-pick-group-backup="${esc(name)}">${I.folder()} 选择</button>${backup ? `<button type="button" class="ghost" data-clear-group-backup="${esc(name)}">清除</button>` : ""}</span></td><td class="groups-actions-col"><button type="button" class="ghost" data-rename-group="${esc(name)}">重命名</button><button type="button" class="ghost" data-delete-group="${esc(name)}">删除</button></td></tr>`;
              })
              .join("")}</tbody></table>`,
            "settings-panel-flush",
          )
        : settingsPanel(
            `<p class="settings-empty">还没有分组。新建后即可在文章中选用，并为每个分组设置默认同步路径。</p>`,
          )),
  });

  const body =
    tab === "config"
      ? configBody
      : tab === "agents"
        ? agentsBody
        : tab === "accounts"
          ? accountsBody
          : tab === "skills"
            ? `<div id="skills-settings-root"></div>`
            : tab === "mcp"
              ? `<div id="mcp-settings-root"></div>`
              : groupsBody;

  return `<header><div class="header-lead"><h1 class="dashboard-tagline">设置</h1></div></header><section class="dashboard settings"><nav class="settings-tabs" role="tablist">${tabs
      .map(
        (t) =>
          `<button type="button" role="tab" data-settings-tab="${t.id}" aria-selected="${tab === t.id}" class="${tab === t.id ? "active" : ""}">${t.title}</button>`,
      )
      .join("")}</nav><div class="settings-body">${body}</div></section>`;
}
