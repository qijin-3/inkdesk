const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const YAML = require("yaml");
const hash = (s) => crypto.createHash("sha256").update(s).digest("hex");
const clean = (s) =>
  String(s || "未命名文章")
    .replace(/[#^\[\]|*\\<>:?/\x00-\x1f]/g, "-")
    .replace(/^\.+|\.+$/g, "")
    .trim()
    .slice(0, 110) || "未命名文章";
/**
 * 仓库内文件放进正文时用的地址编码。encodeURIComponent 不转义 !'()*：
 * 撇号会截断主进程找 <img src> 的正则（推送时整张图被丢掉），
 * 括号会截断 Markdown 链接和写回文件的 ![[...]]，所以把这几个也转义掉。
 */
const encodeRef = (rel) =>
  encodeURIComponent(rel).replace(
    /[!'()*]/g,
    (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase(),
  );
const now = () => new Date().toISOString();
function split(text) {
  const m =
    text.match(/^\uFEFF?---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/) ||
    text.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
  const yaml = YAML.parseDocument(m ? m[1] : "{}");
  if (!m && YAML.isMap(yaml.contents)) yaml.contents.flow = false;
  if (yaml.errors.length)
    throw Error("YAML 格式有误：" + yaml.errors[0].message);
  if (!YAML.isMap(yaml.contents)) throw Error("文章 YAML 必须为键值结构");
  return { yaml, body: m ? text.slice(m[0].length) : text };
}
function atomic(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + "." + crypto.randomUUID() + ".tmp";
  fs.writeFileSync(tmp, text);
  fs.renameSync(tmp, file);
}
function files(root) {
  if (!fs.existsSync(root)) return [];
  return fs
    .readdirSync(root, { withFileTypes: true })
    .flatMap((e) =>
      e.isSymbolicLink()
        ? []
        : e.isDirectory()
          ? e.name.startsWith(".")
            ? []
            : files(path.join(root, e.name))
          : [path.join(root, e.name)],
    );
}
const ACCOUNT_SUBDIRS = ["00_Profile", "01_Topics", "02_Drafts", "03_Archive"];
const RESERVED_ROOTS = new Set(["00_wiki", "Attachment", "_system"]);
/** 旧版逻辑 ID（AI/Dev）可匹配已存在的同名或 *_AI / *_Dev 文件夹 */
const LEGACY_IDS = new Set(["AI", "Dev"]);

/**
 * 将用户输入规范为 vault 下一级账号文件夹名。
 * @param {string} name
 */
function accountFolderName(name) {
  const s = String(name || "")
    .trim()
    .replace(/[\\/:*?"<>|\x00-\x1f]/g, "")
    .replace(/\s+/g, "_");
  if (!s || s.startsWith(".") || RESERVED_ROOTS.has(s))
    throw Error("账号名称无效");
  return s.slice(0, 80);
}

/**
 * 账号展示名：下划线转空格。
 * @param {string} folder
 */
function accountLabel(folder) {
  return String(folder || "").replace(/_/g, " ");
}

/** 账号模式：小红书（现有）或 X */
const ACCOUNT_MODES = new Set(["xhs", "x"]);

/**
 * 规范化发布日为 YYYY-MM-DD；空值或不合法返回 null。
 * @param {unknown} raw
 * @returns {string|null}
 */
function normalizePublishAt(raw) {
  if (raw == null) return null;
  const s = String(raw).trim();
  if (!s) return null;
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return null;
  const y = Number(m[1]),
    mo = Number(m[2]),
    d = Number(m[3]);
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (
    dt.getUTCFullYear() !== y ||
    dt.getUTCMonth() !== mo - 1 ||
    dt.getUTCDate() !== d
  )
    return null;
  return `${m[1]}-${m[2]}-${m[3]}`;
}

/**
 * 规范化账号模式；缺省或非法值回退为小红书。
 * @param {unknown} mode
 * @returns {"xhs"|"x"}
 */
function normalizeAccountMode(mode) {
  const m = String(mode || "").trim().toLowerCase();
  return ACCOUNT_MODES.has(m) ? m : "xhs";
}

/**
 * 将注册表条目归一为标准账号对象。
 * @param {{ folder: string, label?: string, avatar?: string, mode?: string }} a
 */
function normalizeAccountEntry(a) {
  const folder = a.folder;
  return {
    id: folder,
    folder,
    label: a.label || accountLabel(folder),
    avatar: a.avatar || "",
    mode: normalizeAccountMode(a.mode),
  };
}

/** 动图上限：与公众号永久素材接口一致，插入时就拦住，推送时不会超限 */
const GIF_MAX_BYTES = 10 * 1024 * 1024;
const IMAGE_EXTS = /^\.(png|jpe?g|gif|webp)$/i;
const IMAGE_MAX_BYTES = 20 * 1024 * 1024;
/**
 * 按路径插入图片（拖进来的文件）时先看格式和大小，再读文件：
 * 很大的文件不用整个装进内存才发现不支持。
 * @param {string} filePath
 * @returns {string} 小写的扩展名
 */
function peekImageFile(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  if (!IMAGE_EXTS.test(ext) || fs.statSync(filePath).size > IMAGE_MAX_BYTES)
    throw Error("图片格式或大小不支持");
  return ext;
}

const compact = (account) =>
  `# ${accountLabel(account)} · 写作约定\n\n## 我是谁\n持续记录自己的判断与实践，写给关心同类问题的读者。\n\n## 怎么表达\n- 像与朋友聊天，具体、坦诚；保留自己的判断和不确定性。\n- 从真实问题或经历出发，有用时给出例子；不强制套结构、金句或行动清单。\n- 不编造经历、效果、引用和数据；避免焦虑营销与夸张承诺。\n\n## 怎么协作\n- 我写、我决定；AI 只处理本次按钮或对话的要求，改稿先预览。\n- 核查区分事实、观点和推测；没有来源的关键事实标为待核实。\n- 定稿前由我确认，保存版本后移入本账号 Archive；平台数据来自文章 YAML。\n`;
class Vault {
  constructor(root, legacyAssets) {
    this.root = path.resolve(root);
    fs.mkdirSync(this.root, { recursive: true });
    this.legacyAssets = legacyAssets;
    this.cache = new Map();
    this.index = {};
    this.warnings = [];
    this.accounts = [];
    fs.mkdirSync(this.p("00_wiki/_data/raw/inbox"), { recursive: true });
    this.meta = "_system/inkdesk";
    fs.mkdirSync(this.p(this.meta), { recursive: true });
    const index = this.p(this.meta + "/index.json");
    if (fs.existsSync(index))
      this.index = JSON.parse(fs.readFileSync(index, "utf8"));
    this.assetList = files(this.p("Attachment")).filter((p) =>
      /\.(png|jpe?g|gif|webp)$/i.test(p),
    );
    this.refreshAccounts();
  }
  p(rel) {
    const p = path.resolve(this.root, rel);
    if (p !== this.root && !p.startsWith(this.root + path.sep))
      throw Error("路径超出工作副本");
    let q = p;
    while (!fs.existsSync(q)) q = path.dirname(q);
    const real = fs.realpathSync(q),
      root = fs.existsSync(this.root) ? fs.realpathSync(this.root) : this.root;
    if (real !== root && !real.startsWith(root + path.sep))
      throw Error("拒绝写入指向其他目录的软链接");
    return p;
  }

  /**
   * 从 accounts.json 刷新账号列表；仅首次无配置时从磁盘发现一次。
   * 已移除的账号不会因文件夹仍在磁盘而自动加回。
   */
  refreshAccounts() {
    const rel = this.meta + "/accounts.json";
    const stored = this.json(rel, null);
    if (stored && Array.isArray(stored.accounts)) {
      this.accounts = stored.accounts
        .filter((a) => a?.folder)
        .map((a) => normalizeAccountEntry(a))
        .sort((a, b) => a.label.localeCompare(b.label, "zh"));
      return this.accounts;
    }
    const byId = new Map();
    if (fs.existsSync(this.root)) {
      for (const e of fs.readdirSync(this.root, { withFileTypes: true })) {
        if (
          !e.isDirectory() ||
          e.name.startsWith(".") ||
          RESERVED_ROOTS.has(e.name)
        )
          continue;
        if (this.looksLikeAccount(e.name))
          byId.set(e.name, normalizeAccountEntry({ folder: e.name }));
      }
    }
    this.accounts = [...byId.values()].sort((a, b) =>
      a.label.localeCompare(b.label, "zh"),
    );
    this.writeJSON(rel, { accounts: this.accounts });
    return this.accounts;
  }

  /**
   * 目录是否像账号仓库（含四个标准子目录之一）。
   * @param {string} folder
   */
  looksLikeAccount(folder) {
    return ACCOUNT_SUBDIRS.some((d) =>
      fs.existsSync(path.join(this.root, folder, d)),
    );
  }

  /**
   * 确保账号下四个标准文件夹存在。
   * @param {string} folder
   */
  ensureAccountDirs(folder) {
    for (const d of ACCOUNT_SUBDIRS)
      fs.mkdirSync(this.p(`${folder}/${d}`), { recursive: true });
  }

  /**
   * 解析账号 ID：支持文件夹名，以及旧版 AI/Dev（匹配已存在的同名或 *_AI / *_Dev）。
   * @param {string} id
   */
  resolveAccountId(id) {
    const raw = String(id || "").trim();
    if (!raw) throw Error("未知账号");
    if (this.accounts.some((a) => a.id === raw)) return raw;
    if (LEGACY_IDS.has(raw)) {
      const suffix = "_" + raw;
      const hit = this.accounts.find(
        (a) => a.folder === raw || a.folder.endsWith(suffix),
      );
      if (hit) return hit.id;
    }
    throw Error("未知账号：" + raw);
  }

  /**
   * 当前账号 ID 列表。
   */
  listAccountIds() {
    return this.accounts.map((a) => a.id);
  }

  /**
   * 新建账号：创建文件夹与四个标准子目录。
   * @param {string} name
   * @param {{ mode?: string }} [opts]
   */
  createAccount(name, opts = {}) {
    const folder = accountFolderName(name);
    if (fs.existsSync(this.p(folder)) && this.accounts.some((a) => a.id === folder))
      throw Error("账号已存在");
    this.ensureAccountDirs(folder);
    const entry = normalizeAccountEntry({
      folder,
      mode: opts?.mode,
    });
    this.accounts = this.accounts.filter((a) => a.id !== folder).concat(entry);
    this.accounts.sort((a, b) => a.label.localeCompare(b.label, "zh"));
    this.writeJSON(this.meta + "/accounts.json", { accounts: this.accounts });
    return entry;
  }

  /**
   * 将 vault 内已有文件夹注册为账号（并补齐四个标准子目录）。
   * @param {string} folderOrAbs 相对 vault 的文件夹名，或绝对路径
   * @param {{ mode?: string }} [opts]
   */
  registerAccount(folderOrAbs, opts = {}) {
    let folder = String(folderOrAbs || "").trim();
    if (path.isAbsolute(folder)) {
      const abs = fs.realpathSync(folder);
      const root = fs.realpathSync(this.root);
      if (abs === root || !abs.startsWith(root + path.sep))
        throw Error("请选择当前内容仓库内的文件夹");
      folder = path.relative(root, abs);
    }
    folder = folder.replace(/\\/g, "/").split("/")[0];
    folder = accountFolderName(folder);
    this.ensureAccountDirs(folder);
    const prev = this.accounts.find((a) => a.id === folder);
    const entry = normalizeAccountEntry({
      folder,
      avatar: prev?.avatar || "",
      mode: opts?.mode ?? prev?.mode,
    });
    this.accounts = this.accounts.filter((a) => a.id !== folder).concat(entry);
    this.accounts.sort((a, b) => a.label.localeCompare(b.label, "zh"));
    this.writeJSON(this.meta + "/accounts.json", { accounts: this.accounts });
    return entry;
  }

  /**
   * 读取账号模式（缺省小红书）。
   * @param {string} id
   * @returns {"xhs"|"x"}
   */
  accountMode(id) {
    try {
      const folder = this.resolveAccountId(id);
      const acc = this.accounts.find((a) => a.id === folder);
      return normalizeAccountMode(acc?.mode);
    } catch {
      return "xhs";
    }
  }

  /**
   * 从注册表移除账号（不删除磁盘文件）。
   * @param {string} id
   */
  unregisterAccount(id) {
    const folder = this.resolveAccountId(id);
    this.accounts = this.accounts.filter((a) => a.id !== folder);
    this.writeJSON(this.meta + "/accounts.json", { accounts: this.accounts });
    return this.accounts;
  }

  /**
   * 统计账号目录占用与文件数。
   * @param {string} id
   */
  accountStats(id) {
    const folder = this.resolveAccountId(id);
    const base = this.p(folder);
    let bytes = 0,
      filesCount = 0;
    const walk = (dir) => {
      if (!fs.existsSync(dir)) return;
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        if (e.name.startsWith(".") || e.isSymbolicLink()) continue;
        const p = path.join(dir, e.name);
        if (e.isDirectory()) walk(p);
        else {
          filesCount++;
          try {
            bytes += fs.statSync(p).size;
          } catch {}
        }
      }
    };
    walk(base);
    const drafts = files(this.p(`${folder}/02_Drafts`)).filter((p) =>
      p.endsWith(".md"),
    ).length;
    const archives = files(this.p(`${folder}/03_Archive`)).filter((p) =>
      p.endsWith(".md"),
    ).length;
    const acc = this.accounts.find((a) => a.id === folder);
    return {
      id: folder,
      folder,
      label: acc?.label || accountLabel(folder),
      avatar: acc?.avatar || "",
      mode: normalizeAccountMode(acc?.mode),
      path: base,
      bytes,
      files: filesCount,
      drafts,
      archives,
    };
  }

  /**
   * 设置账号头像；图片存于 _system/inkdesk/avatars/。
   * @param {string} id
   * @param {{ bytes?: number[], type?: string, filePath?: string }} payload
   */
  setAccountAvatar(id, payload = {}) {
    const folder = this.resolveAccountId(id);
    let bytes;
    let ext = ".png";
    if (payload.filePath) {
      bytes = fs.readFileSync(payload.filePath);
      ext = path.extname(payload.filePath).toLowerCase() || ".png";
    } else if (payload.bytesBase64) {
      bytes = Buffer.from(String(payload.bytesBase64), "base64");
      const t = String(payload.type || "");
      if (t.includes("jpeg") || t.includes("jpg")) ext = ".jpg";
      else if (t.includes("webp")) ext = ".webp";
      else if (t.includes("gif")) ext = ".gif";
      else ext = ".png";
    } else if (payload.bytes) {
      bytes = Buffer.from(payload.bytes);
      const t = String(payload.type || "");
      if (t.includes("jpeg") || t.includes("jpg")) ext = ".jpg";
      else if (t.includes("webp")) ext = ".webp";
      else if (t.includes("gif")) ext = ".gif";
      else ext = ".png";
    } else throw Error("请选择图片");
    if (ext === ".jpeg") ext = ".jpg";
    if (![".png", ".jpg", ".gif", ".webp"].includes(ext))
      throw Error("仅支持 PNG / JPG / GIF / WebP");
    if (bytes.length > 2 * 1024 * 1024) throw Error("头像需小于 2MB");
    const dir = this.meta + "/avatars";
    fs.mkdirSync(this.p(dir), { recursive: true });
    const safe = Buffer.from(folder, "utf8")
      .toString("base64")
      .replace(/\+/g, "-")
      .replace(/\//g, "_")
      .replace(/=+$/g, "");
    for (const old of [".png", ".jpg", ".gif", ".webp"]) {
      const p = this.p(`${dir}/${safe}${old}`);
      if (fs.existsSync(p)) fs.unlinkSync(p);
    }
    const rel = `${dir}/${safe}${ext}`;
    fs.writeFileSync(this.p(rel), bytes);
    const acc = this.accounts.find((a) => a.id === folder);
    if (acc) acc.avatar = rel;
    else {
      this.accounts.push({
        id: folder,
        folder,
        label: accountLabel(folder),
        avatar: rel,
      });
    }
    this.writeJSON(this.meta + "/accounts.json", { accounts: this.accounts });
    return this.accountStats(folder);
  }

  /**
   * 列出内容仓库下可注册为账号的一级文件夹（未注册）。
   */
  listAccountFolderCandidates() {
    this.refreshAccounts();
    const registered = new Set(this.listAccountIds());
    if (!fs.existsSync(this.root)) return [];
    return fs
      .readdirSync(this.root, { withFileTypes: true })
      .filter(
        (e) =>
          e.isDirectory() &&
          !e.name.startsWith(".") &&
          !RESERVED_ROOTS.has(e.name) &&
          !registered.has(e.name),
      )
      .map((e) => ({
        name: e.name,
        label: accountLabel(e.name),
      }))
      .sort((a, b) => a.label.localeCompare(b.label, "zh"));
  }

  /**
   * 全部账号及其统计。
   */
  listAccountsWithStats() {
    this.refreshAccounts();
    return this.accounts.map((a) => this.accountStats(a.id));
  }

  /**
   * 从相对路径推断账号文件夹名。
   * @param {string} rel
   */
  accountFromPath(rel) {
    const top = String(rel || "").replace(/\\/g, "/").split("/")[0];
    if (!top || RESERVED_ROOTS.has(top)) return "";
    try {
      return this.resolveAccountId(top);
    } catch {
      return top;
    }
  }
  json(rel, fallback) {
    const p = this.p(rel);
    return fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, "utf8")) : fallback;
  }
  writeJSON(rel, value) {
    atomic(this.p(rel), JSON.stringify(value, null, 2) + "\n");
  }
  resolveImage(ref, note = "") {
    try {
      ref = decodeURIComponent(ref.split("|")[0]);
    } catch {}
    if (/^[a-z]+:/i.test(ref)) return null;
    for (const r of [ref, path.posix.join(path.posix.dirname(note), ref)]) {
      try {
        const p = this.p(r);
        if (fs.existsSync(p) && /\.(png|jpe?g|gif|webp)$/i.test(p))
          return path.relative(this.root, p);
      } catch {}
    }
    const preferred = this.assetList.filter(
      (p) => path.basename(p) === path.basename(ref),
    );
    const own = preferred.find(
      (p) => path.basename(path.dirname(p)) === path.basename(note, ".md"),
    );
    return own
      ? path.relative(this.root, own)
      : preferred.length === 1
        ? path.relative(this.root, preferred[0])
        : null;
  }
  display(body, note) {
    const url = (ref) => {
      const r = this.resolveImage(ref, note);
      return r ? "inkasset://vault/" + encodeRef(r) : null;
    };
    return body
      .replace(/!\[\[([^\]]+)\]\]/g, (all, r) => {
        const u = url(r);
        return u ? `![图片](${u})` : all;
      })
      .replace(/!\[([^\]]*)\]\(([^)]+)\)/g, (all, a, r) => {
        const u = url(r);
        return u ? `![${a}](${u})` : all;
      });
  }
  canonical(body, title) {
    return String(body || "")
      .replace(
        /!\[([^\]]*)\]\(inkasset:\/\/vault\/([^)]+)\)/g,
        (_, a, r) => `![[${decodeURIComponent(r)}]]`,
      )
      .replace(/!\[([^\]]*)\]\(inkasset:\/\/local\/([^)]+)\)/g, (_, a, r) => {
        if (!this.legacyAssets) throw Error("旧图片目录不可用");
        const p = path.resolve(this.legacyAssets, decodeURIComponent(r));
        if (path.dirname(p) !== path.resolve(this.legacyAssets))
          throw Error("图片路径错误");
        const src = this.image(title, fs.readFileSync(p), path.extname(p));
        return `![[${decodeURIComponent(src.split("/").pop())}]]`;
      });
  }
  load() {
    this.warnings = [];
    this.refreshAccounts();
    const documents = [],
      metrics = [],
      archives = [];
    const byPath = Object.fromEntries(
      Object.entries(this.index).map(([id, v]) => [v.path, id]),
    );
    for (const account of this.listAccountIds())
      for (const folder of ["02_Drafts", "03_Archive"])
        for (const file of files(this.p(`${account}/${folder}`)).filter(
          (p) => p.endsWith(".md"),
        )) {
          const rel = path.relative(this.root, file);
          try {
            const raw = fs.readFileSync(file, "utf8"),
              { yaml, body } = split(raw),
              fields = yaml.toJS();
            if (folder === "03_Archive") {
              const row = {
                ...fields,
                标题: path.basename(file, ".md"),
                账号: account,
                日期: fields["发布时间"] || null,
                path: rel,
              };
              row["阅读"] = number(fields["观看量"] ?? fields["阅读"]);
              for (const k of [
                "收藏",
                "评论",
                "涨粉",
                "曝光",
                "点赞",
                "分享",
                "互动",
                "回复",
                "转发",
              ])
                row[k] = number(fields[k]);
              metrics.push(row);
              archives.push({
                title: row["标题"],
                path: rel,
                account,
                body: this.display(body, rel),
                fields,
                group:
                  typeof fields["分组"] === "string" && fields["分组"].trim()
                    ? fields["分组"].trim()
                    : null,
              });
              continue;
            }
            // Historic AI draft siblings become versions of their parent article.
            if (
              /\.ai-v\d+\.md$/.test(file) &&
              fs.existsSync(file.replace(/\.ai-v\d+\.md$/, ".md"))
            )
              continue;
            const id = byPath[rel] || crypto.randomUUID();
            this.index[id] = { ...this.index[id], path: rel, status: "draft" };
            const meta = this.json(`${this.meta}/articles/${id}.json`, {});
            const snapshots = files(this.p(`${this.meta}/versions/${id}`))
              .filter((p) => p.endsWith(".md"))
              .sort()
              .map((p) => {
                const v = split(fs.readFileSync(p, "utf8"));
                return {
                  id: path.basename(p, ".md"),
                  at: v.yaml.get("版本时间"),
                  name: v.yaml.get("版本名称") || "保存版本",
                  body: this.display(v.body, rel),
                };
              });
            for (const p of files(path.dirname(file)).filter(
              (p) =>
                p.startsWith(file.slice(0, -3) + ".ai-v") && p.endsWith(".md"),
            ))
              snapshots.push({
                id: hash(p),
                at: fs.statSync(p).mtime.toISOString(),
                name: "历史 AI 版本",
                body: this.display(split(fs.readFileSync(p, "utf8")).body, rel),
              });
            const conversations = files(
              this.p(`${this.meta}/conversations/${id}`),
            )
              .filter((p) => p.endsWith(".json"))
              .map((p) => JSON.parse(fs.readFileSync(p, "utf8")));
            const doc = {
              ...meta,
              id,
              path: rel,
              title: path.basename(file, ".md"),
              account,
              body: this.display(body, rel),
              updated: fs.statSync(file).mtime.toISOString(),
              status: "draft",
              snapshots,
              conversations,
            };
            const groupField = fields["分组"];
            doc.group =
              typeof groupField === "string" && groupField.trim()
                ? groupField.trim()
                : meta.group || null;
            doc.publishAt =
              normalizePublishAt(fields["发布时间"]) ||
              normalizePublishAt(meta.publishAt) ||
              null;
            if (!meta.titles && Array.isArray(fields["标题候选"]))
              doc.titles = fields["标题候选"]
                .map((x) => ({
                  text:
                    typeof x === "string"
                      ? x
                      : String(x?.title || x?.标题 || ""),
                  at: doc.updated,
                }))
                .filter((x) => x.text);
            for (const k of [
              "titles",
              "prompts",
              "topics",
              "checks",
              "decisions",
              "materials",
            ])
              doc[k] ??= [];
            if (!conversations.length)
              conversations.push({
                id: crypto.randomUUID(),
                title: "新对话",
                messages: meta.chat || [],
              });
            doc.activeConversationId = conversations.some(
              (c) => c.id === meta.activeConversationId,
            )
              ? meta.activeConversationId
              : conversations[0].id;
            delete doc.chat;
            this.cache.set(id, { raw, doc: JSON.stringify(doc) });
            documents.push(doc);
          } catch (e) {
            this.warnings.push(rel + "：" + e.message);
          }
        }
    this.writeJSON(this.meta + "/index.json", this.index);
    return {
      documents: documents.sort((a, b) => b.updated.localeCompare(a.updated)),
      metrics,
      archives,
      materials: this.materials(),
      warnings: this.warnings,
      vaultPath: this.root,
      source: this.root,
      accounts: this.listAccountsWithStats(),
    };
  }
  saveDoc(doc) {
    const account = this.resolveAccountId(doc.account);
    doc.account = account;
    if (!/^[a-zA-Z0-9-]+$/.test(doc.id)) throw Error("文章标识无效");
    if (this.index[doc.id]?.status === "archive") return;
    const cached = this.cache.get(doc.id);
    if (cached?.doc === JSON.stringify(doc)) return;
    const old = this.index[doc.id]?.path;
    let raw = "";
    if (old) {
      if (!fs.existsSync(this.p(old))) throw Error("草稿已在外部移动，请刷新");
      raw = fs.readFileSync(this.p(old), "utf8");
      if (cached && raw !== cached.raw)
        throw Error("文章已在外部修改，请先刷新；未覆盖磁盘内容");
    }
    const { yaml } = split(raw);
    if (!old)
      for (const k of [
        "发布时间",
        "体裁",
        "曝光",
        "观看量",
        "封面点击率",
        "点赞",
        "评论",
        "收藏",
        "涨粉",
        "分享",
        "人均观看时长",
        "所用结构",
        "标题候选",
        "结构快照",
        "分组",
      ])
        yaml.set(k, null);
    if (
      doc.titles?.length &&
      (!cached ||
        JSON.stringify(doc.titles) !==
          JSON.stringify(JSON.parse(cached.doc).titles))
    )
      yaml.set(
        "标题候选",
        doc.titles.map((x) => x.text.split("\n")[0]),
      );
    const nextGroup =
      typeof doc.group === "string" && doc.group.trim()
        ? doc.group.trim()
        : null;
    const prevGroup = (() => {
      try {
        const g = JSON.parse(cached?.doc || "{}").group;
        return typeof g === "string" && g.trim() ? g.trim() : null;
      } catch {
        return null;
      }
    })();
    if (nextGroup !== prevGroup) yaml.set("分组", nextGroup);
    const nextPublishAt = normalizePublishAt(doc.publishAt);
    doc.publishAt = nextPublishAt;
    const prevPublishAt = (() => {
      try {
        return normalizePublishAt(JSON.parse(cached?.doc || "{}").publishAt);
      } catch {
        return null;
      }
    })();
    if (nextPublishAt !== prevPublishAt) yaml.set("发布时间", nextPublishAt);
    const dir = old ? path.posix.dirname(old) : `${account}/02_Drafts`;
    let dest = dir + "/" + clean(doc.title) + ".md";
    if (dest !== old && fs.existsSync(this.p(dest)))
      dest = dir + "/" + clean(doc.title) + " " + doc.id.slice(0, 8) + ".md";
    let body = this.canonical(doc.body, path.basename(dest, ".md"));
    const aliases = { ...(this.index[doc.id]?.attachmentAliases || {}) };
    if (old && path.basename(old, ".md") !== path.basename(dest, ".md")) {
      const oldFolder = "Attachment/" + path.basename(old, ".md"),
        newFolder = "Attachment/" + path.basename(dest, ".md");
      for (const m of body.matchAll(/!\[\[([^\]]+)\]\]/g)) {
        const ref = m[1];
        if (!ref.startsWith(oldFolder + "/")) continue;
        const from = this.p(ref);
        if (!fs.existsSync(from)) continue;
        let target = newFolder + "/" + path.basename(ref),
          n = 0;
        while (
          fs.existsSync(this.p(target)) &&
          hash(fs.readFileSync(this.p(target))) !== hash(fs.readFileSync(from))
        )
          target =
            newFolder +
            "/" +
            path.basename(ref, path.extname(ref)) +
            " " +
            ++n +
            path.extname(ref);
        fs.mkdirSync(path.dirname(this.p(target)), { recursive: true });
        if (!fs.existsSync(this.p(target)))
          fs.copyFileSync(from, this.p(target));
        aliases[ref] = target;
        this.assetList.push(this.p(target));
      }
    }
    body = body.replace(/!\[\[([^\]]+)\]\]/g, (all, ref) => {
      let p = ref;
      const seen = new Set();
      while (aliases[p] && !seen.has(p)) {
        seen.add(p);
        p = aliases[p];
      }
      return "![[" + p + "]]";
    });
    const next = "---\n" + yaml.toString() + "---\n" + body;
    // Preserve prior text for every changed article, including before a rename.
    if (raw && raw !== next)
      this.version(doc.id, split(raw).body, "自动保存前", raw);
    if (raw !== next || dest !== old) {
      atomic(this.p(dest), next);
      if (old && old !== dest) fs.unlinkSync(this.p(old));
    }
    this.index[doc.id] = {
      path: dest,
      status: "draft",
      attachmentAliases: aliases,
    };
    const { body: _body, snapshots, conversations, path: _path, ...meta } = doc;
    delete meta.chat;
    this.writeJSON(`${this.meta}/articles/${doc.id}.json`, meta);
    for (const c of conversations || []) {
      if (!/^[a-zA-Z0-9-]+$/.test(c.id)) throw Error("对话标识无效");
      this.writeJSON(`${this.meta}/conversations/${doc.id}/${c.id}.json`, {
        ...c,
        articleId: doc.id,
      });
    }
    for (const v of snapshots || []) {
      const id = v.id || hash(JSON.stringify(v)).slice(0, 24);
      if (!/^[a-zA-Z0-9-]+$/.test(id)) throw Error("版本标识无效");
      const p = this.p(`${this.meta}/versions/${doc.id}/${id}.md`);
      if (!fs.existsSync(p))
        atomic(
          p,
          "---\n" +
            YAML.stringify({
              版本时间: v.at,
              版本名称: v.name || "修改前快照",
            }) +
            "---\n" +
            this.canonical(v.body, doc.title),
        );
    }
    this.cache.set(doc.id, { raw: next, doc: JSON.stringify(doc) });
    this.writeJSON(this.meta + "/index.json", this.index);
  }
  version(id, body, name, raw) {
    const key = Date.now() + "-" + crypto.randomUUID().slice(0, 8);
    const y = raw ? split(raw).yaml : YAML.parseDocument("{}");
    y.set("版本时间", now());
    y.set("版本名称", name);
    atomic(
      this.p(`${this.meta}/versions/${id}/${key}.md`),
      "---\n" + y.toString() + "---\n" + body,
    );
  }
  /**
   * 定稿归档：02_Drafts 硬链接到 03_Archive 后删除原文件。
   * @param {string} id
   * @param {{ publishAt?: string|null }} [opts] 发布日期，写入 YAML「发布时间」
   */
  finalize(id, opts = {}) {
    const item = this.index[id];
    if (!item || item.status !== "draft") throw Error("草稿不存在或已归档");
    const from = this.p(item.path),
      dest = item.path.replace("/02_Drafts/", "/03_Archive/"),
      to = this.p(dest);
    if (fs.existsSync(to)) throw Error("归档中已有同名文章，请先更换草稿标题");
    const raw = fs.readFileSync(from, "utf8");
    if (this.cache.get(id)?.raw !== raw)
      throw Error("草稿在外部发生变化，请刷新后重新确认");
    // 发布日期与归档同一步写入 YAML「发布时间」：不经 saveDoc，不留「自动保存前」快照
    const publishAt = normalizePublishAt(opts.publishAt);
    let next = raw;
    if (publishAt) {
      const { yaml, body } = split(raw);
      yaml.set("发布时间", publishAt);
      next = "---\n" + yaml.toString() + "---\n" + body;
    }
    const legacy = files(path.dirname(from))
      .filter(
        (p) =>
          p.startsWith(from.slice(0, -3) + ".ai-v") && /\.ai-v\d+\.md$/.test(p),
      )
      .map((p) => ({ path: p, raw: fs.readFileSync(p, "utf8") }));
    for (const v of legacy)
      this.version(id, split(v.raw).body, "历史 AI 版本", v.raw);
    this.version(id, split(next).body, "定稿", next);
    // 先把带日期的内容写回草稿并同步缓存，再硬链接：写回失败时文件还没有移动
    if (next !== raw) {
      atomic(from, next);
      const hit = this.cache.get(id);
      if (hit) this.cache.set(id, { ...hit, raw: next });
    }
    fs.mkdirSync(path.dirname(to), { recursive: true });
    // Exclusive link prevents overwrite even if another writer creates the destination.
    fs.linkSync(from, to);
    try {
      fs.unlinkSync(from);
    } catch (e) {
      fs.unlinkSync(to);
      throw e;
    }
    this.index[id] = {
      ...this.index[id],
      path: dest,
      status: "archive",
      finalizedAt: now(),
    };
    this.writeJSON(this.meta + "/index.json", this.index);
    for (const v of legacy) {
      if (fs.readFileSync(v.path, "utf8") === v.raw) {
        const backup = this.p(
          this.meta + "/legacy/" + id + "/" + path.basename(v.path),
        );
        fs.mkdirSync(path.dirname(backup), { recursive: true });
        // Keep the exact legacy original as well as its readable version snapshot.
        fs.copyFileSync(v.path, backup, fs.constants.COPYFILE_EXCL);
        fs.unlinkSync(v.path);
      }
    }
    return dest;
  }
  /**
   * 将已发布文章从 03_Archive 移回 02_Drafts，保留版本与对话元数据。
   * @param {string} rel vault 相对路径（须含 /03_Archive/）
   * @returns {{ id: string, path: string }}
   */
  toDraft(rel) {
    if (
      typeof rel !== "string" ||
      !rel.includes("/03_Archive/") ||
      !rel.endsWith(".md")
    )
      throw Error("不是已发布文章");
    const from = this.p(rel);
    if (!fs.existsSync(from)) throw Error("文件不存在");
    const dest = rel.replace("/03_Archive/", "/02_Drafts/");
    const to = this.p(dest);
    if (fs.existsSync(to)) throw Error("草稿箱已有同名文章，请先处理冲突");
    const found = Object.entries(this.index).find(([, v]) => v.path === rel);
    const id = found?.[0] || crypto.randomUUID();
    const raw = fs.readFileSync(from, "utf8");
    this.version(id, split(raw).body, "移回草稿", raw);
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.linkSync(from, to);
    try {
      fs.unlinkSync(from);
    } catch (e) {
      fs.unlinkSync(to);
      throw e;
    }
    const prev = this.index[id] || {};
    const next = { ...prev, path: dest, status: "draft" };
    delete next.finalizedAt;
    this.index[id] = next;
    this.writeJSON(this.meta + "/index.json", this.index);
    this.cache.delete(id);
    return { id, path: dest };
  }
  /**
   * 删除草稿及其本地元数据（版本、对话、项目链接）；不删除共享素材库正文。
   * @param {string} id
   */
  deleteDoc(id) {
    const item = this.index[id];
    if (!item || item.status !== "draft") throw Error("只能删除草稿");
    const file = this.p(item.path);
    if (fs.existsSync(file)) fs.unlinkSync(file);
    for (const folder of ["versions", "conversations", "projects"]) {
      const dir = this.p(`${this.meta}/${folder}/${id}`);
      if (fs.existsSync(dir)) fs.rmSync(dir, { recursive: true, force: true });
    }
    const article = this.p(`${this.meta}/articles/${id}.json`);
    if (fs.existsSync(article)) fs.unlinkSync(article);
    delete this.index[id];
    this.writeJSON(this.meta + "/index.json", this.index);
    this.cache.delete(id);
  }
  /**
   * 文章的附件文件夹（正文配图都存在这里），按文章文件名建：name 是不带 .md 的文件名。
   * @param {string} name
   * @returns {string} vault 相对路径
   */
  attachmentFolder(name) {
    return "Attachment/" + clean(name);
  }
  image(title, bytes, ext) {
    if (!IMAGE_EXTS.test(ext) || bytes.length > IMAGE_MAX_BYTES)
      throw Error("图片格式或大小不支持");
    if (/^\.gif$/i.test(ext) && bytes.length > GIF_MAX_BYTES)
      throw Error("动图超过 10 MB，请压缩后再插入");
    const date = new Date(),
      pad = (v, n = 2) => String(v).padStart(n, "0");
    const stamp =
      date.getFullYear() +
      pad(date.getMonth() + 1) +
      pad(date.getDate()) +
      pad(date.getHours()) +
      pad(date.getMinutes()) +
      pad(date.getSeconds()) +
      pad(date.getMilliseconds(), 3);
    const folder = this.attachmentFolder(title),
      name = "file-" + stamp;
    let rel = folder + "/" + name + ext,
      i = 0;
    fs.mkdirSync(this.p(folder), { recursive: true });
    while (true) {
      try {
        fs.writeFileSync(this.p(rel), bytes, { flag: "wx" });
        break;
      } catch (e) {
        if (e.code !== "EEXIST") throw e;
        rel = folder + "/" + name + " " + ++i + ext;
      }
    }
    this.assetList.push(this.p(rel));
    return "inkasset://vault/" + encodeRef(rel);
  }
  materials() {
    return files(this.p("00_wiki"))
      .filter((p) => p.endsWith(".md"))
      .map((p) => ({
        path: path.relative(this.root, p),
        title: path.basename(p, ".md"),
      }));
  }
  /**
   * 校验路径属于某账号的 01_Topics/*.md。
   * @param {string} rel
   */
  assertTopicPath(rel) {
    const r = String(rel || "")
      .replace(/\\/g, "/")
      .replace(/^\/+/, "");
    if (
      !r.includes("/01_Topics/") ||
      r.includes("..") ||
      !r.endsWith(".md") ||
      r.split("/").length < 3
    )
      throw Error("不是灵感文档");
    if (!fs.existsSync(this.p(r))) throw Error("灵感不存在");
    return r;
  }
  /**
   * 列出账号 01_Topics 下的 Markdown 灵感。
   * @param {string} account
   */
  topics(account) {
    const id = this.resolveAccountId(account);
    const base = `${id}/01_Topics`;
    fs.mkdirSync(this.p(base), { recursive: true });
    return files(this.p(base))
      .filter((p) => p.endsWith(".md"))
      .map((p) => {
        const rel = path.relative(this.root, p).split(path.sep).join("/");
        let body = "";
        try {
          const raw = fs.readFileSync(p, "utf8");
          try {
            body = split(raw).body;
          } catch {
            body = raw;
          }
          body = String(body || "");
        } catch {
          body = "";
        }
        return {
          path: rel,
          title: path.basename(p, ".md"),
          body,
          preview: body.replace(/\s+/g, " ").trim().slice(0, 140),
          updated: fs.statSync(p).mtime.toISOString(),
        };
      })
      .sort((a, b) => b.updated.localeCompare(a.updated));
  }
  /**
   * 在账号 01_Topics 下新建灵感 Markdown。
   * 默认以日期时间命名；也可传入 title。
   * @param {string} account
   * @param {{ title?: string, body?: string }} data
   */
  createTopic(account, data) {
    const id = this.resolveAccountId(account);
    const base = `${id}/01_Topics`;
    fs.mkdirSync(this.p(base), { recursive: true });
    const d = new Date();
    const p2 = (n) => String(n).padStart(2, "0");
    const stamp = `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}-${p2(d.getHours())}${p2(d.getMinutes())}${p2(d.getSeconds())}`;
    const name = data?.title?.trim() ? clean(data.title) : stamp;
    let rel = `${base}/${name}.md`;
    let i = 2;
    while (fs.existsSync(this.p(rel))) {
      rel = `${base}/${name}-${i++}.md`;
    }
    const text =
      "---\n" +
      YAML.stringify({ 创建时间: now(), 类型: "灵感" }) +
      "---\n" +
      String(data?.body || "");
    atomic(this.p(rel), text);
    return this.topics(id);
  }
  /**
   * @param {string} rel
   */
  readTopic(rel) {
    const normalized = this.assertTopicPath(rel);
    const raw = fs.readFileSync(this.p(normalized), "utf8");
    let body = raw;
    try {
      body = split(raw).body;
    } catch {
      /* keep raw */
    }
    return {
      path: normalized,
      title: path.basename(normalized, ".md"),
      body: String(body || ""),
      updated: fs.statSync(this.p(normalized)).mtime.toISOString(),
    };
  }
  /**
   * 更新灵感正文，保留 frontmatter。
   * @param {string} rel
   * @param {{ body: string }} data
   */
  updateTopic(rel, data) {
    const normalized = this.assertTopicPath(rel);
    const abs = this.p(normalized);
    let doc;
    try {
      doc = split(fs.readFileSync(abs, "utf8")).yaml;
    } catch {
      doc = YAML.parseDocument("{}");
    }
    if (!doc.get("创建时间")) doc.set("创建时间", now());
    if (!doc.get("类型")) doc.set("类型", "灵感");
    doc.set("更新时间", now());
    atomic(
      abs,
      "---\n" + doc.toString() + "---\n" + String(data?.body ?? ""),
    );
    const account = normalized.split("/")[0];
    return this.topics(account);
  }
  /**
   * @param {string} rel
   */
  deleteTopic(rel) {
    const normalized = this.assertTopicPath(rel);
    fs.unlinkSync(this.p(normalized));
    return this.topics(normalized.split("/")[0]);
  }
  readMaterial(rel) {
    if (!rel.startsWith("00_wiki/") || !rel.endsWith(".md"))
      throw Error("不是素材文档");
    return split(fs.readFileSync(this.p(rel), "utf8")).body;
  }
  addMaterial({ title, body }) {
    const rel =
      "00_wiki/_data/raw/inbox/" + clean(title) + "-" + Date.now() + ".md";
    atomic(
      this.p(rel),
      "---\n" +
        YAML.stringify({ 创建时间: now(), 类型: "写作素材" }) +
        "---\n" +
        body,
    );
    return this.materials();
  }
  profile(account) {
    const id = this.resolveAccountId(account);
    const base = `${id}/00_Profile/`;
    const original = this.p(base + "Persona_Doc.md"),
      effective = this.p(base + "Writing_Contract.md");
    return {
      original: fs.existsSync(original)
        ? fs.readFileSync(original, "utf8")
        : "尚无人设文档",
      contract: fs.existsSync(effective)
        ? fs.readFileSync(effective, "utf8")
        : compact(id),
      path: base + "Writing_Contract.md",
      applied: fs.existsSync(effective),
    };
  }
  saveProfile(account, text) {
    const p = this.profile(account);
    if (!text.trim()) throw Error("写作约定不能为空");
    if (p.applied)
      atomic(
        this.p(`${this.meta}/profile-history/${account}-${Date.now()}.md`),
        p.contract,
      );
    atomic(this.p(p.path), text);
    return this.profile(account);
  }

  /**
   * 更新归档文章 YAML，并按表格标题重命名文件。
   * @param {string} rel 相对路径
   * @param {object} fields YAML 字段
   * @param {string} newTitle 表格中的笔记标题
   */
  syncArchiveFromImport(rel, fields, newTitle) {
    if (!rel.includes("/03_Archive/")) throw Error("只能更新归档文章");
    const from = this.p(rel);
    const raw = fs.readFileSync(from, "utf8");
    const { yaml, body } = split(raw);
    for (const [k, v] of Object.entries(fields)) yaml.set(k, v);
    const dir = path.posix.dirname(rel);
    const destName = clean(newTitle) + ".md";
    let destRel = dir + "/" + destName;
    if (destRel !== rel && fs.existsSync(this.p(destRel)))
      throw Error("归档中已有同名文章：" + newTitle);
    atomic(from, "---\n" + yaml.toString() + "---\n" + body);
    if (destRel !== rel) {
      fs.renameSync(from, this.p(destRel));
      for (const [id, item] of Object.entries(this.index)) {
        if (item.path === rel) item.path = destRel;
      }
      this.writeJSON(this.meta + "/index.json", this.index);
      rel = destRel;
    }
    this.cache.clear();
    return rel;
  }

  /**
   * 写入 Markdown YAML「分组」字段（草稿或归档均可）。
   * @param {string} rel vault 相对路径
   * @param {string|null} group
   */
  setMarkdownGroup(rel, group) {
    if (typeof rel !== "string" || !rel.endsWith(".md"))
      throw Error("无效路径");
    if (
      !rel.includes("/02_Drafts/") &&
      !rel.includes("/03_Archive/")
    )
      throw Error("只能给草稿或已发布文章设置分组");
    const abs = this.p(rel);
    if (!fs.existsSync(abs)) throw Error("文件不存在");
    const raw = fs.readFileSync(abs, "utf8");
    const { yaml, body } = split(raw);
    yaml.set("分组", group);
    atomic(abs, "---\n" + yaml.toString() + "---\n" + body);
    const found = Object.entries(this.index).find(([, v]) => v.path === rel);
    if (found && this.index[found[0]]?.status === "draft") {
      const id = found[0];
      const meta = this.json(`${this.meta}/articles/${id}.json`, {});
      if (group) meta.group = group;
      else delete meta.group;
      this.writeJSON(`${this.meta}/articles/${id}.json`, meta);
      this.cache.delete(id);
    } else {
      this.cache.clear();
    }
  }

  /**
   * 写入草稿 YAML「发布时间」（计划日期）：只改这一个字段，不产生版本快照。
   * 元数据与缓存一并更新，之后的自动保存不会把旧日期写回。
   * @param {string} rel vault 相对路径（草稿）
   * @param {string|null} date YYYY-MM-DD；null 清除
   */
  setPublishAt(rel, date) {
    if (
      typeof rel !== "string" ||
      !rel.includes("/02_Drafts/") ||
      !rel.endsWith(".md")
    )
      throw Error("只能给草稿设置发布时间");
    const key = date == null ? null : normalizePublishAt(date);
    if (date != null && !key) throw Error("日期格式应为 YYYY-MM-DD");
    const abs = this.p(rel);
    if (!fs.existsSync(abs)) throw Error("文件不存在");
    const found = Object.entries(this.index).find(([, v]) => v.path === rel);
    const id = found?.[0];
    if (!id || this.index[id].status !== "draft")
      throw Error("草稿不存在或已归档");
    const raw = fs.readFileSync(abs, "utf8");
    const { yaml, body } = split(raw);
    yaml.set("发布时间", key);
    const next = "---\n" + yaml.toString() + "---\n" + body;
    if (next !== raw) atomic(abs, next);
    const meta = this.json(`${this.meta}/articles/${id}.json`, {});
    if (key) meta.publishAt = key;
    else delete meta.publishAt;
    this.writeJSON(`${this.meta}/articles/${id}.json`, meta);
    const hit = this.cache.get(id);
    if (hit) {
      const doc = JSON.parse(hit.doc);
      doc.publishAt = key;
      this.cache.set(id, { raw: next, doc: JSON.stringify(doc) });
    }
  }

  /**
   * 重命名文章 YAML 中的分组标签。
   * @param {string} from
   * @param {string} to
   */
  renameArticleGroup(from, to) {
    if (!from || !to || from === to) return;
    for (const account of this.listAccountIds())
      for (const folder of ["02_Drafts", "03_Archive"])
        for (const file of files(this.p(`${account}/${folder}`)).filter((p) =>
          p.endsWith(".md"),
        )) {
          try {
            const raw = fs.readFileSync(file, "utf8");
            const { yaml, body } = split(raw);
            const cur = yaml.get("分组");
            if (cur !== from) continue;
            yaml.set("分组", to);
            atomic(file, "---\n" + yaml.toString() + "---\n" + body);
          } catch {
            /* 跳过坏文件 */
          }
        }
    const articlesDir = this.p(`${this.meta}/articles`);
    if (fs.existsSync(articlesDir)) {
      for (const file of fs.readdirSync(articlesDir).filter((f) => f.endsWith(".json"))) {
        try {
          const p = path.join(articlesDir, file);
          const meta = JSON.parse(fs.readFileSync(p, "utf8"));
          if (meta.group !== from) continue;
          meta.group = to;
          fs.writeFileSync(p, JSON.stringify(meta, null, 2) + "\n");
        } catch {
          /* 跳过 */
        }
      }
    }
    this.cache.clear();
  }

  /**
   * 规范草稿项目文件夹名（02_Drafts 下一级）。
   * @param {string} name
   */
  cleanProjectName(name) {
    const n = clean(name);
    if (!n || n === "." || n === "..") throw Error("文件夹名称无效");
    if (n.includes("/") || n.includes("\\")) throw Error("文件夹名称无效");
    return n;
  }

  /**
   * 列出账号 02_Drafts 下的一级项目文件夹（含空目录）。
   * @param {string} account
   * @returns {string[]}
   */
  listDraftProjects(account) {
    const folder = this.resolveAccountId(account);
    const dir = this.p(`${folder}/02_Drafts`);
    if (!fs.existsSync(dir)) return [];
    return fs
      .readdirSync(dir, { withFileTypes: true })
      .filter(
        (e) =>
          e.isDirectory() &&
          !e.isSymbolicLink() &&
          !e.name.startsWith("."),
      )
      .map((e) => e.name)
      .sort((a, b) => a.localeCompare(b, "zh"));
  }

  /**
   * 在 02_Drafts 下新建项目文件夹。
   * @param {string} account
   * @param {string} name
   */
  createDraftProject(account, name) {
    const folder = this.resolveAccountId(account);
    const project = this.cleanProjectName(name);
    const abs = this.p(`${folder}/02_Drafts/${project}`);
    if (fs.existsSync(abs)) throw Error("文件夹已存在");
    fs.mkdirSync(abs, { recursive: true });
    return project;
  }

  /**
   * 删除项目文件夹及其内全部草稿（含元数据）。
   * @param {string} account
   * @param {string} name
   */
  deleteDraftProject(account, name) {
    const folder = this.resolveAccountId(account);
    const project = this.cleanProjectName(name);
    const prefix = `${folder}/02_Drafts/${project}/`;
    const ids = Object.entries(this.index)
      .filter(
        ([, item]) =>
          item?.status === "draft" &&
          String(item.path || "").replace(/\\/g, "/").startsWith(prefix),
      )
      .map(([id]) => id);
    for (const id of ids) this.deleteDoc(id);
    const abs = this.p(`${folder}/02_Drafts/${project}`);
    if (fs.existsSync(abs)) fs.rmSync(abs, { recursive: true, force: true });
    return { project, deleted: ids.length };
  }

  /**
   * 将草稿移到指定项目文件夹；project 为空则移回 02_Drafts 根目录。
   * @param {string} id
   * @param {string|null|undefined} project
   */
  moveDraft(id, project) {
    const item = this.index[id];
    if (!item || item.status !== "draft") throw Error("只能移动草稿");
    const old = String(item.path || "").replace(/\\/g, "/");
    if (!old.includes("/02_Drafts/")) throw Error("不是草稿路径");
    if (!fs.existsSync(this.p(old))) throw Error("草稿文件不存在，请先刷新");
    const parts = old.split("/").filter(Boolean);
    const i = parts.indexOf("02_Drafts");
    if (i < 0) throw Error("不是草稿路径");
    const draftsRoot = parts.slice(0, i + 1).join("/");
    const base = path.posix.basename(old);
    const target =
      project == null || String(project).trim() === ""
        ? null
        : this.cleanProjectName(project);
    if (target) {
      fs.mkdirSync(this.p(`${draftsRoot}/${target}`), { recursive: true });
    }
    let dest = target ? `${draftsRoot}/${target}/${base}` : `${draftsRoot}/${base}`;
    if (dest === old) return { id, path: dest };
    if (fs.existsSync(this.p(dest))) {
      const stem = path.posix.basename(base, ".md");
      dest =
        path.posix.dirname(dest) +
        "/" +
        stem +
        " " +
        id.slice(0, 8) +
        ".md";
    }
    fs.mkdirSync(path.dirname(this.p(dest)), { recursive: true });
    fs.renameSync(this.p(old), this.p(dest));
    this.index[id] = { ...item, path: dest };
    this.writeJSON(this.meta + "/index.json", this.index);
    this.cache.delete(id);
    return { id, path: dest };
  }
}
function number(v) {
  if (v === null || v === undefined || String(v).trim() === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}
module.exports = {
  Vault,
  split,
  clean,
  compact,
  GIF_MAX_BYTES,
  IMAGE_MAX_BYTES,
  peekImageFile,
  normalizeAccountMode,
  normalizeAccountEntry,
  normalizePublishAt,
};
