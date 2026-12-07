import { esc } from "./dom.js";
import { I } from "../icons.js";
import {
  agentEnabled,
  agentInstalled,
  agentLogoSvg,
  getAgentModelList,
  providerMeta,
  railModelLabel,
  railProviderId,
  selectableAgentProviders,
} from "./agent-store.js";

/**
 * 侧栏 Agent / 模型联级选择器 HTML。
 * @param {object} st 应用状态
 */
export function modelPickerHtml(st) {
  const provider = railProviderId(st);
  const p = providerMeta(st, provider);
  const label = railModelLabel(st, provider);
  const agents = selectableAgentProviders(st);
  const agentRows = agents.length
    ? agents
        .map((agent) => {
          const models =
            agent.id === "zcode" ? [] : getAgentModelList(st, agent.id);
          const usingAgent = st.provider === agent.id;
          const modelBtns = [
            `<button type="button" role="menuitemradio" class="model-picker-option" data-provider="${agent.id}" data-model="" aria-checked="${usingAgent && !st.model}">${usingAgent && !st.model ? "✓ " : ""}默认</button>`,
            ...models.map(
              (m) =>
                `<button type="button" role="menuitemradio" class="model-picker-option" data-provider="${agent.id}" data-model="${esc(m)}" aria-checked="${usingAgent && st.model === m}">${usingAgent && st.model === m ? "✓ " : ""}${esc(m)}</button>`,
            ),
          ].join("");
          return `<div class="model-picker-agent" data-agent="${agent.id}">
            <button type="button" class="model-picker-agent-btn" role="menuitem" aria-haspopup="menu" aria-expanded="false">
              <span class="model-picker-logo">${agentLogoSvg(agent.id, 16)}</span>
              <span class="model-picker-agent-name">${esc(agent.label)}</span>
              ${usingAgent ? `<span class="model-picker-current">使用中</span>` : ""}
              ${I.chevronRight({ size: 12 })}
            </button>
            <div class="model-picker-submenu" hidden role="menu">${modelBtns}</div>
          </div>`;
        })
        .join("")
    : `<p class="model-picker-empty">暂无可用的 Agent</p>`;
  return `<div class="model-picker" id="model-picker">
    <button type="button" id="model-picker-trigger" class="model-picker-trigger" title="${esc(p?.label || "")} · ${esc(label)}" aria-label="选择模型：${esc(label)}" aria-haspopup="menu" aria-expanded="false">
      <span class="model-picker-logo">${agentLogoSvg(provider, 16)}</span>
      <span class="model-picker-label">${esc(label)}</span>
      ${I.chevronDown({ size: 12 })}
    </button>
    <div id="model-picker-menu" class="model-picker-menu" hidden role="menu">${agentRows}</div>
  </div>`;
}

/**
 * 绑定侧栏模型联级菜单：一级 Agent，二级已添加模型（含默认）。
 * 菜单使用 fixed 定位，避免被 composer / rail 裁切。
 * @param {HTMLElement | null} root 模型选择器容器
 * @param {{
 *   state: object,
 *   toast: (text: string) => void,
 *   menus: {
 *     dismissActive: () => void,
 *     claim: (close: () => void) => void,
 *     release: (close: () => void) => void,
 *   },
 *   onPick: (provider: string, model: string) => Promise<string>,
 * }} deps menus 是 composer 下拉的登记处（模式 / 模型菜单同一时间只开一个）；
 *   onPick 写入选择并保存，返回触发器要显示的模型名
 */
