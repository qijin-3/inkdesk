import { $, esc } from "./dom.js";

/**
 * 坐标式右键/上下文菜单（与 renderer.js 原实现一致）。
 * @param {number} x
 * @param {number} y
 * @param {{ label: string, danger?: boolean, run?: () => void }[]} items
 */
export function showContextMenu(x, y, items) {
  $("#context-menu")?.remove();
  const menu = document.createElement("div");
  menu.id = "context-menu";
  menu.className = "context-menu";
  menu.style.left = Math.min(x, window.innerWidth - 180) + "px";
  menu.style.top = Math.min(y, window.innerHeight - 80) + "px";
  menu.innerHTML = items
    .map(
      (it, i) =>
        `<button type="button" data-ctx="${i}" class="${it.danger ? "danger" : ""}">${esc(it.label)}</button>`,
    )
    .join("");
  document.body.append(menu);
  const close = () => {
    menu.remove();
    window.removeEventListener("click", close);
    window.removeEventListener("contextmenu", close);
    window.removeEventListener("scroll", close, true);
  };
  [...menu.querySelectorAll("[data-ctx]")].forEach((b) => {
    b.onclick = (e) => {
      e.stopPropagation();
      const item = items[+b.dataset.ctx];
      close();
      item?.run();
    };
  });
  setTimeout(() => {
    window.addEventListener("click", close);
    window.addEventListener("contextmenu", close);
    window.addEventListener("scroll", close, true);
  }, 0);
}

/**
 * 锚点式浮层菜单（新代码优先用这个；老调用逐步迁移）。
 * 弹在锚点下方，下方放不下时弹到上方；页面滚动时跟着锚点走。
 * 锚点可以长在上一个浮层里（从某一天的浮层里再弹「改期」）：上一个浮层收起后锚点就不在页面上了，
 * 这时按它收起前量到的位置摆放。
 */
export function openMenu(anchor, html, { width = 280, onClose } = {}) {
  const spot = anchor?.getBoundingClientRect();
  closeMenu();
  const el = document.createElement("div");
  el.className = "float-menu";
  el.style.cssText = `position:fixed;z-index:900;min-width:${width}px;max-width:min(${width + 80}px,92vw);max-height:min(70vh,560px);overflow:auto`;
  el.innerHTML = html;
  document.body.appendChild(el);
  /** 按锚点当前位置摆放：下方放不下就弹到锚点上方，上方也放不下就贴着窗口底边 */
  const place = () => {
    raf = 0;
    const r = anchor.isConnected ? anchor.getBoundingClientRect() : spot;
    const left = Math.min(Math.max(8, r.left), window.innerWidth - width - 12);
    let top = r.bottom + 6;
    const height = el.getBoundingClientRect().height;
    if (top + height > window.innerHeight - 12)
      top = Math.max(8, r.top - height - 6, window.innerHeight - 12 - height);
    el.style.left = left + "px";
    el.style.top = top + "px";
  };
  const close = (e) => {
    // 点在锚点（或锚点里面）不在这里关：开和关都交给锚点自己的点击处理
    if (e && (anchor.contains(e.target) || el.contains(e.target))) return;
    destroy();
  };
  // 滚动（页面或里面任何容器）时跟着锚点重新摆放，一帧最多摆一次
  let raf = 0;
  const follow = () => {
    if (!raf) raf = requestAnimationFrame(place);
  };
  const destroy = () => {
    // 已经关过就不再收尾：否则 onClose 会在以后每次 closeMenu() 时被再叫一遍
    if (openMenu.close !== destroy) return;
    openMenu.close = null;
    el.remove();
    cancelAnimationFrame(raf);
    window.removeEventListener("click", close, true);
    window.removeEventListener("resize", follow);
    window.removeEventListener("scroll", follow, true);
    openMenu._el = null;
    onClose?.();
  };
  place();
  window.addEventListener("click", close, true);
  window.addEventListener("resize", follow);
  window.addEventListener("scroll", follow, true);
  openMenu._el = el;
  openMenu.close = destroy;
  return el;
}
export function closeMenu() {
  openMenu.close?.();
}
