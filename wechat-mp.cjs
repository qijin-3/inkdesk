/**
 * 微信公众号开放接口封装：access_token、正文图上传、封面永久素材、草稿箱。
 * 仅应在主进程 / 服务端调用。
 */

const fs = require("node:fs");
const path = require("node:path");

/**
 * @typedef {{ token?: string, expiresAt?: number }} TokenCache
 */

/**
 * 请求微信 JSON API，失败时带上 errcode。
 * @param {string} url
 * @param {RequestInit} [init]
 */
async function wechatJson(url, init) {
  const res = await fetch(url, init);
  const data = await res.json();
  if (data.errcode && data.errcode !== 0) throw Error(wechatError(data));
  return data;
}

/**
 * 微信接口报错时给用户看的原因：多数照搬微信的说明，个别几种说清是哪一步、接下来做什么。
 * @param {{ errcode?: number, errmsg?: string }} data
 */
function wechatError(data) {
  // 微信只允许白名单里的 IP 用 AppSecret 取令牌；家庭和手机网络的公网 IP 会变。
  // 微信的原话带请求编号（rid），只进主进程的控制台
  if (data.errcode === 40164) {
    console.error(`微信接口错误 40164：${data.errmsg || ""}`);
    const ip = /invalid ip\s*([0-9a-f:.]+)/i.exec(data.errmsg || "")?.[1];
    return ip
      ? `这台电脑的公网 IP（${ip}）不在公众号的 IP 白名单里。到微信公众平台，在 AppSecret 所在的那一页把它加进 IP 白名单，再推送一次。换了网络，公网 IP 会变。`
      : "这台电脑的公网 IP 不在公众号的 IP 白名单里。到微信公众平台，在 AppSecret 所在的那一页查看并补上 IP 白名单，再推送一次。换了网络，公网 IP 会变。";
  }
  return `微信接口错误 ${data.errcode}：${data.errmsg || "未知错误"}`;
}

/**
 * 获取并缓存 access_token。
 * @param {string} appId
 * @param {string} appSecret
 * @param {TokenCache} cache
 */
async function getAccessToken(appId, appSecret, cache) {
  if (cache.token && (cache.expiresAt || 0) > Date.now() + 60_000)
    return cache.token;
  const q = new URLSearchParams({
    grant_type: "client_credential",
    appid: appId,
    secret: appSecret,
  });
  const data = await wechatJson(
    `https://api.weixin.qq.com/cgi-bin/token?${q}`,
  );
  if (!data.access_token) throw Error("未返回 access_token，请检查 AppID/AppSecret");
  cache.token = data.access_token;
  cache.expiresAt = Date.now() + ((data.expires_in || 7200) - 120) * 1000;
  return cache.token;
}

/**
 * 组装图片素材表单：media 字段带文件名和 MIME。
 * @param {Buffer} buffer
 * @param {string} filename
 * @param {string} fallback 文件名缺省时用
 */
function imageForm(buffer, filename, fallback) {
  const form = new FormData();
  form.append(
    "media",
    new Blob([new Uint8Array(buffer)], { type: mimeOf(filename) }),
    path.basename(filename) || fallback,
  );
  return form;
}

/**
 * 上传图文正文图片（不占素材库额度），返回 mmbiz CDN URL。
 * @param {string} token
 * @param {Buffer} buffer
 * @param {string} filename
 */
async function uploadContentImage(token, buffer, filename) {
  return wechatJson(
    `https://api.weixin.qq.com/cgi-bin/media/uploadimg?access_token=${encodeURIComponent(token)}`,
    { method: "POST", body: imageForm(buffer, filename, "image.png") },
  ).then((d) => {
    if (!d.url) throw Error("正文图片上传未返回 url");
    return d.url;
  });
}

/**
 * 上传正文动图。正文图片接口只收 JPG、PNG，动图要走永久素材接口（10 MB 以内的 GIF）；
 * 返回的 URL 放进正文能保持动图，占用公众号素材库的图片额度。
 * @param {string} token
 * @param {Buffer} buffer
 * @param {string} filename
 */
async function uploadContentGif(token, buffer, filename) {
  const data = await wechatJson(
    `https://api.weixin.qq.com/cgi-bin/material/add_material?access_token=${encodeURIComponent(token)}&type=image`,
    { method: "POST", body: imageForm(buffer, filename, "block.gif") },
  );
  if (!data.url) throw Error("动图上传未返回 url");
  return data.url;
}

/**
 * 上传永久图片素材（用作封面 thumb_media_id）。
 * @param {string} token
 * @param {Buffer} buffer
 * @param {string} filename
 */
async function uploadPermanentImage(token, buffer, filename) {
  const data = await wechatJson(
    `https://api.weixin.qq.com/cgi-bin/material/add_material?access_token=${encodeURIComponent(token)}&type=image`,
    { method: "POST", body: imageForm(buffer, filename, "cover.jpg") },
  );
  if (!data.media_id) throw Error("封面上传未返回 media_id");
  return data.media_id;
}

/**
 * 新增图文草稿。
 * @param {string} token
 * @param {{ title: string, author?: string, digest?: string, content: string, thumb_media_id: string }} article
 */
async function addDraft(token, article) {
  const data = await wechatJson(
    `https://api.weixin.qq.com/cgi-bin/draft/add?access_token=${encodeURIComponent(token)}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json; charset=utf-8" },
      body: JSON.stringify({
        articles: [
          {
            article_type: "news",
            title: String(article.title || "").slice(0, 32),
            author: String(article.author || "").slice(0, 16),
            digest: String(article.digest || "").slice(0, 120),
            content: article.content,
            thumb_media_id: article.thumb_media_id,
            need_open_comment: 0,
            only_fans_can_comment: 0,
          },
        ],
      }),
    },
  );
  if (!data.media_id) throw Error("创建草稿未返回 media_id");
  return data.media_id;
}

/**
 * 按扩展名猜测 MIME。
 * @param {string} filename
 */
function mimeOf(filename) {
  const ext = path.extname(filename || "").toLowerCase();
  if (ext === ".png") return "image/png";
  if (ext === ".gif") return "image/gif";
  if (ext === ".webp") return "image/webp";
  return "image/jpeg";
}

/**
 * 从磁盘读取图片；超过上限或格式不可用时自动压缩（uploadimg 默认约 1MB）。
 * @param {string} filePath
 * @param {number} [maxBytes]
 * @returns {Buffer}
 */
function readImageFile(filePath, maxBytes = 1024 * 1024) {
  return readImageForUpload(filePath, maxBytes).buf;
}

/**
 * 读取并确保在上传限制内，返回缓冲与用于 MIME 的文件名（必要时为 .jpg）。
 * @param {string} filePath
 * @param {number} [maxBytes]
 * @returns {{ buf: Buffer, name: string }}
 */
function readImageForUpload(filePath, maxBytes = 1024 * 1024) {
  const { ensureImageMaxBytes } = require("./wechat-image.cjs");
  const raw = fs.readFileSync(filePath);
  return ensureImageMaxBytes(raw, maxBytes, path.basename(filePath));
}

module.exports = {
  getAccessToken,
  uploadContentImage,
  uploadContentGif,
  uploadPermanentImage,
  addDraft,
  readImageFile,
  readImageForUpload,
  mimeOf,
};
