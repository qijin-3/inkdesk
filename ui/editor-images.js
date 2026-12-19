import { assetUrl } from "./dom.js";

/**
 * 图片文件怎么交给 image 通道：桌面端拖进来的文件带本地路径，主进程直接读文件；
 * 没有路径（网页版、粘贴进来的位图）时在这里读出字节传过去。
 * @param {File} file
 * @param {(file: File) => string} [pathForFile]
 * @returns {Promise<{ filePath: string }|{ bytes: number[], type: string }>}
 */
export async function imageFilePayload(file, pathForFile) {
  const filePath = pathForFile?.(file) || "";
  if (filePath) return { filePath };
  return {
    bytes: Array.from(new Uint8Array(await file.arrayBuffer())),
    type: file.type,
  };
}

/**
 * 把图片文件一张一张存进文章，存完一次插进正文（文件名按存入时刻编，一张存完再存下一张，顺序才对）。
 * 一张存不了不挡其它：插得进的先插，再把第一张失败的原因抛出来。
 * @param {File[]} files
 * @param {{ store: (file: File) => Promise<string>, insert: (srcs: string[]) => Promise<unknown>|void }} deps
 * @returns {Promise<string[]>} 插进去的图片地址
 */
export async function insertImageFiles(files, deps) {
  const srcs = [];
  let error = null;
  for (const file of files) {
    try {
      const src = await deps.store(file);
      if (src) srcs.push(src);
    } catch (e) {
      error = error || e;
    }
  }
  if (srcs.length) await deps.insert(srcs);
  if (error) throw error;
  return srcs;
}

/** 拖进来的文件里哪些是有内容的图片，保持拖入顺序 */
export function droppedImageFiles(dataTransfer) {
  return [...(dataTransfer?.files || [])].filter(
    (f) => f.type.startsWith("image/") && f.size > 0,
  );
}

/**
 * 把几张图依次插进正文：给了 pos 就插在那里（拖到正文里的松手处），否则插到光标处。
 * @param {object} editor
 * @param {string[]} srcs
 * @param {number|null} [pos]
 */
export function insertImages(editor, srcs, pos) {
  const content = srcs.map((src) => ({ type: "image", attrs: { src } }));
  const chain = editor.chain().focus();
  if (pos == null) chain.insertContent(content).run();
  else chain.insertContentAt(pos, content).run();
}

/**
 * 往纸上拖入外部图片文件：拖到正文里就插在松手的位置，拖到标题等别处插到光标处。
 * 编辑器里挪动已有的图、拖入文字都不带文件，不归这里管。
 * @param {Element} paper 纸（标题 + 正文）
 * @param {{ drop: (files: File[], pos: number|null) => Promise<unknown>, positionAt: (x: number, y: number) => number|null, toast: (text: string, opts?: object) => void, hideToast: () => void, fail: (e: unknown) => void }} deps
 */
export function bindImageDrop(paper, deps) {
  // 从系统拖文件进来时，拖动过程中拿不到文件本身，只能看类型里有没有 Files
  const isFileDrag = (dt) => [...(dt?.types || [])].includes("Files");
  let depth = 0;
  paper.addEventListener("dragenter", (e) => {
    if (!isFileDrag(e.dataTransfer)) return;
    e.preventDefault();
    if (++depth === 1) deps.toast("松开即可插入图片", { sticky: true });
  });
  paper.addEventListener("dragover", (e) => {
    if (!isFileDrag(e.dataTransfer)) return;
    // 不拦下的话浏览器不派发 drop，而是自己打开这个文件
    e.preventDefault();
    e.dataTransfer.dropEffect = "copy";
  });
  paper.addEventListener("dragleave", () => {
    if (depth > 0 && --depth === 0) deps.hideToast();
  });
  paper.addEventListener("drop", (e) => {
    depth = 0;
    deps.hideToast();
    const dropped = [...(e.dataTransfer?.files || [])];
    // 不带文件：编辑器里挪动已有的图、拖入文字，交给编辑器自己处理
    if (!dropped.length) return;
    e.preventDefault();
    const images = droppedImageFiles(e.dataTransfer);
    if (!images.length) return deps.toast("只能拖入图片文件");
    deps
      .drop(images, deps.positionAt(e.clientX, e.clientY))
      .catch(deps.fail);
  });
}

/**
 * 是不是存在这篇文章附件文件夹里的本地图片。地址有两种写法：
 * 桌面端是 inkasset://vault/…，网页版显示时换成了 /api/asset/vault/…
 * @param {string} [src]
 */
export const isLocalImageSrc = (src) =>
  /^(inkasset:\/\/|\/api\/asset\/)/.test(String(src || ""));

/**
 * 把一张正文图片以位图形式放进剪贴板：粘到微信、Figma 等外部应用里就是这张图。
 * 只放图片，不放文字和 HTML——外部应用多半优先取它们，而本地图片地址在外部打不开。
 * @param {string} src
 * @param {{ api: (name: string, data?: object) => Promise<unknown> }} deps
 */
export async function copyImage(src, deps) {
  const blob = await (await fetch(assetUrl(src))).blob();
  await deps.api("copy", {
    text: "",
    image: {
      bytes: new Uint8Array(await blob.arrayBuffer()),
      type: blob.type || "image/png",
    },
  });
}
