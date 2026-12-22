import { $, esc, assetUrl, fmtBytes, fmtCount, isWeb, toastError } from "./dom.js";
import { accountOf, accountLabelOf } from "./accounts.js";
import { askConfirm } from "./dialog.js";
import { I } from "../icons.js";

/**
 * 文章里有没有配图。正文是 Markdown 图片（找不到文件的引用保持 ![[..]] 原样）；
 * 编辑中的文章再看一眼编辑器快照（刚插的图还没写回正文）。
 * @param {{ body?: string, richHTML?: string }} [doc]
 */
export const articleHasImages = (doc) =>
  /!\[(?:[^\]]*\]\(|\[[^\]]*\]\])/.test(String(doc?.body || "")) ||
  /<img\b/i.test(String(doc?.richHTML || ""));

const BUTTON = `<button type="button" id="open-attachments" title="在访达中打开这篇文章的附件文件夹">${I.paperclip()} 附件</button>`;

/**
 * 「附件」按钮：在访达中打开这篇文章的附件文件夹（正文配图都存在这里）。
 * 没有图的文章没有这个文件夹，不显示；网页版打不开本地路径，也不显示。
 * @param {boolean} hasImages
 */
export function attachmentsButtonHtml(hasImages) {
  return hasImages && !isWeb() ? BUTTON : "";
}

/**
 * 编辑页不整页重绘：文章里插入第一张图后，把「附件」按钮补到「素材」旁边；已经有了就不动。
 * 和 attachmentsButtonHtml 一样：网页版不显示。
 * @param {Element} toolbar 草稿工具栏
 * @param {{ id?: string, path?: string, title?: string }} ref 哪篇文章：草稿传 id，已发布文章传 path
 * @param {{ api: (name: string, data?: object) => Promise<unknown> }} deps
 */
export function mountAttachmentsButton(toolbar, ref, deps) {
  if (isWeb() || toolbar.querySelector("#open-attachments")) return;
  toolbar.querySelector("#article-materials")?.insertAdjacentHTML(
    "afterend",
    BUTTON,
  );
  bindAttachmentsButton(toolbar, ref, deps);
}

/**
 * 给页面里的「附件」按钮绑事件。
 * @param {Element} root
 * @param {{ id?: string, path?: string, title?: string }} ref 哪篇文章：草稿传 id，已发布文章传 path
 * @param {{ api: (name: string, data?: object) => Promise<unknown> }} deps
 */
export function bindAttachmentsButton(root, ref, deps) {
  const btn = root.querySelector("#open-attachments");
  if (!btn) return;
  btn.onclick = async () => {
    try {
      await deps.api("attachments-open", ref);
    } catch (e) {
      // 系统不支持、文件夹被删了：原因由主进程用中文写好
      toastError(e, "打不开附件文件夹");
    }
  };
}

/** 素材库「配图」栏标题栏上的「整理附件」按钮 */
const ORGANIZE_BUTTON = `<button type="button" id="attachments-organize" title="检查附件库：合并分散的图片，清理没被用到的">${I.folder()} 整理附件</button>`;
export const organizerButtonHtml = () => ORGANIZE_BUTTON;

const count = (n, unit) => `${fmtCount(n)} ${unit}`;
const quoted = (name) => `「${esc(name)}」`;
const folderName = (folder) =>
  folder === "Attachment" ? "没放进文件夹的图片" : folder.split("/").pop();

/**
 * 「整理附件」对话框：检查结果分两块（图片分散在几个文件夹的文章、没被用到的图片和空文件夹），
 * 各带一个动作；都没问题时只说一句。纯字符串，事件由 bindAttachmentsOrganizer 绑。
 * @param {{ scattered: Array<{ title: string, account: string, target: string, folders: Array<{ folder: string, count: number }>, staying?: Array<{ folder: string, count: number }> }>, unused: { count: number, bytes: number, folders: Array<{ folder: string, count: number, bytes: number, srcs: string[] }> }, empty: string[] }} report attachments-scan 的结果
 *   staying：和别的文章共用、留在原处的图
 * @param {{ scopeLabel: string, web: boolean, accounts?: Array<{ id: string, label: string }>, all?: boolean, loading?: boolean, busy?: boolean, result?: string, error?: string }} a
 *   accounts、all：全部账号范围下给文章名带上账号名
 */
export function attachmentsOrganizerHtml(report, a) {
  return `<div class="modal" id="attachments-organizer">${organizerDialogHtml(report, a)}</div>`;
}

