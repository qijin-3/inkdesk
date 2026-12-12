import { $, esc } from "./dom.js";
import { accountAvatarHtml } from "./accounts.js";

/**
 * Electron 无 window.prompt，用本地弹窗收集单行文本。
 * 与 renderer.js 原实现逐行一致：确认返回 trim 后文本（空按取消），取消/遮罩/Escape 返回 null。
 * @param {string} title
 * @param {{ value?: string, placeholder?: string, okLabel?: string }} [opts]
 * @returns {Promise<string|null>}
 */
export function promptText(title, opts = {}) {
  return new Promise((resolve) => {
    $("#text-prompt-modal")?.remove();
    const m = document.createElement("div");
    m.id = "text-prompt-modal";
    m.className = "modal";
    m.innerHTML = `<div class="dialog" style="width:min(420px,92vw)"><h2>${esc(title)}</h2><input id="text-prompt-input" type="text" value="${esc(opts.value || "")}" placeholder="${esc(opts.placeholder || "")}" autocomplete="off"><div class="row"><button type="button" id="text-prompt-cancel">取消</button><button type="button" class="primary" id="text-prompt-ok">${esc(opts.okLabel || "确定")}</button></div></div>`;
    document.body.append(m);
    const input = $("#text-prompt-input");
    const done = (value) => {
      m.remove();
      resolve(value);
    };
    $("#text-prompt-cancel").onclick = () => done(null);
    m.addEventListener("click", (e) => {
      if (e.target === m) done(null);
    });
    const submit = () => {
      const v = input.value.trim();
      done(v || null);
    };
    $("#text-prompt-ok").onclick = submit;
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        submit();
      }
      if (e.key === "Escape") {
        e.preventDefault();
        done(null);
      }
    });
    requestAnimationFrame(() => {
      input.focus();
      input.select();
    });
  });
}

/**
 * 单行文本收集（返回原始值，不 trim；取消返回 null）。
 */
export function askText(title, hint, value = "") {
  return new Promise((resolve) => {
    const m = document.createElement("div");
    m.className = "modal";
    m.innerHTML = `<div class="dialog"><h2>${esc(title)}</h2><p>${esc(hint)}</p><input id="ask-text-input" value="${esc(value)}" autocomplete="off"><div class="row"><button type="button" id="ask-text-cancel">取消</button><button type="button" class="primary" id="ask-text-ok">确定</button></div></div>`;
    document.body.append(m);
    const input = $("#ask-text-input");
    input?.focus();
    input?.select();
    const done = (v) => {
      m.remove();
      resolve(v);
    };
    $("#ask-text-cancel").onclick = () => done(null);
    $("#ask-text-ok").onclick = () => done(input.value);
    input?.addEventListener("keydown", (e) => {
      if (e.key === "Enter") done(input.value);
      if (e.key === "Escape") done(null);
    });
  });
}

/**
 * 新建账号：名称 + 模式（小红书 / X）。
 * @returns {Promise<{ name: string, mode: "xhs"|"x" }|null>}
 */
export function askCreateAccount() {
  return new Promise((resolve) => {
    const m = document.createElement("div");
    m.className = "modal";
    m.innerHTML = `<div class="dialog account-create-dialog"><h2>新建账号</h2><label class="account-create-field">账号名称<input id="ask-account-name" type="text" value="" placeholder="例如：金奇_AI" autocomplete="off"></label><div class="account-mode-label">账号模式</div><div class="account-mode-cards" role="radiogroup" aria-label="账号模式"><label class="account-mode-card is-selected"><input type="radio" name="account-mode" value="xhs" checked><img class="account-mode-card-img" src="assets/mode-xhs.png" alt="" draggable="false"><strong>小红书</strong></label><label class="account-mode-card"><input type="radio" name="account-mode" value="x"><img class="account-mode-card-img" src="assets/mode-x.png" alt="" draggable="false"><strong>X</strong></label></div><div class="row"><button type="button" id="ask-account-cancel">取消</button><button type="button" class="primary" id="ask-account-ok">创建</button></div></div>`;
    document.body.append(m);
    const input = $("#ask-account-name");
    input?.focus();
    const syncCards = () => {
      m.querySelectorAll(".account-mode-card").forEach((card) => {
        const on = card.querySelector("input")?.checked;
        card.classList.toggle("is-selected", !!on);
      });
    };
    m.querySelectorAll('input[name="account-mode"]').forEach((r) => {
      r.addEventListener("change", syncCards);
    });
    const done = (v) => {
      m.remove();
      resolve(v);
    };
    $("#ask-account-cancel").onclick = () => done(null);
    const submit = () => {
      const name = input.value.trim();
      if (!name) return;
      const mode =
        m.querySelector('input[name="account-mode"]:checked')?.value === "x"
          ? "x"
          : "xhs";
      done({ name, mode });
    };
    $("#ask-account-ok").onclick = submit;
    input?.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        submit();
      }
      if (e.key === "Escape") {
        e.preventDefault();
        done(null);
      }
    });
  });
}

/**
 * 仅选择账号模式（注册已有文件夹时用）。
 * @returns {Promise<"xhs"|"x"|null>}
 */
