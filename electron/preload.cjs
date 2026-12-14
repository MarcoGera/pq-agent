const { contextBridge, ipcRenderer } = require("electron");

const listeners = new Set();

ipcRenderer.on("pq-agent:event", (_event, payload) => {
  for (const fn of listeners) {
    try {
      fn(payload);
    } catch {
      /* ignore */
    }
  }
});

contextBridge.exposeInMainWorld("pqAgent", {
  getState: () => ipcRenderer.invoke("state:get"),
  saveSettings: (patch) => ipcRenderer.invoke("settings:save", patch),
  pickWorkspace: () => ipcRenderer.invoke("workspace:pick"),
  openFolder: (target) => ipcRenderer.invoke("folder:open", target),

  createConversation: (payload) => ipcRenderer.invoke("conv:create", payload),
  getConversation: (id) => ipcRenderer.invoke("conv:get", id),
  deleteConversation: (id) => ipcRenderer.invoke("conv:delete", id),
  renameConversation: (id, title) => ipcRenderer.invoke("conv:rename", { id, title }),
  pinConversation: (id, pinned) => ipcRenderer.invoke("conv:pin", { id, pinned }),
  exportConversation: (id) => ipcRenderer.invoke("conv:export", { id }),
  importConversations: () => ipcRenderer.invoke("conv:import"),
  setConversationWorkspace: (id, workspace) =>
    ipcRenderer.invoke("conv:set-workspace", { id, workspace }),

  sendChat: (conversationId, text) => ipcRenderer.invoke("chat:send", { conversationId, text }),
  stopChat: (conversationId) => ipcRenderer.invoke("chat:stop", { conversationId }),

  pickModel: () => ipcRenderer.invoke("model:pick"),
  loadModel: () => ipcRenderer.invoke("model:load"),
  unloadModel: () => ipcRenderer.invoke("model:unload"),
  downloadModel: (variant) => ipcRenderer.invoke("model:download", { variant }),
  cancelDownload: () => ipcRenderer.invoke("model:cancel-download"),
  testCloud: (config) => ipcRenderer.invoke("cloud:test", config),

  onEvent: (fn) => {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },
});
