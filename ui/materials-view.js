import { esc, assetUrl, fmtCount } from "./dom.js";
import { safeHTML, sanitizeHtmlPreview } from "./html.js";
import { inferMaterialKind, formatJsonPreview } from "./materials-meta.js";
import { organizerButtonHtml } from "./attachments.js";
import { I } from "../icons.js";

/**
 * 生成素材预览卡片 HTML（展示内容缩略而非纯文件名）。
 * @param {object} r
 * @param {{ showRefCount?: boolean }} [opts]
 */
export function materialPreviewCardHTML(r, opts = {}) {
  const kind = r.kind || inferMaterialKind(r.name) || "binary";
  let body = "";
  if (kind === "image") {
    const src = assetUrl(
      r.asset ||
        (r.path ? "inkasset://vault/" + encodeURIComponent(r.path) : ""),
    );
    body = src
      ? `<div class="mat-preview-media"><img src="${esc(src)}" alt="" loading="lazy"></div>`
      : `<div class="mat-preview-placeholder">图片</div>`;
  } else if (kind === "markdown") {
    body = `<div class="mat-preview-body is-md">${safeHTML(r.preview || "")}</div>`;
  } else if (kind === "html") {
    body = `<div class="mat-preview-body is-html">${sanitizeHtmlPreview(r.preview || "")}</div>`;
  } else if (kind === "json") {
    body = `<pre class="mat-preview-body is-code">${esc(formatJsonPreview(r.preview || ""))}</pre>`;
  } else if (kind === "text") {
    body = `<pre class="mat-preview-body is-code">${esc(r.preview || "")}</pre>`;
  } else {
    body = `<div class="mat-preview-placeholder">${esc((r.name.split(".").pop() || "FILE").toUpperCase())}</div>`;
  }
  const refCount = Number(r.refCount) || 0;
  const refBadge = opts.showRefCount
    ? `<span class="mat-preview-refs" title="被 ${fmtCount(refCount)} 篇文章引用">${I.link({ size: 12 })}<em>${fmtCount(refCount)}</em></span>`
    : "";
  return `<article class="material-card material-preview-card" data-material="${r.id}" title="${esc(r.name)}"><button type="button" class="card-open" data-ref-preview="${r.id}" aria-label="${esc(r.name)}"><div class="mat-preview-frame">${body}</div><span class="mat-preview-name">${esc(r.name)}</span>${refBadge}</button></article>`;
}

/**
 * 渲染素材抽屉正文（按类型预览原格式）。
 * @param {object} r
 */
export function materialDrawerBodyHTML(r) {
  const kind = r.kind || inferMaterialKind(r.name) || "binary";
  const text = r.text || r.error || "";
  if (kind === "image") {
    const src = assetUrl(
      r.asset ||
        (r.path ? "inkasset://vault/" + encodeURIComponent(r.path) : ""),
    );
    return src
      ? `<img class="preview-image" src="${esc(src)}" alt="${esc(r.name)}">`
      : `<p class="muted">无法预览图片</p>`;
  }
  if (kind === "markdown")
    return `<div id="reference-text" class="material-preview is-md">${safeHTML(text)}</div>`;
  if (kind === "html")
    return `<div id="reference-text" class="material-preview is-html">${sanitizeHtmlPreview(text)}</div>`;
  if (kind === "json")
    return `<pre id="reference-text" class="material-preview is-code">${esc(formatJsonPreview(text))}</pre>`;
  if (kind === "text")
    return `<pre id="reference-text" class="material-preview is-code">${esc(text)}</pre>`;
  return `<p class="muted">已保留原文件，当前格式暂不支持内嵌预览。</p><pre id="reference-text" class="material-preview is-code">${esc(text)}</pre>`;
}

/** 分段按钮里的数量；未知（null）时不显示。与标签之间的间距由样式给，标记里不留空格 */
export function segCountHtml(n) {
  return n == null ? "" : `<span class="seg-count">${n}</span>`;
}

/** 就地更新分段按钮上的数量，不整页重画 */
export function setSegCount(button, n) {
  button.querySelector(".seg-count")?.remove();
  button.insertAdjacentHTML("beforeend", segCountHtml(n));
}

/**
 * 素材库页面骨架：标题栏（两栏切换 + 按文章筛选 + 上传）和当前栏的空容器。纯字符串，事件由 renderer 绑定。
 * 配图栏按有图的文章筛选，素材栏按草稿筛选。
 * @param {{ tab: "images"|"files", images: Array<{ articles: string[] }>, drafts: Array<{ id: string, title: string, accountName?: string }>, imageFilter: string, fileFilter: string, fileCount: number|null, hasUploadTarget: boolean }} a
 *   drafts 的 accountName（账号展示名）只在全部账号范围传：下拉里显示「账号 · 标题」。
 *   不能叫 account：草稿自己的 account 是所属账号的 id，账号范围下也有，会误显示
 */
