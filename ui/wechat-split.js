import {
  WECHAT_ARTICLES_MAX,
  WECHAT_CONTENT_MAX_CHARS,
  wechatPartTitle,
} from "../wechat-limit.cjs";

/** 图片上传后的地址长度按这个数估；主进程上传后会按真实长度再查一遍 */
const IMG_SRC_ESTIMATE = 110;
/** 给估算留的余量 */
const BUDGET_SLACK = 500;

/**
 * 在 (start, i] 里从后往前找一个能切的位置 j：j 是新一篇的开头，要满足 ok，
 * 而且从 j 到 i 这一截不能超过预算（否则新一篇一开头就超了）。找不到返回 -1。
 */
function findCut(blocks, start, i, budget, ok) {
  let acc = 0;
  for (let j = i; j > start; j--) {
    acc += blocks[j].est;
    if (acc > budget) break;
    if (ok(blocks[j])) return j;
  }
  return -1;
}

/** 从头往后尽量装满；装不下时优先切在一级标题前，退而求其次二级标题，再不行切在装不下的那块前 */
function cut(blocks, budget) {
  const parts = [];
  let start = 0;
  let sum = 0;
  for (let i = 0; i < blocks.length; i++) {
    if (i > start && sum + blocks[i].est > budget) {
      let c = findCut(blocks, start, i, budget, (x) => x.h1);
      if (c < 0) c = findCut(blocks, start, i, budget, (x) => x.h2);
      if (c < 0) c = i;
      parts.push(Array.from({ length: c - start }, (_, k) => start + k));
      start = c;
      sum = blocks.slice(c, i + 1).reduce((s, x) => s + x.est, 0);
      continue;
    }
    sum += blocks[i].est;
  }
  parts.push(Array.from({ length: blocks.length - start }, (_, k) => start + k));
  return parts;
}

/**
 * 把顶层块切成几篇，每篇的估算长度不超过 budget。从头往后尽量装满，篇数最少。
 * 切的位置有优先级：一级标题前 → 二级标题前 → 任意两块之间；列表、表格、代码块是整块，不会被切开。
 * @param {{ est: number, h1?: boolean, h2?: boolean }[]} blocks
 * @param {number} budget
 * @returns {{ parts: number[][] | null, oversize: boolean, tooMany: boolean }}
 */
export function packBlocks(blocks, budget) {
  if (blocks.some((x) => x.est > budget))
    return { parts: null, oversize: true, tooMany: false };
  if (blocks.reduce((s, x) => s + x.est, 0) <= budget)
    return { parts: [blocks.map((_, k) => k)], oversize: false, tooMany: false };
  const parts = cut(blocks, budget);
  return parts.length > WECHAT_ARTICLES_MAX
    ? { parts: null, oversize: false, tooMany: true }
    : { parts, oversize: false, tooMany: false };
}

/** 推不了长文时给用户看的原因，和 splitWechatHTML 返回的 oversize / tooMany 对应 */
export const WECHAT_SPLIT_STOP = {
  oversize: `有一段内容本身超过 ${WECHAT_CONTENT_MAX_CHARS / 10000} 万字符（微信单篇上限），拆开后再推送`,
  tooMany: `正文太长，最多分成 ${WECHAT_ARTICLES_MAX} 篇，请拆开后分两次推送`,
};

/** 除最后一篇外，每篇末尾的提示 */
const PART_NOTE =
  '<p style="text-align:center;color:#888;font-size:13px;margin:24px 0 0;">（未完待续，见下一篇）</p>';

/**
 * 把排版后的公众号正文分成几篇（微信单篇正文必须少于 2 万字符）。
 * 不用分篇时原样返回一篇，推送结果和以前完全一样；推不了的情况由调用方按 oversize / tooMany 提示。
 * @param {string} html publishHTMLInner 的输出
 * @returns {{ htmls: string[], oversize: boolean, tooMany: boolean }}
 */
export function splitWechatHTML(html) {
  const source = String(html || "");
  const doc = new DOMParser().parseFromString(source, "text/html");
  // publishHTMLInner 的输出是外层一个 section（字体、行距），每篇都要包回同一个
  const wrap =
    doc.body.children.length === 1 && doc.body.firstElementChild.tagName === "SECTION"
      ? doc.body.firstElementChild
      : null;
  const nodes = [...(wrap || doc.body).childNodes].filter(
    (n) => n.nodeType !== 3 || n.textContent.trim(),
  );
  // 写法和 publishHTMLInner 拼整篇时一样；不用 XMLSerializer，它会给每个节点加上 xmlns
  const box = doc.createElement("div");
  const htmlOf = (n) => {
    box.replaceChildren(n.cloneNode(true));
    return box.innerHTML;
  };
  const blocks = nodes.map((n) => {
    let est = htmlOf(n).length;
    // 图片上传后换成一个地址，正文里的 data URL 不占篇幅
    for (const img of n.nodeType === 1 ? n.querySelectorAll("img") : [])
      est += IMG_SRC_ESTIMATE - (img.getAttribute("src") || "").length;
    const starts = (tag, alt) =>
      n.nodeType === 1 &&
      (n.tagName === tag || !!n.querySelector(`img[alt="${alt}"]`));
    return { est, h1: starts("H1", "一级标题"), h2: starts("H2", "二级标题") };
  });
  // 外层 section 的首尾标签
  const wrapTag = wrap ? htmlOf(wrap.cloneNode(false)) : "";
  const open = wrapTag.replace(/<\/\w+>$/, "");
  const close = wrapTag.slice(open.length);
  const budget =
    WECHAT_CONTENT_MAX_CHARS -
    BUDGET_SLACK -
    open.length -
    close.length -
    PART_NOTE.length;
  const packed = packBlocks(blocks, budget);
  if (packed.oversize || packed.tooMany)
    return { htmls: [], oversize: packed.oversize, tooMany: packed.tooMany };
  if (packed.parts.length === 1)
    return { htmls: [source], oversize: false, tooMany: false };
  const htmls = packed.parts.map(
    (part, i) =>
      open +
      part.map((k) => htmlOf(nodes[k])).join("") +
      (i < packed.parts.length - 1 ? PART_NOTE : "") +
      close,
  );
  return { htmls, oversize: false, tooMany: false };
}
