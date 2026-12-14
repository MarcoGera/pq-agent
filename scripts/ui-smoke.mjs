// Диагностическая проверка интерфейса чатов (не часть приложения).
// Запуск: npx electron scripts/ui-smoke.mjs
import { app, BrowserWindow, ipcMain } from "electron";
import path from "node:path";
import os from "node:os";
import fs from "node:fs/promises";
import { fileURLToPath } from "node:url";

app.disableHardwareAcceleration();

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, "..");
const now = Date.now();
const conversations = [
  {
    id: "conv-a",
    title: "Первый чат",
    updatedAt: now,
    createdAt: now,
    messageCount: 1,
    workspace: os.tmpdir(),
    pinned: false,
    pinnedAt: 0,
  },
  {
    id: "conv-b",
    title: "Закреплённый чат",
    updatedAt: now - 1000,
    createdAt: now - 1000,
    messageCount: 0,
    workspace: os.tmpdir(),
    pinned: true,
    pinnedAt: now,
  },
];

const calls = [];
const settings = {
  workspace: os.tmpdir(),
  provider: "local",
  modelPath: "",
  contextSize: 8192,
  temperature: 0.7,
  maxTokens: 1024,
  gpuLayers: 0,
  cloudBaseUrl: "https://api.openai.com/v1",
  cloudApiKey: "",
  cloudModel: "gpt-4o-mini",
  showThoughts: true,
  extraSystemPrompt: "",
};

function full(id) {
  return {
    ...conversations.find((c) => c.id === id),
    messages: [
      { id: "m1", role: "user", text: "привет", createdAt: now },
      { id: "m2", role: "assistant", text: "здравствуйте", createdAt: now + 1 },
    ],
  };
}

ipcMain.handle("state:get", () => ({
  settings,
  model: { status: "not-loaded", name: "", path: "" },
  conversations,
  appVersion: "1.0.0-test",
  versions: {},
}));
ipcMain.handle("conv:get", (_e, id) => full(id));
ipcMain.handle("conv:create", () => full("conv-a"));
ipcMain.handle("conv:rename", async (_e, { id, title } = {}) => {
  calls.push(["rename", id, title]);
  const conv = conversations.find((c) => c.id === id);
  if (!conv) return null;
  conv.title = String(title || "").trim() || "Новый чат";
  conv.updatedAt = Date.now();
  return { ...conv };
});
ipcMain.handle("conv:pin", async (_e, { id, pinned } = {}) => {
  calls.push(["pin", id, !!pinned]);
  const conv = conversations.find((c) => c.id === id);
  if (!conv) return null;
  conv.pinned = !!pinned;
  conv.pinnedAt = conv.pinned ? Date.now() : 0;
  return { ...conv };
});
ipcMain.handle("conv:delete", () => true);
ipcMain.handle("conv:export", (_e, { id } = {}) => {
  calls.push(["export", id || null]);
  return { ok: true, path: "test.json" };
});
ipcMain.handle("conv:import", () => {
  calls.push(["import"]);
  return { ok: true, imported: 0, conversations: [] };
});
ipcMain.handle("conv:set-workspace", () => null);
ipcMain.handle("settings:save", (_e, patch) => ({ settings: { ...settings, ...patch }, model: {} }));
ipcMain.handle("model:load", () => ({ status: "not-loaded" }));
ipcMain.handle("model:unload", () => ({ status: "not-loaded" }));
ipcMain.handle("chat:stop", () => ({ ok: true }));
ipcMain.handle("workspace:pick", () => null);
ipcMain.handle("folder:open", () => true);

const errors = [];

app.whenReady().then(async () => {
  const win = new BrowserWindow({
    show: false,
    width: 1100,
    height: 760,
    webPreferences: {
      preload: path.join(root, "electron", "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  win.webContents.on("console-message", (_e, level, message) => {
    if (level >= 2) errors.push("console: " + message);
  });
  win.webContents.on("render-process-gone", (_e, d) => errors.push("render-gone: " + JSON.stringify(d)));

  await win.loadFile(path.join(root, "src", "index.html"));
  await new Promise((r) => setTimeout(r, 900));

  const result = await win.webContents.executeJavaScript(`(async () => {
    const items = [...document.querySelectorAll(".conv-item")];
    const out = {
      count: items.length,
      pinnedFirst: items[0]?.classList.contains("pinned") || false,
      pinButtons: document.querySelectorAll(".conv-pin").length,
      moreButtons: document.querySelectorAll(".conv-more").length,
      hasImport: !!document.getElementById("importChatsBtn"),
      hasExport: !!document.getElementById("exportAllChatsBtn"),
      menuBefore: !!document.querySelector(".chat-menu"),
    };
    items[0].querySelector(".conv-pin").click();
    await new Promise((r) => setTimeout(r, 250));
    const fresh = [...document.querySelectorAll(".conv-item")];
    fresh[1].dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, clientX: 60, clientY: 60 }));
    await new Promise((r) => setTimeout(r, 150));
    const menu = document.querySelector(".chat-menu");
    out.menuAfter = !!menu;
    out.menuItems = menu ? [...menu.querySelectorAll(".chat-menu-item")].map((b) => b.textContent) : [];
    document.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    document.getElementById("exportAllChatsBtn").click();
    await new Promise((r) => setTimeout(r, 200));
    return out;
  })()`);

  console.log("UI_RESULT=" + JSON.stringify(result));
  console.log("IPC_CALLS=" + JSON.stringify(calls));
  console.log("ERRORS=" + JSON.stringify(errors));

  const ok =
    result.count === 2 &&
    result.pinnedFirst &&
    result.pinButtons === 2 &&
    result.moreButtons === 2 &&
    result.hasImport &&
    result.hasExport &&
    result.menuAfter &&
    result.menuItems.length === 4 &&
    result.menuItems.some((t) => t.includes("Экспорт")) &&
    calls.some((c) => c[0] === "pin" && c[1] === "conv-b" && c[2] === false) &&
    calls.some((c) => c[0] === "export" && c[1] === null) &&
    errors.length === 0;

  console.log(ok ? "UI_SMOKE_OK" : "UI_SMOKE_FAIL");
  await fs.writeFile(path.join(os.tmpdir(), "pq-ui-smoke.json"), JSON.stringify({ result, calls, errors }, null, 2));
  setTimeout(() => app.exit(ok ? 0 : 2), 200);
}).catch((err) => {
  console.error("UI_SMOKE_ERROR", err && err.stack ? err.stack : String(err));
  app.exit(3);
});