/** 对话框本身（.dialog 那一层）：打开后每次更新内容只换这一层，外面带遮罩的那层不动 */
function organizerDialogHtml(report, a) {
  const { scattered, unused, empty } = report;
  const owner = (id) =>
    a.all && a.accounts?.length
      ? `<em>${esc(
          accountOf(a.accounts, id)?.label ||
            accountLabelOf(a.accounts, id),
        )}</em>`
      : "";
  const parts = [];
  if (a.loading) parts.push('<p class="muted">正在检查附件库…</p>');
  if (a.error)
    parts.push(
      `<p class="attachments-organizer-result">${esc(a.error)}</p>`,
    );
  if (a.result)
    parts.push(
      `<p class="attachments-organizer-result">${esc(a.result)}</p>`,
    );
  if (
    !a.loading &&
    !a.error &&
    !scattered.length &&
    !unused.count &&
    !empty.length
  )
    parts.push("<p>附件很整齐：没有分散的图片，也没有没用到的图片。</p>");
  if (scattered.length) {
    const rows = scattered
      .map(
        (s) =>
          `<li><strong>${owner(s.account)}《${esc(s.title)}》</strong><span>${s.folders
            .map((f) => `${quoted(folderName(f.folder))}${count(f.count, "张")}`)
            .join("、")} → 都放到${quoted(folderName(s.target))}${
            s.staying?.length
              ? `（${s.staying
                  .map(
                    (x) => `${quoted(folderName(x.folder))}${count(x.count, "张")}`,
                  )
                  .join("、")}和别的文章共用，留在原处）`
              : ""
          }</span></li>`,
      )
      .join("");
    parts.push(
      `<section class="attachments-organizer-section"><h3>图片分散在多个文件夹的文章 <span>${count(scattered.length, "篇")}</span></h3><ul class="attachments-organizer-list">${rows}</ul></section>`,
    );
  }
  if (unused.count || empty.length) {
    const head = (text, detail) => `<h3>${text} <span>${detail}</span></h3>`;
    const inner = [];
    if (unused.count) {
      const rows = unused.folders
        .map(
          (g) =>
            `<li><span class="attachments-organizer-thumbs">${g.srcs
              .map((s) => `<img src="${esc(assetUrl(s))}" alt="">`)
              .join("")}</span><span>${quoted(folderName(g.folder))}<em>${count(g.count, "张")} · ${fmtBytes(g.bytes)}</em></span></li>`,
        )
        .join("");
      inner.push(
        `${head("没被用到的图片", `${count(unused.count, "张")} · ${fmtBytes(unused.bytes)}`)}<ul class="attachments-organizer-folders">${rows}</ul>`,
      );
    }
    if (empty.length)
      inner.push(
        `${head("空文件夹", count(empty.length, "个"))}<p class="attachments-organizer-empty">${empty
          .map((f) => quoted(folderName(f)))
          .join("、")}</p>`,
      );
    parts.push(
      `<section class="attachments-organizer-section">${inner.join("")}<p class="muted">${
        a.web
          ? "网页版不能移到废纸篓，请在桌面端清理。"
          : "现有的文章和笔记都没有引用它们（旧版本快照不算）。清理时移到废纸篓，需要时可以找回。"
      }</p></section>`,
    );
  }
  const disabled = a.busy ? " disabled" : "";
  return (
    `<div class="dialog attachments-organizer"><h2>整理附件</h2>` +
    `<p class="attachments-organizer-scope">范围：${esc(a.scopeLabel)}。附件库是所有账号共用的，没被用到的图片按整个附件库算。</p>` +
    `<div class="attachments-organizer-body" aria-live="polite">${parts.join("")}</div>` +
    `<div class="row">` +
    `<button type="button" id="attachments-organizer-close"${disabled}>关闭</button>` +
    // 网页版没有废纸篓，清理只在桌面端做
    ((unused.count || empty.length) && !a.web
      ? `<button type="button" id="attachments-organizer-clean"${disabled}>清理没用到的图片</button>`
      : "") +
    (scattered.length
      ? `<button type="button" class="primary" id="attachments-organizer-merge"${disabled}>合并到同一文件夹</button>`
      : "") +
    `</div></div>`
  );
}

/**
 * 整理完的一句结果。
 * @param {{ action: "merge"|"clean", articles?: number, moved?: number, pruned?: string[], images?: number, folders?: number, errors?: unknown[] }} result
 * @returns {string}
 */
