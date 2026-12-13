import { $, $$, esc, toast, toastError } from "./dom.js";
import { I } from "../icons.js";
import { askConfirm } from "./dialog.js";
import {
  settingsField,
  settingsPanel,
  settingsSection,
} from "./agent-store.js";

/** 最近调用里的操作名 */
const TOOL_LABELS = {
  list_accounts: "读取账号",
  list_published: "读取已发布文章",
  get_article: "读取文章正文",
  list_scheduled: "读取排期草稿",
  create_scheduled_draft: "写入排期文章",
};

/**
 * 各种助手的接入配置：地址和令牌都填好，复制过去就能用。
 * @param {string} url 本机连接地址
 * @param {string} token 访问令牌
 */
export function mcpSnippets(url, token) {
  const headers = { Authorization: "Bearer " + token };
  const pretty = (value) => JSON.stringify(value, null, 2);
  return [
    {
      id: "zcode",
      title: "ZCode",
      text: pretty({ mcpServers: { aster: { type: "http", url, headers } } }),
      where: "写进 ZCode 的 MCP 配置（mcpServers 一项）",
    },
    {
      id: "claude-code",
      title: "Claude Code",
      text: `claude mcp add --scope user --transport http aster ${url} --header "Authorization: Bearer ${token}"`,
      where: "在终端里执行一次，之后所有项目都能用",
    },
    {
      id: "cursor",
      title: "Cursor",
      text: pretty({ mcpServers: { aster: { url, headers } } }),
      where: "写进 ~/.cursor/mcp.json",
    },
    {
      id: "other",
      title: "其它",
      text: `传输：Streamable HTTP\n地址：${url}\n请求头：Authorization: Bearer ${token}`,
      where: "任何支持 Streamable HTTP 的助手",
    },
  ];
}

const fmtTime = (iso) => {
  const d = new Date(iso);
  return Number.isNaN(+d)
    ? String(iso)
    : d.toLocaleString("zh-CN", {
        month: "numeric",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      });
};

function auditHtml(status) {
  let body;
  if (!status) body = `<p class="settings-hint">读取中…</p>`;
  else if (status.failed)
    body = `<p class="mcp-error">读取不到最近调用。<button type="button" id="mcp-retry-status">重新读取</button></p>`;
  else if (!status.audit.length)
    body = `<p class="settings-empty">还没有调用。接好助手后，它每次读取或写入都会记在这里。</p>`;
  else
    body =
      `<ul class="mcp-audit">` +
      status.audit
        .map(
          (r) =>
            `<li><time>${esc(fmtTime(r.at))}</time><span>${esc(r.client)}</span><span>${esc(TOOL_LABELS[r.tool] || r.tool)}${r.title ? `《${esc(r.title)}》` : ""}</span><span class="${r.ok ? "" : "mcp-failed"}">${r.ok ? "成功" : "失败"}</span></li>`,
        )
        .join("") +
      `</ul>`;
  return `<div class="mcp-audit-block"><span class="settings-field-label">最近调用</span>${body}</div>`;
}

function snippetHtml(url, token) {
  const list = mcpSnippets(url, token);
  return (
    `<div class="mcp-snippet-bar"><div class="mcp-snippet-tabs" role="group" aria-label="选择助手">` +
    list
      .map(
        (s, i) =>
          `<button type="button" data-mcp-snippet="${s.id}" aria-pressed="${i === 0}">${s.title}</button>`,
      )
      .join("") +
    `</div><span class="spacer"></span><button type="button" id="mcp-copy-snippet">${I.copy()} 复制配置</button><button type="button" class="ghost" id="mcp-rotate-token">更换令牌</button></div>` +
    `<p class="settings-hint" id="mcp-snippet-where">${esc(list[0].where)}</p>` +
    `<pre class="mcp-snippet" id="mcp-snippet-text">${esc(list[0].text)}</pre>`
  );
}

/**
 * 「MCP」页签的 HTML。纯函数；开关和按钮的事件由 mountMcpSettings 绑。
 * @param {object} st 应用状态（取 st.mcp）
 * @param {object|null} status 主进程的运行状态（mcp-status 的返回）；还没取到时为 null
 */