export function libraryHtml({
  tab,
  images,
  drafts,
  imageFilter,
  fileFilter,
  fileCount,
  hasUploadTarget,
}) {
  const titles = [];
  for (const it of images)
    for (const t of it.articles) if (!titles.includes(t)) titles.push(t);
  const isImages = tab === "images";
  const seg = (key, label, n) =>
    `<button type="button" class="${tab === key ? "active" : ""}" data-lib-tab="${key}" aria-pressed="${tab === key}">${label}${segCountHtml(n)}</button>`;
  const options = isImages
    ? [["", "全部配图"], ...titles.map((t) => [t, t])]
    : [
        ["all", "全部素材"],
        ...drafts.map((d) => [d.id, d.accountName ? `${d.accountName} · ${d.title}` : d.title]),
      ];
  const value = isImages ? imageFilter : fileFilter;
  return `<header><div class="header-lead"><h1 class="dashboard-tagline">素材库</h1></div><div class="header-actions"><div class="seg" role="group" aria-label="素材库分栏">${seg("images", "配图", images.length)}${seg("files", "素材", fileCount)}</div><select id="library-filter" aria-label="${isImages ? "按文章筛选配图" : "按文章筛选素材"}">${options.map(([v, label], i) => `<option value="${esc(v)}"${i > 0 && v === value ? " selected" : ""}>${esc(label)}</option>`).join("")}</select>${isImages ? organizerButtonHtml() : ""}${isImages ? "" : `<button type="button" id="upload-reference" class="primary"${hasUploadTarget ? "" : " disabled"}>${I.upload()} 上传素材</button>`}</div></header><section class="dashboard">${isImages ? '<div id="gallery-grid" class="gallery-grid"></div>' : '<div id="project-files" class="material-cards"></div>'}</section>`;
}

/**
 * 素材库里的提示块：空、加载、失败共用。空态带插画；失败态带「重试」；加载态只有一行字。
 * @param {string} text
 * @param {{ image?: boolean, retry?: boolean }} [opts]
 */
export function libraryNoticeHtml(text, opts = {}) {
  return `<div class="empty-state">${opts.image ? '<img src="assets/empty-materials.png" alt="" class="empty-state-img">' : ""}<p class="empty-state-text">${esc(text)}</p>${opts.retry ? '<button type="button" class="ghost" data-lib-retry>重试</button>' : ""}</div>`;
}

/**
 * 画素材栏的卡片网格；一张都没有时显示空态。
 * @param {HTMLElement} root
 * @param {object[]} rows hydrateMaterialPreview 的结果
 */
export function drawMaterialCards(root, rows) {
  root.innerHTML =
    rows
      .map((r) => materialPreviewCardHTML(r, { showRefCount: true }))
      .join("") || libraryNoticeHtml("还没有上传素材", { image: true });
}

/**
 * 给素材栏的卡片绑事件：点卡片预览，右键出菜单。
 * @param {HTMLElement} root
 * @param {{ preview: (id: string) => void, menu: (id: string, x: number, y: number) => void }} on
 */
export function bindMaterialCards(root, on) {
  root.querySelectorAll("[data-ref-preview]").forEach(
    (b) => (b.onclick = () => on.preview(b.dataset.refPreview)),
  );
  root.querySelectorAll("[data-material]").forEach((card) => {
    card.oncontextmenu = (e) => {
      e.preventDefault();
      on.menu(card.dataset.material, e.clientX, e.clientY);
    };
  });
}

/** 素材栏按草稿筛选：只留被这篇草稿引用的 */
export function filteredFiles(list, articleId) {
  return articleId === "all"
    ? list
    : list.filter((m) => (m.usedBy || []).some((u) => u.id === articleId));
}

/**
 * 画素材栏：按草稿筛选、补预览、铺卡片、绑事件。
 * @param {HTMLElement} root 调用方在 await 之前取好的容器（离开页面后它已不在文档里，画上去也不显示）
 * @param {object[]} list materials-list 的结果
 * @param {{ articleId: string, hydrate: (m: object) => Promise<object>, on: Parameters<typeof bindMaterialCards>[1] }} deps
 */
export async function drawLibraryFiles(root, list, deps) {
  const rows = await Promise.all(
    filteredFiles(list, deps.articleId).map(deps.hydrate),
  );
  drawMaterialCards(root, rows);
  bindMaterialCards(root, deps.on);
}

/**
 * 素材卡片右键菜单的条目：删除；正在按草稿筛选时多一项「关联到当前筛选文章」。
 * @param {{ id: string, linkTo: string|null }} target linkTo 是当前筛选的草稿
 * @param {{ remove: (id: string) => void, link: (id: string, articleId: string) => void }} actions
 */
export function fileMenuItems(target, actions) {
  const items = [
    { label: "删除素材", danger: true, run: () => actions.remove(target.id) },
  ];
  if (target.linkTo)
    items.unshift({
      label: "关联到当前筛选文章",
      run: () => actions.link(target.id, target.linkTo),
    });
  return items;
}

/**
 * 标题栏的事件：点另一栏切栏，改下拉换筛选。
 * @param {HTMLElement} root
 * @param {{ tab: (key: string) => void, filter: (value: string) => void }} on
 */
export function bindLibraryHeader(root, on) {
  root.querySelectorAll("[data-lib-tab]").forEach((b) => {
    b.onclick = () => {
      if (b.getAttribute("aria-pressed") !== "true") on.tab(b.dataset.libTab);
    };
  });
  root.querySelector("#library-filter").onchange = (e) =>
    on.filter(e.target.value);
}

/**
 * 「上传素材」按钮：上传期间禁用并显示「上传中…」，结束后恢复。
 * @param {HTMLElement} button
 * @param {() => Promise<void>} run
 */
export function bindLibraryUpload(button, run) {
  button.onclick = async () => {
    button.disabled = true;
    button.textContent = "上传中…";
    try {
      await run();
    } finally {
      if (button.isConnected) {
        button.disabled = false;
        button.innerHTML = `${I.upload()} 上传素材`;
      }
    }
  };
}
