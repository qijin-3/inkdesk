import { $, esc } from "./dom.js";
import { closeMenu, openMenu } from "./popover.js";
import { accountAvatarHtml } from "./accounts.js";
import { draftDisplayTitle } from "./draft-projects.js";
import { calendarHtml, dayPopHtml } from "./calendar-view.js";

/** Escape 退出选中：每次挂载重绑；离开日历页后因页面不存在而空转 */
let escapeHandler = null;
/** 键盘点开某一天：浮层出现后把焦点放进浮层（浮层挂在页面外层，Tab 进不去） */
let focusPop = false;

/** 键盘触发（click 的 detail 为 0）重渲染后把焦点放回等价元素的选择器 */
const focusSelector = (el) =>
  el.dataset.calShift != null
    ? `[data-cal-shift="${el.dataset.calShift}"]`
    : el.hasAttribute("data-cal-today")
      ? "[data-cal-today]"
      : el.dataset.calDay || el.dataset.calMore
        ? `[data-cal-day="${el.dataset.calDay || el.dataset.calMore}"]`
        : "";

/**
 * 挂载日历页：写 HTML 并绑定事件。视图状态（月份、范围、选中日）由调用方持有，通过 on.* 改写。
 * 范围跟着侧栏走，这里的 view.all 只决定条目要不要带账号头像。
 * 点某一天的内容不在页面里：贴着那一格弹一个浮层（openMenu），浮层里绑的是同一套点击处理。
 * @param {HTMLElement} root #main
 * @param {{ model: object, view: object, on: object }} deps
 */
