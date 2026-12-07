import { esc, formatBytes, fmtCount } from "./dom.js";
import { I } from "../icons.js";
import {
  settingsField,
  settingsPanel,
  settingsSection,
} from "./agent-store.js";
import { accountAvatarHtml, accountModeLabel } from "./accounts.js";

/** 账号详情页的页面骨架：页头（返回、账号名、移除账号）、标签页和正文容器。 */
export function accountDetailShellHtml({ label, tabs, activeTab, body }) {
  return `<header><div class="header-lead account-detail-lead"><button type="button" class="ghost icon-btn" id="account-detail-back" title="账号列表" aria-label="返回账号列表">${I.chevronLeft({ size: 22 })}</button><h1 class="dashboard-tagline">${esc(label)}</h1></div><div class="header-actions"><button type="button" class="danger" id="account-unregister">移除账号</button></div></header><section class="dashboard account-detail settings"><nav class="settings-tabs account-detail-tabs" role="tablist">${tabs
    .map(
      (t) =>
        `<button type="button" role="tab" data-account-tab="${t.id}" aria-selected="${activeTab === t.id}" class="${activeTab === t.id ? "active" : ""}">${t.title}</button>`,
    )
    .join(
      "",
    )}</nav><div id="account-detail-body" class="settings-body">${body}</div></section>`;
}

/** 「详情」标签页：基本信息和本地备份；非 X 模式带微信公众号表单。 */
export function accountDetailHtml({ acc, xMode, backup, wechat }) {
  const sections = [
    settingsSection({
      title: "基本信息",
      control: settingsPanel(
        `<div class="account-overview-top"><button type="button" class="account-avatar-btn account-avatar-lg" id="account-set-avatar" title="${acc.avatar ? "更换头像" : "添加头像"}" aria-label="为 ${esc(acc.label)} ${acc.avatar ? "更换头像" : "添加头像"}">${accountAvatarHtml(acc, "lg")}</button><div class="account-overview-info"><h2>${esc(acc.label)}</h2><div class="account-stat-meta"><span class="account-mode-tag">${esc(accountModeLabel(acc.mode))}</span><span>${acc.drafts ?? 0} 草稿</span><span>${acc.archives ?? 0} 已发布</span><span>${acc.files ?? 0} 文件</span><span>${formatBytes(acc.bytes)}</span></div></div></div>`,
      ),
    }),
    settingsSection({
      title: "本地备份",
      control: settingsPanel(
        settingsField(
          "备份路径",
          `<span class="settings-path-row"><input type="text" value="${esc(backup)}" placeholder="未设置，同步时可选择" readonly><button type="button" id="account-pick-backup">${I.folder()} 选择</button>${backup ? `<button type="button" class="ghost" id="account-clear-backup">清除</button>` : ""}</span>`,
        ),
      ),
    }),
  ];
  if (!xMode) {
    sections.push(
      settingsSection({
        title: "微信公众号",
        control: settingsPanel(
          settingsField(
            "AppID",
            `<input id="wechat-appid" value="${esc(wechat.appId || "")}" placeholder="wx…" autocomplete="off">`,
          ) +
            settingsField(
              "AppSecret",
              `<input id="wechat-secret" type="password" value="${esc(wechat.appSecret || "")}" placeholder="密钥" autocomplete="off">`,
            ) +
            settingsField(
              "默认作者",
              `<input id="wechat-author" value="${esc(wechat.author || "")}" placeholder="可选" autocomplete="off">`,
            ) +
            `<p class="settings-hint">每个账号独立配置，推送草稿时使用当前文章所属账号的凭证。</p>` +
            `<div class="settings-panel-footer"><button type="button" id="wechat-test">测试连接</button><button type="button" class="primary" id="save-wechat">保存</button></div>`,
        ),
      }),
    );
  }
  return sections.join("");
}

/** 「设定」标签页：账号模型的每个定义一块，带字数上限、保存按钮和旧资料入口。 */
export function accountModelHtml({ model, metricsCount }) {
  const body = model.definitions
    .map((d) => {
      let extra = "";
      if (d.id === "learning") {
        extra = `<p class="settings-hint">当前账号有 ${fmtCount(metricsCount)} 篇已发布文章。单篇波动不代表表达方式的因果效果。</p>`;
      }
      if (d.id === "examples" && model.legacy?.some((f) => f.editable)) {
        extra = `<details class="settings-legacy"><summary>查看旧 Profile 资料（只读）</summary><div class="material-cards">${model.legacy
          .filter((f) => f.editable)
          .map(
            (f) =>
              `<button type="button" class="material-card" data-model-legacy="${esc(f.path)}"><strong>${esc(f.path)}</strong></button>`,
          )
          .join("")}</div></details>`;
      }
      return settingsSection({
        title: d.title,
        control: settingsPanel(
          `<textarea id="model-text-${d.id}" class="settings-model-text" rows="8" maxlength="${d.limit}">${esc(model.modules[d.id] || "")}</textarea>` +
            extra +
            `<div class="settings-panel-footer settings-panel-footer-split"><small class="settings-hint">${fmtCount(d.limit)} 字以内</small><button type="button" class="primary" data-save-model="${d.id}">保存</button></div>`,
        ),
      });
    })
    .join("");
  return body;
}
