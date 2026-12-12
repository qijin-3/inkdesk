import { esc, assetUrl, fmtCount, toastError } from "./dom.js";
import { accountLabelOf, accountOf, sameAccount } from "./accounts.js";
import { I } from "../icons.js";

/**
 * 取出正文里嵌入的图片相对路径（保持出现顺序）。
 * 兼容 Electron 的 inkasset://vault/ 与网页版的 /api/asset/vault/ 两种地址。
 * @param {string} [body]
 * @returns {string[]}
 */
function bodyImageRefs(body) {
  const out = [];
  const re =
    /!\[[^\]]*\]\((?:inkasset:\/\/vault\/|\/api\/asset\/vault\/)([^)]+)\)/g;
  let m;
  while ((m = re.exec(String(body || "")))) out.push(m[1]);
  return out;
}

/**
 * 从图片文件名 file-<YYYYMMDDHHmmssSSS> 解析上传时间（毫秒），取不到返回 0。
 * @param {string} rel
 * @returns {number}
 */
function fileTime(rel) {
  const m = /file-(\d{17})/.exec(rel);
  if (!m) return 0;
  const s = m[1];
  const t = new Date(
    +s.slice(0, 4),
    +s.slice(4, 6) - 1,
    +s.slice(6, 8),
    +s.slice(8, 10),
    +s.slice(10, 12),
    +s.slice(12, 14),
    +s.slice(14, 17),
  ).getTime();
  return Number.isFinite(t) ? t : 0;
}

/**
 * 文章时间（毫秒）：草稿取更新时间，归档取发布时间；取不到返回 0。
 * @param {{ updated?: string, fields?: Record<string, unknown> }} a
 * @returns {number}
 */
function articleTime(a) {
  return Date.parse(a.updated || a.fields?.["发布时间"] || "") || 0;
}

/**
 * 汇总草稿与已归档文章中嵌入的图片（按账号过滤，路径去重，附来源标题），按图片时间新→旧排序。
 * account 传 "all" 是全部账号范围：不按账号过滤，来源标题前带账号名（不同账号可能有同名文章）。
 * @param {{ documents?: Array<{ account?: string, body?: string, title?: string, updated?: string }>, archives?: Array<{ account?: string, body?: string, title?: string, fields?: Record<string, unknown> }> }} st
 * @param {string} account
 * @param {Array<{ id: string, label: string }>} [accounts] 全部账号范围下用来取账号名
 * @returns {Array<{ path: string, ref: string, src: string, name: string, time: number, articles: string[] }>}
 */
export function galleryImages(st, account, accounts = []) {
  const all = account === "all";
  const labelOf = (id) =>
    accountOf(accounts, id)?.label || accountLabelOf(accounts, id);
  const inScope = (id) => all || sameAccount(id, account);
  const map = new Map();
  const collect = (body, title, at, owner) => {
    // 全部账号时来源文章带账号名
    const name = all && title ? `${labelOf(owner)} · ${title}` : title;
    for (const enc of bodyImageRefs(body)) {
      const rel = decodeURIComponent(enc);
      let item = map.get(rel);
      if (!item) {
        item = {
          path: rel,
          ref: enc,
          src: "inkasset://vault/" + enc,
          name: rel.split("/").pop() || rel,
          time: fileTime(rel),
          articles: [],
        };
        map.set(rel, item);
      }
      if (!item.time && at) item.time = at;
      if (name && !item.articles.includes(name)) item.articles.push(name);
    }
  };
  for (const d of st.documents || [])
    if (inScope(d.account))
      collect(d.body, d.title, articleTime(d), d.account);
  for (const a of st.archives || [])
    if (inScope(a.account))
      collect(a.body, a.title, articleTime(a), a.account);
  return [...map.values()].sort(
    (a, b) => b.time - a.time || a.path.localeCompare(b.path),
  );
}

/**
 * 画廊单张图片卡片 HTML。
 * @param {{ src: string, name: string, articles: string[] }} item
 * @param {number} index
 */
export function galleryCardHTML(item, index) {
  const src = assetUrl(item.src);
  const from = item.articles[0] || "";
  const more =
    item.articles.length > 1 ? ` 等 ${fmtCount(item.articles.length)} 篇` : "";
  return `<article class="gallery-card"><img class="gallery-img" src="${esc(src)}" alt="${esc(item.name)}" title="${esc(item.name)}" loading="lazy"><div class="gallery-overlay"><button type="button" class="gallery-copy" data-gallery-copy="${index}" title="复制配图" aria-label="复制配图">${I.copy({ size: 16 })}</button><span class="gallery-from">来自《${esc(from)}》${esc(more)}</span></div></article>`;
}

/**
 * 画廊网格 HTML（空态兜底）。
 * @param {Array<Parameters<typeof galleryCardHTML>[0]>} items
 */
export function galleryGridHTML(items) {
  if (!items.length)
    return '<div class="empty-state"><img src="assets/empty-materials.png" alt="" class="empty-state-img" /><p class="empty-state-text">文章里还没有配图</p></div>';
  return items.map((it, i) => galleryCardHTML(it, i)).join("");
}

/**
 * 给网格里的复制按钮绑事件：把图片数据和 Markdown 引用放进剪贴板。
 * @param {HTMLElement} root 网格容器
 * @param {Array<{ src: string }>} items 与 data-gallery-copy 的序号对应
 * @param {{ api: (name: string, data?: object) => Promise<unknown>, toast: (text: string) => void, assetUrl: (src: string) => string }} deps
 */
export function bindGalleryCopy(root, items, deps) {
  const { api, toast, assetUrl } = deps;
  root.querySelectorAll("[data-gallery-copy]").forEach((b) => {
    b.onclick = async () => {
      const item = items[+b.dataset.galleryCopy];
      if (!item) return;
      b.disabled = true;
      try {
        const blob = await (await fetch(assetUrl(item.src))).blob();
        await api("copy", {
          text: `![图片](${item.src})`,
          image: {
            bytes: new Uint8Array(await blob.arrayBuffer()),
            type: blob.type || "image/png",
          },
        });
        toast("已复制配图");
      } catch (e) {
        toastError(e, "复制失败");
      } finally {
        if (b.isConnected) b.disabled = false;
      }
    };
  });
}
