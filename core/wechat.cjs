const fs = require("node:fs");
const path = require("node:path");
const wechatMp = require("../wechat-mp.cjs");
const wechatImage = require("../wechat-image.cjs");
const { GIF_MAX_BYTES } = require("../vault.cjs");
const {
  WECHAT_ARTICLES_MAX,
  WECHAT_CONTENT_MAX_CHARS,
  wechatPartTitle,
} = require("../wechat-limit.cjs");

/**
 * 对外暴露的各账号公众号配置快照。
 * @returns {Record<string, { appId: string, appSecret: string, author: string, coverPath: string }>}
 */
function publicWechatAccounts(core) {
  const out = {};
  const map = core.store.wechatAccounts || {};
  for (const [id, w] of Object.entries(map)) {
    if (!w || typeof w !== "object") continue;
    out[id] = {
      appId: w.appId || "",
      appSecret: w.appSecret || "",
      author: w.author || "",
      coverPath: w.coverPath || "",
    };
  }
  return out;
}

/** 校验公众号凭证能否换取 access_token */
async function testWechatToken(core, payload = {}) {
  const cfg = wechatConfig(core, payload?.account);
  delete core.wechatTokenCache[cfg.appId];
  const token = await wechatMp.getAccessToken(
    cfg.appId,
    cfg.appSecret,
    wechatTokenBucket(core, cfg.appId),
  );
  return { ok: true, preview: token.slice(0, 8) + "…" };
}

/**
 * 把排版 HTML 推送到公众号草稿箱：上传正文图与封面，再逐篇 draft/add。
 * 长文由页面侧分成多篇（htmls），每篇各成一条独立的草稿，从第一篇起按顺序建。
 * @param {{ account?: string, title: string, author?: string, digest?: string, htmls: string[], coverPath?: string }} payload
 */
