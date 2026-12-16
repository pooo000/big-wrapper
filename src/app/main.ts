import fs from "node:fs";
import os from "node:os";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { app, BrowserWindow, globalShortcut, ipcMain, shell } from "electron";
import { detectProviders } from "../core/detect";
import { startRun, type Run, type StartRunOptions } from "../core/runner";

/**
 * Apps opened from Finder / the Dock get a bare PATH (/usr/bin:/bin...), so npm-installed
 * CLIs like `claude` or `codex` look missing. Borrow the PATH the user's login shell sets.
 */
function adoptLoginShellPath() {
  if (process.platform === "win32") return;
  const shellBin = process.env.SHELL || (process.platform === "darwin" ? "/bin/zsh" : "/bin/bash");
  try {
    const out = execFileSync(shellBin, ["-ilc", 'printf "__BW_PATH__%s__BW_PATH__" "$PATH"'], {
      encoding: "utf8",
      timeout: 8000,
      stdio: ["ignore", "pipe", "ignore"],
    });
    const found = /__BW_PATH__(.*)__BW_PATH__/s.exec(out)?.[1];
    const extra = ["/opt/homebrew/bin", "/usr/local/bin", path.join(os.homedir(), ".npm-global", "bin")];
    const parts = [...(found ?? "").split(":"), ...(process.env.PATH ?? "").split(":"), ...extra];
    process.env.PATH = [...new Set(parts.filter(Boolean))].join(":");
  } catch {
    // Keep whatever PATH we were given.
  }
}
adoptLoginShellPath();

const runs = new Map<string, Run>();
let win: BrowserWindow | undefined;

const STOP_ALL_SHORTCUT = "CommandOrControl+Shift+Escape";

function stopAll() {
  for (const r of runs.values()) r.stop();
}

function createWindow() {
  win = new BrowserWindow({
    width: 1180,
    height: 780,
    minWidth: 760,
    minHeight: 560,
    title: "big wrapper",
    icon: path.join(__dirname, "..", "..", "build", "icon.png"),
    backgroundColor: "#0b0c10",
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  win.removeMenu();
  win.loadFile(path.join(__dirname, "renderer", "index.html"));
  // Links in agent output open in the real browser, never inside the app.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/.test(url)) shell.openExternal(url);
    return { action: "deny" };
  });
}

ipcMain.handle("providers:list", () => detectProviders());

ipcMain.handle("run:start", (_e, opts: StartRunOptions) => {
  const run = startRun({
    provider: opts.provider,
    prompt: String(opts.prompt ?? ""),
    model: opts.model || undefined,
    autopilot: !!opts.autopilot,
  });
  runs.set(run.id, run);
  run.on("event", (ev) => win?.webContents.send("run:event", run.id, ev));
  // Stream the agent's latest screenshot to the "agent view" panel.
  const sendShot = () =>
    fs.readFile(run.shotFile, (err, buf) => {
      if (!err && buf.length) win?.webContents.send("run:shot", run.id, `data:image/jpeg;base64,${buf.toString("base64")}`);
    });
  fs.watchFile(run.shotFile, { interval: 400 }, (cur) => cur.size > 0 && sendShot());
  run.done.finally(() => {
    fs.unwatchFile(run.shotFile);
    sendShot(); // fast runs can finish between polls
    runs.delete(run.id);
  });
  return { id: run.id, cwd: run.cwd };
});

ipcMain.handle("run:stop", (_e, id?: string) => {
  if (id) runs.get(id)?.stop();
  else stopAll();
});

ipcMain.handle("app:info", () => ({ stopShortcut: STOP_ALL_SHORTCUT, platform: process.platform }));

app.whenReady().then(() => {
  createWindow();
  // Panic button that works even when another app has focus.
  globalShortcut.register(STOP_ALL_SHORTCUT, () => {
    stopAll();
    win?.webContents.send("run:panic");
    win?.show();
  });
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("will-quit", () => {
  globalShortcut.unregisterAll();
  stopAll();
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
