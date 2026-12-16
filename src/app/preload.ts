import { contextBridge, ipcRenderer } from "electron";

/** The only surface the UI gets. No Node, no fs, no shell. */
contextBridge.exposeInMainWorld("bw", {
  listProviders: () => ipcRenderer.invoke("providers:list"),
  start: (opts: unknown) => ipcRenderer.invoke("run:start", opts),
  stop: (id?: string) => ipcRenderer.invoke("run:stop", id),
  info: () => ipcRenderer.invoke("app:info"),
  onEvent: (fn: (runId: string, ev: unknown) => void) => {
    ipcRenderer.on("run:event", (_e, runId, ev) => fn(runId, ev));
  },
  onShot: (fn: (runId: string, dataUrl: string) => void) => {
    ipcRenderer.on("run:shot", (_e, runId, url) => fn(runId, url));
  },
  onPanic: (fn: () => void) => {
    ipcRenderer.on("run:panic", () => fn());
  },
});