export function organizerResultText(result) {
  if (result.action === "merge") {
    if (!result.moved) return "没有要合并的图片";
    return (
      `已把 ${count(result.articles, "篇文章的")} ${count(result.moved, "张图片")}合并到同一文件夹` +
      (result.pruned?.length
        ? `，${count(result.pruned.length, "个空出来的文件夹")}已删掉`
        : "")
    );
  }
  const moved = [
    result.images ? count(result.images, "张图片") : "",
    result.folders ? count(result.folders, "个文件夹") : "",
  ].filter(Boolean);
  const done = moved.length
    ? `已把 ${moved.join("、")}移到废纸篓`
    : "没有要清理的";
  return result.errors?.length
    ? `${done}；有 ${count(result.errors.length, "项")}没移过去，可以再试一次`
    : done;
}

/**
 * 「整理附件」：先检查（只读），把结果列出来，由用户决定合并还是清理；做完一项就重新检查。
 * 清理是删除，动手前再确认一次。
 * @param {Element|null} button 素材库「配图」栏标题栏上的按钮
 * @param {{ account?: string, all?: boolean, accounts?: Array<{ id: string, label: string }> }} scope 当前范围：account 是账号 id，全部账号范围不传
 * @param {{ api: (name: string, data?: object) => Promise<any>, apply: (result: object) => Promise<void>, isWeb?: () => boolean }} deps
 *   apply 把主进程返回的新状态并进页面（合并、清理之后文章里的图片地址变了）
 */
export function bindAttachmentsOrganizer(button, scope, deps) {
  if (!button) return;
  const web = (deps.isWeb || isWeb)();
  const accounts = scope.accounts || [];
  const data = scope.account ? { account: scope.account } : {};
  button.onclick = async () => {
    $("#attachments-organizer")?.remove();
    const m = document.createElement("div");
    m.id = "attachments-organizer";
    m.className = "modal";
    document.body.append(m);
    const view = {
      loading: true,
      busy: false,
      result: "",
      error: "",
      web,
      all: scope.all,
      accounts,
      scopeLabel: scope.account
        ? accountOf(accounts, scope.account)?.label ||
          accountLabelOf(accounts, scope.account)
        : "全部账号",
    };
    let report = {
      scattered: [],
      unused: { count: 0, bytes: 0, folders: [] },
      empty: [],
    };
    function close() {
      if (view.busy) return;
      document.removeEventListener("keydown", onKey);
      m.remove();
    }
    // 每次重画内容，原来有焦点的按钮就没了：Escape 统一在 document 上听。上面还压着确认框时让给它
    function onKey(e) {
      if (e.key !== "Escape" || document.querySelector(".modal:not(#attachments-organizer)"))
        return;
      e.preventDefault();
      close();
    }
    // 键盘落在要做的事上：先合并，其次清理，都没有就落在「关闭」
    const focusAction = () =>
      $(
        report.scattered.length
          ? "#attachments-organizer-merge"
          : report.unused.count || report.empty.length
            ? "#attachments-organizer-clean"
            : "#attachments-organizer-close",
        m,
      )?.focus();
    const draw = () => {
      m.innerHTML = organizerDialogHtml(report, view);
      // 没有可做的动作时对应的按钮不画出来
      const on = (selector, handler) => {
        const b = $(selector, m);
        if (b) b.onclick = handler;
      };
      on("#attachments-organizer-close", close);
      on("#attachments-organizer-merge", () => run("merge", "合并"));
      on("#attachments-organizer-clean", () => run("clean", "清理"));
    };
    const check = async () => {
      view.loading = true;
      view.error = "";
      draw();
      try {
        report = await deps.api("attachments-scan", data);
      } catch (e) {
        view.error = "检查失败，请稍后再试。";
        console.error(e);
      }
      view.loading = false;
      draw();
    };
    const run = async (action, verb) => {
      if (view.busy) return;
      if (action === "clean" && !web) {
        const what = [
          report.unused.count ? count(report.unused.count, "张图片") : "",
          report.empty.length ? count(report.empty.length, "个空文件夹") : "",
        ]
          .filter(Boolean)
          .join("、");
        if (
          !(await askConfirm(
            "清理没用到的图片？",
            `把 ${what}移到废纸篓。需要时可以从废纸篓找回。`,
          ))
        )
          return;
      }
      view.busy = true;
      view.result = `正在${verb}…`;
      view.error = "";
      draw();
      try {
        const out = await deps.api("attachments-organize", { ...data, action });
        await deps.apply(out);
        view.result = organizerResultText(out.result);
        report = await deps.api("attachments-scan", data);
      } catch (e) {
        view.result = "";
        toastError(e, `${verb}失败`);
      }
      view.busy = false;
      draw();
      focusAction();
    };
    m.addEventListener("click", (e) => {
      if (e.target === m) close();
    });
    document.addEventListener("keydown", onKey);
    draw();
    await check();
    focusAction();
  };
}