export function askAccountMode() {
  return new Promise((resolve) => {
    const m = document.createElement("div");
    m.className = "modal";
    m.innerHTML = `<div class="dialog account-create-dialog"><h2>选择账号模式</h2><div class="account-mode-label">账号模式</div><div class="account-mode-cards" role="radiogroup" aria-label="账号模式"><label class="account-mode-card is-selected"><input type="radio" name="account-mode" value="xhs" checked><img class="account-mode-card-img" src="assets/mode-xhs.png" alt="" draggable="false"><strong>小红书</strong></label><label class="account-mode-card"><input type="radio" name="account-mode" value="x"><img class="account-mode-card-img" src="assets/mode-x.png" alt="" draggable="false"><strong>X</strong></label></div><div class="row"><button type="button" id="ask-mode-cancel">取消</button><button type="button" class="primary" id="ask-mode-ok">继续</button></div></div>`;
    document.body.append(m);
    const syncCards = () => {
      m.querySelectorAll(".account-mode-card").forEach((card) => {
        const on = card.querySelector("input")?.checked;
        card.classList.toggle("is-selected", !!on);
      });
    };
    m.querySelectorAll('input[name="account-mode"]').forEach((r) => {
      r.addEventListener("change", syncCards);
    });
    const done = (v) => {
      m.remove();
      resolve(v);
    };
    $("#ask-mode-cancel").onclick = () => done(null);
    $("#ask-mode-ok").onclick = () => {
      const mode =
        m.querySelector('input[name="account-mode"]:checked')?.value === "x"
          ? "x"
          : "xhs";
      done(mode);
    };
    m.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        e.preventDefault();
        done(null);
      }
    });
  });
}

/**
 * 选一个账号：全部账号范围下，必须落到某个账号的操作（新建文章、记下灵感）先问一句。
 * 点某个账号返回它的 id；取消、点遮罩、Escape 返回 null。
 * @param {string} title
 * @param {Array<{ id: string, label: string, avatar?: string }>} accounts
 * @returns {Promise<string|null>}
 */
export function askAccount(title, accounts) {
  return new Promise((resolve) => {
    const m = document.createElement("div");
    m.className = "modal";
    m.innerHTML = `<div class="dialog account-pick-dialog"><h2>${esc(title)}</h2><div class="account-pick-list">${accounts
      .map(
        (a) =>
          `<button type="button" class="account-pick-item" data-pick-account="${esc(a.id)}">${accountAvatarHtml(a)}<span>${esc(a.label)}</span></button>`,
      )
      .join("")}</div></div>`;
    document.body.append(m);
    const done = (v) => {
      m.remove();
      resolve(v);
    };
    m.addEventListener("click", (e) => {
      const b = e.target.closest("[data-pick-account]");
      if (b) return done(b.dataset.pickAccount);
      if (e.target === m) done(null);
    });
    m.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        e.preventDefault();
        done(null);
      }
    });
    m.querySelector("[data-pick-account]")?.focus();
  });
}

/**
 * 确认对话框（替代 confirm，网页端更可靠）。
 * @returns {Promise<boolean>}
 */
export function askConfirm(title, message) {
  return new Promise((resolve) => {
    const m = document.createElement("div");
    m.className = "modal";
    m.innerHTML = `<div class="dialog"><h2>${esc(title)}</h2><p>${esc(message)}</p><div class="row"><button type="button" id="ask-confirm-cancel">取消</button><button type="button" class="primary" id="ask-confirm-ok">确定</button></div></div>`;
    document.body.append(m);
    $("#ask-confirm-cancel").onclick = () => {
      m.remove();
      resolve(false);
    };
    $("#ask-confirm-ok").onclick = () => {
      m.remove();
      resolve(true);
    };
  });
}

/**
 * 发布确认：确认发布日期，告知会不会同步到分组文件夹。桌面端与网页端共用。
 * @param {{ title: string, date: string, syncGroup?: string|null }} opts
 * @returns {Promise<{ date: string }|null>} 取消返回 null
 */
export function askPublish({ title, date, syncGroup = null }) {
  return new Promise((resolve) => {
    $("#publish-modal")?.remove();
    const name = String(title || "");
    const head = name
      ? `发布「${esc(name.length > 40 ? name.slice(0, 40) + "…" : name)}」？`
      : "发布这篇文章？";
    const m = document.createElement("div");
    m.id = "publish-modal";
    m.className = "modal";
    m.innerHTML = `<div class="dialog publish-dialog"><h2>${head}</h2><p>发布后文章变为已发布，可随时移回草稿。</p><label class="publish-date-field">发布日期<input id="publish-date" type="date" value="${esc(date)}"></label>${syncGroup ? `<p class="publish-sync-note">发布后同步到分组「${esc(syncGroup)}」的文件夹</p>` : ""}<div class="row"><button type="button" id="publish-cancel">取消</button><button type="button" class="primary" id="publish-ok">发布</button></div></div>`;
    document.body.append(m);
    const input = $("#publish-date");
    const ok = $("#publish-ok");
    const done = (v) => {
      m.remove();
      resolve(v);
    };
    $("#publish-cancel").onclick = () => done(null);
    m.addEventListener("click", (e) => {
      if (e.target === m) done(null);
    });
    ok.onclick = () => input.value && done({ date: input.value });
    // 日期被清空时不能发布
    const sync = () => {
      ok.disabled = !input.value;
    };
    input.addEventListener("input", sync);
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        ok.onclick();
      }
      if (e.key === "Escape") {
        e.preventDefault();
        done(null);
      }
    });
    sync();
  });
}