export function mcpSettingsHtml(st, status) {
  const mcp = st.mcp || {};
  const on = mcp.enabled === true;
  const port = status?.port ?? mcp.port;
  const url = `http://127.0.0.1:${port}/mcp`;
  const token = status?.token ?? mcp.token ?? "";
  const body = !on
    ? ""
    : (status && !status.failed && !status.running
        ? `<p class="mcp-error">本机连接没打开：${esc(status.error || "原因没有查出来。重启 Aster* 后点「重新打开」。")}<button type="button" id="mcp-retry">重新打开</button></p>`
        : "") +
      (status && !status.failed && status.port !== status.defaultPort
        ? `<p class="settings-hint">常用的 ${esc(String(status.defaultPort))} 端口被别的程序占用，现在用的是 ${status.port}。</p>`
        : "") +
      settingsField(
        "地址",
        `<span class="settings-path-row"><input id="mcp-url" value="${esc(url)}" readonly aria-label="本机连接地址"><button type="button" id="mcp-copy-url">${I.copy()} 复制地址</button></span>`,
      ) +
      settingsField("接入方法", snippetHtml(url, token)) +
      auditHtml(status);
  return settingsSection({
    control: settingsPanel(
      `<div class="mcp-head"><label class="agent-switch"><input type="checkbox" role="switch" id="mcp-enable"${on ? " checked" : ""} aria-label="本机连接"><span class="agent-switch-track" aria-hidden="true"></span></label><div><strong>本机连接</strong><p class="settings-hint">MCP 是 AI 助手连接这张写作台的通道。打开后，这台电脑上的助手（ZCode、Claude Code、Cursor）可以读取各账号的已发布文章和数据，把写好的文章排进日历。排进去的只是草稿，发布仍然要你确认。</p></div></div>` +
        body,
    ),
  });
}

/**
 * 挂载「MCP」页签：先按已有状态画出来，再向主进程取运行状态补上。
 * @param {HTMLElement} root
 * @param {{ api: (name: string, data?: object) => Promise<any>, state: () => object, apply: (result: object) => Promise<void> }} deps
 *   apply 把主进程返回的最新状态并进页面（会重绘本页）
 */
export function mountMcpSettings(root, deps) {
  const { api, state, apply } = deps;
  const paint = (status) => {
    root.innerHTML = mcpSettingsHtml(state(), status);
    bind(status);
  };
  const load = () =>
    api("mcp-status").then(paint, () => paint({ failed: true }));
  const copy = (text, message) =>
    api("copy", { text }).then(
      () => toast(message),
      (e) => toastError(e, "复制失败"),
    );
  const bind = (status) => {
    const toggle = $("#mcp-enable", root);
    if (toggle)
      toggle.onchange = async () => {
        const on = toggle.checked;
        toggle.disabled = true;
        try {
          await apply(await api("mcp-enable", { enabled: on }));
          // 没监听上时页面上有红字说原因和下一步，这里不再报「已打开」
          if (!on || (await api("mcp-status")).running)
            toast(on ? "已打开本机连接" : "已关闭本机连接");
        } catch (e) {
          toggle.checked = !on;
          toggle.disabled = false;
          toastError(e, on ? "本机连接没有打开" : "本机连接没有关上");
        }
      };
    const click = (sel, run) => {
      const b = $(sel, root);
      if (b) b.onclick = () => run(b);
    };
    click("#mcp-copy-url", () =>
      copy($("#mcp-url", root).value, "已复制地址"),
    );
    click("#mcp-copy-snippet", () =>
      copy($("#mcp-snippet-text", root).textContent, "已复制配置"),
    );
    click("#mcp-retry", () =>
      api("mcp-enable", { enabled: true })
        .then(apply)
        .then(() => api("mcp-status"))
        .then((s) => s.running && toast("已重新打开本机连接"))
        .catch((e) => toastError(e, "本机连接没有打开")),
    );
    click("#mcp-retry-status", load);
    click("#mcp-rotate-token", async () => {
      if (
        !(await askConfirm(
          "更换访问令牌",
          "已经接好的助手会连不上，要用新的配置重新接一次。",
        ))
      )
        return;
      try {
        await apply(await api("mcp-rotate-token"));
        toast("已更换令牌，请把新的配置重新贴给助手");
      } catch (e) {
        toastError(e, "令牌没有换上");
      }
    });
    $$("[data-mcp-snippet]", root).forEach((b) => {
      b.onclick = () => {
        const s = mcpSnippets(
          $("#mcp-url", root).value,
          status?.token ?? state().mcp?.token ?? "",
        ).find((x) => x.id === b.dataset.mcpSnippet);
        $("#mcp-snippet-text", root).textContent = s.text;
        $("#mcp-snippet-where", root).textContent = s.where;
        $$("[data-mcp-snippet]", root).forEach((x) =>
          x.setAttribute("aria-pressed", String(x === b)),
        );
      };
    });
  };
  paint(null);
  load();
}