async function pushWechatDraft(core, payload) {
  const cfg = wechatConfig(core, payload?.account);
  let htmls = Array.isArray(payload?.htmls)
    ? payload.htmls.map((h) => String(h || ""))
    : [];
  if (!htmls.length || htmls.some((h) => !h.trim())) throw Error("正文为空");
  if (htmls.length > WECHAT_ARTICLES_MAX)
    throw Error(
      `正文太长，最多分成 ${WECHAT_ARTICLES_MAX} 篇，请拆开后分两次推送`,
    );

  // 各篇的图片合并去重，每张只上传一次
  const srcs = [
    ...new Set(
      htmls.flatMap((html) =>
        // 引号要成对：老版本存下的图片地址里带撇号（标题里有 '），不能在撇号处截断
        [...html.matchAll(/<img\b[^>]*\bsrc=(?:"([^"]+)"|'([^']+)')/gi)].map(
          (m) => m[1] ?? m[2],
        ),
      ),
    ),
  ];
  // 先把所有图片读完：有超限的动图就整次失败，不发任何请求
  const images = srcs.map((src) => ({
    src,
    loaded: loadWechatImageBuffer(core, src),
  }));
  const token = await wechatMp.getAccessToken(
    cfg.appId,
    cfg.appSecret,
    wechatTokenBucket(core, cfg.appId),
  );
  const uploadedFiles = [];
  let blockImageCount = 0;
  let gifCount = 0;
  let gifFailed = 0;
  for (const { src, loaded } of images) {
    if (!loaded) {
      // 去掉无法解析的 src，避免残留超长 data URL
      htmls = htmls.map((html) => html.split(src).join(""));
      continue;
    }
    let url;
    if (!loaded.gif) {
      url = await wechatMp.uploadContentImage(token, loaded.buf, loaded.name);
    } else {
      // 动图走永久素材接口（正文图片接口只收 JPG、PNG）
      try {
        url = await wechatMp.uploadContentGif(token, loaded.buf, loaded.name);
        gifCount++;
      } catch (e) {
        // 上传失败就退回静态图：文章照常推送，结果里说明有几张没保住动图
        console.error(
          `动图上传失败，已改为静态图：${loaded.name}：${e?.message || e}`,
        );
        const flat = wechatImage.ensureImageMaxBytes(
          loaded.buf,
          wechatImage.CONTENT_MAX_BYTES,
          loaded.name,
        );
        url = await wechatMp.uploadContentImage(token, flat.buf, flat.name);
        gifFailed++;
      }
    }
    htmls = htmls.map((html) => html.split(src).join(url));
    if (loaded.filePath) uploadedFiles.push(loaded.filePath);
    else blockImageCount++;
  }
  // 去掉上传失败留下的空 img
  htmls = htmls.map((html) =>
    html.replace(/<img\b[^>]*\bsrc=["']\s*["'][^>]*>/gi, ""),
  );
  // 页面侧是按估算分篇的，上传后按真实长度逐篇复查
  htmls.forEach((html, i) => {
    if (html.length >= WECHAT_CONTENT_MAX_CHARS)
      throw Error(
        `${htmls.length > 1 ? `第 ${i + 1} 篇` : ""}正文 HTML 超过 2 万字符（当前 ${html.length}），请精简后再推送`,
      );
  });

  let coverPath =
    payload.coverPath || cfg.coverPath || uploadedFiles[0] || "";
  if (!coverPath || !fs.existsSync(coverPath))
    throw Error(
      "缺少封面图：请在账号设置中指定默认封面，或在正文加入至少一张本地图片",
    );
  const cover = wechatMp.readImageForUpload(
    coverPath,
    wechatImage.COVER_MAX_BYTES,
  );
  const thumb = await wechatMp.uploadPermanentImage(
    token,
    cover.buf,
    cover.name,
  );

  const base = String(payload.title || "未命名文章");
  const part = htmls.length > 1;
  const author = String(payload.author || cfg.author || "").slice(0, 16);
  const digestOf = (html, given) =>
    String(
      given ||
        html
          .replace(/<[^>]+>/g, "")
          .replace(/\s+/g, " ")
          .trim()
          .slice(0, 54),
    ).slice(0, 120);

  const mediaIds = [];
  for (const [i, html] of htmls.entries()) {
    try {
      mediaIds.push(
        await wechatMp.addDraft(token, {
          title: part ? wechatPartTitle(base, i + 1) : base.slice(0, 32),
          author,
          // 第一篇沿用用户写的摘要，其余各篇取自己的正文
          digest: digestOf(html, i ? "" : payload.digest),
          content: html,
          thumb_media_id: thumb,
        }),
      );
    } catch (e) {
      // 前面的草稿已经建了：说清是哪条、为什么，免得再推一次时重复
      if (!i) throw e;
      throw Error(
        `第 ${i + 1} 条草稿没建成（${e?.message || e}）；第 1${i > 1 ? `–${i}` : ""} 条已在草稿箱里，再推之前请先删掉${i > 1 ? "它们" : "它"}`,
      );
    }
  }
  return {
    media_ids: mediaIds,
    title: part ? base : base.slice(0, 32),
    partCount: htmls.length,
    imageCount: uploadedFiles.length + blockImageCount,
    gifCount,
    gifFailed,
  };
}

/**
 * 把 img src 读成上传缓冲：支持 data URL 与本地路径。
 * 普通图片超过 uploadimg 上限或非公众号格式时自动压成 JPEG。
 * 动图（GIF）原样返回并标记 gif，由调用方走永久素材接口；超过动图上限直接报错，不压成静态图。
 * @param {string} src
 * @returns {{ buf: Buffer, name: string, filePath?: string, gif?: true }|null}
 */
function loadWechatImageBuffer(core, src) {
  if (!src) return null;
  if (src.startsWith("data:image/")) {
    const comma = src.indexOf(",");
    if (comma < 0) return null;
    const meta = src.slice(0, comma);
    const buf = Buffer.from(src.slice(comma + 1), "base64");
    if (!buf.length) return null;
    const ext = /image\/(png|jpe?g|gif|webp|bmp)/i.exec(meta)?.[1] || "png";
    const rawName = `block.${ext === "jpeg" ? "jpg" : ext}`;
    if (ext.toLowerCase() === "gif") {
      assertGifSize(buf.length);
      return { buf, name: rawName, gif: true };
    }
    const ensured = wechatImage.ensureImageMaxBytes(
      buf,
      wechatImage.CONTENT_MAX_BYTES,
      rawName,
    );
    return { buf: ensured.buf, name: ensured.name };
  }
  const filePath = resolveWechatImageSrc(core, src);
  if (!filePath) return null;
  if (/\.gif$/i.test(filePath)) {
    // 先看大小再读，超限的不往内存里装
    assertGifSize(fs.statSync(filePath).size);
    return {
      buf: fs.readFileSync(filePath),
      name: path.basename(filePath),
      filePath,
      gif: true,
    };
  }
  const ensured = wechatMp.readImageForUpload(
    filePath,
    wechatImage.CONTENT_MAX_BYTES,
  );
  return {
    buf: ensured.buf,
    name: ensured.name,
    filePath,
  };
}

/**
 * 动图超过上限：插入时已经拦过，这里是给旧草稿、或文件在仓库外被换过兜底。
 * @param {number} bytes
 */
function assertGifSize(bytes) {
  if (bytes > GIF_MAX_BYTES)
    throw Error("正文里的动图超过 10 MB，请压缩后重新插入");
}

/**
 * 按 appId 取 token 缓存桶。
 * @param {string} appId
 */
function wechatTokenBucket(core, appId) {
  const key = String(appId || "");
  if (!core.wechatTokenCache[key]) core.wechatTokenCache[key] = {};
  return core.wechatTokenCache[key];
}

/**
 * 读取并校验指定账号的公众号配置；账号未单独保存过时回退旧版全局 wechat。
 * @param {string} [accountId]
 */
function wechatConfig(core, accountId) {
  let id = String(accountId || "").trim();
  if (id && core.vault) {
    try {
      id = core.vault.resolveAccountId(id);
    } catch {
      /* 保留原 id，便于未绑定 vault 时的测试 */
    }
  }
  const map = core.store.wechatAccounts || {};
  const hasEntry = id && Object.prototype.hasOwnProperty.call(map, id);
  const w = hasEntry ? map[id] || {} : core.store.wechat || {};
  const appId = String(w.appId || "").trim();
  const appSecret = String(w.appSecret || "").trim();
  if (!appId || !appSecret)
    throw Error("请先在该账号设置中填写公众号 AppID 与 AppSecret");
  return {
    appId,
    appSecret,
    author: String(w.author || "").trim(),
    coverPath: String(w.coverPath || "").trim(),
  };
}

/**
 * 把正文里的图片 src 解析为本地绝对路径。
 * @param {string} src
 * @returns {string|null}
 */
function resolveWechatImageSrc(core, src) {
  if (!src) return null;
  try {
    if (src.startsWith("inkasset://vault/"))
      return core.vaultAsset(
        decodeURIComponent(src.slice("inkasset://vault/".length)),
      );
    if (src.startsWith("inkasset://local/"))
      return core.allowedAsset(
        path.join(
          core.data,
          "assets",
          decodeURIComponent(src.slice("inkasset://local/".length)),
        ),
      );
    if (src.startsWith("/api/asset/vault/"))
      return core.vaultAsset(
        decodeURIComponent(src.slice("/api/asset/vault/".length)),
      );
    if (src.startsWith("/api/asset/local/"))
      return core.allowedAsset(
        path.join(
          core.data,
          "assets",
          decodeURIComponent(src.slice("/api/asset/local/".length)),
        ),
      );
    if (path.isAbsolute(src) && fs.existsSync(src)) return src;
  } catch {
    return null;
  }
  return null;
}

module.exports = {
  publicWechatAccounts,
  testWechatToken,
  pushWechatDraft,
  loadWechatImageBuffer,
  wechatTokenBucket,
  wechatConfig,
  resolveWechatImageSrc,
};