export function mountModelPicker(root, { state, toast, menus, onPick }) {
  const trigger = root?.querySelector("#model-picker-trigger");
  const menu = root?.querySelector("#model-picker-menu");
  if (!root || !trigger || !menu) return;

  /** @type {((e: Event) => void) | null} */
  let onDocPointer = null;

  const clearFixed = (el) => {
    el.style.position = "";
    el.style.left = "";
    el.style.right = "";
    el.style.top = "";
    el.style.bottom = "";
    el.style.zIndex = "";
    el.classList.remove("is-fixed");
  };

  const closeAll = () => {
    menu.setAttribute("hidden", "");
    trigger.setAttribute("aria-expanded", "false");
    clearFixed(menu);
    root.querySelectorAll(".model-picker-submenu").forEach((el) => {
      el.setAttribute("hidden", "");
      clearFixed(el);
    });
    root.querySelectorAll(".model-picker-agent-btn").forEach((btn) => {
      btn.setAttribute("aria-expanded", "false");
    });
    if (onDocPointer) {
      document.removeEventListener("pointerdown", onDocPointer, true);
      onDocPointer = null;
    }
    menus.release(closeAll);
  };

  const placeMenu = () => {
    const rect = trigger.getBoundingClientRect();
    menu.classList.add("is-fixed");
    menu.style.position = "fixed";
    menu.style.zIndex = "200";
    menu.style.left = "auto";
    menu.style.right = `${Math.max(8, window.innerWidth - rect.right)}px`;
    menu.style.top = "auto";
    menu.style.bottom = `${Math.max(8, window.innerHeight - rect.top + 8)}px`;
  };

  const placeSubmenu = (agentEl) => {
    const sub = agentEl.querySelector(".model-picker-submenu");
    const btn = agentEl.querySelector(".model-picker-agent-btn");
    if (!sub || !btn) return;
    sub.classList.add("is-fixed");
    sub.style.position = "fixed";
    sub.style.zIndex = "201";
    const btnRect = btn.getBoundingClientRect();
    const subW = sub.offsetWidth || 160;
    const subH = sub.offsetHeight || 40;
    let left = btnRect.left - subW - 4;
    if (left < 8)
      left = Math.min(btnRect.right + 4, window.innerWidth - subW - 8);
    let top = btnRect.bottom - subH;
    if (top < 8) top = 8;
    if (top + subH > window.innerHeight - 8)
      top = Math.max(8, window.innerHeight - subH - 8);
    sub.style.left = `${left}px`;
    sub.style.top = `${top}px`;
    sub.style.right = "auto";
    sub.style.bottom = "auto";
  };

  const openSubmenu = (agentEl) => {
    root.querySelectorAll(".model-picker-agent").forEach((el) => {
      const sub = el.querySelector(".model-picker-submenu");
      const btn = el.querySelector(".model-picker-agent-btn");
      const open = !!agentEl && el === agentEl;
      if (sub) {
        if (open) {
          sub.removeAttribute("hidden");
          placeSubmenu(el);
        } else {
          sub.setAttribute("hidden", "");
          clearFixed(sub);
        }
      }
      if (btn) btn.setAttribute("aria-expanded", open ? "true" : "false");
    });
  };

  trigger.onclick = (e) => {
    e.stopPropagation();
    const willOpen = menu.hasAttribute("hidden");
    menus.dismissActive();
    if (!willOpen) return;
    menu.removeAttribute("hidden");
    trigger.setAttribute("aria-expanded", "true");
    menus.claim(closeAll);
    placeMenu();
    const active = root.querySelector(
      `.model-picker-agent[data-agent="${CSS.escape(railProviderId(state))}"]`,
    );
    if (active) openSubmenu(active);
    onDocPointer = (ev) => {
      const t = /** @type {Node} */ (ev.target);
      if (root.contains(t) || menu.contains(t)) return;
      if (
        [...root.querySelectorAll(".model-picker-submenu")].some((s) =>
          s.contains(t),
        )
      )
        return;
      closeAll();
    };
    document.addEventListener("pointerdown", onDocPointer, true);
  };

  root.querySelectorAll(".model-picker-agent").forEach((agentEl) => {
    const btn = agentEl.querySelector(".model-picker-agent-btn");
    if (!btn) return;
    btn.onclick = (e) => {
      e.stopPropagation();
      const sub = agentEl.querySelector(".model-picker-submenu");
      const opening = sub?.hasAttribute("hidden");
      openSubmenu(opening ? agentEl : null);
    };
    agentEl.onmouseenter = () => openSubmenu(agentEl);
  });

  root
    .querySelectorAll(".model-picker-option[data-provider]")
    .forEach((opt) => {
      opt.onclick = async (e) => {
        e.stopPropagation();
        const provider = opt.getAttribute("data-provider") || "";
        const model = opt.getAttribute("data-model") || "";
        if (
          !provider ||
          !agentInstalled(state, provider) ||
          !agentEnabled(state, provider)
        ) {
          toast("该 Agent 不可用");
          return;
        }
        closeAll();
        const label = await onPick(provider, model);
        const logo = trigger.querySelector(".model-picker-logo");
        const text = trigger.querySelector(".model-picker-label");
        if (logo) logo.innerHTML = agentLogoSvg(provider, 16);
        if (text) text.textContent = label;
        const agentLabel = providerMeta(state, provider)?.label || "";
        trigger.title = `${agentLabel} · ${label}`;
        trigger.setAttribute("aria-label", `选择模型：${label}`);
        root
          .querySelectorAll(".model-picker-option[data-provider]")
          .forEach((btn) => {
            const on =
              btn.getAttribute("data-provider") === provider &&
              (btn.getAttribute("data-model") || "") === model;
            btn.setAttribute("aria-checked", on ? "true" : "false");
            const raw = btn.getAttribute("data-model") || "" || "默认";
            const name = btn.getAttribute("data-model") ? raw : "默认";
            btn.textContent = on ? `✓ ${name}` : name;
          });
        root.querySelectorAll(".model-picker-agent").forEach((el) => {
          const mark = el.querySelector(".model-picker-current");
          const isOn = el.getAttribute("data-agent") === provider;
          if (isOn && !mark) {
            const name = el.querySelector(".model-picker-agent-name");
            name?.insertAdjacentHTML(
              "afterend",
              `<span class="model-picker-current">使用中</span>`,
            );
          } else if (!isOn && mark) mark.remove();
        });
      };
    });
}
