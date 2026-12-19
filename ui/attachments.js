import { isWeb, toastError } from "./dom.js";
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
