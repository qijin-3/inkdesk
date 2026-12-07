import { $, esc, fmtCount, toastError } from "./dom.js";

/**
 * 「本地同步」对话框的 HTML（纯字符串）。
 * @param {ReturnType<import("../services/backup-plan.js").resolveBackupPlan>} plan
 * @param {string} folderIcon 文件夹图标 SVG
 */
export function backupDialogHtml(plan, folderIcon = "") {
  const {
    singleGroup,
    mixedGroups,
    defaultPath,
    allHaveDefault,
    label,
    rememberTarget,
    defaultHint,
  } = plan;
  const canRemember = !mixedGroups;
  const showDefaultBtn = mixedGroups ? allHaveDefault : !!defaultPath;
  return `<div class="dialog"><h2>本地同步</h2><p>将${esc(label)}备份为 Markdown 到本机文件夹。</p><p class="muted">默认路径：${esc(defaultHint)}</p>${canRemember ? `<label class="backup-remember"><input type="checkbox" id="backup-remember" ${defaultPath ? "" : "checked"}> 将本次选择的路径设为${esc(rememberTarget)}默认</label>` : ""}<div class="row"><button type="button" id="backup-cancel">取消</button>${showDefaultBtn ? `<button type="button" id="backup-pick">${folderIcon} 选择其他路径</button><button type="button" class="primary" id="backup-default">${mixedGroups ? "按分组同步到默认" : "同步到默认"}</button>` : `<button type="button" class="primary" id="backup-pick">${folderIcon} 选择并同步</button>`}</div></div>`;
}

/**
 * 打开「本地同步」对话框并绑定事件（仅桌面端：选文件夹依赖原生对话框）。
 * @param {object} plan resolveBackupPlan 的结果
 * @param {{ api: Function, toast: Function, applyAccountState: Function, folderIcon?: string }} deps
 */
export function openBackupSync(plan, { api, toast, applyAccountState, folderIcon = "" }) {
  const { list, accountId, singleGroup, mixedGroups, defaultPath, perPathDefaults } =
    plan;
  /** @param {string} destDir @param {boolean} [remember] */
  const runBackup = async (destDir, remember) => {
    let ok = 0;
    for (const rel of list) {
      await api("published-backup", { rel, destDir });
      ok += 1;
    }
    if (remember && singleGroup && destDir !== defaultPath) {
      await applyAccountState(
        await api("group-set-backup-path", {
          name: singleGroup,
          path: destDir,
        }),
      );
    } else if (
      remember &&
      !singleGroup &&
      !mixedGroups &&
      destDir !== defaultPath
    ) {
      await applyAccountState(
        await api("account-set-backup-path", {
          id: accountId,
          path: destDir,
        }),
      );
    }
    toast(`已同步 ${fmtCount(ok)} 篇到 ${destDir}`);
  };
  /** 按各文章分组默认路径分别同步 */
  const runBackupByGroup = async () => {
    let ok = 0;
    for (const item of perPathDefaults) {
      if (!item.dest) throw Error("部分文章缺少默认同步路径");
      await api("published-backup", { rel: item.rel, destDir: item.dest });
      ok += 1;
    }
    toast(`已按分组同步 ${fmtCount(ok)} 篇`);
  };
  $("#backup-sync-modal")?.remove();
  const m = document.createElement("div");
  m.id = "backup-sync-modal";
  m.className = "modal";
  m.innerHTML = backupDialogHtml(plan, folderIcon);
  document.body.append(m);
  const remember = () => !!$("#backup-remember")?.checked;
  $("#backup-cancel").onclick = () => m.remove();
  const pickAndSync = async () => {
    try {
      const folder = await api("pick-backup-folder", {
        defaultPath:
          defaultPath || perPathDefaults.find((x) => x.dest)?.dest || "",
      });
      if (!folder) return;
      await runBackup(folder, remember());
      m.remove();
    } catch (e) {
      toastError(e, "同步失败");
    }
  };
  $("#backup-pick")?.addEventListener("click", pickAndSync);
  $("#backup-default")?.addEventListener("click", async () => {
    try {
      if (mixedGroups) await runBackupByGroup();
      else await runBackup(defaultPath, false);
      m.remove();
    } catch (e) {
      toastError(e, "同步失败");
    }
  });
}
