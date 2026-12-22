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
/** 是不是图片文件：按扩展名算 */
const isImageFile = (p) => IMAGE_EXTS.test(path.extname(p));
function peekImageFile(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  if (!IMAGE_EXTS.test(ext) || fs.statSync(filePath).size > IMAGE_MAX_BYTES)
    throw Error("图片格式或大小不支持");
  return ext;
}

/**
 * 文章还没起名时的文件名：占位标题（「未命名草稿」，旧文档是「未命名文章」），
 * 以及同一目录里重名时带上文章序号的写法（见 saveDoc）。和 ui/draft-projects.js 的 PLACEHOLDER_TITLE 是同两个词。
 */
const PLACEHOLDER_FILE = /^未命名(?:草稿|文章)(?: [0-9a-f]{8})?$/;
const isPlaceholderName = (name) => PLACEHOLDER_FILE.test(String(name || ""));
/** 文件名里 file-<YYYYMMDDHHmmssSSS> 记的插入时间（毫秒，和 imageIn 的写法对应）；没有这个写法返回 0 */
function stampTime(name) {
  const m = /file-(\d{17})/.exec(name);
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
 * 正文里指向本地图片的几种写法：![[路径]]、![](地址)、<img src="地址">、引用式链接的定义行 [名字]: 地址，
 * 最后是不带语法的地址（写在样式里、表格里），这种只认没有空格的。
 */
const IMAGE_REF_RE =
  /!\[\[([^\]]+)\]\]|!\[[^\]]*\]\(([^)\n]+)\)|<img\b[^>]*\bsrc=["']([^"']+)["']|^\[[^\]]+\]:\s*(\S+)|(?:inkasset:\/\/vault\/|\/?api\/asset\/vault\/|Attachment\/)[^\s"'()<>[\]\\|]+/gm;
const VAULT_SRC_RE = /^(?:inkasset:\/\/vault\/|\/?api\/asset\/vault\/)/i;
/** 一次匹配里写着的那个引用：去掉 ![](地址 "说明") 的说明和 ![[路径|宽度]] 的宽度 */
const refOf = (m) =>
  String(m[1] ?? m[2] ?? m[3] ?? m[4] ?? m[0])
    .replace(/\s+"[^"]*"$/, "")
    .split("|")[0]
    .trim();
function decodeRef(ref) {
  try {
    return decodeURIComponent(ref);
  } catch {
    return ref;
  }
}
/** 按对照表把旧地址换成现在的地址（可能换过几次） */
function currentRef(ref, aliases) {
  const seen = new Set();
  while (aliases?.[ref] && !seen.has(ref)) {
    seen.add(ref);
    ref = aliases[ref];
  }
  return ref;
}
/** 图片所在的附件文件夹：Attachment/<文件夹>；直接放在 Attachment 下的算 Attachment 本身 */
const folderOf = (ref) => {
  const parts = ref.split("/");
  return parts.length > 2 ? parts.slice(0, 2).join("/") : "Attachment";
};
/** 当成同一个文件来比较：macOS 的文件名不分大小写，有些字符还有两种等价的编码写法 */
const fileKey = (p) =>
  path
    .resolve(p)
    .normalize("NFC")
    .toLowerCase();
/** 把一个图片引用写法的路径换成 to：地址还是地址、路径还是路径，编码方式照旧，宽度和说明保留 */
function relocateRef(ref, to) {
  const cut = ref.lastIndexOf("|");
  const piped = cut < 0 ? "" : ref.slice(cut);
  const body = cut < 0 ? ref : ref.slice(0, cut);
  const m = VAULT_SRC_RE.exec(body);
  return m
    ? m[0] + (/%[0-9a-f]{2}/i.test(body) ? encodeRef(to) : to) + piped
    : to + piped;
}
const toPosix = (p) => p.split(path.sep).join("/");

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
    /** 页面里的正文可能还带着图片最早的地址：写回文件时换成现在的地址（![[路径|宽度]] 里的宽度留着） */
    const settle = (_, inner) => {
      const cut = inner.indexOf("|");
      return (
        "![[" +
        currentRef(cut < 0 ? inner : inner.slice(0, cut), aliases) +
        (cut < 0 ? "" : inner.slice(cut)) +
        "]]"
      );
    };
    // 改标题只改文章文件名，不动图片：图片留在原来的文件夹里，插图、找附件都认图片实际在哪（见 articleFolder）。
    // 以前在这里把图片复制到以新名字命名的文件夹，旧的一份留着，改一次名多一个文件夹
    if (old && path.basename(old, ".md") !== path.basename(dest, ".md"))
      this.nameAttachmentFolder(body, settle, aliases, old, dest);
    body = body.replace(/!\[\[([^\]]+)\]\]/g, settle);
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
  image(name, bytes, ext) {
    return this.imageIn(this.attachmentFolder(name), bytes, ext);
  }
  /**
   * 把一张图片存进指定的附件文件夹。image 按名字建文件夹；文章已经有图片时文件夹要跟着图片走
   * （见 articleFolder），那种情况用这个。
   * @param {string} folder 仓库相对路径，如 Attachment/文章一
   * @param {Buffer} bytes
   * @param {string} ext 小写的扩展名
   * @returns {string} 页面里用的地址
   */
  imageIn(folder, bytes, ext) {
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
    const name = "file-" + stamp;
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
  /**
   * 附件库（Attachment/）里所有的图片：list 是绝对路径；byKey 按文件认图（见 fileKey），引用里的写法和磁盘上的大小写不同也能对上。
   * @returns {{ list: string[], byKey: Map<string, string> }}
   */
  attachmentImages() {
    const list = files(this.p("Attachment")).filter(isImageFile);
    return { list, byKey: new Map(list.map((p) => [fileKey(p), p])) };
  }
  /**
   * 一个图片引用写法指向的附件图片（绝对路径）：先按路径找，找不到再按文件名找。
   * 只写了文件名时可能有好几张同名，全给出来（判断「有没有被用到」时宁多勿少）。
   * 不是本地图片（http、data 这些地址）或哪都没有时返回空数组。
   * @param {string} ref 不带语法和宽度的引用
   * @param {string} [note] 引用所在的笔记（仓库路径）：相对地址从它所在的位置算
   * @param {{ list: string[], byKey: Map<string, string> }} [images] attachmentImages() 的结果；循环里调用时传进来，不用每次重列
   * @returns {string[]}
   */
  resolveImageRef(ref, note = "", images = this.attachmentImages()) {
    let s = decodeRef(ref.replace(VAULT_SRC_RE, ""))
      .split(/[?#]/)[0]
      .trim();
    if (!s || /^[a-z][a-z0-9+.-]*:/i.test(s)) return [];
    for (const rel of [
      s,
      path.posix.normalize(path.posix.join(path.posix.dirname(note), s)),
    ]) {
      try {
        const p = this.p(rel);
        if (fs.statSync(p).isFile() && isImageFile(p))
          return [images.byKey.get(fileKey(p)) || p];
      } catch {}
    }
    const name = path.posix.basename(s).toLowerCase();
    return images.list.filter(
      (p) => path.basename(p).toLowerCase() === name,
    );
  }
  /**
   * 一段正文里用到的附件图片（仓库相对路径，按出现顺序，不重复），只算文件还在的。
   * 文件里的 ![[路径]] 和页面里的 ![](inkasset://…) 两种写法都认。
   * @param {string} text
   * @param {Record<string, string>} [aliases] 这篇文章的对照表（index 里的 attachmentAliases）：正文还带着旧地址时换成现在的地址
   * @returns {string[]}
   */
  attachmentRefs(text, aliases) {
    const { byKey } = this.attachmentImages();
    const out = [];
    for (const m of String(text || "").matchAll(IMAGE_REF_RE)) {
      const ref = currentRef(
        decodeRef(refOf(m).replace(VAULT_SRC_RE, "")),
        aliases,
      );
      if (!/^Attachment\//i.test(ref)) continue;
      let abs;
      try {
        abs = byKey.get(fileKey(this.p(ref)));
      } catch {
        continue;
      }
      if (!abs) continue;
      const rel = toPosix(path.relative(this.root, abs));
      if (!out.includes(rel)) out.push(rel);
    }
    return out;
  }
  /**
   * 文件夹的新旧，按里面最早的一张图片算：图片文件名带着插入时间（file-<时间>），复制到别处也不变；
   * 没有这个写法的看文件的创建时间。空文件夹看文件夹自己的创建时间。
   * @param {string} folder 仓库相对路径
   * @returns {number} 毫秒
   */
  folderAge(folder) {
    let best = Infinity;
    for (const f of files(this.p(folder))) {
      if (!isImageFile(f)) continue;
      best = Math.min(
        best,
        stampTime(path.basename(f)) || fs.statSync(f).birthtimeMs,
      );
    }
    if (best !== Infinity) return best;
    const dir = this.p(folder);
    return fs.existsSync(dir) ? fs.statSync(dir).birthtimeMs : 0;
  }
  /**
   * 几个附件文件夹里最早创建的那一个。分不出先后时看文件夹自己的创建时间，再按名字。
   * @param {string[]} folders 仓库相对路径
   * @returns {string}
   */
  earliestFolder(folders) {
    const born = (f) => {
      try {
        return fs.statSync(this.p(f)).birthtimeMs;
      } catch {
        return 0;
      }
    };
    return [...folders].sort(
      (a, b) =>
        this.folderAge(a) - this.folderAge(b) ||
        born(a) - born(b) ||
        a.localeCompare(b, "zh"),
    )[0];
  }
  /**
   * 这篇文章放附件图片的文件夹：已经有图片就用图片所在的文件夹，一张都没有时按文章文件名新建。
   * 图片不止一处时，其中有和文章同名的文件夹就用它（名字对得上，找起来直观），没有才取最早创建的。
   * 改标题不改文件夹，所以不能只看文件名。
   * @param {string[]} refs attachmentRefs 的结果
   * @param {string} name 文章文件名（不带 .md）
   * @returns {string} 仓库相对路径
   */
  articleFolder(refs, name) {
    const own = this.attachmentFolder(name);
    const folders = [...new Set(refs.map(folderOf))];
    return folders.includes(own)
      ? own
      : folders.length
        ? this.earliestFolder(folders)
        : own;
  }
  /**
   * 所有文章和笔记里指向附件图片的引用。_system 里的版本快照不算：那是历史，不说明图片现在还在用。
   * @returns {{ notes: Array<{ id: string|undefined, rel: string, raw: string, files: string[] }>, used: Set<string>, images: { list: string[], byKey: Map<string, string> } }}
   *   notes 只列用到附件图片的；files、used 里是图片的绝对路径
   */
  attachmentUsage() {
    const images = this.attachmentImages();
    const known = new Set(images.byKey.keys());
    const byPath = new Map(
      Object.entries(this.index).map(([id, v]) => [v.path, id]),
    );
    const notes = [];
    const used = new Set();
    for (const abs of files(this.root)) {
      if (!abs.endsWith(".md")) continue;
      const rel = toPosix(path.relative(this.root, abs));
      if (rel === "_system" || rel.startsWith("_system/")) continue;
      const raw = fs.readFileSync(abs, "utf8");
      const mine = new Set();
      for (const m of raw.matchAll(IMAGE_REF_RE)) {
        const ref = refOf(m);
        if (!ref) continue;
        for (const p of this.resolveImageRef(ref, rel, images))
          if (known.has(fileKey(p))) mine.add(p);
      }
      if (!mine.size) continue;
      notes.push({ id: byPath.get(rel), rel, raw, files: [...mine] });
      for (const p of mine) used.add(p);
    }
    return { notes, used, images };
  }
  /**
   * 把一张附件图片搬进另一个文件夹，返回它现在的仓库路径。
   * 目标里已有同名文件：内容一样就不搬，直接用已有的那张；内容不同就在名字后面加序号（和 imageIn 一样）。
   * @param {string} rel 图片的仓库路径
   * @param {string} folder 目标文件夹的仓库路径
   * @returns {string}
   */
  moveImage(rel, folder) {
    if (folderOf(rel) === folder) return rel;
    const from = this.p(rel);
    let to = folder + "/" + path.posix.basename(rel);
    if (fs.existsSync(this.p(to))) {
      if (
        hash(fs.readFileSync(this.p(to))) === hash(fs.readFileSync(from))
      )
        return to;
      const stem = path.posix.basename(to, path.posix.extname(to)),
        ext = path.posix.extname(to);
      for (let n = 1; fs.existsSync(this.p(to)); n++)
        to = `${folder}/${stem} ${n}${ext}`;
    }
    fs.mkdirSync(path.dirname(this.p(to)), { recursive: true });
    fs.renameSync(from, this.p(to));
    this.assetList = this.assetList.filter((p) => p !== from);
    this.assetList.push(this.p(to));
    return to;
  }
  /**
   * 把一段正文里指向某些图片的引用改成新地址，写法（地址还是路径、编码方式、宽度、说明）照旧。
   * @param {string} raw 整个文件的内容
   * @param {string} note 这个文件的仓库路径
   * @param {Map<string, string>} targets 图片原来的绝对路径（按 fileKey）→ 新的仓库路径
   * @param {{ list: string[], byKey: Map<string, string> }} images 搬动之前 attachmentImages() 的结果：搬完旧地址找不到了，按文件名还得认得出它是哪一张
   * @returns {string} 没有要改的时和 raw 相同
   */
  rewriteImageRefs(raw, note, targets, images) {
    return raw.replace(IMAGE_REF_RE, (all, wiki, md, html, def) => {
      const shown = String(wiki ?? md ?? html ?? def ?? all).replace(
        /\s+"[^"]*"$/,
        "",
      );
      const ref = refOf([all, wiki, md, html, def]);
      if (!ref) return all;
      const to = this.resolveImageRef(ref, note, images)
        .map((p) => targets.get(fileKey(p)))
        .find(Boolean);
      if (!to) return all;
      // 从这段匹配的末尾找引用，别换到前面同文的替代文字上
      const at = all.lastIndexOf(shown);
      return at < 0
        ? all
        : all.slice(0, at) +
            relocateRef(shown, to) +
            all.slice(at + shown.length);
    });
  }
  /**
   * 这些文件夹里只剩 .DS_Store（或已经空了）的删掉。Attachment 本身不删。
   * @param {string[]} folders 仓库相对路径
   * @returns {string[]} 删掉的
   */
  pruneFolders(folders) {
    const gone = [];
    for (const folder of new Set(folders)) {
      if (folder === "Attachment") continue;
      const abs = this.p(folder);
      if (fs.existsSync(abs) && !files(abs).length) {
        fs.rmSync(abs, { recursive: true, force: true });
        gone.push(folder);
      }
    }
    return gone;
  }
  /**
   * 把附件图片搬进另一个文件夹，并把所有文章、笔记里指向它们的引用改成新地址。
   * 草稿另外记进对照表（index 里的 attachmentAliases）：页面里的正文还带着旧地址时，下次保存自动换成新地址。
   * 搬空了的文件夹（只剩 .DS_Store 的也算）删掉。
   * @param {Array<[string, string]>} entries [图片的仓库路径, 目标文件夹]
   * @param {string} [skip] 这篇文章的文件马上由调用方重写，这里不改它文件里的引用
   * @param {ReturnType<Vault["attachmentUsage"]>} [usage] 调用方已经查过引用就传进来，不再读一遍
   * @returns {{ moved: Array<{ from: string, to: string }>, pruned: string[] }}
   *   moved 的 from 是搬之前的仓库路径，to 是现在的（目标里已有同名的同一张图时没有搬文件，只把引用并过去）；pruned 是删掉的文件夹
   */
  relocate(entries, skip = "", usage = this.attachmentUsage()) {
    const images = this.attachmentImages();
    const moved = new Map();
    for (const [from, folder] of entries) {
      if (moved.has(from)) continue;
      const to = this.moveImage(from, folder);
      if (to !== from) moved.set(from, to);
    }
    if (!moved.size) return { moved: [], pruned: [] };
    const targets = new Map(
      [...moved].map(([from, to]) => [fileKey(this.p(from)), to]),
    );
    const byPath = new Map(
      Object.entries(this.index).map(([id, v]) => [v.path, id]),
    );
    for (const note of usage.notes) {
      if (note.rel === skip || !note.files.some((f) => targets.has(fileKey(f))))
        continue;
      const id = note.id || byPath.get(note.rel);
      const next = this.rewriteImageRefs(note.raw, note.rel, targets, images);
      if (next !== note.raw) {
        atomic(this.p(note.rel), next);
        // 页面里这篇草稿还是旧正文：让「磁盘上写的是什么」的记录跟上，下次保存不报「已在外部修改」
        const hit = this.cache.get(id);
        if (hit) this.cache.set(id, { ...hit, raw: next });
      }
      if (this.index[id]?.status === "draft")
        this.index[id].attachmentAliases = {
          ...this.index[id].attachmentAliases,
          ...Object.fromEntries(moved),
        };
    }
    this.writeJSON(this.meta + "/index.json", this.index);
    return {
      moved: [...moved].map(([from, to]) => ({ from, to })),
      pruned: this.pruneFolders([...moved.keys()].map(folderOf)),
    };
  }
  /**
   * 文章改名时，把它放在占位文件夹（未命名草稿 / 未命名文章）里的图片搬进以新文件名命名的文件夹（见 relocate）。
   * 占位文件夹是所有还没起名的文章共用的，不搬的话起名之后图片还会一直留在「未命名草稿」里。
   * 被别的文章、笔记引用的图片不动，它们还指着这里。新名字还是占位名时不搬。
   * @param {string} body 还没按对照表换地址的正文（canonical 之后）
   * @param {(all: string, inner: string) => string} settle saveDoc 里换地址的那一步
   * @param {Record<string, string>} aliases 这篇文章的对照表，就是 saveDoc 手里的那份，这里会往里加
   * @param {string} old 改名前的文章路径
   * @param {string} dest 改名后的文章路径
   */
  nameAttachmentFolder(body, settle, aliases, old, dest) {
    const to = path.basename(dest, ".md");
    if (isPlaceholderName(to)) return;
    const WIKI = /!\[\[([^\]]+)\]\]/g;
    const shown = [...body.matchAll(WIKI)];
    const actual = body.replace(WIKI, settle);
    const mine = this.attachmentRefs(actual).filter((r) =>
      isPlaceholderName(path.posix.basename(folderOf(r))),
    );
    if (!mine.length) return;
    const usage = this.attachmentUsage();
    const taken = new Set();
    for (const n of usage.notes)
      if (n.rel !== old) for (const f of n.files) taken.add(fileKey(f));
    const exclusive = mine.filter((r) => !taken.has(fileKey(this.p(r))));
    if (!exclusive.length) return;
    const moved = new Map(
      this.relocate(
        exclusive.map((r) => [r, this.attachmentFolder(to)]),
        old,
        usage,
      ).moved.map((m) => [m.from, m.to]),
    );
    // 页面里的正文带的是它最早写下的那个地址：记下「页面里写的 → 现在的地址」
    const now = [...actual.matchAll(WIKI)].map((m) =>
      currentRef(m[1].split("|")[0], aliases),
    );
    shown.forEach((m, i) => {
      if (moved.has(now[i])) aliases[m[1].split("|")[0]] = moved.get(now[i]);
    });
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
  isPlaceholderName,
  folderOf,
  encodeRef,
};