export function mountCalendar(root, deps) {
  const { model, view, on } = deps;
  closeMenu();
  root.innerHTML = calendarHtml(model, view);
  /** 「选一篇草稿排到这天」浮层 */
  const openPicker = (anchor) => {
    const list = model.unscheduled;
    const html = `<div class="cal-menu">${list
      .map((d, i) => {
        const a = view.accounts.find((x) => x.id === d.account);
        return `<button type="button" data-cal-pick-item="${i}">${view.all && a ? `<span class="cal-avatar">${accountAvatarHtml(a)}</span>` : ""}<span>${esc((view.all && a ? a.label + " · " : "") + draftDisplayTitle(d.title))}</span></button>`;
      })
      .join("")}</div>`;
    const menu = openMenu(anchor, html, { width: 320 });
    menu.querySelectorAll("[data-cal-pick-item]").forEach((b) => {
      b.onclick = () => {
        closeMenu();
        on.schedule(list[+b.dataset.calPickItem].id, view.selected);
      };
    });
  };
  /** 「排到」浮层：未排期的草稿点一下，选一个日期 */
  const openSchedule = (anchor) => {
    const menu = openMenu(
      anchor,
      '<div class="cal-menu is-date"><label for="cal-schedule-date">排到</label><input id="cal-schedule-date" type="date"></div>',
      { width: 240 },
    );
    const input = menu.querySelector("input");
    input.focus();
    const commit = () => {
      if (!input.value || !input.isConnected) return;
      closeMenu();
      on.schedule(anchor.dataset.calUnscheduled, input.value);
    };
    input.onchange = commit;
    input.oninput = commit;
  };
  /** 「改期」浮层：选一个日期 */
  const openReschedule = (anchor) => {
    const menu = openMenu(
      anchor,
      '<div class="cal-menu is-date"><label for="cal-reschedule-date">改到</label><input id="cal-reschedule-date" type="date"></div>',
      { width: 240 },
    );
    const input = menu.querySelector("input");
    input.focus();
    // 手输与选择日期都要生效；关闭后同一事件再触发时不再处理
    const commit = () => {
      if (!input.value || !input.isConnected) return;
      closeMenu();
      on.schedule(anchor.dataset.calReschedule, input.value);
    };
    input.onchange = commit;
    input.oninput = commit;
  };
  /** 点某一天：贴着这一格弹出浮层；关掉时这一格取消高亮 */
  const openDayPop = (anchor) => {
    const day = model.days.find((d) => d.date === view.selected);
    if (!anchor || !day) return;
    const menu = openMenu(
      anchor,
      dayPopHtml(day, view, model.unscheduled.length > 0),
      {
        width: 360,
        onClose: () => {
          anchor.classList.remove("is-selected");
          anchor
            .querySelector(".cal-day")
            ?.setAttribute("aria-pressed", "false");
          on.close();
        },
      },
    );
    menu.classList.add("cal-day-pop");
    // 浮层挂在页面外层，收不到 #main 的点击，单独绑同一套处理
    menu.addEventListener("click", dispatch);
    if (focusPop) menu.querySelector("button")?.focus();
    focusPop = false;
  };
  /** 离开浮层的操作：先把浮层收掉再做。浮层挂在页面外层、层级比确认框高，留着会盖住确认框的按钮 */
  const leave = (run) => {
    closeMenu();
    run();
  };
  /** 页面和浮层共用的点击处理 */
  const dispatch = (e) => {
    const hit = (sel) => e.target.closest(sel);
    const kb = e.detail === 0;
    let el;
    if ((el = hit("[data-cal-shift]"))) {
      if (kb) on.focus(focusSelector(el));
      return on.shift(+el.dataset.calShift);
    }
    if ((el = hit("[data-cal-today]"))) {
      if (kb) on.focus(focusSelector(el));
      return on.today();
    }
    if ((el = hit("[data-cal-toggle]"))) {
      if (kb) on.focus("[data-cal-toggle]");
      return on.toggle();
    }
    // 「改期」「选草稿」由 openMenu 换掉浮层（贴着原来的按钮弹出）；其余操作都会离开浮层
    if ((el = hit("[data-cal-pick]"))) return openPicker(el);
    if ((el = hit("[data-cal-reschedule]"))) return openReschedule(el);
    if ((el = hit("[data-cal-unschedule]")))
      return leave(() => on.schedule(el.dataset.calUnschedule, null));
    if ((el = hit("[data-cal-publish]")))
      return leave(() => on.publish(el.dataset.calPublish));
    if ((el = hit(".cal-chip[data-cal-published]")))
      return leave(() => on.openPublished(el.dataset.calPublished));
    if ((el = hit(".cal-chip[data-cal-unscheduled]")))
      return openSchedule(el);
    if ((el = hit(".cal-chip[data-cal-draft]")))
      return leave(() => on.openDraft(el.dataset.calDraft));
    if ((el = hit("[data-cal-day], [data-cal-more]"))) {
      const date = el.dataset.calDay || el.dataset.calMore;
      if (kb) on.focus(`[data-cal-day="${date}"]`);
      focusPop = kb;
      // 开还是收由调用方按它记的选中状态决定（浮层被点别处关掉后 view.selected 就不作数了）
      return on.select(date);
    }
    el = hit(".cal-cell[data-cal-date]");
    if (el) return on.select(el.dataset.calDate);
  };
  root.onclick = dispatch;
  root.querySelectorAll('.cal-chip[draggable="true"]').forEach((b) => {
    b.addEventListener("dragstart", (e) => {
      // 只带自定义类型：侧栏文件夹的放行条件包含 text/plain，带上会被误当成移动文件夹
      e.dataTransfer.setData(
        "text/inkdesk-schedule",
        b.dataset.calDraft || b.dataset.calUnscheduled,
      );
      e.dataTransfer.effectAllowed = "move";
      b.classList.add("dragging");
    });
    b.addEventListener("dragend", () => {
      b.classList.remove("dragging");
      root
        .querySelectorAll(".is-drop-target")
        .forEach((cell) => cell.classList.remove("is-drop-target"));
    });
  });
  // 日历条目（text/inkdesk-schedule）与侧栏草稿（text/inkdesk-doc）都可以放到某一天
  const schedulable = (e) => {
    const types = [...(e.dataTransfer?.types || [])];
    return (
      types.includes("text/inkdesk-schedule") || types.includes("text/inkdesk-doc")
    );
  };
  for (const cell of root.querySelectorAll(".cal-cell[data-cal-date]")) {
    cell.addEventListener("dragenter", (e) => {
      if (!schedulable(e)) return;
      e.preventDefault();
      cell.classList.add("is-drop-target");
    });
    cell.addEventListener("dragover", (e) => {
      if (!schedulable(e)) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = "move";
      cell.classList.add("is-drop-target");
    });
    cell.addEventListener("dragleave", (e) => {
      if (e.relatedTarget && cell.contains(e.relatedTarget)) return;
      cell.classList.remove("is-drop-target");
    });
    cell.addEventListener("drop", (e) => {
      if (!schedulable(e)) return;
      e.preventDefault();
      e.stopPropagation();
      cell.classList.remove("is-drop-target");
      const dt = e.dataTransfer;
      const id =
        dt.getData("text/inkdesk-schedule") ||
        dt.getData("text/inkdesk-doc") ||
        String(dt.getData("text/plain") || "").replace(/^inkdesk-doc:/, "");
      if (id) on.schedule(id, cell.dataset.calDate);
    });
  }
  document.removeEventListener("keydown", escapeHandler);
  escapeHandler = (e) => {
    if (e.key !== "Escape" || !$(".cal-page")) return;
    closeMenu();
    // 有没有浮层开着看格子上的高亮（浮层被点别处关掉后，view.selected 已经不作数）
    const open = root.querySelector(".cal-cell.is-selected");
    if (!open) return;
    on.focus(`[data-cal-day="${open.dataset.calDate}"]`);
    on.select(null);
  };
  document.addEventListener("keydown", escapeHandler);
  const selected = view.selected
    ? root.querySelector(`.cal-cell[data-cal-date="${view.selected}"]`)
    : null;
  if (selected) openDayPop(selected);
  else if (view.focus) root.querySelector(view.focus)?.focus();
}
