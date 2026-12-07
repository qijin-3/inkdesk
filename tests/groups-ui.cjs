// 分组存在内容仓库里：在设置里新建分组后，换一个数据目录打开同一个仓库，分组还在
const { _electron: electron } = require("@playwright/test");
const assert = require("node:assert/strict");
const fs = require("node:fs"),
  os = require("node:os"),
  path = require("node:path");
(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "inkdesk-groups-ui-"));
  const vaultRoot = path.join(dir, "Content_OS");
  for (const sub of ["00_Profile", "01_Topics", "02_Drafts", "03_Archive"])
    fs.mkdirSync(path.join(vaultRoot, "Demo_AI", sub), { recursive: true });
  const syncDir = path.join(dir, "sync");
  fs.mkdirSync(syncDir);
  const envFor = (name) => {
    // Electron 的 userData 目录必须事先存在
    fs.mkdirSync(path.join(dir, name), { recursive: true });
    const env = {
      ...process.env,
      INKDESK_DATA: path.join(dir, name),
      INKDESK_VAULT: vaultRoot,
    };
    delete env.ELECTRON_RUN_AS_NODE;
    return env;
  };
  const load = (w) => w.evaluate(() => window.desk.call("load"));
  const launch = async (name) => {
    const app = await electron.launch({
      args: [path.resolve(__dirname, "..", "main.cjs")],
      env: envFor(name),
    });
    const w = await app.firstWindow();
    w.setDefaultTimeout(9000);
    return { app, w };
  };
  let app;
  try {
    let w;
    ({ app, w } = await launch("data-a"));
    const errors = [];
    w.on("pageerror", (e) => errors.push(e.message));
    await w.locator("#new").waitFor();
    // 设置 → 分组 → 新建分组（自绘的命名对话框，不走系统对话框）
    await w.locator('[data-page="settings"]').click();
    await w.locator('[data-settings-tab="groups"]').click();
    await w.locator("#create-group").click();
    await w.locator("#text-prompt-input").fill("迁移组");
    await w.locator("#text-prompt-ok").click();
    await w.locator('[data-rename-group="迁移组"]').waitFor();
    await w.evaluate(
      (d) => window.desk.call("group-set-backup-path", { name: "迁移组", path: d }),
      syncDir,
    );
    await w.reload();
    await w.locator("#new").waitFor();
    await w.locator('[data-page="settings"]').click();
    await w.locator('[data-settings-tab="groups"]').click();
    const shown = await w
      .locator('[data-pick-group-backup="迁移组"]')
      .locator("xpath=..")
      .locator("input")
      .inputValue();
    assert.equal(shown, fs.realpathSync(syncDir));
    const dataA = path.join(dir, "data-a");
    assert.equal(
      "groups" in JSON.parse(fs.readFileSync(path.join(dataA, "workspace.json"), "utf8")),
      false,
      "分组不再写进 workspace.json",
    );
    assert.deepEqual(
      fs.readdirSync(dataA).filter((f) => /^workspace\.\d+\.json$/.test(f)),
      [],
      "没有旧分组可迁，不留备份",
    );
    const file = path.join(vaultRoot, "_system", "inkdesk", "groups.json");
    assert.ok(fs.existsSync(file), "分组写进了仓库");
    assert.deepEqual(JSON.parse(fs.readFileSync(file, "utf8")), {
      迁移组: { backupPath: fs.realpathSync(syncDir) },
    });
    // 换电脑：新的数据目录，同一个仓库
    await app.close();
    ({ app, w } = await launch("data-b"));
    await w.locator("#new").waitFor();
    const groups = (await load(w)).groups;
    assert.deepEqual(groups, { 迁移组: { backupPath: fs.realpathSync(syncDir) } });
    await w.locator('[data-page="settings"]').click();
    await w.locator('[data-settings-tab="groups"]').click();
    assert.equal(await w.locator('[data-rename-group="迁移组"]').count(), 1);
    assert.deepEqual(errors, []);
    console.log("PASS groups-ui: groups live in the vault, survive a new data dir");
  } finally {
    if (app) await app.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
