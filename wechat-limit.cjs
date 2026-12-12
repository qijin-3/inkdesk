/**
 * 微信公众号草稿的硬限制（「新增草稿」接口文档），主进程和页面共用：
 * 页面按预算提前分篇，主进程上传图片后按上限逐篇复查。
 */

/** 单篇正文 HTML 必须少于这么多字符 */
const WECHAT_CONTENT_MAX_CHARS = 20000;

/** 一条多图文最多 8 篇（公众号编辑器的上限，接口文档没写）；超过就让用户自己拆 */
const WECHAT_ARTICLES_MAX = 8;

/** 标题总长度不超过 32 个字 */
const WECHAT_TITLE_MAX = 32;

const PART_NUMERALS = ["一", "二", "三", "四", "五", "六", "七", "八"];

/**
 * 长文第 n 篇的篇名：「标题（二）」。太长时截短原标题；按字符截，不把表情截成两半。
 * @param {string} title
 * @param {number} n 从 1 起
 */
function wechatPartTitle(title, n) {
  const suffix = `（${PART_NUMERALS[n - 1] || n}）`;
  return (
    Array.from(String(title || "")).slice(0, WECHAT_TITLE_MAX - suffix.length).join("") +
    suffix
  );
}

module.exports = { WECHAT_CONTENT_MAX_CHARS, WECHAT_ARTICLES_MAX, wechatPartTitle };
